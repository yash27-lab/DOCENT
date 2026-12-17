import type { ReviewStatus, WorkspaceDocument } from "../../shared/contracts";
import { activeCorrections } from "../../shared/field-review";

export const reviewFilterOptions = ["All", "Pending", "Needs review", "Approved", "Rejected"] as const satisfies readonly ("All" | ReviewStatus)[];
export type ReviewFilter = (typeof reviewFilterOptions)[number];
export type QueueSortOrder = "added" | "name" | "size" | "pages";

const fileNameOrder = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

function normalizeSearch(value: string) {
  return value.normalize("NFKC").toLowerCase();
}

function buildSearchText(item: WorkspaceDocument) {
  const corrections = activeCorrections(item);
  return normalizeSearch([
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
    item.review.notes,
    corrections.length ? "edited fields" : "",
    corrections.map((correction) => correction.value).join(" ")
  ]
    .join(" "));
}

export function visibleDocuments(
  queue: readonly WorkspaceDocument[],
  search: string,
  reviewFilter: ReviewFilter,
  sort: QueueSortOrder
) {
  const terms = normalizeSearch(search).trim().split(/\s+/).filter(Boolean);
  const items = queue.filter((document) => {
    if (reviewFilter !== "All" && document.review.status !== reviewFilter) return false;
    if (terms.length === 0) return true;
    const text = buildSearchText(document);
    return terms.every((term) => text.includes(term));
  });
  if (sort === "name") items.sort((left, right) => fileNameOrder.compare(left.name, right.name));
  if (sort === "size") items.sort((left, right) => right.fileSizeBytes - left.fileSizeBytes);
  if (sort === "pages") items.sort((left, right) => (right.pageCount ?? -1) - (left.pageCount ?? -1));
  return items;
}
