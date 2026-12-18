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

export async function readBoundedDownload(response: Response, limit = maxLanguageDownloadBytes): Promise<Buffer> {
  if (!response.ok) throw new Error(`Language data download failed with status ${response.status}`);
  const declared = Number(response.headers.get("content-length"));
  if (declared > limit) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error("Language data download exceeds the local limit.");
  }
  if (!response.body) throw new Error("Language data download has no body.");
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel().catch(() => undefined);
        throw new Error("Language data download exceeds the local limit.");
      }
      chunks.push(Buffer.from(value));
    }
    return Buffer.concat(chunks, size);
  } finally {
    reader.releaseLock();
  }
}
