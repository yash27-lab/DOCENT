import type { ApprovedSource, SourceProblem } from "../shared/contracts";
import { maxWorkspaceDocuments } from "../shared/limits";
import { isSupportedDocumentPath } from "./document-paths";
import { fingerprintDocument } from "./document-snapshot";

export function readApprovedSources(value: unknown): ApprovedSource[] {
  if (!Array.isArray(value) || !value.length || value.length > maxWorkspaceDocuments) throw new Error("No valid approved source list was supplied.");
  const seen = new Set<string>();
  return value.map((entry) => {
    if (!entry || !isSupportedDocumentPath(entry.path) || typeof entry.sha256 !== "string" ||
      !/^[a-f0-9]{64}$/i.test(entry.sha256) || seen.has(entry.path)) throw new Error("Invalid approved source fingerprint.");
    seen.add(entry.path);
    return {path: entry.path, sha256: entry.sha256.toLowerCase()};
  });
}

export async function verifyApprovedSources(sources: readonly ApprovedSource[]): Promise<SourceProblem[]> {
  const problems: SourceProblem[] = [];
  for (const source of sources) {
    try {
      const current = await fingerprintDocument(source.path);
      if (!current.sha256) problems.push({path: source.path, reason:"Unavailable"});
      else if (current.sha256 !== source.sha256.toLowerCase()) problems.push({path: source.path, reason:"Changed"});
    } catch {
      problems.push({path: source.path, reason:"Unavailable"});
    }
  }
  return problems;
}
