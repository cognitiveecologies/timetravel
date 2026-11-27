import { dayNumber, shortDate } from '../../shared/dates.ts';
import { dayTiming, isExact } from '../../shared/timing.ts';
import { ItemFieldsSchema, type Item, type TaskAppLink, type TaskAppSyncResult } from '../../shared/types.ts';
import * as store from '../store.ts';
import { TaskAppNotFound, type TaskAppApi, type TaskAppBoard, type TaskAppItem } from './client.ts';

/**
 * Two-way link between Timeline items and the task app items that carry a specific date.
 *
 *   task-app item with a due date  ⇄  Timeline "deadline" tied to one calendar day
 *
 * Title, date and done-ness follow each other in both directions. Everything
 * else stays where it is: Timeline's notes, priority, fuzzy plans and stretches
 * never go to the task app, and the task app's boards, ideas and undated tasks never come here.
 *
 * How it stays consistent: every link remembers the values both sides last
 * agreed on. A run compares each side to that memory, so it can tell "the task app
 * changed" from "Timeline changed" (rather than guessing from timestamps), and
 * our own writes echoing back through the task app's change feed are recognised as
 * no-ops. Only when both sides changed the same field to different values does
 * the more recently edited side win.
 *
 * Nothing is ever deleted across the link. Deleting on one side just retires
 * the link (a tombstone), so the other side's copy is left alone and is never
 * re-created.
 */

const norm = (s: string): string => s.trim().slice(0, 300);
const keyOf = (title: string, date: string): string => `${norm(title).toLowerCase()}|${date}`;

/** The one calendar day a Timeline item is a deadline on, or null when it isn't a specific-day deadline. */
export function deadlineDate(item: Item): string | null {
  return item.side === 'deadline' && isExact(item.timing) && item.timing.start ? item.timing.start : null;
}

const closed = (item: Item): boolean => item.status === 'done' || item.status === 'submitted';

/** An open Timeline deadline with a specific day that hasn't been sent to the task app yet. */
const exportable = (item: Item): boolean => item.status === 'open' && deadlineDate(item) !== null;
/** An open, dated task-app item that hasn't been brought into Timeline yet. */
const importable = (item: TaskAppItem): boolean => item.status === 'open' && Boolean(item.dueDate);

interface Vals { title: string; date: string; done: boolean }

export interface Counts { toTimeline: number; toTaskApp: number }

/** How many new items a first sync would create on each side, without touching anything. */
export async function preview(api: TaskAppApi): Promise<Counts & { matched: number; held: number }> {
  const s = store.getState();
  const known = [...(await api.boards())];
  const linkedTaskApp = new Set(s.taskApp.links.map((l) => l.taskAppId));
  const linkedTimeline = new Set(s.taskApp.links.map((l) => l.timelineId));
  const taskAppSide = (await api.openItems()).filter((i) => importable(i) && !linkedTaskApp.has(i.id));
  const timelineSide = s.items.filter((i) => exportable(i) && !linkedTimeline.has(i.id));
  const taskAppKeys = new Set(taskAppSide.map((i) => keyOf(i.textEn, i.dueDate!)));
  const isMatch = (i: Item) => taskAppKeys.has(keyOf(i.title, deadlineDate(i)!));
  const matched = timelineSide.filter(isMatch).length;
  const sendable = timelineSide.filter((i) => !isMatch(i) && destinationFor(known, i, s.settings.taskApp.exportBoardId));
  return {
    toTimeline: taskAppSide.length - matched,
    toTaskApp: sendable.length,
    matched,
    held: timelineSide.length - matched - sendable.length,
  };
}

