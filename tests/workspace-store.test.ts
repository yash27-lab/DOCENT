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

test("a failed save does not block future successful saves", async (context) => {
  const { dir, file } = await fixture(context);
  const obstruction = join(dir, "not-a-directory");
  await writeFile(obstruction, "synthetic");
  let destination = join(obstruction, "queue.json");
  const store = createWorkspaceStore(() => destination, (value) => value as WorkspaceState);
  await assert.rejects(store.save(state("first")));
  destination = file;
  await store.save(state("recovered"));
  assert.deepEqual(await store.load(), state("recovered"));
});

test("oversized workspace data is refused without replacing the last saved snapshot", async (context) => {
  const {file} = await fixture(context);
  const contents = JSON.stringify(state("saved"),null,2)+"\n";
  const store = createWorkspaceStore(()=>file,(value)=>value as WorkspaceState, Buffer.byteLength(contents));
  await store.save(state("saved"));
  await assert.rejects(store.save(state("x".repeat(5000))), /limit/);
  assert.equal(await readFile(file,"utf8"), contents);
  await writeFile(file,"x".repeat(5000));
  await assert.rejects(store.load(),/limit/);
  assert.equal((await readFile(file)).length,5000);
});
