import type { ISODate } from './dates.ts';
import { parseLine, parseTiming } from './parseTiming.ts';
import { guessSide, rangeTiming } from './timing.ts';
import { dayNumber } from './dates.ts';
import type { Side, Timing } from './types.ts';

/** Splits CSV/TSV text into rows, honouring quotes, escaped quotes and embedded newlines. */
export function parseCSV(text: string): string[][] {
  const clean = text.replace(/^﻿/, '');
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? '';
  const counts = { ',': 0, '\t': 0, ';': 0 };
  for (const ch of firstLine) if (ch in counts) counts[ch as keyof typeof counts] += 1;
  const delimiter = (Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0]) as ',' | '\t' | ';';

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (quoted) {
      if (ch === '"' && clean[i + 1] === '"') { cell += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === delimiter) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && clean[i + 1] === '\n') i += 1;
      row.push(cell);
      cell = '';
      rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.filter((r) => r.some((c) => c.trim() !== ''));
}

export type CsvField = 'title' | 'date' | 'start' | 'end' | 'category' | 'notes' | 'url' | 'priority' | 'side';
export type CsvMapping = Partial<Record<CsvField, number>>;

const HEADER_GUESSES: Record<CsvField, RegExp> = {
  title: /^(title|name|item|opportunity|task|what|event|deadline name|program|call)$/i,
  date: /^(date|due|due date|deadline|when|timing|time|by|closes|close date)$/i,
  start: /^(start|starts|start date|from|begin|begins|begin date)$/i,
  end: /^(end|ends|end date|to|until|through|finish|finishes)$/i,
  category: /^(category|type|kind|tag|tags|group)$/i,
  notes: /^(notes?|description|details?|comments?)$/i,
  url: /^(url|link|website|site)$/i,
  priority: /^(priority|importance|p)$/i,
  side: /^(side|kind of date|hard|firmness)$/i,
};

/** Best-guess column mapping from the header row. */
export function guessMapping(headers: string[]): CsvMapping {
  const mapping: CsvMapping = {};
  headers.forEach((header, index) => {
    for (const field of Object.keys(HEADER_GUESSES) as CsvField[]) {
      if (mapping[field] === undefined && HEADER_GUESSES[field].test(header.trim())) mapping[field] = index;
    }
  });
  if (mapping.title === undefined) mapping.title = 0;
  return mapping;
}

export interface CsvCandidateInput {
  title: string;
  notes: string;
  category: string;
  url: string;
  priority: 1 | 2 | 3;
  side: Side;
  timing: Timing | null;
  span: string;
  flags: string[];
}

/** Turns mapped rows into proposed items. Rows whose date can't be read are kept, flagged, as "someday". */
export function rowsToCandidates(rows: string[][], mapping: CsvMapping, today: ISODate): CsvCandidateInput[] {
  const cell = (row: string[], field: CsvField): string => (mapping[field] === undefined ? '' : (row[mapping[field]!] ?? '').trim());
  const out: CsvCandidateInput[] = [];

  for (const row of rows) {
    let title = cell(row, 'title');
    if (!title) continue;
    const dateText = cell(row, 'date');
    let timing: Timing | null = dateText ? parseTiming(dateText, today) : null;
    const flags: string[] = [];

    // Separate start and end columns describe a span: from the start's first day to the end's last.
    const startText = cell(row, 'start');
    const endText = cell(row, 'end');
    let spanFromColumns = false;
    if (startText && endText) {
      const a = parseTiming(startText, today);
      const b = a?.start ? parseTiming(endText, a.start) : null;
      if (a?.start && b?.end && a.start <= b.end) {
        timing = rangeTiming(dayNumber(a.start), dayNumber(b.end), `${startText} to ${endText}`);
        spanFromColumns = true;
      } else {
        flags.push(`couldn't read start/end "${startText}" – "${endText}"`);
      }
    }

    if (!timing && !dateText) {
      // No date column, or an empty cell: fall back to a date hiding in the title.
      const parsed = parseLine(title, today);
      if (parsed?.timing) {
        timing = parsed.timing;
        title = parsed.title;
      }
    }
    if (!timing && !flags.length) flags.push(dateText ? `couldn't read date "${dateText}"` : 'no date');

    const p = Number(cell(row, 'priority'));
    const sideCell = cell(row, 'side').toLowerCase();
    const side: Side = /ongoing|duration|working|span/.test(sideCell) && timing?.start
      ? 'duration'
      : /life|milestone/.test(sideCell) ? 'life'
        : /plan|soft|flex/.test(sideCell) ? 'plan'
          : /hard|deadline/.test(sideCell) ? 'deadline'
            : spanFromColumns ? 'duration'
              : timing ? guessSide(`${title} ${dateText}`, timing) : 'plan';

    out.push({
      title,
      notes: cell(row, 'notes'),
      category: cell(row, 'category'),
      url: cell(row, 'url'),
      priority: p === 1 || p === 3 ? p : 2,
      side,
      timing,
      span: row.join(' | ').slice(0, 500),
      flags,
    });
  }
  return out;
}
