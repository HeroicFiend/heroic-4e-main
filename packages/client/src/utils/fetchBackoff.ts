/**
 * fetch() that waits and retries a rate-limited (429) or briefly failing (5xx) read. The API allows 300
 * requests per client per minute; a .dnd4e import resolves every element of a character and an export asks
 * for every bundle it lays out, so a big epic character can meet the limit by itself. A refused read used to
 * drop an element from an import without a word, and send an export back to the old hand-built shape
 * (0.8.317).
 *
 * The server's Retry-After says when its one-minute window reopens, so it is honoured up to a minute; without
 * one the waits grow (2 s, 6 s, 15 s). Each wait gets up to a second of jitter so a burst of refused reads
 * does not come back as the same burst.
 */
export interface BackoffOptions {
  delaysMs?: readonly number[];
  /** The fetch to use (the builder store's snapshot runtime brings its own). */
  fetchImpl?: typeof fetch;
  /** Called after each wait, before the retry (a snapshot runtime checks it is still wanted). */
  beforeRetry?: () => void;
}

export function backoffWait(res: Response, attempt: number, delaysMs: readonly number[], random: () => number = Math.random): number {
  const after = Number(res.headers?.get?.('retry-after'));
  const base = Number.isFinite(after) && after > 0 ? Math.min(after * 1000, 60_000) : delaysMs[Math.min(attempt, delaysMs.length - 1)];
  return base + Math.floor(random() * 1000);
}

export async function fetchWithBackoff(url: string, init?: RequestInit, opts: BackoffOptions = {}): Promise<Response> {
  const delaysMs = opts.delaysMs ?? [2000, 6000, 15000];
  const doFetch = opts.fetchImpl ?? ((u: string, i?: RequestInit) => fetch(u, i));
  let res = await doFetch(url, init);
  for (let attempt = 0; attempt < delaysMs.length && (res.status === 429 || res.status >= 500); attempt++) {
    await new Promise(r => setTimeout(r, backoffWait(res, attempt, delaysMs)));
    opts.beforeRetry?.();
    res = await doFetch(url, init);
  }
  return res;
}
