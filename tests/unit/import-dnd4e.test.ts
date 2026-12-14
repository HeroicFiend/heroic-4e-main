import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyPowerUsage, assignPowerSlots } from '../../packages/client/src/utils/importPowerSlots.ts';

/**
 * Regression: .dnd4e imports dropped every utility power (a user's Alek
 * Cor'daren and Zorro characters). Utility powers carry ordinary usages
 * ("Encounter", "At-Will"), so grouping by usage pushed them into attack
 * slots past the real slot count where the builder never displays them.
 * Utilities must group by POWER TYPE, and slots must fill lowest-level-first
 * to line up with the builder's level-ordered slots.
 */

test('utility powers classify as Utility regardless of usage', () => {
  // Dimension Warp — Swordmage Utility 2, Encounter usage
  assert.equal(classifyPowerUsage('Utility', 'Encounter'), 'Utility');
  // Rapid Escape — Acrobatics (skill power) Utility 10, At-Will usage
  assert.equal(classifyPowerUsage('Utility', 'At-Will'), 'Utility');
  // Daily-usage utility
  assert.equal(classifyPowerUsage('Utility', 'Daily'), 'Utility');
});

test('attack powers classify by usage', () => {
  assert.equal(classifyPowerUsage('Attack', 'At-Will'), 'At-Will');
  assert.equal(classifyPowerUsage('Attack', 'Encounter (Special)'), 'Encounter');
  assert.equal(classifyPowerUsage('Attack', 'Daily'), 'Daily');
  // Missing power type still slots attacks correctly
  assert.equal(classifyPowerUsage(null, 'Encounter'), 'Encounter');
});

test('slots fill lowest-level-first regardless of resolution order', () => {
  const slots = assignPowerSlots([
    { id: 'c', internalId: 'IC', name: 'Utility 22', level: 22, usage: 'Utility' },
    { id: 'a', internalId: 'IA', name: 'Utility 2', level: 2, usage: 'Utility' },
    { id: 'b', internalId: 'IB', name: 'Utility 10', level: 10, usage: 'Utility' },
  ]);
  assert.equal(slots['Utility:0'].name, 'Utility 2');
  assert.equal(slots['Utility:1'].name, 'Utility 10');
  assert.equal(slots['Utility:2'].name, 'Utility 22');
});

test('mixed usages land in separate slot groups', () => {
  const slots = assignPowerSlots([
    { id: '1', internalId: 'I1', name: 'Booming Blade', level: 1, usage: 'At-Will' },
    { id: '2', internalId: 'I2', name: 'Dimension Warp', level: 2, usage: 'Utility' },
    { id: '3', internalId: 'I3', name: 'Chilling Blow', level: 1, usage: 'Encounter' },
    { id: '4', internalId: 'I4', name: 'Frost Backlash', level: 1, usage: 'Daily' },
  ]);
  assert.equal(slots['At-Will:0'].name, 'Booming Blade');
  assert.equal(slots['Utility:0'].name, 'Dimension Warp');
  assert.equal(slots['Encounter:0'].name, 'Chilling Blow');
  assert.equal(slots['Daily:0'].name, 'Frost Backlash');
  assert.equal(Object.keys(slots).length, 4);
});

test('unleveled powers sort ahead of leveled ones without crashing', () => {
  const slots = assignPowerSlots([
    { id: 'x', internalId: 'IX', name: 'Leveled', level: 6, usage: 'Utility' },
    { id: 'y', internalId: 'IY', name: 'Unleveled', level: null, usage: 'Utility' },
  ]);
  assert.equal(slots['Utility:0'].name, 'Unleveled');
  assert.equal(slots['Utility:1'].name, 'Leveled');
});
