# DOCENT

DOCENT parses regulated forms and business documents entirely on-device, classifies them against known templates, validates the fields it extracts, and flags sensitive personal data before anyone routes the document anywhere else.

## Document review

- Select documents through the native Electron file picker
- Drag documents into the queue for local inspection
- Parse PDF files locally on-device
- Run bounded multi-page OCR locally when PDF text extraction is weak
- Run local OCR directly on PNG and JPEG files with scan cleanup before recognition
- Show live inspection progress while DOCENT parses files and steps through OCR pages
- Show real page counts, document metadata, SHA-256 fingerprints, and extracted preview text
- Surface OCR status, source, confidence, runtime, preprocessing mode, processed pages, and recovered text in the operator workspace
- Infer likely document type and handling sensitivity from parsed text without leaving the device
- Scan extracted text locally for PII, including checksum-verified card and routing numbers, and surface masked findings with a per-document risk level
- Persist the local workspace, including review decisions and notes, in the app data directory with atomic writes
- Track document review state across `Pending`, `Needs review`, `Approved`, and `Rejected`
- Detect IRS W-9, IRS 1040, USCIS I-9, CMS-1500, and invoice layouts through a declarative template registry and surface structured extraction with per-field format validation
- Search the queue by filename, metadata, path, extracted text, or PII category, filter it by review status, and sort it by name, size, or page count
- Navigate the staging queue with arrow keys for faster review passes
- Flag duplicate documents locally through SHA-256 fingerprint matching
- Export a local JSON inspection report or a CSV queue summary for review or audit handoff

## Run locally

```bash
npm ci
npm run dev
```

## Build and launch

```bash
npm run build
npm start
```

## Checks

```bash
npm run check
```

```text
shared/          Desktop bridge and queue limits
electron/        File inspection, OCR, and workspace storage
src/workspace/   Queue, review panels, and exports
tests/           Synthetic input and regression tests
```

The unit tests use synthetic text and run without launching Electron or
contacting OCR services. When DOCENT cannot recover usable text from a PDF, it
reports the sensitivity as unknown.

## OCR note

OCR recognition runs locally. On first OCR use, the Tesseract English language data may be downloaded once and then cached in the app-data directory for reuse. Weak-text PDFs are currently OCR'd with a hard cap of three pages, and image OCR applies local scan cleanup before recognition. Document contents are not uploaded for OCR processing.

## Test documents

Public sample forms are included in [samples/README.md](./samples/README.md).

## Security posture

- Renderer sandbox is enabled
- `contextIsolation` is enabled
- `nodeIntegration` is disabled
- Navigation and permission requests are denied by default
- External links are brokered through the main process only
- The preload bridge is minimal
- PDF inspection happens locally in the Electron main process

See [SECURITY.md](./SECURITY.md) for the current security boundary of the desktop application.

## License

This project is licensed under the MIT License. See [LICENSE](./LICENSE).
