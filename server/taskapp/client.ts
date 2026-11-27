/**
 * Talks to the task app over HTTP. Every write carries `x-event-source`, which
 * the task app records on the change it logs, so its own feed shows which changes came
 * from here. The task app's API is used exactly as it stands: nothing in the task app had to
 * change for this link.
 *
 * `TaskAppApi` is the narrow surface the sync needs, so tests can stand in a fake.
 */

export const EVENT_SOURCE = 'timeline-timetravel';

export interface TaskAppItem {
  id: string;
  boardId: string;
  /** What the task app displays; on a language board this is the translation. */
  text: string;
  /** Always the English original. */
  textEn: string;
  type: 'idea' | 'task';
  status: 'open' | 'done';
  dueDate: string | null;
  updatedAt: string;
}

export interface TaskAppBoard {
  id: string;
  name: string;
  languageCode: string | null;
  parentBoardId: string | null;
}

export interface TaskAppEvent {
  seq: number;
  itemId: string;
  boardId: string;
  kind: 'created' | 'updated' | 'completed' | 'uncompleted' | 'moved' | 'deleted';
  /** The item right after the change; null for `deleted`. */
  item: TaskAppItem | null;
  source: string;
}

export interface TaskAppEventPage {
  events: TaskAppEvent[];
  nextCursor: number;
  hasMore: boolean;
}

export class TaskAppNotFound extends Error {
  constructor(what: string) {
    super(`The task app has no ${what}.`);
  }
}

export interface TaskAppApi {
  /** Top-level boards and their sub-lists. */
  boards(): Promise<TaskAppBoard[]>;
  /** Every open item on every board: the starting snapshot. */
  openItems(): Promise<TaskAppItem[]>;
  /** Highest change-feed position right now. */
  tip(): Promise<number>;
  eventsSince(cursor: number, limit: number): Promise<TaskAppEventPage>;
  createItem(input: { boardId: string; text: string; dueDate: string }): Promise<TaskAppItem>;
  patchItem(id: string, patch: { text?: string; textEn?: string; dueDate?: string }): Promise<TaskAppItem>;
  complete(id: string): Promise<TaskAppItem>;
  uncomplete(id: string): Promise<TaskAppItem>;
}

/**
 * Where the task app lives, from TASK_APP_ORIGIN. There is no default: when the
 * variable is unset the link is off, nothing here makes a request, and Settings
 * doesn't show it.
 */
export const taskAppOrigin = (): string | null => {
  const origin = process.env.TASK_APP_ORIGIN?.trim();
  return origin ? origin.replace(/\/$/, '') : null;
};

export const taskAppConfigured = (): boolean => taskAppOrigin() !== null;

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const origin = taskAppOrigin();
  if (!origin) throw new Error('No task app is configured. Set TASK_APP_ORIGIN to switch the link on.');
  let response: Response;
  try {
    response = await fetch(`${origin}${path}`, {
      headers: { 'content-type': 'application/json', 'x-event-source': EVENT_SOURCE },
      signal: AbortSignal.timeout(8_000),
      ...init,
    });
  } catch {
    // Node's own message here is just "fetch failed", which says nothing to someone reading Settings.
    throw new Error(`Can't reach the task app at ${origin}.`);
  }
  if (response.status === 404) throw new TaskAppNotFound(path);
  if (!response.ok) {
    const detail = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(`Task app ${response.status}: ${detail.error ?? response.statusText}`);
  }
  return (response.status === 204 ? undefined : await response.json()) as T;
}

const post = <T>(path: string, body?: unknown) =>
  call<T>(path, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

const PAGE = 2000;

export const httpTaskApp: TaskAppApi = {
  async boards() {
    const top = await call<TaskAppBoard[]>('/api/boards');
    const subs = await Promise.all(
      top.map((b) => call<{ sublists: TaskAppBoard[] }>(`/api/boards/${b.id}/sublists`).then((r) => r.sublists)),
    );
    return [...top, ...subs.flat()];
  },

  async openItems() {
    const boards = await this.boards();
    const pages = await Promise.all(boards.map((b) => call<{ open: TaskAppItem[] }>(`/api/boards/${b.id}`)));
    return pages.flatMap((p) => p.open);
  },

  async tip() {
    let cursor = 0;
    for (;;) {
      const page = await this.eventsSince(cursor, PAGE);
      if (!page.hasMore) return page.nextCursor;
      cursor = page.nextCursor;
    }
  },

  eventsSince: (cursor, limit) => call(`/api/items/events?since=${cursor}&limit=${limit}`),

  createItem: ({ boardId, text, dueDate }) => post('/api/items', { boardId, text, type: 'task', dueDate, source: 'manual' }),
  patchItem: (id, patch) => call(`/api/items/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }),
  complete: (id) => post(`/api/items/${id}/complete`),
  uncomplete: (id) => post(`/api/items/${id}/uncomplete`),
};
