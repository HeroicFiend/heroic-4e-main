/**
 * Roll20 "Macros & text (free)" export (a user, D&D Discord): "If it was
 * possible to have a copy paste button for all the features to put into roll
 * 20 that'd be nice… if there was a way to implement it for free that's known
 * on roll 20 that's great."
 *
 * A free game has no API script, so the export leans on two things Roll20
 * gives everyone: the stock `&{template:default}` roll template and inline
 * `[[…]]` rolls. Both are strict about syntax — a stray `}}` or a newline
 * ends the message early — so these tests pin the shape.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  powerMacro, buildRoll20MacroText, roll20Safe,
  parseAttackTotal, parseDamageExpression, type Roll20MacroPower,
} from '../../packages/client/src/export/exportRoll20Macros.js';

const TWIN_STRIKE: Roll20MacroPower = {
  name: 'Twin Strike',
  usage: 'At-Will',
  actionType: 'Standard action',
  attackType: 'Melee weapon',
  keywords: ['Martial', 'Weapon'],
  computedAttack: 'Dex (+11) vs. AC',
  computedHit: '1d12 + 3 damage, and the target is slowed.',
  attack: 'Dexterity vs. AC',
  hit: '1[W] damage per attack.',
  target: 'One or two creatures',
};

test('a power macro is ONE line of default-template syntax with inline rolls', () => {
  const macro = powerMacro(TWIN_STRIKE);
  assert.ok(!macro.includes('\n'), 'a newline would cut the chat message in half');
  assert.ok(macro.startsWith('&{template:default} '), macro);
  assert.ok(macro.includes('{{name=Twin Strike}}'));
  assert.ok(macro.includes('{{Attack=[[1d20+11]] vs. AC}}'), macro);
  assert.ok(macro.includes('{{Damage=[[1d12+3]]}}'), macro);
  assert.ok(macro.includes('{{Target=One or two creatures}}'));
  assert.ok(macro.includes('{{Keywords=Martial, Weapon}}'));
  // Every row closes: an odd count means an unbalanced template.
  assert.equal((macro.match(/\{\{/g) ?? []).length, (macro.match(/\}\}/g) ?? []).length);
});

test('a negative attack total keeps its sign', () => {
  const macro = powerMacro({ ...TWIN_STRIKE, computedAttack: 'Str (-1) vs. Reflex' });
  assert.ok(macro.includes('{{Attack=[[1d20-1]] vs. Reflex}}'), macro);
});

test('no computed numbers → the printed book text still ships', () => {
  const macro = powerMacro({
    name: 'Sly Flourish', usage: 'At-Will',
    attack: 'Dexterity vs. AC', hit: '1[W] + Dexterity modifier + Charisma modifier damage.',
  });
  assert.ok(macro.includes('{{Attack=Dexterity vs. AC}}'), macro);
  assert.ok(macro.includes('{{Hit=1[W] + Dexterity modifier + Charisma modifier damage.}}'), macro);
  assert.ok(!macro.includes('[[') , 'book notation must not be dressed up as a roll');
});

test('a second weapon\'s numbers on the line do not leak into the macro', () => {
  const macro = powerMacro({
    ...TWIN_STRIKE,
    computedAttack: 'Str (+9) vs. AC   →   Dex (+7) vs. AC (off-hand)',
  });
  assert.ok(macro.includes('{{Attack=[[1d20+9]] vs. AC}}'), macro);
});

test('template and query characters in power text are neutralised', () => {
  const macro = powerMacro({
    name: 'Odd {{Power}}',
    effect: 'Choose ?{one} and @{selected|hp} and {{this}}\nand a second line.',
  });
  assert.ok(!macro.includes('\n'));
  assert.ok(macro.includes('{{name=Odd (Power)}}'), macro);
  // Nothing inside a ROW may carry a brace: strip the row delimiters and the
  // rest must be brace-free, or the template loses its place.
  const inner = macro.replace(/^&\{template:default\} /, '').replace(/\{\{|\}\}/g, '');
  assert.ok(!/[{}]/.test(inner), inner);
});

test('empty rows are dropped rather than emitted blank', () => {
  const macro = powerMacro({ name: 'Bare', miss: '   ', effect: null });
  assert.equal(macro, '&{template:default} {{name=Bare}}');
});

test('parsers: what they take and what they refuse', () => {
  assert.deepEqual(parseAttackTotal('Wis (+14) vs. Fortitude'), { mod: 14, defense: 'Fortitude' });
  assert.equal(parseAttackTotal('Strength vs. AC'), null);
  assert.equal(parseAttackTotal(null), null);
  assert.equal(parseDamageExpression('2d6 + 8 fire damage'), '2d6+8');
  assert.equal(parseDamageExpression('1d8 + 1d6 + 4 damage'), '1d8+1d6+4');
  assert.equal(parseDamageExpression('1[W] + Strength modifier damage'), null);
  assert.equal(parseDamageExpression('5 damage'), null, 'no dice, no inline roll');
  assert.equal(roll20Safe(' a  b\n c '), 'a b c');
  assert.equal(roll20Safe('one.\rtwo'), 'one. two', 'a bare carriage return also ends a chat message');
});

test('the document carries the how-to header, every power, and the bio block', () => {
  const text = buildRoll20MacroText({
    characterName: 'Grognar',
    summary: 'Level 5 Dwarf Fighter',
    powers: [TWIN_STRIKE, { name: 'Second Wind', usage: 'Encounter' }],
    bio: ['Defenses: AC 21', 'Skills: Athletics +11'],
  });
  const lines = text.split('\n');
  assert.ok(lines[0].includes('Grognar'));
  assert.ok(lines.slice(0, 3).join(' ').includes('Attributes & Abilities'), 'says where the macro goes');
  assert.ok(lines.slice(0, 3).join(' ').toLowerCase().includes('free'), 'says it works in a free game');
  assert.ok(text.includes('-- Twin Strike (At-Will) --'));
  assert.ok(text.includes('-- Second Wind (Encounter) --'));
  assert.ok(text.includes('Defenses: AC 21'));
  assert.ok(text.includes('BIO & INFO'));
  // Exactly one macro line per power.
  assert.equal(lines.filter(l => l.startsWith('&{template:default}')).length, 2);
});

test('a character with no powers still produces a usable document', () => {
  const text = buildRoll20MacroText({
    characterName: 'Blank', summary: 'Level 1', powers: [], bio: ['Defenses: AC 15'],
  });
  assert.ok(text.includes('(no powers on this character yet)'));
  assert.ok(text.includes('Defenses: AC 15'));
});
