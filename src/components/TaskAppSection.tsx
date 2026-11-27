import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import type { Settings } from '../../shared/types.ts';
import { api } from '../api.ts';

interface Props {
  settings: Settings;
  onSaveSettings: (s: Settings) => Promise<void>;
}

const NO_INBOX = '';

export function TaskAppSection({ settings, onSaveSettings }: Props) {
  const qc = useQueryClient();
  const { enabled, exportBoardId } = settings.taskApp;
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');

  const status = useQuery({ queryKey: ['task-app-status'], queryFn: api.taskAppStatus, refetchInterval: enabled ? 5_000 : false });
  // What switching on would do. Only worth asking the task app while the link is off.
  const preview = useQuery({ queryKey: ['task-app-preview'], queryFn: api.taskAppPreview, enabled: !enabled, staleTime: 0, gcTime: 0 });
  const boards = useQuery({ queryKey: ['task-app-boards'], queryFn: api.taskAppBoards });

  const save = async (taskApp: Settings['taskApp']) => {
    setBusy(true);
    setMessage('');
    try {
      await onSaveSettings({ ...settings, taskApp });
      await qc.invalidateQueries({ queryKey: ['task-app-status'] });
    } catch (e) {
      setMessage((e as Error).message);
    }
    setBusy(false);
  };

  const syncNow = async () => {
    setBusy(true);
    setMessage('');
    try {
      const result = await api.taskAppSync();
      qc.setQueryData(['task-app-status'], result);
      await qc.invalidateQueries({ queryKey: ['state'] });
      if (result.lastSync && !result.lastSync.ok) setMessage(result.lastSync.error ?? 'Sync failed.');
    } catch (e) {
      setMessage((e as Error).message);
    }
    setBusy(false);
  };

  const last = status.data?.lastSync;
  const p = preview.data;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

  return (
    <section>
      <h2>Task app link</h2>
      <p className="hint">
        Keeps Timeline deadlines and dated task-app tasks in step, both ways. Only deadlines tied to one specific day travel;
        plans, stretches and fuzzy dates stay here. Finishing one on either side finishes it on the other. Deleting never
        crosses over.
        A deadline whose category is the name of a task-app board goes straight onto that board. Any other goes to your
        inbox board below, and when you move it onto its real board in the task app, its category here follows.
      </p>

      {!enabled && (
        <>
          <p className="hint">
            {preview.isPending && 'Checking what the task app has…'}
            {p && !p.ok && <span className="error">Can’t reach the task app to check: {p.error}</span>}
            {p?.ok && (
              <>
                Switching on would add {plural(p.toTimeline, 'dated task', 'dated tasks')} from the task app to your timeline
                and {plural(p.toTaskApp, 'deadline', 'deadlines')} from your timeline to the task app
                {p.held > 0 && <> ({p.held} more {p.held === 1 ? 'is' : 'are'} waiting for a matching category or an inbox board)</>}
                {p.matched > 0 && <>, and link {plural(p.matched, 'item', 'items')} that {p.matched === 1 ? 'is' : 'are'} already in both</>}.
              </>
            )}
          </p>
          <button className="primary" disabled={busy || !p?.ok} onClick={() => save({ enabled: true, exportBoardId })}>Switch on and sync</button>
        </>
      )}

      {enabled && (
        <>
          <p className="hint">
            {last?.ok === false
              ? <span className="error">The task app isn’t answering: {last.error} Changes wait here and sync when it’s back.</span>
              : last
                ? <>Last synced {new Date(last.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}. </>
                : 'Syncing for the first time… '}
            {status.data && <>{plural(status.data.linked, 'item is', 'items are')} linked{status.data.retired > 0 && `, ${status.data.retired} retired (deleted or changed on one side)`}.</>}
          </p>
          <label>
            Inbox board for deadlines with no matching category
            <select
              value={exportBoardId ?? NO_INBOX}
              disabled={busy}
              onChange={(e) => save({ enabled: true, exportBoardId: e.target.value || null })}
            >
              <option value={NO_INBOX}>None — hold them back until they have a matching category</option>
              {(boards.data?.boards ?? []).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </label>
          <div className="actions left">
            <button disabled={busy} onClick={syncNow}>{busy ? 'Syncing…' : 'Sync now'}</button>
            <button className="danger" disabled={busy} onClick={() => save({ enabled: false, exportBoardId })}>Switch off</button>
          </div>
        </>
      )}
      {message && <p className="error" role="status">{message}</p>}
    </section>
  );
}
