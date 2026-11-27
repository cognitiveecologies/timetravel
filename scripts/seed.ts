/**
 * Fills the data file (./data, or TIMELINE_DATA) with about 250 invented sample
 * items, exact and vague, so the timeline can be looked at in bulk. Every name
 * here is made up. Refuses to touch a file that already has items unless run
 * with --force.
 *
 *   npm run seed
 *   npm run seed -- --force
 */
import { dayNumber, fromYmd, isoOf, MONTH_NAMES, todayISO, ymd } from '../shared/dates.ts';
import { dayTiming, halfTiming, monthTiming, quarterTiming, rangeTiming, seasonTiming, somedayTiming, yearTiming, type Season } from '../shared/timing.ts';
import type { ItemFields, Side, Timing } from '../shared/types.ts';
import { buildCandidates } from '../server/candidates.ts';
import { parseLine } from '../shared/parseTiming.ts';
import * as store from '../server/store.ts';

// Optional settings from .env (see .env.example); real environment variables win.
try { process.loadEnvFile(); } catch { /* no .env file */ }

store.load();
if (store.getState().items.length && !process.argv.includes('--force')) {
  console.error(`Refusing to seed: ${store.dataLocation()} already has ${store.getState().items.length} items. Use --force to add anyway.`);
  process.exit(1);
}

let seed = 42;
const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = <T,>(list: T[]): T => list[Math.floor(rand() * list.length)];

const today = dayNumber(todayISO());
const { y: thisYear } = ymd(today);

const orgs = ['Northfield Arts Fund', 'Cedar Hollow Residency', 'Saltmarsh Studios', 'The Lantern Prize', 'Harrow Lake Foundation', 'Brightwater Fellowship', 'Quillon Press', 'Fernway Arts Council', 'Ironbridge Film Lab', 'The Orchard Review', 'Larkspur Writers Retreat', 'Moorland Studio Trust', 'Copperleaf Grants', 'Tidewater Gallery', 'Halcyon Open Call', 'Juniper Hill Residency', 'The Blue Door Journal', 'Kestrel Media Lab', 'Stonefield Commission', 'Wrenhaven Arts Centre']
const kinds: Array<[string, string, Side]> = [
  ['residency application', 'residency', 'deadline'],
  ['fellowship application', 'fellowship', 'deadline'],
  ['grant application', 'grant', 'deadline'],
  ['open call submission', 'submission', 'deadline'],
  ['prize entry', 'submission', 'deadline'],
];

const base = (title: string, category: string, side: Side, timing: Timing, priority: 1 | 2 | 3 = 2): ItemFields => ({
  title, notes: '', url: '', category, priority, status: 'open', side, timing, sourceId: null, span: '', linkedTo: null,
});

const items: ItemFields[] = [];

// ~120 hard deadlines spread over ~18 months, with clumps.
for (let i = 0; i < 120; i++) {
  const [what, category] = pick(kinds);
  const offset = Math.floor(Math.pow(rand(), 1.4) * 540) - (i < 4 ? 12 : 0);
  const n = today + offset;
  items.push(base(`${pick(orgs)} ${what}`, category, 'deadline', dayTiming(n, isoOf(n)), pick([1, 2, 2, 2, 3])));
}

// ~110 plans: when to work on things, mostly vague.
const seasons: Season[] = ['winter', 'spring', 'summer', 'fall'];
const tasks = ['Draft artist statement', 'Update portfolio', 'Ask for recommendation letters', 'Finish the new series', 'Photograph recent work', 'Revise CV', 'Write project proposal', 'Research residencies', 'Edit sample chapter', 'Cut trailer', 'Build website case study', 'Prep application materials'];
for (let i = 0; i < 110; i++) {
  const task = pick(tasks);
  const roll = rand();
  const month = 1 + Math.floor(rand() * 12);
  const quarter = 1 + Math.floor(rand() * 4);
  const half = 1 + Math.floor(rand() * 2);
  const season = pick(seasons);
  // Pick a year, then move on to the next one if that window has already ended,
  // so the sample plans are all still ahead of us.
  let y = thisYear;
  const build = (): Timing => {
    if (roll < 0.3) return seasonTiming(season, y, `${season} ${y}`);
    if (roll < 0.55) return monthTiming(y, month, `${MONTH_NAMES[month - 1]} ${y}`);
    if (roll < 0.7) return quarterTiming(y, quarter, `Q${quarter} ${y}`);
    if (roll < 0.8) return halfTiming(y, half, `H${half} ${y}`);
    if (roll < 0.9) return dayTiming(today + Math.floor(rand() * 400), 'work day');
    return yearTiming(y, String(y));
  };
  y += Math.floor(rand() * 2);
  let timing = build();
  while (dayNumber(timing.end!) < today) {
    y += 1;
    timing = build();
  }
  items.push(base(`${task} — ${pick(orgs)}`, pick(['application', 'portfolio', 'writing', 'film', 'admin']), 'plan', timing, pick([1, 2, 2, 3])));
}

