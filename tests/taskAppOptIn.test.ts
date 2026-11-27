import { afterEach, describe, expect, it, vi } from 'vitest';

import { httpTaskApp, taskAppConfigured, taskAppOrigin } from '../server/taskapp/client.ts';

describe('task-app link is opt-in', () => {
  const saved = process.env.TASK_APP_ORIGIN;
  afterEach(() => {
    if (saved === undefined) delete process.env.TASK_APP_ORIGIN;
    else process.env.TASK_APP_ORIGIN = saved;
    vi.restoreAllMocks();
  });

  it('has no default origin and makes no request when unset', async () => {
    delete process.env.TASK_APP_ORIGIN;
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    expect(taskAppOrigin()).toBeNull();
    expect(taskAppConfigured()).toBe(false);
    await expect(httpTaskApp.boards()).rejects.toThrow(/TASK_APP_ORIGIN/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('uses the configured origin without a trailing slash', () => {
    process.env.TASK_APP_ORIGIN = 'http://example.test:8080/';
    expect(taskAppOrigin()).toBe('http://example.test:8080');
  });
});
