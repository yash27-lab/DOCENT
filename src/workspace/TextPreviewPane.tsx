import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { WorkspaceDocument } from "../../shared/contracts";
import { highlightPreview, wrapPreviewMatch, type PreviewPart } from "./preview-search";
import { revealDelta } from "./navigation";
import { describePreviewCoverage } from "./preview-coverage";

function PreviewBlock({ label, text, parts, count, searching, coverage, offset, activeIndex }: {
  label: string; text: string; parts: PreviewPart[]; count: number; searching: boolean; coverage: string;
  offset: number; activeIndex: number;
}) {
  const ref = useRef<HTMLPreElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    const selected = element?.querySelector('mark[data-current="true"]');
    if (!element || !selected) return;
    const bounds = element.getBoundingClientRect(), match = selected.getBoundingClientRect();
    element.scrollTop += revealDelta(bounds.top, bounds.bottom, match.top, match.bottom);
    const visible = selected.getBoundingClientRect();
    if (visible.top < 10 || visible.bottom > window.innerHeight - 10) selected.scrollIntoView({block:"nearest"});
  }, [parts, activeIndex]);
  let indexInMatches = offset;

  return (
    <section className="review-section">
      <h4>{label}{searching && text ? ` · ${count} matches` : ""}</h4>
      {coverage && <p className="preview-coverage">{coverage}</p>}
      {text ? <pre className="text-preview" ref={ref}>{parts.map((part,index) =>
        part.matched ? <mark key={index} data-current={indexInMatches++ === activeIndex}>{part.text}</mark> : <span key={index}>{part.text}</span>
      )}</pre> : <p>No text preview for this file.</p>}
    </section>
  );
}

export function TextPreviewPane({document, initialQuery = ""}: {document: WorkspaceDocument; initialQuery?: string}) {
  const [query,setQuery] = useState(initialQuery);
  const [matchIndex,setMatchIndex] = useState(0);
  function updateQuery(value: string) { setQuery(value); setMatchIndex(0); }
  const preview = document.previewText.trim();
  const ocr = document.ocr.textPreview.trim();
  const separateOcr = Boolean(ocr && ocr !== preview);
  const primary = useMemo(() => highlightPreview(preview,query),[preview,query]);
  const secondary = useMemo(() => highlightPreview(separateOcr ? ocr : "",query),[ocr,separateOcr,query]);
  const count = primary.count + secondary.count;
  const searching = Boolean(query.trim());
  const activeIndex = count ? Math.min(matchIndex,count-1) : 0;
  function move(direction: 1 | -1) { setMatchIndex(wrapPreviewMatch(activeIndex,direction,count)); }

  return (
    <>
      <section className="review-section">
        <p>A preview can omit pages or misread a scan. Check the original file before relying on it.</p>
        {(preview || separateOcr) && <div className="preview-search">
          <label className="search-shell">
            <span className="search-label">Find in previews</span>
            <input className="search-input preview-search-input" type="search" maxLength={200} value={query}
              onChange={event=>updateQuery(event.target.value)} onKeyDown={event=>{
                if (event.key==="Escape" && query) {event.preventDefault();updateQuery("");}
                if (event.key==="Enter" && count) {event.preventDefault();move(event.shiftKey ? -1 : 1);}
              }} />
          </label>
          {searching && <div className="match-navigation">
            <p role="status">{count ? `Match ${activeIndex+1} of ${count}` : "No matches in the displayed text"}</p>
            <button className="utility-button" type="button" disabled={count<2} onClick={()=>move(-1)}>Previous match</button>
            <button className="utility-button" type="button" disabled={count<2} onClick={()=>move(1)}>Next match</button>
          </div>}
        </div>}
      </section>
      <PreviewBlock label="Text preview" text={preview} parts={primary.parts} count={primary.count} searching={searching} coverage={describePreviewCoverage(document,"primary")} offset={0} activeIndex={activeIndex} />
      {separateOcr && <PreviewBlock label="OCR preview" text={ocr} parts={secondary.parts} count={secondary.count} searching={searching} coverage={describePreviewCoverage(document,"ocr")} offset={primary.count} activeIndex={activeIndex} />}
    </>
  );
}
