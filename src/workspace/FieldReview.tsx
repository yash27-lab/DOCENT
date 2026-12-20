import { useState, useId, useRef } from "react";
import type { FieldCorrection, WorkspaceDocument } from "../../shared/contracts";
import { checkManualFieldFormat, type ExtractionField } from "../../electron/extraction-templates";
import { activeCorrections, canEditFields, fieldReviewSummary, fieldKeysForReview, type FieldReviewFilter } from "../../shared/field-review";
import { maxCorrectionLength } from "../../shared/limits";
import { sourcePreviewQuery } from "./preview-search";
import { CopyControl } from "./CopyControl";

interface FieldRowProps {
  field: ExtractionField;
  templateName: string | null;
  correction?: FieldCorrection;
  canEdit: boolean;
  canCopy: boolean;
  onCorrection: (value: string | null) => void;
  onEditingChange: (open: boolean) => void;
  onFindSource?: () => void;
}

function FieldRow({ field, templateName, correction, canEdit, canCopy, onCorrection, onEditingChange, onFindSource }: FieldRowProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const editorId = useId();
  const editButton = useRef<HTMLButtonElement>(null);
  function closeEditor() {
    setEditing(false);
    onEditingChange(false);
    window.requestAnimationFrame(() => editButton.current?.focus());
  }
  const currentValue = correction?.value ?? field.value;
  const manualFormat = correction ? checkManualFieldFormat(templateName,field.key,correction.value) : "Not checked";
  const draftFormat = editing ? checkManualFieldFormat(templateName,field.key,draft) : "Not checked";
  return (
    <div>
      <dt>{field.label}</dt>
      <dd>
        {correction && <small>Read from file</small>}
        <span>{field.value || field.status}</span>
        {field.validation === "Suspect" && <small className="warning-text">Check the extracted format</small>}
        {field.validation === "Valid" && <small>Extracted format matches</small>}
        {correction && (
          <>
            <small>Edited value</small>
            <strong className="manual-value">{correction.value || "(blank)"}</strong>
            <small className={manualFormat === "Suspect" ? "warning-text" : "field-help"}>
              Entered by reviewer · {manualFormat === "Valid" ? "Format matches" : manualFormat === "Suspect" ? "Check manual format" : "Not format checked"}
            </small>
          </>
        )}
        {!editing ? (
          <div className="field-actions">
            <button className="utility-button" type="button" disabled={!canEdit}
              ref={editButton} aria-label={`Edit ${field.label}`} onClick={() => { setDraft(currentValue); setEditing(true); onEditingChange(true); }}>
              Edit
            </button>
            {canCopy && currentValue.trim() && <CopyControl value={currentValue} label="Copy value" accessibleLabel={`Copy chosen ${field.label}`} />}
            {onFindSource && <button className="utility-button" type="button" onClick={onFindSource}>Find in preview</button>}
            {correction && (
              <button className="utility-button" type="button" disabled={!canEdit}
                aria-label={`Restore extracted ${field.label}`} onClick={() => onCorrection(null)}>Use extracted value</button>
            )}
          </div>
        ) : (
          <form className="field-editor" onSubmit={(event) => {
            event.preventDefault();
            if (!canEdit || draft === currentValue) return;
            onCorrection(draft);
            closeEditor();
          }} onKeyDown={(event) => {
            if (event.key === "Escape") { event.preventDefault(); closeEditor(); }
          }}>
            <label htmlFor={editorId}>Value to use for {field.label}</label>
            <textarea id={editorId} rows={2} maxLength={maxCorrectionLength} value={draft}
              disabled={!canEdit} autoFocus onChange={(event) => setDraft(event.target.value)} />
            {draftFormat === "Suspect" && <small className="warning-text">The entered value does not match this field's format.</small>}
            {draftFormat === "Valid" && <small>Format matches. Check the actual value against the source.</small>}
            <div className="field-actions">
              <button className="utility-button" type="submit" disabled={!canEdit || draft === currentValue}>Save value</button>
              <button className="utility-button" type="button" onClick={closeEditor}>Cancel</button>
            </div>
          </form>
        )}
      </dd>
    </div>
  );
}

export function FieldReview({ document, busy, onCorrection, onDraftChange, onFindSource }: {
  document: WorkspaceDocument;
  busy: boolean;
  onCorrection: (fieldKey: string, value: string | null) => void;
  onDraftChange: (open: boolean) => void;
  onFindSource: (value: string) => void;
}) {
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [filter,setFilter] = useState<FieldReviewFilter>("all");
  const { extraction } = document;
  const corrections = new Map(activeCorrections(document).map((item) => [item.fieldKey, item]));
  const canEdit = canEditFields(document) && !busy;
  const counts = fieldReviewSummary(document);
  const visibleKeys = fieldKeysForReview(document,filter);
  const shownFields = extraction.fields.filter(field=>visibleKeys.has(field.key));
  return (
    <section className="review-section">
      <h4>Extracted fields</h4>
      {!extraction.fields.length ? <p>No form fields were extracted.</p> : (
        <>
          {extraction.template && <p>{extraction.template} · Compare values with the original file.</p>}
          <div className="field-overview" aria-label="Field review totals">
            <span>{counts.source} from file</span><span>{counts.manual} edited</span>
            <span>{counts.missing} not found</span>
            {counts.warnings > 0 && <span className="warning-text">{counts.warnings} format {counts.warnings===1?"warning":"warnings"}</span>}
          </div>
          <p>Edits are saved separately. Known format rules check entered values, not their accuracy. Identifier scanning covers extracted text only.</p>
          <label className="sort-shell field-filter">
            <span className="search-label">Show fields</span>
            <select className="sort-select" value={filter} disabled={editingKey !== null}
              onChange={event=>setFilter(event.target.value as FieldReviewFilter)}>
              <option value="all">All fields</option>
              <option value="attention">Missing or format warnings</option>
              <option value="edited">Edited fields</option>
            </select>
          </label>
          {!shownFields.length && <p>No fields match this selection.</p>}
          <dl className="field-list">
            {shownFields.map((field) => (
              <FieldRow key={JSON.stringify([document.sha256, extraction.template, field.key, field.value, field.status])}
                field={field} templateName={extraction.template} correction={corrections.get(field.key)} canEdit={canEdit && (editingKey === null || editingKey === field.key)}
                canCopy={!busy && editingKey === null && !document.review.requiresReinspection}
                onEditingChange={(open) => {
                  setEditingKey(open ? field.key : null);
                  onDraftChange(open);
                }}
                onFindSource={editingKey === null && !busy && sourcePreviewQuery(document,field.value) ? () => onFindSource(field.value) : undefined}
                onCorrection={(value) => onCorrection(field.key, value)} />
            ))}
          </dl>
        </>
      )}
    </section>
  );
}
