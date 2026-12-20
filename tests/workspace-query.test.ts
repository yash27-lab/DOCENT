import assert from "node:assert/strict";
import { test } from "node:test";
import { countReviewFilters, matchingDocuments, nextReviewDocument, parseSearchTerms, previousReviewDocument, visibleDocuments } from "../src/workspace/query";
import { invoiceFixture, workspaceDocument } from "./fixtures/workspace";
import { setFieldCorrection } from "../shared/field-review";
import { changeReviewStatus } from "../src/workspace/review";

test("matches all search terms across the name, extracted text, and review notes", () => {
  const invoice = workspaceDocument("Invoice 2.pdf", {
    previewText: "Fictional vendor",
    review: { status: "Needs review", notes: "Amount unclear", reviewedAt: null }
  });
  const other = workspaceDocument("Invoice 10.pdf", { previewText: "Fictional vendor" });
  assert.deepEqual(visibleDocuments([invoice, other], "ＦＩＣＴＩＯＮＡＬ unclear", "Needs review", "name"), [invoice]);
  assert.deepEqual(visibleDocuments([invoice, other], "fictional unclear", "Pending", "name"), []);
});

test("sorts numbered names naturally and keeps unknown page counts last", () => {
  const ten = workspaceDocument("Invoice 10.pdf", { pageCount: null });
  const two = workspaceDocument("Invoice 2.pdf", { pageCount: 0 });
  const queue = [ten, two];
  assert.deepEqual(visibleDocuments(queue, " ", "All", "name"), [two, ten]);
  assert.deepEqual(visibleDocuments(queue, "", "All", "pages"), [two, ten]);
  assert.deepEqual(queue, [ten, two]);
});

test("queue search includes current edited values, not stale corrections", () => {
  const file = setFieldCorrection(invoiceFixture(), "total", "83.27", "2026-12-17T04:45:00.000Z");
  assert.deepEqual(visibleDocuments([file], "edited 83.27", "Needs review", "added"), [file]);
  assert.deepEqual(visibleDocuments([file], "45.00", "All", "added"), [file]);
  const changed = { ...file, sha256: "b".repeat(64) };
  assert.deepEqual(visibleDocuments([changed], "83.27", "All", "added"), []);
});

test("awaiting-review navigation follows displayed order, wraps once, and skips completed files", () => {
  const first = workspaceDocument("first.pdf");
  const approved = invoiceFixture("approved.pdf");
  const second = setFieldCorrection(invoiceFixture("second.pdf"), "total", "10", "2026-12-17T00:00:00.000Z");
  const visible = [first, approved, second];
  assert.deepEqual(visibleDocuments(visible, "", "Awaiting review", "added"), [first, second]);
  assert.equal(nextReviewDocument(visible, first.id), second);
  assert.equal(nextReviewDocument(visible, second.id), first);
  assert.equal(nextReviewDocument([approved, first], first.id), null);
  assert.equal(nextReviewDocument(visible, null), first);
});

test("quoted search terms match phrases including line breaks without losing other words", () => {
  const first = workspaceDocument("invoice.pdf",{previewText:"Payment\nterms: Net 30"});
  const other = workspaceDocument("invoice-two.pdf",{previewText:"Payment conditions and other terms"});
  assert.deepEqual(parseSearchTerms('invoice "payment terms"'),["invoice","payment terms"]);
  assert.deepEqual(visibleDocuments([first,other],'invoice "PAYMENT TERMS"',"All","added"),[first]);
  assert.deepEqual(parseSearchTerms('invoice "payment terms'),["invoice","payment terms"]);
});

test("fingerprints and source-review reasons are searchable without matching other files", () => {
  const first = workspaceDocument("one.pdf",{sha256:"c3".repeat(32),review:{status:"Needs review",notes:"",reviewedAt:null,requiresReinspection:true,recheckReason:"Source check failed"}});
  const second = workspaceDocument("two.pdf",{sha256:"b4".repeat(32)});
  assert.deepEqual(visibleDocuments([first,second],"C3C3C3","All","added"),[first]);
  assert.deepEqual(visibleDocuments([first,second],'"source needs inspection"',"All","added"),[first]);
});

