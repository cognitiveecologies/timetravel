import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { dayNumber } from '../shared/dates.ts';
import { dayTiming, monthTiming, somedayTiming } from '../shared/timing.ts';
import type { ItemFields } from '../shared/types.ts';
import {
  EVENT_SOURCE, TaskAppNotFound,
  type TaskAppApi, type TaskAppBoard, type TaskAppEvent, type TaskAppItem,
} from '../server/taskapp/client.ts';
import { preview, runSync, syncOnce } from '../server/taskapp/sync.ts';
import * as store from '../server/store.ts';

/** An in-memory task app with a real change feed, so the sync is exercised the way it runs against the real one. */
class FakeTaskApp implements TaskAppApi {
  boardList: TaskAppBoard[] = [
    { id: 'b-thesis', name: 'thesis', languageCode: null, parentBoardId: null },
    { id: 'b-spanish', name: 'spanish', languageCode: 'es', parentBoardId: null },
    { id: 'b-org', name: 'organization', languageCode: null, parentBoardId: null },
  ];
  items = new Map<string, TaskAppItem>();
  events: TaskAppEvent[] = [];
  writes: string[] = [];
  down = false;
  private n = 0;
  private clock = 0;

  private stamp = () => new Date(Date.UTC(2026, 8, 21, 12, 0, this.clock++)).toISOString();
  private log(kind: TaskAppEvent['kind'], item: TaskAppItem | null, itemId: string, source: string) {
    this.events.push({ seq: this.events.length + 1, itemId, boardId: item?.boardId ?? '', kind, item: item ? { ...item } : null, source });
  }
  private alive() { if (this.down) throw new Error('connect ECONNREFUSED'); }
  private need(id: string): TaskAppItem {
    const item = this.items.get(id);
    if (!item) throw new TaskAppNotFound(`item ${id}`);
    return item;
  }

  // — the TaskAppApi the sync uses —
  async boards() { this.alive(); return this.boardList; }
  async openItems() { this.alive(); return [...this.items.values()].filter((i) => i.status === 'open').map((i) => ({ ...i })); }
  async tip() { this.alive(); return this.events.length; }
  async eventsSince(cursor: number, limit: number) {
    this.alive();
    const events = this.events.filter((e) => e.seq > cursor).slice(0, limit);
    return { events, nextCursor: events.length ? events[events.length - 1].seq : cursor, hasMore: events.length === limit };
  }
  async createItem(input: { boardId: string; text: string; dueDate: string }) {
    this.alive(); this.writes.push(`create:${input.text}`);
    return this.add(input.boardId, input.text, input.dueDate, EVENT_SOURCE);
  }
  async patchItem(id: string, patch: { text?: string; textEn?: string; dueDate?: string }) {
    this.alive(); this.writes.push(`patch:${id}`);
    return this.edit(id, patch, EVENT_SOURCE);
  }
  async complete(id: string) { this.alive(); this.writes.push(`complete:${id}`); return this.setDone(id, true, EVENT_SOURCE); }
  async uncomplete(id: string) { this.alive(); this.writes.push(`uncomplete:${id}`); return this.setDone(id, false, EVENT_SOURCE); }

  // — what the user does in the task app itself —
  add(boardId: string, text: string, dueDate: string | null, source = 'manual'): TaskAppItem {
    const id = `p${++this.n}`;
    const item: TaskAppItem = { id, boardId, text, textEn: text, type: 'task', status: 'open', dueDate, updatedAt: this.stamp() };
    this.items.set(id, item);
    this.log('created', item, id, source);
    return { ...item };
  }
  edit(id: string, patch: { text?: string; textEn?: string; dueDate?: string | null }, source = 'manual'): TaskAppItem {
    const item = this.need(id);
    Object.assign(item, patch, { updatedAt: this.stamp() });
    this.log('updated', item, id, source);
    return { ...item };
  }
  setDone(id: string, done: boolean, source = 'manual'): TaskAppItem {
    const item = this.need(id);
    item.status = done ? 'done' : 'open';
    item.updatedAt = this.stamp();
    this.log(done ? 'completed' : 'uncompleted', item, id, source);
    return { ...item };
  }
  remove(id: string) { this.need(id); this.items.delete(id); this.log('deleted', null, id, 'manual'); }
}

