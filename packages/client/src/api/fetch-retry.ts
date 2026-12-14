/**
 * fetchWithRetry — fetch with a per-attempt timeout and bounded retries.
 *
 * Retries on: network errors (TypeError), timeouts (AbortError we raised),
 * 5xx responses, and 429s (waiting out the server's Retry-After, bounded).
 * Other 4xx are real answers and are never retried.
 * Callers keep their own res.ok handling; a non-ok response is returned,
 * not thrown, exactly like bare fetch.
 *
 * All Heroic 4e API reads are idempotent (including the POST search/bundle
 * endpoints), so retrying POSTs here is safe.
 *
 * 429 handling: the API rate-limits per IP and sends Retry-After (seconds).
 * A busy builder session that trips the limit used to fail hard — recompute
 * threw and the builder broke for the rest of the window (three days of
 * telemetry from one heavy user, Aug 23–25). One quiet bounded wait turns
 * that wall into a pause. Same-origin API means the header is readable.
 */

export interface RetryOptions {
  timeoutMs?: number;
  retries?: number;
  backoffMs?: number;
  /** Longest single Retry-After wait honored for a 429 (ms). Waits beyond
   *  this fail fast — a nearly-full window isn't worth stalling the UI. */
  max429WaitMs?: number;
  fetchImpl?: typeof fetch;
}

export async function fetchWithRetry(
  url: string,
  init?: RequestInit,
  opts: RetryOptions = {},
): Promise<Response> {
  const timeoutMs = opts.timeoutMs ?? 12_000;
  const retries = opts.retries ?? 2;
  const backoffMs = opts.backoffMs ?? 700;
  const max429WaitMs = opts.max429WaitMs ?? 30_000;
  const doFetch = opts.fetchImpl ?? fetch;

  let lastError: unknown;
  let lastResponse: Response | null = null;
  // When a 429's Retry-After is honored, this overrides the next attempt's
  // backoff delay (computed from the header instead of the exponential curve).
  let nextDelayMs: number | null = null;

  for (let attempt = 0; attempt <= retries; attempt++) {
    if (attempt > 0) {
      const delay = nextDelayMs ?? backoffMs * 2 ** (attempt - 1) + Math.random() * 200;
      nextDelayMs = null;
      await new Promise(r => setTimeout(r, delay));
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await doFetch(url, { ...init, signal: controller.signal });
      if (res.status >= 500) {
        lastResponse = res;
        continue; // server hiccup — retry
      }
      if (res.status === 429 && attempt < retries) {
        const ra = Number(res.headers.get('retry-after'));
        const waitMs = Number.isFinite(ra) && ra >= 0
          ? ra * 1000 + 250 + Math.random() * 250 // just past the window edge
          : backoffMs * 2 ** attempt + Math.random() * 200;
        if (waitMs > max429WaitMs) return res; // window too far out — fail fast
        lastResponse = res;
        nextDelayMs = waitMs;
        continue;
      }
      return res;
    } catch (e) {
      lastError = e; // network error or our timeout abort — retry
    } finally {
      clearTimeout(timer);
    }
  }

  if (lastResponse) return lastResponse;
  throw lastError;
}
