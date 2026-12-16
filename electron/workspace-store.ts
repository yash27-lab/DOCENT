import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import type { WorkspaceState } from "../shared/contracts";

export function createWorkspaceStore(
  getPath: () => string,
  validate: (value: unknown) => WorkspaceState | null
) {
  let pending: Promise<void> = Promise.resolve();

  return {
    async load(): Promise<WorkspaceState | null> {
      await pending;
      let raw: string;
      try {
        raw = await readFile(getPath(), "utf8");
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
      const target = getPath();
      const write = pending.then(async () => {
        await mkdir(dirname(target), { recursive: true });
        const temp = `${target}.${randomUUID()}.tmp`;
        try {
          await writeFile(temp, contents, { encoding: "utf8", flag: "wx", mode: 0o600 });
          await rename(temp, target);
        } finally {
          await unlink(temp).catch(() => undefined);
        }
      });
      pending = write.catch(() => undefined);
      return write;
    }
  };
}
