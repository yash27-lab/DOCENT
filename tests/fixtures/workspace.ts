import type { DocumentInspection, WorkspaceDocument } from "../../shared/contracts";

export function inspection(name: string, changes: Partial<DocumentInspection> = {}): DocumentInspection {
  return {
    name,
    path: `/fixtures/${name}`,
    extension: "PDF",
    fileSizeBytes: 100,
    modifiedAt: "2026-01-01T00:00:00.000Z",
    sha256: "a".repeat(64),
    parser: "PDF",
    pageCount: 1,
    previewText: "",
    previewPages: 1,
    extractedCharacters: 0,
    status: "Parsed locally",
    note: "",
    ocr: {
      status: "Not run", source: null, engine: null, confidence: null, durationMs: null,
      pagesProcessed: 0, pageLimit: null, preprocessing: "None", extractedCharacters: 0,
      textPreview: "", note: ""
    },
    metadata: { title: "", author: "", creator: "", producer: "", subject: "" },
    analysis: { documentClass: "Unknown", sensitivity: "Unknown", confidence: 0, summary: "", signals: [] },
    extraction: { template: null, summary: "", fields: [] },
    pii: { riskLevel: "None", totalMatches: 0, findings: [] },
    ...changes
  };
}

export function workspaceDocument(name: string, changes: Partial<WorkspaceDocument> = {}): WorkspaceDocument {
  const document = inspection(name, changes);
  return {
    ...document,
    id: document.path,
    review: { status: "Pending", notes: "", reviewedAt: null },
    ...changes
  };
}
