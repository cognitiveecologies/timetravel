import { useMemo, useState } from 'react';

import { parseLine } from '../../shared/parseTiming.ts';
import { whenLabel, windowOf } from '../../shared/timing.ts';
import type { Branch, BranchItem } from '../../shared/types.ts';

interface Props {
  branches: Branch[];
  today: string;
  onCreate: (title: string, description: string) => Promise<void>;
  onSave: (id: string, title: string, description: string) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onAddItem: (branchId: string, text: string) => Promise<void>;
  onDeleteItem: (branchId: string, itemId: string) => Promise<void>;
}

const byWhen = (a: BranchItem, b: BranchItem) => {
  const wa = a.timing ? windowOf(a.timing) : null;
  const wb = b.timing ? windowOf(b.timing) : null;
  if (!wa && !wb) return a.createdAt.localeCompare(b.createdAt);
  if (!wa) return 1;
  if (!wb) return -1;
  return wa[0] - wb[0];
};

export function BranchesView({ branches, today, onCreate, onSave, onDelete, onAddItem, onDeleteItem }: Props) {
  const [adding, setAdding] = useState(false);

  return (
    <div className="branches">
      <div className="review-head">
        <div>
          <h2>Branching timelines</h2>
          <p className="hint">Potential visions of life — paths not taken yet, each with its own short timeline. Nothing here touches the real one.</p>
        </div>
        <button className="primary" onClick={() => setAdding(true)}>+ New branch</button>
      </div>

      {adding && (
        <NewBranchForm
          onCancel={() => setAdding(false)}
          onCreate={async (title, description) => { await onCreate(title, description); setAdding(false); }}
        />
      )}

      {branches.length === 0 && !adding && (
        <div className="review-empty">
          <h2>No branches yet</h2>
          <p>A branch is a “what if” — moving abroad, a different career, going back to school. Give it a description and sketch out a rough timeline for how it could go.</p>
        </div>
      )}

      <div className="branch-list">
        {branches.map((b) => (
          <BranchCard
            key={b.id}
            branch={b}
            today={today}
            onSave={(title, description) => onSave(b.id, title, description)}
            onDelete={() => onDelete(b.id)}
            onAddItem={(text) => onAddItem(b.id, text)}
            onDeleteItem={(itemId) => onDeleteItem(b.id, itemId)}
          />
        ))}
      </div>
    </div>
  );
}

function NewBranchForm({ onCreate, onCancel }: { onCreate: (title: string, description: string) => Promise<void>; onCancel: () => void }) {
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [busy, setBusy] = useState(false);

  return (
    <div className="branch-card branch-new">
      <div className="field">
        <span className="label">Title</span>
        <input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Move to Lisbon" />
      </div>
      <div className="field">
        <span className="label">Description</span>
        <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} placeholder="What this path looks like…" />
      </div>
      <div className="actions">
        <button onClick={onCancel}>Cancel</button>
        <button
          className="primary"
          disabled={!title.trim() || busy}
          onClick={async () => { setBusy(true); await onCreate(title.trim(), description.trim()); setBusy(false); }}
        >
          Add branch
        </button>
      </div>
    </div>
  );
}

function BranchCard({
  branch, today, onSave, onDelete, onAddItem, onDeleteItem,
}: {
  branch: Branch;
  today: string;
  onSave: (title: string, description: string) => Promise<void>;
  onDelete: () => Promise<void>;
  onAddItem: (text: string) => Promise<void>;
  onDeleteItem: (itemId: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(branch.title);
  const [description, setDescription] = useState(branch.description);
  const [itemText, setItemText] = useState('');
  const parsed = useMemo(() => (itemText.trim() ? parseLine(itemText, today) : null), [itemText, today]);
  const items = useMemo(() => [...branch.items].sort(byWhen), [branch.items]);

  const addItem = async () => {
    if (!parsed) return;
    await onAddItem(itemText.trim());
    setItemText('');
  };

  return (
    <div className="branch-card">
      {editing ? (
        <>
          <div className="field">
            <span className="label">Title</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="field">
            <span className="label">Description</span>
            <textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <div className="actions">
            <button onClick={() => { setTitle(branch.title); setDescription(branch.description); setEditing(false); }}>Cancel</button>
            <button
              className="primary"
              disabled={!title.trim()}
              onClick={async () => { await onSave(title.trim(), description.trim()); setEditing(false); }}
            >
              Save
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="branch-head">
            <h3>{branch.title}</h3>
            <span className="spacer" />
            <button className="ghost" onClick={() => setEditing(true)}>Edit</button>
            <button className="danger" onClick={() => window.confirm(`Delete “${branch.title}”? This removes its whole timeline too.`) && onDelete()}>Delete</button>
          </div>
          {branch.description && <p className="branch-desc">{branch.description}</p>}
        </>
      )}

      <ul className="branch-timeline">
        {items.map((item) => (
          <li key={item.id}>
            <span className="branch-dot" />
            <span className="branch-item-when">{item.timing ? whenLabel(item.timing) : 'Someday'}</span>
            <span className="branch-item-title">{item.title}</span>
            {item.notes && <span className="branch-item-notes">{item.notes}</span>}
            <button className="ghost small" onClick={() => onDeleteItem(item.id)} aria-label={`Remove ${item.title}`}>×</button>
          </li>
        ))}
        {items.length === 0 && <li className="empty">Nothing sketched out yet.</li>}
      </ul>

      <div className="branch-add">
        <input
          value={itemText}
          onChange={(e) => setItemText(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && addItem()}
          placeholder='Add a step: “learn Portuguese by summer 2027”'
          aria-label={`Add to ${branch.title}`}
        />
        {parsed && (
          <div className="quick-preview" role="status">
            <b>{parsed.title}</b>
            <span>{parsed.timing ? whenLabel(parsed.timing) : 'someday'}</span>
            <span className="hint small">↵ to add</span>
          </div>
        )}
      </div>
    </div>
  );
}
