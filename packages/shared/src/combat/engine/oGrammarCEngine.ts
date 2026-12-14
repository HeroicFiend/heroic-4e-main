/**
 * 0.8.351 — lane O-GRAMMAR-C (the Nov 5 everything release): the engine halves of the lane's item 3 — the rolled rules a
 * card's marker puts on the creature that carries it (`ChanceMark`, types.ts), in their own module so attack.ts / turns.ts /
 * effects.ts change by a call each.
 *
 *  - `rollTwiceVs` (Prophesied Strike): the next attack roll against the holder by the source or its ally rolls two dice.
 *  - `saveContest` (Inevitable Winter): the source's die against each successful save the holder makes.
 *  - `critOmen` (Arrow of Ill Omen): the source's die on the named ally's non-critical hit against the holder.
 */
import type { ChanceMark, Combatant, CombatantId, ConditionInstance, TriggerDef } from '../types.js';
import type { Ctx } from './ctx.js';
import type { EffectEnv } from './effects.js';
import { addCondition, endCondition } from './effects.js';

/** The marker as it lands: the ally picked by the card's own "choose an ally" (`EffectEnv.chosenId`) is the omen's ally. */
export function chanceMarkFor(mark: ChanceMark, env: EffectEnv): ChanceMark {
  if (mark.critOmen && !mark.critOmen.allyId && env.chosenId) return { ...mark, critOmen: { ...mark.critOmen, allyId: env.chosenId } };
  return { ...mark };
}

function marksOn(c: Combatant, key: keyof ChanceMark): ConditionInstance[] {
  return c.conditions.filter(x => x.kind === 'custom' && !!x.data?.chanceMark?.[key]);
}

function rollFor(ctx: Ctx, by: Combatant, sides: number, label: string): number {
  const v = ctx.die(sides);
  ctx.emit({ type: 'RollMade', kind: 'other', combatantId: by.id, expr: `1d${sides}`, breakdown: [{ label: `d${sides}`, value: v, type: 'dice' }], value: v, label, dice: [v] });
  return v;
}

/** Prophesied Strike: does this attack roll against `target` roll twice? The marker is spent by the attack it answers. */
export function rollTwiceAgainst(ctx: Ctx, attacker: Combatant, target: Combatant): boolean {
  for (const inst of marksOn(target, 'rollTwiceVs')) {
    const source = inst.sourceId ? ctx.maybe(inst.sourceId) : null;
    if (!source || source.side !== attacker.side) continue;
    endCondition(ctx, target, inst.id, 'effect');
    ctx.note(`${inst.sourceLabel ?? 'Prophecy'}: ${attacker.name} rolls the attack against ${target.name} twice and keeps the higher`, 'info');
    return true;
  }
  return false;
}

/** Inevitable Winter: a successful save (`total`) by `saver` — the marker's source rolls; higher than the save turns it into a
 *  failure. True when the save now fails. A source no longer standing rolls nothing. */
export function saveContested(ctx: Ctx, saver: Combatant, total: number, against: string): boolean {
  for (const inst of marksOn(saver, 'saveContest')) {
    const source = inst.sourceId ? ctx.maybe(inst.sourceId) : null;
    if (!source || source.status.dead || source.status.removed) continue;
    const sides = inst.data!.chanceMark!.saveContest!.die;
    const label = inst.sourceLabel ?? 'contested save';
    const v = rollFor(ctx, source, sides, `${label}: against ${saver.name}'s save (${total})`);
    if (v > total) {
      ctx.note(`${label}: ${source.name} rolled ${v}, higher than ${saver.name}'s save of ${total} against ${against} — the save fails instead`, 'info');
      return true;
    }
    ctx.note(`${label}: ${source.name} rolled ${v}, not higher than ${saver.name}'s save of ${total} — the save stands`, 'info');
  }
  return false;
}

/** Arrow of Ill Omen: `attacker` hit `target` without a critical hit — the omen's source rolls; at the printed number or
 *  higher the hit becomes a critical hit and the omen ends. True when the hit is now a critical hit. */
export function critOmenHolds(ctx: Ctx, attacker: Combatant, target: Combatant): boolean {
  for (const inst of marksOn(target, 'critOmen')) {
    const omen = inst.data!.chanceMark!.critOmen!;
    const source = inst.sourceId ? ctx.maybe(inst.sourceId) : null;
    if (!source || source.status.dead || source.status.removed) continue;
    const isAlly = omen.allyId ? attacker.id === omen.allyId : attacker.side === source.side && attacker.id !== source.id;
    if (!isAlly) continue;
    const label = inst.sourceLabel ?? 'omen';
    const v = rollFor(ctx, source, omen.die, `${label}: ${attacker.name}'s hit on ${target.name}`);
    if (v >= omen.min) {
      endCondition(ctx, target, inst.id, 'effect');
      ctx.note(`${label}: ${source.name} rolled ${v} — ${attacker.name}'s hit becomes a critical hit, and the effect ends`, 'good');
      return true;
    }
    ctx.note(`${label}: ${source.name} rolled ${v} (needs ${omen.min}) — the hit stays a normal hit`, 'info');
    return false;
  }
  return false;
}

const suspendedLabel = (t: TriggerDef): string => `${t.label}: lost until the start of your next turn`;

/** The Displacer Beast's Displacement: has a failed roll taken this trigger away until the owner's next turn? */
export function chanceSuspended(owner: Combatant, trigger: TriggerDef): boolean {
  if (trigger.chance?.onFail !== 'suspendUntilOwnerTurn') return false;
  return owner.conditions.some(x => x.kind === 'custom' && x.data?.label === suspendedLabel(trigger));
}

/** A failed roll of a trigger whose card says it is then lost "until the start of your next turn" — the summoner's turn for a
 *  companion. Held as a labelled condition on the trigger's owner (the panel shows it), ended by that turn's start. */
export function suspendChance(ctx: Ctx, owner: Combatant, trigger: TriggerDef): void {
  if (trigger.chance?.onFail !== 'suspendUntilOwnerTurn') return;
  const ownerId = owner.ownerId ?? owner.id;
  addCondition(ctx, owner, 'custom', { kind: 'untilStartOfOwnerNextTurn', ownerId }, { sourceId: owner.id, sourceLabel: trigger.label, data: { label: suspendedLabel(trigger), text: `${trigger.label} is lost until the start of ${ctx.maybe(ownerId)?.name ?? 'its owner'}'s next turn` } });
  ctx.note(`${trigger.label}: ${owner.name} loses it until the start of ${ctx.maybe(ownerId)?.name ?? 'its owner'}'s next turn`, 'info');
}

/** Seed of Chaos: every `eont` clock inside a granted trigger's response, bound to the creature that granted it ("until the end
 *  of YOUR next turn" — the card owner's, whoever holds the grant). Deep copy; the card's own definition is never touched. */
export function bindGranterClock(trigger: TriggerDef, granterId: CombatantId): TriggerDef {
  const clock = { kind: 'untilEndOfOwnerNextTurn' as const, ownerId: granterId };
  const walk = (v: unknown): unknown => {
    if (Array.isArray(v)) return v.map(walk);
    if (!v || typeof v !== 'object') return v;
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) out[k] = k === 'duration' && x === 'eont' ? clock : walk(x);
    return out;
  };
  return { ...trigger, then: walk(trigger.then) as TriggerDef['then'] };
}
