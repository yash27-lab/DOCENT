import assert from "node:assert/strict";
import { test } from "node:test";
import { isSearchShortcut, revealDelta } from "../src/workspace/navigation";

test("selection reveal scrolls only the necessary distance inside its list", () => {
  assert.equal(revealDelta(100,400,150,190),0);
  assert.equal(revealDelta(100,400,70,110),-30);
  assert.equal(revealDelta(100,400,370,450),50);
});

test("search shortcut works on both desktop modifier keys without stealing other shortcuts", () => {
  const event = {key:"f",ctrlKey:false,metaKey:false,altKey:false,shiftKey:false};
  assert.equal(isSearchShortcut({...event,metaKey:true}),true);
  assert.equal(isSearchShortcut({...event,ctrlKey:true}),true);
  assert.equal(isSearchShortcut({...event,ctrlKey:true,shiftKey:true}),false);
  assert.equal(isSearchShortcut(event),false);
});
