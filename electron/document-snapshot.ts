import { createHash } from "node:crypto";
import { constants, type BigIntStats } from "node:fs";
import { open, stat } from "node:fs/promises";
import { maxFingerprintBytes } from "../shared/limits";

type Version = Pick<BigIntStats, "dev" | "ino" | "size" | "mtimeNs" | "ctimeNs">;

export function sameFileVersion(left: Version, right: Version): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size &&
    left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs;
}

export async function fingerprintDocument(filePath: string, captureLimit = 0, fingerprintLimit = maxFingerprintBytes) {
  const entry = await stat(filePath, { bigint: true });
  if (!entry.isFile()) throw new Error("Path is not a regular file.");
  // Nonblocking open prevents a replaced FIFO from stalling the inspection.
  const handle = await open(filePath, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0));
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile()) throw new Error("Path is not a regular file.");
    if (!sameFileVersion(entry, before)) throw new Error("File changed before inspection could begin.");
    const size = Number(before.size);
    if (!Number.isSafeInteger(size)) throw new Error("File size cannot be represented safely.");
    if (size > fingerprintLimit) return { size, mtime: before.mtime, sha256: "", bytes: null };
    const hash = createHash("sha256");
    let readSize = 0;
    const chunks: Buffer[] | null = captureLimit > 0 && size <= captureLimit ? [] : null;
    if (size > 0) {
      for await (const chunk of handle.createReadStream({ autoClose: false, start: 0, end: size - 1 })) {
        hash.update(chunk);
        chunks?.push(chunk);
        readSize += chunk.length;
      }
    }
    const after = await handle.stat({ bigint: true });
    const located = await stat(filePath, { bigint: true });
    if (readSize !== size || !sameFileVersion(before, after) || !sameFileVersion(before, located)) {
      throw new Error("File changed while DOCENT was reading it. Inspect it again.");
    }
    return { size, mtime: before.mtime, sha256: hash.digest("hex"), bytes: chunks ? Buffer.concat(chunks, size) : null };
  } finally {
    await handle.close();
  }
}
