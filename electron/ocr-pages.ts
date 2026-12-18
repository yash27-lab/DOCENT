import type { OcrResult } from "./local-ocr";
import { hasReadableText } from "../shared/text";

export async function collectOcrPages(pageBudget: number, readPage: (pageNumber: number) => Promise<OcrResult>) {
  const parts: string[] = [];
  const confidences: number[] = [];
  let pagesProcessed = 0;
  let extractedCharacters = 0;
  let failure: string | null = null;

  for (let number = 1; number <= pageBudget; number++) {
    try {
      const page = await readPage(number);
      if (page.status !== "Completed") {
        failure = page.note || "OCR stopped before the next page.";
        break;
      }
      pagesProcessed++;
      if (hasReadableText(page.textPreview)) {
        parts.push(`Page ${number}\n${page.textPreview}`);
        extractedCharacters += page.extractedCharacters;
        if (page.confidence !== null) confidences.push(page.confidence);
      }
    } catch (error) {
      failure = error instanceof Error ? error.message : "A PDF page could not be read.";
      break;
    }
  }

  return {
    text: parts.join("\n\n"), pagesProcessed, extractedCharacters, failure,
    confidence: confidences.length ? Math.round(confidences.reduce((sum, value) => sum + value, 0) / confidences.length) : null
  };
}
