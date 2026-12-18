import path from "node:path";
import { truncateText } from "../shared/text";
import { maxCorrectionLength, maxReviewNotesLength, maxWorkspaceDocuments, previewCharacters } from "../shared/limits";
import type { FieldCorrection, ReviewReason, ReviewRecord, ReviewStatus, WorkspaceDocument, WorkspaceState } from "../shared/contracts";
import { hasFingerprint, matchesFieldSource } from "../shared/field-review";
import type { DocumentAnalysis, DocumentMetadata, PiiScan, StructuredExtraction } from "./document-intelligence";
import { sanitizeOcrResult } from "./local-ocr";
import { createEmptyPiiScan, riskFromFindings, type PiiCategory } from "./pii-detection";
import { countOr, nullableCount } from "../shared/counts";
import { getExtension, isSupportedDocumentPath } from "./document-paths";
import { defaultWorkspaceView, queueSortOrders, reviewFilterOptions, type WorkspaceView } from "../shared/review-options";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown, fallback = "", maxLength = 2000) {
  if (typeof value !== "string") {
    return fallback;
  }

  return truncateText(value, maxLength);
}

function asNumber(value: unknown, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asStringArray(value: unknown, maxItems = 16, maxLength = 180) {
  if (!Array.isArray(value)) {
    return [];
  }

  return value
    .filter((entry): entry is string => typeof entry === "string")
    .slice(0, maxItems)
    .map((entry) => truncateText(entry, maxLength));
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
    reviewedAt: value.status !== "Pending" && typeof value.reviewedAt === "string" && Number.isFinite(Date.parse(value.reviewedAt)) ? value.reviewedAt : null
  };
}

const reviewReasons = new Set<ReviewReason>(["Fields edited", "File changed", "Inspection failed", "Extraction changed"]);

function readCorrections(document: WorkspaceDocument, input: unknown) {
  const corrections: FieldCorrection[] = [];
  let invalid = false;
  const seen = new Set<string>();
  if (!Array.isArray(input)) return { corrections, invalid: true };
  if (input.length > document.extraction.fields.length) invalid = true;
  for (const entry of input.slice(0, 24)) {
    if (!isRecord(entry) || typeof entry.fieldKey !== "string" || typeof entry.sourceTemplate !== "string" ||
      typeof entry.sourceSha256 !== "string" || typeof entry.sourceValue !== "string" ||
      typeof entry.value !== "string" || entry.value.length > maxCorrectionLength ||
      typeof entry.correctedAt !== "string") {
      invalid = true;
      continue;
    }
    const correction: FieldCorrection = {
      fieldKey: entry.fieldKey, sourceTemplate: entry.sourceTemplate, sourceSha256: entry.sourceSha256,
      sourceValue: entry.sourceValue, value: entry.value, correctedAt: entry.correctedAt
    };
    if (seen.has(correction.fieldKey) || !matchesFieldSource(document, correction)) {
      invalid = true;
      continue;
    }
    seen.add(correction.fieldKey);
    corrections.push(correction);
  }
  return { corrections, invalid };
}

function restoreReview(document: WorkspaceDocument, input: unknown): ReviewRecord {
  let review = document.review;
  if (isRecord(input)) {
    if (input.recheckReason && review.status === "Needs review" && reviewReasons.has(input.recheckReason as ReviewReason)) {
      review = { ...review, recheckReason: input.recheckReason as ReviewReason };
    }
    if (input.corrections !== undefined) {
      const { corrections, invalid } = readCorrections(document, input.corrections);
      review = { ...review, corrections };
      if (invalid) review = { ...review, status: "Needs review", reviewedAt: null, recheckReason: "Extraction changed" };
    }
  }
  if (review.status === "Approved" && (document.status === "Error" || !hasFingerprint(document))) {
    review = { ...review, status: "Needs review", reviewedAt: null, recheckReason: "Inspection failed" };
  }
  return review;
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

const maskedExamples: Record<PiiCategory, RegExp> = {
  "Social Security number": /^\*\*\*-\*\*-\d{4}$/,
  "Employer identification number": /^\*\*-\*\*\*\d{4}$/,
  "Credit card number": /^\*\*\*\* \d{4}$/,
  "Bank routing number": /^\*{5}\d{4}$/,
  "Email address": /^[a-z0-9]\*\*\*@[a-z0-9.-]+$/i,
  "Phone number": /^\(\*\*\*\) \*\*\*-\d{4}$/,
  "Date of birth": /^\*\*\/\*\*\/\*\*\*\*$/
};

function sanitizePiiScan(value: unknown): PiiScan {
  if (!isRecord(value)) return createEmptyPiiScan();
  const categories = new Map<PiiCategory, PiiScan["findings"][number]>();
  for (const entry of Array.isArray(value.findings) ? value.findings.slice(0, 16) : []) {
    if (!isRecord(entry) || typeof entry.category !== "string" || !piiCategories.has(entry.category)) continue;
    const category = entry.category as PiiCategory;
    const count = countOr(entry.count);
    if (!count) continue;
    const previous = categories.get(category);
    const examples = [...new Set([...(previous?.examples ?? []), ...asStringArray(entry.examples, 3, 80)
      .filter((example) => maskedExamples[category].test(example))])].slice(0, 3);
    categories.set(category, { category, count: Math.max(previous?.count ?? 0, count), examples });
  }
  const findings = [...categories.values()];
  const computedRisk = riskFromFindings(findings);
  return {
    riskLevel: value.riskLevel === "High" || computedRisk === "High" ? "High" : computedRisk === "Low" || value.riskLevel === "Low" ? "Low" : "None",
    totalMatches: findings.reduce((sum, item) => Math.min(Number.MAX_SAFE_INTEGER, sum + item.count), 0),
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

  const document: WorkspaceDocument = {
    id: filePath,
    name: asString(value.name, path.basename(filePath), 240),
    path: filePath,
    extension: getExtension(filePath),
    fileSizeBytes: countOr(value.fileSizeBytes),
    modifiedAt: asString(value.modifiedAt, "", 80),
    sha256: typeof value.sha256 === "string" && /^[a-f0-9]{64}$/i.test(value.sha256) ? value.sha256.toLowerCase() : "",
    parser: asString(value.parser, "Filesystem only", 120),
    pageCount: nullableCount(value.pageCount),
    previewText: asString(value.previewText, "", previewCharacters),
    previewPages: Math.min(countOr(value.previewPages), nullableCount(value.pageCount) ?? Number.MAX_SAFE_INTEGER),
    extractedCharacters: countOr(value.extractedCharacters),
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
  if (document.pii.riskLevel === "High") document.analysis.sensitivity = "Restricted";
  return { ...document, review: restoreReview(document, value.review) };
}

function sanitizeWorkspaceView(input: unknown, documents: readonly WorkspaceDocument[]): WorkspaceView {
  if (!isRecord(input)) return { ...defaultWorkspaceView };
  const reviewFilter = reviewFilterOptions.find((option) => option === input.reviewFilter) ?? defaultWorkspaceView.reviewFilter;
  const sortOrder = queueSortOrders.find((option) => option === input.sortOrder) ?? defaultWorkspaceView.sortOrder;
  const selectedDocumentId = documents.find((document) => document.id === input.selectedDocumentId)?.id ?? null;
  return { reviewFilter, sortOrder, selectedDocumentId };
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
    view: sanitizeWorkspaceView(input.view, documents),
    savedAt: typeof input.savedAt === "string" && Number.isFinite(Date.parse(input.savedAt)) ? input.savedAt : ""
  };
}
