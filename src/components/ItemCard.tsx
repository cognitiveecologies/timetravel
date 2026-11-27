import type { CSSProperties } from 'react';

import { itemWhen } from '../../shared/timing.ts';
import type { Item } from '../../shared/types.ts';
import { categoryColor } from '../ui.ts';

interface Props {
  item: Item;
  variant: 'deadline' | 'chip' | 'flat';
  linkedTitle?: string;
  onOpen: (item: Item) => void;
  onComplete?: (item: Item) => void;
}

export function ItemCard({ item, variant, linkedTitle, onOpen, onComplete }: Props) {
  const closed = item.status !== 'open';
  return (
    <article
      id={`item-${item.id}`}
      className={`card card-${variant} p${item.priority}${item.side === 'life' ? ' card-life' : ''}${closed ? ' closed' : ''}`}
      style={{ '--cat': categoryColor(item.category) } as CSSProperties}
    >
      {onComplete && !closed && (
        <button className="check" title="Mark done" aria-label={`Mark “${item.title}” done`} onClick={() => onComplete(item)} />
      )}
      {closed && (
        <span className="check check-done" title={item.status === 'dropped' ? 'Dropped' : 'Done'} role="img" aria-label={item.status === 'dropped' ? 'Dropped' : 'Done'}>
          {item.status === 'dropped' ? '✕' : '✓'}
        </span>
      )}
      <button className="card-body" onClick={() => onOpen(item)}>
        <span className="card-meta">
          <span className="when">{itemWhen(item)}</span>
          {item.category && <span className="tag">{item.category}</span>}
          {item.priority === 1 && <span className="pip" title="Top priority">!</span>}
        </span>
        <span className="card-title">{item.title}</span>
        {linkedTitle && <span className="card-link">for {linkedTitle}</span>}
        {variant !== 'chip' && item.notes && <span className="card-notes">{item.notes.split('\n')[0]}</span>}
      </button>
    </article>
  );
}