/** One full pass. Throws if the task app can't be reached; state is only advanced for what actually succeeded. */
export async function syncOnce(api: TaskAppApi): Promise<Counts> {
  const st = store.getState();
  const taskApp = st.taskApp;
  const counts: Counts = { toTimeline: 0, toTaskApp: 0 };

  let boardsCache: Map<string, TaskAppBoard> | null = null;
  const boards = async () => (boardsCache ??= new Map((await api.boards()).map((b) => [b.id, b])));
  const timelineItem = (id: string) => store.getState().items.find((i) => i.id === id);

  // 1. What changed in the task app since last time (or, the very first time, everything open).
  // The feed position is read BEFORE the snapshot, so a change made between the
  // two is seen again next run instead of being missed; replaying is harmless.
  const changes = new Map<string, TaskAppItem | null>();
  let nextCursor: number;
  if (taskApp.cursor === null) {
    nextCursor = await api.tip();
    for (const item of await api.openItems()) changes.set(item.id, item);
  } else {
    let cursor = taskApp.cursor;
    for (;;) {
      const page = await api.eventsSince(cursor, 500);
      for (const e of page.events) changes.set(e.itemId, e.kind === 'deleted' ? null : e.item);
      cursor = page.nextCursor;
      if (!page.hasMore) break;
    }
    nextCursor = cursor;
  }

  // 2. Retire links that lost a side.
  for (const link of taskApp.links) {
    if (link.broken) continue;
    const t = timelineItem(link.timelineId);
    if (!t) link.broken = 'timeline-deleted';
    else if (deadlineDate(t) === null) link.broken = 'timeline-not-a-deadline';
    else if (changes.get(link.taskAppId) === null) link.broken = 'task-app-deleted';
    else {
      const p = changes.get(link.taskAppId);
      if (p && !p.dueDate) link.broken = 'task-app-undated';
    }
  }

  // 3. Reconcile every live link.
  for (const link of taskApp.links) {
    if (link.broken) continue;
    const p = changes.get(link.taskAppId) ?? null;
    const t = timelineItem(link.timelineId)!;
    try {
      await reconcile(link, p, t, api, boards, counts);
    } catch (error) {
      if (!(error instanceof TaskAppNotFound)) throw error;
      link.broken = 'task-app-deleted';
    }
  }

  // 4. Pair up new items. Same title on the same day already on both sides means
  // "the same thing entered twice", so those are linked rather than duplicated.
  const linkedTaskApp = new Set(taskApp.links.map((l) => l.taskAppId));
  const linkedTimeline = new Set(taskApp.links.map((l) => l.timelineId));
  const newInTaskApp = [...changes.values()].filter((i): i is TaskAppItem => i !== null && importable(i) && !linkedTaskApp.has(i.id));
  const newInTimeline = store.getState().items.filter((i) => exportable(i) && !linkedTimeline.has(i.id));

  const timelineByKey = new Map<string, Item>();
  for (const t of newInTimeline) timelineByKey.set(keyOf(t.title, deadlineDate(t)!), t);
  const paired = new Set<string>();
  for (const p of newInTaskApp) {
    const t = timelineByKey.get(keyOf(p.textEn, p.dueDate!));
    if (!t || paired.has(t.id)) continue;
    paired.add(t.id);
    linkedTaskApp.add(p.id);
    taskApp.links.push({
      timelineId: t.id, taskAppId: p.id, origin: 'taskApp', taskAppBoardId: p.boardId,
      title: norm(t.title), date: deadlineDate(t)!, done: false, broken: null,
    });
  }

  for (const p of newInTaskApp) {
    if (linkedTaskApp.has(p.id)) continue;
    const board = (await boards()).get(p.boardId);
    const date = p.dueDate!;
    const item = store.addItem(ItemFieldsSchema.parse({
      title: norm(p.textEn), side: 'deadline', category: (board?.name ?? '').slice(0, 60),
      timing: dayTiming(dayNumber(date), shortDate(dayNumber(date), true)),
    }));
    taskApp.links.push({
      timelineId: item.id, taskAppId: p.id, origin: 'taskApp', taskAppBoardId: p.boardId,
      title: norm(p.textEn), date, done: false, broken: null,
    });
    counts.toTimeline += 1;
  }

  for (const t of newInTimeline) {
    if (paired.has(t.id)) continue;
    const date = deadlineDate(t)!;
    const boardId = destinationFor([...(await boards()).values()], t, st.settings.taskApp.exportBoardId);
    if (!boardId) continue; // nowhere to put it yet: it waits, still eligible, until it has a matching category or an inbox is chosen
    const created = await api.createItem({ boardId, text: norm(t.title), dueDate: date });
    taskApp.links.push({
      timelineId: t.id, taskAppId: created.id, origin: 'timeline', taskAppBoardId: boardId,
      title: norm(t.title), date, done: false, broken: null,
    });
    counts.toTaskApp += 1;
    store.flush(); // the link must be on disk before anything else can go wrong, or a retry would duplicate the item
  }

  taskApp.cursor = nextCursor;
  return counts;
}

/** Three-way merge of one field: whichever side moved off the last agreed value wins; if both did, the newer edit does. */
const merge = <T>(taskApp: T, timeline: T, agreed: T, taskAppNewer: boolean): T =>
  taskApp === timeline ? taskApp : taskApp === agreed ? timeline : timeline === agreed ? taskApp : taskAppNewer ? taskApp : timeline;

