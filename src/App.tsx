import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import type {
  DocumentInspection as PickedDocument,
  InspectionProgress,
  ReviewStatus,
  ExportScope,
  WorkspaceDocument
} from "../shared/contracts";
import { maxWorkspaceDocuments } from "../shared/limits";
import { setFieldCorrection } from "../shared/field-review";
import { extractDroppedPaths, describeIntakeOutcome, describeReinspection, planIntakePaths, type IntakePlan, type InspectionBatchResult } from "./workspace/intake";
import { useInspection } from "./workspace/useInspection";
import { applyReinspection, markUnverifiedSources, mergeInspectedDocuments } from "./workspace/queue";
import { countReviewFilters, matchingDocuments, nextReviewDocument, previousReviewDocument, reviewDocuments } from "./workspace/query";
import { QueueFilters, QueueList } from "./workspace/QueuePane";
import { DocumentPane } from "./workspace/DocumentPane";
import { approvedFieldDocuments, buildApprovedFieldsCsv, buildInspectionReport, buildQueueCsv, documentsForExport, reportContext } from "./workspace/reports";
import { countFingerprint, countFingerprints, summarizeQueue } from "./workspace/summary";
import { useWorkspace } from "./workspace/useWorkspace";
import { useCloseProtection } from "./workspace/useCloseProtection";
import { changeReviewNotes, changeReviewStatus, updateDocument } from "./workspace/review";
import { isSearchShortcut, nearbySelection } from "./workspace/navigation";
import { closeMenu, useDismissableMenu } from "./workspace/useDismissableMenu";
function getErrorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback;
}

function dragPayloadHasFiles(event: DragEvent<HTMLElement>) {
  return Array.from(event.dataTransfer.types).includes("Files");
}

function formatInspectionProgress(progress: InspectionProgress | null) {
  if (!progress) {
    return "";
  }

  const fileSegment = `File ${progress.currentFileIndex} of ${progress.totalFiles}`;
  const pageSegment =
    progress.ocrPage !== null && progress.ocrPageLimit !== null ? `  •  OCR page ${progress.ocrPage} of ${progress.ocrPageLimit}` : "";

  return `${fileSegment}${pageSegment}`;
}

