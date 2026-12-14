import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkRitualLegality } from '../../packages/shared/src/rules/rituals.ts';

test('ritual: clean when caster has ritual casting and level is fine', () => {
  const r = checkRitualLegality({ ritualLevel: 4, characterLevel: 5, hasRitualCasting: true });
  assert.equal(r.ok, true);
  assert.deepEqual(r.notes, []);
});

test('ritual: flags missing Ritual Caster', () => {
  const r = checkRitualLegality({ ritualLevel: 1, characterLevel: 5, hasRitualCasting: false });
  assert.equal(r.ok, false);
  assert.match(r.notes[0], /Ritual Caster/);
});

test('ritual: flags above-level even when castable', () => {
  const r = checkRitualLegality({ ritualLevel: 10, characterLevel: 5, hasRitualCasting: true });
  assert.equal(r.ok, false);
  assert.match(r.notes[0], /above your current level/);
});

test('ritual: both advisories can fire together', () => {
  const r = checkRitualLegality({ ritualLevel: 12, characterLevel: 3, hasRitualCasting: false });
  assert.equal(r.notes.length, 2);
});

test('alchemical formula: needs Alchemist, not Ritual Caster', () => {
  // A caster without Alchemist gets the alchemy note, not the ritual-caster note.
  const r = checkRitualLegality({ ritualLevel: 5, ritualType: 'Alchemical Formula', characterLevel: 6, hasRitualCasting: true, hasAlchemy: false });
  assert.equal(r.ok, false);
  assert.match(r.notes[0], /Alchemist/);
  const ok = checkRitualLegality({ ritualLevel: 5, ritualType: 'Alchemical Formula', characterLevel: 6, hasRitualCasting: false, hasAlchemy: true });
  assert.equal(ok.ok, true);
});

test('martial practice: needs martial-practice access', () => {
  const r = checkRitualLegality({ ritualLevel: 4, ritualType: 'Martial Practice', characterLevel: 6, hasRitualCasting: false });
  assert.match(r.notes[0], /Martial Practice/);
  assert.equal(checkRitualLegality({ ritualLevel: 4, ritualType: 'Martial Practice', characterLevel: 6, hasRitualCasting: false, hasMartialPractice: true }).ok, true);
});

test('unleveled ritual (null level) never triggers the level advisory', () => {
  const r = checkRitualLegality({ ritualLevel: null, characterLevel: 1, hasRitualCasting: true });
  assert.equal(r.ok, true);
});
