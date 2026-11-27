import { Router } from 'express';
import { z } from 'zod';

import { todayISO } from '../../shared/dates.ts';
import { validateFields } from '../../shared/timing.ts';
import { ItemFieldsSchema, SettingsSchema, type ClientState } from '../../shared/types.ts';
import * as store from '../store.ts';

export const items = Router();

/** Everything the UI needs in one payload. Source text stays server-side — it can be huge. */
items.get('/state', (_req, res) => {
  const s = store.getState();
  const body: ClientState = {
    items: s.items,
    sources: s.sources.map(({ text, ...rest }) => ({ ...rest, textLength: text.length })),
    settings: s.settings,
    today: todayISO(),
    branches: s.branches,
  };
  res.json(body);
});

items.post('/items', (req, res) => {
  const fields = ItemFieldsSchema.parse(req.body);
  const problem = validateFields(fields);
  if (problem) return res.status(400).json({ error: problem });
  res.status(201).json(store.addItem(fields));
});

items.post('/items/bulk', (req, res) => {
  const { items: list } = z.object({ items: z.array(ItemFieldsSchema).max(2000) }).parse(req.body);
  for (const fields of list) {
    const problem = validateFields(fields);
    if (problem) return res.status(400).json({ error: `“${fields.title}”: ${problem}` });
  }
  res.status(201).json(list.map((fields) => store.addItem(fields)));
});

items.patch('/items/:id', (req, res) => {
  const current = store.getState().items.find((i) => i.id === req.params.id);
  if (!current) return res.status(404).json({ error: 'No such item.' });
  const problem = validateFields({ ...current, ...(req.body as object) });
  if (problem) return res.status(400).json({ error: problem });
  res.json(store.updateItem(req.params.id, req.body));
});

items.delete('/items/:id', (req, res) => {
  if (!store.deleteItem(req.params.id)) return res.status(404).json({ error: 'No such item.' });
  res.status(204).end();
});

items.put('/settings', (req, res) => {
  res.json(store.updateSettings(SettingsSchema.parse(req.body)));
});
