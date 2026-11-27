import { Router } from 'express';
import { z } from 'zod';

import { todayISO } from '../../shared/dates.ts';
import { validateFields } from '../../shared/timing.ts';
import { ItemFieldsSchema, SIDES, SourceKinds, TimingSchema } from '../../shared/types.ts';
import { extractFromText, MODEL, PROMPT_VERSION } from '../ai/extract.ts';
import { claudeUsable } from '../ai/credentials.ts';
import { buildCandidates } from '../candidates.ts';
import * as store from '../store.ts';

export const sources = Router();

const MAX_SOURCE_CHARS = 500_000;

sources.post('/sources', (req, res) => {
  const body = z.object({
    kind: z.enum(SourceKinds),
    name: z.string().trim().max(200).default(''),
    text: z.string().min(1).max(MAX_SOURCE_CHARS),
  }).parse(req.body);
  const source = store.addSource(body.kind, body.name || defaultName(body.kind), body.text);
  const { text, ...rest } = source;
  res.status(201).json({ ...rest, textLength: text.length });
});

sources.delete('/sources/:id', (req, res) => {
  store.deleteSource(req.params.id);
  res.status(204).end();
});

const RawSchema = z.object({
  title: z.string().min(1),
  notes: z.string().optional(),
  category: z.string().optional(),
  url: z.string().optional(),
  priority: z.union([z.literal(1), z.literal(2), z.literal(3)]).optional(),
  side: z.enum(SIDES).nullish(),
  timing: TimingSchema.nullable(),
  span: z.string().optional(),
  flags: z.array(z.string()).optional(),
});

/** Adds locally-parsed proposals (quick note, "add as lines", CSV) to a source's review queue. No AI involved. */
sources.post('/sources/:id/candidates', (req, res) => {
  const source = store.getSource(req.params.id);
  if (!source) return res.status(404).json({ error: 'No such source.' });
  const { raws } = z.object({ raws: z.array(RawSchema).max(5000) }).parse(req.body);
  const built = buildCandidates(raws, {
    sourceId: source.id,
    existing: store.getState().items,
    rejected: new Set(store.getState().rejected),
  });
  store.setCandidates(source, [...source.candidates, ...built]);
  res.json({ count: built.length });
});

/** The manual Claude call. Replaces this source's still-pending candidates with a fresh proposal. */
sources.post('/sources/:id/extract', async (req, res) => {
  const source = store.getSource(req.params.id);
  if (!source) return res.status(404).json({ error: 'No such source.' });
  if (!claudeUsable()) {
    return res.status(503).json({ error: "Claude Code isn't logged in on this computer. Run `claude` once and sign in, then try again." });
  }
  const { focus } = z.object({ focus: z.string().max(500).default('') }).parse(req.body ?? {});

  const outcome = await extractFromText(source.text, todayISO(), focus);
  if (!outcome.ok) {
    const status = outcome.reason === 'not_authenticated' ? 503 : outcome.reason === 'rate_limited' ? 429 : outcome.reason === 'timeout' ? 504 : 502;
    return res.status(status).json({ error: outcome.message });
  }

  const built = buildCandidates(outcome.raws, {
    sourceId: source.id,
    sourceText: source.text,
    existing: store.getState().items,
    rejected: new Set(store.getState().rejected),
  });
  store.setCandidates(source, built);
  store.recordSourceRun(source, { at: new Date().toISOString(), model: MODEL, promptVersion: PROMPT_VERSION, candidateCount: built.length });
  res.json({ count: built.length, warnings: outcome.warnings });
});

const CommitSchema = z.object({
  keep: z.array(z.object({ cid: z.string(), fields: ItemFieldsSchema })).default([]),
  drop: z.array(z.string()).default([]),
});

/** Review-queue decisions: kept candidates become items; dropped ones are remembered so a re-import can't re-offer them. */
sources.post('/candidates/commit', (req, res) => {
  const { keep, drop } = CommitSchema.parse(req.body);
  for (const { fields } of keep) {
    const problem = validateFields(fields);
    if (problem) return res.status(400).json({ error: `“${fields.title}”: ${problem}` });
  }
  const allSources = store.getState().sources;
  const rejectedFps: string[] = [];
  let kept = 0;

  const take = (cid: string) => {
    for (const source of allSources) {
      const index = source.candidates.findIndex((c) => c.cid === cid);
      if (index !== -1) {
        const [candidate] = source.candidates.splice(index, 1);
        return { source, candidate };
      }
    }
    return null;
  };

  for (const { cid, fields } of keep) {
    const found = take(cid);
    if (!found) continue;
    store.addItem({ ...fields, status: 'open', sourceId: found.source.id, span: fields.span || found.candidate.span });
    kept += 1;
  }
  for (const cid of drop) {
    const found = take(cid);
    if (found) rejectedFps.push(found.candidate.fingerprint);
  }
  if (rejectedFps.length) store.addRejected(rejectedFps);
  store.touch();
  res.json({ kept, dropped: rejectedFps.length });
});

function defaultName(kind: string): string {
  return `${kind === 'csv' ? 'CSV' : kind === 'note' ? 'Note' : kind === 'file' ? 'File' : 'Paste'} · ${todayISO()}`;
}
