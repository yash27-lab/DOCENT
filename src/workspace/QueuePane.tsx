import { useLayoutEffect, useRef, type KeyboardEvent } from "react";
import { revealDelta } from "./navigation";
import type { WorkspaceDocument } from "../../shared/contracts";
import { attentionFilterOptions, reviewFilterOptions, type AttentionFilter, type QueueSortOrder, type ReviewFilter } from "./query";
import { countFingerprint } from "./summary";
import { activeCorrections, fieldWarningCount, missingFieldCount } from "../../shared/field-review";
import { inspectionWarnings } from "./inspection-state";

interface QueueFiltersProps {
  disabled?: boolean;
  search: string;
  reviewFilter: ReviewFilter;
  sort: QueueSortOrder;
  attention: AttentionFilter;
  reviewCounts: ReadonlyMap<ReviewFilter, number>;
  onSearch: (value: string) => void;
  onReviewFilter: (value: ReviewFilter) => void;
  onSort: (value: QueueSortOrder) => void;
  onAttention: (value: AttentionFilter) => void;
  onReset: () => void;
}

export function QueueFilters({ search, reviewFilter, sort, attention, reviewCounts, onSearch, onReviewFilter, onSort, onAttention, onReset, disabled }: QueueFiltersProps) {
  return (
    <div className="queue-filters">
      <div className="panel-toolbar">
        <label className="search-shell">
          <span className="search-label">Search documents</span>
          <input id="queue-search" aria-keyshortcuts="Control+F Meta+F" className="search-input" disabled={disabled} type="search" maxLength={240} placeholder='Name, text, or "exact phrase"'
            value={search} onChange={(event) => onSearch(event.target.value)} onKeyDown={event => {
              if (event.key === "Escape" && search) { event.preventDefault(); onSearch(""); }
            }} />
        </label>
        <label className="sort-shell">
          <span className="search-label">Sort</span>
          <select className="sort-select" disabled={disabled} value={sort} onChange={(event) => onSort(event.target.value as QueueSortOrder)}>
            <option value="added">Recently added</option>
            <option value="name">File name</option>
            <option value="size">Largest first</option>
            <option value="pages">Most pages</option>
            <option value="modified">Recently modified</option>
            <option value="reviewActivity">Recent review activity</option>
          </select>
        </label>
        <label className="sort-shell">
          <span className="search-label">Show files</span>
          <select className="sort-select attention-select" disabled={disabled} value={attention}
            onChange={event => onAttention(event.target.value as AttentionFilter)}>
            {attentionFilterOptions.map(option => <option key={option}>{option}</option>)}
          </select>
        </label>
      </div>
      <div className="filter-chip-row" role="group" aria-label="Review status">
        {reviewFilterOptions.map((status) => (
          <button className={reviewFilter === status ? "filter-chip filter-chip-active" : "filter-chip"}
            aria-pressed={reviewFilter === status} disabled={disabled} key={status} type="button" onClick={() => onReviewFilter(status)}>
            {status}<span className="filter-chip-count">{reviewCounts.get(status) ?? 0}</span>
          </button>
        ))}
      </div>
      {(search.trim() || reviewFilter !== "All" || attention !== "All files") &&
        <button className="utility-button reset-filters" type="button" disabled={disabled} onClick={onReset}>Reset filters</button>}
    </div>
  );
}

interface QueueListProps {
  locked?: boolean;
  documents: readonly WorkspaceDocument[];
  queueSize: number;
  selectedId: string | null;
  fingerprints: ReadonlyMap<string, number>;
  onSelect: (id: string) => void;
  onAdd: () => void;
  canAdd: boolean;
  onReset: () => void;
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function QueueList({ documents, queueSize, selectedId, fingerprints, onSelect, onAdd, canAdd, onReset, locked }: QueueListProps) {
  const listRef = useRef<HTMLUListElement>(null);
  useLayoutEffect(() => {
    const list = listRef.current;
    const selected = list?.querySelector<HTMLButtonElement>('[aria-current="true"]');
    if (!list || !selected) return;
    const bounds = list.getBoundingClientRect();
    const row = selected.getBoundingClientRect();
    list.scrollTop += revealDelta(bounds.top, bounds.bottom, row.top, row.bottom);
  }, [documents, selectedId]);

  function moveFocus(event: KeyboardEvent<HTMLUListElement>) {
    if (locked || !["ArrowUp", "ArrowDown", "Home", "End"].includes(event.key)) return;
    const buttons = Array.from(event.currentTarget.querySelectorAll("button"));
    if (buttons.length === 0) return;
    event.preventDefault();
    const index = buttons.findIndex((button) => button === event.target);
    const next = event.key === "Home" ? 0
      : event.key === "End" ? buttons.length - 1
      : Math.max(0, Math.min(buttons.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)));
    onSelect(documents[next].id);
    buttons[next].focus({ preventScroll: true });
  }

  if (documents.length === 0) {
    return (
      <div className="empty-state">
        <strong>{queueSize > 0 ? "No matching documents" : "No documents yet"}</strong>
        <p>{queueSize > 0 ? "Try a different search or clear the filters." : "Add files or drop them here to start a review."}</p>
        {queueSize > 0
          ? <button className="utility-button" type="button" disabled={locked} onClick={onReset}>Clear filters</button>
          : <button className="utility-button" type="button" disabled={!canAdd} onClick={onAdd}>Add files</button>}
      </div>
    );
  }

  return (
    <ul className="queue-list" ref={listRef} aria-label="Documents" onKeyDown={moveFocus}>
      {documents.map((document, index) => {
        const selected = document.id === selectedId;
        const canTab = selected || (selectedId === null && index === 0);
        const correctionCount = activeCorrections(document).length;
        const warnings = fieldWarningCount(document);
        const missing = missingFieldCount(document);
        const flags = [
          ...inspectionWarnings(document),
          warnings ? `${warnings} format ${warnings === 1 ? "warning" : "warnings"}` : null,
          missing ? `${missing} missing ${missing === 1 ? "field" : "fields"}` : null,
          document.analysis.sensitivity === "Restricted" ? "Restricted" : null,
          document.pii.riskLevel === "High" ? "High identifier risk" : null,
          countFingerprint(document, fingerprints) > 1 ? "Duplicate" : null
        ].filter(Boolean);
        return (
          <li key={document.id}>
            <button className={selected ? "queue-row queue-row-selected" : "queue-row"} aria-current={selected ? "true" : undefined} disabled={locked}
              tabIndex={canTab ? 0 : -1} onClick={() => onSelect(document.id)} type="button">
              <span className="queue-file">
                <strong>{document.name}</strong>
                <small>
                  {document.extension} · {formatSize(document.fileSizeBytes)}
                  {document.pageCount !== null ? ` · ${document.pageCount} page${document.pageCount === 1 ? "" : "s"}` : ""}
                </small>
                {flags.length > 0 && <small className="queue-flags">{flags.join(" · ")}</small>}
                {correctionCount > 0 && <small className="queue-edits">{correctionCount} edited {correctionCount === 1 ? "field" : "fields"}</small>}
              </span>
              <span className="review-status" data-status={document.review.status}>{document.review.status}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
