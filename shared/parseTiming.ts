import {
  dayNumber, fromYmd, isValidYmd, weekdayOf, ymd, daysInMonth, type ISODate,
} from './dates.ts';
import {
  dayTiming, halfTiming, monthTiming, quarterTiming, rangeTiming, seasonTiming, seasonWindow,
  somedayTiming, weekTiming, yearTiming, guessSide, type Modifier, type Season,
} from './timing.ts';
import type { Side, Timing } from './types.ts';

/**
 * A deterministic phrase parser for the timing words this app cares about.
 * It is the ground truth for every path — quick note, CSV, the timing field in
 * the edit drawer, and validation of Claude's output — so "spring 2027" always
 * means the same window no matter how it arrived.
 */

const MON = 'jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?';
const SEASON = 'spring|summer|fall|autumn|winter';
const MOD = 'early|mid|late';
const WEEKDAY = 'monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|wed|thu(?:rs?)?|fri';

const monthNum = (s: string): number => 'jan feb mar apr may jun jul aug sep oct nov dec'.split(' ').indexOf(s.slice(0, 3).toLowerCase()) + 1;
const weekdayNum = (s: string): number => ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'].indexOf(s.slice(0, 3).toLowerCase());
const asModifier = (s: string | undefined): Modifier => (s ? (s.toLowerCase() as Modifier) : null);
const asSeason = (s: string): Season => (s.toLowerCase() === 'autumn' ? 'fall' : (s.toLowerCase() as Season));
const twoDigitYear = (s: string): number => (s.length === 2 ? 2000 + Number(s) : Number(s));

export interface TimingHit {
  timing: Timing;
  /** Character ranges of the input consumed by this phrase (date and, if present, time). */
  spans: Array<[number, number]>;
}

interface Ctx {
  text: string;
  today: number;
}

interface Pattern {
  re: RegExp;
  /** `needsCue`: a bare word like "may" or "fall" only counts after a preposition. */
  needsCue?: boolean;
  build: (m: RegExpMatchArray, ctx: Ctx) => Timing | null;
}

const CUES = new Set(['in', 'by', 'during', 'this', 'next', 'for', 'until', 'till', 'before', 'after', 'of', 'the', 'end', 'since', 'from', 'to']);

function previousWord(text: string, index: number): string {
  const before = text.slice(0, index).trimEnd().split(/\s+/).pop() ?? '';
  return before.toLowerCase().replace(/[^a-z]/g, '');
}

/** Next calendar occurrence of month/day on or after today. */
function nextYearFor(m: number, d: number, today: number): number {
  const { y } = ymd(today);
  return fromYmd(y, m, d) >= today ? y : y + 1;
}

/** Next year in which a window (given the year) has not yet fully passed. */
function nextYearForWindow(endOf: (year: number) => number, today: number): number {
  const { y } = ymd(today);
  return endOf(y) >= today ? y : y + 1;
}

