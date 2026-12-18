import assert from "node:assert/strict";
import { test } from "node:test";
import { createResourceCache } from "../electron/resource-cache";

test("a failed OCR worker initialization can be retried and reuse is safe", async () => {
  const events: string[] = [];
  let failure = true;
  const cache = createResourceCache(async (key) => {
    events.push("start " + key);
    if (failure) { failure = false; throw new Error("failed"); }
    return key;
  }, async key => { events.push("stop " + key); });
  await assert.rejects(cache.get("A"));
  const first = cache.get("A");
  assert.equal(first, cache.get("A"));
  assert.equal(await first,"A");
  assert.equal(await cache.get("B"),"B");
  await cache.clear();
  await cache.clear();
  assert.deepEqual(events, ["start A", "start A", "stop A", "start B", "stop B"]);
});
