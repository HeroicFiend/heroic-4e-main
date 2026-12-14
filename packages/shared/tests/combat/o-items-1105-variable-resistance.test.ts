/**
 * 0.8.351 (lane O-ITEMS — rIfnIlKMjK16hZ7r8Y0A: Variable Resistance "only recognises the template's wording"). The
 * audit of the 206 production monsters that print it (2026-11-05): 85 print the MM3 triggered power (read since 0.8.349;
 * one — Darkness Given Hunger, "The ooze takes …" — named itself by a keyword and was not read), 119 the MM1/MM2 Resist
 * line ("Resist 15 variable (2/encounter)"), which compiled to a resistance of type "variable" no damage matched. The
 * Resist line is lifted to the same power (readers/monster-traits-1105).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-items-1105-variable-resistance.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compileMonster } from '../../src/combat/compileMonster.js';
import { arena, encounter, mba, monster, pc, runner } from './harness.js';

const base = (over: Record<string, unknown>) => ({
  id: 'm', name: 'Barlgura', level: 8, role: 'brute', groupRole: 'standard', size: 'large', hp: 106, ac: 20, fortitude: 21, reflex: 18, will: 18,
  speed: 8, traits: [], powers: [], resistances: [], vulnerabilities: [], immunities: [], keywords: ['demon'], ...over,
}) as never;

test('the Resist line "15 variable (2/encounter)" becomes the Variable Resistance power, 2 uses; the "variable" row is gone', () => {
  const c = compileMonster(base({ name: 'Abyssal Elder Gold Dragon', resistances: [{ type: 'fire', value: 15 }, { type: 'variable', value: 15, uses: 2 }] }));
  const p = c.powers.find(x => x.name === 'Variable Resistance')!;
  assert.ok(p, c.powers.map(x => x.name).join(', '));
  assert.deepEqual(p.usage, { kind: 'encounter', uses: 2 });
  assert.equal(p.trigger?.when, 'takesDamage');
  assert.deepEqual(p.trigger?.filter?.damageType, ['acid', 'cold', 'fire', 'lightning', 'thunder']);
  const e = p.trigger?.then.effects?.[0];
  assert.ok(e?.kind === 'resist' && e.value === 15 && e.type === 'triggering' && e.who === 'self', JSON.stringify(e));
  assert.deepEqual(c.coverage.misses.filter(x => /variable/i.test(JSON.stringify(x))), []);
});

test('a comma in the name ("Anthraxin the Devourer, Deathmask Dragon"), a printed type list, no count (once)', () => {
  const named = compileMonster(base({ name: 'Anthraxin the Devourer, Deathmask Dragon', resistances: [{ type: 'variable', value: 20 }] }));
  const p = named.powers.find(x => x.name === 'Variable Resistance')!;
  assert.deepEqual(p.usage, { kind: 'encounter' });
  assert.deepEqual(named.coverage.misses.filter(x => /variable/i.test(JSON.stringify(x))), []);
  const angel = compileMonster(base({ name: "Angel of Tiamat's Vengeance", resistances: [{ type: 'variable', value: 15, types: ['acid', 'cold', 'fire', 'lightning', 'poison'] }] }));
  assert.deepEqual(angel.powers.find(x => x.name === 'Variable Resistance')?.trigger?.filter?.damageType, ['acid', 'cold', 'fire', 'lightning', 'poison']);
});

test('not lifted: a variable vulnerability beside it (Flux Slaad); a stat block that already prints the power keeps one power', () => {
  const slaad = compileMonster(base({ name: 'Flux Slaad', resistances: [{ type: 'variable', value: 10 }], vulnerabilities: [{ type: 'variable', value: 10 }] }));
  assert.equal(slaad.powers.some(x => x.name === 'Variable Resistance'), false);
  const both = compileMonster(base({ resistances: [{ type: 'variable', value: 5 }], powers: [{ id: 'vr', name: 'Variable Resistance', actionType: 'triggered', usage: 'encounter', keywords: [], sortOrder: 1,
    triggerCondition: 'The barlgura takes acid, cold, fire, lightning, or thunder damage.', triggerAction: 'free',
    effect: 'The barlgura gains resist 5 to the triggering damage type until the end of the encounter.' }] }));
  assert.equal(both.powers.filter(x => x.name === 'Variable Resistance').length, 1);
});

test('Darkness Given Hunger: "The ooze takes cold, fire, lightning, or thunder damage." reads with the keyword as its name', () => {
  const c = compileMonster(base({ name: 'Darkness Given Hunger', keywords: ['demon', 'ooze'], powers: [{ id: 'vr', name: 'Variable Resistance', actionType: 'triggered', usage: 'encounter', keywords: [], sortOrder: 1,
    triggerCondition: 'The ooze takes cold, fire, lightning, or thunder damage.', triggerAction: 'free',
    effect: 'The ooze gains resist 10 to the triggering damage type until the end of the encounter or until it uses variable resistance again.' }] }));
  const p = c.powers.find(x => x.id === 'vr')!;
  assert.equal(p.trigger?.when, 'takesDamage');
  assert.deepEqual(p.trigger?.filter?.damageType, ['cold', 'fire', 'lightning', 'thunder']);
});

test('in play: the MM1 line — fire damage gives resist 10 fire; a second fire hit is resisted', () => {
  const c = compileMonster(base({ name: 'Bloodcry Barlgura', resistances: [{ type: 'variable', value: 10, uses: 1 }] }));
  const r = runner(encounter({ battlefield: arena(12, 8), combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [mba(10)] }),
    monster('demon', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 120, powers: c.powers }),
  ] }));
  r.start(); r.untilTurn('hero');
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'demon', effect: { kind: 'damage', damage: { flat: 20, type: ['fire'] } } });
  assert.deepEqual(r.at('demon').conditions.filter(x => x.kind === 'resist').map(x => `${x.data?.damageType}:${x.data?.value}`), ['fire:10']);
  const hp = r.at('demon').hp;
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'demon', effect: { kind: 'damage', damage: { flat: 20, type: ['fire'] } } });
  assert.equal(r.at('demon').hp, hp - 10);
});
