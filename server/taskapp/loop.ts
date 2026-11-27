import * as store from '../store.ts';
import { httpTaskApp, taskAppConfigured, type TaskAppApi } from './client.ts';
import { isSyncing, runSync } from './sync.ts';

const POLL_MS = 15_000;
/** After a local edit, wait this long for more edits before syncing, so typing in the drawer isn't a storm of writes. */
const EDIT_DEBOUNCE_MS = 1_500;

const enabled = (): boolean => store.getState().settings.taskApp.enabled;

/**
 * Keeps the link live: polls the task app, and also syncs shortly after any local
 * edit so a completion here shows up in the task app without waiting for the timer.
 * Does nothing at all until the link is switched on in Settings.
 */
export function startTaskAppSync(api: TaskAppApi = httpTaskApp): void {
  // Opt-in: without TASK_APP_ORIGIN there is no timer and no request, ever.
  if (!taskAppConfigured()) return;
  let lastError: string | null = null;
  let timer: NodeJS.Timeout | null = null;

  const tick = async () => {
    if (!enabled() || isSyncing()) return;
    const result = await runSync(api);
    // Log a failure once, not every 15 seconds while the task app is down.
    if (result.error && result.error !== lastError) console.error('[task app]', result.error);
    if (!result.error && lastError) console.log('[task app] reconnected');
    lastError = result.error;
  };

  store.onChange(() => {
    // Changes made by a sync run itself must not schedule another one.
    if (!enabled() || isSyncing() || timer) return;
    timer = setTimeout(() => { timer = null; void tick(); }, EDIT_DEBOUNCE_MS);
  });

  setInterval(() => void tick(), POLL_MS).unref();
  void tick();
}
