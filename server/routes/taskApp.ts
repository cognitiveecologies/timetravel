import { Router } from 'express';

import type { TaskAppLink } from '../../shared/types.ts';
import { httpTaskApp, taskAppConfigured, taskAppOrigin, type TaskAppApi } from '../taskapp/client.ts';
import { preview, runSync } from '../taskapp/sync.ts';
import * as store from '../store.ts';

/** `api` is injectable so tests can point the routes at a fake task app. */
export function taskAppRoutes(api: TaskAppApi = httpTaskApp): Router {
  const taskApp = Router();

  const status = () => {
    const s = store.getState();
    const links: TaskAppLink[] = s.taskApp.links;
    return {
      configured: taskAppConfigured(),
      enabled: s.settings.taskApp.enabled,
      origin: taskAppOrigin(),
      lastSync: s.taskApp.lastSync,
      linked: links.filter((l) => !l.broken).length,
      retired: links.filter((l) => l.broken).length,
    };
  };

  taskApp.get('/taskapp/status', (_req, res) => res.json(status()));

  /** What the first sync would create, so it can be looked over before the link is switched on. */
  taskApp.get('/taskapp/preview', async (_req, res) => {
    try {
      res.json({ ok: true, ...(await preview(api)) });
    } catch (error) {
      res.json({ ok: false, error: (error as Error).message });
    }
  });

  /** Top-level task-app boards, for choosing where Timeline deadlines land. */
  taskApp.get('/taskapp/boards', async (_req, res) => {
    try {
      const boards = (await api.boards()).filter((b) => !b.parentBoardId).map((b) => ({ id: b.id, name: b.name }));
      res.json({ ok: true, boards });
    } catch (error) {
      res.json({ ok: false, error: (error as Error).message, boards: [] });
    }
  });

  taskApp.post('/taskapp/sync', async (_req, res) => {
    if (!taskAppConfigured() || !store.getState().settings.taskApp.enabled) return res.status(409).json({ error: 'The task app link is switched off.' });
    await runSync(api);
    res.json(status());
  });

  return taskApp;
}
