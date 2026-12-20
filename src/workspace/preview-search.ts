import type { WorkspaceDocument } from "../../shared/contracts";

export interface PreviewPart { text: string; matched: boolean }

export function highlightPreview(text: string, query: string): { parts: PreviewPart[]; count: number } {
  const needle = query.trim();
  if (!needle) return { parts: [{text, matched:false}], count:0 };
  const escaped = needle.replace(/[.*+?^$(){}|[\]\\]/g, "\\$&");
  const pattern = new RegExp(escaped, "giu");
  const parts: PreviewPart[] = [];
  let cursor = 0;
  let count = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index!;
    if (start > cursor) parts.push({text:text.slice(cursor,start),matched:false});
    parts.push({text:match[0],matched:true});
    cursor = start + match[0].length;
    count++;
  }
  if (cursor < text.length) parts.push({text:text.slice(cursor),matched:false});
  return { parts, count };
}

export function sourcePreviewQuery(document: WorkspaceDocument, sourceValue: string): string | null {
  const query = sourceValue.trim();
  if (!query) return null;
  return highlightPreview(document.previewText,query).count || highlightPreview(document.ocr.textPreview,query).count ? query : null;
}

export function wrapPreviewMatch(index: number, direction: 1 | -1, count: number): number {
  return count > 0 ? (index + direction + count) % count : 0;
}
