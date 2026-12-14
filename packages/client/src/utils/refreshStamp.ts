/**
 * 0.8.351 (B-RULES2, owed 27): re-derive an OUTDATED saved stamp (utils/stampVersion) where the builder store is not
 * loaded — the campaign table's player seat. Runs the same headless derivation the delve seat runs at Start
 * (utils/deriveCharacterSnapshot) and, for the character's OWNER only, writes the fresh stamp back (`cachedStats`
 * only). Bounded: when the derivation outlasts `timeoutMs` the caller goes on with the saved stamp and the write still
 * lands when the derivation finishes (the next load reads it).
 */
import { stampIsOutdated } from './stampVersion.js';

export interface StampedCharacter {
  id: string;
  ownerUid?: string | null;
  payload?: unknown;
  cachedStats?: unknown;
}

export interface RefreshStampDeps {
  derive?: (payload: Record<string, unknown>) => Promise<{ status: 'resolved'; stamp: unknown } | { status: 'unresolved' }>;
  write?: (charId: string, stamp: Record<string, unknown>) => Promise<void>;
  current?: string | null;
}

/** The fresh stamp when the saved one is outdated and the viewer owns the character and it derived in time; else null. */
export async function refreshedStampFor(
  char: StampedCharacter | null | undefined,
  viewerUid: string | null | undefined,
  opts: { timeoutMs?: number } & RefreshStampDeps = {},
): Promise<Record<string, unknown> | null> {
  if (!char?.id || !char.payload || typeof char.payload !== 'object') return null;
  if (!viewerUid || !char.ownerUid || char.ownerUid !== viewerUid) return null;
  if (!stampIsOutdated(char.cachedStats, opts.current === undefined ? undefined : opts.current)) return null;
  const derive = opts.derive ?? (async (payload: Record<string, unknown>) => {
    const { deriveCharacterSnapshot } = await import('./deriveCharacterSnapshot.js');
    return deriveCharacterSnapshot(payload) as Promise<{ status: 'resolved'; stamp: unknown } | { status: 'unresolved' }>;
  });
  const write = opts.write ?? (async (charId: string, stamp: Record<string, unknown>) => {
    const { refreshCharacterStamp } = await import('../firebase.js');
    await refreshCharacterStamp(charId, stamp as unknown as import('../firebase.js').CachedCharacterStats);
  });
  const work = (async () => {
    const r = await derive(char.payload as Record<string, unknown>);
    if (r.status !== 'resolved' || !r.stamp || typeof r.stamp !== 'object') return null;
    const stamp = r.stamp as Record<string, unknown>;
    try { await write(char.id, stamp); } catch (e) { console.warn('[stamp] re-derived but could not write back:', e); }
    return stamp;
  })().catch((e) => { console.warn('[stamp] re-derivation failed — keeping the saved numbers:', e); return null; });
  const timeoutMs = opts.timeoutMs ?? 8000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>(r => { timer = setTimeout(() => r(null), timeoutMs); });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
