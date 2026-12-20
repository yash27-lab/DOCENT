import { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, session, shell, type WebContents } from "electron";
import path from "node:path";
import { PDFParse } from "pdf-parse";
import { inspectionBatchSize, maxFingerprintBytes, maxImageOcrBytes, maxPdfParseBytes, maxWorkspaceBytes, maxWorkspaceDocuments, previewCharacters } from "../shared/limits";
import { existingDocumentPath, existingPreviewPath, getExtension, isSupportedDocumentPath, sanitizeInspectablePaths, supportedDocumentExtensions } from "./document-paths";
import { sanitizeWorkspaceState } from "./workspace-codec";
import { protectedExportPaths, writeExportSafely } from "./export-target";
import { readApprovedSources, verifyApprovedSources } from "./source-verification";
import { createWorkspaceStore } from "./workspace-store";
import { clipboardText } from "./clipboard-text";
import { runInspectionBatch, inspectionProgressSink } from "./inspection-batch";
import { getTextPageLimit, selectPdfPreview } from "./inspection-text";
import { hasReadableText, normalizeDocumentText, truncateText } from "../shared/text";
import { fingerprintDocument } from "./document-snapshot";
import type {
  DocumentInspection,
  InspectionProgress,
  InspectionReport
} from "../shared/contracts";
import { buildDocumentIntelligence, type DocumentMetadata } from "./document-intelligence";
import { createEmptyPiiScan } from "./pii-detection";
import {
  createDefaultOcrResult,
  isDirectImageOcrExtension,
  ocrImageBytes,
  ocrPdfPages,
  shouldRunPdfOcr,
  shutdownOcrWorker,
  type OcrProgressUpdate
} from "./local-ocr";

const rendererIndexPath = path.join(__dirname, "../../dist/index.html");

let mainWindow: BrowserWindow | null = null;

const devServerUrl = process.env.VITE_DEV_SERVER_URL;
const previewPages = 2;
const maxCsvExportBytes = 5 * 1024 * 1024;

function getWorkspaceStatePath() {
  return path.join(app.getPath("userData"), "docent-workspace.json");
}

function getOcrStorageRoot() {
  return path.join(app.getPath("userData"), "ocr");
}

function isSafeExternalUrl(rawUrl: string) {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === "https:" || parsed.protocol === "mailto:";
  } catch {
    return false;
  }
}

function isAllowedNavigation(targetUrl: string) {
  if (devServerUrl && targetUrl.startsWith(devServerUrl)) {
    return true;
  }

  return targetUrl.startsWith("file://");
}

function formatBytes(value: number) {
  if (value < 1024) {
    return `${value} B`;
  }

  if (value < 1024 * 1024) {
    return `${(value / 1024).toFixed(1)} KB`;
  }

  return `${(value / (1024 * 1024)).toFixed(2)} MB`;
}

function buildErrorInspection(filePath: string, note: string): DocumentInspection {
  return {
    name: path.basename(filePath),
    path: filePath,
    extension: getExtension(filePath),
    fileSizeBytes: 0,
    modifiedAt: "",
    sha256: "",
    parser: "Filesystem only",
    pageCount: null,
    previewText: "",
    previewPages: 0,
    extractedCharacters: 0,
    status: "Error",
    note,
    ocr: createDefaultOcrResult(),
    metadata: {
      title: "",
      author: "",
      creator: "",
      producer: "",
      subject: ""
    },
    analysis: {
      documentClass: "Unavailable",
      sensitivity: "Unknown",
      confidence: 0,
      summary: note,
      signals: []
    },
    extraction: {
      template: null,
      summary: note,
      fields: []
    },
    pii: createEmptyPiiScan()
  };
}

const workspaceStore = createWorkspaceStore(getWorkspaceStatePath, sanitizeWorkspaceState);

