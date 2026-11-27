import { Router } from 'express';
import { z } from 'zod';

import { todayISO } from '../../shared/dates.ts';
import { BranchSchema, ItemSchema } from '../../shared/types.ts';
import { claudeUsable, subscriptionConnection } from '../ai/credentials.ts';
import { taskAppConfigured } from '../taskapp/client.ts';
import * as store from '../store.ts';

export const backup = Router();

backup.get('/health', (_req, res) => {
  res.json({ ok: true, aiAvailable: claudeUsable(), connection: subscriptionConnection(), dataFile: store.dataLocation(), taskApp: taskAppConfigured() });
});

backup.get('/export', (_req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="timeline-timetravel-${todayISO()}.json"`);
  res.send(JSON.stringify(store.getState(), null, 2));
});

/**
 * Import an exported file. "replace" swaps everything; "merge" adds only items
 * and sources whose ids aren't already here, so importing twice is harmless.
 */
backup.post('/import', (req, res) => {
  const { state, mode } = z.object({ state: z.record(z.string(), z.unknown()), mode: z.enum(['replace', 'merge']) }).parse(req.body);
  const incomingItems = z.array(ItemSchema).parse(state.items ?? []);
  const incomingBranches = z.array(BranchSchema).parse(state.branches ?? []);

  if (mode === 'replace') {
    store.flush();
    store.replaceState({ ...state, items: incomingItems, branches: incomingBranches });
    return res.json({ items: incomingItems.length, branches: incomingBranches.length, mode });
  }

  const current = store.getState();
  const haveItems = new Set(current.items.map((i) => i.id));
  const haveSources = new Set(current.sources.map((s) => s.id));
  const haveBranches = new Set(current.branches.map((b) => b.id));
  const newItems = incomingItems.filter((i) => !haveItems.has(i.id));
  const newBranches = incomingBranches.filter((b) => !haveBranches.has(b.id));
  const incomingSources = Array.isArray(state.sources) ? (state.sources as typeof current.sources) : [];
  current.items.push(...newItems);
  current.sources.push(...incomingSources.filter((s) => !haveSources.has(s.id)));
  current.branches.push(...newBranches);
  store.touch();
  res.json({ items: newItems.length, branches: newBranches.length, mode });
});
