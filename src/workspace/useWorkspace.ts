import { useCallback, useEffect, useRef, useState, type SetStateAction } from "react";
import type { DocentBridge, WorkspaceDocument } from "../../shared/contracts";
import { defaultWorkspaceView, type WorkspaceView } from "../../shared/review-options";

type WorkspaceData = { queue: WorkspaceDocument[]; filterValue: string; view: WorkspaceView };
const emptyWorkspace: WorkspaceData = { queue: [], filterValue: "", view: defaultWorkspaceView };

export function useWorkspace(bridge?: Pick<DocentBridge, "loadWorkspace" | "saveWorkspace">, draftOpen = false) {
  const [data, setData] = useState(emptyWorkspace);
  const [phase, setPhase] = useState<"loading" | "ready" | "failed">("loading");
  const [saveFailed, setSaveFailed] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saveAttempt, setSaveAttempt] = useState(0);
  const [saved, setSaved] = useState<WorkspaceData>(emptyWorkspace);
  const [hasStoredSnapshot, setHasStoredSnapshot] = useState(false);
  const lastSaveAttempt = useRef(0);
  const dirty = phase === "ready" && data !== saved;

  useEffect(() => {
    if (!bridge) {
      setPhase("failed");
      return;
    }

    let active = true;
    setPhase("loading");
    void bridge.loadWorkspace().then((workspace) => {
      if (!active) return;
      const restored = workspace
        ? { queue: workspace.documents, filterValue: workspace.filterValue, view: { ...defaultWorkspaceView, ...workspace.view } }
        : emptyWorkspace;
      setSaved(restored);
      setHasStoredSnapshot(workspace !== null);
      setSaveFailed(false);
      setData(restored);
      setPhase("ready");
    }).catch(() => {
      if (active) setPhase("failed");
    });
    return () => { active = false; };
  }, [bridge, loadAttempt]);

  useEffect(() => {
    if (!bridge || !dirty) return;

    const immediate = lastSaveAttempt.current !== saveAttempt;
    lastSaveAttempt.current = saveAttempt;

    let active = true;
    const timeout = window.setTimeout(() => {
      void bridge.saveWorkspace({
        version: 1,
        documents: data.queue,
        filterValue: data.filterValue,
        view: data.view,
        savedAt: new Date().toISOString()
      }).then((result) => {
        if (!active) return;
        if (result) {
          setSaved(data);
          setHasStoredSnapshot(true);
        }
        setSaveFailed(!result);
      }).catch(() => {
        if (active) setSaveFailed(true);
      });
    }, immediate ? 0 : 250);
    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [bridge, data, dirty, saveAttempt]);

  useEffect(() => {
    if (!dirty && !draftOpen) return;
    const preventUnsavedClose = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", preventUnsavedClose);
    return () => window.removeEventListener("beforeunload", preventUnsavedClose);
  }, [dirty, draftOpen]);

  const setQueue = useCallback((change: SetStateAction<WorkspaceDocument[]>) => {
    setData((current) => {
      const queue = typeof change === "function" ? change(current.queue) : change;
      if (queue === current.queue) return current;
      const view = queue.some((item) => item.id === current.view.selectedDocumentId)
        ? current.view
        : { ...current.view, selectedDocumentId: null };
      return { ...current, queue, view };
    });
  }, []);
  const setFilterValue = useCallback((filterValue: string) => {
    setData((current) => filterValue === current.filterValue ? current : { ...current, filterValue });
  }, []);

  const setView = useCallback(<K extends keyof WorkspaceView>(key: K, value: WorkspaceView[K]) => {
    setData((current) => value === current.view[key] ? current : { ...current, view: { ...current.view, [key]: value } });
  }, []);

  function saveNow() {
    setSaveFailed(false);
    setSaveAttempt((attempt) => attempt + 1);
  }

  return {
    ...data,
    ...data.view,
    setQueue,
    setFilterValue,
    setReviewFilter: (value: WorkspaceView["reviewFilter"]) => setView("reviewFilter", value),
    setSortOrder: (value: WorkspaceView["sortOrder"]) => setView("sortOrder", value),
    setAttentionFilter: (value: WorkspaceView["attentionFilter"]) => setView("attentionFilter", value),
    setSelectedDocumentId: (value: WorkspaceView["selectedDocumentId"]) => setView("selectedDocumentId", value),
    ready: phase === "ready",
    loading: phase === "loading",
    dirty,
    saveFailed,
    saveLabel: phase !== "ready" ? "" : dirty
      ? saveFailed ? "Unsaved changes" : "Saving changes…"
      : hasStoredSnapshot ? "Saved on this device" : "Queue ready",
    saveNow,
    issue: !bridge
      ? "Open DOCENT in the desktop app."
      : phase === "failed"
        ? "Could not open the saved workspace. The file was not changed."
        : saveFailed
          ? "Could not save the latest changes."
          : null,
    retry: () => phase === "failed" ? setLoadAttempt((attempt) => attempt + 1) : saveNow()
  };
}
