import { useMemo, useState } from 'react';

import { describeWindow } from '../../shared/timing.ts';
import { validateFields } from '../../shared/timing.ts';
import { SIDES, type Candidate, type ItemFields, type SourceSummary, type Side, type Timing } from '../../shared/types.ts';
import { TimingInput } from '../components/TimingInput.tsx';
import { categoryColor } from '../ui.ts';

interface Props {
  sources: SourceSummary[];
  today: string;
  categories: string[];
  onCommit: (keep: Array<{ cid: string; fields: ItemFields }>, drop: string[]) => Promise<void>;
}

type Edit = Partial<Pick<Candidate, 'title' | 'side' | 'category' | 'priority' | 'notes' | 'timing'>>;
const SIDE_LABEL: Record<Side, string> = { deadline: 'Deadline', plan: 'Plan', duration: 'Ongoing', life: 'Life event' };

const toFields = (c: Candidate, edit: Edit | undefined): ItemFields => ({
  title: (edit?.title ?? c.title).trim() || c.title,
  notes: edit?.notes ?? c.notes,
  url: c.url,
  category: edit?.category ?? c.category,
  priority: edit?.priority ?? c.priority,
  status: 'open',
  side: edit?.side ?? c.side,
  timing: edit?.timing ?? c.timing,
  sourceId: c.sourceId,
  span: c.span,
  linkedTo: null,
});

/**
 * The review queue: everything proposed by an import waits here. Nothing is on
 * the timeline until it is kept; dropped items are remembered so a re-import
 * cannot offer them again.
 */
export function ReviewView({ sources, today, categories, onCommit }: Props) {
  const groups = sources.filter((s) => s.candidates.length > 0);
  const all = groups.flatMap((g) => g.candidates);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const patch = (cid: string, edit: Edit) => setEdits((prev) => ({ ...prev, [cid]: { ...prev[cid], ...edit } }));
  const dupes = useMemo(() => all.filter((c) => c.duplicateOf).length, [all]);

  const run = async (keep: Candidate[], drop: Candidate[]) => {
    setError('');
    for (const c of keep) {
      const problem = validateFields(toFields(c, edits[c.cid]));
      if (problem) {
        setError(`“${edits[c.cid]?.title ?? c.title}”: ${problem}`);
        return;
      }
    }
    setBusy(true);
    try {
      await onCommit(keep.map((c) => ({ cid: c.cid, fields: toFields(c, edits[c.cid]) })), drop.map((c) => c.cid));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  if (all.length === 0) {
    return (
      <div className="review-empty">
        <h2>Nothing waiting for review</h2>
        <p>Imports land here first, so you can check dates and drop anything you don’t want before it reaches the timeline.</p>
      </div>
    );
  }

  return (
    <div className="review">
      <div className="review-head">
        <div>
          <h2>Review <small>{all.length} waiting</small></h2>
          <p className="hint">Check the date each one was read as, fix anything off, then keep or drop.{dupes ? ` ${dupes} look like items you already have.` : ''}</p>
        </div>
        <div className="actions">
          <button disabled={busy} onClick={() => run([], all)}>Drop all</button>
          <button className="primary" disabled={busy} onClick={() => run(all.filter((c) => !c.duplicateOf), [])}>
            Keep all{dupes ? ` (skip ${dupes} likely duplicates)` : ` ${all.length}`}
          </button>
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}

      {groups.map((group) => (
        <section key={group.id} className="review-group">
          <h3>{group.name} <small>{group.candidates.length}</small></h3>
          {group.candidates.map((c) => {
            const e = edits[c.cid];
            const timing: Timing = e?.timing ?? c.timing;
            const side: Side = e?.side ?? c.side;
            return (
              <article key={c.cid} className={`candidate${c.duplicateOf ? ' dupe' : ''}`} style={{ '--cat': categoryColor(e?.category ?? c.category) } as React.CSSProperties}>
                <div className="candidate-main">
                  <input className="candidate-title" value={e?.title ?? c.title} onChange={(ev) => patch(c.cid, { title: ev.target.value })} aria-label="Title" />
                  <TimingInput key={`${c.cid}-${side === 'duration' ? 'span' : 'single'}`} value={timing} today={today} duration={side === 'duration'} onChange={(t) => patch(c.cid, { timing: t })} />
                  <div className="row">
                    <div className="segmented small" role="radiogroup" aria-label="Side">
                      {SIDES.map((s) => (
                        <button key={s} role="radio" aria-checked={side === s} className={side === s ? 'on' : ''} onClick={() => patch(c.cid, { side: s })}>
                          {SIDE_LABEL[s]}
                        </button>
                      ))}
                    </div>
                    <input list="categories-review" value={e?.category ?? c.category} onChange={(ev) => patch(c.cid, { category: ev.target.value })} placeholder="category" aria-label="Category" className="cat-input" />
                    <select value={e?.priority ?? c.priority} onChange={(ev) => patch(c.cid, { priority: Number(ev.target.value) as 1 | 2 | 3 })} aria-label="Priority">
                      <option value={1}>P1</option><option value={2}>P2</option><option value={3}>P3</option>
                    </select>
                  </div>
                  {c.span && <p className="source-quote">“{c.span}”</p>}
                  {c.flags.length > 0 && (
                    <p className="flags">{c.flags.map((f) => <span key={f} className="flag">{f}</span>)}</p>
                  )}
                  <p className="hint small">{timing.precision === 'someday' ? 'Will sit in Someday.' : describeWindow(timing)}</p>
                </div>
                <div className="candidate-actions">
                  <button className="primary" disabled={busy} onClick={() => run([c], [])}>Keep</button>
                  <button disabled={busy} onClick={() => run([], [c])}>Drop</button>
                </div>
              </article>
            );
          })}
        </section>
      ))}
      <datalist id="categories-review">{categories.map((c) => <option key={c} value={c} />)}</datalist>
    </div>
  );
}
