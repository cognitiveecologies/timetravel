import { describe, expect, it } from 'vitest';
import { buildReminders } from '../shared/reminders.ts';
import { dayTiming, monthTiming, rangeTiming, seasonTiming, yearTiming } from '../shared/timing.ts';
import { dayNumber } from '../shared/dates.ts';
import type { Item, Timing } from '../shared/types.ts';

const TODAY = '2026-09-20';
const SETTINGS = { short: 7, medium: 14, long: 30 };

let n = 0;
const item = (title: string, timing: Timing, over: Partial<Item> = {}): Item => ({
  id: String(++n), title, notes: '', url: '', category: '', priority: 2, status: 'open',
  side: 'deadline', timing, sourceId: null, span: '', linkedTo: null, createdAt: '', updatedAt: '', ...over,
});
const on = (offset: number) => dayTiming(dayNumber(TODAY) + offset, 'x');
const titles = (entries: { item: Item }[]) => entries.map((e) => e.item.title);

describe('buildReminders', () => {
  it('sorts dated items into exclusive short / medium / long bands', () => {
    const r = buildReminders([
      item('today', on(0)),
      item('in 7', on(7)),
      item('in 8', on(8)),
      item('in 14', on(14)),
      item('in 15', on(15)),
      item('in 30', on(30)),
      item('in 31', on(31)),
    ], TODAY, SETTINGS);
    expect(titles(r.short)).toEqual(['today', 'in 7']);
    expect(titles(r.medium)).toEqual(['in 8', 'in 14']);
    expect(titles(r.long)).toEqual(['in 15', 'in 30']);
  });

  it('flags overdue items and skips finished ones', () => {
    const r = buildReminders([
      item('late', on(-3)),
      item('done', on(2), { status: 'done' }),
      item('dropped', on(2), { status: 'dropped' }),
    ], TODAY, SETTINGS);
    expect(titles(r.overdue)).toEqual(['late']);
    expect(r.short).toHaveLength(0);
  });

  it('surfaces a vague window that is open now or opens soon', () => {
    const r = buildReminders([
      item('this month', monthTiming(2026, 9, 'this month'), { side: 'plan' }),
      item('spring', seasonTiming('spring', 2027, 'spring 2027'), { side: 'plan' }),
      item('october', monthTiming(2026, 10, 'October 2026'), { side: 'plan' }),
    ], TODAY, SETTINGS);
    // September closes in 10 days; October opens in 11.
    expect(titles(r.medium)).toEqual(['this month', 'october']);
    expect(r.medium[0].when).toMatch(/^sometime by/);
    expect(r.medium[1].when).toMatch(/^sometime in/);
    expect(titles([...r.short, ...r.medium, ...r.long])).not.toContain('spring');
  });

  it('does not nag about an open window that closes far away', () => {
    const r = buildReminders([item('this fall', seasonTiming('fall', 2026, 'fall 2026'), { side: 'plan' })], TODAY, SETTINGS);
    expect([r.overdue, r.short, r.medium, r.long].flat()).toHaveLength(0); // fall closes Nov 30, 71 days out
  });

  it('never nags about year-long windows or undated items', () => {
    const r = buildReminders([item('year', yearTiming(2026, '2026'), { side: 'plan' })], TODAY, SETTINGS);
    expect([r.overdue, r.short, r.medium, r.long].flat()).toHaveLength(0);
  });

  it('orders by urgency, then priority', () => {
    const r = buildReminders([
      item('b', on(3), { priority: 3 }),
      item('a', on(3), { priority: 1 }),
      item('c', on(1)),
    ], TODAY, SETTINGS);
    expect(titles(r.short)).toEqual(['c', 'a', 'b']);
  });
});

describe('buildReminders: durations', () => {
  const span = (s: string, e: string, title = 'span') => item(title, rangeTiming(dayNumber(s), dayNumber(e), 'x'), { side: 'duration' });

  it('announces a duration when it starts, however long it runs', () => {
    const r = buildReminders([span('2026-09-30', '2027-09-30')], TODAY, SETTINGS);
    expect(titles(r.medium)).toEqual(['span']);
    expect(r.medium[0].when).toBe('starts Sep 30');
  });

  it('counts down to the end once under way, and stays quiet while the end is far off', () => {
    const near = buildReminders([span('2026-08-01', '2026-10-05')], TODAY, SETTINGS);
    expect(titles(near.long)).toEqual(['span']); // ends in 15 days → long band
    expect(near.long[0].when).toBe('ongoing until Oct 5');
    const far = buildReminders([span('2026-08-01', '2027-06-01')], TODAY, SETTINGS);
    expect([far.short, far.medium, far.long].flat()).toHaveLength(0);
  });
});
