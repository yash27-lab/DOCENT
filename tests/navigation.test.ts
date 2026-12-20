import assert from "node:assert/strict";
import { test } from "node:test";
import { isSearchShortcut, nearbySelection, revealDelta } from "../src/workspace/navigation";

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

test("removing a selected row keeps the nearest available review instead of resetting to the first row", () => {
  assert.equal(nearbySelection(["a","b","c","d"],["a","c","d"],"b"),"c");
  assert.equal(nearbySelection(["a","b","c"],["a","b"],"c"),"b");
  assert.equal(nearbySelection(["a","b","c"],["a","c"],"c"),"c");
  assert.equal(nearbySelection(["a"],[],"a"),null);
});
