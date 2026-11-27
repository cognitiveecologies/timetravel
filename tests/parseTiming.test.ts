import { describe, expect, it } from 'vitest';
import { parseLine, parseTiming } from '../shared/parseTiming.ts';

const TODAY = '2026-09-20'; // a Sunday

const win = (text: string) => {
  const t = parseTiming(text, TODAY);
  return t ? [t.precision, t.start, t.end] : null;
};

describe('parseTiming: exact dates', () => {
  it('reads ISO, written and numeric dates', () => {
    expect(win('2027-03-17')).toEqual(['day', '2027-03-17', '2027-03-17']);
    expect(win('March 17, 2027')).toEqual(['day', '2027-03-17', '2027-03-17']);
    expect(win('Mar 17 2027')).toEqual(['day', '2027-03-17', '2027-03-17']);
    expect(win('17th of March 2027')).toEqual(['day', '2027-03-17', '2027-03-17']);
    expect(win('3/17/27')).toEqual(['day', '2027-03-17', '2027-03-17']);
    expect(win('3/17/2027')).toEqual(['day', '2027-03-17', '2027-03-17']);
  });

  it('rolls a missing year to the next occurrence', () => {
    expect(win('Mar 17')).toEqual(['day', '2027-03-17', '2027-03-17']);
    expect(win('Nov 1')).toEqual(['day', '2026-11-01', '2026-11-01']);
    expect(win('Sep 20')).toEqual(['day', '2026-09-20', '2026-09-20']); // today counts
  });

  it('rejects impossible dates', () => {
    expect(parseTiming('Feb 30 2027', TODAY)?.precision).not.toBe('day');
    expect(parseTiming('2027-13-40', TODAY)?.precision).not.toBe('day');
  });

  it('reads a time of day', () => {
    const t = parseTiming('Mar 17 2027 at 5pm', TODAY)!;
    expect(t.precision).toBe('time');
    expect(t.time).toBe('17:00');
    expect(parseTiming('2027-03-17T09:30', TODAY)!.time).toBe('09:30');
  });
});

describe('parseTiming: fuzzy windows', () => {
  it('reads seasons', () => {
    expect(win('spring 2027')).toEqual(['season', '2027-03-01', '2027-05-31']);
    expect(win('Summer 2027')).toEqual(['season', '2027-06-01', '2027-08-31']);
    expect(win('fall 2027')).toEqual(['season', '2027-09-01', '2027-11-30']);
    expect(win('autumn 2027')).toEqual(['season', '2027-09-01', '2027-11-30']);
  });

  it('labels winter by the year it ends in', () => {
    expect(win('winter 2027')).toEqual(['season', '2026-12-01', '2027-02-28']);
  });

  it('narrows early / mid / late', () => {
    expect(win('early spring 2027')).toEqual(['season', '2027-03-01', '2027-03-31']);
    expect(win('late summer 2027')).toEqual(['season', '2027-08-01', '2027-08-31']);
    const mid = parseTiming('mid-spring 2027', TODAY)!;
    expect(mid.start! > '2027-03-01' && mid.end! < '2027-05-31').toBe(true);
  });

  it('reads months, quarters, halves and years', () => {
    expect(win('March 2027')).toEqual(['month', '2027-03-01', '2027-03-31']);
    expect(win('early March 2027')).toEqual(['month', '2027-03-01', '2027-03-10']);
    expect(win('Q2 2027')).toEqual(['quarter', '2027-04-01', '2027-06-30']);
    expect(win('H2 2027')).toEqual(['half', '2027-07-01', '2027-12-31']);
    expect(win('second half of 2027')).toEqual(['half', '2027-07-01', '2027-12-31']);
    expect(win('2027')).toEqual(['year', '2027-01-01', '2027-12-31']);
  });

  it('reads "end of" phrases', () => {
    expect(win('end of 2027')).toEqual(['month', '2027-12-01', '2027-12-31']);
    const late = parseTiming('end of March 2027', TODAY)!;
    expect(late.end).toBe('2027-03-31');
    expect(late.start! > '2027-03-15').toBe(true);
  });

  it('reads ranges', () => {
    expect(win('Mar 1-Apr 15 2027')).toEqual(['range', '2027-03-01', '2027-04-15']);
    expect(win('March 1–15, 2027')).toEqual(['range', '2027-03-01', '2027-03-15']);
  });

  it('assumes the next occurrence for a season with no year', () => {
    expect(win('in spring')).toEqual(['season', '2027-03-01', '2027-05-31']);
    // Fall is happening now, so the current fall counts.
    expect(win('by fall')).toEqual(['season', '2026-09-01', '2026-11-30']);
  });

  it('only treats a bare month or season as a date after a cue word', () => {
    expect(parseTiming('I may need a portfolio', TODAY)).toBeNull();
    expect(parseTiming('watch the leaves fall', TODAY)).toBeNull();
    expect(win('due in March')).toEqual(['month', '2027-03-01', '2027-03-31']);
  });

  it('reads "someday"', () => {
    const t = parseTiming('someday', TODAY)!;
    expect(t.precision).toBe('someday');
    expect(t.start).toBeNull();
  });
});

