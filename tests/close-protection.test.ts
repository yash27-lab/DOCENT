import assert from "node:assert/strict";
import { test } from "node:test";
import { hasUnfinishedWork } from "../src/workspace/useCloseProtection";

test("closing is protected while inspections, exports, drafts, or autosave remain unfinished", () => {
  const settled = {dirty:false,draftOpen:false,inspecting:false,exporting:false};
  assert.equal(hasUnfinishedWork(settled),false);
  for(const key of Object.keys(settled)) assert.equal(hasUnfinishedWork({...settled,[key]:true}),true);
});
