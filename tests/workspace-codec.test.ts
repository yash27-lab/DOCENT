import assert from "node:assert/strict";
import { test } from "node:test";
import { sanitizeWorkspaceState } from "../electron/workspace-codec";
import { workspaceDocument } from "./fixtures/workspace";

test("restores long paths and saved timestamps without changing the file identity", () => {
  const name = "example.pdf";
  const path = "/" + "folder/".repeat(340) + name;
  const savedAt = "2026-12-17T00:00:00.000Z";
  const restored = sanitizeWorkspaceState({ version: 1, savedAt, documents: [workspaceDocument(name, { path })] });
  assert.equal(restored?.documents[0].id, path);
  assert.equal(restored?.documents[0].path, path);
  assert.equal(restored?.savedAt, savedAt);
});

test("rejects ambiguous duplicate and nonlocal path records instead of dropping them", () => {
  const file = workspaceDocument("example.pdf");
  assert.equal(sanitizeWorkspaceState({ version: 1, documents: [file, file] }), null);
  assert.equal(sanitizeWorkspaceState({ version: 1, documents: [{ ...file, path: "relative.pdf" }] }), null);
  assert.equal(sanitizeWorkspaceState({ version: 1, documents: [{ ...file, path: "/bad\0.pdf" }] }), null);
  assert.equal(sanitizeWorkspaceState({ version: 2, documents: [file] }), null);
});
