import assert from "node:assert/strict";
import { test } from "node:test";
import { sanitizeWorkspaceState } from "../electron/workspace-codec";
import { invoiceFixture, workspaceDocument } from "./fixtures/workspace";
import { setFieldCorrection } from "../shared/field-review";

test("restores long paths and saved timestamps without changing the file identity", () => {
  const name = "example.pdf";
  const path = "/" + "folder/".repeat(340) + name;
  const savedAt = "2026-12-17T00:00:00.000Z";
  const restored = sanitizeWorkspaceState({ version: 1, savedAt, documents: [workspaceDocument(name, { path })] });
  assert.equal(restored?.documents[0].id, path);
  assert.equal(restored?.documents[0].path, path);
  assert.equal(restored?.savedAt, savedAt);
});

test("rejects ambiguous duplicate and nonlocal path records instead of dropping them", () => {
  const file = workspaceDocument("example.pdf");
  assert.equal(sanitizeWorkspaceState({ version: 1, documents: [file, file] }), null);
  assert.equal(sanitizeWorkspaceState({ version: 1, documents: [{ ...file, path: "relative.pdf" }] }), null);
  assert.equal(sanitizeWorkspaceState({ version: 1, documents: [{ ...file, path: "/bad\0.pdf" }] }), null);
  assert.equal(sanitizeWorkspaceState({ version: 2, documents: [file] }), null);
});

test("round-trips manual field edits without changing extracted values", () => {
  const original = invoiceFixture();
  const edited = setFieldCorrection(original, "total", "", "2026-12-17T04:42:00.000Z");
  const state = sanitizeWorkspaceState({ version: 1, documents: [edited] });
  assert.deepEqual(state?.documents[0].review, edited.review);
  assert.equal(state?.documents[0].extraction.fields[1].value, "45.00");
});

test("invalid correction data cannot leave the restored document approved", () => {
  const edited = setFieldCorrection(invoiceFixture(), "total", "99.00", "2026-12-17T04:42:00.000Z");
  const outdated = { ...edited, sha256: "c".repeat(64), review: { ...edited.review, status: "Approved" } };
  const state = sanitizeWorkspaceState({ version: 1, documents: [outdated] });
  assert.equal(state?.documents[0].review.status, "Needs review");
  assert.equal(state?.documents[0].review.reviewedAt, null);
  assert.deepEqual(state?.documents[0].review.corrections, []);
});

test("an approved snapshot with no source fingerprint must be checked again", () => {
  const file = { ...invoiceFixture(), sha256: "", status: "Error" };
  const state = sanitizeWorkspaceState({ version: 1, documents: [file] });
  assert.equal(state?.documents[0].review.status, "Needs review");
});

test("restores queue filters, sort order, and a valid selected file", () => {
  const file = invoiceFixture();
  const view = { reviewFilter: "Awaiting review", sortOrder: "name", selectedDocumentId: file.id, attentionFilter: "Edited fields" };
  const state = sanitizeWorkspaceState({ version: 1, documents: [file], view, filterValue: "invoice" });
  assert.deepEqual(state?.view, view);
  assert.equal(state?.filterValue, "invoice");
  const invalid = sanitizeWorkspaceState({ version: 1, documents: [file],
    view: { reviewFilter: "unknown", sortOrder: "unknown", selectedDocumentId: "/missing.pdf" } });
  assert.deepEqual(invalid?.view, { reviewFilter: "All", sortOrder: "added", selectedDocumentId: null, attentionFilter: "All files" });
});

test("restored metrics use valid counts and identifier findings never display unmasked saved examples", () => {
  const file = workspaceDocument("sample.pdf");
  const fixture = {...file, pageCount:-1, fileSizeBytes:1.5, sha256:"not-a-fingerprint",
    pii:{riskLevel:"None",totalMatches:100,findings:[{category:"Social Security number",count:2,examples:["536-22-1234","***-**-1234"]}]},
    ocr:{...file.ocr,pagesProcessed:15,pageLimit:2,durationMs:-30}};
  const restored = sanitizeWorkspaceState({version:1,documents:[fixture]})?.documents[0];
  assert.equal(restored?.pageCount,null);
  assert.equal(restored?.fileSizeBytes,0);
  assert.equal(restored?.sha256,"");
  assert.equal(restored?.ocr.pagesProcessed,2);
  assert.equal(restored?.ocr.durationMs,null);
  assert.equal(restored?.pii.totalMatches,2);
  assert.equal(restored?.analysis.sensitivity,"Restricted");
  assert.deepEqual(restored?.pii.findings[0].examples,["***-**-1234"]);
});

test("an ambiguous restored field key or invented missing value cannot keep an approval", () => {
  const original = invoiceFixture();
  for (const fields of [[...original.extraction.fields, original.extraction.fields[0]],
    original.extraction.fields.map(f=>f.key==="due_date"?{...f,value:"invented",validation:"Valid"}:f)]) {
    const restored = sanitizeWorkspaceState({version:1,documents:[{...original, extraction:{...original.extraction,fields}}]})?.documents[0];
    assert.equal(restored?.review.status,"Needs review");
    assert.equal(restored?.review.reviewedAt,null);
    assert.equal(new Set(restored?.extraction.fields.map(f=>f.key)).size,restored?.extraction.fields.length);
    assert.equal(restored?.extraction.fields.find(f=>f.key==="due_date")?.value,"");
  }
});