const fields = (title: string, over: Partial<ItemFields> = {}): ItemFields => ({
  title, notes: '', url: '', category: '', priority: 2, status: 'open', side: 'deadline',
  timing: dayTiming(dayNumber('2027-03-17'), 'Mar 17'), sourceId: null, span: '', linkedTo: null, ...over,
});
const on = (iso: string, time: string | null = null) => dayTiming(dayNumber(iso), iso, time);

let dir: string;
let taskApp: FakeTaskApp;

const sync = () => syncOnce(taskApp);
const setInbox = (exportBoardId: string | null) =>
  store.updateSettings({ ...store.getState().settings, taskApp: { enabled: true, exportBoardId } });
const timeline = () => store.getState().items;
const titled = (t: string) => timeline().find((i) => i.title === t)!;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-task-app-'));
  process.env.TIMELINE_DATA = dir;
  store.load();
  taskApp = new FakeTaskApp();
  setInbox('b-org');
});
afterEach(() => {
  store.flush();
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.TIMELINE_DATA;
});

describe('Task app → Timeline', () => {
  it('brings over open items that have a due date, as deadlines named for their board', async () => {
    taskApp.add('b-thesis', 'Submit chapter 2', '2026-10-13');
    taskApp.add('b-thesis', 'Someday thing', null);
    const done = taskApp.add('b-thesis', 'Already finished', '2026-09-01');
    taskApp.setDone(done.id, true);

    expect(await sync()).toEqual({ toTimeline: 1, toTaskApp: 0 });
    expect(timeline()).toHaveLength(1);
    expect(timeline()[0]).toMatchObject({
      title: 'Submit chapter 2', side: 'deadline', category: 'thesis', status: 'open',
      timing: { precision: 'day', start: '2026-10-13', end: '2026-10-13' },
    });
  });

  it('picks up items added later through the change feed, and ignores undated ones', async () => {
    await sync();
    taskApp.add('b-thesis', 'Late addition', '2026-12-01');
    taskApp.add('b-thesis', 'No date', null);
    expect(await sync()).toEqual({ toTimeline: 1, toTaskApp: 0 });
    expect(timeline().map((i) => i.title)).toEqual(['Late addition']);
  });

  it('a completion in the task app marks the Timeline item done, and reopening reopens it', async () => {
    const p = taskApp.add('b-thesis', 'Write abstract', '2026-10-01');
    await sync();
    taskApp.setDone(p.id, true);
    await sync();
    expect(titled('Write abstract').status).toBe('done');
    taskApp.setDone(p.id, false);
    await sync();
    expect(titled('Write abstract').status).toBe('open');
  });

  it('follows a date change, keeping any time of day set on the Timeline side', async () => {
    const p = taskApp.add('b-thesis', 'Interview', '2026-10-01');
    await sync();
    store.updateItem(titled('Interview').id, { timing: on('2026-10-01', '14:30') });
    await sync(); // Timeline → the task app: nothing to send, the date didn't move
    taskApp.edit(p.id, { dueDate: '2026-10-08' });
    await sync();
    expect(titled('Interview').timing).toMatchObject({ precision: 'time', start: '2026-10-08', time: '14:30' });
  });

  it('follows a title change and a move to another board', async () => {
    const p = taskApp.add('b-thesis', 'Old name', '2026-10-01');
    await sync();
    taskApp.edit(p.id, { text: 'New name', textEn: 'New name' });
    taskApp.items.get(p.id)!.boardId = 'b-spanish';
    taskApp.edit(p.id, {});
    await sync();
    expect(timeline()[0]).toMatchObject({ title: 'New name', category: 'spanish' });
  });

  it('keeps a hand-edited category when the item moves boards', async () => {
    const p = taskApp.add('b-thesis', 'Keep my label', '2026-10-01');
    await sync();
    store.updateItem(timeline()[0].id, { category: 'grants' });
    taskApp.items.get(p.id)!.boardId = 'b-spanish';
    taskApp.edit(p.id, {});
    await sync();
    expect(timeline()[0].category).toBe('grants');
  });
});

