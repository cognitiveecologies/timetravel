import { useState } from 'react';

import { somedayTiming, validateFields } from '../../shared/timing.ts';
import { SIDES, STATUSES, type Item, type ItemFields, type Side, type Status } from '../../shared/types.ts';
import { TimingInput } from './TimingInput.tsx';

interface Props {
  /** null = creating a new item. */
  item: Item | null;
  today: string;
  categories: string[];
  deadlines: Item[];
  onSave: (fields: ItemFields) => Promise<void>;
  onDelete?: () => Promise<void>;
  onClose: () => void;
}

const blank = (): ItemFields => ({
  title: '', notes: '', url: '', category: '', column: null, priority: 2, status: 'open', side: 'plan',
  timing: somedayTiming(), sourceId: null, span: '', linkedTo: null,
});

const COLUMN_COUNT = 8;

const STATUS_LABEL: Record<Status, string> = { open: 'Open', done: 'Done', submitted: 'Submitted', dropped: 'Dropped' };
const SIDE_LABEL: Record<Side, string> = { deadline: 'Deadline', plan: 'Plan', duration: 'Ongoing', life: 'Life event' };
const SIDE_HELP: Record<Side, string> = {
  deadline: 'Left of the spine, on its date.',
  plan: 'Floats on the right, somewhere inside its window.',
  duration: 'A bar on the right, running from its start to its end.',
  life: 'A milestone on the right, on its date: a moment in your life rather than a task.',
};

export function ItemDrawer({ item, today, categories, deadlines, onSave, onDelete, onClose }: Props) {
  const [f, setF] = useState<ItemFields>(() => {
    if (!item) return blank();
    const { id: _id, createdAt: _c, updatedAt: _u, ...fields } = item;
    return fields;
  });
  const [busy, setBusy] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [error, setError] = useState('');
  const set = <K extends keyof ItemFields>(key: K, value: ItemFields[K]) => setF((prev) => ({ ...prev, [key]: value }));

  const save = async () => {
    if (!f.title.trim()) {
      setError('Give it a title.');
      return;
    }
    const problem = validateFields(f);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onSave({ ...f, title: f.title.trim() });
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  const linkable = deadlines.filter((d) => d.id !== item?.id);

  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <aside className="drawer" role="dialog" aria-label={item ? 'Edit item' : 'New item'}>
        <header>
          <h2>{item ? 'Edit item' : 'New item'}</h2>
          <button className="ghost" onClick={onClose} aria-label="Close">✕</button>
        </header>

        <label>
          Title
          <input autoFocus value={f.title} onChange={(e) => set('title', e.target.value)} onKeyDown={(e) => e.key === 'Enter' && save()} />
        </label>

        <div className="field">
          <span className="label">When</span>
          <TimingInput key={f.side === 'duration' ? 'span' : 'single'} value={f.timing} today={today} duration={f.side === 'duration'} onChange={(t) => set('timing', t)} />
        </div>

        <div className="field">
          <span className="label">Sits on</span>
          <div className="segmented" role="radiogroup" aria-label="Side of the timeline">
            {SIDES.map((side) => (
              <button key={side} role="radio" aria-checked={f.side === side} className={f.side === side ? 'on' : ''} onClick={() => set('side', side)}>
                {SIDE_LABEL[side]}
              </button>
            ))}
          </div>
          <p className="hint small">{SIDE_HELP[f.side]}</p>
        </div>

        {f.side !== 'deadline' && (
          <label>
            Column
            <select
              value={f.column ?? ''}
              onChange={(e) => set('column', e.target.value ? Number(e.target.value) : null)}
            >
              <option value="">Auto — group with its category</option>
              {Array.from({ length: COLUMN_COUNT }, (_, i) => i + 1).map((n) => (
                <option key={n} value={n}>Column {n}</option>
              ))}
            </select>
            <p className="hint small">Which track it sits in, alongside the calendar. Auto groups it by category instead.</p>
          </label>
        )}

        <div className="row">
          <label>
            Category
            <input list="categories" value={f.category} onChange={(e) => set('category', e.target.value)} placeholder="grant, residency…" />
            <datalist id="categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
          </label>
          <label>
            Priority
            <select value={f.priority} onChange={(e) => set('priority', Number(e.target.value) as 1 | 2 | 3)}>
              <option value={1}>P1 · must not miss</option>
              <option value={2}>P2 · normal</option>
              <option value={3}>P3 · nice to have</option>
            </select>
          </label>
          <label>
            Status
            <select value={f.status} onChange={(e) => set('status', e.target.value as Status)}>
              {STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
            </select>
          </label>
        </div>

        {f.side !== 'deadline' && linkable.length > 0 && (
          <label>
            Preparing for (optional)
            <select value={f.linkedTo ?? ''} onChange={(e) => set('linkedTo', e.target.value || null)}>
              <option value="">—</option>
              {linkable.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </select>
          </label>
        )}

        <label>
          Link
          <input type="url" value={f.url} onChange={(e) => set('url', e.target.value)} placeholder="https://…" />
        </label>

        <label>
          Notes
          <textarea rows={5} value={f.notes} onChange={(e) => set('notes', e.target.value)} />
        </label>

        {f.span && <p className="source-quote">From your source: “{f.span}”</p>}
        {error && <p className="error" role="alert">{error}</p>}

        <footer>
          {item && onDelete && (confirmingDelete ? (
            <>
              <button
                className="danger"
                disabled={busy}
                onClick={async () => {
                  setBusy(true);
                  setError('');
                  try {
                    await onDelete();
                  } catch (e) {
                    setError((e as Error).message);
                    setBusy(false);
                    setConfirmingDelete(false);
                  }
                }}
              >
                Yes, delete
              </button>
              <button disabled={busy} onClick={() => setConfirmingDelete(false)}>Keep</button>
            </>
          ) : (
            <button className="danger" disabled={busy} onClick={() => setConfirmingDelete(true)}>
              Delete
            </button>
          ))}
          <span className="spacer" />
          {item && f.status === 'open' && (
            <button disabled={busy} onClick={() => onSave({ ...f, status: 'done' })}>Mark done</button>
          )}
          <button className="primary" disabled={busy} onClick={save}>{item ? 'Save' : 'Add to timeline'}</button>
        </footer>
      </aside>
    </div>
  );
}
