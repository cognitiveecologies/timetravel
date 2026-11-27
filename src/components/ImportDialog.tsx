import { useMemo, useRef, useState } from 'react';

import { guessMapping, parseCSV, rowsToCandidates, type CsvField, type CsvMapping } from '../../shared/csv.ts';
import { parseLine } from '../../shared/parseTiming.ts';
import { itemWhen } from '../../shared/timing.ts';
import { api, type Health, type RawCandidateInput } from '../api.ts';

interface Props {
  today: string;
  health: Health | undefined;
  onClose: () => void;
  /** Called after candidates land in the review queue. */
  onQueued: (count: number, warnings?: string[]) => void;
}

const MAX_FILE_BYTES = 4 * 1024 * 1024;
const SIDE_LABEL = { deadline: 'Deadline', plan: 'Plan', duration: 'Ongoing', life: 'Life event' } as const;
const CSV_FIELDS: Array<[CsvField, string]> = [
  ['title', 'Title'], ['date', 'Date / timing'], ['start', 'Start date (for spans)'], ['end', 'End date (for spans)'], ['category', 'Category'], ['notes', 'Notes'], ['url', 'Link'], ['priority', 'Priority (1–3)'],
];

export function ImportDialog({ today, health, onClose, onQueued }: Props) {
  const [tab, setTab] = useState<'paste' | 'csv'>('paste');
  return (
    <div className="scrim" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog" role="dialog" aria-label="Import">
        <header>
          <h2>Import</h2>
          <div className="tabs" role="tablist">
            <button role="tab" aria-selected={tab === 'paste'} className={tab === 'paste' ? 'on' : ''} onClick={() => setTab('paste')}>Paste or note</button>
            <button role="tab" aria-selected={tab === 'csv'} className={tab === 'csv' ? 'on' : ''} onClick={() => setTab('csv')}>CSV file</button>
          </div>
          <button className="ghost" onClick={onClose} aria-label="Close">✕</button>
        </header>
        {tab === 'paste' ? <PasteTab today={today} health={health} onQueued={onQueued} /> : <CsvTab today={today} onQueued={onQueued} />}
      </div>
    </div>
  );
}

function PasteTab({ today, health, onQueued }: Pick<Props, 'today' | 'health' | 'onQueued'>) {
  const [text, setText] = useState('');
  const [focus, setFocus] = useState('');
  const [busy, setBusy] = useState<'lines' | 'claude' | null>(null);
  const [error, setError] = useState('');
  const created = useRef<{ id: string; text: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const trimmed = text.trim();
  const lineCount = useMemo(() => trimmed.split(/\r?\n/).filter((l) => l.trim()).length, [trimmed]);

  /** One source per distinct text, so retrying after an error doesn't pile up duplicates. */
  const ensureSource = async (): Promise<string> => {
    if (created.current?.text === trimmed) return created.current.id;
    const source = await api.createSource('paste', '', trimmed);
    created.current = { id: source.id, text: trimmed };
    return source.id;
  };

  const loadFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError('That file is over 4 MB — paste the relevant part instead.');
      return;
    }
    setError('');
    setText(await file.text());
  };

  const asLines = async () => {
    setBusy('lines');
    setError('');
    try {
      const raws: RawCandidateInput[] = [];
      for (const line of trimmed.split(/\r?\n/)) {
        const parsed = parseLine(line, today);
        if (!parsed) continue;
        raws.push({ title: parsed.title, notes: parsed.notes, category: parsed.category, side: parsed.side, timing: parsed.timing, span: line.trim() });
      }
      const id = await ensureSource();
      const { count } = await api.addCandidates(id, raws);
      onQueued(count);
    } catch (e) {
      setError((e as Error).message);
      setBusy(null);
    }
  };

  const withClaude = async () => {
    setBusy('claude');
    setError('');
    try {
      const id = await ensureSource();
      const { count, warnings } = await api.extract(id, focus);
      onQueued(count, warnings);
    } catch (e) {
      setError(`${(e as Error).message} Your text is saved as a source, so you can try again.`);
      setBusy(null);
    }
  };

  const aiDown = health && !health.aiAvailable;

  return (
    <div className="dialog-body">
      <p className="hint">
        Paste anything: a list, an email, a long note. Nothing is saved to your timeline until you review it.
      </p>
      <textarea
        className="paste-area"
        rows={12}
        value={text}
        onChange={(e) => setText(e.target.value)}
        placeholder={'NEA fellowship due March 17, 2027\nMacDowell residency, early spring 2027\nDraft artist statement, summer 2027\n…or a whole messy note'}
        autoFocus
      />
      <div className="row between">
        <span className="hint">{trimmed ? `${trimmed.length.toLocaleString()} characters · ${lineCount} lines` : 'Or load a .txt / .md file →'}</span>
        <button className="ghost" onClick={() => fileInput.current?.click()}>Load a text file…</button>
        <input ref={fileInput} type="file" accept=".txt,.md,.markdown,text/plain" hidden onChange={(e) => loadFile(e.target.files?.[0])} />
      </div>

      <label>
        Focus on (optional, for Claude)
        <input value={focus} onChange={(e) => setFocus(e.target.value)} placeholder="e.g. only things due in 2027" />
      </label>

      {error && <p className="error" role="alert">{error}</p>}

      <div className="actions">
        <button disabled={!trimmed || busy !== null} onClick={asLines}>
          {busy === 'lines' ? 'Adding…' : 'Add as lines (no AI)'}
        </button>
        <button className="primary" disabled={!trimmed || busy !== null || Boolean(aiDown)} onClick={withClaude}>
          {busy === 'claude' ? 'Asking Claude… this can take a minute' : 'Extract with Claude'}
        </button>
      </div>
      <p className="hint small">
        “Add as lines” reads one item per line and understands dates like “Mar 17 2027” or “spring 2027”. “Extract with Claude” runs only when you press it, once,
        on your Claude subscription, and works on messy prose. {aiDown && <b>Claude isn’t signed in on this computer, so only the no-AI option works right now.</b>}
      </p>
    </div>
  );
}

