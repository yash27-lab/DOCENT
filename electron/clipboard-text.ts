import { maxCorrectionLength } from "../shared/limits";
import { truncateText } from "../shared/text";

export function clipboardText(value: unknown): string | null {
  if (typeof value !== "string" || !value.trim() || value.includes("\0") ||
      value.length > maxCorrectionLength || truncateText(value,maxCorrectionLength) !== value) {
    return null;
  }
  return value;
}
