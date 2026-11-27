import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

import { parseLine } from '../shared/parseTiming.ts';
import { itemWhen } from '../shared/timing.ts';
import type { Item, ItemFields } from '../shared/types.ts';
import { api, type Health } from './api.ts';
import { BranchesView } from './views/BranchesView.tsx';
import { ImportDialog } from './components/ImportDialog.tsx';
import { ItemDrawer } from './components/ItemDrawer.tsx';
import { StickyNote } from './components/StickyNote.tsx';
import { flashItem, usePref } from './ui.ts';
import { ReviewView } from './views/ReviewView.tsx';
import { SettingsView } from './views/SettingsView.tsx';
import { TimelineView } from './views/TimelineView.tsx';

type View = 'timeline' | 'review' | 'branches' | 'settings';

/** Scrolls up or down to today's row, vertically only: with many lanes the page is also wider than the window. */
function scrollToToday(pastShown: boolean) {
  const tag = pastShown ? document.querySelector('.today-tag') : null;
  const top = tag ? tag.getBoundingClientRect().top + window.scrollY - 200 : 0;
  window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
}

export function App() {
  const qc = useQueryClient();
  // While the task app link is on, the task app can change things behind our back, so look again now and then.
  const stateQuery = useQuery({
    queryKey: ['state'],
    queryFn: api.state,
    refetchInterval: (q) => (q.state.data?.settings.taskApp.enabled && qc.getQueryData<Health>(['health'])?.taskApp ? 20_000 : false),
  });
  const healthQuery = useQuery({ queryKey: ['health'], queryFn: api.health, refetchInterval: 60_000 });
  const data = stateQuery.data;
  const refresh = useCallback(() => qc.invalidateQueries({ queryKey: ['state'] }), [qc]);

  const [view, setView] = useState<View>('timeline');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [showClosed, setShowClosed] = usePref('show-closed', false);
  // Deliberately not remembered: the past is something to look at now and then, not the way the page opens.
  const [showPast, setShowPast] = useState(false);
  const [density, setDensity] = usePref<'comfortable' | 'compact'>('density', 'comfortable');
  const [drawer, setDrawer] = useState<{ item: Item | null } | null>(null);
  const [importing, setImporting] = useState(false);
  const [toast, setToast] = useState('');
  const toastTimer = useRef<number>(0);

  const say = useCallback((message: string) => {
    setToast(message);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(''), 5000);
  }, []);

  const items = data?.items;
  const categories = useMemo(() => [...new Set((items ?? []).map((i) => i.category).filter(Boolean))].sort(), [items]);
  // Task-app board names, so a category typed here can match a board and send the item straight there.
  const taskAppEnabled = Boolean(healthQuery.data?.taskApp && data?.settings.taskApp.enabled);
  const taskAppBoards = useQuery({ queryKey: ['task-app-boards'], queryFn: api.taskAppBoards, enabled: taskAppEnabled, staleTime: 60_000 });
  const categoryChoices = useMemo(
    () => [...new Set([...categories, ...(taskAppBoards.data?.boards ?? []).map((b) => b.name)])].sort(),
    [categories, taskAppBoards.data],
  );
  const pending = useMemo(() => (data?.sources ?? []).reduce((n, s) => n + s.candidates.length, 0), [data]);

  const { openItems, closedItems } = useMemo(() => {
    const q = search.trim().toLowerCase();
    const match = (i: Item) =>
      (!category || i.category === category) &&
      (!q || `${i.title} ${i.notes} ${i.category}`.toLowerCase().includes(q));
    const filtered = (items ?? []).filter(match);
    return { openItems: filtered.filter((i) => i.status === 'open'), closedItems: filtered.filter((i) => i.status !== 'open') };
  }, [items, search, category]);

  const jump = useCallback((item: Item) => {
    const needsReveal = view !== 'timeline' || search || category || (item.status !== 'open' && !showClosed);
    if (needsReveal) {
      setView('timeline');
      setSearch('');
      setCategory('');
      if (item.status !== 'open') setShowClosed(true);
    }
    window.setTimeout(() => flashItem(item.id), needsReveal ? 80 : 0);
  }, [view, search, category, showClosed, setShowClosed]);

  // Escape closes whichever overlay is open.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (drawer) setDrawer(null);
      else if (importing) setImporting(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [drawer, importing]);

  if (stateQuery.isPending) return <div className="boot">Loading your timeline…</div>;
  if (stateQuery.isError || !data) {
    return (
      <div className="boot error">
        Couldn’t reach the timeline server: {(stateQuery.error as Error)?.message}. Is it running?
        <button onClick={() => stateQuery.refetch()}>Try again</button>
      </div>
    );
  }

  const saveItem = async (fields: ItemFields) => {
    if (drawer?.item) await api.patchItem(drawer.item.id, fields);
    else await api.createItem(fields);
    await refresh();
    setDrawer(null);
    say(drawer?.item ? 'Saved.' : 'Added to the timeline.');
  };

  const complete = async (item: Item) => {
    await api.patchItem(item.id, { status: 'done' });
    await refresh();
    say(`Done: ${item.title}`);
  };

  return (
    <div className="app">
      <header className="topbar">
        <h1>Timetravel</h1>
        <nav className="views" aria-label="Views">
          <button className={view === 'timeline' ? 'on' : ''} onClick={() => setView('timeline')}>Timeline</button>
          <button className={view === 'review' ? 'on' : ''} onClick={() => setView('review')}>
            Review{pending > 0 && <span className="badge">{pending}</span>}
          </button>
          <button className={view === 'branches' ? 'on' : ''} onClick={() => setView('branches')}>Branches</button>
          <button className={view === 'settings' ? 'on' : ''} onClick={() => setView('settings')}>Settings</button>
        </nav>
        <QuickAdd
          today={data.today}
          onAdded={async (message) => { await refresh(); say(message); }}
        />
        <div className="top-actions">
          <button onClick={() => setDrawer({ item: null })}>+ Add</button>
          <button className="primary" onClick={() => setImporting(true)}>Import</button>
        </div>
      </header>

      {view === 'timeline' && (
        <div className="toolbar">
          <input type="search" placeholder="Search…" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search" />
          <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Filter by category">
            <option value="">All categories</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <label className="check-row"><input type="checkbox" checked={showClosed} onChange={(e) => setShowClosed(e.target.checked)} /> Show done</label>
          <label className="check-row"><input type="checkbox" checked={density === 'compact'} onChange={(e) => setDensity(e.target.checked ? 'compact' : 'comfortable')} /> Compact</label>
          <label className="check-row small" title="Rebuild the timeline from the earliest item, with finished things ticked"><input type="checkbox" checked={showPast} onChange={(e) => setShowPast(e.target.checked)} /> Show past</label>
          <button className="ghost" onClick={() => scrollToToday(showPast)}>↑ Today</button>
          <span className="count">{openItems.length} open</span>
        </div>
      )}

      <div className="shell">
        <div className="rail">
          <StickyNote items={data.items} today={data.today} settings={data.settings.reminders} onJump={jump} />
        </div>
        <main>
          {view === 'timeline' && (
            <TimelineView
              items={openItems}
              closedItems={closedItems}
              allItems={data.items}
              today={data.today}
              density={density}
              showClosed={showClosed}
              showPast={showPast}
              onOpen={(item) => setDrawer({ item })}
              onComplete={complete}
            />
          )}
          {view === 'review' && (
            <ReviewView
              sources={data.sources}
              today={data.today}
              categories={categoryChoices}
              onCommit={async (keep, drop) => {
                const result = await api.commit(keep, drop);
                await refresh();
                say(`${result.kept ? `Added ${result.kept} to the timeline` : ''}${result.kept && result.dropped ? ' · ' : ''}${result.dropped ? `dropped ${result.dropped}` : ''}.`);
              }}
            />
          )}
          {view === 'branches' && (
            <BranchesView
              branches={data.branches}
              today={data.today}
              onCreate={async (title, description) => { await api.createBranch({ title, description }); await refresh(); }}
              onSave={async (id, title, description) => { await api.patchBranch(id, { title, description }); await refresh(); }}
              onDelete={async (id) => { await api.deleteBranch(id); await refresh(); }}
              onAddItem={async (branchId, text) => {
                const parsed = parseLine(text, data.today);
                if (!parsed) return;
                await api.addBranchItem(branchId, { title: parsed.title, notes: parsed.notes, timing: parsed.timing });
                await refresh();
              }}
              onDeleteItem={async (branchId, itemId) => { await api.deleteBranchItem(branchId, itemId); await refresh(); }}
            />
          )}
          {view === 'settings' && (
            <SettingsView
              settings={data.settings}
              sources={data.sources}
              health={healthQuery.data}
              onSaveSettings={async (s) => { await api.saveSettings(s); await refresh(); }}
              onImportJson={async (state, mode) => {
                const r = await api.importState(state, mode);
                await refresh();
                const branches = r.branches ? ` and ${r.branches} branch${r.branches === 1 ? '' : 'es'}` : '';
                return mode === 'replace' ? `Replaced everything: ${r.items} items${branches}.` : `Added ${r.items} items${branches} you didn’t already have.`;
              }}
              onDeleteSource={async (id) => { await api.deleteSource(id); await refresh(); }}
              onExtractAgain={async (id) => {
                const r = await api.extract(id, '');
                await refresh();
                setView('review');
                say(`Claude proposed ${r.count} items. Review them before they join the timeline.`);
              }}
            />
          )}
        </main>
      </div>

      {drawer && (
        <ItemDrawer
          key={drawer.item?.id ?? 'new'}
          item={drawer.item}
          today={data.today}
          categories={categoryChoices}
          deadlines={data.items.filter((i) => i.side === 'deadline' && i.status === 'open')}
          onSave={saveItem}
          onDelete={drawer.item ? async () => { await api.deleteItem(drawer.item!.id); await refresh(); setDrawer(null); say('Deleted.'); } : undefined}
          onClose={() => setDrawer(null)}
        />
      )}
      {importing && (
        <ImportDialog
          today={data.today}
          health={healthQuery.data}
          onClose={() => setImporting(false)}
          onQueued={async (count, warnings) => {
            await refresh();
            setImporting(false);
            setView('review');
            say(count ? `${count} ${count === 1 ? 'item' : 'items'} ready to review.${warnings?.length ? ` ${warnings.join(' ')}` : ''}` : `Nothing new to review.${warnings?.length ? ` ${warnings.join(' ')}` : ''}`);
          }}
        />
      )}
      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
}