describe('Timeline → the task app', () => {
  it('sends specific-day deadlines only', async () => {
    store.addItem(fields('Hard deadline'));
    store.addItem(fields('Fuzzy deadline', { timing: monthTiming(2027, 3, 'March 2027') }));
    store.addItem(fields('A plan', { side: 'plan' }));
    store.addItem(fields('Someday deadline', { timing: somedayTiming() }));
    store.addItem(fields('Already done', { status: 'done' }));

    expect(await sync()).toEqual({ toTimeline: 0, toTaskApp: 1 });
    expect([...taskApp.items.values()].map((i) => [i.text, i.dueDate])).toEqual([['Hard deadline', '2027-03-17']]);
  });

  it('files a deadline on the task app board named like its category, and anything else in the inbox', async () => {
    store.addItem(fields('Thesis thing', { category: 'Thesis' }));
    store.addItem(fields('Loose thing one'));
    store.addItem(fields('Odd category', { category: 'not a board' }));
    await sync();
    const boardOf = (text: string) => [...taskApp.items.values()].find((i) => i.text === text)!.boardId;
    expect(boardOf('Thesis thing')).toBe('b-thesis');
    expect(boardOf('Loose thing one')).toBe('b-org');
    expect(boardOf('Odd category')).toBe('b-org');
    expect(taskApp.boardList.map((b) => b.name)).toEqual(['thesis', 'spanish', 'organization']); // never creates a board
  });

  it('holds back a deadline with no matching category while no inbox is chosen, then sends it once it matches', async () => {
    setInbox(null);
    const t = store.addItem(fields('Waits for a home'));
    expect(await preview(taskApp)).toMatchObject({ toTaskApp: 0, held: 1 });
    expect(await sync()).toEqual({ toTimeline: 0, toTaskApp: 0 });
    expect(taskApp.items.size).toBe(0);
    store.updateItem(t.id, { category: 'thesis' });
    expect(await sync()).toEqual({ toTimeline: 0, toTaskApp: 1 });
    expect([...taskApp.items.values()][0].boardId).toBe('b-thesis');
  });

  it('sorting an inbox item onto its real board in the task app sets its Timeline category', async () => {
    store.addItem(fields('Sort me'));
    await sync();
    expect(timeline()[0].category).toBe('');
    taskApp.items.get('p1')!.boardId = 'b-thesis';
    taskApp.edit('p1', {});
    await sync();
    expect(timeline()[0].category).toBe('thesis');
  });

  it('a completion on the Timeline completes it in the task app; "submitted" counts as complete; reopening reopens', async () => {
    const a = store.addItem(fields('Finish it'));
    const b = store.addItem(fields('Send it', { timing: on('2027-04-01') }));
    await sync();
    const pid = (title: string) => [...taskApp.items.values()].find((i) => i.text === title)!.id;

    store.updateItem(a.id, { status: 'done' });
    store.updateItem(b.id, { status: 'submitted' });
    await sync();
    expect(taskApp.items.get(pid('Finish it'))!.status).toBe('done');
    expect(taskApp.items.get(pid('Send it'))!.status).toBe('done');

    store.updateItem(a.id, { status: 'open' });
    await sync();
    expect(taskApp.items.get(pid('Finish it'))!.status).toBe('open');
  });

  it('follows date and title edits made on the Timeline', async () => {
    const t = store.addItem(fields('Draft'));
    await sync();
    store.updateItem(t.id, { title: 'Final draft', timing: on('2027-05-05') });
    await sync();
    expect([...taskApp.items.values()][0]).toMatchObject({ text: 'Final draft', textEn: 'Final draft', dueDate: '2027-05-05' });
  });

  it('on a language board, changes only the English so the translation is not overwritten', async () => {
    const t = store.addItem(fields('Ask about rent', { category: 'spanish' }));
    await sync();
    taskApp.items.get('p1')!.text = 'Preguntar por el alquiler';
    store.updateItem(t.id, { title: 'Ask about the rent' });
    await sync();
    expect(taskApp.items.get('p1')).toMatchObject({ text: 'Preguntar por el alquiler', textEn: 'Ask about the rent' });
  });
});