function CsvTab({ today, onQueued }: Pick<Props, 'today' | 'onQueued'>) {
  const [name, setName] = useState('');
  const [raw, setRaw] = useState('');
  const [rows, setRows] = useState<string[][]>([]);
  const [hasHeader, setHasHeader] = useState(true);
  const [mapping, setMapping] = useState<CsvMapping>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const headers = hasHeader ? rows[0] ?? [] : (rows[0] ?? []).map((_, i) => `Column ${i + 1}`);
  const data = hasHeader ? rows.slice(1) : rows;
  const candidates = useMemo(() => rowsToCandidates(data, mapping, today), [data, mapping, today]);

  const load = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setError('That file is over 4 MB.');
      return;
    }
    setError('');
    const text = await file.text();
    const parsed = parseCSV(text);
    setName(file.name);
    setRaw(text);
    setRows(parsed);
    setMapping(guessMapping(parsed[0] ?? []));
  };

  const send = async () => {
    setBusy(true);
    setError('');
    try {
      const source = await api.createSource('csv', name, raw);
      const { count } = await api.addCandidates(source.id, candidates.map(({ timing, ...c }) => ({ ...c, timing })));
      onQueued(count);
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  };

  return (
    <div className="dialog-body">
      <p className="hint">Upload a CSV or TSV (a spreadsheet exported as CSV works). No AI is used. Rows go to the review screen first.</p>
      <input type="file" accept=".csv,.tsv,.txt,text/csv" onChange={(e) => load(e.target.files?.[0])} />

      {rows.length > 0 && (
        <>
          <label className="check-row">
            <input type="checkbox" checked={hasHeader} onChange={(e) => { setHasHeader(e.target.checked); setMapping(guessMapping(e.target.checked ? rows[0] : rows[0].map((_, i) => `Column ${i + 1}`))); }} />
            First row is a header
          </label>
          <div className="mapping">
            {CSV_FIELDS.map(([field, label]) => (
              <label key={field}>
                {label}
                <select
                  value={mapping[field] ?? ''}
                  onChange={(e) => setMapping({ ...mapping, [field]: e.target.value === '' ? undefined : Number(e.target.value) })}
                >
                  <option value="">— none —</option>
                  {headers.map((h, i) => <option key={i} value={i}>{h || `Column ${i + 1}`}</option>)}
                </select>
              </label>
            ))}
          </div>

          <div className="preview">
            <table>
              <thead><tr><th>Title</th><th>Understood as</th><th>Kind</th></tr></thead>
              <tbody>
                {candidates.slice(0, 6).map((c, i) => (
                  <tr key={i}>
                    <td>{c.title}</td>
                    <td className={c.timing ? '' : 'bad'}>{c.timing ? itemWhen({ side: c.side, timing: c.timing }) : c.flags[0] ?? 'no date'}</td>
                    <td>{SIDE_LABEL[c.side]}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="hint small">{candidates.length} rows ready{candidates.length > 6 ? ' (first 6 shown)' : ''}.{candidates.some((c) => !c.timing) ? ' Rows without a readable date go to “Someday” and can be fixed in review.' : ''}</p>
          </div>
        </>
      )}

      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button className="primary" disabled={!candidates.length || busy} onClick={send}>
          {busy ? 'Sending…' : `Send ${candidates.length || ''} to review`}
        </button>
      </div>
    </div>
  );
}
