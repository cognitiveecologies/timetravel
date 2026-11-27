import { execFileSync } from 'node:child_process';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';

/**
 * Which credential a Claude call spends: the Claude Code subscription, always.
 * This app never opts into paying per token.
 *
 * The Agent SDK spawns the Claude Code CLI, which prefers an API key over the
 * Keychain login whenever one is reachable in its environment. Withholding
 * those variables from the subprocess is the entire mechanism: the CLI falls
 * through to the subscription. The server therefore has to run as the logged-in
 * macOS user, whose Keychain holds `Claude Code-credentials`.
 */

const PROVIDER_VARS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'ANTHROPIC_BASE_URL',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
] as const;

export function subscriptionEnv(): Record<string, string | undefined> {
  const env = { ...process.env };
  for (const name of PROVIDER_VARS) delete env[name];
  return env;
}

/** The subscription window turned this request away. */
export function isRateLimitRejection(message: SDKMessage): boolean {
  if (message.type === 'rate_limit_event') return message.rate_limit_info.status === 'rejected';
  if (message.type === 'assistant') return message.error === 'rate_limit';
  return false;
}

const CREDENTIAL_FAILURE_ERRORS = new Set(['authentication_failed', 'oauth_org_not_allowed', 'account_on_hold', 'billing_error']);

export function isCredentialFailure(message: SDKMessage): boolean {
  return message.type === 'assistant' && message.error !== undefined && CREDENTIAL_FAILURE_ERRORS.has(message.error);
}

/** `subtype: 'success'` can still carry `is_error: true` — "Not logged in" is exactly this. */
export function isSuccess<T extends { subtype: string; is_error: boolean }>(result: T): result is T & { subtype: 'success' } {
  return result.subtype === 'success' && !result.is_error;
}

export type Connection = 'connected' | 'not_logged_in' | 'unknown';

let cached: { at: number; value: Connection } | null = null;
const CACHE_MS = 30_000;

/**
 * Whether Claude Code is logged in on this computer — a free check, not a call.
 * `find-generic-password` without -w reports whether the Keychain entry exists
 * without reading the secret. Off macOS the answer is 'unknown' and the attempt
 * itself gets to say.
 */
export function subscriptionConnection(): Connection {
  if (cached && Date.now() - cached.at < CACHE_MS) return cached.value;
  let value: Connection = 'unknown';
  if (process.platform === 'darwin') {
    try {
      execFileSync('security', ['find-generic-password', '-s', 'Claude Code-credentials'], { stdio: 'ignore', timeout: 2000 });
      value = 'connected';
    } catch {
      value = 'not_logged_in';
    }
  }
  cached = { at: Date.now(), value };
  return value;
}

export const claudeUsable = (): boolean => subscriptionConnection() !== 'not_logged_in';
