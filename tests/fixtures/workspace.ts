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

export function invoiceFixture(name = "sample-invoice.pdf"): WorkspaceDocument {
  return workspaceDocument(name, {
    previewText: "INVOICE Demo reference INV-DEMO Total 45.00",
    extraction: {
      template: "Invoice",
      summary: "Synthetic invoice",
      fields: [
        { key: "invoice_number", label: "Invoice number", value: "INV-DEMO", status: "Extracted", validation: "Not checked", confidence: 90 },
        { key: "total", label: "Total", value: "45.00", status: "Extracted", validation: "Valid", confidence: 90 },
        { key: "due_date", label: "Due date", value: "", status: "Missing", validation: "Not checked", confidence: 0 }
      ]
    },
    review: { status: "Approved", notes: "Compared with sample.", reviewedAt: "2026-12-17T04:30:00.000Z" }
  });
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
