/**
 * 0.8.307 — "is there a way to give my ally a potion?".
 *
 * RC, Manipulating Objects:
 *   Administer a Potion
 *     ✦ Action: Standard action. The creature must be adjacent to whoever is administering the potion and
 *       must be either helpless or willing.
 *     ✦ Requires Potion in Hand: The creature must have the potion in hand before administering it.
 *   Drink a Potion
 *     ✦ Action: Minor action.
 * Potion of Healing (heroic tier): "Power (Consumable ✦ Healing): Minor Action. Drink this potion and spend a
 * healing surge. Instead of the hit points you would normally regain, you regain 10 hit points." — the surge
 * and the hit points are the DRINKER's, so administering spends the ally's surge, not the giver's.
 *
 * `DrinkPotion` has carried an optional `targetId` since Session A, but it cost a minor either way, nothing
 * checked whose side the target was on (an enemy could be force-fed), the refusal never named the creature,
 * and no client ever sent one. Not modelled: "requires potion in hand".
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.307-administer-potion.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, evs, monster, pc, runner } from './harness.js';

// 0.8.317 (round 2): in hand already (RC p.244 'Requires Potion in Hand' — the draw is pinned in fix-0.8.317-potion-in-hand.test.ts).
const potion = () => [{ id: 'potion-1', name: 'Potion of Healing', kind: 'potionHealing' as const, amount: 10, uses: 1, inHand: true }];

const board = () => encounter({
  combatants: [
    pc('giver', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 40, hp: 40, surges: 8, consumables: potion() }),
    pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 40, hp: 5, surges: 6 }),
    pc('faraway', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 5, maxHp: 40, hp: 5, surges: 6 }),
    monster('orc', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 40 }),
  ],
});

describe('0.8.307 — a potion administered to an adjacent ally', () => {
  it('heals the ally for the potion, off the ally\'s own surge, and costs the giver a standard action', () => {
    // GIVEN
    const r = runner(board());
    r.start();
    assert.equal(r.turn(), 'giver');
    // WHEN
    const events = r.do({ type: 'DrinkPotion', actorId: 'giver', consumableId: 'potion-1', targetId: 'ally' });
    // THEN — the ally regains the printed 10 and spends ITS surge; the giver keeps every surge it had
    const healed = ev(events, 'Healed');
    assert.equal(healed.targetId, 'ally');
    assert.equal(healed.amount, 10);
    assert.equal(r.at('ally').hp, 15);
    assert.equal(r.at('ally').surges, 5, "the drinker's surge is spent");
    assert.equal(r.at('giver').surges, 8, "the giver's surges are untouched");
    // AND — the potion leaves the GIVER's belt
    assert.equal(r.at('giver').consumables?.[0].uses, 0);
    assert.equal(ev(events, 'PotionUsed').targetId, 'ally');
    // AND — RC's standard action, not the minor a self-drink costs
    assert.deepEqual(evs(events, 'ActionSpent').map(e => e.action), ['standard']);
    assert.equal(r.at('giver').actions.standard, 0);
    assert.equal(r.at('giver').actions.minor, 1, 'the minor is still there');
  });

  it('drinking it yourself is still a minor action', () => {
    const r = runner(encounter({
      combatants: [
        pc('giver', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 40, hp: 5, surges: 8, consumables: potion() }),
        monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    const events = r.do({ type: 'DrinkPotion', actorId: 'giver', consumableId: 'potion-1' });
    assert.deepEqual(evs(events, 'ActionSpent').map(e => e.action), ['minor']);
    assert.equal(r.at('giver').hp, 15);
    assert.equal(r.at('giver').surges, 7);
    assert.equal(r.at('giver').actions.standard, 1);
  });

  it('refuses a creature that is not adjacent, and names it', () => {
    const r = runner(board());
    r.start();
    const legality = r.check({ type: 'DrinkPotion', actorId: 'giver', consumableId: 'potion-1', targetId: 'faraway' });
    assert.equal(legality.legal, false);
    assert.ok(legality.reasons.some(x => /faraway is not adjacent/.test(x)), legality.reasons.join('; '));
  });

  it('refuses an enemy that is not helpless, and names it', () => {
    const r = runner(board());
    r.start();
    const legality = r.check({ type: 'DrinkPotion', actorId: 'giver', consumableId: 'potion-1', targetId: 'orc' });
    assert.equal(legality.legal, false);
    assert.ok(legality.reasons.some(x => /orc is not an ally/.test(x)), legality.reasons.join('; '));
  });

  it('refuses an ally with no healing surge left', () => {
    const r = runner(encounter({
      combatants: [
        pc('giver', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, consumables: potion() }),
        pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 40, hp: 5, surges: 0 }),
        monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    const legality = r.check({ type: 'DrinkPotion', actorId: 'giver', consumableId: 'potion-1', targetId: 'ally' });
    assert.equal(legality.legal, false);
    assert.ok(legality.reasons.some(x => /ally has no healing surge/.test(x)), legality.reasons.join('; '));
  });

  it('a dying ally is helpless and willing — the usual reason to carry one', () => {
    const r = runner(encounter({
      combatants: [
        pc('giver', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, consumables: potion() }),
        pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 40, hp: 0, surges: 6 }),
        monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0 }),
      ],
      options: { autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false } },
    }));
    r.start();
    const events = r.do({ type: 'DrinkPotion', actorId: 'giver', consumableId: 'potion-1', targetId: 'ally' });
    assert.equal(ev(events, 'Healed').targetId, 'ally');
    assert.equal(r.at('ally').hp, 10);
  });
});