async function reconcile(
  link: TaskAppLink,
  p: TaskAppItem | null,
  t: Item,
  api: TaskAppApi,
  boards: () => Promise<Map<string, TaskAppBoard>>,
  counts: Counts,
): Promise<void> {
  const snap: Vals = { title: link.title, date: link.date, done: link.done };
  const pv: Vals = p ? { title: norm(p.textEn), date: p.dueDate!, done: p.status === 'done' } : snap;
  const dropped = t.status === 'dropped';
  // A dropped Timeline item has no opinion on done-ness: the task app can't express "dropped".
  const tv: Vals = { title: norm(t.title), date: deadlineDate(t)!, done: dropped ? pv.done : closed(t) };

  const taskAppNewer = (p?.updatedAt ?? '') >= t.updatedAt;
  const agreed: Vals = {
    title: merge(pv.title, tv.title, snap.title, taskAppNewer),
    date: merge(pv.date, tv.date, snap.date, taskAppNewer),
    done: merge(pv.done, tv.done, snap.done, taskAppNewer),
  };

  // → the task app
  if (agreed.title !== pv.title || agreed.date !== pv.date) {
    const onLanguageBoard = Boolean((await boards()).get(p?.boardId ?? link.taskAppBoardId)?.languageCode);
    await api.patchItem(link.taskAppId, {
      ...(agreed.title !== pv.title ? (onLanguageBoard ? { textEn: agreed.title } : { text: agreed.title, textEn: agreed.title }) : {}),
      ...(agreed.date !== pv.date ? { dueDate: agreed.date } : {}),
    });
    counts.toTaskApp += 1;
  }
  if (agreed.done !== pv.done) {
    await (agreed.done ? api.complete(link.taskAppId) : api.uncomplete(link.taskAppId));
    counts.toTaskApp += 1;
  }

  // → Timeline
  const patch: Partial<Item> = {};
  if (agreed.title !== tv.title) patch.title = agreed.title;
  if (agreed.date !== tv.date) patch.timing = dayTiming(dayNumber(agreed.date), shortDate(dayNumber(agreed.date), true), t.timing.time);
  if (agreed.done !== tv.done && !dropped) patch.status = agreed.done ? 'done' : 'open';
  // Moving an item between task-app boards (e.g. sorting it out of the inbox) sets its Timeline category to the new board, unless that was edited by hand.
  if (p && p.boardId !== link.taskAppBoardId) {
    const all = await boards();
    if (t.category === '' || t.category === (all.get(link.taskAppBoardId)?.name ?? '').slice(0, 60)) patch.category = (all.get(p.boardId)?.name ?? '').slice(0, 60);
    link.taskAppBoardId = p.boardId;
  }
  if (Object.keys(patch).length > 0) {
    store.updateItem(t.id, patch);
    counts.toTimeline += 1;
  }

  Object.assign(link, agreed);
}

/**
 * Where a Timeline deadline lands in the task app: the board named like its category
 * if there is one, otherwise the inbox board chosen in Settings (where it's
 * sorted by hand), otherwise nowhere yet. Never creates a board.
 */
function destinationFor(boards: TaskAppBoard[], item: Item, inboxId: string | null): string | null {
  const category = item.category.trim().toLowerCase();
  const byCategory = category ? boards.find((b) => b.name.trim().toLowerCase() === category) : undefined;
  if (byCategory) return byCategory.id;
  return inboxId && boards.some((b) => b.id === inboxId) ? inboxId : null;
}

// ── running it ──────────────────────────────────────────────────────────────

let inFlight: Promise<TaskAppSyncResult> | null = null;

/** One sync at a time: a caller arriving mid-run just waits for the run already going. */
export function runSync(api: TaskAppApi): Promise<TaskAppSyncResult> {
  if (!inFlight) inFlight = doRun(api).finally(() => { inFlight = null; });
  return inFlight;
}

/** True while a run is writing to the store, so its own changes don't schedule another run. */
export const isSyncing = (): boolean => inFlight !== null;

async function doRun(api: TaskAppApi): Promise<TaskAppSyncResult> {
  const taskApp = store.getState().taskApp;
  const before = taskApp.lastSync;
  const fingerprint = () => JSON.stringify([taskApp.cursor, taskApp.links]);
  const stateBefore = fingerprint();
  let result: TaskAppSyncResult;
  try {
    const counts = await syncOnce(api);
    result = { at: new Date().toISOString(), ok: true, error: null, ...counts };
  } catch (error) {
    result = { at: new Date().toISOString(), ok: false, error: (error as Error).message, toTimeline: 0, toTaskApp: 0 };
  }
  taskApp.lastSync = result;
  // Only worth a disk write when something changed; an idle poll shouldn't rewrite the file every few seconds.
  if (fingerprint() !== stateBefore || result.ok !== before?.ok || result.error !== before?.error) store.touch();
  return result;
}
