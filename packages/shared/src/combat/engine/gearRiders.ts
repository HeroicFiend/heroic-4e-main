/**
 * 0.8.353 (O-GEAR2 — the O-WEAPONS gauntlet leftover): the riders a "next attack" item card puts on THAT attack.
 *
 * The elemental and holy gauntlets, the Coercive Gauntlet and the Orb of Psychic Conversion are used before an attack
 * ("Use this power when you make a melee attack. Change the damage type dealt by that attack to cold."), and 0.8.351 made
 * the retype a condition on the user stamped with the attack whose use begins next (engine/damageRetype.ts
 * `armNextRetypes`). The rest of such a card speaks about the same attack — "On a hit, the target is also slowed until the
 * end of your next turn", "Hit or miss, creatures adjacent to the target of the attack take 1d6 acid damage", "If the
 * attack is successful, you slide the target 3 squares" — and was reported by hand. The compiler now reads those
 * sentences through the one grammar into `RetypeScope.onHit` / `hitOrMiss` (weaponItemLines.ts), and the attack applies
 * them to each target of the stamped attack after its own hit (or miss) riders, through the same rider loop (so a seat's
 * slide destination parks the attack like any rider's).
 *
 * A damage rider ("On a hit, deal an extra 1d6 thunder damage") lands as its own packet after the hit, and only when the
 * attack's power deals damage (Holy Gauntlets: "If the power doesn't normally deal damage, no extra damage is dealt").
 * Nothing is added for a creature without such a stamped retype, so every earlier record replays unchanged.
 */
import type { Combatant, Effect } from '../types.js';

/** The rider effects the actor's stamped "next attack" retype adds to this attack's hit (or miss) list. */
export function nextAttackRiders(actor: Combatant, attackId: string | null | undefined, outcome: 'hit' | 'miss', powerDealsDamage: boolean): Effect[] {
  if (!attackId) return [];
  const out: Effect[] = [];
  for (const c of actor.conditions) {
    const r = c.data?.retype;
    if (!r?.next || r.attackId !== attackId) continue;
    const list = [...(outcome === 'hit' ? (r.onHit ?? []) : []), ...(r.hitOrMiss ?? [])];
    for (const e of list) {
      if (e.kind === 'damage') {
        if (!powerDealsDamage) continue;
        // Its own packet: the attack's packet is already committed, so the rider is never folded (`extra` is dropped).
        const { extra: _x, ...damage } = e.damage;
        void _x;
        out.push({ ...e, damage });
        continue;
      }
      out.push(e);
    }
  }
  return out;
}

/**
 * Ghost Mask Ki Focus ("Trigger: You make an attack that targets AC. Effect: The attack targets Will instead."): the defense
 * the attack is made against. A stamped "next attack" retype that names `vs`/`vsTo` belongs to the attack being rolled —
 * a stamped retype is spent as soon as the actor's next attack use begins (damageRetype.ts `armNextRetypes`).
 */
export function gearAttackVs<V extends string>(actor: Combatant, vs: V): V {
  for (const c of actor.conditions) {
    const r = c.data?.retype;
    if (r?.next && r.attackId && r.vs === vs && r.vsTo) return r.vsTo as V;
  }
  return vs;
}
