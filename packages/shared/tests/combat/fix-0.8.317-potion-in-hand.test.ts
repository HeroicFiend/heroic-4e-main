/**
 * 0.8.317 (round 2) — "Requires Potion in Hand" (RC p.244, Manipulating Objects).
 *
 *   Drink a Potion — Action: Minor action. Requires Potion in Hand: The creature must have the potion in hand
 *   before drinking it.
 *   Administer a Potion — Action: Standard action. … Requires Potion in Hand.
 *   Retrieve or Stow an Item — Action: Minor action.
 *
 * The engine priced a drink as one minor straight off the belt (ENGINE-SEMANTICS 0.8.307: "Not modelled: requires
 * potion in hand"). Now a potion is retrieved first — `RetrieveItem`, a minor action — or the drink says `draw` and
 * pays that minor before its own action; the refusal names the fix. Quick Draw ("draw … an object, such as a
 * potion … as part of the same action used to … use the object") makes the draw free, and so does exploring.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.317-potion-in-hand.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, monster, pc, runner } from './harness.js';
import type { Command } from '../../src/combat/types.js';

const belt = () => [{ id: 'pot', name: 'Potion of Healing', kind: 'potionHealing' as const, amount: 10, uses: 2 }];

function table(extra: { features?: string[]; exploration?: boolean } = {}) {
  const r = runner(encounter({
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 40, hp: 10, surges: 6, consumables: belt() }),
      pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 40, hp: 10, surges: 6 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ],
    ...(extra.exploration ? { options: { exploration: true } } : {}),
  }));
  if (extra.features) r.state.combatants.hero.passives.features.push(...extra.features);
  return r;
}
const drink = (over: Partial<Extract<Command, { type: 'DrinkPotion' }>> = {}): Command => ({ type: 'DrinkPotion', actorId: 'hero', consumableId: 'pot', ...over });

describe('0.8.317 (round 2) — a potion must be in hand to drink it', () => {
  it('straight off the belt, a drink is refused and says how to fix it', () => {
    const r = table();
    r.start();
    const leg = r.check(drink());
    assert.equal(leg.legal, false);
    assert.match(leg.reasons.join(' | '), /must have the Potion of Healing in hand to drink it — take it out first \(a minor action\)/);
  });

  it('"draw" takes it out and drinks it: a minor for the draw, the move pays for the drink', () => {
    const r = table();
    r.start();
    assert.equal(r.check(drink({ draw: true })).legal, true);
    const events = r.do(drink({ draw: true }));
    const hero = r.at('hero');
    assert.equal(hero.hp, 20, 'healed for the potion');
    assert.equal(hero.consumables![0].uses, 1);
    assert.equal(hero.consumables![0].inHand, undefined, 'the one in hand is gone; the second is still on the belt');
    assert.equal(hero.actions.minor, 0);
    assert.equal(hero.actions.move, 0, 'the drink was paid with the move action (RC p.236)');
    assert.equal(hero.actions.standard, 1, 'the attack is still there');
    assert.ok(evs(events, 'Note').some(n => /takes the Potion of Healing out/.test(n.text)));
  });

  it('RetrieveItem takes it out for a minor; the drink after it needs no draw', () => {
    const r = table();
    r.start();
    r.do({ type: 'RetrieveItem', actorId: 'hero', consumableId: 'pot' });
    assert.equal(r.at('hero').consumables![0].inHand, true);
    assert.equal(r.at('hero').actions.minor, 0);
    assert.equal(r.check({ type: 'RetrieveItem', actorId: 'hero', consumableId: 'pot' }).legal, false, 'already in hand');
    assert.equal(r.check(drink()).legal, true);
    r.do(drink());
    assert.equal(r.at('hero').hp, 20);
  });

  it('with only one action left, "draw" is refused: the draw and the drink are two', () => {
    const r = table();
    r.start();
    const hero = r.state.combatants.hero;
    hero.actions.minor = 0; hero.actions.move = 0;          // one standard left
    const leg = r.check(drink({ draw: true }));
    assert.equal(leg.legal, false);
    assert.match(leg.reasons.join(' | '), /taking the Potion of Healing out is a minor action and drinking it another/);
  });

  it('Quick Draw makes the draw part of the drink', () => {
    const r = table({ features: ['quickDraw'] });
    r.start();
    assert.equal(r.check(drink()).legal, true);
    r.do(drink());
    assert.equal(r.at('hero').actions.minor, 0);
    assert.equal(r.at('hero').actions.move, 1, 'only the drink was paid');
  });

  it('administering one needs it in hand too: minor to take it out, standard to pour it', () => {
    const r = table();
    r.start();
    const give = drink({ targetId: 'ally' });
    assert.match(r.check(give).reasons.join(' | '), /in hand to administer it/);
    r.do({ ...give, draw: true } as Command);
    assert.equal(r.at('ally').hp, 20);
    assert.equal(r.at('hero').actions.standard, 0);
    assert.equal(r.at('hero').actions.minor, 0);
  });
});
