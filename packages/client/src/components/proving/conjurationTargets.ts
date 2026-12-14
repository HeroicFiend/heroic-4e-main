/**
 * 0.8.351 (lane O-CONJ-B — owed from O-CONJ-A: "a player seat has no button to attack an enemy's conjuration"): an enemy's
 * conjuration that can be attacked (a hostile spirit companion, a fragment, a prism, a keybearer) is a target the seat
 * can pick like a creature or the Ward-stone. Its map token (`conjurationTokenId`) is tapped; the Targets panel shows it
 * with the engine's legality for `AttackConjuration`; the roll sends that command (the engine applies combat advantage
 * and cover, `conjurationAttackTerms`). Pure: VttPage reads these.
 */
import type { Command, CombatantId, PerTargetPreview, PlayerView } from '@heroic4e/shared/combat/types.js';
import { conjurationTokenId } from '../../utils/seatVisibility.js';
import type { ActorConditionChip, TargetCard, TargetPreviewModel } from './engineUi.js';

export interface ConjurationTarget { tokenId: string; conjurationId: string; label: string; ownerId: CombatantId }

/** The conjurations this attacker may pick as a target: attackable, and owned by a creature of another side. */
export function attackableConjurationTargets(view: Pick<PlayerView, 'combatants' | 'conjurations'>, attackerId: CombatantId): ConjurationTarget[] {
  const me = view.combatants.find(c => c.id === attackerId);
  if (!me) return [];
  const out: ConjurationTarget[] = [];
  for (const cj of view.conjurations ?? []) {
    if (!cj.attackable || !cj.cells.length) continue;
    const owner = view.combatants.find(c => c.id === cj.ownerId);
    if (owner && owner.side === me.side) continue;
    out.push({ tokenId: conjurationTokenId(cj.id), conjurationId: cj.id, label: cj.label, ownerId: cj.ownerId });
  }
  return out;
}

/** The command a roll at the conjuration sends. */
export function conjurationAttackCommand(actorId: CombatantId, powerId: string, target: ConjurationTarget): Extract<Command, { type: 'AttackConjuration' }> {
  return { type: 'AttackConjuration', actorId, powerId, conjurationId: target.conjurationId };
}

/** The Targets panel's card for it: the engine's yes or no, no creature numbers (a conjuration has no wound state).
 *  0.8.353 (O-CONJ-D): with the engine's roll preview (the attacker's bonuses, combat advantage, cover, concealment, the
 *  defense stays hidden, as an enemy creature's does) and a line saying what a blow does to it and about how much this hit deals. */
export function conjurationTargetCard(target: ConjurationTarget, legality: { legal: boolean; reasons: string[]; preview?: { perTarget?: PerTargetPreview[] } } | null): TargetCard {
  const p = legality?.legal ? legality.preview?.perTarget?.[0] ?? null : null;
  const preview: TargetPreviewModel | null = p ? {
    attackBonus: p.attackBonus, terms: p.terms, vs: p.vs, cover: p.cover, concealment: p.concealment, ca: p.ca, caReasons: p.caReasons,
    // An enemy's defenses stay hidden, as on a creature card (no defense value, no "hits on").
    conditionals: p.conditionals,
  } : null;
  return {
    id: target.tokenId, name: target.label, side: 'enemy', wound: 'healthy', markedBy: null, designations: [],
    conditions: ['conjuration'], preview,
    legal: !legality || legality.legal, whyNot: legality && !legality.legal ? (legality.reasons[0] ?? null) : null,
    conjurationNote: p?.conjurationNote ?? null,
  };
}

/** 0.8.351 (O-CONJ-B — Call Forth the Seven Keys): a chip per conjuration of mine the view says I can expend now, its
 *  control "Expend" (a free action on my turn; the engine then asks which benefit). The chip's id is `expend:<id>`. */
export function conjurationExpendChips(view: Pick<PlayerView, 'conjurations'>, meId: CombatantId): ActorConditionChip[] {
  return (view.conjurations ?? []).filter(cj => cj.ownerId === meId && cj.canExpend).map(cj => ({
    id: `expend:${cj.id}`, kind: 'conjuration', label: cj.label, durationLabel: '', sourceName: null, tone: 'good' as const,
    canEnd: 'free' as const, endTitle: `Expend ${cj.label} for a benefit (free action)`, endLabel: 'Expend',
  }));
}
