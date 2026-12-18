export function truncateText(value: string, limit: number): string {
  let bounded = value.slice(0, limit);
  if (bounded.length < value.length && /[\uD800-\uDBFF]$/.test(bounded)) bounded = bounded.slice(0, -1);
  return bounded.replace(/[\uD800-\uDFFF]/gu, "\uFFFD");
}

export function normalizeDocumentText(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/\u0000/g, "")
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function countTextSignals(text: string): number {
  // Page labels added by parsers are not evidence that document content was read.
  const content = text.replace(/^\s*-- \d+ of \d+ --\s*$/gm, "").replace(/^Page \d+\s*$/gm, "");
  return (content.match(/[\p{L}\p{N}]/gu) ?? []).length;
}

export function hasReadableText(value: string): boolean {
  return countTextSignals(value) > 0;
}
