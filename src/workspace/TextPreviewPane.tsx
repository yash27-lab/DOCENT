import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { WorkspaceDocument } from "../../shared/contracts";
import { highlightPreview, type PreviewPart } from "./preview-search";
import { revealDelta } from "./navigation";
import { describePreviewCoverage } from "./preview-coverage";

function PreviewBlock({ label, text, parts, count, searching, coverage }: {
  label: string; text: string; parts: PreviewPart[]; count: number; searching: boolean; coverage: string
}) {
  const ref = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    const preview = ref.current;
    const firstMatch = preview?.querySelector("mark");
    if (!preview || !firstMatch) return;
    const bounds = preview.getBoundingClientRect(), match = firstMatch.getBoundingClientRect();
    preview.scrollTop += revealDelta(bounds.top, bounds.bottom, match.top, match.bottom);
  }, [parts]);

  return (
    <section className="review-section">
      <h4>{label}{searching && text ? ` · ${count} matches` : ""}</h4>
      {coverage && <p className="preview-coverage">{coverage}</p>}
      {text ? <pre className="text-preview" ref={ref}>{parts.map((part,index) =>
        part.matched ? <mark key={index}>{part.text}</mark> : <span key={index}>{part.text}</span>
      )}</pre> : <p>No text preview for this file.</p>}
    </section>
  );
}

export function TextPreviewPane({document, initialQuery = ""}: {document: WorkspaceDocument; initialQuery?: string}) {
  const [query,setQuery] = useState(initialQuery);
  const preview = document.previewText.trim();
  const ocr = document.ocr.textPreview.trim();
  const separateOcr = Boolean(ocr && ocr !== preview);
  const primary = useMemo(() => highlightPreview(preview,query),[preview,query]);
  const secondary = useMemo(() => highlightPreview(separateOcr ? ocr : "",query),[ocr,separateOcr,query]);
  const count = primary.count + secondary.count;
  const searching = Boolean(query.trim());

  return (
    <>
      <section className="review-section">
        <p>A preview can omit pages or misread a scan. Check the original file before relying on it.</p>
        {(preview || separateOcr) && <div className="preview-search">
          <label className="search-shell">
            <span className="search-label">Find in previews</span>
            <input className="search-input preview-search-input" type="search" maxLength={200} value={query}
              onChange={event=>setQuery(event.target.value)} onKeyDown={event=>{
                if (event.key==="Escape" && query) {event.preventDefault();setQuery("");}
              }} />
          </label>
          {searching && <p role="status">{count} {count===1?"match":"matches"} in the displayed text</p>}
        </div>}
      </section>
      <PreviewBlock label="Text preview" text={preview} parts={primary.parts} count={primary.count} searching={searching} coverage={describePreviewCoverage(document,"primary")} />
      {separateOcr && <PreviewBlock label="OCR preview" text={ocr} parts={secondary.parts} count={secondary.count} searching={searching} coverage={describePreviewCoverage(document,"ocr")} />}
    </>
  );
}
