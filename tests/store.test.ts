import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { dayTiming } from '../shared/timing.ts';
import { dayNumber } from '../shared/dates.ts';
import type { ItemFields } from '../shared/types.ts';
import * as store from '../server/store.ts';

let dir: string;

const fields = (title: string): ItemFields => ({
  title, notes: '', url: '', category: '', priority: 2, status: 'open', side: 'deadline',
  timing: dayTiming(dayNumber('2027-03-17'), 'Mar 17'), sourceId: null, span: '', linkedTo: null,
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tt-store-'));
  process.env.TIMELINE_DATA = dir;
  store.load();
});
afterEach(() => {
  store.flush();
  fs.rmSync(dir, { recursive: true, force: true });
  delete process.env.TIMELINE_DATA;
});

describe('store', () => {
  it('starts empty and persists atomically across a reload', () => {
    expect(store.getState().items).toEqual([]);
    const a = store.addItem(fields('Persist me'));
    store.flush();
    expect(fs.existsSync(path.join(dir, 'timeline.json.tmp'))).toBe(false);
    store.load();
    expect(store.getState().items.map((i) => i.id)).toEqual([a.id]);
  });

  it('updates and deletes items, unlinking plans that pointed at a deleted deadline', () => {
    const deadline = store.addItem(fields('Deadline'));
    const plan = store.addItem({ ...fields('Plan'), side: 'plan', linkedTo: deadline.id });
    store.updateItem(plan.id, { title: 'Renamed', priority: 1 });
    expect(store.getState().items.find((i) => i.id === plan.id)).toMatchObject({ title: 'Renamed', priority: 1, linkedTo: deadline.id });
    store.deleteItem(deadline.id);
    expect(store.getState().items.find((i) => i.id === plan.id)!.linkedTo).toBeNull();
  });

  it('rejects an invalid patch without changing the item', () => {
    const item = store.addItem(fields('Keep'));
    expect(() => store.updateItem(item.id, { title: '' })).toThrow();
    expect(store.getState().items[0].title).toBe('Keep');
  });

  it('writes a dated backup before the first save, and keeps the last 30', () => {
    store.addItem(fields('First'));
    store.flush(); // no previous file yet, so no backup
    store.addItem(fields('Second'));
    store.flush();
    const backups = fs.readdirSync(path.join(dir, 'backups'));
    expect(backups).toHaveLength(1);
    // The backup holds the state before today's later changes.
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'backups', backups[0]), 'utf8')).items).toHaveLength(1);

    const old = Array.from({ length: 40 }, (_, i) => `timeline-2020-${i < 28 ? '01' : '02'}-${String((i % 28) + 1).padStart(2, '0')}.json`);
    for (const name of old) fs.writeFileSync(path.join(dir, 'backups', name), '{}');
    store.addItem(fields('Third'));
    store.flush();
    expect(fs.readdirSync(path.join(dir, 'backups')).length).toBeLessThanOrEqual(30);
  });

  it('sets a corrupt file aside and restores the newest backup', () => {
    store.addItem(fields('Safe'));
    store.flush();
    store.addItem(fields('Later'));
    store.flush(); // creates today's backup containing "Safe"
    fs.writeFileSync(path.join(dir, 'timeline.json'), '{"items": [tru');
    store.load();
    expect(store.getState().items.map((i) => i.title)).toEqual(['Safe']);
    expect(fs.readdirSync(dir).some((f) => f.includes('.corrupt-'))).toBe(true);
  });

  it('starts empty, without crashing, when the file is corrupt and there is no backup', () => {
    fs.writeFileSync(path.join(dir, 'timeline.json'), 'not json');
    store.load();
    expect(store.getState().items).toEqual([]);
  });

  it('remembers rejected fingerprints', () => {
    store.addRejected(['a|', 'b|']);
    store.addRejected(['a|']);
    expect(store.getState().rejected).toEqual(['a|', 'b|']);
  });

  it('manages branches and their items, and drops items when the branch is deleted', () => {
    const branch = store.addBranch({ title: 'Move to Lisbon', description: 'A different life' });
    expect(store.getState().branches).toHaveLength(1);

    const item = store.addBranchItem(branch.id, { title: 'Learn Portuguese', timing: dayTiming(dayNumber('2027-03-17'), 'Mar 17') });
    expect(item).not.toBeNull();
    expect(store.getState().branches[0].items).toHaveLength(1);

    store.updateBranchItem(branch.id, item!.id, { title: 'Learn Portuguese fluently' });
    expect(store.getState().branches[0].items[0].title).toBe('Learn Portuguese fluently');

    store.updateBranch(branch.id, { description: 'Updated vision' });
    expect(store.getState().branches[0].description).toBe('Updated vision');

    expect(store.addBranchItem('missing', { title: 'x' })).toBeNull();

    store.deleteBranchItem(branch.id, item!.id);
    expect(store.getState().branches[0].items).toHaveLength(0);

    store.deleteBranch(branch.id);
    expect(store.getState().branches).toHaveLength(0);
  });
});
