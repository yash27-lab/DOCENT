import test from "node:test";
import assert from "node:assert/strict";
import { extractWithTemplate, scoreTemplate, type DocumentTemplate } from "../electron/extraction-templates";

test("a guard rejection lets the next value pattern provide a value", () => {
  const t = template();
  t.fields[0].valuePatterns = [/Value: (.+)/, /Fallback: (.+)/g];
  t.fields[0].guardPattern = /^placeholder$/g;
  const field = extractWithTemplate(t, "Value: placeholder\nFallback: usable").fields[0];
  assert.equal(field.value, "usable");
  assert.equal(field.status, "Extracted");
});


test("long values do not end with half of an emoji", () => {
  const prefix = "x".repeat(199);
  const split = extractWithTemplate(template(), "Value: " + prefix + "😀").fields[0].value;
  assert.equal(split, prefix);
  const exact = "x".repeat(198) + "😀";
  assert.equal(extractWithTemplate(template(), "Value: " + exact).fields[0].value, exact);
});


test("guards inspect rejected text beyond the preview limit", () => {
  const t = template();
  t.fields[0].guardPattern = /do not use$/;
  const source = "Value: " + "x".repeat(210) + " do not use";
  const field = extractWithTemplate(t, source).fields[0];
  assert.equal(field.value, "");
  assert.equal(field.status, "Detected label");
});


test("global guards reject the same placeholder on each extraction", () => {
  const t = template();
  const pattern = /placeholder/g;
  pattern.lastIndex = 30;
  t.fields[0].guardPattern = pattern;
  for (let run = 0; run < 2; run += 1) {
    assert.equal(extractWithTemplate(t, "Value: placeholder").fields[0].status, "Detected label");
  }
  assert.equal(pattern.lastIndex, 30);
});


test("global label patterns stay repeatable and preserve caller state", () => {
  const t = template();
  const pattern = /Value:/g;
  pattern.lastIndex = 20;
  t.fields[0].labelPatterns = [pattern];
  for (let run = 0; run < 2; run += 1) {
    assert.equal(extractWithTemplate(t, "Value:").fields[0].status, "Detected label");
  }
  assert.equal(pattern.lastIndex, 20);
});


test("sticky value patterns start at the beginning for each extraction", () => {
  const t = template();
  const pattern = /Value: ([a-z]+)/y;
  t.fields[0].valuePatterns = [pattern];
  assert.equal(extractWithTemplate(t, "Value: fixture").fields[0].value, "fixture");
  assert.equal(extractWithTemplate(t, "Value: fixture").fields[0].value, "fixture");
  assert.equal(pattern.lastIndex, 0);
  assert.equal(extractWithTemplate(t, "prefix Value: fixture").fields[0].value, "");
});


test("global value patterns return the first capture without moving the cursor", () => {
  const t = template();
  const pattern = /Value: ([a-z]+)/gi;
  pattern.lastIndex = 50;
  t.fields[0].valuePatterns = [pattern];
  const source = "VALUE: first\nValue: second";
  assert.equal(extractWithTemplate(t, source).fields[0].value, "first");
  assert.equal(extractWithTemplate(t, source).fields[0].value, "first");
  assert.equal(pattern.lastIndex, 50);
});


test("fields without validators never claim validation", () => {
  const field = extractWithTemplate(template(), "Value: unverified").fields[0];
  assert.equal(field.validation, "Not checked"); assert.equal(field.status, "Extracted");
});

test("suspect extracted values remain visible for review", () => {
  const t = template(); t.fields[0].validator = () => false;
  const field = extractWithTemplate(t, "Value: review").fields[0];
  assert.equal(field.validation, "Suspect"); assert.equal(field.confidence, 40); assert.equal(field.value, "review");
});

test("valid extracted values receive checked status", () => {
  const t = template(); t.fields[0].validator = (value) => value === "ok";
  const field = extractWithTemplate(t, "Value: ok").fields[0];
  assert.equal(field.validation, "Valid"); assert.equal(field.confidence, 84);
});

test("extracted field values remain bounded", () => {
  const field = extractWithTemplate(template(), "Value: " + "x".repeat(250)).fields[0];
  assert.equal(field.value.length, 200);
});

test("extracted field whitespace is normalized", () => {
  assert.equal(extractWithTemplate(template(), "Value:   alpha   beta  ").fields[0].value, "alpha beta");
});

test("labels alone do not become extracted values", () => {
  const field = extractWithTemplate(template(), "Value:").fields[0];
  assert.equal(field.status, "Detected label"); assert.equal(field.value, ""); assert.equal(field.validation, "Not checked");
});

test("missing fields have no value or confidence", () => {
  const field = extractWithTemplate(template(), "unrelated").fields[0];
  assert.equal(field.status, "Missing"); assert.equal(field.value, ""); assert.equal(field.confidence, 0);
});

test("empty schemas produce no invented fields", () => {
  assert.deepEqual(extractWithTemplate(template({ fields: [] }), "text").fields, []);
});

test("repeated source words do not inflate pattern-hit scores", () => {
  assert.deepEqual(scoreTemplate(template(), "invoice invoice amount amount"), { anchorHits: 1, score: 4 });
});

test("scoring preserves the caller regex cursor", () => {
  const pattern = /invoice/g;
  pattern.lastIndex = 99;
  assert.equal(scoreTemplate(template({ anchorPatterns: [pattern] }), "invoice").anchorHits, 1);
  assert.equal(pattern.lastIndex, 99);
});

test("global scoring patterns remain repeatable", () => {
  const t = template({ anchorPatterns: [/invoice/gi] });
  const first = scoreTemplate(t, "invoice");
  assert.deepEqual(scoreTemplate(t, "invoice"), first);
});

test("support patterns retain one-point scoring weight", () => {
  assert.deepEqual(scoreTemplate(template(), "amount"), { anchorHits: 0, score: 1 });
});

test("anchors retain three-point scoring weight", () => {
  assert.deepEqual(scoreTemplate(template(), "Invoice"), { anchorHits: 1, score: 3 });
});

test("empty content produces zero scoring hits", () => {
  assert.deepEqual(scoreTemplate(template(), ""), { anchorHits: 0, score: 0 });
});

function template(overrides: Partial<DocumentTemplate> = {}): DocumentTemplate {
  return {
    id: "fixture", name: "Fixture", documentClass: "Test", minScore: 3,
    anchorPatterns: [/invoice/i], supportPatterns: [/amount/i],
    fields: [{ key: "value", label: "Value", valuePatterns: [/Value: (.+)/], labelPatterns: [/Value:/] }],
    ...overrides
  };
}

test("clipping an extracted value cannot make it pass a validator", () => {
  const schema = template();
  schema.fields[0].validator = (value) => value.length === 200;
  const field = extractWithTemplate(schema, "Value: " + "x".repeat(201)).fields[0];
  assert.equal(field.value.length,200);
  assert.equal(field.validation,"Suspect");
});
