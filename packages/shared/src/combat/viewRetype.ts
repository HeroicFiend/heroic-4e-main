/**
 * 0.8.351 (O-WEAPONS — "the gear drawer's damage-type switch; the seat picks the type where a card or item offers a
 * choice"): what the seat's view shows of a power's damage-type choices.
 *
 *  - `damageTypes`: a card that prints a choice of type ("3d8 + Constitution modifier damage (choose cold or radiant
 *    damage)", Dragon Breath's "acid, cold, fire, lightning, or poison") lists it; the seat names one with
 *    `AttackOptions.damageType`, else the engine takes the first listed (as before, `resolvedDamageTypes`).
 *  - `retype`: an item's switch (Lightning/Frost Weapon, the elemental ki focuses, Hellfire Staff … — `damageRetype` with
 *    `toggle`): the item, the type, and whether it is on for this creature now. The drawer's switch presses the card.
 */
import type { Combatant, Effect, PowerDef } from './types.js';

export function damageTypeChoiceView(def: PowerDef): { damageTypes?: string[] } {
  for (const list of [def.effect, def.hit, def.miss]) {
    for (const e of list ?? []) {
      if (e.kind === 'chooseDamageType' && e.any.length > 1) return { damageTypes: [...e.any] };
    }
  }
  return {};
}

export function retypeSwitchView(c: Pick<Combatant, 'conditions'>, def: PowerDef): { retype?: { item: string; to: string[]; on: boolean; endAs?: 'free' | 'minor'; effectId?: string } } {
  const e = def.effect.find((x): x is Extract<Effect, { kind: 'damageRetype' }> => x.kind === 'damageRetype' && !!x.toggle);
  if (!e) return {};
  const cond = c.conditions.find(x => !!x.data?.retype && x.data.retype.item.toLowerCase() === e.item.toLowerCase());
  // 0.8.353 (O-GEAR2 — Hellfire Staff, Sun Shield): a switch whose card prints its own end ("You can end this effect as a
  // free action") is ended at that price on the condition, not by the card again at the card's own cost.
  const endAs = cond?.data?.retype?.endAs;
  return { retype: { item: e.item, to: [e.to, ...(e.scope?.also ?? [])], on: !!cond, ...(cond && endAs ? { endAs, effectId: cond.id } : {}) } };
}
