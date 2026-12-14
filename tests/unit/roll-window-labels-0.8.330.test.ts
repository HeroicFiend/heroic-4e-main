/**
 * 0.8.330 (lane pn-damage-interrupts): the roll windows say what each card does to the roll. The attack roll's stage-one
 * window called every answer a reroll ("Reroll: Heroic Effort" for a +4 to the same die); the failed-save window (new in
 * 0.8.330) showed only "A saving throw failed".
 *
 * The helpers are imported; the VttPage `attackRoll` arm is evaluated from source, as the other banner tests do.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { failedSaveBanner, rollAnswerWords, rollOptionLabel } from '../../packages/client/src/components/proving/triggerText.ts';

const text = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
const script = text.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

function caseArm(source: string, kind: string, after: string): string {
  const from = source.indexOf(after);
  assert.ok(from > 0, `anchor ${after} not found`);
  const start = source.indexOf(`case '${kind}':`, from);
  assert.ok(start > 0, `case '${kind}' not found after ${after}`);
  const rest = source.slice(start + `case '${kind}':`.length);
  const end = rest.search(/\n\s*(case '|default:)/);
  assert.ok(end > 0, `end of case '${kind}' not found`);
  return rest.slice(0, end);
}

test('what an option does, in table words', () => {
  assert.equal(rollAnswerWords({ add: 4 }), '+4');
  assert.equal(rollAnswerWords({ addDice: '1d6' }), '+1d6');
  assert.equal(rollAnswerWords({ reroll: true }), 'Reroll');
  assert.equal(rollAnswerWords({ reroll: true, add: 2 }), 'Reroll +2');
  assert.equal(rollAnswerWords({ rollTwice: true }), 'Roll twice');
  assert.equal(rollAnswerWords({ succeed: true }), 'Succeeds');
  assert.equal(rollAnswerWords({ succeed: true, as20: true }), 'Counts as a 20');
  assert.equal(rollAnswerWords(undefined), null);
  assert.equal(rollOptionLabel({ powerId: 'he', label: 'Heroic Effort', actionCost: 'none', answer: { add: 4 } }), '+4: Heroic Effort');
  assert.equal(rollOptionLabel({ powerId: 'ea', label: 'Elven Accuracy', actionCost: 'free', answer: { reroll: true } }), 'Reroll: Elven Accuracy');
  assert.equal(rollOptionLabel({ powerId: 'x', label: 'Old Window', actionCost: 'free' }, 'Reroll'), 'Reroll: Old Window');
});

test('the attack roll window: "+4: Heroic Effort", not "Reroll: Heroic Effort"', () => {
  const arm = caseArm(script, 'attackRoll', 'const provingDecisionBeat');
  const model = new Function('d', 'base', 'nameOf', 'describeActionCost', 'DEF_WORD', 'rollAnswerWords', 'rollOptionLabel',
    `switch (d.kind) { case 'attackRoll':${arm}
 }`);
  const beat = model({
    id: 'dc-1', kind: 'attackRoll', forId: 'hero', otherId: 'orc', vs: 'ac', natural: 9, bonus: 7, total: 16,
    options: [{ powerId: 'he', label: 'Heroic Effort', actionCost: 'none', answer: { add: 4 } }],
  }, { kind: 'decision', id: 'dc-1' }, () => 'Orc', () => 'No action', { ac: 'AC' }, rollAnswerWords, rollOptionLabel);
  assert.equal(beat.options[0].label, '+4: Heroic Effort');
  assert.match(beat.sub, /\+4 with Heroic Effort\?$/);
  assert.equal(beat.options[1].label, 'Keep the roll');
});

test('the failed-save window names the saver, the roll and what the card does', () => {
  const b = failedSaveBanner({
    options: [{ powerId: 'tl', label: "Tymora's Luck", actionCost: 'none', answer: { reroll: true, add: 2 } }],
    saveRoll: { natural: 5, total: 5, against: 'hex' }, declineLabel: 'Save it for later',
  }, 'Kaevaris');
  assert.equal(b.title, "Kaevaris's saving throw: 5 (total 5) fails as it stands");
  assert.equal(b.sub, "Against hex. Reroll +2 with Tymora's Luck?");
  assert.deepEqual(b.options.map(o => o.label), ["Reroll +2: Tymora's Luck", 'Save it for later']);
  const death = failedSaveBanner({ options: [{ powerId: 'hb', label: 'Hope Beyond Death', actionCost: 'immediateInterrupt', answer: { succeed: true, as20: true } }], saveRoll: { natural: 4, total: 4, against: 'dying', death: true } }, 'Your');
  assert.equal(death.title, 'Your death saving throw: 4 (total 4) fails as it stands');
  assert.deepEqual(death.options.map(o => o.label), ['Counts as a 20: Hope Beyond Death', 'Let it fail']);
});
