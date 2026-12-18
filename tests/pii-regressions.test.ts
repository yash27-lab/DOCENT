import test from "node:test";
import assert from "node:assert/strict";
import { createEmptyPiiScan, scanForPii } from "../electron/pii-detection";

test("finding counts sum to the total accepted matches", () => {
  const result = scanForPii("jane@example.com; 415-555-0123; SSN 536-22-1234");
  assert.equal(result.totalMatches, result.findings.reduce((sum, entry) => sum + entry.count, 0));
  assert.equal(result.totalMatches, 3);
});

test("high-risk matches dominate mixed contact findings", () => {
  const result = scanForPii("jane@example.com; SSN 536-22-1234");
  assert.equal(result.riskLevel, "High");
  assert.equal(result.totalMatches, 2);
});

test("birth-date examples never retain the original date", () => {
  const result = finding("DOB: 04/12/1988", "Date of birth");
  assert.ok(result);
  assert.deepEqual(result.examples, ["**/**/****"]);
});

test("unlabeled dates are not treated as labeled birth dates", () => {
  assert.equal(finding("Meeting date 04/12/1988", "Date of birth"), undefined);
});

test("EIN examples expose only the final four digits", () => {
  assert.deepEqual(finding("EIN 12-3456789", "Employer identification number")?.examples, ["**-***6789"]);
});

test("phone findings never serialize the complete input number", () => {
  assert.equal(JSON.stringify(scanForPii("415-555-0123")).includes("415-555-0123"), false);
});

test("international US phone prefixes retain masked output", () => {
  assert.deepEqual(finding("+1 415-555-0123", "Phone number")?.examples, ["(***) ***-0123"]);
});

test("email examples remain capped while counts grow", () => {
  const result = finding("amy@example.com bob@example.com cat@example.com dan@example.com", "Email address");
  assert.equal(result?.count, 4);
  assert.equal(result?.examples.length, 3);
});

test("repeated emails count every occurrence", () => {
  const result = finding("jane@example.com; jane@example.com", "Email address");
  assert.equal(result?.count, 2);
  assert.equal(result?.examples.length, 1);
});

test("uppercase email candidates remain detectable", () => {
  assert.ok(finding("JANE@EXAMPLE.COM", "Email address"));
});

test("plus-addressed emails keep masking the local part", () => {
  assert.deepEqual(finding("jane+reports@example.com", "Email address")?.examples, ["j***@example.com"]);
});

test("serialized SSN findings never contain the full input identifier", () => {
  const result = JSON.stringify(scanForPii("Employee 536-22-1234"));
  assert.equal(result.includes("536-22-1234"), false);
  assert.ok(result.includes("***-**-1234"));
});

test("different SSNs with equal masked tails share one safe example", () => {
  const result = finding("536-22-1234; 537-23-1234", "Social Security number");
  assert.equal(result?.count, 2);
  assert.deepEqual(result?.examples, ["***-**-1234"]);
});

test("repeated SSNs count occurrences without duplicating examples", () => {
  const result = finding("536-22-1234; 536-22-1234", "Social Security number");
  assert.equal(result?.count, 2);
  assert.equal(result?.examples.length, 1);
});

test("SSN detection rejects a following extra digit", () => {
  assert.equal(finding("536-22-12345", "Social Security number"), undefined);
});

test("SSN detection rejects a preceding extra digit", () => {
  assert.equal(finding("1536-22-1234", "Social Security number"), undefined);
});

test("space-delimited SSN candidates are masked", () => {
  assert.deepEqual(finding("SSN 536 22 1234", "Social Security number")?.examples, ["***-**-1234"]);
});

test("non-identifier Unicode text stays unflagged", () => {
  assert.equal(scanForPii("研究 résumé 🧬").totalMatches, 0);
});

test("whitespace-only scans remain empty", () => {
  assert.deepEqual(scanForPii(" \n\t\r "), createEmptyPiiScan());
});

test("empty PII scans allocate independent findings arrays", () => {
  const a = createEmptyPiiScan();
  const b = createEmptyPiiScan();
  assert.notStrictEqual(a.findings, b.findings);
  a.findings.push({ category: "Email address", count: 1, examples: [] });
  assert.equal(b.findings.length, 0);
});

function finding(text: string, category: string) {
  return scanForPii(text).findings.find((entry) => entry.category === category);
}

test("birth-date matching rejects impossible dates, mixed separators, and partial years", () => {
  for (const value of ["02/31/2026","04/12-2026","04/12/222","04/12/20260"]) {
    assert.equal(finding("DOB: " + value, "Date of birth"),undefined);
  }
  assert.ok(finding("DOB: 02/29/2000","Date of birth"));
});

test("phone matches require paired parentheses and accept compact formatting after the area code", () => {
  assert.equal(finding("Telephone: (415-555-0123","Phone number"),undefined);
  assert.equal(finding("Telephone: 415) 555-0123","Phone number"),undefined);
  assert.ok(finding("Telephone: (415)555-0123","Phone number"));
});
