/**
 * 0.8.365 (lane R2 item 12): the sentence kinds the table's line reader (utils/riderEffect readLineEffects) still called
 * unseen, where one kind covers more than one printed sentence. Sentences from the local compendium (2026-12-06).
 *
 * Run: node --import tsx --test tests/unit/r2-line-kinds-1206.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readLineEffects } from '../../packages/client/src/utils/riderEffect.ts';

const read = (t: string, line: 'hit' | 'effect' = 'effect') => readLineEffects(t, { line, abilities: {} });
const who = (t: string) => { const r = read(t); assert.deepEqual(r.unseen, [], t); return r.effects.map(e => e.who); };

test('a weapon the power targets: the creature wielding it (the target), with the numbers it carries', () => {
  const r = read('Until the end of your next turn, weapon attacks made with the target weapon have combat advantage and gain a +4 power bonus to damage rolls.');
  assert.deepEqual(r.effects.map(e => [e.who, e.bonuses]), [['target', { damage: 4 }]]);
  assert.deepEqual(who('Until the end of your next turn, the next weapon attack made with the target weapon deals 2d6 thunder damage to one target of the attack, regardless of whether the attack hits or misses.'), ['target']);
  assert.deepEqual(who('Until the end of the encounter, attacks with the target score critical hits on rolls of 18 or higher.'), ['target']);
});

test('"Choose one enemy … to become its prey": the creature chosen', () => {
  assert.deepEqual(who('Choose one enemy adjacent to the killer to become its prey until the end of the encounter.'), ['target']);
  assert.deepEqual(who("Choose one enemy adjacent to each weird to become the weird's prey until the end of the encounter."), ['target']);
});

test('an ally with a word before it, and "all targets"', () => {
  assert.deepEqual(who('Each bloodied ally within the zone gains regeneration 5 while within the zone.'), ['allies']);
  assert.deepEqual(who('Each beast ally and plant ally within the zone gains a +2 power bonus to attack rolls until the end of the encounter.'), ['allies']);
  const all = read('Until the end of your next turn, all targets gain a +2 power bonus to speed and a +1 power bonus to saving throws.');
  assert.deepEqual(all.effects.map(e => [e.who, e.bonuses]), [['target', { speed: 2, save: 1 }]]);
});

test('"whenever each target …", "any time one of the targets …": the targets', () => {
  assert.deepEqual(who('Until the end of the encounter, whenever the targets are within 5 squares of each other, neither grants combat advantage for being flanked unless both are flanked.'), ['target']);
  assert.deepEqual(who('Until the end of the encounter, any time one of the targets takes damage, the other target can choose to take half that damage in the first target\'s stead.'), ['target']);
});

test('squares, not creatures: off the creature count', () => {
  for (const t of ['Each square in the burst becomes difficult terrain until the end of your next turn.', 'One square in range becomes difficult terrain until the end of the encounter.',
    'Until the end of your next turn, those squares are blocking terrain that is up to 2 squares high.', 'Until the end of your next turn, the two squares are considered to be adjacent to each other for the purpose of movement or making melee attacks.',
    "The power's area becomes a zone that lasts until the end of your next turn or until you end it as a minor action."]) {
    const r = read(t);
    assert.deepEqual([r.unseen.length, r.effects.length, r.offCreature.length], [0, 0, 1], t);
  }
});

test('a condition taken off leaves nothing', () => {
  for (const t of ['If the target is marked, the marked condition ends.', 'If you are marked, end that condition.', 'In addition, if you are marked, that condition ends.']) {
    const r = read(t, 'hit');
    assert.deepEqual([r.unseen.length, r.effects.length], [0, 0], t);
  }
  // a mark laid is still a mark
  assert.ok(read('The target is marked until the end of your next turn.', 'hit').effects.length > 0);
});

test('"+1 power bonus to damage rolls and saving throws": the same number on both rolls (found by the two-seat probe)', () => {
  const r = read('Until the end of the encounter, you and any ally within 5 squares of you gain a +1 power bonus to damage rolls and saving throws.');
  assert.deepEqual(r.effects.map(e => [e.who, e.bonuses]), [['selfAndAllies', { damage: 1, save: 1 }]]);
});
