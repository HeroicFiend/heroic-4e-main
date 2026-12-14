import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  skillTakesArmorPenalty, totalArmorCheckPenalty, totalArmorSpeedPenalty,
} from '../../packages/shared/src/rules/skills.ts';

/**
 * Armor check penalty (PHB 212): armor/shield Check values penalize
 * Str/Dex/Con-based skill checks; armor Speed values reduce speed. These
 * were silently unapplied — every plate character had inflated Athletics/
 * Stealth and full speed.
 */

test('ACP applies to Str/Dex/Con skills only', () => {
  assert.equal(skillTakesArmorPenalty('Athletics'), true);   // Str
  assert.equal(skillTakesArmorPenalty('Stealth'), true);     // Dex
  assert.equal(skillTakesArmorPenalty('Endurance'), true);   // Con
  assert.equal(skillTakesArmorPenalty('Arcana'), false);     // Int
  assert.equal(skillTakesArmorPenalty('Perception'), false); // Wis
  assert.equal(skillTakesArmorPenalty('Bluff'), false);      // Cha
});

test('armor and shield check penalties stack; unequipped items ignored', () => {
  const items = [
    { equippedSlot: 'armor', checkPenalty: -2 },   // plate
    { equippedSlot: 'shield', checkPenalty: -2 },  // heavy shield
    { checkPenalty: -2 },                          // in the bag — no slot
    { equippedSlot: 'mainHand', checkPenalty: -2 },// wrong slot type
  ];
  assert.equal(totalArmorCheckPenalty(items), -4);
  assert.equal(totalArmorCheckPenalty([]), 0);
  assert.equal(totalArmorCheckPenalty([{ equippedSlot: 'armor' }]), 0); // no Check field (cloth)
});

test('speed penalty comes from equipped armor only', () => {
  assert.equal(totalArmorSpeedPenalty([{ equippedSlot: 'armor', speedPenalty: -1 }]), -1);
  assert.equal(totalArmorSpeedPenalty([{ equippedSlot: 'shield', speedPenalty: -1 }]), 0);
  assert.equal(totalArmorSpeedPenalty([]), 0);
});

test('positive values never leak through (data hygiene guard)', () => {
  assert.equal(totalArmorCheckPenalty([{ equippedSlot: 'armor', checkPenalty: 2 }]), 0);
  assert.equal(totalArmorSpeedPenalty([{ equippedSlot: 'armor', speedPenalty: 1 }]), 0);
});
