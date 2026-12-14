/**
 * 0.8.363 (8bu0EkOA + 50wfMDuJ — Roots of Stone): an EFFECT-FIRST card prints its only attack as the nested
 * block after the Effect line (" Target" / " Attack" / " Hit", no bare Attack line). The campaign table's card showed only
 * the Effect and offered no Roll Attack; the sheet's My numbers left the nested lines as book text. The fields below are
 * the prod card (heroic4e.com/api/entries/cdb09c4a-…, ID_FMP_POWER_9819, 2026-12-05) and the reporter's warden's numbers
 * (Str 18 after the warforged's +2, a warhammer, level 1).
 *
 * Run: node --import tsx --test tests/unit/effect-first-card-1205.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { ref } from 'vue';
import { usePowerUsage, promoteFollowUp, type VttPower } from '../../packages/client/src/composables/usePowerUsage.ts';
import { loneStageAttack } from '../../packages/client/src/utils/stageAttack.ts';

const ROOTS_OF_STONE: Record<string, string> = {
  ' Hit': '1[W] + Strength modifier damage. The target is knocked prone when it leaves the zone.',
  Class: 'ID_FMP_CLASS_134', Level: '1',
  Effect: 'The burst creates a zone of rippling earth that lasts until the end of your next turn. Make the following attack.',
  ' Attack': 'Strength vs. AC', ' Target': 'Each enemy in burst', Display: 'Warden Attack 1', Keywords: 'Primal, Weapon, Zone',
  'Power Type': 'Attack', 'Action Type': 'Standard action', 'Attack Type': 'Close burst 1', 'Power Usage': 'Encounter',
  ' Earthstrength': 'The target also takes damage equal to your Constitution modifier when it leaves the zone.',
};
const THORN_STRIKE: Record<string, string> = {
  'Power Usage': 'At-Will', 'Attack Type': 'Melee weapon', Keywords: 'Primal, Weapon', Target: 'One creature',
  Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage, and you pull the target up to 2 squares.',
};
const SCORES = { Str: 18, Con: 16, Dex: 12, Int: 8, Wis: 12, Cha: 10 };

function bar(promote: boolean): Map<string, VttPower> {
  const build = ref({
    id: 'w', name: 'Wharton', className: 'Warden', version: 3, level: 1,
    selectedPowers: { a: { id: 'ros', name: 'Roots of Stone' }, b: { id: 'ts', name: 'Thorn Strike' } },
    selectedFeats: {}, trainedSkills: [],
    selectedEquipment: [{ id: 'wh', name: 'Warhammer', equippedSlot: 'mainHand', weaponGroup: 'Hammer' }],
  } as never);
  const details = ref(new Map([['ros', { fields: ROOTS_OF_STONE }], ['ts', { fields: THORN_STRIKE }]]) as never);
  const u = usePowerUsage(build, details, ref(SCORES as never), undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, { promoteFollowUp: promote });
  return new Map(u.powers.value.map(p => [p.name, p]));
}

test('the nested block is read as the card\'s only attack, with its rider', () => {
  const s = loneStageAttack(ROOTS_OF_STONE)!;
  assert.equal(s.attack, 'Strength vs. AC');
  assert.equal(s.target, 'Each enemy in burst');
  assert.match(s.hit ?? '', /^1\[W\] \+ Strength modifier damage/);
  assert.deepEqual(s.riders.map(r => r.label), ['Earthstrength']);
  assert.equal(loneStageAttack(THORN_STRIKE), null, 'a card with its own attack is not effect-first');
});

test('the campaign table\'s card shows and rolls the nested attack', () => {
  const ros = bar(true).get('Roots of Stone')!;
  assert.equal(ros.target, 'Each enemy in burst');
  assert.equal(ros.attackLine, 'Strength vs. AC');
  // Str 18 (+4), half level 0, warhammer proficiency +2.
  assert.equal(ros.computedAttackExpression, '1d20+6 vs AC');
  assert.equal(ros.computedDamageExpression, '1d10+4');
  assert.equal(ros.targetDefense, 'AC');
  assert.match(ros.effectLine ?? '', /Make the following attack/);
  assert.deepEqual((ros.extraLines ?? []).map(l => l.label), ['Earthstrength']);
  // An ordinary attack card is untouched by the promotion.
  assert.equal(bar(true).get('Thorn Strike')!.computedAttackExpression, '1d20+6 vs AC');
});

test('the delve seat\'s copy keeps the primary columns empty (its compiler reads the stage itself)', () => {
  const ros = bar(false).get('Roots of Stone')!;
  assert.equal(ros.attackLine, null);
  assert.equal(ros.computedAttackExpression, null);
  assert.equal(ros.targetDefense, null);
  assert.equal(ros.followUp?.computedAttackExpression, '1d20+6 vs AC');
  assert.equal(promoteFollowUp(ros).computedAttackExpression, '1d20+6 vs AC');
});
