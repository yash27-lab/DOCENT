export function getTextPageLimit(totalPages: number, maximum: number): number {
  if (!Number.isSafeInteger(totalPages) || totalPages < 1) throw new Error("No readable PDF pages were reported.");
  return Math.min(totalPages, maximum);
}
