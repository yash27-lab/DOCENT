import path from "node:path";
import { maxReviewNotesLength, maxWorkspaceDocuments, previewCharacters } from "../shared/limits";
import type { ReviewRecord, ReviewStatus, WorkspaceDocument, WorkspaceState } from "../shared/contracts";
import type { DocumentAnalysis, DocumentMetadata, PiiScan, StructuredExtraction } from "./document-intelligence";
import { sanitizeOcrResult } from "./local-ocr";
import { createEmptyPiiScan } from "./pii-detection";
import { getExtension, isSupportedDocumentPath } from "./document-paths";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = "", maxLength = 2000) {
  if (typeof value !== "string") {
    return fallback;
  }

  return value.slice(0, maxLength);
}

function asNumber(value: unknown, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asNullableNumber(value: unknown, fallback: number | null = null) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asStringArray(value: unknown, maxItems = 16, maxLength = 180) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((entry): entry is string => typeof entry === "string")
    .slice(0, maxItems)
    .map((entry) => entry.slice(0, maxLength));
}

function createDefaultReviewState(): ReviewRecord {
  return {
    status: "Pending",
    notes: "",
    reviewedAt: null
  };
}

function sanitizeReviewStatus(value: unknown): ReviewStatus {
  if (value === "Approved" || value === "Needs review" || value === "Rejected") {
    return value;
  }

  return "Pending";
}

function sanitizeReviewState(value: unknown): ReviewRecord {
  if (!isRecord(value)) {
    return createDefaultReviewState();
  }

  return {
    status: sanitizeReviewStatus(value.status),
    notes: asString(value.notes, "", maxReviewNotesLength),
    reviewedAt: typeof value.reviewedAt === "string" ? value.reviewedAt : null
  };
}

function sanitizeMetadata(value: unknown): DocumentMetadata {
  if (!isRecord(value)) {
    return {
      title: "",
      author: "",
      creator: "",
      producer: "",
      subject: ""
    };
  }

  return {
    title: asString(value.title),
    author: asString(value.author),
    creator: asString(value.creator),
    producer: asString(value.producer),
    subject: asString(value.subject)
  };
}

function sanitizeAnalysis(value: unknown): DocumentAnalysis {
  if (!isRecord(value)) {
    return {
      documentClass: "Unavailable",
      sensitivity: "Unknown",
      confidence: 0,
      summary: "No local analysis was available for this document.",
      signals: []
    };
  }

  const sensitivity =
    value.sensitivity === "Restricted" || value.sensitivity === "Internal" || value.sensitivity === "Standard"
      ? value.sensitivity
      : "Unknown";

  return {
    documentClass: asString(value.documentClass, "Unavailable", 120),
    sensitivity,
    confidence: Math.max(0, Math.min(100, asNumber(value.confidence, 0))),
    summary: asString(value.summary, "No local analysis was available for this document.", 600),
    signals: asStringArray(value.signals)
  };
}

function sanitizeExtraction(value: unknown): StructuredExtraction {
  if (!isRecord(value)) {
    return {
      template: null,
      summary: "No structured extraction was available for this document.",
      fields: []
    };
  }

  const fields: StructuredExtraction["fields"] = Array.isArray(value.fields)
    ? value.fields
        .filter((entry): entry is Record<string, unknown> => isRecord(entry))
        .slice(0, 24)
        .map((field) => ({
          key: asString(field.key, "field", 80),
          label: asString(field.label, "Field", 120),
          value: asString(field.value, "", 200),
          confidence: Math.max(0, Math.min(100, asNumber(field.confidence, 0))),
          status: (
            field.status === "Extracted" || field.status === "Detected label" || field.status === "Missing"
              ? field.status
              : "Missing"
          ) as "Extracted" | "Detected label" | "Missing",
          validation: (
            field.validation === "Valid" || field.validation === "Suspect" ? field.validation : "Not checked"
          ) as "Valid" | "Suspect" | "Not checked"
        }))
    : [];

  return {
    template: typeof value.template === "string" ? value.template.slice(0, 120) : null,
    summary: asString(value.summary, "No structured extraction was available for this document.", 600),
    fields
  };
}

const piiCategories = new Set([
  "Social Security number",
  "Employer identification number",
  "Credit card number",
  "Bank routing number",
  "Email address",
  "Phone number",
  "Date of birth"
]);

function sanitizePiiScan(value: unknown): PiiScan {
  if (!isRecord(value)) {
    return createEmptyPiiScan();
  }

  const findings: PiiScan["findings"] = Array.isArray(value.findings)
    ? value.findings
        .filter((entry): entry is Record<string, unknown> => isRecord(entry))
        .filter((entry) => typeof entry.category === "string" && piiCategories.has(entry.category))
        .slice(0, 16)
        .map((entry) => ({
          category: entry.category as PiiScan["findings"][number]["category"],
          count: Math.max(0, Math.round(asNumber(entry.count, 0))),
          examples: asStringArray(entry.examples, 3, 80)
        }))
    : [];

  return {
    riskLevel: value.riskLevel === "High" || value.riskLevel === "Low" ? value.riskLevel : "None",
    totalMatches: Math.max(0, Math.round(asNumber(value.totalMatches, 0))),
    findings
  };
}

function sanitizeWorkspaceDocument(value: unknown): WorkspaceDocument | null {
  if (!isRecord(value)) {
    return null;
  }

  const filePath = value.path;
  if (!isSupportedDocumentPath(filePath)) {
    return null;
  }

  return {
    id: filePath,
    name: asString(value.name, path.basename(filePath), 240),
    path: filePath,
    extension: getExtension(filePath),
    fileSizeBytes: Math.max(0, asNumber(value.fileSizeBytes, 0)),
    modifiedAt: asString(value.modifiedAt, "", 80),
    sha256: asString(value.sha256, "", 128),
    parser: asString(value.parser, "Filesystem only", 120),
    pageCount: asNullableNumber(value.pageCount),
    previewText: asString(value.previewText, "", previewCharacters),
    previewPages: Math.max(0, asNumber(value.previewPages, 0)),
    extractedCharacters: Math.max(0, asNumber(value.extractedCharacters, 0)),
    status:
      value.status === "Parsed locally" || value.status === "Metadata only" || value.status === "Error"
        ? value.status
        : "Metadata only",
    note: asString(value.note, "", 1000),
    ocr: sanitizeOcrResult(value.ocr),
    metadata: sanitizeMetadata(value.metadata),
    analysis: sanitizeAnalysis(value.analysis),
    extraction: sanitizeExtraction(value.extraction),
    pii: sanitizePiiScan(value.pii),
    review: sanitizeReviewState(value.review)
  };
}

export function sanitizeWorkspaceState(input: unknown): WorkspaceState | null {
  if (!isRecord(input) || input.version !== 1 || !Array.isArray(input.documents)) {
    return null;
  }

  if (input.documents.length > maxWorkspaceDocuments) return null;
  const documents: WorkspaceDocument[] = [];
  const paths = new Set<string>();
  for (const raw of input.documents) {
    const document = sanitizeWorkspaceDocument(raw);
    if (!document || paths.has(document.path)) return null;
    paths.add(document.path);
    documents.push(document);
  }

  return {
    version: 1,
    filterValue: asString(input.filterValue, "", 240),
    documents,
    savedAt: typeof input.savedAt === "string" && Number.isFinite(Date.parse(input.savedAt)) ? input.savedAt : ""
  };
}
