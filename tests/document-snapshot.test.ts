import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fingerprintDocument, sameFileVersion } from "../electron/document-snapshot";

test("fingerprints a regular file and rejects a directory", async (context) => {
  const dir = await mkdtemp(join(tmpdir(), "docent-snapshot-"));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "sample.pdf");
  const data = Buffer.from("synthetic document");
  await writeFile(file, data);
  const result = await fingerprintDocument(file);
  assert.equal(result.size, data.length);
  assert.equal(result.sha256, createHash("sha256").update(data).digest("hex"));
  await assert.rejects(fingerprintDocument(dir), /regular file/);
});

test("file replacement or same-size modification invalidates the version", () => {
  const version = { dev: 1n, ino: 2n, size: 3n, mtimeNs: 4n, ctimeNs: 5n };
  assert.equal(sameFileVersion(version, { ...version }), true);
  assert.equal(sameFileVersion(version, { ...version, ino: 9n }), false);
  assert.equal(sameFileVersion(version, { ...version, ctimeNs: 9n }), false);
});

test("captured parser bytes and fingerprints come from the same read", async (context) => {
  const dir = await mkdtemp(join(tmpdir(), "docent-snapshot-"));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "sample.pdf");
  await writeFile(file, "first version");
  const captured = await fingerprintDocument(file, 128);
  await writeFile(file, "later version");
  assert.equal(captured.bytes?.toString(), "first version");
  assert.equal(captured.sha256, createHash("sha256").update(captured.bytes!).digest("hex"));
  assert.equal((await fingerprintDocument(file, 1)).bytes, null);
});

test("a named pipe with a document extension is refused before opening", { skip: process.platform === "win32" }, async (context) => {
  const dir = await mkdtemp(join(tmpdir(), "docent-snapshot-"));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const pipe = join(dir, "not-a-file.pdf");
  execFileSync("mkfifo", [pipe]);
  await assert.rejects(fingerprintDocument(pipe), /regular file/);
});

test("large files remain metadata-only without hashing or loading their contents", async (context) => {
  const dir = await mkdtemp(join(tmpdir(), "docent-snapshot-"));
  context.after(() => rm(dir, { recursive: true, force: true }));
  const file = join(dir, "sample.pdf");
  await writeFile(file, "more than the test limit");
  const result = await fingerprintDocument(file, 128, 2);
  assert.ok(result.size > 2);
  assert.equal(result.sha256, "");
  assert.equal(result.bytes, null);
});