const patterns: Pattern[] = [
  // 2027-03-17 or 2027-03-17T17:00
  {
    re: /\b(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?\b/,
    build: (m) => {
      const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
      if (!isValidYmd(y, mo, d)) return null;
      return dayTiming(fromYmd(y, mo, d), m[0], m[4] ? `${m[4]}:${m[5]}` : null);
    },
  },
  // Mar 1–Apr 15 2027, March 1-15, 2027
  {
    re: new RegExp(`\\b(${MON})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*(?:-|–|—|to|through|thru)\\s*(?:(${MON})\\.?\\s+)?(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?\\b`, 'i'),
    build: (m, { today }) => {
      const m1 = monthNum(m[1]);
      const d1 = Number(m[2]);
      const m2 = m[3] ? monthNum(m[3]) : m1;
      const d2 = Number(m[4]);
      // With no year given, take the current year unless the span has already ended, so a span that
      // straddles today ("Sep 5 to Dec 12" on Sep 20) stays this year's.
      let y1 = m[5] ? Number(m[5]) : ymd(today).y;
      const endYear = (y: number) => (m2 < m1 ? y + 1 : y);
      if (!m[5] && isValidYmd(endYear(y1), m2, d2) && fromYmd(endYear(y1), m2, d2) < today) y1 += 1;
      const y2 = endYear(y1);
      if (!isValidYmd(y1, m1, d1) || !isValidYmd(y2, m2, d2)) return null;
      return rangeTiming(fromYmd(y1, m1, d1), fromYmd(y2, m2, d2), m[0]);
    },
  },
  // 3/17/27, 3/17/2027 (US order)
  {
    re: /\b(\d{1,2})\/(\d{1,2})\/(\d{4}|\d{2})\b/,
    build: (m) => {
      const [mo, d, y] = [Number(m[1]), Number(m[2]), twoDigitYear(m[3])];
      return isValidYmd(y, mo, d) ? dayTiming(fromYmd(y, mo, d), m[0]) : null;
    },
  },
  // March 17, 2027 · Mar 17 · March 17th
  {
    re: new RegExp(`\\b(${MON})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, 'i'),
    build: (m, { today }) => {
      const [mo, d] = [monthNum(m[1]), Number(m[2])];
      const y = m[3] ? Number(m[3]) : nextYearFor(mo, d, today);
      return isValidYmd(y, mo, d) ? dayTiming(fromYmd(y, mo, d), m[0]) : null;
    },
  },
  // 17 March 2027 · 17th of March
  {
    re: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MON})\\.?(?:,?\\s+(\\d{4}))?\\b`, 'i'),
    build: (m, { today }) => {
      const [d, mo] = [Number(m[1]), monthNum(m[2])];
      if (/^may$/i.test(m[2]) && !m[3]) return null; // "3 may need…" is not a date
      const y = m[3] ? Number(m[3]) : nextYearFor(mo, d, today);
      return isValidYmd(y, mo, d) ? dayTiming(fromYmd(y, mo, d), m[0]) : null;
    },
  },
  // Q2 2027, Q2
  {
    re: /\bq([1-4])(?:\s*['’]?\s*(\d{4}|\d{2}))?\b/i,
    build: (m, { today }) => {
      const q = Number(m[1]);
      const y = m[2] ? twoDigitYear(m[2]) : nextYearForWindow((yy) => fromYmd(yy, q * 3, daysInMonth(yy, q * 3)), today);
      return quarterTiming(y, q, m[0]);
    },
  },
  // H2 2027 · second half of 2027
  {
    re: /\b(?:h([12])|(first|second)\s+half(?:\s+of)?)\s*(\d{4})?\b/i,
    build: (m, { today }) => {
      const h = m[1] ? Number(m[1]) : m[2].toLowerCase() === 'first' ? 1 : 2;
      const y = m[3] ? Number(m[3]) : nextYearForWindow((yy) => fromYmd(yy, h === 1 ? 6 : 12, h === 1 ? 30 : 31), today);
      return halfTiming(y, h, m[0]);
    },
  },
  // end of 2027 · end of March 2027 · end of the year
  {
    re: new RegExp(`\\b(?:the\\s+)?end\\s+of\\s+(?:(${MON})\\s+(\\d{4})|(${MON})|(\\d{4})|the\\s+year)\\b`, 'i'),
    build: (m, { today }) => {
      const monthWord = m[1] ?? m[3];
      if (monthWord) {
        const mo = monthNum(monthWord);
        const y = m[2] ? Number(m[2]) : nextYearForWindow((yy) => fromYmd(yy, mo, daysInMonth(yy, mo)), today);
        return monthTiming(y, mo, m[0], 'late');
      }
      const y = m[4] ? Number(m[4]) : ymd(today).y;
      return monthTiming(y, 12, m[0]);
    },
  },
  // early spring 2027 · summer · fall 2027
  {
    re: new RegExp(`\\b(?:(${MOD})[\\s-]+)?(${SEASON})(?:\\s+(?:of\\s+)?(\\d{4}))?\\b`, 'i'),
    needsCue: true,
    build: (m, { today }) => {
      const season = asSeason(m[2]);
      const modifier = asModifier(m[1]);
      const y = m[3] ? Number(m[3]) : nextYearForWindow((yy) => seasonWindow(season, yy)[1], today);
      return seasonTiming(season, y, m[0], modifier);
    },
  },
  // mid-March 2027 · March 2027
  {
    re: new RegExp(`\\b(?:(${MOD})[\\s-]+)?(${MON})\\.?,?\\s+(\\d{4})\\b`, 'i'),
    build: (m) => monthTiming(Number(m[3]), monthNum(m[2]), m[0], asModifier(m[1])),
  },
  // "in March", "by early June" — a bare month name only counts after a cue word
  {
    re: new RegExp(`\\b(?:(${MOD})[\\s-]+)?(${MON})\\b`, 'i'),
    needsCue: true,
    build: (m, { today }) => {
      const mo = monthNum(m[2]);
      const y = nextYearForWindow((yy) => fromYmd(yy, mo, daysInMonth(yy, mo)), today);
      return monthTiming(y, mo, m[0], asModifier(m[1]));
    },
  },
  // early 2027 · 2027
  {
    re: new RegExp(`\\b(?:(${MOD})[\\s-]+)?(20\\d{2})\\b`, 'i'),
    build: (m) => yearTiming(Number(m[2]), m[0], asModifier(m[1])),
  },
  // today · tomorrow
  {
    re: /\b(today|tonight|tomorrow)\b/i,
    build: (m, { today }) => dayTiming(today + (m[1].toLowerCase() === 'tomorrow' ? 1 : 0), m[0]),
  },
  // next week · this week
  {
    re: /\b(next|this)\s+week\b/i,
    build: (m, { today }) => {
      const monday = today - ((weekdayOf(today) + 6) % 7);
      return weekTiming(monday + (m[1].toLowerCase() === 'next' ? 7 : 0), m[0]);
    },
  },
  // next month · this month
  {
    re: /\b(next|this)\s+month\b/i,
    build: (m, { today }) => {
      const { y, m: mo } = ymd(today);
      const offset = m[1].toLowerCase() === 'next' ? 1 : 0;
      const total = y * 12 + (mo - 1) + offset;
      return monthTiming(Math.floor(total / 12), (total % 12) + 1, m[0]);
    },
  },
  // in 3 days / weeks / months
  {
    re: /\bin\s+(\d{1,3})\s+(day|week|month)s?\b/i,
    build: (m, { today }) => {
      const n = Number(m[1]);
      const unit = m[2].toLowerCase();
      if (unit === 'day') return dayTiming(today + n, m[0]);
      if (unit === 'week') return dayTiming(today + 7 * n, m[0]);
      const { y, m: mo, d } = ymd(today);
      const total = y * 12 + (mo - 1) + n;
      const yy = Math.floor(total / 12);
      const mm = (total % 12) + 1;
      return dayTiming(fromYmd(yy, mm, Math.min(d, daysInMonth(yy, mm))), m[0]);
    },
  },
  // friday · next friday — always the nearest upcoming one
  {
    re: new RegExp(`\\b(?:(next|this)\\s+)?(${WEEKDAY})\\b`, 'i'),
    build: (m, { today }) => {
      const target = weekdayNum(m[2]);
      let ahead = (target - weekdayOf(today) + 7) % 7;
      if (m[1]?.toLowerCase() === 'next' && ahead < 7) ahead += ahead === 0 ? 7 : 0;
      return dayTiming(today + ahead, m[0]);
    },
  },
  // someday · tbd
  {
    re: /\b(someday|some day|eventually|no date|tbd|tba|sometime|when i have time)\b/i,
    build: (m) => somedayTiming(m[0]),
  },
];

const TIME_RE = /(?:\bat\s+)?\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b|\b([01]?\d|2[0-3]):([0-5]\d)\b/i;

/** After a bare month/season word: does a range connector and another date-ish word follow? ("Sep–Dec", "spring to fall 2027") */
const RANGE_AHEAD = /^\s*(?:[-–—]|\s(?:to|through|thru|until|till)\s)\s*(?:early|mid|late|\d|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|spring|summer|fall|autumn|winter)/i;
const RIGHT_CONNECTOR = /^\s*(?:[-–—]|(?:to|through|thru|until|till)\b)\s*/i;
const LEFT_CONNECTOR = /(?:[-–—]|\b(?:to|through|thru|until|till))\s*$/i;
const hasYear = (phrase: string): boolean => /\b\d{4}\b|\d\/\d{1,2}\/\d{2}\b/.test(phrase);

interface Found extends TimingHit {
  /** Where the date phrase itself starts and ends in the text. */
  index: number;
  end: number;
}

interface ScanOptions {
  /** The phrase follows a range connector, which is itself enough to make a bare "Dec" a date. */
  afterConnector?: boolean;
  /** Only accept a phrase starting exactly here. */
  at?: number;
  /** Only accept a phrase ending exactly here. */
  endsAt?: number;
}

/** Finds the highest-priority timing phrase (optionally pinned to a position). `today` anchors year-less dates. */
function scan(text: string, today: ISODate, opts: ScanOptions = {}): Found | null {
  const ctx: Ctx = { text, today: dayNumber(today) };

  for (const pattern of patterns) {
    const flags = pattern.re.flags.includes('g') ? pattern.re.flags : `${pattern.re.flags}g`;
    const re = new RegExp(pattern.re.source, flags);
    for (const match of text.matchAll(re)) {
      const index = match.index ?? 0;
      const end = index + match[0].length;
      if (opts.at !== undefined && index !== opts.at) continue;
      if (opts.endsAt !== undefined && end !== opts.endsAt) continue;
      if (pattern.needsCue) {
        const hasModifier = Boolean(match[1]);
        const cued = opts.afterConnector || hasModifier || match[3] || CUES.has(previousWord(text, index)) || RANGE_AHEAD.test(text.slice(end));
        if (!cued) continue;
      }
      const timing = pattern.build(match, ctx);
      if (!timing) continue;

      const spans: Array<[number, number]> = [[index, end]];
      if (timing.precision === 'day') {
        const rest = text.slice(0, index) + ' '.repeat(match[0].length) + text.slice(end);
        const t = rest.match(TIME_RE);
        if (t && t.index !== undefined) {
          let hhmm: string | null = null;
          if (t[3]) {
            let h = Number(t[1]) % 12;
            if (t[3].toLowerCase() === 'pm') h += 12;
            hhmm = `${String(h).padStart(2, '0')}:${t[2] ?? '00'}`;
          } else if (t[4]) {
            hhmm = `${t[4].padStart(2, '0')}:${t[5]}`;
          }
          if (hhmm) {
            timing.time = hhmm;
            timing.precision = 'time';
            spans.push([t.index, t.index + t[0].length]);
          }
        }
      }
      return { timing, spans, index, end };
    }
  }
  return null;
}

/**
 * Joins "X to Y" (also "X – Y", "from X through Y") into one range. Each end is
 * any phrase the parser already knows, so "Sep to Dec", "spring to fall 2027",
 * "Sep 5 – Dec 12" and "2026 – 2027" all work. Year-less ends are placed so the
 * span runs forward in time: "Nov to Feb" is this November to next February, and
 * "Sep to Dec 2027" puts both in 2027.
 */
function joinRange(text: string, today: ISODate, hit: Found): TimingHit {
  let pair: [Found, Found] | null = null;

  const right = text.slice(hit.end).match(RIGHT_CONNECTOR);
  if (right) {
    const b = scan(text, today, { at: hit.end + right[0].length, afterConnector: true });
    if (b && b.timing.precision !== 'someday' && hit.timing.precision !== 'someday') pair = [hit, b];
  }
  if (!pair) {
    const left = text.slice(0, hit.index).match(LEFT_CONNECTOR);
    if (left && left.index !== undefined) {
      const a = scan(text, today, { endsAt: text.slice(0, left.index).trimEnd().length });
      if (a && a.timing.precision !== 'someday' && hit.timing.precision !== 'someday') pair = [a, hit];
    }
  }
  if (!pair) return hit;

  let [a, b] = pair;
  const phraseA = text.slice(a.index, a.end);
  const phraseB = text.slice(b.index, b.end);
  if (a.timing.start === null || b.timing.end === null) return hit;

  // The second end counts forward from the first…
  const anchored = scan(text, a.timing.start, { at: b.index, afterConnector: true });
  if (anchored) b = anchored;
  // …unless only the second has a year, in which case the first is placed just before it.
  if (!hasYear(phraseA) && hasYear(phraseB) && b.timing.end) {
    const year = Number(b.timing.end.slice(0, 4));
    const options = [year - 1, year]
      .map((y) => scan(text, `${y}-01-01`, { at: a.index }))
      .filter((c): c is Found => c !== null && c.timing.start !== null && c.timing.start <= b.timing.end!);
    if (options.length) a = options[options.length - 1];
  }
  if (a.timing.start === null || b.timing.end === null || a.timing.start > b.timing.end) return hit;

  const from = text.slice(0, a.index).match(/\bfrom\s+$/i);
  const spanStart = from && from.index !== undefined ? from.index : a.index;
  const timing = rangeTiming(dayNumber(a.timing.start), dayNumber(b.timing.end), text.slice(spanStart, b.end));
  return { timing, spans: [[spanStart, b.end]] };
}

/** Finds the first timing phrase in a string, if any. */
export function findTiming(text: string, today: ISODate): TimingHit | null {
  const hit = scan(text, today);
  return hit ? joinRange(text, today, hit) : null;
}

/**
 * Parses a phrase like "spring 2027" on its own. Null if nothing date-like is found.
 * A field that holds nothing but a date phrase ("September", "Sep to Dec") counts even
 * without a cue word like "in", since the field itself is the cue.
 */
export function parseTiming(text: string, today: ISODate): Timing | null {
  const trimmed = text.trim();
  const direct = findTiming(trimmed, today);
  if (direct) return direct.timing;

  const cued = findTiming(`in ${trimmed}`, today);
  if (cued) {
    const [start, end] = cued.spans[0];
    // Only when the phrase is (nearly) the whole field — not one word inside a sentence.
    if (end - start >= trimmed.length * 0.6) return cued.timing;
  }
  return null;
}

const TRAILING = /(?:[\s,;:(\-–—]|\b(?:due|by|on|at|before|until|deadline|closes?)\b)+$/i;
const LEADING = /^(?:[\s,;:)\-–—]|\b(?:due|by|on|at|before|until|deadline|closes?)\b)+/i;

export function cleanTitle(raw: string): string {
  return raw
    .replace(/^[\s\-*•·•]+(?:\d+[.)]\s+)?/, '')
    .replace(/\(\s*\)|\[\s*\]/g, '')
    .replace(/\s+/g, ' ')
    .replace(TRAILING, '')
    .replace(LEADING, '')
    .trim();
}

export interface ParsedLine {
  title: string;
  notes: string;
  category: string;
  timing: Timing | null;
  side: Side;
}

/**
 * Turns one line into a title plus timing. Understands "title | date | category"
 * (or tabs) as well as free text like "NEA grant due Mar 17 2027".
 */
export function parseLine(line: string, today: ISODate): ParsedLine | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const parts = trimmed.includes('\t') ? trimmed.split('\t') : trimmed.includes(' | ') ? trimmed.split(' | ') : [trimmed];
  const stripSpans = (text: string, spans: Array<[number, number]>) =>
    [...spans].sort((a, b) => b[0] - a[0]).reduce((acc, [s, e]) => `${acc.slice(0, s)} ${acc.slice(e)}`, text);

  if (parts.length === 1) {
    const hit = findTiming(trimmed, today);
    const title = cleanTitle(hit ? stripSpans(trimmed, hit.spans) : trimmed) || trimmed;
    const timing = hit?.timing ?? null;
    return { title, notes: '', category: '', timing, side: timing ? guessSide(trimmed, timing) : 'plan' };
  }

  const [first, ...rest] = parts.map((p) => p.trim()).filter(Boolean);
  let timing: Timing | null = null;
  const leftovers: string[] = [];
  for (const part of rest) {
    const found: TimingHit | null = timing ? null : findTiming(part, today);
    if (found) timing = found.timing;
    else leftovers.push(part);
  }
  if (!timing) {
    const hit = findTiming(first, today);
    if (hit) {
      timing = hit.timing;
      return {
        title: cleanTitle(stripSpans(first, hit.spans)) || first,
        notes: leftovers.join(' — '),
        category: '',
        timing,
        side: guessSide(trimmed, timing),
      };
    }
  }
  const category = leftovers.length && leftovers[0].length <= 30 ? leftovers.shift()! : '';
  return {
    title: first,
    notes: leftovers.join(' — '),
    category,
    timing,
    side: timing ? guessSide(trimmed, timing) : 'plan',
  };
}
