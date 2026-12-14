/**
 * 0.8.353 (lane V-PERM-C, plan decision 7): "can spend a healing surge" for a character the DMs run, to every DM of the
 * table.
 *
 * V-CTABLE's heal clause "the target can spend a healing surge" (Inspiring Word on a character) sent a 'surge' prompt to
 * the token's `ownerId || campaign.dmUid`. For a character the owner or a co-DM runs that is one DM's uid, so a co-DM
 * running the table alone never saw it, and the "Spend surge" button on a DM's screen spent from the DM's own drawer
 * character, not the one the prompt was for. The prompt now goes to TABLE_DMS in the shape firestore.rules accepts
 * (`validSurgeSpendRelay`, "0.8.353 (V-PERM-C)"): the token it is for and the extra hit points. Any DM tab shows it as a
 * choice; Spend claims it in the same transaction as the character's live-doc write (claimVttPromptWithLivePatch), so a
 * tab the rules refuse leaves it for one they allow, and two DM tabs never both spend it.
 */
import { TABLE_DMS, RELAY_LIMITS } from './tableRelay.js';

/** Every key a surge prompt to the table's DMs carries (firestore.rules `validSurgeSpendRelay`). */
export const SURGE_RELAY_KEYS: readonly string[] = ['kind', 'toUid', 'fromUid', 'fromName', 'label', 'tokenId', 'createdAt', 'amount'];
/** The rules' bound on the extra hit points. */
export const SURGE_RELAY_MAX_EXTRA = 999;

export interface SurgeRelayBody {
  kind: 'surge'; toUid: string; fromUid: string; fromName: string; label: string; tokenId: string; amount: number;
}

const clip = (s: string, n: number): string => (s.length > n ? s.slice(0, n) : s);

/** The 'surge' prompt to every DM of the table — only the keys the rules accept, every bound held. */
export function surgeSpendRelay(b: {
  fromUid: string; fromName: string; tokenId: string; tokenName: string; extra: number; source: string;
}): SurgeRelayBody {
  const amount = Math.max(0, Math.min(SURGE_RELAY_MAX_EXTRA, Math.floor(Number.isFinite(b.extra) ? b.extra : 0)));
  return {
    kind: 'surge', toUid: TABLE_DMS, fromUid: b.fromUid, fromName: clip(b.fromName || 'Player', RELAY_LIMITS.name),
    label: clip(`${b.source}: ${b.tokenName} can spend a healing surge${amount ? ` (+${amount} HP)` : ''}`, RELAY_LIMITS.label),
    tokenId: b.tokenId, amount,
  };
}

/** The keys on a body that the rules would refuse (empty = acceptable shape). */
export function surgeRelayKeysRefused(body: Record<string, unknown>): string[] {
  if (body.kind !== 'surge') return Object.keys(body);
  return Object.keys(body).filter(k => !SURGE_RELAY_KEYS.includes(k));
}

/**
 * The live-doc patch for one healing surge spent (useTokenEffects.spendSurge's arithmetic): the surge value plus the
 * extra, capped at max, from 0 when below; dying ends, bloodied ends above half; one more surge used. `null` when there
 * is no surge left to spend (the claim still takes the prompt — the DM is told).
 */
export function spendSurgeLivePatch(
  v: { currentHp?: unknown; maxHp?: unknown; surgesUsed?: unknown; maxSurges?: unknown; surgeValue?: unknown; conditions?: unknown },
  extra: number,
): { patch: { currentHp: number; surgesUsed: number; conditions: string[] }; healed: number } | null {
  const maxSurges = typeof v.maxSurges === 'number' ? v.maxSurges : 0;
  const used = typeof v.surgesUsed === 'number' ? v.surgesUsed : 0;
  if (maxSurges > 0 && used >= maxSurges) return null;
  const maxHp = typeof v.maxHp === 'number' && v.maxHp > 0 ? v.maxHp : 1;
  const value = typeof v.surgeValue === 'number' ? v.surgeValue : Math.floor(maxHp / 4);
  const from = Math.max(0, typeof v.currentHp === 'number' ? v.currentHp : 0);
  const newHp = Math.min(maxHp, from + value + Math.max(0, Math.floor(extra || 0)));
  const conds = Array.isArray(v.conditions) ? (v.conditions as unknown[]).filter((c): c is string => typeof c === 'string') : [];
  const conditions = conds.filter(c => c !== 'dying' && (c !== 'bloodied' || newHp <= Math.floor(maxHp / 2)));
  return { patch: { currentHp: newHp, surgesUsed: used + 1, conditions }, healed: newHp - from };
}