// Ongoing stretches: things being worked on from one date to another.
const span = (title: string, category: string, startOffset: number, days: number, priority: 1 | 2 | 3 = 2) => {
  const n = today + startOffset;
  items.push(base(title, category, 'duration', rangeTiming(n, n + days, `${isoOf(n)} to ${isoOf(n + days)}`), priority));
};
span('Draft the book, part one', 'writing', -20, 100, 1);
span('Residency at Cedar Hollow', 'residency', 120, 28, 1);
span('Shoot the short film', 'film', 45, 21);
span('Studio year: new series', 'art', 200, 240);
span('Teach the spring workshop', 'teaching', 150, 75);
span('Portfolio overhaul', 'portfolio', 10, 30, 3);

// Year-long and vague goals, plus a few "someday" ideas and overdue items.
for (const y of [thisYear, thisYear + 1, thisYear + 2]) {
  items.push(base(`Finish the book manuscript (${y})`, 'writing', 'plan', yearTiming(y, String(y)), 1));
}
items.push(base('Apply to a solo show somewhere', 'show', 'plan', halfTiming(thisYear + 1, 2, 'second half of ' + (thisYear + 1)), 2));
items.push(base('Winter residency, somewhere warm', 'residency', 'plan', seasonTiming('winter', thisYear + 1, `winter ${thisYear + 1}`), 2));
for (const idea of ['Learn letterpress', 'Curate a group show', 'Learn bookbinding', 'Start a zine']) {
  items.push(base(idea, 'idea', 'plan', somedayTiming(), 3));
}
for (let i = 0; i < 3; i++) {
  const n = today - 2 - i * 5;
  items.push(base(`${pick(orgs)} submission (missed?)`, 'submission', 'deadline', dayTiming(n, isoOf(n)), 1));
}
items.push(base('Move to the new studio', 'life', 'life', monthTiming(thisYear + 1, 3, `March ${thisYear + 1}`), 1));
items.push(base("A friend's wedding", 'life', 'life', dayTiming(today + 75, isoOf(today + 75)), 2));
items.push(base('Studio visit', 'personal', 'deadline', dayTiming(fromYmd(...(Object.values(ymd(today + 3)) as [number, number, number])), 'this week', '14:30'), 1));

for (const fields of items) store.addItem(fields);

// Branches: "what if" timelines, kept apart from the real one.
const branchPlans: Array<[string, string, Array<[string, Timing | null]>]> = [
  ['Move to the coast', 'A smaller flat by the sea, a studio with north light, fewer evenings out.', [
    ['Visit three coastal towns', seasonTiming('spring', thisYear + 1, `spring ${thisYear + 1}`)],
    ['Give notice on the flat', monthTiming(thisYear + 1, 6, `June ${thisYear + 1}`)],
    ['First winter by the sea', seasonTiming('winter', thisYear + 1, `winter ${thisYear + 1}`)],
  ]],
  ['Go back to school', 'A two-year part-time master’s, keeping one day a week for the studio.', [
    ['Applications open', monthTiming(thisYear + 1, 1, `January ${thisYear + 1}`)],
    ['Year one', yearTiming(thisYear + 1, String(thisYear + 1))],
    ['Dissertation', halfTiming(thisYear + 2, 2, `H2 ${thisYear + 2}`)],
  ]],
  ['A year of making only', 'Say no to every outside project for twelve months and see what comes of it.', [
    ['Clear the calendar', null],
    ['Open studio at the end', monthTiming(thisYear + 2, 9, `September ${thisYear + 2}`)],
  ]],
];
for (const [title, description, steps] of branchPlans) {
  const branch = store.addBranch({ title, description });
  for (const [stepTitle, timing] of steps) store.addBranchItem(branch.id, { title: stepTitle, timing });
}

// One pasted note waiting in the review queue, parsed the same way "Add as lines" does.
const note = [
  'Kestrel Media Lab short film fund closes March 3',
  'Ask two people for references | by the end of January',
  'Quillon Press chapbook open call | spring',
  'Look into printing costs for the zine',
].join('\n');
const source = store.addSource('paste', 'Notes from the newsletter', note);
const raws = note.split('\n').flatMap((line) => {
  const parsed = parseLine(line, todayISO());
  return parsed ? [{ title: parsed.title, notes: parsed.notes, category: parsed.category, side: parsed.side, timing: parsed.timing, span: line }] : [];
});
store.setCandidates(source, buildCandidates(raws, { sourceId: source.id, existing: store.getState().items, rejected: new Set() }));

store.flush();
console.log(`Seeded ${items.length} items, ${branchPlans.length} branches and a review queue into ${store.dataLocation()}`);
