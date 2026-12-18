import { constants } from "node:fs";
import { open } from "node:fs/promises";

export async function readBoundedFile(filePath: string, limit: number): Promise<Buffer> {
  const handle = await open(filePath, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile()) throw new Error("Expected a regular file.");
    if (info.size > limit) throw new Error("File exceeds the local storage limit.");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of handle.createReadStream({ autoClose: false, start: 0, end: limit })) {
      size += chunk.length;
      if (size > limit) throw new Error("File exceeds the local storage limit.");
      chunks.push(chunk);
    }
    return Buffer.concat(chunks, size);
  } finally {
    await handle.close();
  }
}
