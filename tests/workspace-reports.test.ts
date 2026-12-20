import assert from "node:assert/strict";
import { test } from "node:test";
import { approvedFieldDocuments, buildApprovedFieldsCsv, buildInspectionReport, buildQueueCsv, documentsForExport, escapeCsvValue, reportContext } from "../src/workspace/reports";
import { countFingerprints } from "../src/workspace/summary";
import { invoiceFixture, workspaceDocument } from "./fixtures/workspace";
import { setFieldCorrection } from "../shared/field-review";
import { changeReviewStatus } from "../src/workspace/review";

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

test("reports distinguish picked values from source validation and count actual edits", () => {
  const file = setFieldCorrection(invoiceFixture(), "total", "", "2026-12-17T04:47:00.000Z");
  const report = buildInspectionReport([file], countFingerprints([file]), "");
  const field = report.documents[0].fieldValues.find((item) => item.fieldKey === "total");
  assert.equal(field?.sourceValue, "45.00");
  assert.equal(field?.sourceValidation, "Valid");
  assert.equal(field?.value, "");
  assert.equal(field?.valueSource, "Manual");
  assert.equal(field?.valueValidation, "Not checked");
  assert.equal(report.summary.documentsWithEdits, 1);
  assert.equal(report.summary.correctedFields, 1);
  const lines = buildQueueCsv([file], countFingerprints([file])).trimEnd().split("\n");
  const editedColumn = lines[0].split(",").indexOf("Edited fields");
  assert.ok(editedColumn >= 0);
  assert.equal(lines[1].split(",")[editedColumn], "1");
});

test("approved-field export excludes pending and stale records and labels manual values", () => {
  const edited = setFieldCorrection(invoiceFixture("approved.pdf"), "total", "=DEMO", "2026-12-17T04:48:00.000Z");
  const approved = changeReviewStatus(edited, "Approved", "2026-12-17T04:49:00.000Z");
  const pending = setFieldCorrection(invoiceFixture("unapproved.pdf"), "total", "61.00", "2026-12-17T04:48:00.000Z");
  const stale = { ...approved, name: "stale.pdf", sha256: "d".repeat(64) };
  const queue = [approved, pending, stale, workspaceDocument("metadata.csv")];
  assert.deepEqual(approvedFieldDocuments(queue), [approved]);
  const csv = buildApprovedFieldsCsv(queue);
  assert.match(csv, /Total,'=DEMO,Manual,Not checked,2026-12-17T04:49:00.000Z/);
  assert.ok(!csv.includes("unapproved.pdf") && !csv.includes("stale.pdf") && !csv.includes("45.00"));
});

test("approved exports distinguish missing fields from intentional blank edits", () => {
  const edited = setFieldCorrection(invoiceFixture(),"total","","2026-12-18T00:00:00Z");
  const approved = changeReviewStatus(edited,"Approved","2026-12-18T00:01:00Z");
  const report = buildInspectionReport([approved],countFingerprints([approved]),"");
  const field = report.documents[0].fieldValues.find(f=>f.fieldKey==="due_date");
  assert.equal(field?.valueSource,"Not found");
  const csv = buildApprovedFieldsCsv([approved]);
  assert.match(csv,/Total,,Manual,Not checked,2026-12-18T00:01:00Z,Extracted,Valid/);
  assert.match(csv,/Due date,,Not found,Not checked,2026-12-18T00:01:00Z,Missing,Not checked/);
  assert.equal(escapeCsvValue("\u200b＝DEMO"),"'\u200b＝DEMO");
});

test("inspection summaries count partial OCR separately from completed OCR", () => {
  const original = workspaceDocument("sample.pdf");
  const file = {...original,ocr:{...original.ocr,status:"Partial" as const}};
  const summary = buildInspectionReport([file],countFingerprints([file]),"").summary;
  assert.equal(summary.ocrCompleted,0);
  assert.equal(summary.ocrPartial,1);
});

test("inspection issue totals include stale sources and partial OCR without double counting", () => {
  const original = workspaceDocument("sample.pdf");
  const partial = {...original,ocr:{...original.ocr,status:"Partial" as const},review:{...original.review,requiresReinspection:true}};
  const error = workspaceDocument("failed.pdf",{status:"Error"});
  const report = buildInspectionReport([partial,error],countFingerprints([partial,error]),"");
  assert.equal(report.summary.issues,1);
  assert.equal(report.summary.inspectionIssues,2);
});

test("shown-file exports contain only their chosen documents", () => {
  const approved = invoiceFixture("approved.pdf");
  const pending = workspaceDocument("pending.pdf");
  const queue = [approved,pending];
  assert.equal(documentsForExport(queue,[pending],"queue"),queue);
  const shown = documentsForExport(queue,[pending],"shown");
  assert.deepEqual(shown,[pending]);
  assert.equal(approvedFieldDocuments(shown).length,0);
  assert.ok(!buildQueueCsv(shown,countFingerprints(queue)).includes("approved.pdf"));
});

test("report context records whether filters and ordering were actually applied", () => {
  const first = workspaceDocument("one.pdf");
  const second = workspaceDocument("two.pdf");
  const view = {search:"  one  ",reviewFilter:"All" as const,attentionFilter:"Duplicates" as const,sortOrder:"name" as const};
  const report = buildInspectionReport([first],countFingerprints([first,second]),"one",reportContext("shown",2,view));
  assert.equal(report.context?.scope,"shown");
  assert.equal(report.context?.appliedView?.search,"one");
  assert.equal(report.context?.totalQueueDocuments,2);
  assert.equal(report.documents[0].duplicateCount,2);
  assert.equal(reportContext("queue",2,view).appliedView,null);
});

test("queue reports disclose retained review history without duplicating prior values", () => {
  const first = setFieldCorrection(invoiceFixture(),"total","99.00","2026-12-20T00:00:00Z");
  const second = changeReviewStatus(first,"Approved","2026-12-20T00:01:00Z");
  const report = buildInspectionReport([second],countFingerprints([second]),"");
  assert.equal(report.summary.retainedReviewEvents,2);
  assert.equal(report.summary.documentsWithHistory,1);
  assert.equal(report.documents[0].review.activity?.length,2);
  const csv = buildQueueCsv([second],countFingerprints([second]));
  assert.match(csv,/Retained review events,Older review events omitted,Last review activity/);
  assert.ok(!csv.includes("99.00"));
});

test("single-file export uses only the actual visible selection", () => {
  const first = workspaceDocument("one.pdf");
  const second = invoiceFixture("two.pdf");
  assert.deepEqual(documentsForExport([first,second],[first,second],"selected",second.id),[second]);
  assert.deepEqual(documentsForExport([first,second],[first],"selected",second.id),[]);
  assert.deepEqual(documentsForExport([first,second],[first],"selected",null),[]);
});

test("selected-file report metadata identifies the file without claiming current filters were applied", () => {
  const view = {search:"invoice",reviewFilter:"All" as const,attentionFilter:"All files" as const,sortOrder:"added" as const};
  const context = reportContext("selected",10,view,"/fixtures/selected.pdf");
  assert.equal(context.selectedDocumentId,"/fixtures/selected.pdf");
  assert.equal(context.appliedView,null);
  assert.equal(reportContext("queue",10,view,"/fixtures/selected.pdf").selectedDocumentId,undefined);
});
