/**
 * 0.8.349 (lane D-ITEMS) — "until you take an extended rest" / "until your next extended rest" / "until the end of your
 * next extended rest" on item cards (25 base items in the compendium mirror): the day's clock (`untilExtendedRest`) —
 * the fight's end, a new room and a short rest keep it; the extended rest ends it. Card text as production prints it.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-items-1103-rest-clock.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileItem, type ItemInput } from '../../src/combat/compileItemPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { arena, encounter, mba, monster, pc, runner } from './harness.js';

const CTX = { level: 21, abilities: { str: 16, con: 18, dex: 12, int: 10, wis: 14, cha: 10 }, weaponDieExpr: '1d8' };

// ID_FMP_MAGIC_ITEM_9402 (Fruit of Life)
const FRUIT_OF_LIFE: ItemInput = {
  id: 'fruit-of-life', name: 'Fruit of Life', level: 23, enhancement: 0, hasBuilderRules: false,
  fields: { Power: 'Power (Consumable • Healing): Minor Action. You spend a healing surge and regain 15 additional hit points. Until you take an extended rest, you gain resist 15 necrotic and do not need to eat.' },
};

test('the three spellings read as the day\'s clock', () => {
  for (const s of ['Until you take an extended rest, you gain resist 15 necrotic.', 'You gain a +4 bonus to damage rolls until your next extended rest.', 'You gain resist 10 fire until the end of your next extended rest.']) {
    const r = parseEffectText(s, { who: 'effect', keywords: [] });
    assert.deepEqual(r.notAutomated, [], s);
    assert.equal((r.effects[0] as { duration?: unknown }).duration, 'untilExtendedRest', s);
  }
});

test('Fruit of Life: the surge heal now, resist 15 necrotic until the extended rest', () => {
  const def = compileItem(FRUIT_OF_LIFE, CTX).powers[0].def;
  const resist = def.effect.find(e => e.kind === 'resist');
  assert.deepEqual(resist, { kind: 'resist', value: 15, type: 'necrotic', duration: 'untilExtendedRest', who: 'self' });
  assert.ok(def.effect.some(e => e.kind === 'heal' && e.surge), JSON.stringify(def.effect));
});

test('in play: the resistance outlasts the fight, a short rest and the next room; the extended rest ends it', () => {
  const def = compileItem(FRUIT_OF_LIFE, CTX).powers[0].def;
  const r = runner(encounter({ battlefield: arena(12, 8), combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 90, level: 21, powers: [mba(20), def] }),
    monster('orc', { pos: { x: 9, y: 2, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start(); r.untilTurn('hero');
  r.do({ type: 'UseItemPower', actorId: 'hero', powerId: def.id, targetIds: ['hero'] });
  const held = () => r.at('hero').conditions.some(c => c.kind === 'resist' && c.data?.damageType === 'necrotic');
  assert.equal(held(), true);
  r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
  assert.equal(held(), true, 'past the fight');
  r.do({ type: 'ShortRest', actorId: 'host' });
  assert.equal(held(), true, 'past a short rest');
  r.do({ type: 'ExtendedRest', actorId: 'host' });
  assert.equal(held(), false, 'the extended rest ends it');
});
