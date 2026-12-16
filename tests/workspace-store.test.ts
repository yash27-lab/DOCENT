import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import type { WorkspaceState } from "../shared/contracts";
import { createWorkspaceStore } from "../electron/workspace-store";
import { workspaceDocument } from "./fixtures/workspace";

async function fixture(context: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), "docent-store-"));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "queue.json");
  const store = createWorkspaceStore(() => file, (value) =>
    (value as WorkspaceState | null)?.version === 1 ? (value as WorkspaceState) : null
  );
  return { dir, file, store };
}

function state(filterValue: string): WorkspaceState {
  return { version: 1, filterValue, savedAt: "", documents: [workspaceDocument("example.pdf")] };
}

test("serializes overlapping saves and restores the newest complete snapshot", async (context) => {
  const { store, dir } = await fixture(context);
  assert.equal(await store.load(), null);
  const writes = [store.save(state("first")), store.save(state("second")), store.save(state("latest"))];
  assert.deepEqual(await store.load(), state("latest"));
  await Promise.all(writes);
  assert.deepEqual(await readdir(dir), ["queue.json"]);
});

test("a bad workspace is reported without rewriting the existing file", async (context) => {
  const { store, file } = await fixture(context);
  for (const contents of ["{bad json", '{"version":2}']) {
    await writeFile(file, contents);
    await assert.rejects(store.load());
    assert.equal(await readFile(file, "utf8"), contents);
  }
});
