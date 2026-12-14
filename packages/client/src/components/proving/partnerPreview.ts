/**
 * partnerPreview — the co-op seat's exact previews (Session F).
 *
 * A seat without the lease has no local engine, so before this its Target
 * panel guessed legal targets by range and side and showed cards with no
 * attack breakdown ("Preview is approximate — the engine decides on the
 * roll."). A seat now asks the host for the real answer: it writes a
 * *preview intent* (`intents/{autoId}.preview = <Attack | AttackObject>`),
 * the host runs `propose()` on its own state and stamps the same doc with
 * the `Legality` as JSON, and the panel swaps the guess for the engine's
 * own terms, badges and conditionals.
 *
 * Everything in this file is pure — no Firestore, no Vue — so the parts
 * that must be right (the cache key, what the party may see, the cache
 * eviction) are unit-tested in `tests/unit/partner-preview.test.ts`.
 *
 * The redaction is the important one. A `Legality` from `propose()` carries
 * `perTarget[].defenseValue` and `hitOn` for EVERY target; PLAYER-EXPERIENCE
 * §19 forbids an enemy's defense number anywhere, and §9 allows "hits on N+"
 * for own-side targets only. `redactLegalityForParty` drops both fields for
 * enemy targets before the host stamps them, mirroring exactly what the
 * host's own `provingTargetModel` keeps for itself.
 */

import type { Command, Legality, PerTargetPreview } from '@heroic4e/shared/combat/types.js';

/** Cards we will ask the host about per change (the panel's own cap is the
 *  power's target count; this bounds the intent traffic regardless). */
export const PREVIEW_TARGET_LIMIT = 4;

/** Signatures kept before the oldest is evicted. */
export const PREVIEW_CACHE_LIMIT = 24;

export interface PreviewSignatureInput {
  powerId: string;
  /** Creature targets (order does not matter — the key sorts them). */
  targetIds?: readonly string[];
  /** An object target (the Ward-stone) instead of creatures. */
  objectId?: string | null;
  /** The player's Auto/On/Off choices — a different answer per combination. */
  manualOverrides?: Readonly<Record<string, 'on' | 'off'>>;
  /** The table moves: a preview is only true for one round and one turn. */
  round: number;
  turnId: string | null;
}

/**
 * The cache key. Round and turn are in it because a preview is a statement
 * about *now*: combat advantage, cover and marks all change when the turn
 * does, so a key without them would serve yesterday's numbers.
 */
export function previewSignature(input: PreviewSignatureInput): string {
  const targets = [...(input.targetIds ?? [])].sort().join(',');
  const overrides = input.manualOverrides ?? {};
  const keys = Object.keys(overrides).sort();
  // Stable regardless of insertion order — JSON.stringify follows insertion.
  const ov = keys.length ? keys.map(k => `${k}=${overrides[k]}`).join(';') : '';
  return [
    input.powerId,
    targets,
    input.objectId ?? '',
    ov,
    String(input.round),
    input.turnId ?? '',
  ].join('|');
}

/** The signature for a preview command, or null for a command we never preview. */
export function previewSignatureForCommand(
  cmd: Command,
  round: number,
  turnId: string | null,
): string | null {
  if (cmd.type === 'Attack') {
    return previewSignature({
      powerId: cmd.powerId,
      targetIds: cmd.targetIds ?? [],
      manualOverrides: cmd.options?.manualOverrides,
      round,
      turnId,
    });
  }
  if (cmd.type === 'AttackObject') {
    return previewSignature({ powerId: cmd.powerId, objectId: cmd.objectId, round, turnId });
  }
  // 0.8.353 (U-VERIFY-DELVE, O-CONJ-D's "not driven" line): an attack on an enemy's conjuration (Intellect Prism). With
  // no key the seat without the lease never asked the host, and its Targets card had no roll preview and no "N hit
  // points left · your hit: about …" line — only the host's own seat had them. Keyed apart from an object of the same id.
  if (cmd.type === 'AttackConjuration') {
    return previewSignature({ powerId: cmd.powerId, objectId: `conjuration:${cmd.conjurationId}`, round, turnId });
  }
  return null;
}

/**
 * Strip what the party may not see before the host publishes a preview.
 *
 * `isOwnSide(targetId)` answers "is this one of ours?" — own-side targets
 * keep their defense and "hits on N+"; everything else loses both. Nothing
 * else in a `Legality` is spoiler-bearing: the terms are the attacker's own
 * bonus, the badges are cover/concealment/CA the player can see on the map.
 */
export function redactLegalityForParty(
  leg: Legality,
  isOwnSide: (targetId: string) => boolean,
): Legality {
  const per = leg.preview?.perTarget;
  if (!per || per.length === 0) return leg;
  let changed = false;
  const next: PerTargetPreview[] = per.map((p) => {
    if (isOwnSide(p.targetId)) return p;
    if (p.defenseValue == null && p.hitOn == null) return p;
    changed = true;
    const { defenseValue: _d, hitOn: _h, ...rest } = p;
    return rest;
  });
  if (!changed) return leg;
  return { ...leg, preview: { ...leg.preview, perTarget: next } };
}

/**
 * Write one answer into the cache, returning a NEW map (Vue only sees a
 * replaced ref). Insertion order is the recency order, so the oldest
 * signature is the one evicted once the map is over the limit.
 */
export function putPreview(
  cache: ReadonlyMap<string, Legality | null>,
  signature: string,
  value: Legality | null,
  limit = PREVIEW_CACHE_LIMIT,
): Map<string, Legality | null> {
  const next = new Map(cache);
  next.delete(signature);
  next.set(signature, value);
  while (next.size > Math.max(1, limit)) {
    const oldest = next.keys().next().value;
    if (oldest === undefined) break;
    next.delete(oldest);
  }
  return next;
}
