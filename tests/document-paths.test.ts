import assert from "node:assert/strict";
import { mkdtemp, mkdir, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { existingDocumentPath, existingPreviewPath } from "../electron/document-paths";

test("opening source files is limited to supported local file paths", async (context) => {
  const root = await mkdtemp(join(tmpdir(), "docent-paths-"));
  context.after(() => rm(root, { recursive: true, force: true }));
  const pdf = join(root, "sample.PDF");
  const csv = join(root, "sample.csv");
  const other = join(root, "other.txt");
  const link = join(root, "link.pdf");
  const directory = join(root, "directory.pdf");
  await Promise.all([writeFile(pdf, "synthetic"), writeFile(csv, "synthetic"), writeFile(other, "synthetic"), mkdir(directory)]);
  await symlink(other, link);
  assert.equal(await existingPreviewPath(pdf), await realpath(pdf));
  assert.equal(await existingDocumentPath(csv), csv);
  assert.equal(await existingPreviewPath(csv), null);
  assert.equal(await existingPreviewPath(link), null);
  assert.equal(await existingPreviewPath(directory), null);
  assert.equal(await existingPreviewPath(join(root, "missing.pdf")), null);
  assert.equal(await existingPreviewPath("https://example.invalid/sample.pdf"), null);
});