export default function App() {
  const [fieldDraftOpen, setFieldDraftOpen] = useState(false);
  const {
    queue, setQueue, filterValue, setFilterValue,
    selectedDocumentId, setSelectedDocumentId, reviewFilter, setReviewFilter, sortOrder, setSortOrder, attentionFilter, setAttentionFilter,
    ready: workspaceReady, loading: workspaceLoading, issue: workspaceIssue, retry,
    dirty, saveFailed, saveLabel, saveNow
  } = useWorkspace(window.docent);
  const [confirmClear, setConfirmClear] = useState(false);
  const { busy: isRunning, progress: inspectionProgress, stopping, stop, pick, inspect } = useInspection(window.docent);
  const [isExporting, setIsExporting] = useState(false);
  useCloseProtection({dirty, draftOpen:fieldDraftOpen, inspecting:isRunning, exporting:isExporting});
  const [exportScope, setExportScope] = useState<ExportScope>("queue");
  const exporting = useRef(false);
  const exportMenu = useDismissableMenu();
  const helpMenu = useDismissableMenu();
  const [statusMessage, setStatusMessage] = useState("");
  const [isDropTargetActive, setIsDropTargetActive] = useState(false);
  const dragDepthRef = useRef(0);
  const queueRef = useRef(queue);

  const duplicateFingerprintCounts = useMemo(() => countFingerprints(queue), [queue]);
  const summary = useMemo(() => summarizeQueue(queue, duplicateFingerprintCounts), [queue, duplicateFingerprintCounts]);
  const matchedQueue = useMemo(
    () => matchingDocuments(queue, filterValue, attentionFilter, duplicateFingerprintCounts),
    [queue, filterValue, attentionFilter, duplicateFingerprintCounts]
  );
  const filteredQueue = useMemo(() => reviewDocuments(matchedQueue, reviewFilter, sortOrder), [matchedQueue, reviewFilter, sortOrder]);
  const reviewFilterCounts = useMemo(() => countReviewFilters(matchedQueue), [matchedQueue]);
  const selectedDocument = filteredQueue.find((item) => item.id === selectedDocumentId) ?? filteredQueue[0] ?? null;
  const exportQueue = useMemo(() => documentsForExport(queue, filteredQueue, exportScope, selectedDocument?.id ?? null),
    [queue, filteredQueue, exportScope, selectedDocument?.id]);
  const approvedExportCount = useMemo(() => approvedFieldDocuments(exportQueue).length, [exportQueue]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  useEffect(() => {
    const handleSearchShortcut = (event: KeyboardEvent) => {
      if (!workspaceReady || fieldDraftOpen || !isSearchShortcut(event)) return;
      const input = document.getElementById("queue-search") as HTMLInputElement | null;
      if (!input || input.disabled) return;
      event.preventDefault();
      input.focus();
      input.select();
    };
    window.addEventListener("keydown", handleSearchShortcut);
    return () => window.removeEventListener("keydown", handleSearchShortcut);
  }, [workspaceReady, fieldDraftOpen]);

  function stageFiles(inspected: PickedDocument[]) {
    const result = mergeInspectedDocuments(queueRef.current, inspected, new Date().toISOString());
    setQueue(result.queue);
    if (result.selectedId !== null) {
      setSelectedDocumentId(result.selectedId);
      setFilterValue("");
      setReviewFilter("All");
      setAttentionFilter("All files");
    }
    const changes = [];
    if (result.added > 0) changes.push(`Added ${result.added} ${result.added === 1 ? "file" : "files"}.`);
    if (result.updated > 0) changes.push(`Refreshed ${result.updated} ${result.updated === 1 ? "file" : "files"}.`);
    if (result.skipped > 0) changes.push(`Queue limit: ${maxWorkspaceDocuments} files. ${result.skipped} not added.`);
    return changes.join(" ");
  }

  function finishIntake(result: InspectionBatchResult<PickedDocument>, plan?: IntakePlan) {
    const messages = [
      result.documents.length ? stageFiles(result.documents) : "",
      ...describeIntakeOutcome(result,plan)
    ];
    setStatusMessage(messages.filter(Boolean).join(" "));
  }

  async function handlePickDocuments() {
    if (!canInspect) return;
    setStatusMessage("");

    try {
      let plan: IntakePlan | undefined;
      const picked = await pick((paths) => {
        plan = planIntakePaths(paths, queueRef.current.map(item => item.path));
        return plan.paths;
      });
      if (picked) finishIntake(picked, plan);
    } catch (error) {
      setStatusMessage(getErrorMessage(error, "Unable to inspect the selected documents."));
    }
  }

  async function handleReinspect(paths: readonly string[]) {
    if (!canInspect || paths.length === 0) {
      return;
    }

    setStatusMessage("");

    try {
      const inspected = await inspect(paths);
      if (!inspected) return;
      const inspectedAt = new Date().toISOString();
      if (inspected.documents.length) setQueue((current) => applyReinspection(current, inspected.documents, inspectedAt));
      setStatusMessage([describeReinspection(inspected.requested, inspected.documents),
        inspected.error ? `Inspection stopped: ${inspected.error}` : "",
        inspected.stopped ? "Stopped after the current group." : ""].filter(Boolean).join(" "));
    } catch (error) {
      setStatusMessage(getErrorMessage(error, "Unable to re-run local inspection."));
    }
  }

  async function handleExport(kind: "report" | "queue" | "approved-fields") {
    if (!canExport || exporting.current || (kind === "approved-fields" && !approvedExportCount)) return;
    exporting.current = true;
    closeMenu(exportMenu.current, true);
    setIsExporting(true);
    setStatusMessage("");

    try {
      const result = kind === "report"
        ? await window.docent.exportReport(buildInspectionReport(exportQueue, duplicateFingerprintCounts, exportScope === "shown" ? filterValue : "",
          reportContext(exportScope, queue.length, { search: filterValue, reviewFilter, attentionFilter, sortOrder }, selectedDocument?.id ?? null)), queue.map(document => document.path))
        : await window.docent.exportCsv(kind === "approved-fields"
          ? buildApprovedFieldsCsv(exportQueue)
          : buildQueueCsv(exportQueue, duplicateFingerprintCounts), kind, queue.map((document) => document.path),
          kind === "approved-fields" ? approvedFieldDocuments(exportQueue).map(({path, sha256}) => ({path, sha256})) : []);
      if (result.sourceProblems?.length) {
        const checkedAt = new Date().toISOString();
        setQueue(current => markUnverifiedSources(current, result.sourceProblems!, checkedAt));
        setReviewFilter("Needs review");
        setAttentionFilter("All files");
        setFilterValue("");
        setSelectedDocumentId(result.sourceProblems[0].path);
      }
      setStatusMessage(result.saved ? (result.path ? `Export saved to ${result.path}` : "Export saved.") : result.error ?? "Export canceled.");
    } catch (error) {
      setStatusMessage(getErrorMessage(error, "Could not save the export."));
    } finally {
      exporting.current = false;
      setIsExporting(false);
    }
  }

  async function handleRevealSelected() {
    if (!selectedDocument) {
      return;
    }

    try {
      const revealed = await window.docent.revealDocument(selectedDocument.path);
      setStatusMessage(revealed ? "Opened the file location." : "Unable to reveal the selected file.");
    } catch (error) {
      setStatusMessage(getErrorMessage(error, "Unable to reveal the selected file."));
    }
  }

  async function handleOpenSource() {
    if (!selectedDocument) return;
    try {
      const opened = await window.docent.openSource(selectedDocument.path);
      setStatusMessage(opened ? "Opened the original file." : "Could not open the original file. Check its location.");
    } catch (error) {
      setStatusMessage(getErrorMessage(error, "Could not open the original file."));
    }
  }

  function keepNearbySelection(nextQueue: WorkspaceDocument[], oldId: string) {
    const matching = matchingDocuments(nextQueue, filterValue, attentionFilter, countFingerprints(nextQueue));
    const nextVisible = reviewDocuments(matching, reviewFilter, sortOrder);
    setSelectedDocumentId(nearbySelection(filteredQueue.map(item=>item.id), nextVisible.map(item=>item.id), oldId));
  }

  function handleRemoveSelected() {
    if (!selectedDocument || !canInspect) {
      return;
    }

    const removedName = selectedDocument.name;
    const nextQueue = queue.filter(item => item.id !== selectedDocument.id);
    setQueue(nextQueue);
    keepNearbySelection(nextQueue,selectedDocument.id);
    setStatusMessage(`Removed ${removedName} from the queue.`);
    window.requestAnimationFrame(() => {
      const target = document.querySelector<HTMLElement>(".queue-row[aria-current]") ?? document.getElementById("queue-title");
      target?.focus();
    });
  }

  function handleClearQueue() {
    if (queue.length === 0 || !canInspect) {
      return;
    }

    setQueue([]);
    setFilterValue("");
    setReviewFilter("All");
    setAttentionFilter("All files");
    setSortOrder("added");
    setSelectedDocumentId(null);
    setConfirmClear(false);
    setStatusMessage("Queue cleared. The original files were not deleted.");
  }

  function applySelectedReview(change: (document: WorkspaceDocument) => WorkspaceDocument) {
    if (!selectedDocument) return;
    const nextQueue = updateDocument(queue, selectedDocument.id, change);
    if (nextQueue === queue) return;
    setQueue(nextQueue);
    keepNearbySelection(nextQueue,selectedDocument.id);
  }

  function handleReviewStatusChange(nextStatus: ReviewStatus) {
    if (!selectedDocument || !canInspect) return;
    const decidedAt = new Date().toISOString();
    applySelectedReview(document => changeReviewStatus(document, nextStatus, decidedAt));
  }

  function handleReviewNotesChange(notes: string) {
    if (!selectedDocument || !canInspect) return;
    setQueue((current) => updateDocument(current, selectedDocument.id, (document) => changeReviewNotes(document, notes)));
  }

  function handleFieldCorrection(fieldKey: string, value: string | null) {
    if (!selectedDocument || !canOperate) return;
    const correctedAt = new Date().toISOString();
    applySelectedReview(document => setFieldCorrection(document, fieldKey, value, correctedAt));
  }

  function handleQueueDragEnter(event: DragEvent<HTMLElement>) {
    if (!dragPayloadHasFiles(event)) {
      return;
    }

    event.preventDefault();
    if (!canInspect) return;
    dragDepthRef.current += 1;
    setIsDropTargetActive(true);
  }

  function handleQueueDragOver(event: DragEvent<HTMLElement>) {
    if (!dragPayloadHasFiles(event)) {
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = canInspect ? "copy" : "none";
  }

  function handleQueueDragLeave(event: DragEvent<HTMLElement>) {
    if (!dragPayloadHasFiles(event)) {
      return;
    }

    event.preventDefault();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);

    if (dragDepthRef.current === 0) {
      setIsDropTargetActive(false);
    }
  }

  async function handleQueueDrop(event: DragEvent<HTMLElement>) {
    if (!dragPayloadHasFiles(event)) {
      return;
    }

    event.preventDefault();
    dragDepthRef.current = 0;
    setIsDropTargetActive(false);
    if (!canInspect) return;
    setStatusMessage("");

    try {
      const droppedPaths = extractDroppedPaths(event.dataTransfer.files, window.docent.getPathForFile);

      if (droppedPaths.length === 0) {
        setStatusMessage("No local file paths were found in the dropped selection.");
        return;
      }

      const plan = planIntakePaths(droppedPaths, queueRef.current.map(item => item.path));
      const inspected = await inspect(plan.paths);
      if (!inspected) return;

      finishIntake(inspected, plan);
    } catch (error) {
      setStatusMessage(getErrorMessage(error, "Unable to inspect the dropped documents."));
    }
  }

  const nextReview = nextReviewDocument(filteredQueue, selectedDocument?.id ?? null);
  const previousReview = previousReviewDocument(filteredQueue, selectedDocument?.id ?? null);
  const selectedDuplicateCount = selectedDocument ? countFingerprint(selectedDocument, duplicateFingerprintCounts) : 0;
  const canOperate = workspaceReady && !isRunning && !isExporting;
  const canInspect = canOperate && !fieldDraftOpen;
  const canExport = canInspect && exportQueue.length > 0;
  const inspectionProgressLabel = formatInspectionProgress(inspectionProgress);
  function focusReview() {
    const heading = document.getElementById("detail-title");
    if (!heading) return;
    const bounds = heading.getBoundingClientRect();
    if (window.matchMedia("(max-width: 720px)").matches || bounds.top < 12 || bounds.bottom > window.innerHeight - 12) {
      heading.scrollIntoView({ block: "start" });
    }
    heading.focus({ preventScroll: true });
  }

  const resetFilters = () => {
    setFilterValue("");
    setReviewFilter("All");
    setAttentionFilter("All files");
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">D</span>
          <h1>DOCENT</h1>
        </div>
        <div className="header-actions">
          {saveLabel && <span className="save-label" role="status" data-unsaved={dirty || fieldDraftOpen}>{fieldDraftOpen ? "Unfinished field edit" : saveLabel}</span>}
          {dirty && !saveFailed && !fieldDraftOpen && <button className="utility-button" type="button" onClick={saveNow}>Save now</button>}
          <details className="menu help-menu" ref={helpMenu}>
          <summary>About</summary>
          <div className="menu-card">
            <p>DOCENT reads PDFs, PNGs, and JPEGs on this device. Other supported files show file details only.</p>
            <p>The first OCR run may download English language data. It does not send the file being read.</p>
            <p>The app saves previews, review decisions, and notes on this device. Exports are separate copies.</p>
          </div>
          </details>
        </div>
      </header>

      <main className="workspace">
        <header className="workspace-header">
          <div>
            <h2>Document queue</h2>
            <p>Add files, check the results, and record a review decision.</p>
          </div>
          <div className="workspace-actions">
            <button className="primary-button" type="button" disabled={!canInspect} onClick={handlePickDocuments}>Add files</button>
            <button className="utility-button" type="button" disabled={!canInspect || queue.length === 0} onClick={() => handleReinspect(queue.map((file) => file.path))}>Inspect all again</button>
            <details className="menu export-menu" ref={exportMenu}>
              <summary>Export</summary>
              <div className="menu-card">
                <label className="sort-shell">
                  <span className="search-label">Include files</span>
                  <select className="sort-select export-scope" value={exportScope} disabled={isExporting || fieldDraftOpen}
                    onChange={event => setExportScope(event.target.value as ExportScope)}>
                    <option value="queue">Whole queue ({queue.length})</option>
                    <option value="shown">Shown files ({filteredQueue.length})</option>
                    <option value="selected">Selected file ({selectedDocument ? 1 : 0})</option>
                  </select>
                </label>
                <p>The approved-fields CSV includes only approved records in this selection.</p>
                <button className="utility-button" type="button" disabled={!canExport} onClick={() => handleExport("queue")}>Queue summary (.csv)</button>
                <button className="utility-button" type="button" disabled={!canExport} onClick={() => handleExport("report")}>Inspection report (.json)</button>
                <button className="utility-button" type="button" disabled={!canExport || !approvedExportCount}
                  onClick={() => handleExport("approved-fields")}>Approved fields (.csv) · {approvedExportCount}</button>
                {!approvedExportCount && <small>Approve a file with extracted fields to enable the approved-fields export.</small>}
                <small>Queue reports include file paths. JSON and approved-field exports can contain sensitive values.</small>
              </div>
            </details>
          </div>
        </header>

        <dl className="queue-summary" aria-label="Queue totals">
          <div><dt>Documents</dt><dd>{summary.documentsSelected}</dd></div>
          <div><dt>Awaiting review</dt><dd>{summary.pendingReview + summary.needsReview}</dd></div>
          <div><dt>Approved</dt><dd>{summary.approved}</dd></div>
          <div><dt>Restricted</dt><dd>{summary.restricted}</dd></div>
          <div><dt>Inspection issues</dt><dd>{summary.inspectionIssues}</dd></div>
        </dl>

        {workspaceIssue && (
          <div className="workspace-alert" role="alert">
            <span>{workspaceIssue}</span>
            {window.docent && <button className="utility-button" type="button" onClick={retry}>Retry</button>}
          </div>
        )}
        <div className="announcements" role="status" aria-atomic="true">
          {workspaceLoading && <p>Opening saved queue…</p>}
          {fieldDraftOpen && <p>Save or cancel the field edit before moving to another document.</p>}
          {isRunning && (
            <div className="workspace-alert inspection-alert">
              <span>{inspectionProgress ? <><strong>{inspectionProgressLabel}</strong> · {inspectionProgress.fileName} · {inspectionProgress.detail}</> : "Preparing files…"}</span>
              <button className="utility-button" type="button" disabled={stopping} onClick={stop}>{stopping ? "Stopping…" : "Stop after group"}</button>
            </div>
          )}
          {isExporting && <p>Preparing and saving export…</p>}
          {!isRunning && statusMessage && <p>{statusMessage}</p>}
        </div>

        <section className="workbench">
          <article className={isDropTargetActive ? "panel queue-panel queue-panel-active" : "panel queue-panel"} aria-labelledby="queue-title"
            onDragEnter={handleQueueDragEnter} onDragLeave={handleQueueDragLeave} onDragOver={handleQueueDragOver} onDrop={handleQueueDrop}>
            <header className="queue-heading">
              <div>
                <h3 id="queue-title" tabIndex={-1}>Files</h3>
                <p>{isDropTargetActive ? "Drop to inspect" : `${filteredQueue.length} of ${queue.length} shown`}</p>
              </div>
              <div className="queue-actions">
                <button className="utility-button" type="button" disabled={!previousReview || fieldDraftOpen}
                  title="Previous file awaiting review" onClick={() => {
                    if (previousReview) {
                      setSelectedDocumentId(previousReview.id);
                      window.requestAnimationFrame(focusReview);
                    }
                  }}>Previous review</button>
                <button className="utility-button" type="button" disabled={!nextReview || fieldDraftOpen}
                  onClick={() => {
                    if (nextReview) {
                      setSelectedDocumentId(nextReview.id);
                      window.requestAnimationFrame(focusReview);
                    }
                  }}>Next to review</button>
                {selectedDocument && <button className="utility-button review-jump" type="button"
                  onClick={focusReview}>Go to review</button>}
                <button className="utility-button utility-button-danger" disabled={queue.length === 0 || !canInspect || confirmClear}
                  onClick={() => setConfirmClear(true)} type="button">Clear queue</button>
              </div>
            </header>
            {confirmClear && (
              <div className="clear-prompt">
                <p>Remove all files, review notes, and edited values from this queue? This does not delete the original files.</p>
                <button className="utility-button" type="button" onClick={() => setConfirmClear(false)}>Cancel</button>
                <button className="utility-button utility-button-danger" type="button" disabled={!canInspect} onClick={handleClearQueue}>Remove all</button>
              </div>
            )}
            <QueueFilters disabled={fieldDraftOpen || !workspaceReady} search={filterValue} reviewFilter={reviewFilter} attention={attentionFilter} sort={sortOrder} reviewCounts={reviewFilterCounts}
              onSearch={setFilterValue} onReviewFilter={setReviewFilter} onAttention={setAttentionFilter} onSort={setSortOrder} onReset={resetFilters} />
            <QueueList locked={fieldDraftOpen} documents={filteredQueue} queueSize={queue.length} selectedId={selectedDocument?.id ?? null}
              fingerprints={duplicateFingerprintCounts} onSelect={setSelectedDocumentId} onAdd={handlePickDocuments}
              canAdd={canInspect} onReset={resetFilters} />
          </article>

          <DocumentPane key={selectedDocument?.id ?? "empty"} document={selectedDocument} duplicateCount={selectedDuplicateCount}
            busy={!canOperate} draftOpen={fieldDraftOpen} onDraftChange={setFieldDraftOpen} onReviewStatus={handleReviewStatusChange} onNotes={handleReviewNotesChange}
            onCorrection={handleFieldCorrection}
            onInspect={() => selectedDocument && handleReinspect([selectedDocument.path])}
            onOpenSource={handleOpenSource} onReveal={handleRevealSelected} onRemove={handleRemoveSelected} />
        </section>
      </main>
    </div>
  );
}
