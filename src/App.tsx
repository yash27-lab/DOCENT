import { useEffect, useMemo, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import type {
  DocumentInspection as PickedDocument,
  InspectionProgress,
  InspectionReport,
  ReviewRecord,
  ReviewStatus,
  WorkspaceDocument,
  WorkspaceState
} from "../shared/contracts";
import { inspectInBatches } from "./workspace/intake";
import {
  analystNotes,
  betterProductMoves,
  initialQueue,
  marketGaps,
  marketStrengths,
  pipelineBlueprint,
  securityArchitecture,
  sourceLedger
} from "./content";

type View = "operations" | "workflow" | "security" | "market";
type QueueItem = WorkspaceDocument;
type DroppedFile = File & { path?: string };
type ReviewFilter = "All" | ReviewStatus;
type QueueSortOrder = "added" | "name" | "size" | "pages";

const reviewFilterOptions: ReviewFilter[] = ["All", "Pending", "Needs review", "Approved", "Rejected"];

function createDefaultReviewRecord(): ReviewRecord {
  return {
    status: "Pending",
    notes: "",
    reviewedAt: null
  };
}

function toQueueItem(document: PickedDocument, existingReview?: ReviewRecord): QueueItem {
  return {
    ...document,
    id: document.path,
    review: existingReview ?? createDefaultReviewRecord()
  };
}

function formatBytes(value: number) {
  if (value < 1024) {
    return `${value} B`;
  }

  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }

  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(value: string | null) {
  if (!value) {
    return "Not available";
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return value;
  }

  return date.toLocaleString();
}

function formatDuration(value: number | null) {
  if (value === null) {
    return "Not available";
  }

  if (value < 1000) {
    return `${value} ms`;
  }

  return `${(value / 1000).toFixed(2)} s`;
}

function buildSearchText(item: QueueItem) {
  return [
    item.name,
    item.extension,
    item.path,
    item.parser,
    item.note,
    item.ocr.status,
    item.ocr.source ?? "",
    item.ocr.engine ?? "",
    item.ocr.note,
    item.ocr.textPreview,
    item.previewText,
    item.metadata.title,
    item.metadata.author,
    item.metadata.creator,
    item.metadata.producer,
    item.metadata.subject,
    item.analysis.documentClass,
    item.analysis.sensitivity,
    item.analysis.summary,
    item.analysis.signals.join(" "),
    item.extraction.template ?? "",
    item.extraction.summary,
    item.extraction.fields.map((field) => `${field.label} ${field.value} ${field.status} ${field.validation}`).join(" "),
    item.pii.riskLevel,
    item.pii.findings.map((finding) => finding.category).join(" "),
    item.review.status,
    item.review.notes
  ]
    .join(" ")
    .toLowerCase();
}

function sortQueueItems(items: QueueItem[], order: QueueSortOrder) {
  if (order === "added") {
    return items;
  }

  const sorted = [...items];

  if (order === "name") {
    sorted.sort((a, b) => a.name.localeCompare(b.name));
  } else if (order === "size") {
    sorted.sort((a, b) => b.fileSizeBytes - a.fileSizeBytes);
  } else {
    sorted.sort((a, b) => (b.pageCount ?? 0) - (a.pageCount ?? 0));
  }

  return sorted;
}

function escapeCsvValue(value: string | number | null) {
  let text = value === null ? "" : String(value);

  // Neutralize spreadsheet formula injection before quoting.
  if (/^[=+\-@\t]/.test(text)) {
    text = `'${text}`;
  }

  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function buildQueueCsv(queue: QueueItem[], duplicateFingerprintCounts: Map<string, number>) {
  const header = [
    "Name",
    "Extension",
    "Size (bytes)",
    "Pages",
    "Inspection status",
    "Document class",
    "Sensitivity",
    "Classification confidence",
    "PII risk",
    "PII matches",
    "Extraction template",
    "Review status",
    "Reviewed at",
    "OCR status",
    "Duplicate",
    "SHA-256",
    "Path"
  ];

  const rows = queue.map((item) => [
    item.name,
    item.extension,
    item.fileSizeBytes,
    item.pageCount ?? "",
    item.status,
    item.analysis.documentClass,
    item.analysis.sensitivity,
    item.analysis.confidence,
    item.pii.riskLevel,
    item.pii.totalMatches,
    item.extraction.template ?? "",
    item.review.status,
    item.review.reviewedAt ?? "",
    item.ocr.status,
    (duplicateFingerprintCounts.get(item.sha256) ?? 0) > 1 ? "Yes" : "No",
    item.sha256,
    item.path
  ]);

  return `${[header, ...rows].map((row) => row.map(escapeCsvValue).join(",")).join("\n")}\n`;
}

function mergeInspectedDocuments(currentQueue: QueueItem[], documents: PickedDocument[]) {
  const reviewByPath = new Map(currentQueue.map((item) => [item.path, item.review]));
  const incomingPaths = new Set(documents.map((document) => document.path));
  const staged = documents.map((document) => toQueueItem(document, reviewByPath.get(document.path)));
  const retained = currentQueue.filter((item) => !incomingPaths.has(item.path));

  return [...staged, ...retained];
}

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

function getDroppedPathFromUri(rawUri: string) {
  try {
    const parsed = new URL(rawUri);
    if (parsed.protocol !== "file:") {
      return null;
    }

    const decodedPath = decodeURIComponent(parsed.pathname);
    return /^\/[A-Za-z]:/.test(decodedPath) ? decodedPath.slice(1) : decodedPath;
  } catch {
    return null;
  }
}

function extractDroppedPaths(dataTransfer: DataTransfer) {
  const filePaths = Array.from(dataTransfer.files)
    .map((file) => (file as DroppedFile).path ?? "")
    .filter((filePath) => filePath.length > 0);

  const uriList = dataTransfer.getData("text/uri-list");
  const uriPaths = uriList
    .split("\n")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && !entry.startsWith("#"))
    .map(getDroppedPathFromUri)
    .filter((filePath): filePath is string => Boolean(filePath));

  return Array.from(new Set([...filePaths, ...uriPaths]));
}

function buildWorkspaceState(queue: QueueItem[], filterValue: string): WorkspaceState {
  return {
    version: 1,
    filterValue,
    documents: queue,
    savedAt: new Date().toISOString()
  };
}

function buildInspectionReport(
  queue: QueueItem[],
  duplicateFingerprintCounts: Map<string, number>,
  activeFilter: string
): InspectionReport {
  return {
    generatedAt: new Date().toISOString(),
    summary: {
      documentsSelected: queue.length,
      parsedLocally: queue.filter((item) => item.status === "Parsed locally").length,
      ocrCompleted: queue.filter((item) => item.ocr.status === "Completed").length,
      classified: queue.filter((item) => item.analysis.confidence >= 60).length,
      metadataOnly: queue.filter((item) => item.status === "Metadata only").length,
      issues: queue.filter((item) => item.status === "Error").length,
      restricted: queue.filter((item) => item.analysis.sensitivity === "Restricted").length,
      duplicates: queue.filter((item) => (duplicateFingerprintCounts.get(item.sha256) ?? 0) > 1).length,
      totalPages: queue.reduce((total, item) => total + (item.pageCount ?? 0), 0),
      activeFilter: activeFilter.trim() || null,
      pendingReview: queue.filter((item) => item.review.status === "Pending").length,
      approved: queue.filter((item) => item.review.status === "Approved").length,
      needsReview: queue.filter((item) => item.review.status === "Needs review").length,
      rejected: queue.filter((item) => item.review.status === "Rejected").length,
      documentsWithPii: queue.filter((item) => item.pii.totalMatches > 0).length,
      highPiiRisk: queue.filter((item) => item.pii.riskLevel === "High").length
    },
    documents: queue.map((item) => ({
      ...item,
      duplicate: (duplicateFingerprintCounts.get(item.sha256) ?? 0) > 1,
      duplicateCount: duplicateFingerprintCounts.get(item.sha256) ?? 1
    }))
  };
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
  const [queue, setQueue] = useState<QueueItem[]>(initialQueue.map((item) => item as QueueItem));
  const [selectedDocumentId, setSelectedDocumentId] = useState<string | null>(null);
  const [meta, setMeta] = useState<string>("Secure desktop shell");
  const [isRunning, setIsRunning] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [filterValue, setFilterValue] = useState("");
  const [reviewFilter, setReviewFilter] = useState<ReviewFilter>("All");
  const [sortOrder, setSortOrder] = useState<QueueSortOrder>("added");
  const [statusMessage, setStatusMessage] = useState("");
  const [workspaceReady, setWorkspaceReady] = useState(false);
  const [inspectionProgress, setInspectionProgress] = useState<InspectionProgress | null>(null);
  const [isDropTargetActive, setIsDropTargetActive] = useState(false);
  const dragDepthRef = useRef(0);
  const queueRef = useRef(queue);

  const normalizedFilter = filterValue.trim().toLowerCase();
  const duplicateFingerprintCounts = useMemo(
    () =>
      queue.reduce((counts, item) => {
        counts.set(item.sha256, (counts.get(item.sha256) ?? 0) + 1);
        return counts;
      }, new Map<string, number>()),
    [queue]
  );
  const filteredQueue = useMemo(() => {
    const matched = queue.filter(
      (item) =>
        (reviewFilter === "All" || item.review.status === reviewFilter) &&
        buildSearchText(item).includes(normalizedFilter)
    );

    return sortQueueItems(matched, sortOrder);
  }, [queue, normalizedFilter, reviewFilter, sortOrder]);
  const reviewFilterCounts = useMemo(() => {
    const counts = new Map<ReviewFilter, number>([["All", queue.length]]);

    for (const item of queue) {
      counts.set(item.review.status, (counts.get(item.review.status) ?? 0) + 1);
    }

    return counts;
  }, [queue]);

  useEffect(() => {
    let cancelled = false;

    void window.docent.getMetadata().then((result) => {
      if (cancelled) {
        return;
      }

      setMeta(
        `${result.name} ${result.version}  •  Electron ${result.electron}  •  Chrome ${result.chrome}  •  ${result.platform}`
      );
    });

    void window.docent.loadWorkspace().then((workspace) => {
      if (cancelled) {
        return;
      }

      if (workspace?.documents.length) {
        setQueue(workspace.documents);
        setFilterValue(workspace.filterValue);
        setStatusMessage(`Restored ${workspace.documents.length} document(s) from the local workspace.`);
      }

      setWorkspaceReady(true);
    });

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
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
    if (!workspaceReady) {
      return;
    }

    const timer = window.setTimeout(() => {
      void window.docent.saveWorkspace(buildWorkspaceState(queue, filterValue));
    }, 250);

    return () => {
      window.clearTimeout(timer);
    };
  }, [queue, filterValue, workspaceReady]);

  useEffect(() => {
    queueRef.current = queue;
  }, [queue]);

  async function handlePickDocuments() {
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
    if (queue.length === 0) {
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
      const byPath = new Map(inspected.map((document) => [document.path, document]));
      setQueue((current) =>
        current.map((item) => {
          const updated = byPath.get(item.path);
          return updated ? toQueueItem(updated, item.review) : item;
        })
      );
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

  function handleQueueKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if ((event.key !== "ArrowDown" && event.key !== "ArrowUp") || filteredQueue.length === 0) {
      return;
    }

    event.preventDefault();
    const currentIndex = filteredQueue.findIndex((item) => item.id === selectedDocumentId);

    if (currentIndex === -1) {
      setSelectedDocumentId(filteredQueue[0].id);
      return;
    }

    const nextIndex =
      event.key === "ArrowDown"
        ? Math.min(filteredQueue.length - 1, currentIndex + 1)
        : Math.max(0, currentIndex - 1);
    setSelectedDocumentId(filteredQueue[nextIndex].id);
  }

  async function handleRevealSelected() {
    if (!selectedDocument) {
      return;
    }

    try {
      const revealed = await window.docent.revealDocument(selectedDocument.path);
      setStatusMessage(revealed ? "Opened the selected file in Finder." : "Unable to reveal the selected file.");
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
    setIsRunning(true);
    setStatusMessage("");
    setInspectionProgress(null);

    try {
      const droppedPaths = extractDroppedPaths(event.dataTransfer);

      if (droppedPaths.length === 0) {
        setStatusMessage("No local file paths were found in the dropped selection.");
        return;
      }

      const inspected = await window.docent.inspectDocuments(droppedPaths);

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
  const parsedCount = queue.filter((item) => item.status === "Parsed locally").length;
  const classifiedCount = queue.filter((item) => item.analysis.confidence >= 60).length;
  const issueCount = queue.filter((item) => item.status === "Error").length;
  const restrictedCount = queue.filter((item) => item.analysis.sensitivity === "Restricted").length;
  const totalPages = queue.reduce((total, item) => total + (item.pageCount ?? 0), 0);
  const duplicateCount = queue.filter((item) => (duplicateFingerprintCounts.get(item.sha256) ?? 0) > 1).length;
  const ocrCompletedCount = queue.filter((item) => item.ocr.status === "Completed").length;
  const pendingReviewCount = queue.filter((item) => item.review.status === "Pending").length;
  const approvedCount = queue.filter((item) => item.review.status === "Approved").length;
  const piiFlaggedCount = queue.filter((item) => item.pii.totalMatches > 0).length;
  const selectedDuplicateCount = selectedDocument ? duplicateFingerprintCounts.get(selectedDocument.sha256) ?? 1 : 0;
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
          <button className="primary-button" onClick={handlePickDocuments} type="button">
            Select Documents
          </button>
          <button className="secondary-button" onClick={handleReinspect} type="button">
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
              <button className="link-button" onClick={handlePickDocuments} type="button">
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

              <div className="panel-toolbar">
                <label className="search-shell">
                  <span className="search-label">Search queue</span>
                  <input
                    className="search-input"
                    onChange={(event) => setFilterValue(event.target.value)}
                    placeholder="Filter by name, review status, extraction, metadata, or text"
                    type="text"
                    value={filterValue}
                  />
                </label>

                <label className="sort-shell">
                  <span className="search-label">Sort</span>
                  <select
                    className="sort-select"
                    onChange={(event) => setSortOrder(event.target.value as QueueSortOrder)}
                    value={sortOrder}
                  >
                    <option value="added">Recently staged</option>
                    <option value="name">Name</option>
                    <option value="size">Largest first</option>
                    <option value="pages">Most pages</option>
                  </select>
                </label>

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

              <div className="filter-chip-row" role="group" aria-label="Filter by review status">
                {reviewFilterOptions.map((option) => (
                  <button
                    className={reviewFilter === option ? "filter-chip filter-chip-active" : "filter-chip"}
                    key={option}
                    onClick={() => setReviewFilter(option)}
                    type="button"
                  >
                    {option}
                    <span className="filter-chip-count">{reviewFilterCounts.get(option) ?? 0}</span>
                  </button>
                ))}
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

              {statusMessage ? <p className="inline-note">{statusMessage}</p> : null}

              <div className="table" onKeyDown={handleQueueKeyDown}>
                <div className="table-head">
                  <span>Document</span>
                  <span>Pages</span>
                  <span>Parser</span>
                  <span>Extracted</span>
                  <span>Status</span>
                </div>
                {filteredQueue.length === 0 ? (
                  <div className="empty-state">
                    <strong>{queue.length === 0 ? "No staged documents" : "No matching documents"}</strong>
                    <p>
                      {queue.length === 0
                        ? "Select documents or drag them from Finder to inspect them locally. PDFs, PNGs, and JPEGs can now surface review controls, bounded OCR results, and structured extraction where available."
                        : "Adjust the filter to see matching documents or export the full inspection report."}
                    </p>
                  </div>
                ) : (
                  filteredQueue.map((item) => {
                    const duplicateFingerprintCount = duplicateFingerprintCounts.get(item.sha256) ?? 1;

                    return (
                      <button
                        className={selectedDocumentId === item.id ? "table-row table-row-active" : "table-row"}
                        key={item.id}
                        onClick={() => setSelectedDocumentId(item.id)}
                        type="button"
                      >
                        <span>
                          <strong>{item.name}</strong>
                          <small>
                            {item.extension}  •  {formatBytes(item.fileSizeBytes)}
                          </small>
                          <small className="table-classification">
                            {item.analysis.documentClass}  •  {item.analysis.sensitivity}
                          </small>
                          <small className="table-review">Review: {item.review.status}</small>
                          {item.ocr.status !== "Not run" ? (
                            <small className="table-ocr">
                              OCR: {item.ocr.status}
                              {item.ocr.pagesProcessed > 0 ? `  •  ${item.ocr.pagesProcessed} page(s)` : ""}
                              {item.ocr.confidence !== null ? `  •  ${item.ocr.confidence}%` : ""}
                            </small>
                          ) : null}
                          {item.pii.riskLevel === "High" ? <small className="table-flag">High PII exposure</small> : null}
                          {duplicateFingerprintCount > 1 ? <small className="table-flag">Duplicate fingerprint in queue</small> : null}
                        </span>
                        <span>{item.pageCount ?? "n/a"}</span>
                        <span>{item.parser}</span>
                        <span>{item.extractedCharacters ? `${item.extractedCharacters} chars` : "n/a"}</span>
                        <span className={`status-tag status-${item.status.replace(/\s+/g, "-").toLowerCase()}`}>{item.status}</span>
                      </button>
                    );
                  })
                )}
              </div>
            </article>

            <article className="panel">
              <div className="panel-label">Document Detail</div>
              <h3>{selectedDocument ? selectedDocument.name : "No document selected"}</h3>
              {selectedDocument ? (
                <div className="stack">
                  <div className="detail-actions">
                    <button className="utility-button" onClick={handleRevealSelected} type="button">
                      Reveal in Finder
                    </button>
                    <button className="utility-button utility-button-danger" onClick={handleRemoveSelected} type="button">
                      Remove from queue
                    </button>
                  </div>

                  <div className="review-card">
                    <span>Review workflow</span>
                    <div className="review-grid">
                      <label className="review-field">
                        <span>Status</span>
                        <select
                          className="review-select"
                          onChange={(event) => handleReviewStatusChange(event.target.value as ReviewStatus)}
                          value={selectedDocument.review.status}
                        >
                          <option value="Pending">Pending</option>
                          <option value="Needs review">Needs review</option>
                          <option value="Approved">Approved</option>
                          <option value="Rejected">Rejected</option>
                        </select>
                      </label>
                      <div className="review-field">
                        <span>Reviewed</span>
                        <strong>{formatDate(selectedDocument.review.reviewedAt)}</strong>
                      </div>
                    </div>
                    <label className="review-notes">
                      <span>Operator notes</span>
                      <textarea
                        onChange={(event) => handleReviewNotesChange(event.target.value)}
                        placeholder="Add review notes, handoff comments, or follow-up actions"
                        value={selectedDocument.review.notes}
                      />
                    </label>
                  </div>

                  <div className="brief-row">
                    <strong>Status</strong>
                    <p>{selectedDocument.note}</p>
                    {selectedDuplicateCount > 1 ? (
                      <p className="supporting-note">
                        This fingerprint appears in {selectedDuplicateCount} staged files. The queue can now flag local duplicates before any downstream handling.
                      </p>
                    ) : null}
                  </div>

                  <div className="analysis-card">
                    <span>OCR trace</span>
                    <strong>{selectedDocument.ocr.note}</strong>
                    <div className="analysis-grid">
                      <div className="detail-item">
                        <span>OCR status</span>
                        <strong>{selectedDocument.ocr.status}</strong>
                      </div>
                      <div className="detail-item">
                        <span>OCR source</span>
                        <strong>{selectedDocument.ocr.source ?? "Not run"}</strong>
                      </div>
                      <div className="detail-item">
                        <span>OCR duration</span>
                        <strong>{formatDuration(selectedDocument.ocr.durationMs)}</strong>
                      </div>
                    </div>
                    <div className="analysis-grid">
                      <div className="detail-item">
                        <span>OCR pages</span>
                        <strong>
                          {selectedDocument.ocr.pagesProcessed > 0
                            ? `${selectedDocument.ocr.pagesProcessed}${selectedDocument.ocr.pageLimit ? ` / ${selectedDocument.ocr.pageLimit}` : ""}`
                            : "Not used"}
                        </strong>
                      </div>
                      <div className="detail-item">
                        <span>OCR engine</span>
                        <strong>{selectedDocument.ocr.engine ?? "Not used"}</strong>
                      </div>
                      <div className="detail-item">
                        <span>OCR confidence</span>
                        <strong>
                          {selectedDocument.ocr.confidence !== null ? `${selectedDocument.ocr.confidence}%` : "Not available"}
                        </strong>
                      </div>
                    </div>
                    <div className="analysis-grid">
                      <div className="detail-item">
                        <span>Preprocessing</span>
                        <strong>{selectedDocument.ocr.preprocessing}</strong>
                      </div>
                      <div className="detail-item">
                        <span>OCR characters</span>
                        <strong>{selectedDocument.ocr.extractedCharacters || "0"}</strong>
                      </div>
                      <div className="detail-item">
                        <span>Preview pages</span>
                        <strong>{selectedDocument.previewPages || "0"}</strong>
                      </div>
                    </div>
                  </div>

                  <div className="analysis-card">
                    <span>Local intelligence summary</span>
                    <strong>{selectedDocument.analysis.summary}</strong>
                    <div className="analysis-grid">
                      <div className="detail-item">
                        <span>Document class</span>
                        <strong>{selectedDocument.analysis.documentClass}</strong>
                      </div>
                      <div className="detail-item">
                        <span>Sensitivity</span>
                        <strong>{selectedDocument.analysis.sensitivity}</strong>
                      </div>
                      <div className="detail-item">
                        <span>Confidence</span>
                        <strong>{selectedDocument.analysis.confidence}%</strong>
                      </div>
                    </div>
                  </div>

                  <div className="analysis-card">
                    <span>PII exposure</span>
                    <strong>
                      {selectedDocument.pii.totalMatches > 0
                        ? `${selectedDocument.pii.totalMatches} potential identifier(s) detected in locally extracted text.`
                        : "No personally identifiable information was detected in the locally extracted text."}
                    </strong>
                    <div className={`pii-risk pii-risk-${selectedDocument.pii.riskLevel.toLowerCase()}`}>
                      {selectedDocument.pii.riskLevel} risk
                    </div>
                    {selectedDocument.pii.findings.length > 0 ? (
                      <div className="pii-list">
                        {selectedDocument.pii.findings.map((finding) => (
                          <div className="pii-item" key={finding.category}>
                            <strong>{finding.category}</strong>
                            <small>
                              {finding.count} match{finding.count === 1 ? "" : "es"}
                              {finding.examples.length > 0 ? `  •  ${finding.examples.join(", ")}` : ""}
                            </small>
                          </div>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  {selectedDocument.extraction.template || selectedDocument.extraction.fields.length > 0 ? (
                    <div className="analysis-card">
                      <span>Structured extraction</span>
                      <strong>{selectedDocument.extraction.summary}</strong>
                      <div className="extraction-template">
                        <span>Template</span>
                        <strong>{selectedDocument.extraction.template ?? "Detected schema"}</strong>
                      </div>
                      <div className="extraction-list">
                        {selectedDocument.extraction.fields.map((field) => (
                          <div className="extraction-item" key={field.key}>
                            <strong>{field.label}</strong>
                            <p>{field.value || field.status}</p>
                            <small>
                              {field.status}  •  {field.confidence}%
                            </small>
                            {field.validation !== "Not checked" ? (
                              <small
                                className={
                                  field.validation === "Valid"
                                    ? "validation-tag validation-valid"
                                    : "validation-tag validation-suspect"
                                }
                              >
                                {field.validation === "Valid" ? "Format check passed" : "Format check failed"}
                              </small>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="detail-grid">
                    <div className="detail-item">
                      <span>Path</span>
                      <strong>{selectedDocument.path}</strong>
                    </div>
                    <div className="detail-item">
                      <span>Modified</span>
                      <strong>{formatDate(selectedDocument.modifiedAt)}</strong>
                    </div>
                    <div className="detail-item">
                      <span>Fingerprint</span>
                      <strong className="code-line">{selectedDocument.sha256}</strong>
                    </div>
                    <div className="detail-item">
                      <span>Duplicate Count</span>
                      <strong>{selectedDuplicateCount}</strong>
                    </div>
                  </div>

                  {selectedDocument.analysis.signals.length > 0 ? (
                    <div className="detail-item">
                      <span>Detected signals</span>
                      <ul className="signal-list">
                        {selectedDocument.analysis.signals.map((signal) => (
                          <li key={signal}>{signal}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}

                  <div className="metadata-grid">
                    {[
                      ["Title", selectedDocument.metadata.title],
                      ["Author", selectedDocument.metadata.author],
                      ["Creator", selectedDocument.metadata.creator],
                      ["Producer", selectedDocument.metadata.producer],
                      ["Subject", selectedDocument.metadata.subject]
                    ].map(([label, value]) => (
                      <div className="detail-item" key={label}>
                        <span>{label}</span>
                        <strong>{value || "Not available"}</strong>
                      </div>
                    ))}
                  </div>

                  <div className="preview-card">
                    <span>Extracted preview</span>
                    <pre>{selectedDocument.previewText || "No local text preview available for this file type."}</pre>
                  </div>

                  {selectedDocument.ocr.textPreview && selectedDocument.ocr.textPreview !== selectedDocument.previewText ? (
                    <div className="preview-card">
                      <span>OCR preview</span>
                      <pre>{selectedDocument.ocr.textPreview}</pre>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="lead">
                  {queue.length === 0
                    ? "Select documents to inspect them locally. PDFs, PNGs, and JPEGs will show extracted text, multi-page OCR trace detail, review controls, and structured extraction where available."
                    : "Select a visible document from the filtered queue to inspect its metadata, review state, and extraction detail."}
                </p>
              )}
            </article>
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
