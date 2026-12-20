import type { ReviewStatus } from "./contracts";

export const reviewStatuses = ["Pending", "Needs review", "Approved", "Rejected"] as const satisfies readonly ReviewStatus[];
export const reviewFilterOptions = ["All", "Awaiting review", ...reviewStatuses] as const;
export type ReviewFilter = (typeof reviewFilterOptions)[number];
export const queueSortOrders = ["added", "name", "size", "pages", "modified", "reviewActivity"] as const;
export type QueueSortOrder = (typeof queueSortOrders)[number];
export const attentionFilterOptions = ["All files", "Inspection issues", "Restricted", "Duplicates", "Edited fields", "Format warnings", "Missing fields"] as const;
export type AttentionFilter = (typeof attentionFilterOptions)[number];

export function isAwaitingReview(status: ReviewStatus): boolean {
  return status === "Pending" || status === "Needs review";
}

export type WorkspaceView = {
  reviewFilter: ReviewFilter;
  sortOrder: QueueSortOrder;
  attentionFilter: AttentionFilter;
  selectedDocumentId: string | null;
};

export const defaultWorkspaceView: WorkspaceView = {
  reviewFilter: "All",
  sortOrder: "added",
  attentionFilter: "All files",
  selectedDocumentId: null
};