/** One line in, live preview of how it was read; Enter adds it. Lines without a readable date go to review instead. */
function QuickAdd({ today, onAdded }: { today: string; onAdded: (message: string) => Promise<void> }) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const parsed = useMemo(() => (text.trim() ? parseLine(text, today) : null), [text, today]);

  const submit = async () => {
    if (!parsed || busy) return;
    setBusy(true);
    try {
      if (parsed.timing) {
        await api.createItem({
          title: parsed.title, notes: parsed.notes, url: '', category: parsed.category, priority: 2, status: 'open',
          side: parsed.side, timing: parsed.timing, sourceId: null, span: text.trim(), linkedTo: null,
        });
        await onAdded(`Added “${parsed.title}”.`);
      } else {
        const source = await api.createSource('note', '', text.trim());
        await api.addCandidates(source.id, [{ title: parsed.title, notes: parsed.notes, category: parsed.category, side: parsed.side, timing: null, span: text.trim() }]);
        await onAdded(`No date found in “${parsed.title}” — it’s waiting in Review.`);
      }
      setText('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="quick">
      <input
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && submit()}
        placeholder='Quick add: “NEA grant due Mar 17 2027”'
        aria-label="Quick add"
      />
      {parsed && (
        <div className="quick-preview" role="status">
          <b>{parsed.title}</b>
          <span>{parsed.timing ? itemWhen({ side: parsed.side, timing: parsed.timing }) : 'no date → Review'}</span>
          <span className="tag">{parsed.side === 'duration' ? 'ongoing' : parsed.side === 'life' ? 'life event' : parsed.side}</span>
          <span className="hint small">↵ to add</span>
        </div>
      )}
    </div>
  );
}
