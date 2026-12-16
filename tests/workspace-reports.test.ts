import assert from "node:assert/strict";
import { test } from "node:test";
import { buildInspectionReport, buildQueueCsv, escapeCsvValue } from "../src/workspace/reports";
import { countFingerprints } from "../src/workspace/summary";
import { workspaceDocument } from "./fixtures/workspace";

test("failed inspections with no fingerprint are not reported as duplicates", () => {
  const queue = [
    workspaceDocument("first.pdf", { sha256: "", status: "Error", pageCount: null }),
    workspaceDocument("second.pdf", { sha256: "", status: "Error", pageCount: null }),
    workspaceDocument("copy-a.pdf"),
    workspaceDocument("copy-b.pdf")
  ];
  const report = buildInspectionReport(queue, countFingerprints(queue), "  copy ");
  assert.equal(report.summary.activeFilter, "copy");
  assert.equal(report.summary.issues, 2);
  assert.equal(report.summary.duplicates, 2);
  assert.deepEqual(report.documents.map((document) => document.duplicateCount), [0, 0, 2, 2]);
  assert.equal(report.documents.length, 4);
});

test("CSV quotes punctuation and treats text beginning with spreadsheet formula markers as text", () => {
  assert.equal(escapeCsvValue('Example, "draft"'), '"Example, ""draft"""');
  assert.equal(escapeCsvValue("  =1+1"), "'  =1+1");
  assert.equal(escapeCsvValue(-42), "-42");
  const queue = [workspaceDocument("=draft.pdf")];
  assert.match(buildQueueCsv(queue, countFingerprints(queue)), /\n'=draft.pdf,/);
});
