/**
 * 0.8.363 (hjjxujOo — "Add Runepriest attack riders to VTT"). A runepriest's runic card offers Rune of
 * Destruction or Rune of Protection at each use (Rune Master: "you first choose one of the runes noted in the power …
 * The moment you choose the rune, you enter its rune state"). The table reads the choice the way the delve's seat does
 * (heroSetup featureRiderOptions / withRiderOption) and lays the picked line as a timed effect (utils/riderEffect).
 * Texts: local compendium, 2026-12-05.
 *
 * Run: node --import tsx --test tests/unit/rune-riders-1205.test.ts
 */
import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { featureRiderOptions, withRiderOption } from '../../packages/client/src/proving/heroSetup.ts';
import { readRiderEffect } from '../../packages/client/src/utils/riderEffect.ts';

const RUNE_MASTER = "Some of your powers have the runic keyword. When you are going to use a runic power, you first choose one of the runes noted in the power—either the rune of destruction or the rune of protection—and then use the power, applying the chosen rune's effects. The moment you choose the rune, you enter its rune state. You remain in that rune state until you enter another rune state or until the end of the encounter.";
const FEATURES = [
  { name: 'Rune Master', text: RUNE_MASTER },
  { name: 'Rune of Destruction', text: 'Allies gain a +1 bonus to attack rolls against enemies that are adjacent to you or to any other runepriests who are in this rune state.' },
  { name: 'Rune of Protection', text: 'While adjacent to you, allies gain resist 2 to all damage. The resistance increases to 4 at 11th level and 6 at 21st level.' },
];
const RUNE_OF_MENDING = {
  Effect: 'You and each ally in the burst can spend a healing surge.',
  ' Rune of Destruction': 'You and each ally in the burst gain a +1 power bonus to attack rolls until the end of your next turn.',
  ' Rune of Protection': 'You and each ally in the burst gain a +1 bonus to all defenses until the end of your next turn.',
};
const EXECUTIONERS_CALL = {
  Hit: '1[W] + Strength modifier damage.',
  ' Rune of Destruction': 'You gain a +2 bonus to the damage roll.',
  ' Rune of Protection': 'The target takes a -2 penalty to attack rolls until the end of your next turn.',
};

test('a runepriest is offered both runes on a runic card; a hero without Rune Master is offered none', () => {
  assert.deepEqual(featureRiderOptions(RUNE_OF_MENDING, FEATURES).map(o => o.feature), ['Rune of Destruction', 'Rune of Protection']);
  assert.deepEqual(featureRiderOptions(RUNE_OF_MENDING, FEATURES.slice(1)), []);
});

test("the picked rune's line goes where the seat places it: under the Effect, or under the Hit on a Hit-only card", () => {
  const [, prot] = featureRiderOptions(RUNE_OF_MENDING, FEATURES);
  assert.match(withRiderOption({ hitLine: null, effectLine: RUNE_OF_MENDING.Effect }, prot, 1).effectLine ?? '', /spend a healing surge\. You and each ally in the burst gain a \+1 bonus to all defenses/);
  const [, ecProt] = featureRiderOptions(EXECUTIONERS_CALL, FEATURES);
  assert.match(withRiderOption({ hitLine: EXECUTIONERS_CALL.Hit, effectLine: null }, ecProt, 1).hitLine ?? '', /damage\. The target takes a -2 penalty/);
});

test('the line becomes a timed effect on the creatures it names, with the defense numbers the table counts', () => {
  assert.deepEqual(readRiderEffect(RUNE_OF_MENDING[' Rune of Protection']), {
    who: 'selfAndAllies', duration: 'untilEndOfNextTurn', bonuses: { all: 1 }, text: RUNE_OF_MENDING[' Rune of Protection'],
  });
  const ec = readRiderEffect(EXECUTIONERS_CALL[' Rune of Protection']);
  assert.equal(ec?.who, 'target');
  assert.equal(ec?.duration, 'untilEndOfNextTurn');
  // 0.8.363 (T2 item 6): the attack penalty counts on the holder's attack rolls (it is not a defense number).
  assert.deepEqual(ec?.bonuses, { attack: -2 });
  const wdb = readRiderEffect('Until the end of your next turn, each ally you can see gains a power bonus to all defenses equal to your Wisdom modifier.', { Wis: 18 });
  assert.deepEqual([wdb?.who, wdb?.bonuses], ['allies', { all: 4 }]);
  // No clock: the use's own moment, only said.
  assert.equal(readRiderEffect(EXECUTIONERS_CALL[' Rune of Destruction']), null);
  assert.equal(readRiderEffect('You slide the target 2 squares.'), null);
});
