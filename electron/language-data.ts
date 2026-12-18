import { readFile, stat } from "node:fs/promises";
import { gunzipSync } from "node:zlib";

export const maxLanguageDownloadBytes = 24 * 1024 * 1024;
const maxLanguageExpandedBytes = 64 * 1024 * 1024;

export function validLanguageData(bytes: Buffer): boolean {
  if (bytes.length < 18 || bytes.length > maxLanguageDownloadBytes || bytes[0] !== 0x1f || bytes[1] !== 0x8b) return false;
  try {
    return gunzipSync(bytes, { maxOutputLength: maxLanguageExpandedBytes }).length > 0;
  } catch {
    return false;
  }
}

export async function readCachedLanguageData(file: string): Promise<boolean> {
  try {
    const info = await stat(file);
    return info.isFile() && info.size <= maxLanguageDownloadBytes && validLanguageData(await readFile(file));
  } catch { return false; }
}
