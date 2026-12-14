/**
 * The steps and expressions that monster themes and templates are written in (packages/client/src/data/
 * monsterContentOps.ts, 0.8.369): every operator and function, precedence, the "one placeholder keeps its value"
 * rule, each step kind and resist mode, the refusals that keep stored content inside the fixed lists, and the
 * check that reads content before it is used. All content here is made up.
 *
 * Run: node --import tsx --test tests/unit/site-content-expressions-1214.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_EXPRESSION_DEPTH, MAX_EXPRESSION_LENGTH, checkCondition, contentProblems, evalExpr, monsterScope,
  renderTemplate, runOps, type ExprScope, type MonsterOp,
} from '../../packages/client/src/data/monsterContentOps.ts';
import { createDefaultMonster, type Monster } from '../../packages/shared/src/monsterTypes.ts';

function monster(over: Partial<Monster> = {}): Monster {
  return {
    ...createDefaultMonster('test'),
    id: 'm', name: 'Test Beast', level: 12, role: 'brute', groupRole: 'standard', type: 'beast', origin: 'natural',
    keywords: ['spiky'], abilities: { str: 18, con: 15, dex: 12, int: 3, wis: 9, cha: 7 },
    powers: [], traits: [], tags: [], resistances: [], immunities: [], vulnerabilities: [], senses: [],
    ...over,
  } as Monster;
}
const S: ExprScope = monsterScope(monster());
const ev = (src: string, scope = S) => evalExpr(src, scope);
let n = 0;
const style = { prefix: 'tst', nextSort: () => 100 + n++ };

test('arithmetic, comparison and logic operators', () => {
  assert.equal(ev('1 + 2'), 3);
  assert.equal(ev('7 - 10'), -3);
  assert.equal(ev('6 * 7'), 42);
  assert.equal(ev('9 / 2'), 4.5);
  assert.equal(ev('9 % 4'), 1);
  assert.equal(ev("'a' + 1"), 'a1', 'a string makes + join');
  assert.equal(ev("1 + 'a'"), '1a');
  assert.equal(ev('-level'), -12);
  assert.equal(ev('!0'), true);
  for (const [src, want] of [['3 == 3', true], ['3 === 3', true], ['3 != 3', false], ['3 !== 4', true], ['2 < 3', true],
    ['3 <= 3', true], ['4 > 3', true], ['3 >= 4', false], ["type == 'beast'", true], ['1 && 0', 0], ['0 || 5', 5]] as const) {
    assert.equal(ev(src), want, src);
  }
  assert.equal(ev("level >= 11 ? 'paragon' : 'heroic'"), 'paragon');
  assert.equal(ev("level >= 21 ? 'epic' : level >= 11 ? 'paragon' : 'heroic'"), 'paragon', 'ternaries nest to the right');
});

test('precedence: * before +, comparison before &&, && before ||, parentheses first', () => {
  assert.equal(ev('2 + 3 * 4'), 14);
  assert.equal(ev('(2 + 3) * 4'), 20);
  assert.equal(ev('10 - 4 - 3'), 3, 'left to right');
  assert.equal(ev('12 / 3 / 2'), 2);
  assert.equal(ev('1 + 1 == 2 && 0 || 7'), 7);
  assert.equal(ev('0 || 1 && 0'), 0);
  assert.equal(ev('-2 * 3'), -6);
});

test('the names and every function', () => {
  assert.deepEqual([ev('level'), ev('str'), ev('con'), ev('dex'), ev('int'), ev('wis'), ev('cha')], [12, 18, 15, 12, 3, 9, 7]);
  assert.deepEqual([ev('role'), ev('groupRole'), ev('type'), ev('origin')], ['brute', 'standard', 'beast', 'natural']);
  assert.equal(ev('tier(1, 2, 3)', { ...S, level: 10 }), 1);
  assert.equal(ev('tier(1, 2, 3)', { ...S, level: 11 }), 2);
  assert.equal(ev('tier(1, 2, 3)', { ...S, level: 21 }), 3);
  assert.equal(ev("tier('a', 'b', 'c')"), 'b');
  assert.equal(ev('floor(7 / 2)'), 3);
  assert.equal(ev('ceil(7 / 2)'), 4);
  assert.equal(ev('max(1, 9, 4)'), 9);
  assert.equal(ev('min(5)'), 5);
  assert.equal(ev('mod(str)'), 4);
  assert.equal(ev('mod(cha)'), -2);
  assert.equal(ev("has(keywords, 'spiky')"), true);
  assert.equal(ev("has(keywords, 'smooth')"), false);
  assert.equal(ev("oneOf(type, 'humanoid', 'beast')"), true);
  assert.equal(ev("oneOf(type, 'humanoid')"), false);
});

test('a text that is one placeholder gives the value unchanged; anything else is text', () => {
  assert.equal(renderTemplate('{{ level + 3 }}', S), 15);
  assert.equal(typeof renderTemplate('{{ level + 3 }}', S), 'number');
  assert.equal(renderTemplate('{{ level >= 11 }}', S), true);
  assert.equal(renderTemplate('+{{ level + 3 }} vs. Will', S), '+15 vs. Will');
  assert.equal(renderTemplate('{{ tier(5, 10, 15) }} fire, {{ tier(1, 2, 3) }} rounds', S), '10 fire, 2 rounds');
  assert.equal(renderTemplate('no placeholders', S), 'no placeholders');
  assert.equal(renderTemplate("{{ level > 1 ? 'a }} b' : 'c' }}", S), 'a }} b', 'braces inside quotes do not end it');
  assert.throws(() => renderTemplate('open {{ level', S), /unclosed/);
});

test('each step kind, and each resist mode', () => {
  const m = monster({ resistances: [{ type: 'fire', value: 5 }], vulnerabilities: [{ type: 'cold', value: 5 }], senses: ['darkvision'] });
  const ops: MonsterOp[] = [
    { op: 'power', power: { name: 'Thorn Lash', usage: 'encounter', attackBonus: '{{ level + 2 }}', keywords: ['spiky'], hitDamage: '2d6 + {{ mod(str) }} damage' } },
    { op: 'trait', name: 'Bristles', description: 'Aura {{ tier(1, 2, 3) }}.' },
    { op: 'resist', type: 'fire', value: '{{ tier(5, 10, 15) }}', mode: 'max' },
    { op: 'resist', type: 'fire', value: 3, mode: 'max' },
    { op: 'resist', type: 'acid', value: 7, mode: 'missing' },
    { op: 'resist', type: 'acid', value: 9, mode: 'missing' },
    { op: 'resist', type: 'acid', value: 2, mode: 'add' },
    { op: 'vulnerable', type: 'cold', value: 10, mode: 'max' },
    { op: 'vulnerable', type: 'radiant', value: 4, mode: 'add' },
    { op: 'immune', types: ['poison', 'poison', 'disease'] },
    { op: 'sense', value: 'darkvision' },
    { op: 'sense', value: 'tremorsense {{ tier(2, 5, 10) }}' },
    { op: 'keyword', value: 'spiky' },
    { op: 'keyword', value: 'plant' },
  ];
  runOps(m, ops, style);
  assert.equal(m.powers.length, 1);
  const p = m.powers[0];
  assert.equal(p.name, 'Thorn Lash');
  assert.equal(p.attackBonus, 14);
  assert.equal(p.hitDamage, '2d6 + 4 damage');
  assert.equal(p.usage, 'encounter');
  assert.equal(p.actionType, 'standard', 'defaults fill what the step leaves out');
  assert.equal(p.isBasicAttack, false);
  assert.match(p.id, /^tst-thorn-lash-/);
  assert.deepEqual(m.traits.map(t => [t.name, t.description]), [['Bristles', 'Aura 2.']]);
  assert.match(m.traits[0].id, /^tst-trait-bristles-/);
  assert.deepEqual(m.resistances, [{ type: 'fire', value: 10 }, { type: 'acid', value: 7 }, { type: 'acid', value: 2 }],
    'max raises (never lowers), missing adds once, add always appends');
  assert.deepEqual(m.vulnerabilities, [{ type: 'cold', value: 10 }, { type: 'radiant', value: 4 }]);
  assert.deepEqual(m.immunities, ['poison', 'disease']);
  assert.deepEqual(m.senses, ['darkvision', 'tremorsense 5']);
  assert.deepEqual(m.keywords, ['spiky', 'plant']);
});

test('steps copy the content: a granted power never shares an array with the stored step', () => {
  const op: MonsterOp = { op: 'power', power: { name: 'Shared Check', keywords: ['one'] } };
  const a = monster();
  runOps(a, [op], style);
  (a.powers[0].keywords as string[]).push('two');
  assert.deepEqual((op.power as { keywords: string[] }).keywords, ['one']);
});

test('checkCondition: empty always holds; an expression is read against the monster', () => {
  assert.equal(checkCondition(undefined, monster()), true);
  assert.equal(checkCondition('', monster()), true);
  assert.equal(checkCondition("type == 'beast' && level >= 11", monster()), true);
  assert.equal(checkCondition("type == 'humanoid'", monster()), false);
});

test('A1: inherited members are not functions', () => {
  for (const src of ['constructor(1)', 'toString()', "hasOwnProperty('x')", '__proto__()', 'valueOf()', 'eval(1)']) {
    assert.throws(() => ev(src), /unknown function/, src);
  }
  for (const src of ['constructor', '__proto__', 'toString', 'window', 'globalThis', 'process', 'm']) {
    assert.throws(() => ev(src), /unknown name/, src);
  }
});

test('A2: an expression too long or nested too deep is refused', () => {
  const long = `1${' + 1'.repeat(MAX_EXPRESSION_LENGTH)}`;
  assert.ok(long.length > MAX_EXPRESSION_LENGTH);
  assert.throws(() => ev(long), /longer than/);
  const parens = `${'('.repeat(MAX_EXPRESSION_DEPTH + 1)}1${')'.repeat(MAX_EXPRESSION_DEPTH + 1)}`;
  assert.throws(() => ev(parens), /nested deeper/);
  assert.throws(() => ev(`${'-'.repeat(MAX_EXPRESSION_DEPTH + 1)}1`), /nested deeper/, 'unary chains');
  assert.throws(() => ev(`${'1 ? '.repeat(MAX_EXPRESSION_DEPTH + 1)}1${' : 0'.repeat(MAX_EXPRESSION_DEPTH + 1)}`), /nested deeper/, 'ternaries');
  assert.throws(() => ev(`${'floor('.repeat(MAX_EXPRESSION_DEPTH + 1)}1${')'.repeat(MAX_EXPRESSION_DEPTH + 1)}`), /nested deeper/, 'calls');
  assert.equal(ev(`${'('.repeat(10)}1${')'.repeat(10)}`), 1, 'ordinary nesting is fine');
});

test('A3: filling a step never copies prototype keys, and stops at depth 12', () => {
  const evil = JSON.parse('{"name":"Odd","__proto__":{"polluted":1},"constructor":{"x":1},"prototype":2,"deep":{"a":{"b":{"c":{"d":{"e":{"f":{"g":{"h":{"i":{"j":{"k":{"l":{"m":1}}}}}}}}}}}}}}');
  const m = monster();
  runOps(m, [{ op: 'power', power: evil }], style);
  const p = m.powers[0] as unknown as Record<string, unknown>;
  assert.equal(Object.hasOwn(p, '__proto__'), false);
  assert.equal(Object.hasOwn(p, 'constructor'), false);
  assert.equal(Object.hasOwn(p, 'prototype'), false);
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  let d: any = p.deep;
  let depth = 1;
  while (d && typeof d === 'object') { d = Object.values(d)[0]; depth++; }
  assert.ok(depth <= 13, `stopped at depth ${depth}`);
});

test('A4: each function checks its argument count', () => {
  for (const src of ['tier(1, 2)', 'tier(1, 2, 3, 4)', 'floor()', 'floor(1, 2)', 'ceil()', 'mod()', 'mod(1, 2)', 'max()', 'min()',
    "has(keywords)", "has(keywords, 'a', 'b')", 'oneOf(type)']) {
    assert.throws(() => ev(src), /argument/, src);
  }
});

test('A5: the check reports unknown names, functions, argument counts, step kinds and field types', () => {
  const themes = [{
    id: 'stand-in', name: 'Stand-in Theme', options: [
      { id: 'a', name: 'A', kind: 'attack', guidance: '', text: '{{ lvl + 1 }}', ops: [] },
      { id: 'b', name: 'B', kind: 'sideways', guidance: '', text: 'x', ops: [{ op: 'explode' }] },
      { id: 'c', name: 'C', kind: 'utility', guidance: '', text: '{{ secret() }}', ops: [
        { op: 'resist', value: 5, mode: 'max' },
        { op: 'resist', type: 'fire', value: 5, mode: 'sometimes' },
        { op: 'vulnerable', type: 'fire', mode: 'add' },
        { op: 'trait', name: 'T' },
        { op: 'immune', types: 'fire' },
        { op: 'sense', value: 3 },
        { op: 'power', power: { usage: 'encounter' } },
        { op: 'power', power: { name: 'P', attackBonus: '{{ tier(1) }}', constructor: 1 } },
      ] },
    ],
  }];
  const problems = contentProblems('monster-themes', themes);
  const has = (re: RegExp) => assert.ok(problems.some(p => re.test(p)), `expected a problem like ${re}; got\n${problems.join('\n')}`);
  has(/option a\.text: unknown name "lvl"/);
  has(/option b: kind must be attack or utility/);
  has(/option b\.ops\[0\]: unknown step kind "explode"/);
  has(/option c\.text: unknown function "secret"/);
  has(/ops\[0\]: resist needs a type/);
  has(/ops\[1\]: resist mode must be max, add or missing/);
  has(/ops\[2\]: vulnerable needs a value/);
  has(/ops\[3\]: trait needs a name and a description/);
  has(/ops\[4\]: immune needs a list of types/);
  has(/ops\[5\]: sense needs a value/);
  has(/ops\[6\]: power needs an object with a name/);
  has(/ops\[7\]\.power\.attackBonus: tier takes 3 argument/);
  has(/ops\[7\]\.power: key "constructor" is not allowed/);

  const templates = [{ id: 't', name: 'T', defenses: { ac: 'two', luck: 1 }, hpPerLevel: '{{ nope }}', prereq: 'level >=', promotion: { groupRole: 'boss', hp: 5 }, ops: [] }];
  const tp = contentProblems('monster-functional-templates', templates);
  for (const re of [/defenses\.ac: not a defense bonus/, /defenses\.luck/, /hpPerLevel: unknown name "nope"/, /prereq:/, /promotion: unknown group role/]) {
    assert.ok(tp.some(p => re.test(p)), `templates: ${re}`);
  }
  assert.ok(contentProblems('character-templates', { meta: {}, traits: [{}], powers: [{}], causesOfDeath: [{}] }).length >= 4);
  assert.deepEqual(contentProblems('monster-themes', 'not a list'), ['not a list of themes']);
  assert.deepEqual(contentProblems('nonsense' as never, []), ['unknown content kind "nonsense"']);
});

test('A5: well-formed stand-in content has no problems', () => {
  assert.deepEqual(contentProblems('monster-themes', [{
    id: 'ok', name: 'Ok', source: 'S', summary: 's', lore: 'l', skillMods: { text: 't', ops: [{ op: 'trait', name: 'N', description: 'D' }] },
    options: [{ id: 'o', name: 'O', kind: 'attack', guidance: 'g', text: 'Hits at +{{ level + 2 }}', ops: [{ op: 'power', power: { name: 'O', attackBonus: '{{ level + 2 }}' } }] }],
  }]), []);
  assert.deepEqual(contentProblems('monster-functional-templates', [{
    id: 'ok', name: 'Ok', summary: 's', roleLine: 'r', prerequisite: 'p', prereq: "has(keywords, 'x')", defenses: { ac: 2 },
    hpPerLevel: "{{ role == 'brute' ? 10 : 8 }}", promotion: { groupRole: 'elite', hp: '{{ level * 16 }}' }, ops: [{ op: 'sense', value: 'darkvision' }],
  }]), []);
});
