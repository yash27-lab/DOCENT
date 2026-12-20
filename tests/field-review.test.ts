import assert from "node:assert/strict";
import { test } from "node:test";
import { activeCorrections, fieldKeysForReview, fieldReviewSummary, fieldWarningCount, projectFieldValues, setFieldCorrection } from "../shared/field-review";
import { invoiceFixture } from "./fixtures/workspace";

const now = "2026-12-17T04:40:00.000Z";

test("manual values preserve the original extraction and reopen the review", () => {
  const source = invoiceFixture();
  const edited = setFieldCorrection(source, "total", "54.00", now);
  assert.equal(edited.extraction, source.extraction);
  assert.equal(edited.extraction.fields[1].value, "45.00");
  assert.deepEqual(activeCorrections(edited), [{
    fieldKey: "total", sourceTemplate: "Invoice", sourceSha256: source.sha256,
    sourceValue: "45.00", value: "54.00", correctedAt: now
  }]);
  assert.equal(edited.review.status, "Needs review");
  assert.equal(edited.review.reviewedAt, null);
  assert.equal(edited.review.notes, source.review.notes);
  assert.equal(setFieldCorrection(edited, "total", "54.00", "later"), edited);
});

test("blank values, missing fields, and reverting a correction stay distinct", () => {
  const source = invoiceFixture();
  const blank = setFieldCorrection(source, "total", "", now);
  assert.equal(activeCorrections(blank)[0].value, "");
  const filled = setFieldCorrection(blank, "due_date", "2026-12-18", now);
  assert.equal(activeCorrections(filled).length, 2);
  const cleared = setFieldCorrection(filled, "total", null, now);
  assert.deepEqual(activeCorrections(cleared).map((item) => item.fieldKey), ["due_date"]);
  assert.equal(setFieldCorrection(cleared, "unknown", "value", now), cleared);
});

test("corrections cannot be applied to another source file or a changed field", () => {
  const source = setFieldCorrection(invoiceFixture(), "total", "54.00", now);
  assert.deepEqual(activeCorrections({ ...source, sha256: "b".repeat(64) }), []);
  assert.deepEqual(activeCorrections({ ...source, status: "Error" }), []);
  assert.deepEqual(activeCorrections({ ...source, extraction: {
    ...source.extraction, fields: source.extraction.fields.map((field) => field.key === "total" ? { ...field, value: "99.00" } : field)
  } }), []);
});

test("manual edits reject invalid timestamps and do not split Unicode at the value limit", () => {
  const file = invoiceFixture();
  assert.equal(setFieldCorrection(file,"total","12","not a timestamp"),file);
  const prefix = "x".repeat(499);
  const edited = setFieldCorrection(file,"total",prefix+"😀","2026-12-18T00:00:00Z");
  assert.equal(activeCorrections(edited)[0].value,prefix);
});

test("field activity distinguishes manual changes and restoring a source without saving historical field values", () => {
  const original = invoiceFixture();
  const edited = setFieldCorrection(original,"total","57.25","2026-12-20T00:00:00Z");
  const restored = setFieldCorrection(edited,"total",null,"2026-12-20T00:01:00Z");
  assert.deepEqual(restored.review.activity?.map(item=>item.kind==="field"?item.action:null),["edited","restored"]);
  assert.ok(!JSON.stringify(restored.review.activity).includes("57.25"));
});

test("manual values use the known field format rule while preserving the source result", () => {
  const original = invoiceFixture();
  const source = {...original,extraction:{...original.extraction,fields:[{key:"amountDue",label:"Amount due",value:"45.00",confidence:84,status:"Extracted" as const,validation:"Valid" as const}]}};
  const valid = setFieldCorrection(source,"amountDue","12345.67","2026-12-20T00:00:00Z");
  const suspect = setFieldCorrection(source,"amountDue","123.456","2026-12-20T00:01:00Z");
  const blank = setFieldCorrection(source,"amountDue","","2026-12-20T00:02:00Z");
  assert.equal(projectFieldValues(valid)[0].valueValidation,"Valid");
  assert.equal(projectFieldValues(suspect)[0].valueValidation,"Suspect");
  assert.equal(projectFieldValues(suspect)[0].sourceValidation,"Valid");
  assert.equal(projectFieldValues(blank)[0].valueValidation,"Not checked");
});

test("format warnings follow the chosen value rather than an already corrected source value", () => {
  const original = invoiceFixture();
  const source = {...original,extraction:{...original.extraction,fields:[{key:"amountDue",label:"Amount due",value:"4.567",confidence:40,status:"Extracted" as const,validation:"Suspect" as const}]}};
  assert.equal(fieldWarningCount(source),1);
  assert.equal(fieldWarningCount(setFieldCorrection(source,"amountDue","45.00","2026-12-20T00:00:00Z")),0);
  assert.equal(fieldWarningCount(setFieldCorrection(source,"amountDue","45.999","2026-12-20T00:00:00Z")),1);
});

test("field review totals distinguish chosen edited values from missing fields", () => {
  const doc = setFieldCorrection(invoiceFixture(),"total","","2026-12-20T00:00:00Z");
  assert.deepEqual(fieldReviewSummary(doc),{source:1,manual:1,missing:1,warnings:0});
});

test("field filters keep intentional blanks in edits and actual missing values in attention", () => {
  const doc = setFieldCorrection(invoiceFixture(),"total","","2026-12-20T00:00:00Z");
  assert.deepEqual([...fieldKeysForReview(doc,"edited")],["total"]);
  assert.deepEqual([...fieldKeysForReview(doc,"attention")],["due_date"]);
});
