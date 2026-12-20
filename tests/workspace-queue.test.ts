import assert from "node:assert/strict";
import { test } from "node:test";
import { maxWorkspaceDocuments } from "../shared/limits";
import type { ReviewRecord } from "../shared/contracts";
import { applyReinspection, markUnverifiedSources, mergeInspectedDocuments } from "../src/workspace/queue";
import { inspection, invoiceFixture, workspaceDocument } from "./fixtures/workspace";
import { activeCorrections, canEditFields, setFieldCorrection } from "../shared/field-review";
import { changeReviewStatus } from "../src/workspace/review";
import { sanitizeWorkspaceState } from "../electron/workspace-codec";

const approval: ReviewRecord = { status: "Approved", notes: "Checked against source.", reviewedAt: "2026-01-01T00:00:00.000Z" };

test("a refresh keeps an approval only for the same successfully inspected bytes", () => {
  const previous = workspaceDocument("example.pdf", { review: approval });
  const [unchanged] = mergeInspectedDocuments([previous], [inspection(previous.name)]).queue;
  assert.deepEqual(unchanged.review, approval);

  const at = "2026-12-20T00:00:00.000Z";
  const [changed] = mergeInspectedDocuments([previous], [inspection(previous.name, { sha256: "b".repeat(64) })], at).queue;
  assert.deepEqual(changed.review, { status: "Needs review", notes: approval.notes, reviewedAt: null, recheckReason: "File changed",
    activity:[{kind:"recheck",reason:"File changed",at,sourceSha256:"b".repeat(64)}] });

  const [failed] = applyReinspection([previous], [inspection(previous.name, { status: "Error", sha256: "" })]);
  assert.equal(failed.review.status, "Needs review");
  assert.equal(failed.review.reviewedAt, null);
});

test("reinspection preserves the order and rows that did not return a result", () => {
  const first = workspaceDocument("first.pdf");
  const second = workspaceDocument("second.pdf");
  const updated = inspection(second.name, { pageCount: 4 });
  const result = applyReinspection([first, second], [updated, inspection("other.pdf")]);
  assert.equal(result.length, 2);
  assert.equal(result[0], first);
  assert.equal(result[1].pageCount, 4);
});

test("a repeated path is staged once and the later result wins", () => {
  const retained = workspaceDocument("retained.pdf");
  const queue = mergeInspectedDocuments([retained], [inspection("new.pdf"), inspection("new.pdf", { pageCount: 3 })]).queue;
  assert.deepEqual(queue.map((item) => [item.name, item.pageCount]), [["new.pdf", 3], ["retained.pdf", 1]]);
});

test("a full queue never drops previous review records to make room for new files", () => {
  const queue = Array.from({ length: maxWorkspaceDocuments }, (_, index) => workspaceDocument(`file-${index}.pdf`, { review: approval }));
  const refreshing = inspection(queue[0].name, { pageCount: 2 });
  const result = mergeInspectedDocuments(queue, [inspection("new.pdf"), refreshing]);
  assert.equal(result.added, 0);
  assert.equal(result.updated, 1);
  assert.equal(result.skipped, 1);
  assert.equal(result.queue.length, maxWorkspaceDocuments);
  assert.equal(result.queue[0].pageCount, 2);
  assert.deepEqual(result.queue.map((item) => item.review), queue.map((item) => item.review));
});

test("a same-file refresh preserves manual corrections only for unchanged field sources", () => {
  const previous = setFieldCorrection(invoiceFixture(), "total", "54.00", "2026-12-17T04:44:00.000Z");
  const same = applyReinspection([previous], [{ ...previous, ocr: { ...previous.ocr, durationMs: 120 } }])[0];
  assert.deepEqual(same.review, previous.review);

  const changed = { ...previous, extraction: { ...previous.extraction,
    fields: previous.extraction.fields.map((field) => field.key === "total" ? { ...field, value: "46.00" } : field)
  } };
  const refreshed = applyReinspection([previous], [changed])[0];
  assert.deepEqual(refreshed.review.corrections, []);
  assert.equal(refreshed.review.recheckReason, "Extraction changed");
  assert.equal(refreshed.review.notes, previous.review.notes);
});

test("new bytes clear old field edits and changed inspection results reopen an approval", () => {
  const file = invoiceFixture();
  const edited = setFieldCorrection(file, "total", "54.00", "2026-12-17T04:44:00.000Z");
  const newer = applyReinspection([edited], [{ ...file, sha256: "e".repeat(64) }])[0];
  assert.equal(newer.review.recheckReason, "File changed");
  assert.deepEqual(newer.review.corrections, []);

  const classified = applyReinspection([file], [{ ...file, analysis: { ...file.analysis, sensitivity: "Restricted" } }])[0];
  assert.equal(classified.review.status, "Needs review");
  assert.equal(classified.review.recheckReason, "Extraction changed");
});

test("failed source verification requires reinspection before approval or further field edits", () => {
  const original = invoiceFixture();
  const edited = setFieldCorrection(original,"total","99.00","2026-12-18T00:00:00Z");
  const approved = changeReviewStatus(edited,"Approved","2026-12-18T00:01:00Z");
  const blocked = markUnverifiedSources([approved],[{path:approved.path,reason:"Changed"}])[0];
  assert.equal(blocked.review.status,"Needs review");
  assert.equal(canEditFields(blocked),false);
  assert.equal(changeReviewStatus(blocked,"Approved","2026-12-18T00:02:00Z"),blocked);
  assert.equal(activeCorrections(blocked)[0].value,"99.00");
  assert.equal(sanitizeWorkspaceState({version:1,documents:[blocked]})?.documents[0].review.requiresReinspection,true);
  const refreshed = applyReinspection([blocked],[original])[0];
  assert.equal(refreshed.review.requiresReinspection,undefined);
  assert.equal(refreshed.review.status,"Needs review");
  assert.equal(canEditFields(refreshed),true);
});

test("reinspection retains earlier decisions when a changed source reopens review", () => {
  const approved = changeReviewStatus(workspaceDocument("sample.pdf"),"Approved","2026-12-20T00:00:00Z");
  const refreshed = applyReinspection([approved],[{...approved,sha256:"b".repeat(64)}],"2026-12-20T00:03:00Z")[0];
  assert.equal(refreshed.review.activity?.[0].kind,"decision");
  assert.equal(refreshed.review.activity?.[1].kind,"recheck");
  assert.equal(refreshed.review.activity?.[1].sourceSha256,"b".repeat(64));
});

test("failed source checks record one reopening event rather than duplicate warnings", () => {
  const doc = invoiceFixture();
  const problem = {path:doc.path,reason:"Changed" as const};
  const blocked = markUnverifiedSources([doc],[problem],"2026-12-20T00:01:00Z")[0];
  assert.equal(blocked.review.activity?.length,1);
  assert.equal(blocked.review.activity?.[0].kind,"recheck");
  assert.equal(markUnverifiedSources([blocked],[problem],"2026-12-20T00:02:00Z")[0],blocked);
});
