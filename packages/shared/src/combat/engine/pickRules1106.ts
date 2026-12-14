/**
 * 0.8.353 — lane T-WARLORD-C (the T-WARLORD-A / T-WARLORD-B owed list; a user's RiQCbVmK Opening Shove, MAkn8kda
 * Battlefront Shift, qRiU1Oyo Fearless Rescue).
 *
 * 1. PICK RULES (`Effect.pickRules`, types.ts `PickRules`). A card that limits WHICH creature its subject may be beyond side
 *    and distance — "one ally YOU CAN SEE" (Opening Shove, Leader's Instincts, Battle Flow …), "each ally THAT CAN SEE AND
 *    HEAR YOU" (War Dance), "you or one ally IN BURST" (Battlefront Shift — line of effect, as a burst's squares have it),
 *    "one ally OTHER THAN THE TRIGGERING ALLY" (Healing Bond), "one ally ADJACENT TO THE TRIGGERING ENEMY" — had the limit
 *    read away: any ally on the map was a candidate. The rules ride the effect; `applyEffect` puts them on the env for the
 *    effect's own run (effects.ts), and every place that lists the subject's candidates (`resolveWhoRaw`'s ally and within
 *    subjects, `askForChoice`, the `choose` pool) passes its list through `pickRulesFilter`. When the rules leave nobody
 *    where the side and distance alone found someone, the effect is not made and the log says why (`pickRulesRefusal`).
 *
 *    Sight is the engine's one sight predicate (modifiers.ts `seesCreature`, or a square the user sees from — O-CONJ-D's
 *    `seesCreatureFromAnyEye`), judged from the user's squares: an invisible, hidden or totally concealed ally, one behind a
 *    wall or in a cloud that blocks the user's sight, and every ally while the user is blinded, is out of sight. Hearing is
 *    not judged ("see and hear" checks the seeing).
 *
 * 2. GRANTED RANGED SWINGS PROVOKE (`grantedSwingProvokes`). A ranged or area attack provokes opportunity attacks from the
 *    enemies adjacent to the creature making it (RC p.246) whatever paid for it; the granted swing (`usePower` — Vengeance is
 *    Mine's bow, Direct the Strike's directed basic attack, Leader's Instincts' ally) carried `noProvoke` for every swing.
 *    A melee or close granted swing still provokes nothing.
 *
 * 3. FEARLESS RESCUE'S OPPORTUNITY ATTACKS (`countProvocation`, `markEffectWalk`, `oaProvokedThisUse`). Every
 *    `OAProvoked` counts one on the mover (`history.oaProvoked`); a walk inside a use marks the count where it began (per
 *    attack id), and "+1d6 for every opportunity attack you provoke while moving to the target" is the count since.
 *
 * 4. THE NEAREST SQUARE FROM WHICH YOU CAN ATTACK (`reachAttackSquares`). T-WARLORD-B's reading ended the move adjacent to
 *    the target; with a reach weapon the squares within the swing's reach (melee line of effect to the target) are the
 *    squares "from which you can attack", and the nearest of them is the move.
 */
import type { Cell, Combatant, CombatantId, Effect, EffectWho, PickRules, PowerDef } from '../types.js';
import type { Ctx } from './ctx.js';
import { seesCreature } from '../modifiers.js';
import { seesCreatureFromAnyEye } from './conjurationSenses-1106.js';
import { distanceBetween, footprintCells, hasLineOfEffect } from '../geometry.js';
import { meleeLineOfEffect } from '../meleeLine.js';

interface PickEnv { actorId: CombatantId; triggeringId?: CombatantId | null; triggeringAllyId?: CombatantId | null; pickRules?: PickRules }

/** The creature "the triggering ally" / "the triggering enemy" names in this env. */
function triggeringOf(ctx: Ctx, env: PickEnv, actor: Combatant, side: 'ally' | 'enemy'): Combatant | null {
  const ids = side === 'ally' ? [env.triggeringAllyId, env.triggeringId] : [env.triggeringId];
  for (const id of ids) {
    const c = id ? ctx.maybe(id) : null;
    if (c && (side === 'ally' ? c.side === actor.side : c.side !== actor.side)) return c;
  }
  return null;
}