async function inspectDocument(filePath: string, currentFileIndex: number, totalFiles: number, reportProgress: (update: InspectionProgress) => void): Promise<DocumentInspection> {
  const extension = getExtension(filePath);
  const captureLimit = extension === "PDF" ? maxPdfParseBytes : isDirectImageOcrExtension(extension) ? maxImageOcrBytes : 0;
  const fileStats = await fingerprintDocument(filePath, captureLimit);
  const name = path.basename(filePath);
  const sha256 = fileStats.sha256;
  const ocrStorageRoot = getOcrStorageRoot();
  const emitOcrProgress = (progress: OcrProgressUpdate) => {
    reportProgress({
      stage: "Running OCR",
      currentFileIndex,
      totalFiles,
      fileName: name,
      detail: progress.detail,
      ocrPage: progress.ocrPage,
      ocrPageLimit: progress.ocrPageLimit
    });
  };

  const base: DocumentInspection = {
    name,
    path: filePath,
    extension,
    fileSizeBytes: fileStats.size,
    modifiedAt: fileStats.mtime.toISOString(),
    sha256,
    parser: "Filesystem only",
    pageCount: null,
    previewText: "",
    previewPages: 0,
    extractedCharacters: 0,
    status: "Metadata only",
    note: "DOCENT shows file details only for this file type.",
    ocr: createDefaultOcrResult(),
    metadata: {
      title: "",
      author: "",
      creator: "",
      producer: "",
      subject: ""
    },
    analysis: {
      documentClass: "Unparsed file",
      sensitivity: "Unknown",
      confidence: 0,
      summary: "No content analysis is available for this file type yet.",
      signals: []
    },
    extraction: {
      template: null,
      summary: "Structured extraction is available only when local text inspection succeeds.",
      fields: []
    },
    pii: createEmptyPiiScan()
  };

  if (!sha256) {
    return {
      ...base,
      note: `File exceeds the ${formatBytes(maxFingerprintBytes)} inspection limit. Only file details are available.`
    };
  }

  if (isDirectImageOcrExtension(extension)) {
    const ocr = await ocrImageBytes(fileStats.bytes, fileStats.size, ocrStorageRoot, emitOcrProgress);
    const intelligence = buildDocumentIntelligence(extension, ocr.textPreview, base.metadata);

    if (ocr.status === "Completed") {
      const readable = hasReadableText(ocr.textPreview);
      return {
        ...base,
        parser: ocr.engine ?? "tesseract.js",
        pageCount: 1,
        previewText: ocr.textPreview,
        previewPages: 1,
        extractedCharacters: ocr.extractedCharacters,
        status: readable ? "Parsed locally" : "Metadata only",
        note: readable ? ocr.note : "OCR did not recover readable text. File details are available.",
        ocr,
        analysis: intelligence.analysis,
        extraction: intelligence.extraction,
        pii: intelligence.pii
      };
    }

    return {
      ...base,
      parser: ocr.engine ?? "tesseract.js",
      note: ocr.note,
      ocr,
      status: ocr.status === "Failed" ? "Error" : "Metadata only",
      analysis:
        ocr.status === "Failed"
          ? {
              documentClass: "Image OCR failure",
              sensitivity: "Unknown",
              confidence: 0,
              summary: ocr.note,
              signals: []
            }
          : intelligence.analysis,
      extraction: ocr.status === "Failed" ? base.extraction : intelligence.extraction,
      pii: ocr.status === "Failed" ? base.pii : intelligence.pii
    };
  }

  if (extension === "TIF" || extension === "TIFF") {
    return {
      ...base,
      note: "TIFF intake is allowed, but the first OCR implementation currently runs only on PDF, PNG, and JPEG files."
    };
  }

  if (extension !== "PDF") {
    return base;
  }

  if (fileStats.size > maxPdfParseBytes) {
    return {
      ...base,
      note: `PDF exceeds the local parse limit of ${formatBytes(maxPdfParseBytes)}. Metadata only was captured.`,
      ocr: {
        ...createDefaultOcrResult(),
        status: "Skipped",
        source: "PDF OCR fallback",
        note: "OCR fallback was skipped because the PDF exceeded the safe local parse limit."
      },
      analysis: {
        documentClass: "PDF over parse limit",
        sensitivity: "Unknown",
        confidence: 0,
        summary: "The file is too large for safe local parsing in the current desktop flow.",
        signals: ["File size exceeded local parse limit"]
      },
      extraction: {
        template: null,
        summary: "Structured extraction is skipped when a file exceeds the local parse limit.",
        fields: []
      }
    };
  }

  const fileBuffer = fileStats.bytes;
  if (!fileBuffer) throw new Error("PDF snapshot is unavailable.");
  let parser: PDFParse | undefined;

  try {
    parser = new PDFParse({ data: new Uint8Array(fileBuffer) });
    const info = await parser.getInfo({ parsePageInfo: false });
    const pageLimit = getTextPageLimit(info.total, previewPages);
    const result = await parser.getText({ first: pageLimit, pageJoiner: "\n" });
    const nativeText = normalizeDocumentText(result.text);
    const parsedPreviewText = truncateText(nativeText, previewCharacters);
    const metadata: DocumentMetadata = {
      title: String(info.info?.Title ?? ""),
      author: String(info.info?.Author ?? ""),
      creator: String(info.info?.Creator ?? ""),
      producer: String(info.info?.Producer ?? ""),
      subject: String(info.info?.Subject ?? "")
    };
    const ocr = shouldRunPdfOcr(parsedPreviewText)
      ? await ocrPdfPages(fileBuffer, ocrStorageRoot, emitOcrProgress)
      : {
          ...createDefaultOcrResult("OCR fallback not required. Extracted PDF text was strong enough for local analysis."),
          status: "Skipped" as const,
          source: "PDF OCR fallback"
        };
    const { text: previewText, useOcr } = selectPdfPreview(parsedPreviewText, ocr);
    const readable = hasReadableText(previewText);
    const intelligence = buildDocumentIntelligence(extension, previewText, metadata);

    return {
      ...base,
      parser: useOcr ? "pdf-parse 2.4.5 + tesseract.js 7.0.0" : "pdf-parse 2.4.5",
      pageCount: info.total,
      previewText,
      previewPages: useOcr ? ocr.pagesProcessed : pageLimit,
      extractedCharacters: useOcr ? ocr.extractedCharacters : nativeText.length,
      status: readable ? "Parsed locally" : "Metadata only",
      note:
        !readable ? "No readable text was recovered. File details are available."
        : useOcr
          ? `OCR read ${ocr.pagesProcessed} of ${info.total} ${info.total === 1 ? "page" : "pages"} on this device.`
          : `Read the first ${Math.min(info.total, previewPages)} ${Math.min(info.total, previewPages) === 1 ? "page" : "pages"} on this device.`,
      ocr,
      metadata,
      analysis: intelligence.analysis,
      extraction: intelligence.extraction,
      pii: intelligence.pii
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown PDF parse error";
    const ocr = await ocrPdfPages(fileBuffer, ocrStorageRoot, emitOcrProgress);

    if ((ocr.status === "Completed" || ocr.status === "Partial") && hasReadableText(ocr.textPreview)) {
      const intelligence = buildDocumentIntelligence(extension, ocr.textPreview, base.metadata);

      return {
        ...base,
        parser: ocr.engine ?? "tesseract.js",
        pageCount: ocr.totalPages,
        previewText: ocr.textPreview,
        previewPages: Math.max(1, ocr.pagesProcessed),
        extractedCharacters: ocr.extractedCharacters,
        status: "Parsed locally",
        note: `Primary PDF text parsing failed, but OCR fallback recovered text from ${ocr.pagesProcessed} page(s). Original parser error: ${message}`,
        ocr,
        analysis: intelligence.analysis,
        extraction: intelligence.extraction,
        pii: intelligence.pii
      };
    }

    return {
      ...base,
      parser: ocr.engine ? `pdf-parse 2.4.5 + ${ocr.engine}` : "pdf-parse 2.4.5",
      status: "Error",
      note: `Local PDF parse failed: ${message}${ocr.note ? ` ${ocr.note}` : ""}`,
      ocr,
      analysis: {
        documentClass: "PDF parse failure",
        sensitivity: "Unknown",
        confidence: 0,
        summary: `Local PDF parse failed: ${message}`,
        signals: []
      },
      extraction: {
        template: null,
        summary: "Structured extraction was skipped because the PDF could not be parsed locally.",
        fields: []
      }
    };
  } finally {
    await parser?.destroy().catch(() => undefined);
  }
}

// Inspections share one OCR worker and one progress channel, so overlapping
// runs (a drop landing while the picker flow is still working) are chained
// instead of interleaved.
let inspectionChain: Promise<unknown> = Promise.resolve();

function enqueueInspection<T>(task: () => Promise<T>): Promise<T> {
  const run = inspectionChain.then(task, task);
  inspectionChain = run.catch(() => undefined);
  return run;
}

async function inspectDocuments(filePaths: string[], sender: WebContents) {
  const progress = inspectionProgressSink(sender);
  return runInspectionBatch(filePaths, (file, index, total) => inspectDocument(file, index, total, progress), buildErrorInspection, progress);
}

async function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1540,
    height: 980,
    minWidth: 640,
    minHeight: 560,
    backgroundColor: "#f4f5f5",
    title: "DOCENT",
    titleBarStyle: process.platform === "darwin" ? "hiddenInset" : "default",
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      spellcheck: false,
      allowRunningInsecureContent: false
    }
  });

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isSafeExternalUrl(url)) {
      void shell.openExternal(url);
    }

    return { action: "deny" };
  });

  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isAllowedNavigation(url)) {
      event.preventDefault();
    }
  });

  const closingWindow = mainWindow;
  closingWindow.on("closed", () => { if (mainWindow === closingWindow) mainWindow = null; });
  closingWindow.webContents.on("will-prevent-unload", (event) => {
    const choice = dialog.showMessageBoxSync(closingWindow, {
      type: "warning",
      title: "Unfinished work",
      message: "DOCENT has unfinished work.",
      detail: "Keep the app open to finish inspections or exports and save recent edits. Closing can discard unfinished results.",
      buttons: ["Keep open", "Close without saving"],
      defaultId: 0,
      cancelId: 0
    });
    if (choice === 1) event.preventDefault();
  });

  mainWindow.webContents.on("console-message", (_event, level, message, line, sourceId) => {
    console.log(`[renderer:${level}] ${message} (${sourceId}:${line})`);
  });

  mainWindow.webContents.on("did-fail-load", (_event, errorCode, errorDescription, validatedUrl) => {
    console.error(`[load-fail] ${errorCode} ${errorDescription} ${validatedUrl}`);
  });

  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    console.error(`[renderer-gone] reason=${details.reason} exitCode=${details.exitCode}`);
  });

  if (devServerUrl) {
    await mainWindow.loadURL(devServerUrl);
  } else {
    await mainWindow.loadFile(rendererIndexPath);
  }
}