describe('parseTiming: relative words', () => {
  it('reads today, tomorrow, weekdays, weeks, months', () => {
    expect(win('today')).toEqual(['day', '2026-09-20', '2026-09-20']);
    expect(win('tomorrow')).toEqual(['day', '2026-09-21', '2026-09-21']);
    expect(win('friday')).toEqual(['day', '2026-09-25', '2026-09-25']);
    expect(win('next week')).toEqual(['week', '2026-09-21', '2026-09-27']);
    expect(win('next month')).toEqual(['month', '2026-10-01', '2026-10-31']);
    expect(win('in 10 days')).toEqual(['day', '2026-09-30', '2026-09-30']);
  });
});

describe('parseLine', () => {
  it('splits a free-text line into title and timing', () => {
    const p = parseLine('NEA grant due Mar 17 2027', TODAY)!;
    expect(p.title).toBe('NEA grant');
    expect(p.timing?.start).toBe('2027-03-17');
    expect(p.side).toBe('deadline');
  });

  it('makes vague timing a plan', () => {
    const p = parseLine('Draft residency application, spring 2027', TODAY)!;
    expect(p.title).toBe('Draft residency application');
    expect(p.timing?.precision).toBe('season');
    expect(p.side).toBe('plan');
  });

  it('reads a milestone as a life event, unless it has deadline words', () => {
    expect(parseLine('Sam and Jo wedding Jun 12 2027', TODAY)!.side).toBe('life');
    expect(parseLine('Graduation, May 2027', TODAY)!.side).toBe('life');
    expect(parseLine('Wedding toast draft due Jun 1 2027', TODAY)!.side).toBe('deadline');
  });

  it('treats an exact-dated "work on" line as a plan', () => {
    expect(parseLine('Work on artist statement May 3 2027', TODAY)!.side).toBe('plan');
  });

  it('keeps undated lines, without timing', () => {
    const p = parseLine('- Look into Yaddo', TODAY)!;
    expect(p.title).toBe('Look into Yaddo');
    expect(p.timing).toBeNull();
  });

  it('understands pipe-separated columns', () => {
    const p = parseLine('MacDowell | Feb 15 2027 | residency', TODAY)!;
    expect(p.title).toBe('MacDowell');
    expect(p.timing?.start).toBe('2027-02-15');
    expect(p.category).toBe('residency');
  });

  it('ignores blank lines', () => {
    expect(parseLine('   ', TODAY)).toBeNull();
  });
});

describe('parseTiming: spans ("from X to Y")', () => {
  it('reads month to month, and a leading "from"', () => {
    expect(win('from September to December')).toEqual(['range', '2026-09-01', '2026-12-31']);
    expect(win('Sep–Dec')).toEqual(['range', '2026-09-01', '2026-12-31']);
    expect(win('Sep to Dec')).toEqual(['range', '2026-09-01', '2026-12-31']);
  });

  it('runs forward in time when the years are left off', () => {
    expect(win('Nov to Feb')).toEqual(['range', '2026-11-01', '2027-02-28']);
  });

  it('puts both ends in the year that is given', () => {
    expect(win('Sep to Dec 2027')).toEqual(['range', '2027-09-01', '2027-12-31']);
    expect(win('Nov to Feb 2027')).toEqual(['range', '2026-11-01', '2027-02-28']);
    expect(win('spring to fall 2027')).toEqual(['range', '2027-03-01', '2027-11-30']);
  });

  it('carries the first year to a year-less end', () => {
    expect(win('Sep 2027 to Dec')).toEqual(['range', '2027-09-01', '2027-12-31']);
  });

  it('reads exact-date spans and year spans', () => {
    expect(win('Sep 5 to Dec 12')).toEqual(['range', '2026-09-05', '2026-12-12']);
    expect(win('2027-01-10 – 2027-03-20')).toEqual(['range', '2027-01-10', '2027-03-20']);
    expect(win('2026 - 2027')).toEqual(['range', '2026-01-01', '2027-12-31']);
    expect(win('Q2 2027 through Q3 2027')).toEqual(['range', '2027-04-01', '2027-09-30']);
  });

  it('leaves single dates and unrelated "to" alone', () => {
    expect(win('Mar 17 2027')).toEqual(['day', '2027-03-17', '2027-03-17']);
    expect(parseTiming('Mar 17 2027 to submit the form', TODAY)?.precision).toBe('day');
    expect(parseTiming('a may-be situation', TODAY)).toBeNull();
  });

  it('does not join a span that would run backwards', () => {
    expect(parseTiming('Dec 2027 to Sep 2027', TODAY)?.precision).not.toBe('range');
  });
});

describe('parseLine: durations', () => {
  it('makes a span a duration, with the span removed from the title', () => {
    const p = parseLine('Write the book, from Sep to Dec', TODAY)!;
    expect(p.title).toBe('Write the book');
    expect(p.timing).toMatchObject({ precision: 'range', start: '2026-09-01', end: '2026-12-31' });
    expect(p.side).toBe('duration');
  });

  it('keeps an application window as a plan, and a "due" span as a deadline', () => {
    expect(parseLine('Whiting applications open Mar 1 to Apr 15 2027', TODAY)!.side).toBe('plan');
    expect(parseLine('Report due Mar 1 – Apr 15 2027', TODAY)!.side).toBe('deadline');
  });
});
