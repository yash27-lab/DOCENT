import type { FieldCorrection, ReviewedFieldValue, WorkspaceDocument } from "./contracts";
import { maxCorrectionLength } from "./limits";
import { truncateText } from "./text";
import { activityFingerprint, appendReviewActivity } from "./review-activity";
import { checkManualFieldFormat } from "../electron/extraction-templates";

export function hasFingerprint(document: Pick<WorkspaceDocument, "sha256">): boolean {
  return /^[a-f0-9]{64}$/i.test(document.sha256);
}

function hasEditableSource(document: WorkspaceDocument): boolean {
  return document.status === "Parsed locally" && hasFingerprint(document) && Boolean(document.extraction.template);
}

export function canEditFields(document: WorkspaceDocument): boolean {
  return hasEditableSource(document) && !document.review.requiresReinspection;
}

export function matchesFieldSource(document: WorkspaceDocument, correction: FieldCorrection): boolean {
  const field = document.extraction.fields.find((item) => item.key === correction.fieldKey);
  return hasEditableSource(document) && field !== undefined &&
    correction.sourceTemplate === document.extraction.template && correction.sourceSha256 === document.sha256 &&
    correction.sourceValue === field.value && correction.value !== field.value &&
    correction.value.length <= maxCorrectionLength && Number.isFinite(Date.parse(correction.correctedAt));
}

export function activeCorrections(document: WorkspaceDocument): FieldCorrection[] {
  const corrections = new Map<string, FieldCorrection>();
  for (const correction of document.review.corrections ?? []) {
    if (matchesFieldSource(document, correction)) corrections.set(correction.fieldKey, correction);
  }
  return [...corrections.values()];
}

export function setFieldCorrection(
  document: WorkspaceDocument,
  fieldKey: string,
  value: string | null,
  correctedAt: string
): WorkspaceDocument {
  const field = document.extraction.fields.find((item) => item.key === fieldKey);
  const template = document.extraction.template;
  if (!template || !field || !canEditFields(document) || !Number.isFinite(Date.parse(correctedAt))) return document;

  const corrections = activeCorrections(document);
  const previous = corrections.find((item) => item.fieldKey === fieldKey);
  const nextValue = value === null ? field.value : truncateText(value, maxCorrectionLength);
  if (nextValue === (previous?.value ?? field.value)) return document;
  const next = corrections.filter((item) => item.fieldKey !== fieldKey);
  if (nextValue !== field.value) {
    next.push({ fieldKey, sourceTemplate: template, sourceSha256: document.sha256, sourceValue: field.value, value: nextValue, correctedAt });
  }
  return {
    ...document,
    review: appendReviewActivity({ ...document.review, status: "Needs review", reviewedAt: null, recheckReason: "Fields edited", corrections: next }, {
      kind:"field", at:correctedAt, sourceSha256:activityFingerprint(document.sha256), fieldKey,
      action:nextValue === field.value ? "restored" : "edited"
    })
  };
}

export function projectFieldValues(document: WorkspaceDocument): ReviewedFieldValue[] {
  const corrections = new Map(activeCorrections(document).map((item) => [item.fieldKey, item]));
  return document.extraction.fields.map((field) => {
    const correction = corrections.get(field.key);
    const found = field.status === "Extracted" && Boolean(field.value);
    return {
      fieldKey: field.key, label: field.label, sourceValue: field.value, sourceStatus: field.status,
      sourceValidation: field.validation, value: correction?.value ?? field.value,
      valueSource: correction ? "Manual" : found ? "Extracted" : "Not found",
      valueValidation: correction ? checkManualFieldFormat(document.extraction.template, field.key, correction.value) : !found ? "Not checked" : field.validation,
      correctedAt: correction?.correctedAt ?? null
    };
  });
}

export function fieldWarningCount(document: WorkspaceDocument): number {
  return projectFieldValues(document).filter(field=>field.valueValidation === "Suspect").length;
}

export function missingFieldCount(document: WorkspaceDocument): number {
  return projectFieldValues(document).filter(field=>field.valueSource === "Not found").length;
}

export function fieldReviewSummary(document: WorkspaceDocument) {
  const counts = { source: 0, manual: 0, missing: 0, warnings: 0 };
  for (const field of projectFieldValues(document)) {
    if (field.valueSource === "Extracted") counts.source++;
    else if (field.valueSource === "Manual") counts.manual++;
    else counts.missing++;
    if (field.valueValidation === "Suspect") counts.warnings++;
  }
  return counts;
}

export type FieldReviewFilter = "all" | "attention" | "edited";

export function fieldKeysForReview(document: WorkspaceDocument, filter: FieldReviewFilter): Set<string> {
  return new Set(projectFieldValues(document).filter(field =>
    filter === "all" || (filter === "edited" ? field.valueSource === "Manual"
      : field.valueSource === "Not found" || field.valueValidation === "Suspect")
  ).map(field => field.fieldKey));
}