app.whenReady().then(async () => {
  Menu.setApplicationMenu(null);

  session.defaultSession.setPermissionCheckHandler(() => false);
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => {
    callback(false);
  });

  await createWindow();

  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      void createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") {
    app.quit();
  }
});

app.on("will-quit", () => {
  void shutdownOcrWorker();
});

ipcMain.handle("app:get-metadata", () => ({
  name: app.getName(),
  version: app.getVersion(),
  chrome: process.versions.chrome,
  electron: process.versions.electron,
  platform: process.platform
}));

ipcMain.handle("app:open-external", async (_event, url: string) => {
  if (!isSafeExternalUrl(url)) {
    return false;
  }

  await shell.openExternal(url);
  return true;
});

ipcMain.handle("app:copy-text", (event, input: unknown) => {
  if (!BrowserWindow.fromWebContents(event.sender)) return false;
  const value = clipboardText(input);
  if (value === null) return false;
  clipboard.writeText(value);
  return true;
});

ipcMain.handle("documents:pick-paths", async (event) => {
  const targetWindow = BrowserWindow.fromWebContents(event.sender);
  if (!targetWindow) {
    return [];
  }

  const result = await dialog.showOpenDialog(targetWindow, {
    title: "Select source documents",
    properties: ["openFile", "multiSelections"],
    filters: [
      {
        name: "Supported documents",
        extensions: [...supportedDocumentExtensions].map((extension) => extension.toLowerCase())
      }
    ]
  });

  if (result.canceled) {
    return [];
  }

  return result.filePaths;
});

