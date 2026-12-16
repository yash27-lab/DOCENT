import assert from "node:assert/strict";
import { test } from "node:test";
import { visibleDocuments } from "../src/workspace/query";
import { workspaceDocument } from "./fixtures/workspace";

test("matches all search terms across the name, extracted text, and review notes", () => {
  const invoice = workspaceDocument("Invoice 2.pdf", {
    previewText: "Fictional vendor",
    review: { status: "Needs review", notes: "Amount unclear", reviewedAt: null }
  });
  const other = workspaceDocument("Invoice 10.pdf", { previewText: "Fictional vendor" });
  assert.deepEqual(visibleDocuments([invoice, other], "ＦＩＣＴＩＯＮＡＬ unclear", "Needs review", "name"), [invoice]);
  assert.deepEqual(visibleDocuments([invoice, other], "fictional unclear", "Pending", "name"), []);
});

test("sorts numbered names naturally and keeps unknown page counts last", () => {
  const ten = workspaceDocument("Invoice 10.pdf", { pageCount: null });
  const two = workspaceDocument("Invoice 2.pdf", { pageCount: 0 });
  const queue = [ten, two];
  assert.deepEqual(visibleDocuments(queue, " ", "All", "name"), [two, ten]);
  assert.deepEqual(visibleDocuments(queue, "", "All", "pages"), [two, ten]);
  assert.deepEqual(queue, [ten, two]);
});
