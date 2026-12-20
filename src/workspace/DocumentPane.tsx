import { useRef, useState } from "react";
import { TextPreviewPane } from "./TextPreviewPane";
import { ReviewHistory } from "./ReviewHistory";
import { CopyControl } from "./CopyControl";
import { hasReadableText } from "../../shared/text";
import type { ReviewReason, ReviewStatus, WorkspaceDocument } from "../../shared/contracts";
import { reviewStatuses } from "../../shared/review-options";
import { canApprove } from "./review";
import { fieldWarningCount, hasFingerprint } from "../../shared/field-review";
import { maxReviewNotesLength } from "../../shared/limits";
import { FieldReview } from "./FieldReview";
import { canOpenSourceExtension } from "../../shared/document-types";

const panes = ["Review", "Extracted text", "History", "File details"] as const;
type Pane = (typeof panes)[number];

type DetailProps = {
  document: WorkspaceDocument | null;
  duplicateCount: number;
  busy: boolean;
  draftOpen: boolean;
  onDraftChange: (open: boolean) => void;
  onReviewStatus: (status: ReviewStatus) => void;
  onNotes: (notes: string) => void;
  onCorrection: (fieldKey: string, value: string | null) => void;
  onInspect: () => void;
  onOpenSource: () => void;
  onReveal: () => void;
  onRemove: () => void;
};

function localDate(value: string | null) {
  if (!value) return "Not recorded";
  const date = new Date(value);
  return Number.isNaN(date.valueOf()) ? "Not recorded" : date.toLocaleString();
}

function Facts({ values }: { values: [string, string | number | null][] }) {
  return (
    <dl className="facts">
      {values.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value !== null && value !== "" ? value : "Not available"}</dd>
        </div>
      ))}
    </dl>
  );
}

function IdentifierFindings({ document }: { document: WorkspaceDocument }) {
  const { pii } = document;
  const hasText = hasReadableText(document.previewText) || hasReadableText(document.ocr.textPreview);
  return (
    <section className="review-section">
      <h4>Personal and payment identifiers</h4>
      {pii.findings.length > 0 ? (
        <>
          <p>{pii.totalMatches} possible {pii.totalMatches === 1 ? "match" : "matches"} · {pii.riskLevel} risk</p>
          <ul className="finding-list">
            {pii.findings.map((finding) => (
              <li key={finding.category}>
                <strong>{finding.category}</strong>
                <span>{finding.count}{finding.examples.length > 0 ? ` · ${finding.examples.join(", ")}` : ""}</span>
              </li>
            ))}
          </ul>
        </>
      ) : <p>{pii.riskLevel !== "None" ? "Saved identifier details are incomplete. Inspect the file again."
        : hasText ? "No matching identifiers in the text DOCENT read." : "No readable text to check."}</p>}
    </section>
  );
}

function FileFacts({ document, duplicateCount }: { document: WorkspaceDocument; duplicateCount: number }) {
  const { metadata, ocr } = document;
  return (
    <>
      <section className="review-section">
        <h4>File</h4>
        <Facts values={[
          ["Path", document.path], ["Modified", localDate(document.modifiedAt)], ["Inspected SHA-256", document.sha256],
          ["Pages", document.pageCount], ["Parser", document.parser], ["Duplicate files", Math.max(0, duplicateCount - 1)]
        ]} />
        {hasFingerprint(document) && <div className="field-actions">
          <CopyControl value={document.sha256} label="Copy fingerprint" accessibleLabel="Copy inspected SHA-256 fingerprint" />
        </div>}
      </section>
      <section className="review-section">
        <h4>Metadata</h4>
        <Facts values={[
          ["Title", metadata.title], ["Author", metadata.author], ["Creator", metadata.creator],
          ["Producer", metadata.producer], ["Subject", metadata.subject]
        ]} />
      </section>
      <section className="review-section">
        <h4>OCR</h4>
        <p>{ocr.note || "OCR did not run."}</p>
        <Facts values={[
          ["Status", ocr.status], ["Source", ocr.source], ["Engine", ocr.engine],
          ["Confidence", ocr.confidence === null ? null : `${ocr.confidence}%`],
          ["Pages read", ocr.pageLimit === null ? ocr.pagesProcessed : `${ocr.pagesProcessed} of ${ocr.pageLimit}`],
          ["Scan cleanup", ocr.preprocessing], ["Duration", ocr.durationMs === null ? null : `${ocr.durationMs} ms`],
          ["Characters read", ocr.extractedCharacters]
        ]} />
      </section>
      {document.analysis.signals.length > 0 && (
        <section className="review-section">
          <h4>Classification signals</h4>
          <ul className="signal-list">{document.analysis.signals.map((item) => <li key={item}>{item}</li>)}</ul>
        </section>
      )}
    </>
  );
}

const recheckMessages: Record<ReviewReason, string> = {
  "Fields edited": "Field values changed. Check them before making a new decision.",
  "File changed": "The file has changed. Edits for the old version are not carried over.",
  "Inspection failed": "DOCENT could not verify the file. Inspect it again before approving.",
  "Extraction changed": "The inspection results changed. Edits that no longer match were removed.",
  "Source check failed": "The original file changed or could not be read. Inspect it again before recording a decision."
};

