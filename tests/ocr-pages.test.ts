import assert from "node:assert/strict";
import { test } from "node:test";
import { collectOcrPages } from "../electron/ocr-pages";
import { createDefaultOcrResult } from "../electron/local-ocr";

test("a later OCR page failure retains previously recognized content and honest progress", async () => {
  const result = await collectOcrPages(3, async (number) => {
    if (number === 2) throw new Error("render failed");
    return { ...createDefaultOcrResult(), status: "Completed", textPreview: "Invoice value", extractedCharacters: 13, confidence: 80 };
  });
  assert.equal(result.pagesProcessed,1);
  assert.equal(result.text,"Page 1\nInvoice value");
  assert.equal(result.extractedCharacters,13);
  assert.equal(result.confidence,80);
  assert.equal(result.failure,"render failed");
});

test("blank completed pages do not invent recognized text or confidence", async () => {
  const result = await collectOcrPages(2, async () => ({ ...createDefaultOcrResult(), status: "Completed", textPreview: "  ", confidence: 0 }));
  assert.equal(result.pagesProcessed,2);
  assert.equal(result.text,"");
  assert.equal(result.confidence,null);
  assert.equal(result.failure,null);
});
