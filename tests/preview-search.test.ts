import assert from "node:assert/strict";
import { test } from "node:test";
import { highlightPreview, sourcePreviewQuery, wrapPreviewMatch } from "../src/workspace/preview-search";
import { describePreviewCoverage } from "../src/workspace/preview-coverage";
import { workspaceDocument } from "./fixtures/workspace";

test("preview search highlights literal repeated matches and preserves the exact source text", () => {
  const text = "Invoice C++ and c++. Other C.";
  const result = highlightPreview(text,"c++");
  assert.equal(result.count,2);
  assert.deepEqual(result.parts.filter(part=>part.matched).map(part=>part.text),["C++","c++"]);
  assert.equal(result.parts.map(part=>part.text).join(""),text);
  assert.equal(highlightPreview("A.B A-B","a.b").count,1);
  assert.equal(highlightPreview(text," ").count,0);
});

test("preview coverage distinguishes shortened text and incomplete OCR from a completely read page set", () => {
  const original = workspaceDocument("sample.pdf",{pageCount:8,previewPages:2,previewText:"example",extractedCharacters:5008});
  assert.equal(describePreviewCoverage(original,"primary"),"Text from 2 of 8 pages. The displayed text is shortened.");
  const partial = {...original,ocr:{...original.ocr,status:"Partial" as const,pagesProcessed:1,textPreview:"OCR",extractedCharacters:3}};
  assert.equal(describePreviewCoverage(partial,"ocr"),"Text from 1 of 8 pages. OCR did not finish every scheduled page.");
  assert.equal(describePreviewCoverage(original,"ocr"),"");
});

test("source preview jump is offered only when the actual read value is present", () => {
  const doc = workspaceDocument("sample.pdf",{previewText:"Invoice total 123.45"});
  assert.equal(sourcePreviewQuery(doc,"123.45"),"123.45");
  assert.equal(sourcePreviewQuery(doc,"edited value"),null);
});

test("preview match navigation wraps consistently in either direction", () => {
  assert.equal(wrapPreviewMatch(0,-1,5),4);
  assert.equal(wrapPreviewMatch(4,1,5),0);
  assert.equal(wrapPreviewMatch(0,1,0),0);
});