test("recent modification order keeps missing dates last", () => {
  const old = workspaceDocument("old.pdf",{modifiedAt:"2026-01-01T00:00:00Z"});
  const unknown = workspaceDocument("unknown.pdf",{modifiedAt:""});
  const recent = workspaceDocument("new.pdf",{modifiedAt:"2026-12-19T00:00:00Z"});
  assert.deepEqual(visibleDocuments([unknown,old,recent],"","All","modified"),[recent,old,unknown]);
});

test("inspection and duplicate filters keep the review filter independent", () => {
  const ready = workspaceDocument("a.pdf");
  const copy = workspaceDocument("b.pdf");
  const failed = workspaceDocument("error.pdf",{status:"Error",sha256:""});
  const restricted = workspaceDocument("restricted.pdf",{sha256:"c".repeat(64),analysis:{...ready.analysis,sensitivity:"Restricted"}});
  const items = [ready,copy,failed,restricted];
  assert.deepEqual(visibleDocuments(items,"","All","added","Duplicates"),[ready,copy]);
  assert.deepEqual(visibleDocuments(items,"","All","added","Inspection issues"),[failed]);
  assert.deepEqual(visibleDocuments(items,"restricted","All","added","Restricted"),[restricted]);
});

test("review counts include only search and attention matches before the review filter is applied", () => {
  const pending = workspaceDocument("invoice.pdf",{status:"Error",review:{status:"Pending",notes:"",reviewedAt:null}});
  const needs = workspaceDocument("invoice-two.pdf",{status:"Error",review:{status:"Needs review",notes:"",reviewedAt:null}});
  const other = workspaceDocument("other.pdf",{status:"Error",review:{status:"Approved",notes:"",reviewedAt:null}});
  const queue = [pending,needs,other];
  const matched = matchingDocuments(queue,"invoice","Inspection issues",new Map());
  const counts = countReviewFilters(matched);
  assert.equal(counts.get("All"),2);
  assert.equal(counts.get("Awaiting review"),2);
  assert.equal(counts.get("Pending"),1);
  assert.equal(counts.get("Approved")??0,0);
});

test("previous review wraps backward and skips approved rows", () => {
  const first = workspaceDocument("first.pdf");
  const checked = invoiceFixture("checked.pdf");
  const second = workspaceDocument("second.pdf");
  assert.equal(previousReviewDocument([first,checked,second],first.id),second);
  assert.equal(previousReviewDocument([first,checked,second],second.id),first);
  assert.equal(previousReviewDocument([first,checked,second],null),second);
});

test("recent review ordering includes field edits and keeps never-reviewed files last", () => {
  const older = changeReviewStatus(workspaceDocument("older.pdf"),"Approved","2026-12-20T00:00:00Z");
  const newer = setFieldCorrection(invoiceFixture("newer.pdf"),"total","77","2026-12-20T00:01:00Z");
  const waiting = workspaceDocument("waiting.pdf");
  assert.deepEqual(visibleDocuments([older,waiting,newer],"","All","reviewActivity"),[newer,older,waiting]);
});

test("format-warning filtering focuses on the reviewer-selected values", () => {
  const original = invoiceFixture("warning.pdf");
  const warning = {...original,extraction:{...original.extraction,fields:[{key:"amountDue",label:"Amount due",value:"4.567",status:"Extracted" as const,validation:"Suspect" as const,confidence:40}]}};
  const corrected = setFieldCorrection({...warning,id:"corrected",path:"/fixtures/corrected.pdf"},"amountDue","45.00","2026-12-20T00:00:00Z");
  assert.deepEqual(visibleDocuments([warning,corrected],"","All","added","Format warnings"),[warning]);
});

test("missing-field filtering does not confuse a deliberately cleared manual value with missing extraction", () => {
  const source = invoiceFixture("missing.pdf");
  const completed = setFieldCorrection({...source,id:"completed",path:"/fixtures/completed.pdf"},"due_date","2026-12-21","2026-12-20T00:00:00Z");
  const blank = setFieldCorrection(completed,"total","","2026-12-20T00:01:00Z");
  assert.deepEqual(visibleDocuments([source,blank],"","All","added","Missing fields"),[source]);
});
