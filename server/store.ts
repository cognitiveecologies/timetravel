import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { todayISO } from '../shared/dates.ts';
import {
  BranchFieldsSchema, BranchItemFieldsSchema, DEFAULT_SETTINGS, ItemFieldsSchema, TaskAppStateSchema, SettingsSchema,
  type AppState, type Branch, type BranchItem, type Candidate, type Item, type ItemFields, type Run, type Settings,
  type Source, type SourceKind, type SourceRun,
} from '../shared/types.ts';

/**
 * The whole app lives in one JSON file, held in memory by this process and
 * written atomically (temp file + rename) shortly after every change. A daily
 * backup is copied alongside; a corrupt file is set aside and the newest
 * backup is loaded instead, so a bad write can never lose more than a day.
 */

/** `TIMELINE_DATA` overrides where the file lives; by default it's `./data` in the folder the server runs from. */
const dataDir = (): string => path.resolve(process.env.TIMELINE_DATA || 'data');

const filePath = () => path.join(dataDir(), 'timeline.json');
const backupDir = () => path.join(dataDir(), 'backups');
const BACKUPS_KEPT = 30;
const SAVE_DELAY_MS = 250;

const emptyState = (): AppState => ({ version: 1, items: [], sources: [], runs: [], rejected: [], settings: DEFAULT_SETTINGS, taskApp: TaskAppStateSchema.parse({}), branches: [] });

let state: AppState = emptyState();
let timer: NodeJS.Timeout | null = null;
let dirty = false;

export const getState = (): AppState => state;
export const dataLocation = (): string => filePath();

function normalise(raw: unknown): AppState {
  const r = (raw ?? {}) as Partial<AppState>;
  return {
    version: 1,
    items: Array.isArray(r.items) ? r.items : [],
    sources: Array.isArray(r.sources) ? r.sources : [],
    runs: Array.isArray(r.runs) ? r.runs : [],
    rejected: Array.isArray(r.rejected) ? r.rejected : [],
    settings: SettingsSchema.parse(r.settings ?? {}),
    taskApp: TaskAppStateSchema.parse(r.taskApp ?? {}),
    branches: Array.isArray(r.branches) ? r.branches : [],
  };
}

