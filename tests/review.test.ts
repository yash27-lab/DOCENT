import assert from "node:assert/strict";
import { test } from "node:test";
import { canApprove, changeReviewNotes, changeReviewStatus, updateDocument } from "../src/workspace/review";
import { workspaceDocument } from "./fixtures/workspace";

const now = "2026-12-17T04:40:00.000Z";

test("only a successfully fingerprinted file can be approved", () => {
  const missing = workspaceDocument("example.pdf", { status: "Error", sha256: "" });
  const file = workspaceDocument("another.pdf");
  assert.equal(canApprove(missing), false);
  assert.equal(changeReviewStatus(missing, "Approved", now), missing);
  assert.equal(changeReviewStatus(file, "Approved", now).review.reviewedAt, now);
});

test("review decisions are idempotent and notes do not rewrite a decision date", () => {
  const file = changeReviewStatus(workspaceDocument("example.pdf"), "Approved", now);
  assert.equal(changeReviewStatus(file, "Approved", "later"), file);
  assert.equal(changeReviewNotes(file, "Checked.").review.reviewedAt, now);
  assert.equal(changeReviewStatus(file, "Pending", now).review.reviewedAt, null);
  const queue = [file];
  assert.equal(updateDocument(queue, file.id, (item) => changeReviewNotes(item, "")), queue);
});
