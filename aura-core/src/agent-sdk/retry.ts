import { childLogger } from '../logger/index.js';

const log = childLogger('retry');

export interface RetryOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  onError?: (err: unknown, attempt: number) => void;
  shouldRetry?: (err: unknown, attempt: number) => boolean;
}

/**
 * Async retry with exponential backoff + jitter.
 * Pass `shouldRetry` to short-circuit on permanent failures (403/404 etc).
 */
export async function retry<T>(fn: () => Promise<T>, opts: RetryOptions = {}): Promise<T> {
  const { maxAttempts = 3, baseDelayMs = 500, maxDelayMs = 8000, onError, shouldRetry } = opts;
  let attempt = 0;
  let lastErr: unknown;
  while (attempt < maxAttempts) {
    attempt += 1;
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      onError?.(err, attempt);
      if (attempt >= maxAttempts) break;
      if (shouldRetry && !shouldRetry(err, attempt)) break;
      const base = Math.min(baseDelayMs * 2 ** (attempt - 1), maxDelayMs);
      const jitter = Math.floor(Math.random() * (base / 2));
      const delay = base + jitter;
      log.debug({ attempt, delay, err: (err as Error).message }, 'Retrying after error');
      await new Promise((r) => setTimeout(r, delay));
    }
  }
  throw lastErr;
}
