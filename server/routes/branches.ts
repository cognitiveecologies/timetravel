import { Router } from 'express';

import { BranchFieldsSchema, BranchItemFieldsSchema } from '../../shared/types.ts';
import * as store from '../store.ts';

/** Branching timelines: potential visions of life, kept apart from the real one. */
export const branches = Router();

branches.post('/branches', (req, res) => {
  res.status(201).json(store.addBranch(BranchFieldsSchema.parse(req.body)));
});

branches.patch('/branches/:id', (req, res) => {
  const branch = store.updateBranch(req.params.id, req.body);
  if (!branch) return res.status(404).json({ error: 'No such branch.' });
  res.json(branch);
});

branches.delete('/branches/:id', (req, res) => {
  if (!store.deleteBranch(req.params.id)) return res.status(404).json({ error: 'No such branch.' });
  res.status(204).end();
});

branches.post('/branches/:id/items', (req, res) => {
  const item = store.addBranchItem(req.params.id, BranchItemFieldsSchema.parse(req.body));
  if (!item) return res.status(404).json({ error: 'No such branch.' });
  res.status(201).json(item);
});

branches.patch('/branches/:id/items/:itemId', (req, res) => {
  const item = store.updateBranchItem(req.params.id, req.params.itemId, req.body);
  if (!item) return res.status(404).json({ error: 'No such branch item.' });
  res.json(item);
});

branches.delete('/branches/:id/items/:itemId', (req, res) => {
  if (!store.deleteBranchItem(req.params.id, req.params.itemId)) return res.status(404).json({ error: 'No such branch item.' });
  res.status(204).end();
});
