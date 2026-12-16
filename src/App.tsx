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
import {
  analystNotes,
  betterProductMoves,
  marketGaps,
  marketStrengths,
  pipelineBlueprint,
  securityArchitecture,
  sourceLedger
} from "./content";

type View = "operations" | "workflow" | "security" | "market";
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
  const [activeView, setActiveView] = useState<View>("operations");
  const { queue, setQueue, filterValue, setFilterValue, ready: workspaceReady, issue: workspaceIssue, retry } = useWorkspace(window.docent);
  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(null);
  const [meta, setMeta] = useState<string>("Secure desktop shell");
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
    let cancelled = false;

    if (!window.docent) return;

    void window.docent.getMetadata().then((result) => {
      if (cancelled) {
        return;
      }

      setMeta(
        `${result.name} ${result.version}  •  Electron ${result.electron}  •  Chrome ${result.chrome}  •  ${result.platform}`
      );
    });

    return () => {
      cancelled = true;
    };
  }, []);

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
      setActiveView("operations");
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
    setStatusMessage("Cleared the staging queue.");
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

  function openSource(url: string) {
    void window.docent.openExternal(url);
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
      setActiveView("operations");
    } catch (error) {
      setStatusMessage(getErrorMessage(error, "Unable to inspect the dropped documents."));
    } finally {
      setIsRunning(false);
    }
  }

  const selectedDocument = filteredQueue.find((item) => item.id === selectedDocumentId) ?? null;
  const {
    parsedLocally: parsedCount,
    classified: classifiedCount,
    issues: issueCount,
    restricted: restrictedCount,
    totalPages,
    duplicates: duplicateCount,
    ocrCompleted: ocrCompletedCount,
    pendingReview: pendingReviewCount,
    approved: approvedCount,
    documentsWithPii: piiFlaggedCount
  } = summary;
  const selectedDuplicateCount = selectedDocument ? countFingerprint(selectedDocument, duplicateFingerprintCounts) : 0;
  const inspectionProgressLabel = formatInspectionProgress(inspectionProgress);

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">D</div>
          <div>
            <div className="eyebrow">Desktop Control Plane</div>
            <h1>DOCENT</h1>
          </div>
        </div>

        <nav className="nav">
          {[
            ["operations", "Operations"],
            ["workflow", "Workflow"],
            ["security", "Security"],
            ["market", "Market Review"]
          ].map(([key, label]) => (
            <button
              key={key}
              className={activeView === key ? "nav-item nav-item-active" : "nav-item"}
              onClick={() => setActiveView(key as View)}
              type="button"
            >
              {label}
            </button>
          ))}
        </nav>

        <div className="sidebar-panel">
          <div className="panel-label">Positioning</div>
          <p>
            Secure document operations for teams that need intake, interpretation, approval, and delivery in one governed desktop workflow.
          </p>
        </div>

        <div className="sidebar-actions">
          <button className="primary-button" disabled={!workspaceReady || isRunning} onClick={handlePickDocuments} type="button">
            Select Documents
          </button>
          <button className="secondary-button" disabled={!workspaceReady || isRunning || queue.length === 0} onClick={handleReinspect} type="button">
            Re-run Local Inspection
          </button>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <div className="eyebrow">Operator Workspace</div>
            <h2>Professional execution for document-heavy teams</h2>
          </div>
          <div className="runtime-pill">{meta}</div>
        </header>

        <section className="hero-grid">
          <article className="hero-card hero-card-primary">
            <div className="panel-label">Local Intelligence</div>
            <h3>Structured extraction now covers five document templates with local PII scanning</h3>
            <p>
              DOCENT detects W-9, 1040, I-9, CMS-1500, and invoice layouts, validates extracted field formats,
              and scans every parsed document for Social Security numbers, card numbers, routing numbers, and
              other identifiers without any text leaving the device.
            </p>
            <div className="hero-actions">
              <button className="link-button" disabled={!workspaceReady || isRunning} onClick={handlePickDocuments} type="button">
                Pick real PDFs
              </button>
              <button className="link-button" onClick={() => setActiveView("security")} type="button">
                Inspect security posture
              </button>
            </div>
          </article>

          <article className="metric-card">
            <div className="metric-value">{queue.length}</div>
            <div className="metric-label">Documents selected</div>
          </article>

          <article className="metric-card">
            <div className="metric-value">{parsedCount}</div>
            <div className="metric-label">Parsed locally</div>
          </article>

          <article className="metric-card">
            <div className="metric-value">{totalPages}</div>
            <div className="metric-label">Pages identified</div>
          </article>

          <article className="metric-card">
            <div className="metric-value">{duplicateCount}</div>
            <div className="metric-label">Duplicate fingerprints</div>
          </article>
        </section>

        {activeView === "operations" && (
          <section className="content-grid">
            <article
              className={isDropTargetActive ? "panel panel-large panel-drop-target panel-drop-target-active" : "panel panel-large panel-drop-target"}
              onDragEnter={handleQueueDragEnter}
              onDragLeave={handleQueueDragLeave}
              onDragOver={handleQueueDragOver}
              onDrop={handleQueueDrop}
            >
              <div className="panel-header">
                <div>
                  <div className="panel-label">Staging Queue</div>
                  <h3>Local document inspection, review, and extraction</h3>
                </div>
                <div className={isRunning ? "status-pill status-pill-live" : "status-pill"}>
                  {isRunning
                    ? inspectionProgressLabel || "Inspecting locally"
                    : issueCount > 0
                      ? `${issueCount} issue(s)`
                      : "Ready"}
                </div>
              </div>

              <div className={isDropTargetActive ? "drop-hint drop-hint-active" : "drop-hint"}>
                Drag files from Finder into this queue to inspect them locally. DOCENT upserts by file path, so re-dropping a document refreshes it instead of duplicating the row.
              </div>

              <QueueFilters
                search={filterValue}
                reviewFilter={reviewFilter}
                sort={sortOrder}
                reviewCounts={reviewFilterCounts}
                onSearch={setFilterValue}
                onReviewFilter={setReviewFilter}
                onSort={setSortOrder}
              />
              <div className="panel-toolbar">
                <div className="toolbar-actions">
                  <div className="toolbar-meta">
                    {filteredQueue.length} result{filteredQueue.length === 1 ? "" : "s"}
                  </div>
                  <button className="utility-button" disabled={queue.length === 0 || isExporting} onClick={handleExportReport} type="button">
                    {isExporting ? "Saving" : "Export JSON report"}
                  </button>
                  <button className="utility-button" disabled={queue.length === 0 || isExporting} onClick={handleExportCsv} type="button">
                    Export CSV
                  </button>
                  <button className="utility-button utility-button-danger" disabled={queue.length === 0} onClick={handleClearQueue} type="button">
                    Clear queue
                  </button>
                </div>
              </div>

              <div className="summary-strip">
                <div className="summary-chip">
                  <span>Classified documents</span>
                  <strong>{classifiedCount}</strong>
                </div>
                <div className="summary-chip">
                  <span>Restricted handling</span>
                  <strong>{restrictedCount}</strong>
                </div>
                <div className="summary-chip">
                  <span>OCR completed</span>
                  <strong>{ocrCompletedCount}</strong>
                </div>
                <div className="summary-chip">
                  <span>Pending review</span>
                  <strong>{pendingReviewCount}</strong>
                </div>
                <div className="summary-chip">
                  <span>Approved</span>
                  <strong>{approvedCount}</strong>
                </div>
                <div className="summary-chip">
                  <span>PII flagged</span>
                  <strong>{piiFlaggedCount}</strong>
                </div>
              </div>

              {isRunning && inspectionProgress ? (
                <div className="progress-card">
                  <strong>{inspectionProgress.fileName}</strong>
                  <p>{inspectionProgress.detail}</p>
                  <small>{inspectionProgressLabel}</small>
                </div>
              ) : null}

              {workspaceIssue && (
                <div className="inline-note" role="alert">
                  {workspaceIssue} <button className="utility-button" onClick={retry} type="button">Retry</button>
                </div>
              )}
              {statusMessage ? <p className="inline-note" role="status">{statusMessage}</p> : null}

              <QueueList
                documents={filteredQueue}
                queueSize={queue.length}
                selectedId={selectedDocumentId}
                fingerprints={duplicateFingerprintCounts}
                onSelect={setSelectedDocumentId}
                onAdd={handlePickDocuments}
                canAdd={workspaceReady && !isRunning}
                onReset={() => {
                  setFilterValue("");
                  setReviewFilter("All");
                }}
              />
            </article>

            <DocumentPane
              key={selectedDocument?.id ?? "empty"}
              document={selectedDocument}
              duplicateCount={selectedDuplicateCount}
              busy={isRunning}
              onReviewStatus={handleReviewStatusChange}
              onNotes={handleReviewNotesChange}
              onReveal={handleRevealSelected}
              onRemove={handleRemoveSelected}
            />
          </section>
        )}

        {activeView === "workflow" && (
          <section className="content-grid">
            <article className="panel panel-large">
              <div className="panel-label">Pipeline Blueprint</div>
              <h3>Document system design</h3>
              <div className="pipeline-grid">
                {pipelineBlueprint.map((phase) => (
                  <div className="pipeline-card" key={phase.phase}>
                    <div className="phase-marker">{phase.phase.slice(0, 2).toUpperCase()}</div>
                    <h4>{phase.phase}</h4>
                    <p>{phase.summary}</p>
                    <ul className="list">
                      {phase.outcomes.map((outcome) => (
                        <li key={outcome}>{outcome}</li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </article>

            <article className="panel">
              <div className="panel-label">Product Upgrades</div>
              <h3>Where this can go next</h3>
              <ul className="list">
                {betterProductMoves.map((move) => (
                  <li key={move}>{move}</li>
                ))}
              </ul>
            </article>
          </section>
        )}

        {activeView === "security" && (
          <section className="content-grid">
            <article className="panel panel-large">
              <div className="panel-label">Runtime Controls</div>
              <h3>Secure-by-default Electron posture</h3>
              <div className="security-grid">
                {securityArchitecture.map((item) => (
                  <div className="security-card" key={item.title}>
                    <strong>{item.title}</strong>
                    <p>{item.detail}</p>
                  </div>
                ))}
              </div>
            </article>

            <article className="panel">
              <div className="panel-label">Current Boundary</div>
              <h3>What is real today</h3>
              <ul className="list">
                <li>Files are selected locally through Electron, not through browser upload controls.</li>
                <li>PDF metadata and preview text are parsed locally on the device.</li>
                <li>Weak-text PDFs can trigger bounded multi-page OCR fallback, and PNG or JPEG documents can run direct local OCR.</li>
                <li>Likely document type, handling sensitivity, and processing signals are inferred locally from parsed text.</li>
                <li>Extracted text is scanned on-device for PII, and detected identifiers are stored and shown only in masked form.</li>
                <li>Workspace state, review notes, and review decisions persist locally in the app data folder with atomic writes.</li>
                <li>Structured extraction covers W-9, 1040, I-9, CMS-1500, and invoice layouts with per-field format validation.</li>
                <li>Inspection is limited to allowlisted file extensions, capped batch sizes, and guarded PDF parse size limits.</li>
                <li>OCR language data is cached locally after first use, and scan cleanup is performed locally before OCR. Document contents are not uploaded for OCR processing.</li>
                <li>A native JSON report can be exported locally for review or audit handoff.</li>
                <li>No backend, cloud upload, or external processing service is used in the current flow.</li>
              </ul>
            </article>
          </section>
        )}

        {activeView === "market" && (
          <section className="content-grid">
            <article className="panel panel-large">
              <div className="panel-label">Reality Check</div>
              <h3>Is qomplement solving a real problem?</h3>
              <p className="lead">{analystNotes.verdict}</p>
              <div className="split-grid">
                <div>
                  <h4>What looks real</h4>
                  <ul className="list">
                    {marketStrengths.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
                <div>
                  <h4>What is missing or weak</h4>
                  <ul className="list">
                    {marketGaps.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </article>

            <article className="panel">
              <div className="panel-label">Source Ledger</div>
              <h3>Evidence used in this audit</h3>
              <div className="stack">
                {sourceLedger.map((source) => (
                  <button className="source-card" key={source.url} onClick={() => openSource(source.url)} type="button">
                    <span>{source.label}</span>
                    <small>{source.date}</small>
                    <p>{source.evidence}</p>
                  </button>
                ))}
              </div>
            </article>
          </section>
        )}

        <footer className="footer">
          <div className="panel-label">Audit Date</div>
          <p>{analystNotes.auditDate}</p>
        </footer>
      </main>
    </div>
  );
}
