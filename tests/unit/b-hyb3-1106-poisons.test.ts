/**
 * 0.8.353 (B-HYB3): utils/poisonPreparation.ts (which poisons are prepared, the vial levels), proving/assassinPathPowers.ts
 * (Attack Finesse's "assassin paragon path attack power"), proving/hybridSeatRules1106.ts (Dread Smite selected again;
 * PHB3's hybrid power rule on the Start). Texts are prod's (2026-11-06).
 *
 * Run: node --import tsx --test tests/unit/b-hyb3-1106-poisons.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { highLevelVials, poisonPlan, preparePoisons, savedPoisonChoice } from '../../packages/client/src/utils/poisonPreparation.ts';
import type { PoisonRecipePick } from '../../packages/client/src/utils/assassinPoisons.ts';
import { assassinPathClassNames, prereqNamesClass } from '../../packages/client/src/proving/assassinPathPowers.ts';
import { foldSecondUseCards, hybridEncounterRuleLine } from '../../packages/client/src/proving/hybridSeatRules1106.ts';

const T1 = 'You learn the recipes for two 1st-level assassin poisons of your choice. During an extended rest, you can prepare one vial of a 1st-level assassin poison.';
const T5 = 'You learn the recipe for another 1st-level assassin poison of your choice. During an extended rest, you can now prepare two vials of 1st-level assassin poison.';
const T9 = 'You learn the recipe for another 1st-level assassin poison of your choice. During an extended rest, you can now prepare three vials of 1st-level assassin poison.';
const T15 = 'You learn the recipe for a 15th-level assassin poison of your choice. When you prepare vials of assassin poison during an extended rest, one of them can be up to 15th level.';
const T19 = 'You learn the recipe for another 15th level assassin poison of your choice. When you prepare vials of assassin poison during an extended rest, two of them can be 15th level.';
const T25 = 'You learn the recipe for a 25th-level assassin poison of your choice. When you prepare vials of assassin poison during an extended rest using your Poison Use feature, one can be up to 25th level and two can be up to 15th level.';
const T29 = 'You learn the recipe for another 25th level assassin poison of your choice. When you prepare vials of assassin poison during an extended rest using your Poison Use feature, two of them can be up to 25th level and one can be up to 15th level.';

const pick = (recipeId: string, recipeName: string, itemId: string, inPlaceOfDaily = false): PoisonRecipePick =>
  ({ key: `Class Feature:${recipeId}`, providerId: inPlaceOfDaily ? 'ID_CDJ_POWER_40006' : 'ID_FMP_CLASS_FEATURE_3538', recipeId, recipeName, itemId, inPlaceOfDaily });
const BLOOD = pick('BLOOD', 'Bloodroot Poison Recipe', 'I10053');
const GREEN = pick('GREEN', 'Greenblood Oil Recipe', 'I10055');
const NITH = pick('NITH', 'Nitharit Poison Recipe', 'I10057');
const LOTUS = pick('LOTUS', 'Black Lotus Recipe', 'I10059');
const LICH = pick('LICH', 'Lich Dust Recipe', 'I10061');
const REAVER = pick('REAVER', 'Dark Reaver Recipe', 'I10063');
const LEVELS: Record<string, number> = { BLOOD: 1, GREEN: 1, NITH: 1, LOTUS: 15, LICH: 15, REAVER: 25 };
const levelOf = (id: string) => LEVELS[id] ?? null;

test('Improved Poison Use texts → the higher-level vials (the "tier upgrade")', () => {
  assert.deepEqual([...highLevelVials([T1, T5, T9]).entries()], []);
  assert.deepEqual([...highLevelVials([T15]).entries()], [[15, 1]]);
  assert.deepEqual([...highLevelVials([T15, T19]).entries()], [[15, 2]]);
  assert.deepEqual([...highLevelVials([T15, T19, T25]).entries()].sort(), [[15, 2], [25, 1]]);
  assert.deepEqual([...highLevelVials([T15, T19, T25, T29]).entries()].sort(), [[15, 1], [25, 2]], 'Level 29 restates the allowance');
});

test('vial slots by level: 1 → [1]; 9 → [1,1,1]; 15 → [15,1,1]; 25 → [25,15,15]; 29 → [25,25,15]; a hybrid gets one per daily forgone, capped at its level', () => {
  const own = [BLOOD, GREEN];
  assert.deepEqual(poisonPlan(own, [T1], 1).slots, [1]);
  assert.deepEqual(poisonPlan(own, [T1, T5, T9], 9).slots, [1, 1, 1]);
  assert.deepEqual(poisonPlan(own, [T1, T5, T9, T15], 15).slots, [15, 1, 1]);
  assert.deepEqual(poisonPlan(own, [T1, T5, T9, T15, T19, T25], 25).slots, [25, 15, 15]);
  assert.deepEqual(poisonPlan(own, [T1, T5, T9, T15, T19, T25, T29], 29).slots, [25, 25, 15]);
  const hybrid = [pick('BLOOD', 'Bloodroot Poison Recipe', 'I10053', true), pick('LOTUS', 'Black Lotus Recipe', 'I10059', true)];
  assert.deepEqual(poisonPlan(hybrid, [], 15), { slots: [15, 15], executionerVials: 0, hybridVials: 2 });
});

test('the saved choice is carried (not the first recipe); a vial a level too low or one too many is refused with the reason', () => {
  const plan = poisonPlan([BLOOD, GREEN, NITH, LOTUS], [T1, T5, T9, T15], 15); // [15, 1, 1]
  const chosen = preparePoisons([BLOOD, GREEN, NITH, LOTUS], plan, levelOf, ['NITH', 'NITH', 'LOTUS']);
  assert.equal(chosen.chosen, true);
  assert.deepEqual(chosen.vials.map(v => [v.recipeId, v.count]).sort(), [['LOTUS', 1], ['NITH', 2]]);
  assert.deepEqual(chosen.notCarried, ['Bloodroot Poison Recipe', 'Greenblood Oil Recipe']);
  const tooHigh = preparePoisons([BLOOD, LOTUS, LICH], poisonPlan([BLOOD, LOTUS, LICH], [T1, T5, T9, T15], 15), levelOf, ['LOTUS', 'LICH']);
  assert.deepEqual(tooHigh.vials.map(v => v.recipeId), ['LOTUS']);
  assert.match(tooHigh.refused[0], /^Lich Dust \(level 15\): none of today's vials can be that level/);
  const tooMany = preparePoisons([BLOOD, GREEN], poisonPlan([BLOOD, GREEN], [T1], 1), levelOf, ['GREEN', 'BLOOD']);
  assert.deepEqual(tooMany.vials.map(v => v.recipeId), ['GREEN']);
  assert.match(tooMany.refused[0], /only 1 vial a day/);
  const unknown = preparePoisons([BLOOD], poisonPlan([BLOOD], [T1], 1), levelOf, ['REAVER']);
  assert.equal(unknown.chosen, false, 'nothing usable saved → the default');
  assert.deepEqual(unknown.vials.map(v => v.recipeId), ['BLOOD']);
  assert.match(unknown.refused[0], /not a recipe this character knows/);
});

test('no choice: the default fills the highest vial first, one of each recipe that fits before any repeats (highest level, then learning order)', () => {
  const all = [BLOOD, GREEN, LOTUS, REAVER];
  const d25 = preparePoisons(all, poisonPlan(all, [T1, T5, T9, T15, T19, T25], 25), levelOf, null);
  assert.equal(d25.chosen, false);
  assert.deepEqual(d25.vials.map(v => [v.recipeId, v.count]), [['REAVER', 1], ['LOTUS', 1], ['BLOOD', 1]]);
  const hybrid = [pick('BLOOD', 'Bloodroot Poison Recipe', 'I10053', true), pick('LOTUS', 'Black Lotus Recipe', 'I10059', true)];
  assert.deepEqual(preparePoisons(hybrid, poisonPlan(hybrid, [], 15), levelOf, null).vials.map(v => v.recipeId), ['LOTUS', 'BLOOD'], 'a hybrid: one vial of each recipe it took in place of a daily');
  const d1 = preparePoisons([BLOOD, GREEN], poisonPlan([BLOOD, GREEN], [T1, T5, T9], 9), levelOf, []);
  assert.deepEqual(d1.vials.map(v => [v.recipeId, v.count]), [['BLOOD', 2], ['GREEN', 1]], 'the 0.8.351 spread');
  assert.deepEqual(savedPoisonChoice({ preparedPoisons: ['A', 3, '', 'B'] }), ['A', 'B']);
  assert.equal(savedPoisonChoice({}), null);
});

test('an assassin paragon path: the prerequisite names the class or a name the build counts as (Executioner)', () => {
  assert.equal(prereqNamesClass('Executioner', new Set(['assassin', 'executioner'])), true);
  assert.equal(prereqNamesClass('Assassin, avenger, either the oath of enmity or assassin\'s shroud power', new Set(['assassin'])), true);
  assert.equal(prereqNamesClass('Fighter', new Set(['assassin', 'executioner'])), false);
  const bundle = [
    { internalId: 'ID_INTERNAL_GRANTS_HYBRID_EXECUTIONER', name: 'g', rules: [
      { tag: 'grant', attrs: { name: 'ID_INTERNAL_COUNTSASCLASS_ASSASSIN', type: 'CountsAsClass' } },
      { tag: 'grant', attrs: { name: 'ID_INTERNAL_COUNTSASCLASS_EXECUTIONER', type: 'CountsAsClass' } }] },
    { internalId: 'ID_INTERNAL_GRANTS_HYBRID_FIGHTER', name: 'f', rules: [{ tag: 'grant', attrs: { name: 'ID_INTERNAL_COUNTSASCLASS_FIGHTER', type: 'CountsAsClass' } }] },
  ] as never;
  assert.deepEqual(assassinPathClassNames({ channelClasses: ['assassin'], pathId: 'ID_FMP_PARAGON_PATH_812', pathName: 'Guild Executioner', prereqs: 'Executioner', bundle }),
    ['id_fmp_paragon_path_812', 'guild executioner']);
  assert.deepEqual(assassinPathClassNames({ channelClasses: ['assassin'], pathId: 'ID_FMP_PARAGON_PATH_1', pathName: 'Iron Vanguard', prereqs: 'Fighter', bundle }), [], 'the other half\'s path is not an assassin path');
});

test('Dread Smite selected again folds into one card with two uses; the hybrid rule line', () => {
  const card = (name: string) => ({ id: name, name, action: 'free', usage: { kind: 'encounter' }, keywords: [], kind: 'attack', area: { kind: 'personal' }, targets: { count: 'self' }, hit: [], miss: [], effect: [] }) as never;
  const lines: never[] = [];
  const kept = foldSecondUseCards([card('Dread Smite'), card('Dread Smite (Second Use)'), card('On My Mark')], lines);
  assert.deepEqual(kept.map((p: { name: string }) => p.name), ['Dread Smite', 'On My Mark']);
  assert.equal((kept[0] as { usage: { uses?: number } }).usage.uses, 2);
  assert.equal(lines.length, 1);
  const alone = foldSecondUseCards([card('Dread Smite (Second Use)')], []);
  assert.deepEqual(alone.map((p: { name: string }) => p.name), ['Dread Smite (Second Use)'], 'without the first it stays a card');
  const sel = (name: string, className: string) => ({ name, className });
  assert.ok(hybridEncounterRuleLine({ 'Encounter:0': sel('Dread Smite', 'Paladin'), 'Encounter:1': sel('Dread Smite (Second Use)', 'Paladin') }, 'Hybrid Blackguard|Warlord'));
  assert.equal(hybridEncounterRuleLine({ 'Encounter:0': sel('Dread Smite', 'Paladin'), 'Encounter:1': sel('Powerful Warning', 'Warlord') }, 'Hybrid Blackguard|Warlord'), null);
  assert.equal(hybridEncounterRuleLine({ 'Encounter:0': sel('A', 'Paladin'), 'Encounter:1': sel('B', 'Paladin') }, 'Paladin'), null, 'not a hybrid');
  assert.equal(hybridEncounterRuleLine({ 'Encounter:0': sel('A', 'Paladin') }, 'Hybrid Blackguard|Warlord'), null, 'one power: no rule');
});
