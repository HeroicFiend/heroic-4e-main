/**
 * 0.8.367 (lane S) — the summoning rules the engine did not hold yet, in one place. The printed rule (Rules Compendium
 * p.120-121, PHB2 p.221, PHB3 p.218 — the site's glossary entry "Summoning"):
 *
 *  - "The summoned creature has no actions of its own; the summoner spends actions to command it mentally. The summoner
 *    can do so only if he or she has line of effect to the creature."              → `summonCommandReason`
 *  - "If a summoned creature's description lacks a command for it to move, the summoner can take a minor action to
 *    command it to take one of the following actions, if it is physically capable of taking that action: crawl, escape,
 *    run, stand up, shift, squeeze, or walk." and "If a command is a minor action, it can be given only once per
 *    round."                                                                          → `summonMoveCommand`
 *  - "When the summoned creature drops to 0 hit points, it is destroyed, and the summoner loses a healing surge. If the
 *    summoner has no healing surges left, the summoner instead takes damage equal to half his or her bloodied
 *    value."                                                                          → `summonDropDamage`
 *  - "The summoned creature lasts until the summoner takes a minor action to dismiss it or until the end of the
 *    encounter."                                                                      → `endSummonsWithTheFight`
 *
 * Everything else a summon is (its hit points, defenses, the commands paid from the summoner's budget, the Intrinsic
 * Nature, the Symbiosis, the minor-action dismissal) was already the engine's (effects.ts `case 'summon'`, S7).
 */
import type { Combatant, EncounterState, PowerDef, TriggerDef } from '../types.js';
import type { Ctx } from './ctx.js';
import { buildTerrain, hasLineOfEffect } from '../geometry.js';
import { placementSquareReasons } from './conjurePlacement.js';
import type { Cell } from '../types.js';

/** A creature a summoning power made (the summons of older records carry `companion.kind === 'summon'` too). */
export function isSummoned(c: Combatant | null | undefined): boolean {
  return !!c && !!c.ownerId && c.companion?.kind === 'summon';
}

/**
 * The name a person reads for an owned creature: a summon's own name, in the card's capitalisation ("Obedient
 * Servant"); a companion's label. `companion.label` stays the card's lower-case noun, for the grammar to match.
 */
export function shownCreatureName(c: Combatant): string {
  return c.companion?.kind === 'summon' ? c.name : (c.companion?.label ?? c.name);
}

/** Why the summoner cannot command this summon now (no line of effect to it), or null. Only a summon is judged. */
export function summonCommandReason(state: EncounterState, c: Combatant): string | null {
  if (!isSummoned(c)) return null;
  const owner = state.combatants[c.ownerId!];
  if (!owner || owner.status.dead || owner.status.removed) return null;
  const t = buildTerrain(state.battlefield, state.zones);
  const from = owner.pos;
  const ok = hasLineOfEffect(t, { x: from.x, y: from.y }, c.pos, c.sizeCells);
  return ok ? null : `${owner.name} has no line of effect to ${shownCreatureName(c)} and cannot command it`;
}

/**
 * The summon's move, when its card prints no command to move it: a MINOR action of the summoner's, once per round
 * (`moveCommandRound` on the creature). Null when the mover is not such a summon (its move is priced as before).
 */
export function summonMoveCommand(state: EncounterState, mover: Combatant): { need: 'minor'; usedThisRound: boolean } | null {
  if (!isSummoned(mover) || state.phase !== 'combat') return null;
  if (hasOwnMoveCommand(mover)) return null;
  return { need: 'minor', usedThisRound: mover.companion?.moveCommandRound === state.round };
}

/** The card gives the creature a command that moves it ("Move Action: The hand moves up to 5 squares", "The relentless
 *  harrier shifts 2 squares" on its attack does not count: that is the attack's rider). */
function hasOwnMoveCommand(c: Combatant): boolean {
  return c.powers.some(p => p.def.kind !== 'attack' && p.def.action === 'move');
}

/** Stamp the round the summoner spent its minor action moving the summon. */
export function noteSummonMoveCommand(state: EncounterState, mover: Combatant): void {
  if (mover.companion) mover.companion.moveCommandRound = state.round;
}

/** "the summoner instead takes damage equal to half his or her bloodied value". */
export function summonDropDamage(owner: Combatant): number {
  return Math.floor(owner.bloodiedValue / 2);
}

/**
 * A summon's response to its own drop that needs nothing from its seat — "When the flameheart defender drops to 0 hit
 * points, it must make the following attack: Close burst 2; targets each creature in burst" — is made by the engine
 * even though the creature is a seat's (a seat has no square to pick and no target to choose).
 */
export function summonDropResponseNeedsNoSeat(owner: Combatant, trigger: TriggerDef): boolean {
  if (!isSummoned(owner) || trigger.when !== 'drops' || trigger.actionCost !== 'none') return false;
  const p: PowerDef | undefined = trigger.then.power;
  if (!p) return false;
  return p.area.kind === 'closeBurst' && p.targets.count === 'each';
}

/** "until the end of the encounter": every summoned creature leaves when the fight ends. */
export function endSummonsWithTheFight(ctx: Ctx): void {
  for (const c of Object.values(ctx.s.combatants)) {
    if (!isSummoned(c) || c.status.dead || c.status.removed) continue;
    c.status.removed = true;
    ctx.emit({ type: 'CombatantRemoved', combatantId: c.id, reason: 'encounter ended' });
  }
}

/** "The summoned creature appears in an unoccupied square within range": the square the seat picked (the use's
 *  `origin`) is judged like a conjuration's — within the card's range, unoccupied, seen, line of effect. A use with no
 *  square named keeps the old fallback (the nearest open square beside the summoner). */
export function summonPlacementReasons(ctx: Ctx, actor: Combatant, power: PowerDef, origin: Cell | undefined): string[] {
  if (!origin) return [];
  const out: string[] = [];
  for (const e of [...(power.before ?? []), ...power.effect]) {
    if (e.kind !== 'summon' || !e.placement) continue;
    for (const r of placementSquareReasons(ctx, actor, origin, e.placement.range)) {
      const why = `${power.name}: ${r.replace('conjuration origin', `the ${e.label}'s square`)}`;
      if (!out.includes(why)) out.push(why);
    }
    break;
  }
  return out;
}
