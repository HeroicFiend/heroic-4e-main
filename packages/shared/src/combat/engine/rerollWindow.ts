/**
 * 0.8.348 (lane D-REROLL) — the roll reveal's shared pieces.
 *
 * The two-stage reveal itself has existed since Update 1 Phase 1 (S1, Sep 3): an attack roll is rolled and SHOWN
 * (`attack.ts`, stage `roll`); when it would miss as it stands, the roller's own rerolls and after-the-roll bonuses are
 * offered as ONE `attackRoll` window per owner (Elven Accuracy, Heroic Effort, Insightful Riposte, Adept's Insight); the
 * answers settle in one order (the roll plus the bonuses if that hits, else one reroll, the bonuses kept only where they
 * still matter); the roll is judged; the defender's `attackHit` window follows (Second Chance, Shield). A failed saving
 * throw has the same shape (`turns.ts failedSaveWindow`). This module adds what that shape still lacked:
 *
 *   - an ALLY's answer to the roll ("Trigger: An ally within 5 squares of you misses with an attack. Effect: The ally
 *     rerolls the attack …" — Unintended Feint, Death for Death, Dread Blessing, Fated Outcome's attack half). The ally's
 *     miss (`allyMisses`) is now fired in the roll's stage one beside the roller's own `madeAttackRoll` / `missed`, so
 *     the reroll is made BEFORE the roll is judged; it used to fire only after the attack had resolved, where a reroll
 *     changes nothing, so the compiler dropped such cards with a note;
 *   - a reroll's own BONUS (`Effect rerollAttack.bonus` — "rerolls the attack with a +4 power bonus", "with a bonus
 *     equal to your Wisdom modifier"), added to the new roll only;
 *   - the DAMAGE roll's reveal (`Effect rerollDamage` — "You roll damage and dislike the result. Effect: You reroll the
 *     damage and must use the second result" / "… use either result"): offered in the attacker's own hit window
 *     (`attackHit`, side 'attacker', where the on-hit riders are offered), before the damage lands.
 *
 * The hook for other lanes (D-ITEMS' card reader): `rerollWindow(kind, opts)` builds the Effect a trigger carries to
 * be answered in the right window; `standingDamageRollTwice` builds the trigger for a standing "you can roll the damage
 * twice and use either result" property (the Ring of the Radiant Storm), made automatically on every matching hit.
 */
import type { Combatant, Effect, TriggerDef, WindowRollAnswer } from '../types.js';

type TriggerFilter = NonNullable<TriggerDef['filter']>;

export type DamageRerollKeep = 'second' | 'higher';

/** The Effect that puts a trigger's answer in the reveal window of `kind`:
 *  - 'attack': the attack roll's stage one (the trigger's `when` should be `madeAttackRoll`, `missed` with who 'self',
 *    or `allyMisses` for an ally's roll; a defender's forced reroll is `hit` with who 'enemy', answered at the hit stage);
 *  - 'damage': the attacker's hit window (`when: 'hit'`, who 'self');
 *  - 'save': the failed-save window (`when: 'saveFailed'`). */
export function rerollWindow(kind: 'attack' | 'damage' | 'save', opts: { bonus?: number; keep?: DamageRerollKeep } = {}): Effect {
  const bonus = opts.bonus ? { bonus: opts.bonus } : {};
  if (kind === 'attack') return { kind: 'rerollAttack', ...bonus };
  if (kind === 'save') return { kind: 'rerollSave', ...bonus };
  return { kind: 'rerollDamage', keep: opts.keep ?? 'second' };
}

/** A standing "you can roll the damage twice and use either result" (an item property, scoped by `filter`): a no-action
 *  automatic trigger on the owner's own hits, made on every hit it matches (the better roll is always the owner's
 *  choice, so nobody is asked). */
export function standingDamageRollTwice(label: string, filter?: TriggerFilter): TriggerDef {
  return {
    when: 'hit', who: 'self', actionCost: 'none', auto: true, label,
    ...(filter ? { filter } : {}),
    then: { effects: [rerollWindow('damage', { keep: 'higher' })] },
  };
}

/** The bonus a trigger's attack-roll reroll adds to the NEW roll (0 when none): its flat bonus plus the OWNER's ability
 *  modifier when the card names one ("a bonus equal to your Wisdom modifier"). */
export function rerollBonusOf(t: TriggerDef, owner?: Pick<Combatant, 'abilities'> | null): number {
  let bonus = 0;
  for (const e of t.then.effects ?? []) {
    if (e.kind !== 'rerollAttack') continue;
    const mod = e.bonusAbility && owner ? Math.max(0, Math.floor(((owner.abilities[e.bonusAbility] ?? 10) - 10) / 2)) : 0;
    bonus = Math.max(bonus, (e.bonus ?? 0) + mod);
  }
  return bonus;
}

/** Does the trigger reroll the hit's damage — and which roll does it keep? */
export function rerollsDamage(t: TriggerDef): DamageRerollKeep | null {
  for (const e of t.then.effects ?? []) if (e.kind === 'rerollDamage') return e.keep;
  return null;
}

/** What a damage-reroll option does, for the hit window's button ("Reroll damage: Demonic Bargain"). */
export function damageRerollAnswer(t: TriggerDef): WindowRollAnswer | null {
  const keep = rerollsDamage(t);
  return keep ? { rerollDamage: keep } : null;
}

/**
 * The brain's rule for a damage reroll (an automatic owner, a companion, a monster): a reroll that keeps the better
 * roll is always taken; one that must keep the new roll is taken when the dice came in under their average (the dice
 * part of the expression: what was rolled minus the flat terms, against the average of the dice).
 */
export function brainTakesDamageReroll(keep: DamageRerollKeep, rolled: number, average: number): boolean {
  return keep === 'higher' || rolled < average;
}

/** The average of a dice expression's dice ("2d6+1d8+4" → 7 + 4.5 = 11.5; the flat part is left out). */
export function averageOfDice(expr: string): number {
  let avg = 0;
  for (const m of expr.matchAll(/(\d*)d(\d+)/gi)) avg += (parseInt(m[1] || '1', 10)) * (parseInt(m[2], 10) + 1) / 2;
  return avg;
}