/** Does `c` pass the card's printed limits, as `actor` uses it? */
export function passesPickRules(ctx: Ctx, actor: Combatant, c: Combatant, rules: PickRules, env: PickEnv): boolean {
  if (c.id === actor.id) {
    // The user is never "the triggering ally", and sees itself; "in burst" never excludes the user ("You or one ally").
    return !rules.adjacentToTriggering || adjacentToTriggering(ctx, env, actor, c);
  }
  const terrain = ctx.terrain();
  if (rules.sight === 'userSees' && !seesCreatureFromAnyEye(ctx.s, terrain, actor, c)) return false;
  if (rules.sight === 'seesUser' && !seesCreature(terrain, c, actor)) return false;
  if (rules.loe && !footprintCells(actor.pos, actor.sizeCells).some(a => hasLineOfEffect(terrain, a, c.pos, c.sizeCells))) return false;
  if (rules.notTriggering) {
    const t = triggeringOf(ctx, env, actor, 'ally');
    if (t && t.id === c.id) return false;
  }
  if (rules.adjacentToTriggering && !adjacentToTriggering(ctx, env, actor, c)) return false;
  return true;
}

function adjacentToTriggering(ctx: Ctx, env: PickEnv, actor: Combatant, c: Combatant): boolean {
  const t = triggeringOf(ctx, env, actor, 'enemy');
  return !!t && t.id !== c.id && distanceBetween(c, t) <= 1;
}

/** `list` less the creatures the env's pick rules exclude (the list as it came when there are none). */
export function pickRulesFilter<T extends Combatant>(ctx: Ctx, env: PickEnv, list: T[]): T[] {
  const rules = env.pickRules;
  if (!rules || !list.length) return list;
  const actor = ctx.maybe(env.actorId);
  if (!actor) return list;
  return list.filter(c => passesPickRules(ctx, actor, c, rules, env));
}

/** Words for the limit a creature failed, for the log ("Bledo cannot see Wizo"). */
export function pickRuleWords(ctx: Ctx, actor: Combatant, c: Combatant, rules: PickRules, env: PickEnv): string {
  const terrain = ctx.terrain();
  if (rules.sight === 'userSees' && !seesCreatureFromAnyEye(ctx.s, terrain, actor, c)) return `${actor.name} cannot see ${c.name}`;
  if (rules.sight === 'seesUser' && !seesCreature(terrain, c, actor)) return `${c.name} cannot see ${actor.name}`;
  if (rules.loe && !footprintCells(actor.pos, actor.sizeCells).some(a => hasLineOfEffect(terrain, a, c.pos, c.sizeCells))) return `${actor.name} has no line of effect to ${c.name}`;
  if (rules.notTriggering) return `${c.name} is the triggering ally`;
  if (rules.adjacentToTriggering) return `${c.name} is not adjacent to the triggering enemy`;
  return `${c.name} does not qualify`;
}

/**
 * The subject word whose candidates a card's pick rules limit — the swinger of a granted attack (`by`), else the effect's
 * own subject — when it is a pick or a group of the user's side; null for every other subject.
 */
export function pickSubjectOf(e: Effect): EffectWho | null {
  const w = (e.kind === 'usePower' || e.kind === 'charge') && e.by ? e.by : (e as { who?: EffectWho }).who ?? null;
  if (!w) return null;
  return ALLY_SUBJECT.test(w) ? w : null;
}
const ALLY_SUBJECT = /^(?:ally|eachAlly|oneAllyInArea|eachAllyInArea|(?:each|one)(?:Bloodied)?(?:Ally|AllyOrSelf)Within\d+(?:OfTarget|OfSelfOrTarget)?)$/;

/**
 * The refusal: the effect's side-and-distance candidates (`unfiltered`) were somebody, and the card's limits left nobody.
 * Returns the log line, or null when the rules excluded nobody that mattered.
 */
