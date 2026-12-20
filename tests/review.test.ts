import assert from "node:assert/strict";
import { test } from "node:test";
import { canApprove, changeReviewNotes, changeReviewStatus, updateDocument } from "../src/workspace/review";
import { workspaceDocument } from "./fixtures/workspace";
import { sanitizeWorkspaceState } from "../electron/workspace-codec";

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

test("review decisions have durable timestamped history without copying notes or values", () => {
  const doc = workspaceDocument("example.pdf",{review:{status:"Pending",notes:"Synthetic private note",reviewedAt:null}});
  const approved = changeReviewStatus(doc,"Approved",now);
  assert.deepEqual(approved.review.activity,[{kind:"decision",at:now,sourceSha256:doc.sha256,from:"Pending",to:"Approved"}]);
  assert.ok(!JSON.stringify(approved.review.activity).includes(doc.review.notes));
  const restored = sanitizeWorkspaceState({version:1,documents:[approved]})?.documents[0];
  assert.deepEqual(restored?.review.activity,approved.review.activity);
  assert.equal(changeReviewStatus(approved,"Rejected","invalid"),approved);
});
