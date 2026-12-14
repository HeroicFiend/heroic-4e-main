/**
 * 0.8.351 (lane O-CONJ-C — owed from O-CONJ-A: "standing up and other provoking actions beyond moves and ranged/area
 * attacks are not watched"): the acts a CARD makes provoke.
 *
 * The rules provoke on two things only (RC, Opportunity Attacks: leaving a threatened square without shifting, and a
 * ranged or an area attack). Every other provocation is printed on a card and lasts on its clock — the `provokes`
 * condition (readers/provokesWhen-1105.ts):
 *   "Until the end of your next turn, the target provokes opportunity attacks whenever it stands up." (Conquering Blow,
 *     Keep It Down, Sundered Bravery, Demand Obedience)
 *   "… the target provokes opportunity attacks from you when it shifts." (Weapon Master's Strike, Vertigo, Ponderous Strike)
 *   "… whenever the target shifts or makes an attack that does not include you as a target, it provokes an opportunity
 *     attack from you." (Warning Strike, Divine Retribution)
 *   "… the target provokes opportunity attacks from your allies whenever it attacks." (Disabling Missile)
 *
 * The act provokes from the creatures the condition names ('any' = every enemy, as the rules' own provocations do) and
 * the opportunity attack is then judged exactly as any other: reach over the square the creature stands in, height,
 * sight, the taker's own opportunity action (`threatReason` / `opportunityAttackReason`, why 'act'). A shift provokes as
 * a move does (from the square it leaves, why 'move'), so Combat Superiority stops it. Fire Hawk's "takes any action
 * that can provoke" answers the same provocation (`provokeOpportunityAttacks` adds the follow-up takers).
 */
import type { Cell, Combatant, CombatantId, ConditionInstance, ProvokeAct } from '../types.js';
import { extraActProvokedIds, provokesAdmits1106, spendOnceProvokes } from './provokingActs1106.js';
import type { Ctx } from './ctx.js';

/** Does this condition instance admit `taker` as one the act provokes? */
function fromAdmits(ctx: Ctx, inst: ConditionInstance, taker: Combatant): boolean {
  const from = inst.data?.provokes?.from ?? 'any';
  if (from === 'any') return true;
  const src = inst.sourceId ? ctx.maybe(inst.sourceId) : null;
  if (!src) return false;
  if (from === 'source') return taker.id === src.id;
  if (from === 'sourceAllies') return taker.side === src.side && taker.id !== src.id;
  return taker.side === src.side;
}

/**
 * The creatures `mover`'s act provokes by the `provokes` conditions it carries — empty when none applies. `acts` is
 * what the creature is doing (an attack names every act it counts as: 'attack', 'meleeAttack' or 'closeAttack', and
 * 'attackNotSource'); `targetIds` are the attack's targets ("an attack that does not include you as a target").
 */
export function actProvokedIds(ctx: Ctx, mover: Combatant, acts: readonly ProvokeAct[], targetIds: readonly CombatantId[] = [], to?: Cell | null): CombatantId[] {
  const out = new Set<CombatantId>();
  for (const inst of mover.conditions) {
    if (inst.kind !== 'provokes') continue;
    // 0.8.353 (O-MOVE-HEADS — Thug's Trick): a condition about the creatures its HOLDER flanks never makes the holder provoke.
    if (inst.data?.provokes?.holder) continue;
    const named = (inst.data?.provokes?.acts ?? []).filter(a => acts.includes(a));
    if (!named.length) continue;
    // "an attack that does not include you as a target": an attack that targets the condition's source is not one.
    // 0.8.353 (Bond of Foresight: "When the target hits or misses you"): an attack that DOES include the source.
    const live = named.filter(a => (a !== 'attackNotSource' || !inst.sourceId || !targetIds.includes(inst.sourceId))
      && (a !== 'attackSource' || (!!inst.sourceId && targetIds.includes(inst.sourceId))));
    if (!live.length) continue;
    for (const c of ctx.living()) {
      if (c.id === mover.id || c.side === mover.side || c.kind === 'object') continue;
      // 0.8.353: "from an ally of your choice", "from adjacent blackstar prowlers", "if you are adjacent" (provokingActs1106.ts).
      const admits = provokesAdmits1106(ctx, inst, mover, c);
      if (admits ?? fromAdmits(ctx, inst, c)) out.add(c.id);
    }
  }
  // 0.8.353: what other creatures, zones and traits make provoke (Thug's Trick, Realm of Battle, Fanatical Aura, Swarming
  // Wretches); and "the first time it stands up" ends as it stands.
  for (const id of extraActProvokedIds(ctx, mover, acts, to)) out.add(id);
  if (acts.includes('standUp')) spendOnceProvokes(ctx, mover, acts);
  return [...out];
}

/** The acts an attack of this kind counts as (for `actProvokedIds`). */
export function attackActs(kind: 'melee' | 'ranged' | 'close' | 'area' | null | undefined): ProvokeAct[] {
  const acts: ProvokeAct[] = ['attack', 'attackNotSource', 'attackSource'];
  if (kind === 'melee') acts.push('meleeAttack');
  if (kind === 'close') acts.push('closeAttack');
  return acts;
}

/** The words a log line and a seat's window use for the act. */
export function provokeActWords(act: ProvokeAct | undefined): string {
  switch (act) {
    case 'standUp': return 'stands up';
    case 'shift': return 'shifts';
    case 'meleeAttack': return 'makes a melee attack';
    case 'closeAttack': return 'makes a close attack';
    case 'attackNotSource': case 'attack': case 'attackSource': return 'attacks';
    case 'teleport': return 'teleports';
    default: return 'acts';
  }
}
