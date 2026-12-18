import assert from "node:assert/strict";
import { test } from "node:test";
import { runInspectionBatch } from "../electron/inspection-batch";
import { inspection } from "./fixtures/workspace";
import type { InspectionProgress } from "../shared/contracts";

test("progress arrives before each file is read, and failures do not lose other files", async () => {
  const positions: InspectionProgress[] = [];
  const files = ["/fixtures/missing.pdf", "/fixtures/sample.pdf"];
  const results = await runInspectionBatch(files, async (path, index) => {
    assert.equal(positions.at(-1)?.currentFileIndex, index);
    if (index === 1) throw new Error("File missing");
    return inspection("sample.pdf", { path });
  }, (path, note) => inspection("missing.pdf", { path, note, status: "Error" }), update => positions.push(update));
  assert.deepEqual(results.map(item => item.path), files);
  assert.equal(results[0].status, "Error");
  assert.match(positions.at(-1)?.detail ?? "", /1 need attention/);
});