describe('staying in step', () => {
  it('our own writes echoing back through the feed change nothing and cause no further writes', async () => {
    store.addItem(fields('Echo test'));
    taskApp.add('b-thesis', 'From the task app', '2026-11-11');
    await sync();
    const writes = taskApp.writes.length;
    const items = JSON.stringify(timeline());
    expect(await sync()).toEqual({ toTimeline: 0, toTaskApp: 0 });
    expect(await sync()).toEqual({ toTimeline: 0, toTaskApp: 0 });
    expect(taskApp.writes.length).toBe(writes);
    expect(JSON.stringify(timeline())).toBe(items);
  });

  it('when both sides change the same field, the more recent edit wins; different fields both survive', async () => {
    const p = taskApp.add('b-thesis', 'Original', '2026-10-01');
    await sync();
    const t = timeline()[0];
    store.updateItem(t.id, { title: 'Timeline edit', timing: on('2026-10-20') }); // earlier
    taskApp.edit(p.id, { text: 'the task app edit', textEn: 'the task app edit' });
    // Pin the task app's edit to the far future so it is unambiguously the newer one.
    taskApp.items.get(p.id)!.updatedAt = '2999-01-01T00:00:00.000Z';
    taskApp.events[taskApp.events.length - 1].item!.updatedAt = '2999-01-01T00:00:00.000Z';
    await sync();
    // Title: both changed, the task app is newer. Date: only Timeline changed.
    expect(taskApp.items.get(p.id)).toMatchObject({ textEn: 'the task app edit', dueDate: '2026-10-20' });
    expect(timeline()[0]).toMatchObject({ title: 'the task app edit', timing: { start: '2026-10-20' } });
  });

  it('pairs the same title on the same day instead of duplicating it on both sides', async () => {
    taskApp.add('b-thesis', 'Paper Boats', '2026-09-12');
    taskApp.add('b-thesis', 'Only in the task app', '2026-10-30');
    store.addItem(fields('paper boats', { timing: on('2026-09-12') }));
    store.addItem(fields('Only in Timeline', { timing: on('2026-11-30') }));

    expect(await preview(taskApp)).toEqual({ toTimeline: 1, toTaskApp: 1, matched: 1, held: 0 });
    expect(await sync()).toEqual({ toTimeline: 1, toTaskApp: 1 });
    expect(timeline()).toHaveLength(3);
    expect(taskApp.items.size).toBe(3);
  });

  it('never pairs a second Timeline item with a task-app item that is already linked', async () => {
    const p = taskApp.add('b-thesis', 'Paper Boats', '2026-09-12');
    await sync();
    store.addItem(fields('Paper Boats', { timing: on('2026-09-12') })); // the same thing typed in again on the Timeline
    taskApp.edit(p.id, { dueDate: '2026-09-12' }); // The task app touches the item, so it shows up in this run's changes
    expect(await sync()).toEqual({ toTimeline: 0, toTaskApp: 1 });
    expect(taskApp.items.size).toBe(2);
    const links = store.getState().taskApp.links;
    expect(new Set(links.map((l) => l.taskAppId)).size).toBe(links.length);
  });

  it('leaves a dropped Timeline item dropped when the task app completes it', async () => {
    const p = taskApp.add('b-thesis', 'Not doing this', '2026-10-01');
    await sync();
    store.updateItem(timeline()[0].id, { status: 'dropped' });
    await sync();
    taskApp.setDone(p.id, true);
    await sync();
    expect(timeline()[0].status).toBe('dropped');
  });
});

