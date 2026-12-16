import assert from "node:assert/strict";
import { test } from "node:test";
import { inspectInBatches } from "../src/workspace/intake";

test("inspects a large queue in order without crossing the IPC batch limit", async () => {
  const files = Array.from({ length: 53 }, (_, index) => `/fixtures/example-${index}.pdf`);
  const batchSizes: number[] = [];
  const positions: number[][] = [];
  const results = await inspectInBatches([...files, files[0]], async (paths) => {
    batchSizes.push(paths.length);
    return paths;
  }, (offset, total) => positions.push([offset, total]));
  assert.deepEqual(batchSizes, [24, 24, 5]);
  assert.deepEqual(positions, [[0, 53], [24, 53], [48, 53]]);
  assert.deepEqual(results, files);
});

test("does not request inspection for an empty queue", async () => {
  assert.deepEqual(await inspectInBatches([], async () => assert.fail("unexpected inspection")), []);
});
