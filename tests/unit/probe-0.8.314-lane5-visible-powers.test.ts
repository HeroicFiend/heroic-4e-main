/**
 * Lane 5 probe (0.8.314) — trying to break `visiblePowers` (packages/client/src/utils/mm3Block.ts): the generic
 * Melee/Ranged Basic Attack lines, the Bull Rush/Grab "invested only" gate, and cards that mark themselves as a
 * basic attack via the card's own text.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { basicOf, visiblePowers, type Mm3Card, type StatBlockPower } from '../../packages/client/src/utils/mm3Block.ts';

const generic = (name: string, mode: 'melee' | 'ranged' | null, extra: Partial<Mm3Card> = {}): StatBlockPower =>
  ({ usage: 'at-will', basic: mode, card: { name, usage: 'At-Will', actionType: 'Standard Action', attackType: mode === 'ranged' ? 'Ranged weapon' : 'Melee weapon', ...extra } });

// (a) A warlock's Eldritch Blast card whose OWN text says it can be used as a ranged basic attack.
test('(a) Eldritch Blast marked as a ranged basic via the card\'s own special text: no generic Ranged Basic Attack line, Eldritch Blast is the basic', () => {
  const eldritchBlast: StatBlockPower = {
    usage: 'at-will',
    card: { name: 'Eldritch Blast', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Ranged 10', special: 'This power can be used as a ranged basic attack.' },
  };
  const meleeGeneric = generic('Melee Basic Attack', 'melee');
  const rangedGeneric = generic('Ranged Basic Attack', 'ranged');
  const all = [meleeGeneric, rangedGeneric, eldritchBlast];
  const names = visiblePowers(all).map(p => p.card.name);
  assert.deepEqual(names, ['Melee Basic Attack', 'Eldritch Blast'], 'ranged is covered by Eldritch Blast, so the generic ranged line drops; melee is still uncovered and stays');
  assert.equal(basicOf(eldritchBlast), 'ranged');
});

// (b) A fighter with no basic-marking cards: both generics print once each.
test('(b) fighter with no basic-marking cards: generic Melee AND Ranged basics both print once', () => {
  const meleeGeneric = generic('Melee Basic Attack', 'melee');
  const rangedGeneric = generic('Ranged Basic Attack', 'ranged');
  const cleave: StatBlockPower = { usage: 'encounter', card: { name: 'Cleave', usage: 'Encounter', actionType: 'Standard Action', attackType: 'Melee weapon' } };
  const names = visiblePowers([meleeGeneric, rangedGeneric, cleave]).map(p => p.card.name);
  assert.deepEqual(names, ['Melee Basic Attack', 'Ranged Basic Attack', 'Cleave']);
  // Exactly one of each generic line — no duplication even when called twice.
  assert.equal(names.filter(n => n === 'Melee Basic Attack').length, 1);
  assert.equal(names.filter(n => n === 'Ranged Basic Attack').length, 1);
});

// (c) A feat named with "Bull Rush" in it invests in the sheet's "Bull Rush"/"Bull Rush Attack" card.
test('(c) a feat whose name contains "Bull Rush" invests in the Bull Rush card and it prints', () => {
  const bullRush = generic('Bull Rush', null);
  const bullRushAttack = generic('Bull Rush Attack', null);
  const grab = generic('Grab', null);
  const strikeBasic = generic('Eldritch Strike', 'melee');
  // "Bull Rush Expertise" is the real PHB feat name.
  const invested = { investment: ['Bull Rush Expertise'] };
  assert.deepEqual(visiblePowers([bullRush, grab, strikeBasic], invested).map(p => p.card.name), ['Bull Rush', 'Eldritch Strike']);
  assert.deepEqual(visiblePowers([bullRushAttack, grab, strikeBasic], invested).map(p => p.card.name), ['Bull Rush Attack', 'Eldritch Strike']);
  // Grab is NOT invested in and stays hidden.
  assert.ok(!visiblePowers([bullRush, grab, strikeBasic], invested).map(p => p.card.name).includes('Grab'));
});

// (d) A monk with two flurry cards, both marked as melee basics: exactly one melee basic line survives?
// visiblePowers does not de-duplicate multiple NAMED cards that both claim `basic: 'melee'` — it only
// suppresses the GENERIC "Melee Basic Attack"/"Ranged Basic Attack" cards. Two distinct named cards both
// marked basic both print; report this rather than assume "exactly one".
test('(d) a monk with two flurry cards both marked melee basic: BOTH named cards print (visiblePowers only ' +
  'dedupes the GENERIC basic line against named covers, not named-vs-named)', () => {
  const flurry1: StatBlockPower = { usage: 'at-will', basic: 'melee', card: { name: 'Flurry of Blows', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Melee weapon' } };
  const flurry2: StatBlockPower = { usage: 'at-will', basic: 'melee', card: { name: 'Centered Flurry of Blows', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Melee weapon' } };
  const rangedGeneric = generic('Ranged Basic Attack', 'ranged');
  const names = visiblePowers([flurry1, flurry2, rangedGeneric]).map(p => p.card.name);
  assert.deepEqual(names, ['Flurry of Blows', 'Centered Flurry of Blows', 'Ranged Basic Attack'],
    'REPORT (not necessarily a bug — a real monk build would only ever HAVE one flurry card on the sheet at once): ' +
    'if two differently-named cards both self-report as the melee basic, both print; visiblePowers has no ' +
    'named-vs-named basic dedup, only generic-vs-covered-mode');
  // The melee generic is still correctly suppressed since the mode IS covered.
  assert.ok(!names.includes('Melee Basic Attack'));
});

// (e) Two cards both marked melee basic (not via generic name): both shown, no generic melee line.
test('(e) two non-generic cards both marked melee basic: both are shown, and the generic melee line is suppressed', () => {
  const strike: StatBlockPower = { usage: 'at-will', basic: 'melee', card: { name: 'Eldritch Strike', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Melee weapon' } };
  const stanceStrike: StatBlockPower = { usage: 'at-will', basic: 'melee', card: { name: 'Booming Blade', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Melee weapon' } };
  const meleeGeneric = generic('Melee Basic Attack', 'melee');
  const names = visiblePowers([strike, stanceStrike, meleeGeneric]).map(p => p.card.name);
  assert.deepEqual(names, ['Eldritch Strike', 'Booming Blade']);
});

// (f) A card with `basicAttack: 'melee'` style flag has no equivalent field on Mm3Card (the field is literally
// `basic` on StatBlockPower, not `basicAttack` on the card) — verify basicOf reads StatBlockPower.basic first,
// and falls back to parsing the card's special/extraLines text second; there is no third "detail" field.
test('(f) basicOf reads StatBlockPower.basic first; when absent it parses the card\'s special/extraLines text ' +
  '(there is no separate "detail" field the brief\'s wording implied)', () => {
  const viaFlag: StatBlockPower = { usage: 'at-will', basic: 'melee', card: { name: 'X', usage: 'At-Will' } };
  assert.equal(basicOf(viaFlag), 'melee');
  const viaSpecial: StatBlockPower = { usage: 'at-will', card: { name: 'Y', usage: 'At-Will', special: 'This power counts as a melee basic attack.' } };
  assert.equal(basicOf(viaSpecial), 'melee');
  const viaExtraLine: StatBlockPower = { usage: 'at-will', card: { name: 'Z', usage: 'At-Will', extraLines: [{ key: 'basic-attack', label: 'Basic Attack', text: 'Can be used as a ranged basic attack.' }] } };
  assert.equal(basicOf(viaExtraLine), 'ranged');
  const neither: StatBlockPower = { usage: 'at-will', card: { name: 'W', usage: 'At-Will' } };
  assert.equal(basicOf(neither), null);
});

// FIXED in the 0.8.314 review round: Mm3Context.investment is a list of feat / item / feature NAMES, matched
// on a word boundary. Prose no longer counts, so a feature whose text merely mentions the manoeuvre (or a
// melee basic attack) cannot re-enable a generic basic.
test('FIXED: investment is a list of NAMES matched on a word boundary — prose that merely mentions the ' +
  'manoeuvre is not investment', () => {
  const bullRush = generic('Bull Rush', null);
  const prose = visiblePowers([bullRush], { investment: ['some unrelated feat that happens to mention a bull rush in its flavor text'] });
  assert.ok(!prose.map(p => p.card.name).includes('Bull Rush'), 'a sentence is not a name — this used to count as investment');
  const byName = visiblePowers([bullRush], { investment: ['Bull Rush Expertise'] });
  assert.ok(byName.map(p => p.card.name).includes('Bull Rush'), 'a feat NAME still invests');
  // The word boundary matters: "Bullrush" and "Bull Rushing Boots" are different strings to a human too.
  assert.ok(!visiblePowers([bullRush], { investment: ['Bullrushing Gauntlets'] }).map(p => p.card.name).includes('Bull Rush'));
});
