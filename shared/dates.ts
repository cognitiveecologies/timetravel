/**
 * Date helpers. Everything in the app is a calendar date (YYYY-MM-DD), never an
 * instant, so all math is done on "day numbers" (days since 1970-01-01, UTC).
 * That sidesteps time zones and daylight saving entirely.
 */

export type ISODate = string;

const MS_PER_DAY = 86_400_000;

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

export const dayNumber = (iso: ISODate): number => {
  const [y, m, d] = iso.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / MS_PER_DAY);
};

export const isoOf = (n: number): ISODate => new Date(n * MS_PER_DAY).toISOString().slice(0, 10);

export const ymd = (n: number): { y: number; m: number; d: number } => {
  const date = new Date(n * MS_PER_DAY);
  return { y: date.getUTCFullYear(), m: date.getUTCMonth() + 1, d: date.getUTCDate() };
};

export const fromYmd = (y: number, m: number, d: number): number => Math.round(Date.UTC(y, m - 1, d) / MS_PER_DAY);

export const daysInMonth = (y: number, m: number): number => new Date(Date.UTC(y, m, 0)).getUTCDate();

export const isValidYmd = (y: number, m: number, d: number): boolean =>
  m >= 1 && m <= 12 && d >= 1 && d <= daysInMonth(y, m);

/** 0 = Sunday … 6 = Saturday. 1970-01-01 was a Thursday. */
export const weekdayOf = (n: number): number => (((n + 4) % 7) + 7) % 7;

/** Month index since year 0, so month arithmetic is plain subtraction. */
export const monthIndex = (n: number): number => {
  const { y, m } = ymd(n);
  return y * 12 + (m - 1);
};

export const monthIndexParts = (mi: number): { y: number; m: number } => ({ y: Math.floor(mi / 12), m: (mi % 12) + 1 });

/** Today in the machine's local time zone, as a calendar date. */
export const todayISO = (now: Date = new Date()): ISODate => {
  const pad = (v: number) => String(v).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

export const shortDate = (n: number, withYear = false): string => {
  const { y, m, d } = ymd(n);
  const base = `${MONTH_NAMES[m - 1].slice(0, 3)} ${d}`;
  return withYear ? `${base}, ${y}` : base;
};
