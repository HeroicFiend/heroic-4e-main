/**
 * Client-side payload migrations — the infrastructure form of "heal on
 * load, never ask": when an engine fix changes what a character payload
 * should look like, old saves upgrade themselves the next time they load,
 * and the fix is a numbered ten-line migration instead of a scattered
 * special case. Mirrors the DB migration discipline (guarded, idempotent).
 *
 * Rules:
 *  - Synchronous shape fixes only. Async enrichment (API lookups) stays in
 *    the store's background heals (healEquipmentRows) — those run every
 *    load and must be idempotent on their own.
 *  - `apply` returns true when it changed something (for logging).
 *  - Bump PAYLOAD_REV when adding a migration; the save path records it.
 */

export const PAYLOAD_REV = 1;

interface PayloadMigration {
  rev: number;
  describe: string;
  apply(p: Record<string, any>): boolean;
}

const MIGRATIONS: PayloadMigration[] = [
  {
    rev: 1,
    describe: 'hybrid halves stored as classInternalId (pre-v0.6.129 imports) → synthetic Hybrid class + resolved choice',
    apply(p) {
      const id = p.classInternalId;
      if (typeof id !== 'string' || !/^ID_[A-Z]+_HYBRID_CLASS_/.test(id)) return false;
      p.resolvedChoices = p.resolvedChoices ?? {};
      const slot0 = 'Hybrid Class:ID_INTERNAL_CLASS_HYBRID:0';
      if (!p.resolvedChoices[slot0]) p.resolvedChoices[slot0] = id;
      p.classInternalId = 'ID_INTERNAL_CLASS_HYBRID';
      // The file never carried the second half for these saves — the Class
      // step prompts for it, which is the best truth available.
      return true;
    },
  },
];

/** Run all migrations newer than the payload's recorded revision.
 *  Mutates and returns the payload; `applied` lists what fired. */
export function migratePayload(p: Record<string, any>): { payload: Record<string, any>; applied: number[] } {
  const rev = typeof p.payloadRev === 'number' ? p.payloadRev : 0;
  const applied: number[] = [];
  for (const m of MIGRATIONS) {
    if (m.rev <= rev) continue;
    try {
      if (m.apply(p)) applied.push(m.rev);
    } catch { /* a migration must never brick a load */ }
  }
  p.payloadRev = PAYLOAD_REV;
  return { payload: p, applied };
}
