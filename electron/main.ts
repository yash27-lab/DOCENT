import { app, BrowserWindow, Menu, dialog, ipcMain, session, shell } from "electron";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { PDFParse } from "pdf-parse";
import { inspectionBatchSize, maxWorkspaceDocuments, previewCharacters } from "../shared/limits";
import { existingDocumentPath, existingPreviewPath, getExtension, supportedDocumentExtensions } from "./document-paths";
import { sanitizeWorkspaceState } from "./workspace-codec";
import { createWorkspaceStore } from "./workspace-store";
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
  ocrImageFile,
  ocrPdfPages,
  shouldRunPdfOcr,
  shutdownOcrWorker,
  type OcrProgressUpdate
} from "./local-ocr";

const rendererIndexPath = path.join(__dirname, "../../dist/index.html");

let mainWindow: BrowserWindow | null = null;

const devServerUrl = process.env.VITE_DEV_SERVER_URL;
const previewPages = 2;
const maxPdfParseBytes = 15 * 1024 * 1024;
const maxCsvExportBytes = 5 * 1024 * 1024;

function getWorkspaceStatePath() {
  return path.join(app.getPath("userData"), "docent-workspace.json");
}

function getOcrStorageRoot() {
  return path.join(app.getPath("userData"), "ocr");
}

