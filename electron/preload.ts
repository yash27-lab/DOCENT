import { contextBridge, ipcRenderer, webUtils } from "electron";

import type { ApprovedSource, CsvExportKind, DocentBridge, InspectionProgress, InspectionReport, WorkspaceState } from "../shared/contracts";

const docent = {
  getMetadata: () => ipcRenderer.invoke("app:get-metadata"),
  openExternal: (url: string) => ipcRenderer.invoke("app:open-external", url),
  pickDocumentPaths: () => ipcRenderer.invoke("documents:pick-paths"),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  inspectDocuments: (paths: string[]) => ipcRenderer.invoke("documents:inspect", paths),
  onInspectionProgress: (callback: (progress: InspectionProgress) => void) => {
    const listener = (_event: Electron.IpcRendererEvent, progress: InspectionProgress) => {
      callback(progress);
    };

    ipcRenderer.on("inspection:progress", listener);

    return () => {
      ipcRenderer.off("inspection:progress", listener);
    };
  },
  revealDocument: (path: string) => ipcRenderer.invoke("documents:reveal", path),
  openSource: (path: string) => ipcRenderer.invoke("documents:open-source", path),
  copyText: (value: string) => ipcRenderer.invoke("app:copy-text", value),
  exportReport: (report: InspectionReport, sourcePaths: string[] = []) => ipcRenderer.invoke("documents:export-report", report, sourcePaths),
  exportCsv: (csv: string, kind: CsvExportKind = "queue", sourcePaths: string[] = [], approvedSources: ApprovedSource[] = []) => ipcRenderer.invoke("documents:export-csv", csv, kind, sourcePaths, approvedSources),
  loadWorkspace: () => ipcRenderer.invoke("workspace:load"),
  saveWorkspace: (state: WorkspaceState) => ipcRenderer.invoke("workspace:save", state)
} satisfies DocentBridge;

contextBridge.exposeInMainWorld("docent", docent);