export function load(): void {
  fs.mkdirSync(backupDir(), { recursive: true });
  const file = filePath();
  if (!fs.existsSync(file)) {
    state = emptyState();
    return;
  }
  try {
    state = normalise(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (error) {
    const aside = `${file}.corrupt-${Date.now()}`;
    fs.renameSync(file, aside);
    const newest = fs.readdirSync(backupDir()).filter((f) => f.endsWith('.json')).sort().pop();
    console.error(`[store] ${file} was unreadable (${(error as Error).message}); moved to ${aside}.`);
    if (newest) {
      state = normalise(JSON.parse(fs.readFileSync(path.join(backupDir(), newest), 'utf8')));
      console.error(`[store] restored from backup ${newest}`);
    } else state = emptyState();
  }
}

function backupToday(): void {
  const file = filePath();
  if (!fs.existsSync(file)) return;
  const target = path.join(backupDir(), `timeline-${todayISO()}.json`);
  if (!fs.existsSync(target)) fs.copyFileSync(file, target);
  const all = fs.readdirSync(backupDir()).filter((f) => /^timeline-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
  for (const old of all.slice(0, Math.max(0, all.length - BACKUPS_KEPT))) fs.rmSync(path.join(backupDir(), old));
}

export function flush(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  if (!dirty) return;
  dirty = false;
  const file = filePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  backupToday(); // copies the previous day's-end state before the first write of a new day
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state));
  fs.renameSync(tmp, file);
}

const listeners: Array<() => void> = [];
/** Runs after every change, however it was made. The task app sync uses this to react to edits without polling. */
export const onChange = (fn: () => void): void => { listeners.push(fn); };

/** Call after any change to `state`. */
export function touch(): void {
  for (const fn of listeners) fn();
  dirty = true;
  if (!timer) timer = setTimeout(flush, SAVE_DELAY_MS);
}

export function replaceState(next: unknown): void {
  state = normalise(next);
  touch();
}

const now = () => new Date().toISOString();

// ── items ───────────────────────────────────────────────────────────────────

export function addItem(fields: ItemFields): Item {
  const item: Item = { ...fields, id: randomUUID(), createdAt: now(), updatedAt: now() };
  state.items.push(item);
  touch();
  return item;
}

export function updateItem(id: string, patch: unknown): Item | null {
  const index = state.items.findIndex((i) => i.id === id);
  if (index === -1) return null;
  const { id: _id, createdAt, updatedAt: _u, ...current } = state.items[index];
  const merged = ItemFieldsSchema.parse({ ...current, ...(patch as object) });
  state.items[index] = { ...merged, id, createdAt, updatedAt: now() };
  touch();
  return state.items[index];
}

export function deleteItem(id: string): boolean {
  const before = state.items.length;
  state.items = state.items.filter((i) => i.id !== id);
  for (const item of state.items) if (item.linkedTo === id) item.linkedTo = null;
  if (state.items.length !== before) touch();
  return state.items.length !== before;
}

// ── sources & candidates ────────────────────────────────────────────────────

export function addSource(kind: SourceKind, name: string, text: string): Source {
  const source: Source = { id: randomUUID(), kind, name, text, createdAt: now(), runs: [], candidates: [] };
  state.sources.push(source);
  touch();
  return source;
}

export const getSource = (id: string): Source | undefined => state.sources.find((s) => s.id === id);

export function recordSourceRun(source: Source, run: SourceRun): void {
  source.runs.push(run);
  touch();
}

export function setCandidates(source: Source, candidates: Candidate[]): void {
  source.candidates = candidates;
  touch();
}

export function addRejected(fingerprints: string[]): void {
  const known = new Set(state.rejected);
  for (const fp of fingerprints) known.add(fp);
  state.rejected = [...known].slice(-5000);
  touch();
}

export function deleteSource(id: string): void {
  state.sources = state.sources.filter((s) => s.id !== id);
  touch();
}

export function updateSettings(next: unknown): Settings {
  state.settings = SettingsSchema.parse(next);
  touch();
  return state.settings;
}

// ── branches ────────────────────────────────────────────────────────────────

export function addBranch(fields: unknown): Branch {
  const branch: Branch = { ...BranchFieldsSchema.parse(fields), id: randomUUID(), createdAt: now(), updatedAt: now(), items: [] };
  state.branches.push(branch);
  touch();
  return branch;
}

export function updateBranch(id: string, patch: unknown): Branch | null {
  const branch = state.branches.find((b) => b.id === id);
  if (!branch) return null;
  const merged = BranchFieldsSchema.parse({ title: branch.title, description: branch.description, ...(patch as object) });
  Object.assign(branch, merged, { updatedAt: now() });
  touch();
  return branch;
}

export function deleteBranch(id: string): boolean {
  const before = state.branches.length;
  state.branches = state.branches.filter((b) => b.id !== id);
  if (state.branches.length !== before) touch();
  return state.branches.length !== before;
}

export function addBranchItem(branchId: string, fields: unknown): BranchItem | null {
  const branch = state.branches.find((b) => b.id === branchId);
  if (!branch) return null;
  const item: BranchItem = { ...BranchItemFieldsSchema.parse(fields), id: randomUUID(), createdAt: now(), updatedAt: now() };
  branch.items.push(item);
  branch.updatedAt = now();
  touch();
  return item;
}

export function updateBranchItem(branchId: string, itemId: string, patch: unknown): BranchItem | null {
  const branch = state.branches.find((b) => b.id === branchId);
  const item = branch?.items.find((i) => i.id === itemId);
  if (!branch || !item) return null;
  const { title, notes, timing } = item;
  const merged = BranchItemFieldsSchema.parse({ title, notes, timing, ...(patch as object) });
  Object.assign(item, merged, { updatedAt: now() });
  branch.updatedAt = now();
  touch();
  return item;
}

export function deleteBranchItem(branchId: string, itemId: string): boolean {
  const branch = state.branches.find((b) => b.id === branchId);
  if (!branch) return false;
  const before = branch.items.length;
  branch.items = branch.items.filter((i) => i.id !== itemId);
  if (branch.items.length !== before) { branch.updatedAt = now(); touch(); }
  return branch.items.length !== before;
}

// ── AI run log ──────────────────────────────────────────────────────────────

export type RunPurpose = 'extract';

export function recordRun(purpose: RunPurpose, credential: string, apiKeySource: string | null, subtype: string, costUsd: number | null): void {
  const run: Run = { at: now(), purpose, credential, apiKeySource, subtype, costUsd };
  state.runs.push(run);
  state.runs = state.runs.slice(-500);
  touch();
}

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => {
    flush();
    process.exit(0);
  });
}
process.on('exit', flush);
