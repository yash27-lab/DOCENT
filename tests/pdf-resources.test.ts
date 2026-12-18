import assert from "node:assert/strict";
import { test } from "node:test";
import { disposePdfTask } from "../electron/pdf-resources";

test("PDF loading tasks are destroyed even when loading or document cleanup fails", async () => {
  let destroyed = 0;
  const task = { destroy: async () => { destroyed++; } };
  await disposePdfTask(task, null);
  await disposePdfTask(task, {cleanup: () => { throw new Error("cleanup failed"); }});
  assert.equal(destroyed,2);
});
