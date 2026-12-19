import type { ReviewStatus } from "./contracts";

export const reviewStatuses = ["Pending", "Needs review", "Approved", "Rejected"] as const satisfies readonly ReviewStatus[];
export const reviewFilterOptions = ["All", "Awaiting review", ...reviewStatuses] as const;
export type ReviewFilter = (typeof reviewFilterOptions)[number];
export const queueSortOrders = ["added", "name", "size", "pages", "modified"] as const;
export type QueueSortOrder = (typeof queueSortOrders)[number];

export function isAwaitingReview(status: ReviewStatus): boolean {
  return status === "Pending" || status === "Needs review";
}

export type WorkspaceView = {
  reviewFilter: ReviewFilter;
  sortOrder: QueueSortOrder;
  selectedDocumentId: string | null;
};

export const defaultWorkspaceView: WorkspaceView = {
  reviewFilter: "All",
  sortOrder: "added",
  selectedDocumentId: null
};
