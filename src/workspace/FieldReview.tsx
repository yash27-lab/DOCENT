import { useState, useId } from "react";
import type { FieldCorrection, WorkspaceDocument } from "../../shared/contracts";
import type { ExtractionField } from "../../electron/extraction-templates";
import { activeCorrections, canEditFields } from "../../shared/field-review";
import { maxCorrectionLength } from "../../shared/limits";

interface FieldRowProps {
  field: ExtractionField;
  correction?: FieldCorrection;
  canEdit: boolean;
  onCorrection: (value: string | null) => void;
}

function FieldRow({ field, correction, canEdit, onCorrection }: FieldRowProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const editorId = useId();
  const currentValue = correction?.value ?? field.value;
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
            <small className="field-help">Entered by reviewer · Not format checked</small>
          </>
        )}
        {!editing ? (
          <div className="field-actions">
            <button className="utility-button" type="button" disabled={!canEdit}
              aria-label={`Edit ${field.label}`} onClick={() => { setDraft(currentValue); setEditing(true); }}>
              Edit
            </button>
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
            setEditing(false);
          }}>
            <label htmlFor={editorId}>Value to use for {field.label}</label>
            <textarea id={editorId} rows={2} maxLength={maxCorrectionLength} value={draft}
              disabled={!canEdit} autoFocus onChange={(event) => setDraft(event.target.value)} />
            <div className="field-actions">
              <button className="utility-button" type="submit" disabled={!canEdit || draft === currentValue}>Save value</button>
              <button className="utility-button" type="button" onClick={() => setEditing(false)}>Cancel</button>
            </div>
          </form>
        )}
      </dd>
    </div>
  );
}

export function FieldReview({ document, busy, onCorrection }: {
  document: WorkspaceDocument;
  busy: boolean;
  onCorrection: (fieldKey: string, value: string | null) => void;
}) {
  const { extraction } = document;
  const corrections = new Map(activeCorrections(document).map((item) => [item.fieldKey, item]));
  const canEdit = canEditFields(document) && !busy;
  return (
    <section className="review-section">
      <h4>Extracted fields{corrections.size > 0 ? ` · ${corrections.size} edited` : ""}</h4>
      {!extraction.fields.length ? <p>No form fields were extracted.</p> : (
        <>
          {extraction.template && <p>{extraction.template} · Compare values with the original file.</p>}
          <p>Edits are saved separately. Format and identifier checks apply to the extracted text, not manual values.</p>
          <dl className="field-list">
            {extraction.fields.map((field) => (
              <FieldRow key={JSON.stringify([document.sha256, extraction.template, field.key, field.value, field.status])}
                field={field} correction={corrections.get(field.key)} canEdit={canEdit}
                onCorrection={(value) => onCorrection(field.key, value)} />
            ))}
          </dl>
        </>
      )}
    </section>
  );
}
