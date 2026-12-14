/**
 * 0.8.330 — the seat side of Acid Surge (tracker GgBlDr76eyOysT8CuW8B). The compiler moves the card's printed
 * attack into a stage made after its shift ("You make the attack against each creature whose space you enter" — see
 * packages/shared/tests/combat/fix-0.8.330-delve-cards.test.ts); a damage channel a feat adds to the power by name must
 * still reach that attack, as it reaches any other card's.
 *
 * Run: node --import tsx --test tests/unit/delve-cards-1002.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compilePcPower } from '../../packages/shared/src/combat/compilePcPower.ts';

const acidSurge = () => compilePcPower({
  id: 'acid-surge', name: 'Acid Surge', usage: 'Encounter', usageRaw: 'Encounter', actionType: 'Move Action', attackType: 'Personal', rangeLine: 'Personal',
  keywords: ['Acid'], className: 'Genasi', level: 1, target: null,
  attackLine: 'Strength +3 vs. Reflex, Constitution +3 vs. Reflex, or Dexterity + 3 vs. Reflex',
  hitLine: '1d8 + Strength, Constitution, or Dexterity modifier acid damage.', missLine: null,
  effectLine: 'You shift half your speed over ground or liquid terrain and through squares occupied by enemies. You must end your movement in an unoccupied square. You make the attack against each creature whose space you enter.',
  computedAttackBonus: 7, computedDamageExpression: null, targetDefense: 'Reflex', type: 'Attack',
} as never, { level: 1, abilities: { str: 16, con: 12, dex: 14, int: 10, wis: 10, cha: 10 } } as never).def;

test('a damage channel on Acid Surge lands on the stage that carries its attack (the card itself has none now)', async () => {
  const { foldPowerDamageChannel } = await import('../../packages/client/src/proving/heroSetup.ts');
  const def = acidSurge();
  assert.equal(def.attack, undefined);
  assert.ok(def.secondary?.attack, 'the stage carries the attack');
  foldPowerDamageChannel(def, [{ dice: '1d6', source: 'probe', sourceName: 'Probe Feat' }]);
  assert.deepEqual(def.secondary!.hit.find(e => e.kind === 'damage' && e.damage.extra), { kind: 'damage', damage: { dice: '1d6', type: [], extra: true } });
  assert.equal(def.hit.length, 0, 'nothing rides the shift itself');
});
