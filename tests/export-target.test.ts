import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, symlink, link, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { protectedExportPaths, writeExportSafely } from "../electron/export-target";

test("exports never replace a staged source or an alias of it", async (context) => {
  const dir = await mkdtemp(join(tmpdir(),"docent-export-"));
  context.after(()=>rm(dir,{recursive:true,force:true}));
  const source = join(dir,"source.csv");
  const alias = join(dir,"alias.csv");
  const hard = join(dir,"hard.csv");
  const output = join(dir,"output.csv");
  await writeFile(source,"original");
  await symlink(source,alias);
  await link(source,hard);
  for (const target of [source,alias,hard]) await assert.rejects(writeExportSafely(target,"export",[source]),/different/);
  await writeExportSafely(output,"export",[source]);
  assert.equal(await readFile(output,"utf8"),"export");
  assert.equal(await readFile(source,"utf8"),"original");
});

test("report exports protect original files outside the exported selection", async (context) => {
  const dir = await mkdtemp(join(tmpdir(),"docent-hidden-export-"));
  context.after(()=>rm(dir,{recursive:true,force:true}));
  const hidden = join(dir,"hidden.csv");
  const shown = join(dir,"shown.pdf");
  await writeFile(hidden,"original");
  const protectedPaths = protectedExportPaths(join(dir,"workspace.json"),[shown],[shown,hidden]);
  assert.ok(protectedPaths);
  await assert.rejects(writeExportSafely(hidden,"export",protectedPaths),/different/);
  assert.equal(await readFile(hidden,"utf8"),"original");
  assert.equal(protectedExportPaths("workspace.json",[],["relative.csv"]),null);
});
