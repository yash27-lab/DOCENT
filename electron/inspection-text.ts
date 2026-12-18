import { countTextSignals } from "../shared/text";
import type { OcrResult } from "./local-ocr";

export function selectPdfPreview(nativeText: string, ocr: Pick<OcrResult, "status" | "textPreview">) {
  const useOcr = (ocr.status === "Completed" || ocr.status === "Partial") && countTextSignals(ocr.textPreview) > countTextSignals(nativeText);
  return { text: useOcr ? ocr.textPreview : nativeText, useOcr };
}

export function getTextPageLimit(totalPages: number, maximum: number): number {
  if (!Number.isSafeInteger(totalPages) || totalPages < 1) throw new Error("No readable PDF pages were reported.");
  return Math.min(totalPages, maximum);
}