describe('never deletes across the link', () => {
  it('deleting on the Timeline leaves the task app item, and it is not brought back', async () => {
    taskApp.add('b-thesis', 'Delete me here', '2026-10-01');
    await sync();
    store.deleteItem(timeline()[0].id);
    await sync();
    await sync();
    expect(timeline()).toHaveLength(0);
    expect(taskApp.items.size).toBe(1);
  });

  it('deleting in the task app leaves the Timeline item, and it is not sent back', async () => {
    const t = store.addItem(fields('Delete me there'));
    await sync();
    taskApp.remove('p1');
    await sync();
    await sync();
    expect(timeline().map((i) => i.id)).toEqual([t.id]);
    expect(taskApp.items.size).toBe(0);
    expect(store.getState().taskApp.links[0].broken).toBe('task-app-deleted');
  });

  it('removing the due date in the task app retires the link and keeps the Timeline item', async () => {
    const p = taskApp.add('b-thesis', 'Lose my date', '2026-10-01');
    await sync();
    taskApp.edit(p.id, { dueDate: null });
    await sync();
    expect(store.getState().taskApp.links[0].broken).toBe('task-app-undated');
    expect(timeline()).toHaveLength(1);
    taskApp.edit(p.id, { dueDate: '2026-12-01' });
    await sync();
    expect(timeline()).toHaveLength(1); // still one: the retired link stops it being imported again
  });

  it('turning a linked deadline into a plan retires the link', async () => {
    store.addItem(fields('Becomes a plan'));
    await sync();
    store.updateItem(timeline()[0].id, { side: 'plan' });
    await sync();
    store.updateItem(timeline()[0].id, { side: 'deadline' });
    await sync();
    expect(taskApp.items.size).toBe(1);
    expect(store.getState().taskApp.links[0].broken).toBe('timeline-not-a-deadline');
  });
});

describe('when the task app is unavailable', () => {
  it('reports the error, changes nothing, and catches up without duplicating once the task app is back', async () => {
    store.addItem(fields('Waits for the task app'));
    taskApp.down = true;
    const failed = await runSync(taskApp);
    expect(failed).toMatchObject({ ok: false, error: expect.stringContaining('ECONNREFUSED') });
    expect(store.getState().taskApp.cursor).toBeNull();

    taskApp.down = false;
    expect(await runSync(taskApp)).toMatchObject({ ok: true, toTaskApp: 1 });
    await runSync(taskApp);
    expect(taskApp.items.size).toBe(1);
  });

  it('a task-app that dies partway does not lose the link for what was already sent', async () => {
    store.addItem(fields('First', { timing: on('2027-01-01') }));
    store.addItem(fields('Second', { timing: on('2027-01-02') }));
    const realCreate = taskApp.createItem.bind(taskApp);
    let calls = 0;
    taskApp.createItem = async (input) => {
      if (++calls === 2) throw new Error('socket hang up');
      return realCreate(input);
    };
    expect((await runSync(taskApp)).ok).toBe(false);
    expect(store.getState().taskApp.links).toHaveLength(1);

    await runSync(taskApp);
    expect([...taskApp.items.values()].map((i) => i.text).sort()).toEqual(['First', 'Second']);
  });
});

describe('persistence', () => {
  it('links and the feed position survive a restart', async () => {
    store.addItem(fields('Survives'));
    await runSync(taskApp);
    store.flush();
    store.load();
    expect(store.getState().taskApp.links).toHaveLength(1);
    expect(store.getState().taskApp.cursor).not.toBeNull();
    expect(await runSync(taskApp)).toMatchObject({ toTimeline: 0, toTaskApp: 0 });
    expect(taskApp.items.size).toBe(1);
  });
});
