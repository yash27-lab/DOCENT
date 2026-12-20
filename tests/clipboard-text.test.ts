import assert from "node:assert/strict";
import { test } from "node:test";
import { clipboardText } from "../electron/clipboard-text";

test("copying chosen values preserves exact valid text and refuses unbounded or empty requests",()=>{
  assert.equal(clipboardText(" 12345.67 ")," 12345.67 ");
  for(const invalid of [""," ","x\0y","x".repeat(501),"\ud800",null]) assert.equal(clipboardText(invalid),null);
});
