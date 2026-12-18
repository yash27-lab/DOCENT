import test from "node:test";
import assert from "node:assert/strict";
import { buildDocumentIntelligence } from "../electron/document-intelligence";

test("distinguishes contact fields from unrelated word fragments", () => {
  const memo = buildDocumentIntelligence("PDF", "Headphone inventory.", emptyMetadata);
  assert.ok(!memo.analysis.signals.includes("Contact information fields detected"));
  const form = buildDocumentIntelligence("PDF", "Email addresses", emptyMetadata);
  assert.ok(form.analysis.signals.includes("Contact information fields detected"));
});


test("distinguishes a DOB label from words that contain it", () => {
  const memo = buildDocumentIntelligence("PDF", "Adobe created this memo.", emptyMetadata);
  assert.equal(memo.analysis.sensitivity, "Standard");
  const form = buildDocumentIntelligence("PDF", "DOB field", emptyMetadata);
  assert.equal(form.analysis.sensitivity, "Restricted");
});


test("matches standalone national identifier terms instead of word endings", () => {
  const bulletin = buildDocumentIntelligence("PDF", "Operations bulletin.", emptyMetadata);
  assert.ok(!bulletin.analysis.signals.includes("National identifier language detected"));
  const form = buildDocumentIntelligence("PDF", "TIN field", emptyMetadata);
  assert.ok(form.analysis.signals.includes("National identifier language detected"));
  assert.equal(form.analysis.sensitivity, "Restricted");
});


test("reports unsupported extraction without a PDF-only message", () => {
  const result = buildDocumentIntelligence(".TXT", "Synthetic planning memo.", emptyMetadata);
  assert.equal(result.analysis.documentClass, "Unparsed file");
  assert.equal(result.extraction.summary, "Structured extraction is unavailable for this file type.");
});


test("keeps sensitivity unknown when PDF text is unavailable", () => {
  const result = buildDocumentIntelligence("PDF", "", emptyMetadata);
  assert.equal(result.analysis.sensitivity, "Unknown");
  assert.deepEqual(result.analysis.signals, []);
});


test("uses the scanned fallback for whitespace-only image OCR", () => {
  const result = buildDocumentIntelligence("PNG", " \r\n\t ", emptyMetadata);
  assert.equal(result.analysis.documentClass, "Unclassified scanned document");
  assert.equal(result.pii.totalMatches, 0);
});


test("falls back for whitespace-only PDF text even with a descriptive title", () => {
  const metadata = { ...emptyMetadata, title: "Invoice Number" };
  const result = buildDocumentIntelligence("PDF", " \r\n\t ", metadata);
  assert.equal(result.analysis.documentClass, "Unclassified PDF");
  assert.equal(result.extraction.template, null);
});


test("recognizes dotted image extensions with surrounding whitespace", () => {
  const result = buildDocumentIntelligence(" .JpEg ", "Quarterly planning memo.", emptyMetadata);
  assert.equal(result.analysis.documentClass, "General document");
});


test("accepts lowercase PDF extensions", () => {
  const result = buildDocumentIntelligence("pdf", "Quarterly planning memo.", emptyMetadata);
  assert.equal(result.analysis.documentClass, "General PDF");
});


const emptyMetadata = {
  title: "",
  author: "",
  creator: "",
  producer: "",
  subject: ""
};

test("detects W-9 tax forms and exposes structured extraction fields", () => {
  const previewText = `
    Form W-9
    Request for Taxpayer Identification Number and Certification
    Name (as shown on your income tax return)
    Business name/disregarded entity name, if different from above
    Federal tax classification
    Address (number, street, and apt. or suite no.)
    City, state, and ZIP code
    Taxpayer Identification Number
  `;

  const result = buildDocumentIntelligence("PDF", previewText, emptyMetadata);

  assert.equal(result.analysis.documentClass, "Tax form");
  assert.equal(result.analysis.sensitivity, "Restricted");
  assert.equal(result.extraction.template, "IRS W-9");
  assert.ok(result.extraction.fields.some((field) => field.key === "name" && field.status === "Detected label"));
  assert.ok(result.extraction.fields.some((field) => field.key === "tinNumber"));
});

