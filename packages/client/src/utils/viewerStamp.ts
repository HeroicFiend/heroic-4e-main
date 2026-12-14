/**
 * 0.8.351 (B-RULES3, B-RULES2's leftover): an outdated saved stamp re-derived IN MEMORY for anyone who reads it.
 *
 * B-RULES2 made the owner's load re-derive an outdated stamp (utils/stampVersion) and write it back. Everyone else — a
 * DM's table reading a player token's defenses, the campaign's party panel, another player's seat — kept the saved
 * numbers until the owner opened the character once (their client cannot write someone else's character). Now a reader
 * runs the same headless derivation the delve seat runs (utils/deriveCharacterSnapshot) and shows its numbers. It never
 * writes: the doc keeps its stamp until the owner's load (or a save) refreshes it.
 *
 * Only a derivation that resolved WITH its equipment data counts — `resolved` with no enrichment warnings (the
 * derivation drains every equipment-details read first). Anything less (unresolved, a warning, a timeout, an error)
 * leaves the saved stamp on display: a stamp derived without the armor's rows would be worse than an old one.
 *
 * One derivation per character version (id + updatedAt + the saved stamp's version), shared by every reader on the
 * page, and at most two at a time — a DM's table with six player tokens does not start six builders at once.
 */
import { stampIsOutdated } from './stampVersion.js';

export interface ViewedCharacter {
  id: string;
  payload?: unknown;
  cachedStats?: unknown;
  updatedAt?: unknown;
}

type Derive = (payload: Record<string, unknown>) => Promise<{ status: string; stamp?: unknown; warnings?: unknown[] }>;

export interface ViewerStampDeps {
  derive?: Derive;
  current?: string | null;
  /** Wait at most this long; the derivation goes on and the next read gets it (default: no limit). */
  timeoutMs?: number;
}

const cache = new Map<string, Promise<Record<string, unknown> | null>>();
const MAX_PARALLEL = 2;
let running = 0;
const queue: Array<() => void> = [];

function slot(): Promise<() => void> {
  return new Promise(resolve => {
    const take = () => { running++; resolve(() => { running--; queue.shift()?.(); }); };
    if (running < MAX_PARALLEL) take(); else queue.push(take);
  });
}

function versionKey(char: ViewedCharacter): string {
  const u = char.updatedAt as { toMillis?: () => number; seconds?: number } | string | number | null | undefined;
  const at = u && typeof u === 'object'
    ? (typeof u.toMillis === 'function' ? u.toMillis() : u.seconds ?? '')
    : (u ?? '');
  const sv = (char.cachedStats as { stampVersion?: unknown } | null | undefined)?.stampVersion ?? 'none';
  return `${char.id}|${String(at)}|${String(sv)}`;
}

const defaultDerive: Derive = async (payload) => {
  const { deriveCharacterSnapshot } = await import('./deriveCharacterSnapshot.js');
  return deriveCharacterSnapshot(payload) as Promise<{ status: string; stamp?: unknown; warnings?: unknown[] }>;
};

/**
 * The stamp to SHOW for this character: a fresh in-memory derivation when the saved one is outdated and the derivation
 * resolved with its equipment data; null when the saved stamp is current (or has none), or the derivation fell short —
 * the caller keeps the saved stamp. Never writes.
 */
export async function displayStampFor(char: ViewedCharacter | null | undefined, opts: ViewerStampDeps = {}): Promise<Record<string, unknown> | null> {
  if (!char?.id || !char.payload || typeof char.payload !== 'object') return null;
  if (!stampIsOutdated(char.cachedStats, opts.current === undefined ? undefined : opts.current)) return null;
  const key = versionKey(char);
  let work = cache.get(key);
  if (!work) {
    const derive = opts.derive ?? defaultDerive;
    work = (async () => {
      const release = await slot();
      try {
        const r = await derive(char.payload as Record<string, unknown>);
        if (r.status !== 'resolved' || !r.stamp || typeof r.stamp !== 'object') return null;
        if (Array.isArray(r.warnings) && r.warnings.length) return null;
        return r.stamp as Record<string, unknown>;
      } finally { release(); }
    })().catch((e) => { console.warn('[stamp] could not re-derive for display — showing the saved numbers:', e); return null; });
    cache.set(key, work);
  }
  if (!opts.timeoutMs) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>(r => { timer = setTimeout(() => r(null), opts.timeoutMs); });
  try { return await Promise.race([work, timeout]); } finally { clearTimeout(timer); }
}

/** Test seam: forget every cached derivation. */
export function clearDisplayStamps(): void { cache.clear(); }
