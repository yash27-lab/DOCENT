import assert from "node:assert/strict";
import { test } from "node:test";
import { highlightPreview } from "../src/workspace/preview-search";

test("preview search highlights literal repeated matches and preserves the exact source text", () => {
  const text = "Invoice C++ and c++. Other C.";
  const result = highlightPreview(text,"c++");
  assert.equal(result.count,2);
  assert.deepEqual(result.parts.filter(part=>part.matched).map(part=>part.text),["C++","c++"]);
  assert.equal(result.parts.map(part=>part.text).join(""),text);
  assert.equal(highlightPreview("A.B A-B","a.b").count,1);
  assert.equal(highlightPreview(text," ").count,0);
});
