import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import type {
  DocumentInspection as PickedDocument,
  InspectionProgress,
  ReviewStatus,
  WorkspaceDocument
} from "../shared/contracts";
import { extractDroppedPaths, inspectInBatches } from "./workspace/intake";
import { applyReinspection, mergeInspectedDocuments } from "./workspace/queue";
import { visibleDocuments, type QueueSortOrder, type ReviewFilter } from "./workspace/query";
import { QueueFilters, QueueList } from "./workspace/QueuePane";
import { DocumentPane } from "./workspace/DocumentPane";
import { buildInspectionReport, buildQueueCsv } from "./workspace/reports";
import { countFingerprint, countFingerprints, summarizeQueue } from "./workspace/summary";
import { useWorkspace } from "./workspace/useWorkspace";
type QueueItem = WorkspaceDocument;
function summarizeQueueMerge(currentQueue: QueueItem[], documents: PickedDocument[]) {
  const existingPaths = new Set(currentQueue.map((item) => item.path));
  let added = 0;
  let updated = 0;

  documents.forEach((document) => {
    if (existingPaths.has(document.path)) {
      updated += 1;
      return;
    }

    added += 1;
  });

  return { added, updated };
}

function formatQueueMergeMessage(added: number, updated: number, sourceLabel: string) {
  if (added === 0 && updated === 0) {
    return "";
  }

  if (added > 0 && updated > 0) {
    return `Added ${added} document(s) from ${sourceLabel} and refreshed ${updated} existing item(s).`;
  }

  if (added > 0) {
    return `Added ${added} document(s) from ${sourceLabel}.`;
  }

  return `Refreshed ${updated} existing document(s) from ${sourceLabel}.`;
}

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
  const { queue, setQueue, filterValue, setFilterValue, ready: workspaceReady, loading: workspaceLoading, issue: workspaceIssue, retry } = useWorkspace(window.docent);
  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [isRunning, setIsRunning] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>("All");
  const [sortOrder, setSortOrder] = useState<QueueSortOrder>("added");
  const [statusMessage, setStatusMessage] = useState("");
  const [inspectionProgress, setInspectionProgress] = useState<InspectionProgress | null>(null);
  const [isDropTargetActive, setIsDropTargetActive] = useState(false);
  const dragDepthRef = useRef(0);
  const queueRef = useRef(queue);

  const duplicateFingerprintCounts = useMemo(() => countFingerprints(queue), [queue]);
  const summary = useMemo(() => summarizeQueue(queue, duplicateFingerprintCounts), [queue, duplicateFingerprintCounts]);
  const filteredQueue = useMemo(
    () => visibleDocuments(queue, filterValue, reviewFilter, sortOrder),
    [queue, filterValue, reviewFilter, sortOrder]
  );
  const reviewFilterCounts = useMemo(() => {
    const counts = new Map<ReviewFilter, number>([["All", queue.length]]);

    for (const item of queue) {
      counts.set(item.review.status, (counts.get(item.review.status) ?? 0) + 1);
    }

    return counts;
  }, [queue]);

  useEffect(() => {
    if (!window.docent) return;

    const unsubscribe = window.docent.onInspectionProgress((progress) => {
      setInspectionProgress(progress);

      if (progress.stage === "Completed") {
        setStatusMessage(progress.detail);
      }
    });

    return () => {
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (filteredQueue.length === 0) {
      setSelectedDocumentId(null);
      return;
    }

    setSelectedDocumentId((current) =>
      current && filteredQueue.some((item) => item.id === current) ? current : filteredQueue[0].id
    );
  }, [filteredQueue]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  async function handlePickDocuments() {
    if (!workspaceReady || isRunning) return;
    setIsRunning(true);
    setStatusMessage("");
    setInspectionProgress(null);

    try {
      const picked = await window.docent.pickDocuments();

      if (picked.length === 0) {
        return;
      }

      const currentQueue = queueRef.current;
      const mergeSummary = summarizeQueueMerge(currentQueue, picked);
      const nextQueue = mergeInspectedDocuments(currentQueue, picked);
      setQueue(nextQueue);
      setSelectedDocumentId(picked[0].path);
      setStatusMessage(formatQueueMergeMessage(mergeSummary.added, mergeSummary.updated, "the file picker"));
    } catch (error) {
      setStatusMessage(getErrorMessage(error, "Unable to inspect the selected documents."));
    } finally {
      setIsRunning(false);
    }
  }

  async function handleReinspect() {
    if (!workspaceReady || isRunning || queue.length === 0) {
      return;
    }

    setIsRunning(true);
    setStatusMessage("");
    setInspectionProgress(null);

    try {
      const inspected = await inspectInBatches(
        queueRef.current.map((item) => item.path),
        window.docent.inspectDocuments
      );
      setQueue((current) => applyReinspection(current, inspected));
      setStatusMessage(`Inspected ${inspected.length} files again.`);
    } catch (error) {
      setStatusMessage(getErrorMessage(error, "Unable to re-run local inspection."));
    } finally {
      setIsRunning(false);
    }
  }

  async function handleExportReport() {
    if (queue.length === 0) {
      return;
    }

    setIsExporting(true);

    try {
      const result = await window.docent.exportReport(buildInspectionReport(queue, duplicateFingerprintCounts, filterValue));

      if (!result.saved) {
        setStatusMessage("Export canceled.");
        return;
      }

      setStatusMessage(result.path ? `Inspection report saved to ${result.path}` : "Inspection report saved.");
    } catch (error) {
      setStatusMessage(getErrorMessage(error, "Unable to export the inspection report."));
    } finally {
      setIsExporting(false);
    }
  }

  async function handleExportCsv() {
    if (queue.length === 0) {
      return;
    }

    setIsExporting(true);

    try {
      const result = await window.docent.exportCsv(buildQueueCsv(queue, duplicateFingerprintCounts));

      if (!result.saved) {
        setStatusMessage("Export canceled.");
        return;
      }

      setStatusMessage(result.path ? `Queue summary saved to ${result.path}` : "Queue summary saved.");
    } catch (error) {
      setStatusMessage(getErrorMessage(error, "Unable to export the queue summary."));
    } finally {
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

  function handleRemoveSelected() {
    if (!selectedDocument) {
      return;
    }

    const removedName = selectedDocument.name;
    setQueue((current) => current.filter((item) => item.id !== selectedDocument.id));
    setStatusMessage(`Removed ${removedName} from the staging queue.`);
  }

  function handleClearQueue() {
    if (queue.length === 0) {
      return;
    }

    setQueue([]);
    setFilterValue("");
    setReviewFilter("All");
    setSortOrder("added");
    setSelectedDocumentId(null);
    setConfirmClear(false);
    setStatusMessage("Queue cleared. The original files were not deleted.");
  }

  function handleReviewStatusChange(nextStatus: ReviewStatus) {
    if (!selectedDocument) {
      return;
    }

    setQueue((current) =>
      current.map((item) =>
        item.id === selectedDocument.id
          ? {
              ...item,
              review: {
                ...item.review,
                status: nextStatus,
                reviewedAt: nextStatus === "Pending" ? null : new Date().toISOString()
              }
            }
          : item
      )
    );
  }

  function handleReviewNotesChange(notes: string) {
    if (!selectedDocument) {
      return;
    }

    setQueue((current) =>
      current.map((item) =>
        item.id === selectedDocument.id
          ? {
              ...item,
              review: {
                ...item.review,
                notes
              }
            }
          : item
      )
    );
  }

  function handleQueueDragEnter(event: DragEvent<HTMLElement>) {
    if (!dragPayloadHasFiles(event)) {
      return;
    }

    event.preventDefault();
    dragDepthRef.current += 1;
    setIsDropTargetActive(true);
  }

  function handleQueueDragOver(event: DragEvent<HTMLElement>) {
    if (!dragPayloadHasFiles(event)) {
      return;
    }

    event.preventDefault();
    event.dataTransfer.dropEffect = "copy";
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
    if (!workspaceReady || isRunning) return;
    setIsRunning(true);
    setStatusMessage("");
    setInspectionProgress(null);

    try {
      const droppedPaths = extractDroppedPaths(event.dataTransfer.files, window.docent.getPathForFile);

      if (droppedPaths.length === 0) {
        setStatusMessage("No local file paths were found in the dropped selection.");
        return;
      }

      const inspected = await inspectInBatches(droppedPaths, window.docent.inspectDocuments);

      if (inspected.length === 0) {
        setStatusMessage("No supported documents were found in the dropped selection.");
        return;
      }

      const currentQueue = queueRef.current;
      const mergeSummary = summarizeQueueMerge(currentQueue, inspected);
      const nextQueue = mergeInspectedDocuments(currentQueue, inspected);
      setQueue(nextQueue);
      setSelectedDocumentId(inspected[0].path);
      setStatusMessage(formatQueueMergeMessage(mergeSummary.added, mergeSummary.updated, "drag and drop"));
    } catch (error) {
      setStatusMessage(getErrorMessage(error, "Unable to inspect the dropped documents."));
    } finally {
      setIsRunning(false);
    }
  }

  const selectedDocument = filteredQueue.find((item) => item.id === selectedDocumentId) ?? null;
  const selectedDuplicateCount = selectedDocument ? countFingerprint(selectedDocument, duplicateFingerprintCounts) : 0;
  const canInspect = workspaceReady && !isRunning && !isExporting;
  const canExport = canInspect && queue.length > 0;
  const inspectionProgressLabel = formatInspectionProgress(inspectionProgress);
  const resetFilters = () => {
    setFilterValue("");
    setReviewFilter("All");
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">D</span>
          <h1>DOCENT</h1>
        </div>
        <details className="menu help-menu">
          <summary>About</summary>
          <div className="menu-card">
            <p>DOCENT reads PDFs, PNGs, and JPEGs on this device. Other supported files show file details only.</p>
            <p>The first OCR run may download English language data. It does not send the file being read.</p>
            <p>The app saves previews, review decisions, and notes on this device. Exports are separate copies.</p>
          </div>
        </details>
      </header>

      <main className="workspace">
        <header className="workspace-header">
          <div>
            <h2>Document queue</h2>
            <p>Add files, check the results, and record a review decision.</p>
          </div>
          <div className="workspace-actions">
            <button className="primary-button" type="button" disabled={!canInspect} onClick={handlePickDocuments}>Add files</button>
            <button className="utility-button" type="button" disabled={!canInspect || queue.length === 0} onClick={handleReinspect}>Inspect again</button>
            <details className="menu export-menu">
              <summary>Export</summary>
              <div className="menu-card">
                <p>Exports include the full queue, even when a filter is active.</p>
                <button className="utility-button" type="button" disabled={!canExport} onClick={handleExportCsv}>Queue summary (.csv)</button>
                <button className="utility-button" type="button" disabled={!canExport} onClick={handleExportReport}>Inspection report (.json)</button>
                <small>Reports include file paths. JSON also includes text previews, extracted values, and notes.</small>
              </div>
            </details>
          </div>
        </header>

        <dl className="queue-summary" aria-label="Queue totals">
          <div><dt>Documents</dt><dd>{summary.documentsSelected}</dd></div>
          <div><dt>Awaiting review</dt><dd>{summary.pendingReview + summary.needsReview}</dd></div>
          <div><dt>Approved</dt><dd>{summary.approved}</dd></div>
          <div><dt>Restricted</dt><dd>{summary.restricted}</dd></div>
          <div><dt>Inspection errors</dt><dd>{summary.issues}</dd></div>
        </dl>

        {workspaceIssue && (
          <div className="workspace-alert" role="alert">
            <span>{workspaceIssue}</span>
            {window.docent && <button className="utility-button" type="button" onClick={retry}>Retry</button>}
          </div>
        )}
        <div className="announcements" role="status" aria-atomic="true">
          {workspaceLoading && <p>Opening saved queue…</p>}
          {isRunning && (
            <p>{inspectionProgress ? <><strong>{inspectionProgressLabel}</strong> · {inspectionProgress.fileName} · {inspectionProgress.detail}</> : "Preparing files…"}</p>
          )}
          {isExporting && <p>Saving report…</p>}
          {!isRunning && statusMessage && <p>{statusMessage}</p>}
        </div>

        <section className="workbench">
          <article className={isDropTargetActive ? "panel queue-panel queue-panel-active" : "panel queue-panel"} aria-labelledby="queue-title"
            onDragEnter={handleQueueDragEnter} onDragLeave={handleQueueDragLeave} onDragOver={handleQueueDragOver} onDrop={handleQueueDrop}>
            <header className="queue-heading">
              <div>
                <h3 id="queue-title">Files</h3>
                <p>{isDropTargetActive ? "Drop to inspect" : `${filteredQueue.length} of ${queue.length} shown`}</p>
              </div>
              <button className="utility-button utility-button-danger" disabled={queue.length === 0 || !canInspect || confirmClear}
                onClick={() => setConfirmClear(true)} type="button">Clear queue</button>
            </header>
            {confirmClear && (
              <div className="clear-prompt">
                <p>Remove all files and review notes from this queue? This does not delete the original files.</p>
                <button className="utility-button" type="button" onClick={() => setConfirmClear(false)}>Cancel</button>
                <button className="utility-button utility-button-danger" type="button" disabled={!canInspect} onClick={handleClearQueue}>Remove all</button>
              </div>
            )}
            <QueueFilters search={filterValue} reviewFilter={reviewFilter} sort={sortOrder} reviewCounts={reviewFilterCounts}
              onSearch={setFilterValue} onReviewFilter={setReviewFilter} onSort={setSortOrder} />
            <QueueList documents={filteredQueue} queueSize={queue.length} selectedId={selectedDocumentId}
              fingerprints={duplicateFingerprintCounts} onSelect={setSelectedDocumentId} onAdd={handlePickDocuments}
              canAdd={canInspect} onReset={resetFilters} />
          </article>

          <DocumentPane key={selectedDocument?.id ?? "empty"} document={selectedDocument} duplicateCount={selectedDuplicateCount}
            busy={isRunning} onReviewStatus={handleReviewStatusChange} onNotes={handleReviewNotesChange}
            onReveal={handleRevealSelected} onRemove={handleRemoveSelected} />
        </section>
      </main>
    </div>
  );
}
