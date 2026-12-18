import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { atomicWriteFile } from "../electron/atomic-write";
import { readBoundedDownload, readCachedLanguageData, validLanguageData } from "../electron/language-data";

test("only complete nonempty gzip language files are reused", async (context) => {
  const dir = await mkdtemp(join(tmpdir(), "docent-language-"));
  context.after(() => rm(dir, {recursive: true, force: true}));
  const file = join(dir, "eng.traineddata.gz");
  const valid = gzipSync("synthetic language data");
  assert.equal(validLanguageData(valid), true);
  const truncated = valid.subarray(0, valid.length - 4);
  assert.equal(validLanguageData(truncated), false);
  await atomicWriteFile(file, truncated);
  assert.equal(await readCachedLanguageData(file), false);
  await atomicWriteFile(file, valid);
  assert.equal(await readCachedLanguageData(file), true);
  assert.deepEqual(await readFile(file), valid);
  assert.deepEqual(await readdir(dir), ["eng.traineddata.gz"]);
});

test("language data downloads stop at their byte limits without trusting a missing header", async () => {
  assert.equal((await readBoundedDownload(new Response("abc"), 3)).toString(), "abc");
  await assert.rejects(readBoundedDownload(new Response("abcdef"), 3), /exceeds/);
  await assert.rejects(readBoundedDownload(new Response("x", {headers: {"content-length": "100"}}), 3), /exceeds/);
  await assert.rejects(readBoundedDownload(new Response("", {status: 503}), 3), /503/);
});
