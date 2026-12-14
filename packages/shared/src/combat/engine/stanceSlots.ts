/**
 * 0.8.351 (O-WEAPONS, owed since 0.8.348 — Master's Blade, AV2): "Power (Daily): Minor. Until the end of the encounter,
 * while you wield this weapon, you can have two stances active at the same time."
 *
 * The stance model (S6, effects.ts `case 'stance'`) keeps ONE stance per shape: entering a stance ends the stance before
 * it. The item's daily lays a labelled condition on the user (`ConditionData.stanceSlots`, the encounter's clock) that
 * raises the cap to two STANCES (the plain stance shape only — a rage, an aspect and a form are their own shapes and keep
 * their own one-at-a-time rule) for as long as the user still wields the item, in either hand:
 *
 *   - entering a stance with one already up keeps both; entering a third ends the OLDEST of the two;
 *   - re-entering a stance that is up replaces that one, not the other; a toggle leaves only itself (the normal verbs);
 *   - while two are up, each rider rides its own stance (`Duration.stanceId`), so ending one ends only its own riders;
 *   - putting the weapon away (SwapWeapon) drops the cap back to one, and the older stance ends ("superseded").
 *
 * Nothing changes for a creature without the condition: the cap is one, the stance to supersede is the one `stanceOf`
 * finds, and no rider is stamped — the replay of every earlier record is unchanged.
 */
import type { Ctx } from './ctx.js';
import { addCondition, endCondition } from './effects.js';
import { stanceOf } from '../conditions.js';
import type { Combatant, ConditionInstance, Effect } from '../types.js';

type Form = 'stance' | 'rage' | 'aspect' | 'form';

const formOf = (c: ConditionInstance): Form => (c.data?.form ?? 'stance') as Form;

/** Does the creature wield the named item — its weapon in either hand, by base name or enchantment? */
export function wieldsItem(actor: Combatant, item: string): boolean {
  const want = item.trim().toLowerCase();
  return [actor.weapon, actor.offHand].some(w => !!w && (w.name.trim().toLowerCase() === want || (w.enchantmentName ?? '').trim().toLowerCase() === want));
}

/** The grant on the creature, if any (the condition the item's daily laid). */
function slotGrant(actor: Combatant): ConditionInstance | undefined {
  return actor.conditions.find(c => !!c.data?.stanceSlots);
}

/** How many stances of the plain stance shape the creature may hold now: 1, or the grant's while its item is held. */
export function stanceCapacity(actor: Combatant, form: Form = 'stance'): number {
  if (form !== 'stance') return 1;
  let cap = 1;
  for (const c of actor.conditions) {
    const g = c.data?.stanceSlots;
    if (g && wieldsItem(actor, g.item)) cap = Math.max(cap, g.slots);
  }
  return cap;
}

function stancesUp(actor: Combatant, form: Form): ConditionInstance[] {
  return actor.conditions.filter(x => x.kind === 'stance' && formOf(x) === form);
}

/**
 * The stance a new stance of `form` labelled `label` ends as it begins: the same stance re-entered, else — at the cap —
 * the oldest one up. With a cap of one this is exactly `stanceOf(actor, form)`.
 */
export function stanceToSupersede(actor: Combatant, form: Form, label: string): ConditionInstance | undefined {
  if (form !== 'stance' || !slotGrant(actor)) return stanceOf(actor, form);
  const up = stancesUp(actor, form);
  const same = up.find(x => x.sourceLabel === label);
  if (same) return same;
  return up.length >= stanceCapacity(actor, form) ? up[0] : undefined;
}

/** The stance a rider on the stance clock rides while the owner may hold two: its newest stance of that shape. */
export function riderStanceId(owner: Combatant | null | undefined, form: Form): string | undefined {
  if (!owner || !slotGrant(owner)) return undefined;
  const up = stancesUp(owner, form);
  return up.length ? up[up.length - 1].id : undefined;
}

/** After the hands change: more stances up than the cap allows → the oldest end until the cap holds. */
export function trimStances(ctx: Ctx, actor: Combatant): void {
  if (!slotGrant(actor)) return;
  const cap = stanceCapacity(actor);
  let up = stancesUp(actor, 'stance');
  while (up.length > cap) {
    const oldest = up[0];
    ctx.note(`${actor.name} no longer wields the weapon that held two stances — ${oldest.sourceLabel ?? 'the older stance'} ends`, 'info');
    endCondition(ctx, actor, oldest.id, 'superseded');
    up = stancesUp(actor, 'stance');
  }
}

/** The `stanceSlots` effect: the grant, on the encounter's clock (one grant per item; a second use refreshes nothing). */
export function applyStanceSlots(ctx: Ctx, actor: Combatant, e: Extract<Effect, { kind: 'stanceSlots' }>, label: string): void {
  if (actor.conditions.some(c => c.data?.stanceSlots && c.data.stanceSlots.item.toLowerCase() === e.item.toLowerCase())) return;
  const text = `${e.item}: ${e.slots} stances at once`;
  addCondition(ctx, actor, 'custom', 'encounter', { sourceId: actor.id, sourceLabel: text, data: { stanceSlots: { slots: e.slots, item: e.item }, label: text } });
  ctx.note(`${label}: until the end of the encounter, while ${actor.name} wields ${e.item}, ${e.slots} stances can be active at the same time`, 'info');
}
