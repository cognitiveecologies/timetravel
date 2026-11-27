import { z } from 'zod';

export const PRECISIONS = [
  'time', 'day', 'week', 'month', 'season', 'quarter', 'half', 'year', 'range', 'someday',
] as const;
export type Precision = (typeof PRECISIONS)[number];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** When something happens. `start`/`end` are the resolved window; `label` is the user's own words. */
export const TimingSchema = z.object({
  precision: z.enum(PRECISIONS),
  start: isoDate.nullable(),
  end: isoDate.nullable(),
  label: z.string().default(''),
  time: z.string().regex(/^\d{2}:\d{2}$/).nullable().default(null),
});
export type Timing = z.infer<typeof TimingSchema>;

export const STATUSES = ['open', 'done', 'submitted', 'dropped'] as const;
export type Status = (typeof STATUSES)[number];

/**
 * `deadline` sits on the left of the spine. On the right: `plan` floats somewhere
 * inside its window ("sometime in spring 2027"), while `duration` occupies the
 * whole window ("working on it from September to December"). `life` is a life
 * event — a milestone (a wedding, a move, a graduation) rather than a task: it
 * sits on the right like a plan, but is drawn as its own kind of marker.
 */
export const SIDES = ['deadline', 'plan', 'duration', 'life'] as const;
export type Side = (typeof SIDES)[number];

export const ItemFieldsSchema = z.object({
  title: z.string().trim().min(1).max(300),
  notes: z.string().max(20_000).default(''),
  url: z.string().max(2000).default(''),
  category: z.string().trim().max(60).default(''),
  /** Which track a plan/duration/life-event band sits in, 1-based. Unset (null/undefined) means "figure it out automatically". */
  column: z.number().int().min(1).max(8).nullable().optional(),
  priority: z.union([z.literal(1), z.literal(2), z.literal(3)]).default(2),
  status: z.enum(STATUSES).default('open'),
  side: z.enum(SIDES),
  timing: TimingSchema,
  sourceId: z.string().nullable().default(null),
  span: z.string().max(2000).default(''),
  linkedTo: z.string().nullable().default(null),
});
export type ItemFields = z.infer<typeof ItemFieldsSchema>;

export const ItemSchema = ItemFieldsSchema.extend({
  id: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Item = z.infer<typeof ItemSchema>;

/** A proposed item waiting in the review queue. Nothing here is on the timeline yet. */
export const CandidateSchema = ItemFieldsSchema.omit({ status: true, linkedTo: true }).extend({
  cid: z.string(),
  confidence: z.number().min(0).max(1).nullable().default(null),
  /** Human-readable warnings: "no date found", "quote not found in source"… */
  flags: z.array(z.string()).default([]),
  duplicateOf: z.string().nullable().default(null),
  fingerprint: z.string(),
});
export type Candidate = z.infer<typeof CandidateSchema>;

export const SourceKinds = ['paste', 'csv', 'note', 'file'] as const;
export type SourceKind = (typeof SourceKinds)[number];

export interface SourceRun {
  at: string;
  model: string;
  promptVersion: number;
  candidateCount: number;
}

export interface Source {
  id: string;
  kind: SourceKind;
  name: string;
  text: string;
  createdAt: string;
  runs: SourceRun[];
  candidates: Candidate[];
}

/** What the client receives: the raw text stays on the server (it can be huge). */
export type SourceSummary = Omit<Source, 'text'> & { textLength: number };

export const SettingsSchema = z.object({
  /** Reminder windows in days: short is "this week", medium "within two weeks", long "within a month". */
  reminders: z.object({
    short: z.number().int().min(1).max(60).default(7),
    medium: z.number().int().min(1).max(120).default(14),
    long: z.number().int().min(1).max(365).default(30),
  }).default({ short: 7, medium: 14, long: 30 }),
  /** The task app link. Off until switched on in Settings, because the first sync writes to the task app. */
  taskApp: z.object({
    enabled: z.boolean().default(false),
    /** Task-app board that receives Timeline deadlines. Null = a board called "Timeline", made on first use. */
    exportBoardId: z.string().nullable().default(null),
  }).default({ enabled: false, exportBoardId: null }),
});
export type Settings = z.infer<typeof SettingsSchema>;
export const DEFAULT_SETTINGS: Settings = SettingsSchema.parse({});

export interface Run {
  at: string;
  purpose: string;
  credential: string;
  apiKeySource: string | null;
  subtype: string;
  costUsd: number | null;
}

/**
 * One Timeline item paired with one task-app item. The title, date and done-ness
 * are what both sides last agreed on: the next sync compares each side to this
 * to tell who changed what, so an edit on one side is never mistaken for a
 * revert on the other. Links are never deleted. A `broken` link is a tombstone
 * that stops either side re-creating the item it lost.
 */
export const TaskAppLinkSchema = z.object({
  timelineId: z.string(),
  taskAppId: z.string(),
  origin: z.enum(['taskApp', 'timeline']),
  taskAppBoardId: z.string(),
  title: z.string(),
  date: isoDate,
  done: z.boolean(),
  broken: z.enum(['timeline-deleted', 'task-app-deleted', 'timeline-not-a-deadline', 'task-app-undated']).nullable().default(null),
});
export type TaskAppLink = z.infer<typeof TaskAppLinkSchema>;

export const TaskAppSyncResultSchema = z.object({
  at: z.string(),
  ok: z.boolean(),
  error: z.string().nullable().default(null),
  /** What this run changed. */
  toTimeline: z.number().default(0),
  toTaskApp: z.number().default(0),
});
export type TaskAppSyncResult = z.infer<typeof TaskAppSyncResultSchema>;

export const TaskAppStateSchema = z.object({
  /** Last task-app change-feed position handled; null until the first sync has taken its snapshot. */
  cursor: z.number().int().nullable().default(null),
  links: z.array(TaskAppLinkSchema).default([]),
  lastSync: TaskAppSyncResultSchema.nullable().default(null),
});
export type TaskAppState = z.infer<typeof TaskAppStateSchema>;

/**
 * One "potential vision of life" — a hypothetical path with its own short
 * timeline, kept apart from the real one. Items always float (no deadline/
 * duration distinction) since nothing here is committed.
 */
export const BranchItemFieldsSchema = z.object({
  title: z.string().trim().min(1).max(300),
  notes: z.string().max(20_000).default(''),
  timing: TimingSchema.nullable().default(null),
});
export type BranchItemFields = z.infer<typeof BranchItemFieldsSchema>;

export const BranchItemSchema = BranchItemFieldsSchema.extend({
  id: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BranchItem = z.infer<typeof BranchItemSchema>;

export const BranchFieldsSchema = z.object({
  title: z.string().trim().min(1).max(200),
  description: z.string().max(20_000).default(''),
});
export type BranchFields = z.infer<typeof BranchFieldsSchema>;

export const BranchSchema = BranchFieldsSchema.extend({
  id: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
  items: z.array(BranchItemSchema).default([]),
});
export type Branch = z.infer<typeof BranchSchema>;

export interface AppState {
  version: 1;
  items: Item[];
  sources: Source[];
  runs: Run[];
  /** Fingerprints of candidates the user dropped, so a re-import can't offer them again. */
  rejected: string[];
  settings: Settings;
  taskApp: TaskAppState;
  branches: Branch[];
}

/** Shape sent to the client from GET /api/state. */
export interface ClientState {
  items: Item[];
  sources: SourceSummary[];
  settings: Settings;
  today: string;
  branches: Branch[];
}
