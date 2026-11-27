import { useMemo, useState, type CSSProperties, type ReactNode } from 'react';

import { dayNumber, shortDate } from '../../shared/dates.ts';
import { itemWhen, windowOf } from '../../shared/timing.ts';
import type { Item } from '../../shared/types.ts';
import { ItemCard } from '../components/ItemCard.tsx';
import { layoutTimeline, type Segment } from '../layout/layoutTimeline.ts';
import { categoryColor, columnColor } from '../ui.ts';

interface Props {
  items: Item[]; // open items only
  closedItems: Item[]; // done / submitted / dropped
  allItems: Item[]; // for resolving "linked to" titles
  today: string;
  density: 'comfortable' | 'compact';
  showClosed: boolean;
  /** Rebuild the timeline from the earliest item, with finished things ticked and greyed. */
  showPast: boolean;
  onOpen: (item: Item) => void;
  onComplete: (item: Item) => void;
}

const OVERDUE_CAP = 6;
const MARK: Record<Item['status'], string> = { open: '', done: '✓', submitted: '✓', dropped: '✕' };
const STATUS_WORD: Record<Item['status'], string> = { open: 'Open', done: 'Done', submitted: 'Submitted', dropped: 'Dropped' };
const DENSE_LANES = 4;

export function TimelineView({ items, closedItems, allItems, today, density, showClosed, showPast, onOpen, onComplete }: Props) {
  const [showAllOverdue, setShowAllOverdue] = useState(false);
  // Showing the past puts finished items that are already over back where they were; the rest stay in the "Done" strip.
  const { placed, stripClosed } = useMemo(() => {
    if (!showPast) return { placed: items, stripClosed: closedItems };
    const now = dayNumber(today);
    const over = (i: Item) => (windowOf(i.timing)?.[1] ?? Infinity) < now;
    return { placed: [...items, ...closedItems.filter(over)], stripClosed: closedItems.filter((i) => !over(i)) };
  }, [items, closedItems, showPast, today]);
  const layout = useMemo(() => layoutTimeline(placed, today, { includePast: showPast }), [placed, today, showPast]);
  const titles = useMemo(() => new Map(allItems.map((i) => [i.id, i.title])), [allItems]);
  const linked = (item: Item) => (item.linkedTo ? titles.get(item.linkedTo) : undefined);
  const todayLabel = shortDate(dayNumber(today), true);

  // A few lanes get wide, horizontal labels. Once many bands overlap they become narrow columns with vertical labels, like book spines.
  const dense = layout.laneCount > DENSE_LANES;
  const laneWidth = dense ? '34px' : 'minmax(110px, 170px)';
  const columns = `minmax(230px, 1.3fr) 76px minmax(150px, 190px)${layout.laneCount ? ` repeat(${layout.laneCount}, ${laneWidth})` : ''}`;

  return (
    <div className={`timeline-wrap density-${density}${dense ? ' lanes-dense' : ''}`}>
      {layout.overdue.length > 0 && (
        <section className="strip overdue" aria-label="Overdue">
          <h2>Overdue <small>{layout.overdue.length}</small></h2>
          <div className="strip-cards">
            {(showAllOverdue ? layout.overdue : layout.overdue.slice(0, OVERDUE_CAP)).map((item) => (
              <ItemCard key={item.id} item={item} variant="flat" linkedTitle={linked(item)} onOpen={onOpen} onComplete={onComplete} />
            ))}
          </div>
          {layout.overdue.length > OVERDUE_CAP && (
            <button className="ghost strip-more" onClick={() => setShowAllOverdue(!showAllOverdue)}>
              {showAllOverdue ? 'Show fewer' : `Show all ${layout.overdue.length}`}
            </button>
          )}
        </section>
      )}

      <div className="axis-labels" style={{ gridTemplateColumns: columns }}>
        <span className="axis-left">Hard deadlines</span>
        <span />
        <span className="axis-right">Plans, life events & floating things →</span>
      </div>

      <div className="timeline" style={{ gridTemplateColumns: columns }}>
        {layout.segments.map((seg) => {
          const row = seg.index + 1;
          return (
            <SegmentCells
              key={seg.index}
              seg={seg}
              row={row}
              isToday={seg.index === layout.todayIndex}
              todayLabel={todayLabel}
              left={seg.left.map((item) => (
                <ItemCard key={item.id} item={item} variant="deadline" linkedTitle={linked(item)} onOpen={onOpen} onComplete={onComplete} />
              ))}
              chips={seg.chips.map((item) => (
                <ItemCard key={item.id} item={item} variant="chip" linkedTitle={linked(item)} onOpen={onOpen} onComplete={onComplete} />
              ))}
            />
          );
        })}

        {layout.bands.map((band) => (
          <div
            key={band.item.id}
            id={`item-${band.item.id}`}
            className={`band p${band.item.priority}${band.item.side === 'duration' ? ' duration' : ''}${band.item.side === 'life' ? ' life' : ''}${band.item.status !== 'open' ? ' closed' : ''}`}
            style={{
              gridColumn: 4 + band.lane,
              gridRow: `${band.rowStart} / ${band.rowEnd}`,
              '--cat': band.item.column != null ? columnColor(band.item.column) : categoryColor(band.item.category),
            } as CSSProperties}
          >
            <button className="band-label" title={`${itemWhen(band.item)} — ${band.item.title}`} onClick={() => onOpen(band.item)}>
              <span className="when">{band.item.status !== 'open' && <span className="done-mark" aria-label={STATUS_WORD[band.item.status]}>{MARK[band.item.status]}</span>}{itemWhen(band.item)}</span>
              <span className="band-title">{band.item.title}</span>
            </button>
          </div>
        ))}
      </div>

      {layout.someday.length > 0 && (
        <section className="strip someday" aria-label="Someday">
          <h2>Someday <small>no date · {layout.someday.length}</small></h2>
          <div className="strip-cards">
            {layout.someday.map((item) => (
              <ItemCard key={item.id} item={item} variant="flat" linkedTitle={linked(item)} onOpen={onOpen} onComplete={onComplete} />
            ))}
          </div>
        </section>
      )}

      {showClosed && (
        <section className="strip closed-strip" aria-label="Completed">
          <h2>Done & dropped <small>{stripClosed.length}</small></h2>
          <div className="strip-cards">
            {stripClosed.map((item) => (
              <ItemCard key={item.id} item={item} variant="flat" onOpen={onOpen} />
            ))}
            {stripClosed.length === 0 && <p className="empty">Nothing here yet.</p>}
          </div>
        </section>
      )}

      {placed.length === 0 && (
        <p className="empty big">Nothing on the timeline yet. Use <b>Import</b> to paste notes or a CSV, or type a line into Quick add.</p>
      )}
    </div>
  );
}

function SegmentCells({ seg, row, isToday, todayLabel, left, chips }: {
  seg: Segment;
  row: number;
  isToday: boolean;
  todayLabel: string;
  left: ReactNode;
  chips: ReactNode;
}) {
  return (
    <>
      <div className={`cell left-cell${seg.kind === 'gap' ? ' gap' : ''}`} style={{ gridColumn: 1, gridRow: row }}>{left}</div>
      <div className={`cell spine-cell${seg.kind === 'gap' ? ' gap' : ''}`} style={{ gridColumn: 2, gridRow: row }}>
        {seg.yearLabel !== null && <span className="year-label">{seg.yearLabel}</span>}
        <span className="month-pill">{seg.label}</span>
        {seg.kind === 'gap' && <span className="gap-note">nothing dated</span>}
        {isToday && <span className="today-tag" title={todayLabel}>today · {todayLabel}</span>}
      </div>
      <div className="cell chips-cell" style={{ gridColumn: 3, gridRow: row }}>{chips}</div>
    </>
  );
}
