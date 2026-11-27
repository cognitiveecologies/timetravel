import { randomUUID } from 'node:crypto';

import { findDuplicate, fingerprint } from '../shared/dedupe.ts';
import { guessSide, somedayTiming } from '../shared/timing.ts';
import type { Candidate, Item, Side, Timing } from '../shared/types.ts';

/** A proposed item before it becomes a review-queue candidate — from a CSV row, a line, or Claude. */
export interface RawCandidate {
  title: string;
  notes?: string;
  category?: string;
  url?: string;
  priority?: 1 | 2 | 3;
  side?: Side | null;
  timing: Timing | null;
  span?: string;
  confidence?: number | null;
  flags?: string[];
}

const squash = (s: string) => s.toLowerCase().replace(/[\s ]+/g, ' ').replace(/[“”"‘’']/g, '').trim();

export interface BuildContext {
  sourceId: string | null;
  /** When given, each item's quote is checked against it. */
  sourceText?: string;
  existing: Item[];
  rejected: Set<string>;
}

/**
 * Turns raw proposals into review-queue candidates: fills defaults, flags what
 * looks off, marks near-duplicates of existing items, and silently drops anything
 * the user already rejected from an earlier import.
 */
export function buildCandidates(raws: RawCandidate[], ctx: BuildContext): Candidate[] {
  const haystack = ctx.sourceText ? squash(ctx.sourceText) : null;
  const seen = new Set<string>();
  const out: Candidate[] = [];

  for (const raw of raws) {
    const title = raw.title.trim().slice(0, 300);
    if (!title) continue;
    const flags = [...(raw.flags ?? [])];
    let timing = raw.timing;
    if (!timing) {
      timing = somedayTiming('No date');
      if (!flags.includes('no date') && !flags.some((f) => f.startsWith("couldn't read"))) flags.push('no date');
    }

    // A duration needs a start and an end; without one it can only be a plan.
    let side = raw.side ?? guessSide(`${title} ${raw.span ?? ''}`, timing);
    if (side === 'duration' && !raw.timing) {
      side = 'plan';
      flags.push('no start and end, so shown as a plan');
    }

    const fp = fingerprint(title, raw.timing);
    if (ctx.rejected.has(fp) || seen.has(fp)) continue;
    seen.add(fp);

    if (haystack && raw.span && !haystack.includes(squash(raw.span))) flags.push('quote not found in source');
    if (raw.confidence != null && raw.confidence < 0.6) flags.push('low confidence');

    const duplicate = findDuplicate(title, raw.timing, ctx.existing);
    if (duplicate) flags.push(`looks like "${duplicate.title}"`);

    out.push({
      cid: randomUUID(),
      title,
      notes: (raw.notes ?? '').slice(0, 20_000),
      url: (raw.url ?? '').slice(0, 2000),
      category: (raw.category ?? '').trim().slice(0, 60),
      priority: raw.priority ?? 2,
      side,
      timing,
      sourceId: ctx.sourceId,
      span: (raw.span ?? '').slice(0, 2000),
      confidence: raw.confidence ?? null,
      flags,
      duplicateOf: duplicate?.id ?? null,
      fingerprint: fp,
    });
  }
  return out;
}