test("falls back safely for non-pdf documents", () => {
  const result = buildDocumentIntelligence("DOCX", "Employee onboarding packet", emptyMetadata);

  assert.equal(result.analysis.documentClass, "Unparsed file");
  assert.equal(result.analysis.sensitivity, "Unknown");
  assert.equal(result.extraction.template, null);
});

test("unrelated word fragments do not produce invented classifications or restricted handling", () => {
  const result = buildDocumentIntelligence("PDF", "An impatient reader will update the platform information. The neighborhood has contractile fibers.", emptyMetadata);
  assert.equal(result.analysis.documentClass, "General PDF");
  assert.equal(result.analysis.sensitivity, "Standard");
  assert.deepEqual(result.analysis.signals, []);
});

test("metadata cannot supply field values absent from the actual document text", () => {
  const result = buildDocumentIntelligence("PDF", "This is an unrelated page of synthetic text.", {
    title: "Invoice number: TITLE-ONLY Amount due 88.00", author:"", creator:"", producer:"", subject:"Bill to: DEMO"
  });
  assert.equal(result.extraction.template, null);
  assert.equal(result.extraction.fields.length, 0);
});

test("classifies OCR-backed image documents when usable text is present", () => {
  const previewText = `
    Form W-9
    Request for Taxpayer Identification Number and Certification
    Name (as shown on your income tax return)
    Taxpayer Identification Number
  `;

  const result = buildDocumentIntelligence("PNG", previewText, emptyMetadata);

  assert.equal(result.analysis.documentClass, "Tax form");
  assert.equal(result.analysis.sensitivity, "Restricted");
  assert.equal(result.extraction.template, "IRS W-9");
});

test("returns a conservative fallback when parsed pdf text is empty", () => {
  const result = buildDocumentIntelligence("PDF", "", emptyMetadata);

  assert.equal(result.analysis.documentClass, "Unclassified PDF");
  assert.equal(result.extraction.template, null);
  assert.match(result.extraction.summary, /no structured template/i);
});

test("returns a scanned-document fallback when OCR does not recover image text", () => {
  const result = buildDocumentIntelligence("PNG", "", emptyMetadata);

  assert.equal(result.analysis.documentClass, "Unclassified scanned document");
  assert.equal(result.extraction.template, null);
  assert.equal(result.pii.riskLevel, "None");
});

test("classifies invoices through the template registry", () => {
  const previewText = `
    Invoice Number: INV-889
    Invoice Date: March 3, 2026
    Payment Terms: Net 30
    Bill To: Example Manufacturing
    Amount Due: $2,150.00
  `;

  const result = buildDocumentIntelligence("PDF", previewText, emptyMetadata);

  assert.equal(result.analysis.documentClass, "Invoice or billing document");
  assert.equal(result.extraction.template, "Invoice");
  assert.ok(result.analysis.confidence >= 60);
});

test("surfaces local PII findings and escalates sensitivity", () => {
  const previewText = `
    Reimbursement request
    Employee SSN: 536-22-1234
    Contact: jane.doe@example.com
  `;

  const result = buildDocumentIntelligence("PDF", previewText, emptyMetadata);

  assert.equal(result.pii.riskLevel, "High");
  assert.ok(result.pii.findings.some((finding) => finding.category === "Social Security number"));
  assert.equal(result.analysis.sensitivity, "Restricted");
  assert.ok(result.analysis.signals.some((signal) => signal.startsWith("Local PII scan flagged")));
});

test("keeps clean business text at standard sensitivity with no findings", () => {
  const previewText = "Quarterly planning summary for the operations review meeting.";
  const result = buildDocumentIntelligence("PDF", previewText, emptyMetadata);

  assert.equal(result.pii.riskLevel, "None");
  assert.equal(result.analysis.sensitivity, "Standard");
});

test("punctuation and parser page labels do not make an unreadable scan standard sensitivity", () => {
  const result = buildDocumentIntelligence("PDF", "!?\n-- 1 of 1 --", { title: "", author: "", creator: "", producer: "", subject: "" });
  assert.equal(result.analysis.sensitivity, "Unknown");
  assert.equal(result.extraction.template, null);
});
