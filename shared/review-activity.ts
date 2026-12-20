import type { ReviewActivity, ReviewReason, ReviewRecord, ReviewStatus } from "./contracts";
import { maxReviewActivityEntries } from "./limits";
import { reviewStatuses } from "./review-options";
import { countOr } from "./counts";

const reasons = new Set<ReviewReason | "Source rechecked">(["Fields edited", "File changed", "Inspection failed", "Extraction changed", "Source check failed", "Source rechecked"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function activityFingerprint(value: string): string | null {
  return /^[a-f0-9]{64}$/i.test(value) ? value.toLowerCase() : null;
}

export function decodeActivity(value: unknown): ReviewActivity | null {
  if (!isRecord(value) || typeof value.at !== "string" || value.at.length > 80 || !Number.isFinite(Date.parse(value.at))) return null;
  const common = {
    at: new Date(value.at).toISOString(),
    sourceSha256: typeof value.sourceSha256 === "string" ? activityFingerprint(value.sourceSha256) : null
  };
  if (value.kind === "decision" && reviewStatuses.includes(value.from as ReviewStatus) && reviewStatuses.includes(value.to as ReviewStatus)) {
    if (value.from === value.to) return null;
    return { ...common, kind:"decision", from:value.from as ReviewStatus, to:value.to as ReviewStatus };
  }
  if (value.kind === "field" && typeof value.fieldKey === "string" && /^[a-z0-9_\-]{1,80}$/i.test(value.fieldKey) &&
      (value.action === "edited" || value.action === "restored")) {
    return {...common,kind:"field",fieldKey:value.fieldKey,action:value.action};
  }
  if (value.kind === "recheck" && reasons.has(value.reason as ReviewReason | "Source rechecked")) {
    return {...common,kind:"recheck",reason:value.reason as ReviewReason | "Source rechecked"};
  }
  return null;
}

export function restoreActivity(value: unknown): ReviewActivity[] {
  if (!Array.isArray(value)) return [];
  return value.slice(-maxReviewActivityEntries).map(decodeActivity).filter((item): item is ReviewActivity => item !== null);
}

export function appendReviewActivity(review: ReviewRecord, next: ReviewActivity): ReviewRecord {
  const decoded = decodeActivity(next);
  if (!decoded) return review;
  const entries = [...(review.activity ?? []), decoded];
  const omitted = Math.min(Number.MAX_SAFE_INTEGER, countOr(review.activityOmitted) + Math.max(0, entries.length - maxReviewActivityEntries));
  return { ...review, activity: entries.slice(-maxReviewActivityEntries), ...(omitted ? {activityOmitted:omitted} : {}) };
}

export function activityLabel(event: ReviewActivity, labels: ReadonlyMap<string,string> = new Map()): string {
  if (event.kind === "decision") return `${event.from} → ${event.to}`;
  if (event.kind === "field") {
    const label = labels.get(event.fieldKey) ?? event.fieldKey.replace(/([a-z])([A-Z])/g,"$1 $2");
    return `${event.action === "restored" ? "Restored extracted value for" : "Edited"} ${label}`;
  }
  return event.reason === "Source rechecked" ? "Source checked again" : event.reason;
}

export function lastReviewActivityAt(review: ReviewRecord): string | null {
  return review.activity?.at(-1)?.at ?? review.reviewedAt ?? null;
}
