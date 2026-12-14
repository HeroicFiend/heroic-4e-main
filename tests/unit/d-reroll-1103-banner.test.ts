/**
 * 0.8.348 (lane D-REROLL): the roll windows' banners for the new offers — an ALLY's reroll of the roller's missed attack
 * (the banner names whose roll it is), and the damage reroll in the attacker's own hit window ("Reroll damage: …").
 *
 * The VttPage arms are evaluated from source with a fixed parameter list, as the other banner tests do.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rollAnswerWords, rollOptionLabel } from '../../packages/client/src/components/proving/triggerText.ts';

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

const names: Record<string, string> = { hero: 'Roman', cleric: 'Ilse', orc: 'Orc Raider' };
const nameOf = (id: string): string => names[id] ?? id;

test('a damage reroll in words', () => {
  assert.equal(rollAnswerWords({ rerollDamage: 'second' }), 'Reroll damage');
  assert.equal(rollAnswerWords({ rerollDamage: 'higher' }), 'Reroll damage, keep the better');
  assert.equal(rollOptionLabel({ powerId: 'rb', label: 'Rageblood Armor', actionCost: 'free', answer: { rerollDamage: 'higher' } }), 'Reroll damage, keep the better: Rageblood Armor');
});

test('an ally\'s reroll: the banner names the roller, not "Your roll"', () => {
  const arm = caseArm(script, 'attackRoll', 'const provingDecisionBeat');
  const model = new Function('d', 'base', 'nameOf', 'describeActionCost', 'DEF_WORD', 'rollAnswerWords', 'rollOptionLabel',
    `switch (d.kind) { case 'attackRoll':${arm}
 }`);
  const beat = model({
    id: 'dc-1', kind: 'attackRoll', forId: 'cleric', subjectId: 'hero', otherId: 'orc', vs: 'ac', natural: 4, bonus: 7, total: 11,
    options: [{ powerId: 'dfd', label: 'Death for Death', actionCost: 'immediateInterrupt', answer: { reroll: true, add: 3 } }],
  }, { kind: 'decision', id: 'dc-1' }, nameOf, () => 'Immediate interrupt', { ac: 'AC' }, rollAnswerWords, rollOptionLabel);
  assert.equal(beat.title, "Roman's roll: 4 (+7 = 11) vs AC");
  assert.match(beat.sub, /Against Orc Raider it misses as it stands\. Reroll \+3 with Death for Death\?$/);
  assert.deepEqual(beat.options.map((o: { label: string }) => o.label), ['Reroll +3: Death for Death', 'Keep the roll']);
  // The roller's own window still reads "Your roll".
  const own = model({ ...beat, id: 'dc-2', kind: 'attackRoll', forId: 'hero', subjectId: 'hero', otherId: 'orc', vs: 'ac', natural: 4, bonus: 7, total: 11,
    options: [{ powerId: 'ea', label: 'Elven Accuracy', actionCost: 'free', answer: { reroll: true } }] },
  { kind: 'decision', id: 'dc-2' }, nameOf, () => 'Free', { ac: 'AC' }, rollAnswerWords, rollOptionLabel);
  assert.equal(own.title, 'Your roll: 4 (+7 = 11) vs AC');
});

test('the attacker\'s hit window offers the damage reroll by what it does', () => {
  const arm = caseArm(script, 'attackHit', 'const provingDecisionBeat');
  const model = new Function('d', 'base', 'me', 'nameOf', 'describeActionCost', 'DEF_WORD', 'rollOptionLabel',
    `switch (d.kind) { case 'attackHit':${arm}
 }`);
  const beat = model({
    id: 'dc-3', kind: 'attackHit', forId: 'hero', side: 'attacker', attackerId: 'hero', targetId: 'orc', triggeringAllyId: null,
    natural: 15, total: 22, vs: 'ac', defense: 17, damage: 5, damageTypes: [], outcome: 'hit',
    options: [{ powerId: 'rb', label: 'Rageblood Armor', actionCost: 'free', answer: { rerollDamage: 'higher' } }],
  }, { kind: 'decision', id: 'dc-3' }, { name: 'Roman' }, nameOf, () => 'Free', { ac: 'AC' }, rollOptionLabel);
  assert.equal(beat.title, 'You hit Orc Raider for 5');
  assert.equal(beat.sub, 'Reroll damage, keep the better: Rageblood Armor?');
  assert.equal(beat.options[0].label, 'Reroll damage, keep the better: Rageblood Armor');
  // A plain on-hit rider keeps its words.
  const rider = model({ ...beat, id: 'dc-4', kind: 'attackHit', forId: 'hero', side: 'attacker', attackerId: 'hero', targetId: 'orc', natural: 15, total: 22, vs: 'ac', defense: 17, damage: 5, damageTypes: [], outcome: 'hit',
    options: [{ powerId: 'ps', label: 'Power Strike', actionCost: 'free' }] }, { kind: 'decision', id: 'dc-4' }, { name: 'Roman' }, nameOf, () => 'Free', { ac: 'AC' }, rollOptionLabel);
  assert.equal(rider.sub, 'Add Power Strike?');
  assert.equal(rider.options[0].label, 'Power Strike');
});
