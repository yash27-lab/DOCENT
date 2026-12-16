import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";
import type { DocentBridge, WorkspaceDocument } from "../../shared/contracts";

type WorkspaceData = { queue: WorkspaceDocument[]; filterValue: string };
const emptyWorkspace: WorkspaceData = { queue: [], filterValue: "" };

export function useWorkspace(bridge?: Pick<DocentBridge, "loadWorkspace" | "saveWorkspace">) {
  const [data, setData] = useState(emptyWorkspace);
  const [phase, setPhase] = useState<"loading" | "ready" | "failed">("loading");
  const [saveFailed, setSaveFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saveAttempt, setSaveAttempt] = useState(0);
  const saved = useRef<WorkspaceData>(emptyWorkspace);

  useEffect(() => {
    if (!bridge) {
      setPhase("failed");
      return;
    }

    let active = true;
    setPhase("loading");
    void bridge.loadWorkspace().then((workspace) => {
      if (!active) return;
      const restored = workspace ? { queue: workspace.documents, filterValue: workspace.filterValue } : emptyWorkspace;
      saved.current = restored;
      setData(restored);
      setPhase("ready");
    }).catch(() => {
      if (active) setPhase("failed");
    });
    return () => { active = false; };
  }, [bridge, loadAttempt]);

  useEffect(() => {
    if (!bridge || phase !== "ready" || data === saved.current) return;

    let active = true;
    const timeout = window.setTimeout(() => {
      void bridge.saveWorkspace({
        version: 1,
        documents: data.queue,
        filterValue: data.filterValue,
        savedAt: new Date().toISOString()
      }).then((result) => {
        if (!active) return;
        if (result) saved.current = data;
        setSaveFailed(!result);
      }).catch(() => {
        if (active) setSaveFailed(true);
      });
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [bridge, data, phase, saveAttempt]);

  const setQueue = useCallback((change: SetStateAction<WorkspaceDocument[]>) => {
    setData((current) => {
      const queue = typeof change === "function" ? change(current.queue) : change;
      return queue === current.queue ? current : { ...current, queue };
    });
  }, []);
  const setFilterValue = useCallback((filterValue: string) => {
    setData((current) => filterValue === current.filterValue ? current : { ...current, filterValue });
  }, []);

  return {
    ...data,
    setQueue,
    setFilterValue,
    ready: phase === "ready",
    loading: phase === "loading",
    issue: !bridge
      ? "Open DOCENT in the desktop app."
      : phase === "failed"
        ? "Could not open the saved workspace. The file was not changed."
        : saveFailed
          ? "Could not save the latest changes."
          : null,
    retry: () => phase === "failed" ? setLoadAttempt((attempt) => attempt + 1) : setSaveAttempt((attempt) => attempt + 1)
  };
}
