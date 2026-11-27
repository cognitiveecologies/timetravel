import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import express, { type ErrorRequestHandler } from 'express';
import { ZodError } from 'zod';

import { backup } from './routes/backup.ts';
import { branches } from './routes/branches.ts';
import { startTaskAppSync } from './taskapp/loop.ts';
import { items } from './routes/items.ts';
import { taskAppRoutes } from './routes/taskApp.ts';
import { sources } from './routes/sources.ts';
import * as store from './store.ts';

// Optional settings from .env (see .env.example); real environment variables win.
try { process.loadEnvFile(); } catch { /* no .env file */ }

store.load();

const app = express();
app.use(express.json({ limit: '30mb' }));
app.use('/api', items, sources, backup, branches, taskAppRoutes());

const production = process.env.NODE_ENV === 'production';
const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dist');

// The installed app: this one process serves the built client and the API.
if (production && fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('/{*splat}', (req, res, next) => (req.path.startsWith('/api') ? next() : res.sendFile(path.join(dist, 'index.html'))));
}

const onError: ErrorRequestHandler = (error, _req, res, _next) => {
  if (error instanceof ZodError) {
    const first = error.issues[0];
    return res.status(400).json({ error: `${first.path.join('.') || 'request'}: ${first.message}` });
  }
  console.error('[server]', error);
  res.status(500).json({ error: 'Something went wrong on the server.' });
};
app.use(onError);

const port = production ? Number(process.env.PORT ?? 6379) : Number(process.env.API_PORT ?? 6378);
// Localhost only: this is one person's private timeline.
app.listen(port, '127.0.0.1', () => {
  console.log(`Timetravel ${production ? 'app' : 'API'} on http://localhost:${port}  (data: ${store.dataLocation()})`);
  startTaskAppSync();
});
