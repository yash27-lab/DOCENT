import type { WorkspaceDocument } from "../../shared/contracts";
import { activityLabel } from "../../shared/review-activity";
import { maxReviewActivityEntries } from "../../shared/limits";

export function ReviewHistory({document}: {document: WorkspaceDocument}) {
  const activity = document.review.activity ?? [];
  const labels = new Map(document.extraction.fields.map(field=>[field.key,field.label]));
  return (
    <section className="review-section">
      <h4>Review history</h4>
      <p>Decisions, field changes, and inspection events. Previous field values and note contents are not recorded here.</p>
      {Boolean(document.review.activityOmitted) &&
        <p className="review-reason">{document.review.activityOmitted} older events omitted. DOCENT keeps the most recent {maxReviewActivityEntries} events.</p>}
      {!activity.length ? <p>History is recorded from the first review action in this version. Earlier decisions are not reconstructed.</p> : (
        <ol className="history-list">
          {[...activity].reverse().map((event,index)=>(
            <li key={event.at + index}>
              <div>
                <strong>{activityLabel(event,labels)}</strong>
                <time dateTime={event.at}>{new Date(event.at).toLocaleString()}</time>
              </div>
              {event.sourceSha256 && <small title={event.sourceSha256}>Source SHA-256: {event.sourceSha256.slice(0,12)}…</small>}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
