import assert from "node:assert/strict";
import { test } from "node:test";
import { revealDelta } from "../src/workspace/navigation";

test("selection reveal scrolls only the necessary distance inside its list", () => {
  assert.equal(revealDelta(100,400,150,190),0);
  assert.equal(revealDelta(100,400,70,110),-30);
  assert.equal(revealDelta(100,400,370,450),50);
});
