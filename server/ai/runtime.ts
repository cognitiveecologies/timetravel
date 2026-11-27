import { query, type Options, type SDKMessage } from '@anthropic-ai/claude-agent-sdk';

import * as store from '../store.ts';
import { isCredentialFailure, isRateLimitRejection, isSuccess, subscriptionEnv } from './credentials.ts';

/**
 * The one place that calls query(). Every call is a fresh, single-turn
 * conversation with no tools, on the Claude Code subscription.
 */

export type RunOutcome =
  | { ok: true; text: string }
  | { ok: false; reason: 'not_authenticated' | 'rate_limited' | 'timeout' | 'failed'; message: string };

export interface RunOptions {
  purpose: store.RunPurpose;
  prompt: string;
  systemPrompt: string;
  model: string;
  /** Aborts the call so a stuck subprocess can never hang a request. */
  timeoutMs: number;
}

const MESSAGES = {
  not_authenticated: "Claude Code isn't logged in on this computer. Run `claude` once and sign in, then try again.",
  rate_limited: 'Your Claude usage window is used up for now. Try again later.',
  timeout: 'Claude took too long to answer.',
  failed: 'The call to Claude failed.',
} as const;

export async function runOnce(opts: RunOptions): Promise<RunOutcome> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), opts.timeoutMs);

  const options: Options = {
    model: opts.model,
    systemPrompt: { type: 'preset', preset: 'claude_code', append: opts.systemPrompt },
    // No filesystem or bash tools, ever. This is a question-and-answer call.
    tools: [],
    allowedTools: [],
    maxTurns: 1,
    env: subscriptionEnv(),
    abortController: abort,
  };

  let finalResult: Extract<SDKMessage, { type: 'result' }> | null = null;
  let apiKeySource: string | undefined;
  let rejected = false;
  let credentialFailure = false;
  let caughtError: Error | null = null;

  try {
    for await (const message of query({ prompt: opts.prompt, options })) {
      const typed = message as SDKMessage;
      // Proof of which credential served this: 'none' means the subscription.
      if (typed.type === 'system' && typed.subtype === 'init') apiKeySource = typed.apiKeySource;
      if (typed.type === 'assistant') {
        if (isRateLimitRejection(typed)) rejected = true;
        if (isCredentialFailure(typed)) credentialFailure = true;
      }
      if (typed.type === 'rate_limit_event' && isRateLimitRejection(typed)) rejected = true;
      if (typed.type === 'result') finalResult = typed;
    }
  } catch (error) {
    // A credential failure can arrive as a thrown error — the CLI exits and the SDK re-throws.
    caughtError = error as Error;
  } finally {
    clearTimeout(timer);
  }

  if (finalResult) {
    store.recordRun(
      opts.purpose,
      'subscription',
      apiKeySource ?? null,
      isSuccess(finalResult) ? finalResult.subtype : credentialFailure ? 'error_not_authenticated' : rejected ? 'error_rate_limited' : finalResult.subtype,
      finalResult.total_cost_usd ?? null,
    );
  }

  if (finalResult && isSuccess(finalResult)) return { ok: true, text: finalResult.result };
  if (credentialFailure) return { ok: false, reason: 'not_authenticated', message: MESSAGES.not_authenticated };
  if (rejected) return { ok: false, reason: 'rate_limited', message: MESSAGES.rate_limited };
  if (abort.signal.aborted) return { ok: false, reason: 'timeout', message: MESSAGES.timeout };
  if (caughtError) {
    console.error('[ai]', opts.purpose, caughtError.message);
    return { ok: false, reason: 'failed', message: `${MESSAGES.failed} (${caughtError.message})` };
  }
  // A "success" result carrying is_error is the "Not logged in" shape: the login prompt sits in .result.
  const replyText = String((finalResult as { result?: unknown } | null)?.result ?? '');
  if (finalResult && /log ?in|\/login/i.test(replyText)) return { ok: false, reason: 'not_authenticated', message: MESSAGES.not_authenticated };
  return { ok: false, reason: 'failed', message: MESSAGES.failed };
}
