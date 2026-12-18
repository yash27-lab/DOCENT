import test from "node:test";
import assert from "node:assert/strict";
import { getPdfOcrPageBudget, shouldRunPdfOcr } from "../electron/local-ocr";

test("runs OCR fallback when extracted PDF text is effectively empty", () => {
  assert.equal(shouldRunPdfOcr(" \n \n "), true);
});

test("runs OCR fallback when extracted PDF text is too weak for useful classification", () => {
  assert.equal(shouldRunPdfOcr("a b c 1 2 3"), true);
});

test("skips OCR fallback when extracted PDF text is already strong", () => {
  const text = `
    Request for Taxpayer Identification Number and Certification
    Name (as shown on your income tax return)
    Address (number, street, and apt. or suite no.)
    City, state, and ZIP code
  `;

  assert.equal(shouldRunPdfOcr(text), false);
});

test("caps PDF OCR to a bounded number of pages", () => {
  assert.equal(getPdfOcrPageBudget(1), 1);
  assert.equal(getPdfOcrPageBudget(2), 2);
  assert.equal(getPdfOcrPageBudget(8), 3);
});

test("strong non-Latin text does not trigger English OCR; page markers do not count as content", () => {
  assert.equal(shouldRunPdfOcr("文件内容".repeat(40)), false);
  assert.equal(shouldRunPdfOcr(Array.from({length: 40}, (_, i) => `-- ${i + 1} of 40 --`).join("\n")), true);
});

test("OCR never requests a nonexistent page from invalid page counts", () => {
  for (const count of [0, -1, 1.25, NaN, Infinity]) assert.equal(getPdfOcrPageBudget(count), 0);
});