function sendInspectionProgress(progress: InspectionProgress) {
  mainWindow?.webContents.send("inspection:progress", progress);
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

function normalizeText(text: string) {
  return text.replace(/\r\n/g, "\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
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

async function hashFile(filePath: string) {
  return new Promise<string>((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);

    stream.on("data", (chunk) => {
      hash.update(chunk);
    });
    stream.on("error", reject);
    stream.on("end", () => {
      resolve(hash.digest("hex"));
    });
  });
}

function sanitizeInspectablePaths(input: unknown, limit = inspectionBatchSize) {
  if (!Array.isArray(input)) {
    return [];
  }

  const uniquePaths = new Set<string>();

  for (const entry of input) {
    if (typeof entry !== "string") {
      continue;
    }

    const trimmed = entry.trim();
    if (!trimmed || !path.isAbsolute(trimmed)) {
      continue;
    }

    if (!supportedDocumentExtensions.has(getExtension(trimmed))) {
      continue;
    }

    uniquePaths.add(trimmed);

    if (uniquePaths.size >= limit) {
      break;
    }
  }

  return [...uniquePaths];
}

const workspaceStore = createWorkspaceStore(getWorkspaceStatePath, sanitizeWorkspaceState);

async function inspectDocument(filePath: string, currentFileIndex: number, totalFiles: number): Promise<DocumentInspection> {
  const fileStats = await stat(filePath);
  const extension = getExtension(filePath);
  const name = path.basename(filePath);
  const sha256 = await hashFile(filePath);
  const ocrStorageRoot = getOcrStorageRoot();
  const emitOcrProgress = (progress: OcrProgressUpdate) => {
    sendInspectionProgress({
      stage: "Running OCR",
      currentFileIndex,
      totalFiles,
      fileName: name,
      detail: progress.detail,
      ocrPage: progress.ocrPage,
      ocrPageLimit: progress.ocrPageLimit
    });
  };

  sendInspectionProgress({
    stage: "Inspecting file",
    currentFileIndex,
    totalFiles,
    fileName: name,
    detail: "Inspecting document locally.",
    ocrPage: null,
    ocrPageLimit: null
  });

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

  if (isDirectImageOcrExtension(extension)) {
    const ocr = await ocrImageFile(filePath, fileStats.size, ocrStorageRoot, emitOcrProgress);
    const intelligence = buildDocumentIntelligence(extension, ocr.textPreview, base.metadata);

    if (ocr.status === "Completed") {
      return {
        ...base,
        parser: ocr.engine ?? "tesseract.js",
        pageCount: 1,
        previewText: ocr.textPreview,
        previewPages: 1,
        extractedCharacters: ocr.extractedCharacters,
        status: "Parsed locally",
        note: ocr.note,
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

  const fileBuffer = await readFile(filePath);
  const parser = new PDFParse({ data: fileBuffer });

  try {
    const info = await parser.getInfo({ parsePageInfo: false });
    const result = await parser.getText({ first: Math.min(info.total, previewPages) });
    const parsedPreviewText = normalizeText(result.text).slice(0, previewCharacters);
    const metadata: DocumentMetadata = {
      title: String(info.info?.Title ?? ""),
      author: String(info.info?.Author ?? ""),
      creator: String(info.info?.Creator ?? ""),
      producer: String(info.info?.Producer ?? ""),
      subject: String(info.info?.Subject ?? "")
    };
    const ocr = shouldRunPdfOcr(parsedPreviewText)
      ? await ocrPdfPages(filePath, ocrStorageRoot, emitOcrProgress)
      : {
          ...createDefaultOcrResult("OCR fallback not required. Extracted PDF text was strong enough for local analysis."),
          status: "Skipped" as const,
          source: "PDF OCR fallback"
        };
    const previewText = ocr.status === "Completed" && ocr.textPreview ? ocr.textPreview : parsedPreviewText;
    const intelligence = buildDocumentIntelligence(extension, previewText, metadata);

    return {
      ...base,
      parser: ocr.status === "Completed" ? "pdf-parse 2.4.5 + tesseract.js 7.0.0" : "pdf-parse 2.4.5",
      pageCount: info.total,
      previewText,
      previewPages: ocr.status === "Completed" ? Math.max(1, ocr.pagesProcessed) : Math.min(info.total, previewPages),
      extractedCharacters: ocr.status === "Completed" ? Math.max(result.text.length, ocr.extractedCharacters) : result.text.length,
      status: "Parsed locally",
      note:
        ocr.status === "Completed"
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
    const ocr = await ocrPdfPages(filePath, ocrStorageRoot, emitOcrProgress);

    if (ocr.status === "Completed" && ocr.textPreview) {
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
    await parser.destroy().catch(() => undefined);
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

async function inspectDocuments(filePaths: string[]) {
  const results: DocumentInspection[] = [];
  const totalFiles = filePaths.length;

  for (const [index, filePath] of filePaths.entries()) {
    try {
      const fileStats = await stat(filePath);
      if (!fileStats.isFile()) {
        results.push(buildErrorInspection(filePath, "Inspection failed: path is not a regular file."));
        continue;
      }

      results.push(await inspectDocument(filePath, index + 1, totalFiles));
    } catch (error) {
      const message = error instanceof Error ? error.message : "Unknown inspection failure";
      results.push(buildErrorInspection(filePath, `Inspection failed: ${message}`));
    }
  }

  if (totalFiles > 0) {
    sendInspectionProgress({
      stage: "Completed",
      currentFileIndex: totalFiles,
      totalFiles,
      fileName: path.basename(filePaths[totalFiles - 1]),
      detail: `Inspection completed for ${totalFiles} document(s).`,
      ocrPage: null,
      ocrPageLimit: null
    });
  }

  return results;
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
  closingWindow.webContents.on("will-prevent-unload", (event) => {
    const choice = dialog.showMessageBoxSync(closingWindow, {
      type: "warning",
      title: "Unsaved changes",
      message: "DOCENT has unsaved changes.",
      detail: "Keep the app open to finish saving or try again. Closing without saving can discard recent edits.",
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

app.on("before-quit", () => {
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

ipcMain.handle("documents:pick", async () => {
  const targetWindow = BrowserWindow.getFocusedWindow() ?? mainWindow;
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

  if (result.filePaths.length > maxWorkspaceDocuments) {
    throw new Error(`Select no more than ${maxWorkspaceDocuments} files at a time.`);
  }
  return enqueueInspection(() => inspectDocuments(sanitizeInspectablePaths(result.filePaths, maxWorkspaceDocuments)));
});

ipcMain.handle("documents:inspect", async (_event, filePaths: unknown) =>
  enqueueInspection(() => inspectDocuments(sanitizeInspectablePaths(filePaths)))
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

ipcMain.handle("documents:export-report", async (_event, report: InspectionReport) => {
  const targetWindow = BrowserWindow.getFocusedWindow() ?? mainWindow;
  if (!targetWindow) {
    return { saved: false };
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const result = await dialog.showSaveDialog(targetWindow, {
    title: "Export inspection report",
    defaultPath: path.join(app.getPath("documents"), `docent-inspection-report-${timestamp}.json`),
    filters: [{ name: "JSON", extensions: ["json"] }]
  });

  if (result.canceled || !result.filePath) {
    return { saved: false };
  }

  await writeFile(result.filePath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

  return {
    saved: true,
    path: result.filePath
  };
});

ipcMain.handle("documents:export-csv", async (_event, csv: unknown, kind: unknown = "queue") => {
  const targetWindow = BrowserWindow.getFocusedWindow() ?? mainWindow;
  if (!targetWindow || (kind !== "queue" && kind !== "approved-fields") ||
    typeof csv !== "string" || !csv.trim() || Buffer.byteLength(csv, "utf8") > maxCsvExportBytes) {
    return { saved: false };
  }

  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const result = await dialog.showSaveDialog(targetWindow, {
    title: kind === "approved-fields" ? "Export approved fields" : "Export queue summary",
    defaultPath: path.join(app.getPath("documents"), `docent-${kind === "approved-fields" ? "approved-fields" : "queue-summary"}-${timestamp}.csv`),
    filters: [{ name: "CSV", extensions: ["csv"] }]
  });

  if (result.canceled || !result.filePath) {
    return { saved: false };
  }

  await writeFile(result.filePath, csv, "utf8");

  return {
    saved: true,
    path: result.filePath
  };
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
