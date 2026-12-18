import { createHash } from "node:crypto";
import type { BigIntStats } from "node:fs";
import { open, stat } from "node:fs/promises";

type Version = Pick<BigIntStats, "dev" | "ino" | "size" | "mtimeNs" | "ctimeNs">;

export function sameFileVersion(left: Version, right: Version): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size &&
    left.mtimeNs === right.mtimeNs && left.ctimeNs === right.ctimeNs;
}

export async function fingerprintDocument(filePath: string) {
  const handle = await open(filePath, "r");
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile()) throw new Error("Path is not a regular file.");
    const size = Number(before.size);
    if (!Number.isSafeInteger(size)) throw new Error("File size cannot be represented safely.");
    const hash = createHash("sha256");
    let readSize = 0;
    if (size > 0) {
      for await (const chunk of handle.createReadStream({ autoClose: false, start: 0, end: size - 1 })) {
        hash.update(chunk);
        readSize += chunk.length;
      }
    }
    const after = await handle.stat({ bigint: true });
    const located = await stat(filePath, { bigint: true });
    if (readSize !== size || !sameFileVersion(before, after) || !sameFileVersion(before, located)) {
      throw new Error("File changed while DOCENT was reading it. Inspect it again.");
    }
    return { size, mtime: before.mtime, sha256: hash.digest("hex") };
  } finally {
    await handle.close();
  }
}
