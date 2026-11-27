import { describe, expect, it } from 'vitest';

import { chunkText, parseModelReply, resolveTiming } from '../server/ai/extract.ts';
import { buildCandidates } from '../server/candidates.ts';
import { extractJson } from '../server/ai/client.ts';
import { dayTiming } from '../shared/timing.ts';
import { dayNumber } from '../shared/dates.ts';
import { fingerprint } from '../shared/dedupe.ts';
import type { Item } from '../shared/types.ts';

const TODAY = '2026-09-20';

describe('parseModelReply', () => {
  it('resolves the source\'s own words with the deterministic parser, ignoring Claude\'s dates', () => {
    const reply = JSON.stringify({ items: [{ title: 'Banff residency', when: 'spring 2027', start: '2027-04-01', end: '2027-04-30', precision: 'month', side: 'plan' }] });
    const [item] = parseModelReply(reply, TODAY);
    expect(item.timing).toMatchObject({ precision: 'season', start: '2027-03-01', end: '2027-05-31' });
  });

  it('falls back to Claude\'s ISO dates when the phrase is not understood', () => {
    const reply = JSON.stringify({ items: [{ title: 'Gala', when: 'the week after Easter', start: '2027-04-05', end: '2027-04-11', precision: 'week' }] });
    expect(parseModelReply(reply, TODAY)[0].timing).toMatchObject({ precision: 'week', start: '2027-04-05', end: '2027-04-11' });
  });

  it('uses no timing at all when there is nothing usable, and says so', () => {
    const [item] = parseModelReply(JSON.stringify({ items: [{ title: 'Something', when: 'soonish', start: 'next thing', end: null }] }), TODAY);
    expect(item.timing).toBeNull();
    expect(item.flags).toEqual(['couldn\'t read date "soonish"']);
  });

  it('rejects impossible ISO dates', () => {
    const [item] = parseModelReply(JSON.stringify({ items: [{ title: 'X', start: '2027-02-31', end: '2027-02-31' }] }), TODAY);
    expect(item.timing).toBeNull();
  });

  it('costs only the bad item when one item is malformed', () => {
    const reply = JSON.stringify({ items: [{ title: 'Good', when: 'Mar 17 2027' }, { nope: true }, { title: '' }, { title: 'Also good', when: 'someday' }] });
    expect(parseModelReply(reply, TODAY).map((i) => i.title)).toEqual(['Good', 'Also good']);
  });

  it('tolerates a code fence and chatter around the JSON', () => {
    const reply = 'Here you go:\n```json\n{"items":[{"title":"A","when":"Nov 1"}]}\n```\nHope that helps!';
    expect(parseModelReply(reply, TODAY)).toHaveLength(1);
  });

  it('returns nothing for a non-JSON reply', () => {
    expect(parseModelReply('Sorry, I cannot help with that.', TODAY)).toEqual([]);
  });

  it('clamps out-of-range priority instead of failing', () => {
    const [item] = parseModelReply(JSON.stringify({ items: [{ title: 'A', priority: 9, when: 'Nov 1' }] }), TODAY);
    expect(item.priority).toBe(2);
  });
});

describe('resolveTiming', () => {
  it('turns a single ISO date into an exact day', () => {
    expect(resolveTiming({ title: 'x', start: '2027-05-01', end: '2027-05-01' }, TODAY)).toMatchObject({ precision: 'day', start: '2027-05-01' });
  });
});

describe('extractJson', () => {
  it('ignores braces inside strings', () => {
    expect(extractJson<{ a: string }>('{"a":"x } y"}')).toEqual({ a: 'x } y' });
  });
});

describe('chunkText', () => {
  it('leaves short text alone', () => {
    expect(chunkText('hello', 100, 10)).toEqual(['hello']);
  });

  it('splits long text on paragraph boundaries, carries overlap, and loses nothing', () => {
    const paras = Array.from({ length: 30 }, (_, i) => `Paragraph ${i} ${'word '.repeat(20)}`.trim());
    const chunks = chunkText(paras.join('\n\n'), 600, 250);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.every((c) => c.length <= 600 + 4)).toBe(true);
    const joined = chunks.join('\n\n');
    for (const p of paras) expect(joined).toContain(p);
    // Consecutive chunks share their boundary paragraph.
    const lastOfFirst = chunks[0].split('\n\n').pop()!;
    expect(chunks[1]).toContain(lastOfFirst);
  });

  it('hard-splits a single enormous paragraph', () => {
    const chunks = chunkText('x'.repeat(1000), 300, 0);
    expect(chunks.length).toBe(4);
    expect(chunks.join('')).toHaveLength(1000);
  });
});

