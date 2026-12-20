import type { DocumentAnalysis, DocumentMetadata, PiiScan, StructuredExtraction } from "../electron/document-intelligence";
import type { OcrResult } from "../electron/local-ocr";
import type { WorkspaceView } from "./review-options";

export type ReviewStatus = "Pending" | "Approved" | "Needs review" | "Rejected";

export type ReviewReason = "Fields edited" | "File changed" | "Inspection failed" | "Extraction changed" | "Source check failed";

export type FieldCorrection = {
  fieldKey: string;
  sourceTemplate: string;
  sourceSha256: string;
  sourceValue: string;
  value: string;
  correctedAt: string;
};

export type ReviewActivity = { at: string; sourceSha256: string | null } & (
  | { kind: "decision"; from: ReviewStatus; to: ReviewStatus }
  | { kind: "field"; fieldKey: string; action: "edited" | "restored" }
  | { kind: "recheck"; reason: ReviewReason | "Source rechecked" }
);

export type ReviewRecord = {
  status: ReviewStatus;
  notes: string;
  reviewedAt: string | null;
  corrections?: FieldCorrection[];
  recheckReason?: ReviewReason;
  requiresReinspection?: boolean;
  activity?: ReviewActivity[];
  activityOmitted?: number;
};

export type DocumentInspection = {
  name: string;
  path: string;
  extension: string;
  fileSizeBytes: number;
  modifiedAt: string;
  sha256: string;
  parser: string;
  pageCount: number | null;
  previewText: string;
  previewPages: number;
  extractedCharacters: number;
  status: "Parsed locally" | "Metadata only" | "Error";
  note: string;
  ocr: OcrResult;
  metadata: DocumentMetadata;
  analysis: DocumentAnalysis;
  extraction: StructuredExtraction;
  pii: PiiScan;
};

export type WorkspaceDocument = DocumentInspection & {
  id: string;
  review: ReviewRecord;
};

export type WorkspaceState = {
  version: 1;
  filterValue: string;
  documents: WorkspaceDocument[];
  view?: WorkspaceView;
  savedAt: string;
};

export type InspectionProgress = {
  stage: "Inspecting file" | "Running OCR" | "Completed";
  currentFileIndex: number;
  totalFiles: number;
  fileName: string;
  detail: string;
  ocrPage: number | null;
  ocrPageLimit: number | null;
};

export type ReviewedFieldValue = {
  fieldKey: string;
  label: string;
  sourceValue: string;
  sourceStatus: StructuredExtraction["fields"][number]["status"];
  sourceValidation: StructuredExtraction["fields"][number]["validation"];
  value: string;
  valueSource: "Extracted" | "Manual" | "Not found";
  valueValidation: StructuredExtraction["fields"][number]["validation"];
  correctedAt: string | null;
};

export type ReportContext = {
  scope: ExportScope;
  totalQueueDocuments: number;
  selectedDocumentId?: string;
  duplicateCountsScope: "queue";
  appliedView: (Pick<WorkspaceView, "reviewFilter" | "attentionFilter" | "sortOrder"> & { search: string | null }) | null;
};

export type InspectionReport = {
  context?: ReportContext;
  generatedAt: string;
  summary: {
    documentsSelected: number;
    parsedLocally: number;
    ocrCompleted: number;
    ocrPartial?: number;
    classified: number;
    metadataOnly: number;
    issues: number;
    inspectionIssues?: number;
    restricted: number;
    duplicates: number;
    totalPages: number;
    activeFilter: string | null;
    pendingReview?: number;
    approved?: number;
    needsReview?: number;
    rejected?: number;
    documentsWithPii?: number;
    highPiiRisk?: number;
    documentsWithEdits?: number;
    correctedFields?: number;
    documentsWithFormatWarnings?: number;
    formatWarnings?: number;
    documentsWithMissingFields?: number;
    missingFields?: number;
    documentsWithHistory?: number;
    retainedReviewEvents?: number;
    omittedReviewEvents?: number;
  };
  documents: Array<
    WorkspaceDocument & {
      duplicate: boolean;
      duplicateCount: number;
      fieldValues: ReviewedFieldValue[];
    }
  >;
};

export interface DocentMetadata {
  name: string;
  version: string;
  chrome: string;
  electron: string;
  platform: string;
}

export type ExportScope = "queue" | "shown" | "selected";

export type CsvExportKind = "queue" | "approved-fields";

export type ApprovedSource = { path: string; sha256: string };
export type SourceProblem = { path: string; reason: "Changed" | "Unavailable" };

export interface ExportReportResult {
  saved: boolean;
  path?: string;
  error?: string;
  sourceProblems?: SourceProblem[];
}

export interface DocentBridge {
  getMetadata: () => Promise<DocentMetadata>;
  openExternal: (url: string) => Promise<boolean>;
  pickDocumentPaths: () => Promise<string[]>;
  getPathForFile: (file: File) => string;
  inspectDocuments: (paths: string[]) => Promise<DocumentInspection[]>;
  onInspectionProgress: (callback: (progress: InspectionProgress) => void) => () => void;
  revealDocument: (path: string) => Promise<boolean>;
  openSource: (path: string) => Promise<boolean>;
  copyText: (value: string) => Promise<boolean>;
  exportReport: (report: InspectionReport, sourcePaths?: string[]) => Promise<ExportReportResult>;
  exportCsv: (csv: string, kind?: CsvExportKind, sourcePaths?: string[], approvedSources?: ApprovedSource[]) => Promise<ExportReportResult>;
  loadWorkspace: () => Promise<WorkspaceState | null>;
  saveWorkspace: (state: WorkspaceState) => Promise<boolean>;
}
