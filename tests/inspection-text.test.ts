import assert from "node:assert/strict";
import { test } from "node:test";
import { getTextPageLimit, selectPdfPreview } from "../electron/inspection-text";

test("PDF preview requests never use zero or invalid page counts", () => {
  assert.equal(getTextPageLimit(5, 2), 2);
  assert.equal(getTextPageLimit(1, 2), 1);
  for (const value of [0, NaN, Infinity, -1, 1.5]) assert.throws(() => getTextPageLimit(value, 2), /PDF pages/);
});

test("the OCR fallback cannot replace a stronger or equally readable native preview", () => {
  const native = "Invoice number INV-2026";
  assert.deepEqual(selectPdfPreview(native, { status: "Completed", textPreview: "Page 1\nINV" }), { text: native, useOcr: false });
  assert.equal(selectPdfPreview("INV", { status: "Completed", textPreview: native }).useOcr, true);
  assert.equal(selectPdfPreview("INV", { status: "Failed", textPreview: native }).useOcr, false);
});