const existing = (title: string, iso: string): Item => ({
  id: 'e1', title, notes: '', url: '', category: '', priority: 2, status: 'open', side: 'deadline',
  timing: dayTiming(dayNumber(iso), iso), sourceId: null, span: '', linkedTo: null, createdAt: '', updatedAt: '',
});

describe('buildCandidates', () => {
  const ctx = { sourceId: 's1', existing: [existing('NEA Fellowship application', '2027-03-17')], rejected: new Set<string>() };

  it('flags near-duplicates of existing items but keeps them for the user to decide', () => {
    const [c] = buildCandidates([{ title: 'NEA fellowship application', timing: dayTiming(dayNumber('2027-03-17'), 'Mar 17') }], ctx);
    expect(c.duplicateOf).toBe('e1');
    expect(c.flags.some((f) => f.startsWith('looks like'))).toBe(true);
  });

  it('does not call a same-titled item on a different date a duplicate', () => {
    const [c] = buildCandidates([{ title: 'NEA Fellowship application', timing: dayTiming(dayNumber('2028-03-17'), 'Mar 17 2028') }], ctx);
    expect(c.duplicateOf).toBeNull();
  });

  it('silently drops candidates the user already rejected', () => {
    const timing = dayTiming(dayNumber('2027-01-01'), 'Jan 1');
    const rejected = new Set([fingerprint('Old idea', timing)]);
    expect(buildCandidates([{ title: 'Old idea', timing }], { ...ctx, rejected })).toEqual([]);
  });

  it('drops repeats within one batch', () => {
    const timing = dayTiming(dayNumber('2027-01-01'), 'Jan 1');
    expect(buildCandidates([{ title: 'Same', timing }, { title: 'same!', timing }], ctx)).toHaveLength(1);
  });

  it('flags a quote that is not actually in the source, and a missing date', () => {
    const [c] = buildCandidates(
      [{ title: 'Ghost', timing: null, span: 'This sentence was made up.', confidence: 0.4 }],
      { ...ctx, sourceText: 'Real note about other things.' },
    );
    expect(c.flags).toEqual(expect.arrayContaining(['no date', 'quote not found in source', 'low confidence']));
    expect(c.timing.precision).toBe('someday');
  });

  it('accepts a quote that differs only in whitespace and quote style', () => {
    const [c] = buildCandidates(
      [{ title: 'Real', timing: null, span: 'the “Whiting”   grant closes' }],
      { ...ctx, sourceText: 'Note: the "Whiting" grant\ncloses Feb 3.' },
    );
    expect(c.flags).not.toContain('quote not found in source');
  });
});

describe('life events from Claude', () => {
  it('keeps the life side', () => {
    const reply = JSON.stringify({ items: [{ title: 'Move to Lisbon', side: 'life', when: 'June 2027' }] });
    const [item] = parseModelReply(reply, TODAY);
    expect(item.side).toBe('life');
    expect(item.timing).toMatchObject({ precision: 'month', start: '2027-06-01' });
  });
});

describe('durations from Claude', () => {
  it('reads a spelled-out span and keeps the side', () => {
    const reply = JSON.stringify({ items: [{ title: 'Write the book', side: 'duration', when: 'from September to December' }] });
    const [item] = parseModelReply(reply, TODAY);
    expect(item.side).toBe('duration');
    expect(item.timing).toMatchObject({ precision: 'range', start: '2026-09-01', end: '2026-12-31' });
  });

  it('falls back to Claude\'s own start and end when the words are not understood', () => {
    const reply = JSON.stringify({ items: [{ title: 'Residency', side: 'duration', when: 'the whole run', start: '2027-06-03', end: '2027-07-01', precision: 'range' }] });
    expect(parseModelReply(reply, TODAY)[0].timing).toMatchObject({ precision: 'range', start: '2027-06-03', end: '2027-07-01' });
  });

  it('downgrades a duration with no dates to a plan and says so', () => {
    const [c] = buildCandidates([{ title: 'Vague', side: 'duration', timing: null }], { sourceId: 's', existing: [], rejected: new Set() });
    expect(c.side).toBe('plan');
    expect(c.flags).toContain('no start and end, so shown as a plan');
  });
});
