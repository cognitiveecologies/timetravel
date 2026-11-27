import { describe, expect, it } from 'vitest';
import { guessMapping, parseCSV, rowsToCandidates } from '../shared/csv.ts';
import { validateFields, somedayTiming, dayTiming, rangeTiming } from '../shared/timing.ts';
import { dayNumber } from '../shared/dates.ts';

const TODAY = '2026-09-20';

describe('parseCSV', () => {
  it('handles quotes, embedded commas and newlines, and tab delimiters', () => {
    expect(parseCSV('a,b\n"x, y","line1\nline2"\n')).toEqual([['a', 'b'], ['x, y', 'line1\nline2']]);
    expect(parseCSV('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']]);
  });
});

describe('rowsToCandidates', () => {
  it('reads separate Start and End columns as an ongoing span', () => {
    const rows = parseCSV('Title,Start,End,Category\nThe book,September,December,writing\nOdd row,nonsense,also nonsense,x');
    const mapping = guessMapping(rows[0]);
    expect(mapping).toMatchObject({ title: 0, start: 1, end: 2, category: 3 });
    const [book, odd] = rowsToCandidates(rows.slice(1), mapping, TODAY);
    expect(book).toMatchObject({ title: 'The book', side: 'duration', category: 'writing' });
    expect(book.timing).toMatchObject({ precision: 'range', start: '2026-09-01', end: '2026-12-31' });
    expect(odd.timing).toBeNull();
    expect(odd.flags[0]).toMatch(/couldn't read start\/end/);
  });

  it('still reads a single date column as before', () => {
    const rows = parseCSV('Title,Due\nNEA grant,Mar 17 2027');
    const [c] = rowsToCandidates(rows.slice(1), guessMapping(rows[0]), TODAY);
    expect(c).toMatchObject({ side: 'deadline' });
    expect(c.timing?.start).toBe('2027-03-17');
  });

  it('lets a "side" column say ongoing', () => {
    const rows = parseCSV('Title,When,Side\nStudio year,2027,ongoing');
    const [c] = rowsToCandidates(rows.slice(1), guessMapping(rows[0]), TODAY);
    expect(c.side).toBe('duration');
  });
});

describe('validateFields', () => {
  it('requires dates for an ongoing item, and nothing else', () => {
    expect(validateFields({ side: 'duration', timing: somedayTiming() })).toMatch(/start and an end/);
    expect(validateFields({ side: 'duration', timing: rangeTiming(dayNumber('2026-10-01'), dayNumber('2026-12-01'), 'x') })).toBeNull();
    expect(validateFields({ side: 'plan', timing: somedayTiming() })).toBeNull();
    expect(validateFields({ side: 'deadline', timing: dayTiming(dayNumber('2027-01-01'), 'x') })).toBeNull();
  });
});
