/**
 * An old-format compendium monster keeps all of its printed text on the stat block. (tracker
 * LvXlRtegbuXlX2McmLmf): the Orc Freak (Dungeon 157) showed Savage Strike without "Make two attacks" and with a
 * dangling "per attack.", Warrior's Surge as "Melee 1; + vs" with its effect and "usable only while bloodied" gone,
 * and "Speed 6" without "(8 while charging)". Fixtures: live compendium entries (2026-09-24).
 *
 * 0.8.318 review round:
 * - the implied "Melee 1" stays on the power — the engine's reach (the Accipitridae's Rake, printed with no attack
 *   roll, is its opportunity attack) — and the stat block leaves it off a power with no roll instead;
 * - a preamble is printed only when it is an attack-count clause (never range/target text or a table row);
 * - a "when …" inside the use condition ("usable only when charging") is not also a trigger;
 * - speed prints the book's way: "Speed 7 (ice walk), fly 7 (hover), overland flight 10".
 *
 * Run: node --import tsx --test tests/unit/monster-block-text-20260924.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseCompendiumMonster } from '../../packages/client/src/utils/compendiumMonster.ts';
import { formatMonsterSpeed, rangeOnlyLine, splitSpeedModifiers, isMovementMode, attackRangeText, rechargeLabel } from '../../packages/client/src/utils/monsterBlockText.ts';
import { compileMonster, monsterSetupFrom } from '../../packages/shared/src/combat/compileMonster.ts';
import { encounter, runner, pc, pathTo, cell } from '../../packages/shared/tests/combat/harness.ts';

const load = (file: string) => parseCompendiumMonster(JSON.parse(readFileSync(`tests/data/monsters/${file}`, 'utf8')))!;
const m = load('orc-freak-dun157.json');
const power = (mon: typeof m, name: string) => mon.powers.find(p => p.name === name)!;

test('Savage Strike keeps "Make two attacks" and its damage keeps "per attack"', () => {
  const p = power(m, 'Savage Strike');
  assert.equal(p.attackPreamble, 'Make two attacks');
  assert.equal(p.attackBonus, 6);
  assert.equal(p.hitDamage, '1d10+3 damage per attack');
  assert.match(p.hitEffect ?? '', /^If both attacks hit the same target/);
});

test('Warrior\'s Surge is an effect with its use condition; its implied reach is no line of its own', () => {
  const p = power(m, "Warrior's Surge");
  assert.equal(p.attackBonus, undefined);
  assert.equal(p.range, 'Melee 1', 'the ⚔ glyph still gives the engine its reach');
  assert.equal(rangeOnlyLine(p), null, 'the stat block prints no "Melee 1" line for it');
  assert.equal(p.requirement, 'usable only while bloodied');
  assert.equal(p.effect, 'The orc freak makes a melee basic attack and regains 9 hit points.');
  // A printed range with no roll still gets its line.
  assert.equal(rangeOnlyLine({ range: 'Close burst 2', attackBonus: undefined, attackType: 'close' }), 'Close burst 2');
  assert.equal(rangeOnlyLine({ range: 'Melee 1', attackBonus: 6, attackType: 'melee' }), null, 'an attack prints its range on the attack line');
});

test('the base speed keeps its note; movement modes print after it, the book\'s way', () => {
  assert.equal(m.speed, 6);
  assert.deepEqual(m.speedModifiers, ['8 while charging']);
  assert.equal(formatMonsterSpeed(m.speed, m.speedModifiers), '6 (8 while charging)');
  const dragon = load('adult-white-dragon.json');
  assert.equal(formatMonsterSpeed(dragon.speed, dragon.speedModifiers), '7 (ice walk), fly 7 (hover), overland flight 10');
  assert.equal(formatMonsterSpeed(8, ['fly 10 (hover)']), '8, fly 10 (hover)');
  assert.equal(formatMonsterSpeed(6, []), '6');
  assert.ok(isMovementMode('climb 4 (spider climb)') && !isMovementMode('swamp walk'));
  const battleaxe = power(m, 'Battleaxe');
  assert.equal(battleaxe.range, 'Melee 1', 'a basic attack still gets its implied reach');
  assert.equal(battleaxe.attackPreamble, undefined);
});

test('the builder\'s speed field splits only on the commas between entries', () => {
  assert.deepEqual(splitSpeedModifiers('8 while charging, fly 8 (clumsy, altitude limit 2), swim 6'),
    ['8 while charging', 'fly 8 (clumsy, altitude limit 2)', 'swim 6']);
  assert.deepEqual(splitSpeedModifiers(''), []);
  assert.deepEqual(splitSpeedModifiers(undefined), []);
  const field = readFileSync('packages/client/src/components/monster/MonsterAbilitiesStep.vue', 'utf8');
  assert.match(field, /store\.monster\.speedModifiers = splitSpeedModifiers\(v\);/);
  const library = readFileSync('packages/client/src/composables/useMonsterLibrary.ts', 'utf8');
  assert.match(library, /speedModifiers: splitSpeedModifiers\(f\['SpeedModifiers'\]\)/);
});

test('a preamble is an attack-count clause, never range or target text or a table row', () => {
  const overseer = load('aboleth-overseer.json');
  assert.equal(power(overseer, 'Dominate').attackPreamble, undefined, '"Range 10; targets a dazed humanoid" is no preamble');
  assert.equal(power(overseer, 'Enslave').attackPreamble, undefined);
  const agent = load('agent-of-the-eye.json');
  assert.equal(power(agent, 'Eye Ray').attackPreamble, undefined, 'an eye-ray table row is no preamble');
  const synthetic = parseCompendiumMonster({
    id: 'x', name: 'Test Orc', level: 3,
    description: "<h1 class=monster>Test Orc<br><span class=type>Medium natural humanoid</span><br><span class=level>Level 3 Brute</span></h1>"
      + "<p class=flavor><b>HP</b> 50; <b>Bloodied</b> 25<br><b>AC</b> 15; <b>Fortitude</b> 16, <b>Reflex</b> 13, <b>Will</b> 12<br><b>Speed</b> 6</p>"
      + "<p class='flavor alt'>⚔ <b>Claw Flurry</b> (standard, at-will)</p><p class=flavorIndent>The test orc makes three claw attacks; +6 vs AC; 1d8+2 damage per attack.</p>",
  })!;
  assert.equal(power(synthetic, 'Claw Flurry').attackPreamble, 'The test orc makes three claw attacks');
});

test('Hateful Charge: "usable only when charging" is its requirement, not also a trigger', () => {
  const reaper = load('abhorrent-reaper.json');
  const p = power(reaper, 'Hateful Charge');
  assert.equal(p.requirement, 'usable only when charging');
  assert.equal(p.triggerCondition, undefined);
});

test('the Accipitridae\'s Rake (a melee basic printed with no attack roll) is its opportunity attack again', () => {
  const bird = load('accipitridae-og.json');
  const rake = compileMonster(bird).powers.find(p => p.name === 'Rake')!;
  assert.deepEqual(rake.area, { kind: 'melee', reach: 1 });
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 4, y: 5, elev: 0 }, maxHp: 100, speed: 6 }),
    { ...monsterSetupFrom(bird, { id: 'bird', pos: { x: 5, y: 5, elev: 0 } }), initiativeBonus: -50 },
  ] }));
  r.start();
  if (r.turn() !== 'hero') r.untilTurn('hero');
  r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(4, 5), cell(2, 5)), mode: 'walk' });
  assert.ok(r.at('hero').hp < 100, `walking away provokes the Rake (hero at ${r.at('hero').hp})`);
});

test('the stat block and its copies read the one helper', () => {
  const block = readFileSync('packages/client/src/components/monster/MonsterStatBlock.vue', 'utf8');
  assert.match(block, /v-if="power\.attackType && power\.attackBonus != null"/);
  assert.match(block, /v-else-if="rangeOnlyLine\(power\)"/);
  assert.match(block, /<div v-if="power\.effect" class="sb-power-body"><em>Effect:<\/em>/);
  assert.match(block, /power\.requirement/);
  assert.match(block, /power\.attackPreamble/);
  assert.match(block, /formatMonsterSpeed\(m\.speed, m\.speedModifiers\)/);
  assert.match(block, /\{\{ attackRangeText\(power\) \}\}; \+\{\{ power\.attackBonus \}\}/);
  assert.match(block, /return rechargeLabel\(p\);/);
  assert.match(readFileSync('packages/client/src/components/monster/MonsterReviewStep.vue', 'utf8'), /formatMonsterSpeed\(m\.speed, m\.speedModifiers\)/);
  assert.match(readFileSync('packages/client/src/export/exportRoll20MonsterMacros.ts', 'utf8'), /formatMonsterSpeed\(m\.speed, m\.speedModifiers\)/);
});

test('0.8.318: "Range 10; targets a dazed humanoid" keeps its range and prints its targets; the kit keeps a target it can use', () => {
  const overseer = load('aboleth-overseer.json');
  const dominate = power(overseer, 'Dominate');
  assert.equal(dominate.range, 'Ranged 10');
  assert.equal(dominate.targets, undefined, 'a restriction the engine cannot check is not handed to the kit');
  assert.equal(dominate.targetText, 'a dazed humanoid');
  assert.equal(attackRangeText(dominate), 'Ranged 10 (a dazed humanoid)');
  const enslave = power(overseer, 'Enslave');
  assert.equal(enslave.range, 'Ranged 5');
  assert.equal(enslave.targets, 'a dominated creature');
  const kit = compileMonster(overseer);
  const kitEnslave = kit.powers.find(p => p.name === 'Enslave')!;
  assert.deepEqual(kitEnslave.area, { kind: 'ranged', range: 5 });
  assert.deepEqual(kitEnslave.targets.predicate, { kind: 'target.has', condition: 'dominated' });
  assert.equal(kit.powers.find(p => p.name === 'Dominate')!.targets.predicate, undefined, 'the aboleth can still dominate');
});

test('0.8.318: "(standard, recharges when first bloodied)" is a recharge condition, not a trigger; targets and swim print', () => {
  const overseer = load('aboleth-overseer.json');
  const slime = power(overseer, 'Psychic Slime');
  assert.equal(slime.rechargeCondition, 'when first bloodied');
  assert.equal(slime.triggerCondition, undefined);
  assert.equal(rechargeLabel(slime), 'Recharge when first bloodied');
  assert.equal(rechargeLabel({ rechargeValue: 5 }), 'Recharge 5+');
  assert.deepEqual(compileMonster(overseer).powers.find(p => p.name === 'Psychic Slime')!.usage, { kind: 'rechargeWhenBloodied' });
  assert.equal(attackRangeText(slime), 'Close burst 10 (enemies)');
  assert.equal(formatMonsterSpeed(overseer.speed, overseer.speedModifiers), '5, swim 10');
});