export function DocumentPane({ document, duplicateCount, busy, draftOpen, onDraftChange, onReviewStatus, onNotes, onCorrection, onInspect, onOpenSource, onReveal, onRemove }: DetailProps) {
  const [pane, setPane] = useState<Pane>("Review");
  const [previewQuery,setPreviewQuery] = useState("");
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [confirmApproval, setConfirmApproval] = useState(false);
  const removeButton = useRef<HTMLButtonElement>(null);
  if (!document) {
    return (
      <article className="panel detail-panel detail-empty" aria-labelledby="detail-title">
        <h3 id="detail-title">File review</h3>
        <p>Select a document to see its review status, extracted fields, and text.</p>
      </article>
    );
  }

  const warnings = fieldWarningCount(document);
  function requestDecision(status: ReviewStatus) {
    if (status === "Approved" && document!.review.status !== "Approved" && warnings > 0) {
      setConfirmApproval(true);
    } else {
      setConfirmApproval(false);
      onReviewStatus(status);
    }
  }
  return (
    <article className="panel detail-panel" aria-labelledby="detail-title">
      <header className="detail-header">
        <div>
          <h3 id="detail-title" tabIndex={-1}>{document.name}</h3>
          <p>{document.status} · {document.analysis.sensitivity} sensitivity</p>
        </div>
        <div className="detail-actions">
          {canOpenSourceExtension(document.extension) && <button className="utility-button" type="button"
            disabled={busy} onClick={onOpenSource}>Open source</button>}
          <button className="utility-button" type="button" onClick={onReveal}>Show in folder</button>
          <button className="utility-button utility-button-danger" type="button" ref={removeButton}
            disabled={busy || draftOpen || confirmRemove} onClick={() => setConfirmRemove(true)}>Remove</button>
        </div>
      </header>
      {confirmRemove && (
        <div className="remove-prompt" role="group" aria-label="Confirm file removal">
          <p>Remove this file and its review notes and edits from the queue? The original file stays where it is.</p>
          <div className="field-actions">
            <button className="utility-button" type="button" autoFocus onClick={() => {
              setConfirmRemove(false);
              window.requestAnimationFrame(() => removeButton.current?.focus());
            }}>Cancel</button>
            <button className="utility-button utility-button-danger" type="button" disabled={busy || draftOpen} onClick={() => {
              setConfirmRemove(false);
              onRemove();
            }}>Remove file</button>
          </div>
        </div>
      )}
      <div className="detail-tabs" role="group" aria-label="File review views">
        {panes.map((item) => (
          <button type="button" key={item} aria-pressed={item === pane} disabled={draftOpen && item !== pane} onClick={() => setPane(item)}>{item}</button>
        ))}
      </div>

      {pane === "Review" && (
        <div className="detail-body">
          <section className="review-section">
            <div className="review-section-heading">
              <h4>Review decision</h4>
              <button className="utility-button" type="button" disabled={busy || draftOpen} onClick={() => {setConfirmApproval(false); onInspect();}}>Inspect this file again</button>
            </div>
            {document.note && <p>{document.note}</p>}
            {document.review.recheckReason && <p className="review-reason">{recheckMessages[document.review.recheckReason]}</p>}
            <div className="review-grid">
              <label className="review-field">
                <span>Status</span>
                <select value={document.review.status} disabled={busy || draftOpen || document.review.requiresReinspection} onChange={(event) => requestDecision(event.target.value as ReviewStatus)}>
                  {reviewStatuses.map((status) => (
                    <option key={status} disabled={status === "Approved" && !canApprove(document)}>{status}</option>
                  ))}
                </select>
              </label>
              <div className="review-field">
                <span>Last decision</span>
                <strong>{localDate(document.review.reviewedAt)}</strong>
              </div>
            </div>
            {confirmApproval && warnings > 0 && (
              <div className="review-reason">
                <p>{warnings} chosen {warnings === 1 ? "field has" : "fields have"} format warnings. Compare the values with the original before approving.</p>
                <div className="field-actions">
                  <button className="utility-button" type="button" onClick={()=>setConfirmApproval(false)}>Cancel approval</button>
                  <button className="utility-button" type="button" disabled={busy || draftOpen || !canApprove(document)} onClick={()=>{
                    setConfirmApproval(false);
                    onReviewStatus("Approved");
                  }}>Approve with warnings</button>
                </div>
              </div>
            )}
            <label className="review-notes">
              <span>Review notes</span>
              <textarea rows={3} maxLength={maxReviewNotesLength} disabled={busy || draftOpen} value={document.review.notes}
                placeholder="What did you check?" onChange={(event) => onNotes(event.target.value)} />
            </label>
          </section>
          <section className="review-section">
            <h4>Classification</h4>
            <Facts values={[
              ["Document type", document.analysis.documentClass],
              ["Sensitivity", document.analysis.sensitivity],
              ["Classification match score", document.analysis.confidence > 0 ? `${document.analysis.confidence}%` : null]
            ]} />
          </section>
          <IdentifierFindings document={document} />
          <FieldReview document={document} busy={busy} onCorrection={onCorrection} onDraftChange={open=>{ if(open)setConfirmApproval(false);onDraftChange(open); }}
            onFindSource={value=>{setPreviewQuery(value);setPane("Extracted text");}} />
        </div>
      )}

      {pane === "Extracted text" && (
        <div className="detail-body"><TextPreviewPane document={document} initialQuery={previewQuery} /></div>
      )}

      {pane === "History" && (
        <div className="detail-body"><ReviewHistory document={document} /></div>
      )}

      {pane === "File details" && (
        <div className="detail-body"><FileFacts document={document} duplicateCount={duplicateCount} /></div>
      )}
    </article>
  );
}
