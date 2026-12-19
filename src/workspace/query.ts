import type { WorkspaceDocument } from "../../shared/contracts";
import { activeCorrections, hasFingerprint } from "../../shared/field-review";

import { isAwaitingReview, type AttentionFilter, type QueueSortOrder, type ReviewFilter } from "../../shared/review-options";
export { attentionFilterOptions, reviewFilterOptions, type AttentionFilter, type QueueSortOrder, type ReviewFilter } from "../../shared/review-options";

import { countFingerprint, countFingerprints } from "./summary";
import { canOpenSourceExtension } from "../../shared/document-types";

export function hasInspectionIssue(document: WorkspaceDocument): boolean {
  return document.status === "Error" || Boolean(document.review.requiresReinspection) || !hasFingerprint(document) ||
    document.ocr.status === "Partial" || document.ocr.status === "Failed" ||
    (document.status === "Metadata only" && canOpenSourceExtension(document.extension));
}

export function matchesAttention(document: WorkspaceDocument, filter: AttentionFilter, fingerprints: ReadonlyMap<string, number>): boolean {
  if (filter === "Inspection issues") return hasInspectionIssue(document);
  if (filter === "Restricted") return document.analysis.sensitivity === "Restricted";
  if (filter === "Duplicates") return countFingerprint(document, fingerprints) > 1;
  if (filter === "Edited fields") return activeCorrections(document).length > 0;
  return true;
}

const fileNameOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function normalizeSearch(value: string) {
  return value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
}

export function parseSearchTerms(search: string): string[] {
  const normalized = normalizeSearch(search).replace(/[“”]/g, '"');
  return [...normalized.matchAll(/"([^"]*)"?|[^\s"]+/g)]
    .map(match => (match[1] ?? match[0]).trim())
    .filter(Boolean);
}

function buildSearchText(item: WorkspaceDocument) {
  const corrections = activeCorrections(item);
  return normalizeSearch([
    item.name,
    item.extension,
    item.path,
    item.sha256,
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
    item.review.recheckReason ?? "",
    item.review.requiresReinspection ? "source needs inspection" : "",
    item.review.notes,
    corrections.length ? "edited fields" : "",
    corrections.map((correction) => correction.value).join(" ")
  ]
    .join(" "));
}

export function matchingDocuments(
  queue: readonly WorkspaceDocument[], search: string, attention: AttentionFilter,
  fingerprints: ReadonlyMap<string, number>
) {
  const terms = parseSearchTerms(search);
  return queue.filter(document => {
    if (!matchesAttention(document, attention, fingerprints)) return false;
    if (!terms.length) return true;
    const text = buildSearchText(document);
    return terms.every(term => text.includes(term));
  });
}

export function countReviewFilters(documents: readonly WorkspaceDocument[]) {
  const counts = new Map<ReviewFilter, number>([["All", documents.length], ["Awaiting review", 0]]);
  for (const item of documents) {
    counts.set(item.review.status, (counts.get(item.review.status) ?? 0) + 1);
    if (isAwaitingReview(item.review.status)) counts.set("Awaiting review", (counts.get("Awaiting review") ?? 0) + 1);
  }
  return counts;
}

export function reviewDocuments(
  documents: readonly WorkspaceDocument[], reviewFilter: ReviewFilter, sort: QueueSortOrder
) {
  const items = documents.filter(document => reviewFilter === "All" ||
    (reviewFilter === "Awaiting review" ? isAwaitingReview(document.review.status) : document.review.status === reviewFilter));
  if (sort === "name") items.sort((left, right) => fileNameOrder.compare(left.name, right.name));
  if (sort === "size") items.sort((left, right) => right.fileSizeBytes - left.fileSizeBytes);
  if (sort === "pages") items.sort((left, right) => (right.pageCount ?? -1) - (left.pageCount ?? -1));
  if (sort === "modified") items.sort((left,right) => {
    const a = Date.parse(left.modifiedAt), b = Date.parse(right.modifiedAt);
    const timeA = Number.isFinite(a) ? a : -Infinity, timeB = Number.isFinite(b) ? b : -Infinity;
    return timeA === timeB ? 0 : timeA > timeB ? -1 : 1;
  });
  return items;
}

export function visibleDocuments(
  queue: readonly WorkspaceDocument[], search: string, reviewFilter: ReviewFilter, sort: QueueSortOrder,
  attention: AttentionFilter = "All files", fingerprints: ReadonlyMap<string, number> = countFingerprints(queue)
) {
  return reviewDocuments(matchingDocuments(queue, search, attention, fingerprints), reviewFilter, sort);
}

function adjacentReviewDocument(documents: readonly WorkspaceDocument[], selectedId: string | null, direction: 1 | -1): WorkspaceDocument | null {
  if (!documents.length) return null;
  const index = documents.findIndex(document => document.id === selectedId);
  const origin = index < 0 ? (direction === 1 ? -1 : 0) : index;
  for (let distance = 1; distance <= documents.length; distance++) {
    const candidate = documents[(origin + direction * distance + 2 * documents.length) % documents.length];
    if (candidate.id !== selectedId && isAwaitingReview(candidate.review.status)) return candidate;
  }
  return null;
}

export function nextReviewDocument(documents: readonly WorkspaceDocument[], selectedId: string | null) {
  return adjacentReviewDocument(documents, selectedId, 1);
}

export function previousReviewDocument(documents: readonly WorkspaceDocument[], selectedId: string | null) {
  return adjacentReviewDocument(documents, selectedId, -1);
}
