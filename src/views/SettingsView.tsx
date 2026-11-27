import { useRef, useState } from 'react';

import type { Settings, SourceSummary } from '../../shared/types.ts';
import type { Health } from '../api.ts';
import { TaskAppSection } from '../components/TaskAppSection.tsx';

interface Props {
  settings: Settings;
  sources: SourceSummary[];
  health: Health | undefined;
  onSaveSettings: (s: Settings) => Promise<void>;
  onImportJson: (state: unknown, mode: 'replace' | 'merge') => Promise<string>;
  onDeleteSource: (id: string) => Promise<void>;
  onExtractAgain: (id: string) => Promise<void>;
}

export function SettingsView({ settings, sources, health, onSaveSettings, onImportJson, onDeleteSource, onExtractAgain }: Props) {
  const [r, setR] = useState(settings.reminders);
  const [message, setMessage] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const mode = useRef<'replace' | 'merge'>('merge');

  const valid = r.short >= 1 && r.short <= r.medium && r.medium <= r.long;

  const importFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const state = JSON.parse(await file.text());
      setMessage(await onImportJson(state, mode.current));
    } catch (e) {
      setMessage(`Couldn't import that file: ${(e as Error).message}`);
    }
  };

  return (
    <div className="settings">
      <section>
        <h2>Reminder note</h2>
        <p className="hint">How far ahead the sticky note looks. Each band starts where the last one ends, so an item shows once.</p>
        <div className="row">
          {(['short', 'medium', 'long'] as const).map((k) => (
            <label key={k}>
              {k[0].toUpperCase() + k.slice(1)} (days)
              <input type="number" min={1} value={r[k]} onChange={(e) => setR({ ...r, [k]: Number(e.target.value) })} />
            </label>
          ))}
        </div>
        {!valid && <p className="error">Short must be no longer than medium, and medium no longer than long.</p>}
        <button className="primary" disabled={!valid} onClick={async () => { await onSaveSettings({ ...settings, reminders: r }); setMessage('Saved.'); }}>Save</button>
      </section>

      {health?.taskApp && <TaskAppSection settings={settings} onSaveSettings={onSaveSettings} />}

      <section>
        <h2>Your data</h2>
        <p className="hint">Stored in one file on this computer{health ? <>: <code>{health.dataFile}</code></> : ''}. A daily backup is kept beside it for 30 days.</p>
        <div className="actions left">
          <a className="button" href="/api/export" download>Export JSON</a>
          <button onClick={() => { mode.current = 'merge'; fileInput.current?.click(); }}>Import JSON (add missing)</button>
          <button className="danger" onClick={() => {
            if (window.confirm('Replace everything with the contents of a file? Your current timeline will be overwritten (the daily backup keeps yesterday’s copy).')) {
              mode.current = 'replace';
              fileInput.current?.click();
            }
          }}>Replace from JSON…</button>
          <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={(e) => { importFile(e.target.files?.[0]); e.target.value = ''; }} />
        </div>
      </section>

      <section>
        <h2>Claude</h2>
        <p className="hint">
          {health?.aiAvailable ? 'Claude is signed in on this computer.' : 'Claude Code isn’t signed in on this computer, so “Extract with Claude” is unavailable. Run `claude` in Terminal once and sign in.'}
          {' '}It is only ever called when you press an Extract button.
        </p>
      </section>

      <section>
        <h2>Sources <small>{sources.length}</small></h2>
        <p className="hint">Everything you’ve pasted or uploaded is kept so you can extract again later.</p>
        {sources.length === 0 && <p className="empty">No sources yet.</p>}
        <ul className="source-list">
          {[...sources].reverse().map((s) => (
            <li key={s.id}>
              <span className="source-name">{s.name}</span>
              <span className="hint small">{new Date(s.createdAt).toLocaleDateString()} · {s.textLength.toLocaleString()} chars · {s.runs.length} Claude run{s.runs.length === 1 ? '' : 's'}</span>
              <span className="spacer" />
              {s.kind !== 'csv' && (
                <button disabled={busyId === s.id || !health?.aiAvailable} onClick={async () => { setBusyId(s.id); try { await onExtractAgain(s.id); } catch (e) { setMessage((e as Error).message); } setBusyId(null); }}>
                  {busyId === s.id ? 'Asking Claude…' : 'Extract again'}
                </button>
              )}
              <button className="danger" onClick={() => window.confirm(`Delete this source? Items already on your timeline stay.`) && onDeleteSource(s.id)}>Delete</button>
            </li>
          ))}
        </ul>
      </section>

      {message && <p className="toast-inline" role="status">{message}</p>}
    </div>
  );
}