export function pickRulesRefusal(ctx: Ctx, actor: Combatant, env: PickEnv, unfiltered: Combatant[], label: string): string | null {
  const rules = env.pickRules;
  if (!rules || !unfiltered.length) return null;
  const others = unfiltered.filter(c => c.id !== actor.id);
  if (pickRulesFilter(ctx, env, unfiltered).length) return null;
  const why = others.slice(0, 3).map(c => pickRuleWords(ctx, actor, c, rules, env)).join('; ');
  const what = rules.sight === 'userSees' ? 'no ally you can see' : rules.sight === 'seesUser' ? 'no ally that can see you'
    : rules.notTriggering ? 'no ally other than the triggering ally' : rules.adjacentToTriggering ? 'no ally adjacent to the triggering enemy'
    : 'no ally in line of effect';
  return `${label}: ${what} (${why}) — not made`;
}

// ── 2. Granted ranged swings ───────────────────────────────────────────────────────────────────────────────────────────

/** A ranged or area attack provokes from adjacent enemies however it was paid for (RC p.246); melee and close do not. */
export function grantedSwingProvokes(power: PowerDef): boolean {
  if (power.kind !== 'attack' || !power.attack) return false;
  const kind = power.attack.kind ?? (power.area.kind === 'ranged' ? 'ranged' : power.area.kind === 'areaBurst' || power.area.kind === 'wall' ? 'area' : power.area.kind === 'melee' ? 'melee' : 'close');
  return kind === 'ranged' || kind === 'area';
}

// ── 3. Opportunity attacks provoked on a walk ──────────────────────────────────────────────────────────────────────────

/** One more opportunity attack provoked by `mover` on a move (called where `OAProvoked` is emitted) — counted only for a
 *  creature whose walk a card counts (`markEffectWalk`), so no other record's state changes. */
export function countProvocation(mover: Combatant): void {
  if (!mover.history.oaWalkMark) return;
  mover.history.oaProvoked = (mover.history.oaProvoked ?? 0) + 1;
}

/** Does this use count the opportunity attacks its user provokes while moving (a `heal` with `dicePerOaProvoked`)? */
function countsWalkProvocations(power: PowerDef | null | undefined): boolean {
  if (!power) return false;
  let found = false;
  const visit = (list: Effect[] | undefined): void => {
    for (const e of list ?? []) {
      if (found) return;
      if (e.kind === 'heal' && e.dicePerOaProvoked) { found = true; return; }
      if (e.kind === 'choose') { visit(e.then); for (const o of e.options ?? []) visit(o.then); }
    }
  };
  visit(power.effect); visit(power.hit); visit(power.miss);
  return found;
}

/** A walk inside the use `attackId` of a card that counts them begins: the count so far, for "every opportunity attack you
 *  provoke while moving to the target". */
export function markEffectWalk(mover: Combatant, attackId: string | undefined, power: PowerDef | null | undefined): void {
  if (!attackId || !countsWalkProvocations(power)) return;
  if (mover.history.oaWalkMark?.attackId === attackId) return; // a resumed or second leg of the same use keeps its start
  mover.history.oaWalkMark = { attackId, count: mover.history.oaProvoked ?? 0 };
}

/** Opportunity attacks `c` provoked on its walk(s) in the use `attackId` (0 when it did not walk in that use). */
export function oaProvokedThisUse(c: Combatant, attackId: string | undefined): number {
  const mark = c.history.oaWalkMark;
  if (!attackId || !mark || mark.attackId !== attackId) return 0;
  return Math.max(0, (c.history.oaProvoked ?? 0) - mark.count);
}

// ── 4. "The nearest square from which you can attack the target" ───────────────────────────────────────────────────────

/**
 * The squares of `cells` (the walk's reachable, legal end squares) from which `power` reaches `target` — within the swing's
 * reach, with melee line of effect — when that reach is more than 1; null when the plain adjacent reading stands (reach 1,
 * no target, or not a melee swing).
 */
export function reachAttackSquares(ctx: Ctx, mover: Combatant, target: Combatant | null, power: PowerDef | null | undefined, cells: Cell[], reachOf: (c: Combatant, p: PowerDef) => number): Cell[] | null {
  if (!target || !power || power.area.kind !== 'melee') return null;
  const reach = reachOf(mover, power);
  if (reach <= 1) return null;
  const terrain = ctx.terrain();
  return cells.filter(cell => {
    const at = { ...mover, pos: { ...mover.pos, x: cell.x, y: cell.y } } as Combatant;
    return distanceBetween(at, target) <= reach && meleeLineOfEffect(terrain, at.pos, at.sizeCells, target.pos, target.sizeCells);
  });
}
