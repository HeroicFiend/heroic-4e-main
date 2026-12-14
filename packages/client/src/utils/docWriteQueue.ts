/**
 * docWriteQueue — one transaction in flight per document, the rest queued and coalesced.
 *
 * The campaign table's initiative doc (campaigns/{id}/encounter/current) is written by many callers on the
 * DM's client at once: the tracker's buttons, the token-HP mirror watchers in VttPage (one write per
 * combatant, re-issued on every token change until the echo lands), Roll all, the prompt watcher. Each was its
 * own runTransaction; parallel transactions on one document contend, the SDK retries each up to five times,
 * and under a burst some ran out of attempts — "the stored version (…) does not match the required base
 * version (…)" ×5 in seven seconds from one DM (telemetry, one campaign, Oct 30), and the
 * click that lost was simply dropped.
 *
 * Here: mutators queue per document; the queue runs ONE transaction at a time with every mutator that arrived
 * meanwhile composed into it (each mutator sees the state the previous one produced). A contention failure
 * backs off and retries the batch (folding in anything queued during the wait); when it still fails — or
 * the failure is not contention (offline) — the batch degrades to the caller-supplied fallback write (a plain
 * merge against the best state at hand), the same degradation useLiveState.commit already has for offline.
 * Callers are never rejected: the promise resolves true when the batch landed (transaction or fallback) and
 * false when even the fallback failed — so nothing escapes into a watcher or an event handler.
 *
 * Pure (no Firebase imports) so tests/unit can drive it with fake transports.
 */

/** A read-modify-write step: the fresh state in, a shallow patch out (null = no write). */
export type DocMutator<S, P> = (current: S | null) => P | null;

/** Compose mutators left to right: each sees the state the earlier patches produced; the patches merge
 *  shallowly (the encounter doc's fields are top-level primitives and arrays — a merge set replaces them). */
export function composeMutators<S extends object, P extends object>(
  mutators: ReadonlyArray<DocMutator<S, P>>,
): DocMutator<S, P> {
  return (current) => {
    let state: S | null = current;
    let acc: P | null = null;
    for (const m of mutators) {
      const patch = m(state);
      if (!patch) continue;
      acc = { ...(acc ?? {}), ...patch } as P;
      state = { ...(state ?? {}), ...patch } as unknown as S;
    }
    return acc;
  };
}

export interface DocWriteQueueDeps<S, P> {
  /** Run ONE transaction: read fresh, apply the mutator, write the patch. Throws on failure. */
  transact(apply: DocMutator<S, P>): Promise<void>;
  /** Degraded write when the transaction cannot land: apply against the best local state and merge-write. */
  fallback(apply: DocMutator<S, P>): Promise<void>;
  /** True for transaction contention (failed-precondition "stored version … base version", aborted). */
  isContention(err: unknown): boolean;
  sleep?(ms: number): Promise<void>;
  /** Extra batch retries on contention after the SDK's own five attempts (default 2). */
  maxContentionRetries?: number;
  /** First backoff in ms (default 250); doubles each retry, ±50% jitter. */
  baseDelayMs?: number;
  random?: () => number;
  /** Called with errors that were swallowed (the fallback failed too). */
  onError?(err: unknown): void;
  /** Called once per batch that degraded to the fallback (diagnostics/tests). */
  onFallback?(cause: unknown): void;
}

export interface DocWriteQueue<S, P> {
  /** Queue a mutator; resolves true once its batch landed, false if it could not be written at all. */
  enqueue(mutator: DocMutator<S, P>): Promise<boolean>;
  /** Number of mutators waiting for the next batch (not counting the one in flight). */
  readonly pending: number;
  readonly busy: boolean;
}

interface Waiting<S, P> { m: DocMutator<S, P>; resolve: (ok: boolean) => void }

export function createDocWriteQueue<S extends object, P extends object>(
  deps: DocWriteQueueDeps<S, P>,
): DocWriteQueue<S, P> {
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>(r => setTimeout(r, ms)));
  const maxRetries = deps.maxContentionRetries ?? 2;
  const base = deps.baseDelayMs ?? 250;
  const random = deps.random ?? Math.random;
  let queue: Array<Waiting<S, P>> = [];
  let running = false;

  async function drain(): Promise<void> {
    running = true;
    try {
      while (queue.length > 0) {
        let batch = queue;
        queue = [];
        let attempt = 0;
        let ok = false;
        for (;;) {
          const apply = composeMutators<S, P>(batch.map(w => w.m));
          try {
            await deps.transact(apply);
            ok = true;
            break;
          } catch (err) {
            if (deps.isContention(err) && attempt < maxRetries) {
              const delay = base * 2 ** attempt * (0.5 + random());
              attempt += 1;
              await sleep(delay);
              // Fold in whatever queued during the wait — one transaction carries it all.
              if (queue.length > 0) { batch = batch.concat(queue); queue = []; }
              continue;
            }
            deps.onFallback?.(err);
            try {
              await deps.fallback(apply);
              ok = true;
            } catch (err2) {
              deps.onError?.(err2);
            }
            break;
          }
        }
        for (const w of batch) w.resolve(ok);
      }
    } finally {
      running = false;
    }
  }

  return {
    enqueue(m) {
      return new Promise<boolean>((resolve) => {
        queue.push({ m, resolve });
        // Start on a microtask so a synchronous burst (a watcher looping over combatants) is one batch.
        if (!running) { running = true; queueMicrotask(() => { void drain(); }); }
      });
    },
    get pending() { return queue.length; },
    get busy() { return running; },
  };
}

/** Firestore's contention codes: a transaction whose read version moved under it. */
export function isFirestoreContention(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown } | null;
  const code = typeof e?.code === 'string' ? e.code : '';
  if (code === 'aborted' || code === 'failed-precondition') return true;
  const msg = typeof e?.message === 'string' ? e.message : '';
  return /required base version|contention/i.test(msg);
}
