/**
 * Both-hit escalation riders (ENG-6) — verbatim corpus Hit lines.
 *
 * Two jobs: (1) the conditional clause must STOP leaking into the
 * unconditional parse (Stunning Steel stunned every single-hit target),
 * and (2) parseBothHitRider must mechanize what it can and fail closed
 * on choices/replacements.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseHitEffects, parseBothHitRider, splitBothHitRiders,
} from '../../packages/shared/src/rules/hitEffects.js';

test('overreach fix: both-hit conditions no longer apply on a single hit (Stunning Steel)', () => {
  const hit = '1[W] + Dexterity modifier damage, and the target is immobilized (save ends). '
    + 'If both attacks hit, the target is stunned and immobilized (save ends both).';
  const base = parseHitEffects(hit);
  assert.ok(base.some(e => e.conditionId === 'immobilized'), 'base immobilized survives');
  assert.ok(!base.some(e => e.conditionId === 'stunned'), 'stunned is conditional — not in base');
  const rider = parseBothHitRider(hit);
  assert.ok(rider && !rider.choice);
  assert.deepEqual(rider!.effects.map(e => e.conditionId).sort(), ['immobilized', 'stunned']);
});

test('overreach fix: a clause-only power parses NO base effects (Untamed Outburst)', () => {
  const hit = '1[W] + Strength modifier damage. '
    + 'If both attacks hit, the target is dazed until the end of your next turn.';
  assert.equal(parseHitEffects(hit).length, 0);
  const rider = parseBothHitRider(hit);
  assert.deepEqual(rider!.effects.map(e => e.conditionId), ['dazed']);
});

test('split: clause comes out of base, sentence-scoped', () => {
  const s = splitBothHitRiders('A damage. If both attacks hit, the second slide increases to 3 squares. Trailing text.');
  assert.ok(!/both attacks/i.test(s.base));
  assert.ok(/Trailing text/.test(s.base), 'text after the clause sentence survives');
  assert.equal(s.bothHit, 'the second slide increases to 3 squares');
});

test('Plant to the Hilt: slide escalation parses as movement', () => {
  const rider = parseBothHitRider('1[W] + Strength modifier damage, and you slide the target '
    + '1 square to a square adjacent to you. If both attacks hit, the second slide increases to 3 squares');
  assert.ok(rider && !rider.choice);
  assert.deepEqual(rider!.effects[0]?.movement, { type: 'slide', distance: 3 });
});

test('Death Rend: extra dice mechanize', () => {
  const rider = parseBothHitRider('2[W] + Strength modifier damage. If both attacks hit, '
    + 'the target takes an extra 1d10 damage and is stunned until the end of your next turn.');
  assert.equal(rider!.extraDice, '1d10');
});

test('Two-Fanged Strike / Lashing Leaves: ability-mod escalations', () => {
  const tf = parseBothHitRider('1[W] + Strength modifier damage per attack. '
    + 'If both attacks hit, you deal extra damage equal to your Wisdom modifier.');
  assert.equal(tf!.abilityShort, 'wis');
  assert.equal(tf!.flatBonus, 0);
  const ll = parseBothHitRider('1[W] damage. If both attacks hit, the extra damage equals 1 + your Wisdom modifier');
  assert.equal(ll!.abilityShort, 'wis');
  assert.equal(ll!.flatBonus, 1);
});

test('choice and replacement clauses fail closed (Adaptable Maneuver, Pinning Arrow Rain)', () => {
  const am = parseBothHitRider('1[W] + Strength modifier damage. If both attacks hit, you can add 2[W] '
    + 'to the damage dealt or have the target take a -4 penalty to attack rolls (save ends).');
  assert.equal(am!.choice, true);
  assert.equal(am!.effects.length, 0);
  assert.equal(am!.extraDice, null);
  const par = parseBothHitRider('1[W] damage and the target is immobilized (save ends). If both attacks hit, '
    + 'add 2[W] to the damage dealt and the target is restrained instead of immobilized (save ends).');
  assert.equal(par!.choice, true, '"instead of" is a replacement — hands off');
});

test('Leonine Surge: both-miss clause surfaces separately', () => {
  const rider = parseBothHitRider('1[W] + Strength modifier damage. If both attacks hit, the target is '
    + 'knocked prone and takes extra damage equal to your Wisdom modifier. If both attacks miss, '
    + 'you grant combat advantage to the target until the end of your next turn.');
  assert.equal(rider!.abilityShort, 'wis');
  assert.ok(rider!.effects.some(e => e.conditionId === 'prone'));
  assert.ok(/combat advantage/.test(rider!.bothMiss ?? ''));
});

test('no clause → null; unrelated conditionals untouched', () => {
  assert.equal(parseBothHitRider('1[W] + Strength modifier damage.'), null);
  const eff = parseHitEffects('1[W] damage, and the target is dazed (save ends).');
  assert.deepEqual(eff.map(e => e.conditionId), ['dazed']);
});
