import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fingerprintDocument } from "../electron/document-snapshot";
import { readApprovedSources, verifyApprovedSources } from "../electron/source-verification";

test("approved-source verification detects actual changed contents and missing files", async (context) => {
  const dir = await mkdtemp(join(tmpdir(),"docent-approved-"));
  context.after(()=>rm(dir,{recursive:true,force:true}));
  const path = join(dir,"sample.pdf");
  await writeFile(path,"before");
  const source = {path,sha256:(await fingerprintDocument(path)).sha256};
  assert.deepEqual(await verifyApprovedSources(readApprovedSources([source])),[]);
  await writeFile(path,"after!");
  assert.deepEqual(await verifyApprovedSources([source,{path:join(dir,"missing.pdf"),sha256:source.sha256}]),
    [{path,reason:"Changed"},{path:join(dir,"missing.pdf"),reason:"Unavailable"}]);
  assert.throws(()=>readApprovedSources([source,source]),/Invalid/);
  assert.throws(()=>readApprovedSources([{path,sha256:"invalid"}]),/Invalid/);
});
