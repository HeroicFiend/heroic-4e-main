/**
 * 0.8.361 — the Encounter Tracker's level adjuster (Discord): the DMG p.174 procedure.
 * Run: node --import tsx --test tests/unit/monster-level-scale.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  clampLevelAdjust, damageShift, hpPerLevel, rowLevelStep, scaleMonster, shiftDamageText,
} from '../../packages/client/src/utils/monsterLevelScale.ts';

test('hit points per level follow the role, doubled for an elite, four times for a solo, none for a minion', () => {
  assert.equal(hpPerLevel('Skirmisher'), 8);
  assert.equal(hpPerLevel('Brute'), 10);
  assert.equal(hpPerLevel('Artillery'), 6);
  assert.equal(hpPerLevel('Elite Lurker'), 12);
  assert.equal(hpPerLevel('Solo Soldier'), 32);
  assert.equal(hpPerLevel('Minion Skirmisher'), 0);
});

test('damage moves 1 for every two levels, and the printed line says so', () => {
  assert.equal(damageShift(1), 0);
  assert.equal(damageShift(2), 1);
  assert.equal(damageShift(-3), -1);
  assert.equal(shiftDamageText('2d8 + 5 fire damage', 1), '2d8 + 6 fire damage');
  assert.equal(shiftDamageText('1d10 damage', 2), '1d10 + 2 damage');
  assert.equal(shiftDamageText('1d10 + 1 damage', -1), '1d10 damage');
  assert.equal(shiftDamageText('6 damage', 1), '7 damage');
  assert.equal(shiftDamageText('the target is dazed', 2), 'the target is dazed');
});

test('the change stays within five levels and never goes below level 1', () => {
  assert.equal(clampLevelAdjust(10, 9), 5);
  assert.equal(clampLevelAdjust(10, -9), -5);
  assert.equal(clampLevelAdjust(3, -5), -2);
});

test('a stat block two levels up: attack, defenses, hit points, damage and XP', () => {
  const guard = {
    name: 'Hobgoblin Battle Guard', level: 3, role: 'soldier', groupRole: 'standard', hp: 49, bloodiedValue: 24, xp: 150,
    ac: 19, fortitude: 17, reflex: 15, will: 15,
    powers: [{ name: 'Flail', attackBonus: 8, hitDamage: '1d10 + 5 damage' }, { name: 'Share Shield' }],
  } as never;
  const up = scaleMonster(guard, 2) as unknown as { level: number; hp: number; bloodiedValue: number; ac: number; will: number; xp: number; powers: Array<{ attackBonus?: number; hitDamage?: string }> };
  assert.equal(up.level, 5);
  assert.equal(up.hp, 65);
  assert.equal(up.bloodiedValue, 32);
  assert.equal(up.ac, 21);
  assert.equal(up.will, 17);
  assert.equal(up.xp, 200);
  assert.equal(up.powers[0].attackBonus, 10);
  assert.equal(up.powers[0].hitDamage, '1d10 + 6 damage');
  assert.equal(up.powers[1].attackBonus, undefined);
  assert.equal(scaleMonster(guard, 0), guard, 'no change returns the same block');
});

test('a tracker row steps one level at a time and keeps its wound', () => {
  const row = { level: 5, role: 'Brute', hp: 40, maxHp: 78, ac: 17, fortitude: 18, reflex: 16, will: 15 };
  const up = rowLevelStep(row, 1);
  assert.deepEqual(up, { level: 6, maxHp: 88, hp: 50, ac: 18, fortitude: 19, reflex: 17, will: 16 });
  const back = rowLevelStep({ ...row, ...up }, -1);
  assert.deepEqual(back, { level: 5, maxHp: 78, hp: 40, ac: 17, fortitude: 18, reflex: 16, will: 15 });
  const minion = rowLevelStep({ level: 5, role: 'Minion Skirmisher', hp: 1, maxHp: 1, ac: 19, fortitude: 18, reflex: 17, will: 16 }, 1);
  assert.equal(minion.maxHp, 1);
  assert.equal(minion.ac, 20);
});