ipcMain.handle("documents:inspect", async (event, filePaths: unknown) =>
  enqueueInspection(() => inspectDocuments(sanitizeInspectablePaths(filePaths, inspectionBatchSize), event.sender))
);

ipcMain.handle("documents:reveal", async (_event, filePath: unknown) => {
  const file = await existingDocumentPath(filePath);
  if (!file) return false;
  shell.showItemInFolder(file);
  return true;
});

ipcMain.handle("documents:open-source", async (_event, filePath: unknown) => {
  const file = await existingPreviewPath(filePath);
  if (!file) return false;
  return (await shell.openPath(file)) === "";
});

ipcMain.handle("documents:export-report", async (event, report: InspectionReport, sourcePaths: unknown = []) => {
  const targetWindow = BrowserWindow.fromWebContents(event.sender);
  if (!targetWindow || !report || !Array.isArray(report.documents) || report.documents.length > maxWorkspaceDocuments ||
      !report.documents.every((item) => item && isSupportedDocumentPath(item.path))) {
    return { saved: false, error: "Invalid inspection report." };
  }
  const protectedPaths = protectedExportPaths(getWorkspaceStatePath(), report.documents.map(item=>item.path), sourcePaths);
  if (!protectedPaths) return {saved: false, error:"Invalid export source list."};
  const contents = `${JSON.stringify(report, null, 2)}\n`;
  if (Buffer.byteLength(contents, "utf8") > maxWorkspaceBytes) return { saved: false, error: "The report exceeds the local export limit." };

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const scope = report.context?.scope;
  const scopeSuffix = scope === "selected" ? "-selected" : scope === "shown" ? "-filtered" : "";
  const result = await dialog.showSaveDialog(targetWindow, {
    title: "Export inspection report",
    defaultPath: path.join(app.getPath("documents"), `docent-inspection-report${scopeSuffix}-${timestamp}.json`),
    filters: [{ name: "JSON", extensions: ["json"] }]
  });
  if (result.canceled || !result.filePath) return { saved: false };

  await writeExportSafely(result.filePath, contents, protectedPaths);
  return { saved: true, path: result.filePath };
});

