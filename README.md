# Timetravel

One long timeline of everything coming up: hard deadlines down the left of a spine,
plans and fuzzy intentions down the right. It's built for the kind of year where
applications, open calls, residencies and your own projects all overlap, and where
half of what you know about them is vague ("sometime in spring", "Q3", "next
year"). Timetravel keeps vague dates vague instead of forcing them onto one day,
and still puts everything in order on one scrolling page.

It runs locally: a small Express server keeps one JSON file on your computer, and a
React client draws the timeline. An AI model is only called when you press a button.

![The timeline: overdue items, hard deadlines on the left of the spine, plans and stretches on the right, and the "Coming up" note](docs/screenshots/timeline.png)

## Features

- **One timeline, two sides.** Deadlines (someone else's fixed date) sit on the left;
  plans, life events and ongoing stretches sit on the right. Plans that cover more
  than a month (a season, a half-year, a year) are drawn as vertical bands.
- **Dates as precise as you know them.** Day, week, month, season, quarter, half,
  year, a range, or "someday". The quick-add box reads things like
  `Portfolio review Mar 17 2027 at 5pm`, `spring 2027` or `Sep to Dec`.
- **Coming up note.** A sticky note lists what's overdue and what falls in the next
  week, two weeks and month. The three windows are adjustable in Settings.
- **Import and review.** Paste notes or a newsletter, upload a CSV, or have an AI model
  pull items out of messy prose. Nothing reaches the timeline until you keep it on
  the Review screen, where each proposal shows the exact line it came from.
- **Branches.** Separate "what if" timelines (moving somewhere, going back to
  school) that never mix with the real one.
- **Your data stays in one file**, with a daily backup kept for 30 days, and JSON
  export and import.
- **Optional task-app link.** Two-way sync of single-day deadlines with a separate
  to-do app that has an HTTP API. Off unless you configure it.

| Review queue | Branches |
|---|---|
| ![Review: proposed items from a pasted note, each with its parsed date and the source line](docs/screenshots/review.png) | ![Branches: two "what if" timelines with their own steps](docs/screenshots/branches.png) |

## How it works

- **Timing is data, not a date.** Every item carries a `Timing`: a start, an end, a
  precision and the words you used. `shared/parseTiming.ts` is a deterministic
  parser for the phrases people actually write, and everything else (layout,
  reminders, sorting) works from the resolved window. "Spring 2027" stays a season.
- **Layout.** `src/layout/layoutTimeline.ts` turns items into a grid of month rows,
  collapsing runs of empty months, stacking deadlines by month, and packing
  multi-month plans into lanes. A busy month simply grows taller.
- **The model proposes, the parser decides.** The extract button
  (`server/ai/extract.ts`) asks for items with the timing as worded plus a verbatim
  quote. The local parser then resolves and clamps the dates, quotes that don't
  appear in the source are flagged, and near-duplicates of existing items are
  marked. Pasted text is kept as a source so it can be extracted again later.
- **Storage.** `server/store.ts` holds the state in memory and writes it atomically
  (temp file, then rename) shortly after each change. If the file is ever corrupt,
  it's set aside and the newest backup is loaded.
- **Task-app sync** (`server/taskapp/`). Each link remembers the values both sides
  last agreed on, so a run can tell which side changed what rather than guessing
  from timestamps, and its own writes echoing back through the other app's change
  feed are recognised as no-ops. Deleting on one side never deletes on the other.
  With `TASK_APP_ORIGIN` unset, none of this runs.

## Run it

Needs Node 24 or newer.

```bash
npm install
cp .env.example .env    # optional; every setting has a default
npm run seed            # invented sample data in ./data
npm run dev
```

Then open http://localhost:6373. `npm run dev` runs the API (port 6378) and the
Vite client (port 6373) together. For a single production process, `npm start`
builds the client and serves everything on http://localhost:6379.

Data lives in `./data/timeline.json` unless `TIMELINE_DATA` says otherwise. To start
from an empty timeline, skip the seed or delete `./data`.

## AI features

Only the extract button uses an AI model; everything else, including the line-by-line
and CSV imports, works without it. It runs through the
[Claude Agent SDK](https://docs.claude.com/en/api/agent-sdk/overview), which uses
**Claude Code installed and signed in** on the same computer: run `claude` once and
sign in. The app deliberately strips `ANTHROPIC_API_KEY` and similar variables from
the Claude subprocess so it always uses that subscription and never bills per token.
Settings shows whether it is available.

## Tests

```bash
npm run typecheck
npm test
```

Vitest covers the timing parser, the timeline layout, reminders, CSV import, the
extraction post-processing, the store, and the task-app sync against an in-memory
fake with a real change feed.

## License

MIT. See [LICENSE](LICENSE).
