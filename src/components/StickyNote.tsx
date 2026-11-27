import { useMemo, useState } from 'react';

import { buildReminders, type ReminderEntry } from '../../shared/reminders.ts';
import type { Item, Settings } from '../../shared/types.ts';
import { usePref } from '../ui.ts';

interface Props {
  items: Item[];
  today: string;
  settings: Settings['reminders'];
  onJump: (item: Item) => void;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function StickyNote({ items, today, settings, onJump }: Props) {
  const [open, setOpen] = usePref('sticky-open', true);
  const reminders = useMemo(() => buildReminders(items, today, settings), [items, today, settings]);
  const total = reminders.short.length + reminders.medium.length + reminders.long.length;

  const tiers: Array<{ key: 'short' | 'medium' | 'long'; title: string; sub: string }> = [
    { key: 'short', title: 'Short', sub: `next ${plural(settings.short, 'day')}` },
    { key: 'medium', title: 'Medium', sub: `within ${plural(settings.medium, 'day')}` },
    { key: 'long', title: 'Long', sub: `within ${plural(settings.long, 'day')}` },
  ];

  return (
    <aside className={`sticky-note${open ? '' : ' folded'}`} aria-label="Upcoming reminders">
      <button className="sticky-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <span>Coming up</span>
        <span className="sticky-count">{reminders.overdue.length ? `${reminders.overdue.length} overdue · ` : ''}{total}</span>
      </button>
      {open && (
        <div className="sticky-body">
          {reminders.overdue.length > 0 && (
            <Section title="Overdue" sub="" tone="overdue" entries={reminders.overdue} onJump={onJump} />
          )}
          {tiers.map((t) => (
            <Section key={t.key} title={t.title} sub={t.sub} entries={reminders[t.key]} onJump={onJump} />
          ))}
        </div>
      )}
    </aside>
  );
}

const CAP = 5;

function Section({ title, sub, entries, tone, onJump }: {
  title: string; sub: string; entries: ReminderEntry[]; tone?: 'overdue'; onJump: (item: Item) => void;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? entries : entries.slice(0, CAP);
  return (
    <section className={`sticky-section${tone ? ` ${tone}` : ''}`}>
      <h3>
        {title} <small>{sub}</small>
      </h3>
      {entries.length === 0 ? (
        <p className="sticky-empty">Nothing here.</p>
      ) : (
        <ul>
          {shown.map((e) => (
            <li key={e.item.id}>
              <button onClick={() => onJump(e.item)}>
                <span className={`sticky-when${e.fuzzy ? ' fuzzy' : ''}`}>{e.when}</span>
                <span className="sticky-title">{e.item.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      {entries.length > CAP && (
        <button className="sticky-more" onClick={() => setAll(!all)}>{all ? 'show fewer' : `+ ${entries.length - CAP} more`}</button>
      )}
    </section>
  );
}
