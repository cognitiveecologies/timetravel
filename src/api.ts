import type {
  Branch, BranchFields, BranchItem, BranchItemFields, ClientState, Item, ItemFields,
  TaskAppSyncResult, Settings, Side, SourceKind, SourceSummary, Timing,
} from '../shared/types.ts';

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!res.ok) {
    const payload = (await res.json().catch(() => null)) as { error?: string } | null;
    throw new Error(payload?.error ?? `${res.status} ${res.statusText}`);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export interface Health {
  ok: boolean;
  aiAvailable: boolean;
  connection: 'connected' | 'not_logged_in' | 'unknown';
  dataFile: string;
  /** True when the server has TASK_APP_ORIGIN set; the link's UI is hidden otherwise. */
  taskApp: boolean;
}

export interface TaskAppStatus {
  configured: boolean;
  enabled: boolean;
  origin: string | null;
  lastSync: TaskAppSyncResult | null;
  linked: number;
  retired: number;
}

export type TaskAppPreview =
  | { ok: true; toTimeline: number; toTaskApp: number; matched: number; held: number }
  | { ok: false; error: string };

/** A locally-parsed proposal sent to the review queue. */
export interface RawCandidateInput {
  title: string;
  notes?: string;
  category?: string;
  url?: string;
  priority?: 1 | 2 | 3;
  side?: Side | null;
  timing: Timing | null;
  span?: string;
  flags?: string[];
}

export const api = {
  state: () => request<ClientState>('GET', '/api/state'),
  health: () => request<Health>('GET', '/api/health'),
  createItem: (fields: ItemFields) => request<Item>('POST', '/api/items', fields),
  patchItem: (id: string, patch: Partial<ItemFields>) => request<Item>('PATCH', `/api/items/${id}`, patch),
  deleteItem: (id: string) => request<void>('DELETE', `/api/items/${id}`),
  createSource: (kind: SourceKind, name: string, text: string) => request<SourceSummary>('POST', '/api/sources', { kind, name, text }),
  deleteSource: (id: string) => request<void>('DELETE', `/api/sources/${id}`),
  addCandidates: (sourceId: string, raws: RawCandidateInput[]) => request<{ count: number }>('POST', `/api/sources/${sourceId}/candidates`, { raws }),
  extract: (sourceId: string, focus: string) => request<{ count: number; warnings: string[] }>('POST', `/api/sources/${sourceId}/extract`, { focus }),
  commit: (keep: Array<{ cid: string; fields: ItemFields }>, drop: string[]) => request<{ kept: number; dropped: number }>('POST', '/api/candidates/commit', { keep, drop }),
  saveSettings: (settings: Settings) => request<Settings>('PUT', '/api/settings', settings),
  taskAppStatus: () => request<TaskAppStatus>('GET', '/api/taskapp/status'),
  taskAppPreview: () => request<TaskAppPreview>('GET', '/api/taskapp/preview'),
  taskAppBoards: () => request<{ ok: boolean; error?: string; boards: Array<{ id: string; name: string }> }>('GET', '/api/taskapp/boards'),
  taskAppSync: () => request<TaskAppStatus>('POST', '/api/taskapp/sync'),
  importState: (state: unknown, mode: 'replace' | 'merge') => request<{ items: number; branches: number }>('POST', '/api/import', { state, mode }),
  createBranch: (fields: BranchFields) => request<Branch>('POST', '/api/branches', fields),
  patchBranch: (id: string, patch: Partial<BranchFields>) => request<Branch>('PATCH', `/api/branches/${id}`, patch),
  deleteBranch: (id: string) => request<void>('DELETE', `/api/branches/${id}`),
  addBranchItem: (branchId: string, fields: BranchItemFields) => request<BranchItem>('POST', `/api/branches/${branchId}/items`, fields),
  patchBranchItem: (branchId: string, itemId: string, patch: Partial<BranchItemFields>) =>
    request<BranchItem>('PATCH', `/api/branches/${branchId}/items/${itemId}`, patch),
  deleteBranchItem: (branchId: string, itemId: string) => request<void>('DELETE', `/api/branches/${branchId}/items/${itemId}`),
};
