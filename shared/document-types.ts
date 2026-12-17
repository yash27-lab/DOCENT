const sourceExtensions = new Set(["PDF", "PNG", "JPG", "JPEG"]);

export function canOpenSourceExtension(extension: string): boolean {
  return sourceExtensions.has(extension);
}
