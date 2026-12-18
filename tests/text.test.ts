import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeDocumentText, truncateText } from "../shared/text";

test("document text normalizes both line endings and removes parser NULs", () => {
  assert.equal(normalizeDocumentText(" A\r\n B\rC\0  \n\n\nD "), "A\n B\nC\n\nD");
});

test("text limits preserve characters and never return half a surrogate pair", () => {
  assert.equal(truncateText("a😀b", 2), "a");
  assert.equal(truncateText("a😀b", 3), "a😀");
  assert.equal(truncateText("x\ud800y", 3), "x\ufffdy");
});