ipcMain.handle("documents:export-csv", async (event, csv: unknown, kind: unknown = "queue", protectedPaths: unknown = [], approvedSources: unknown = []) => {
  const targetWindow = BrowserWindow.fromWebContents(event.sender);
  if (!targetWindow || (kind !== "queue" && kind !== "approved-fields") || typeof csv !== "string" || !csv.trim() ||
      !Array.isArray(protectedPaths) || protectedPaths.length > maxWorkspaceDocuments || !protectedPaths.every(isSupportedDocumentPath)) {
    return { saved: false, error: "Invalid CSV export." };
  }
  if (Buffer.byteLength(csv, "utf8") > maxCsvExportBytes) return { saved: false, error: "The CSV exceeds the local export limit." };
  const sources = kind === "approved-fields" ? readApprovedSources(approvedSources) : [];

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const result = await dialog.showSaveDialog(targetWindow, {
    title: kind === "approved-fields" ? "Export approved fields" : "Export queue summary",
    defaultPath: path.join(app.getPath("documents"), `docent-${kind === "approved-fields" ? "approved-fields" : "queue-summary"}-${timestamp}.csv`),
    filters: [{ name: "CSV", extensions: ["csv"] }]
  });
  if (result.canceled || !result.filePath) return { saved: false };

  const sourceProblems = await verifyApprovedSources(sources);
  if (sourceProblems.length) {
    return { saved: false, error: "Approved files have changed or cannot be read. Inspect them again before exporting.", sourceProblems };
  }
  await writeExportSafely(result.filePath, csv, [getWorkspaceStatePath(), ...protectedPaths, ...sources.map(source => source.path)]);
  return { saved: true, path: result.filePath };
});

ipcMain.handle("workspace:load", async () => workspaceStore.load());

ipcMain.handle("workspace:save", async (_event, state: unknown) => {
  const sanitized = sanitizeWorkspaceState(state);
  if (!sanitized) {
    return false;
  }

  await workspaceStore.save({ ...sanitized, savedAt: new Date().toISOString() });
  return true;
});
