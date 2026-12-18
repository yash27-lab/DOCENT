import { mkdir } from "node:fs/promises";
import { dirname } from "node:path";
import type { WorkspaceState } from "../shared/contracts";
import { maxWorkspaceBytes } from "../shared/limits";
import { readBoundedFile } from "./bounded-file";
import { atomicWriteFile } from "./atomic-write";

export function createWorkspaceStore(
  getPath: () => string,
  validate: (value: unknown) => WorkspaceState | null,
  byteLimit = maxWorkspaceBytes
) {
  let pending: Promise<void> = Promise.resolve();

  return {
    async load(): Promise<WorkspaceState | null> {
      await pending;
      let raw: string;
      try {
        raw = (await readBoundedFile(getPath(), byteLimit)).toString("utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
        throw error;
      }
      const workspace = validate(JSON.parse(raw));
      if (workspace === null) throw new Error("Unrecognized workspace format.");
      return workspace;
    },

    save(workspace: WorkspaceState): Promise<void> {
      const contents = `${JSON.stringify(workspace, null, 2)}\n`;
      if (Buffer.byteLength(contents, "utf8") > byteLimit) {
        return Promise.reject(new Error("Workspace exceeds the local storage limit."));
      }
      const target = getPath();
      const write = pending.then(async () => {
        await mkdir(dirname(target), { recursive: true });
        await atomicWriteFile(target, contents);
      });
      pending = write.catch(() => undefined);
      return write;
    }
  };
}
