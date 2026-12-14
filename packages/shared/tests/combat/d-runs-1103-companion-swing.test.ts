/**
 * 0.8.348 D-RUNS (WaAyQCMNDjHQzH3krCr7 #3): Powerful Warning on Shield Sister.
 * The log said "Shield Sister cannot make its Shield Strike here and has no card to swing in its place" and then the
 * Shield Strike resolved anyway.
 *
 * Run: node --import tsx --test tests/combat/d-runs-1103-companion-swing.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { companionSetup } from '../../src/proving/companions.js';
import { encounter, evs, monster, monsterAttack, pc, runner } from './harness.js';

const POWERFUL_WARNING = compilePcPower({
  id: 'pw', name: 'Powerful Warning', className: 'Warlord', keywords: ['Martial'], usage: 'Encounter', actionType: 'Immediate Interrupt',
  attackType: 'Close burst 5', rangeLine: 'Close burst 5', target: 'The triggering ally in burst', attackLine: null, hitLine: null, missLine: null,
  effectLine: 'The target gains a +2 power bonus to all defenses against the attack. The target can make a melee basic attack against the enemy as a free action.',
  specialLine: null, computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, triggerLine: 'An ally within 5 squares of you is hit by an enemy',
}, { level: 11, abilities: { str: 23, con: 16, dex: 15, int: 16, wis: 13, cha: 22 }, weaponDieExpr: '1d8' }).def;

function setup() {
  const sister = companionSetup('shield-sister', 11, { id: 'sis', pos: { x: 4, y: 2, elev: 0 }, ownerId: 'hero' })!;
  const r = runner(encounter({ combatants: [
    pc('hero', { level: 11, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1, powers: [POWERFUL_WARNING] }),
    { ...sister, initiativeBonus: 0 },
    monster('su', { level: 11, pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 30, maxHp: 200 }),
  ] }));
  return r;
}

test('Powerful Warning: the directed Shield Strike is swung without a false "no card" note', () => {
  const r = setup();
  r.start();
  assert.equal(r.turn(), 'su');
  r.d20(20, 5, 15);
  const events = r.do({ type: 'Attack', actorId: 'su', powerId: r.at('su').powers[0].def.id, targetIds: ['sis'] });
  const notes = evs(events, 'Note').map(n => n.text);
  const used = evs(events, 'PowerUsed').map(p => `${p.combatantId}:${p.powerId}`);
  assert.ok(used.includes('sis:comp-strike'), used.join(', '));
  const swing = evs(events, 'AttackResolved').filter(a => a.attackerId === 'sis');
  assert.ok(swing.length >= 1 && swing.every(a => a.targetId === 'su'), JSON.stringify(swing));
  assert.ok(!notes.some(n => /no card to swing/.test(n)), notes.join(' | '));
});

test('Powerful Warning: an enemy out of the sister\'s reach gets an honest refusal and no swing at anyone else', () => {
  const sister = companionSetup('shield-sister', 11, { id: 'sis', pos: { x: 4, y: 2, elev: 0 }, ownerId: 'hero' })!;
  const r = runner(encounter({ combatants: [
    pc('hero', { level: 11, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1, powers: [POWERFUL_WARNING] }),
    { ...sister, initiativeBonus: 0 },
    monster('archer', { level: 11, pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 30, maxHp: 200,
      powers: [monsterAttack('Shortbow', 16, 'ac', '1d8+5', { area: { kind: 'ranged', range: 10 }, basic: 'ranged' })] }),
    monster('brute', { level: 11, pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
  ] }));
  r.start();
  assert.equal(r.turn(), 'archer');
  r.d20(20, 15);
  const events = r.do({ type: 'Attack', actorId: 'archer', powerId: r.at('archer').powers[0].def.id, targetIds: ['sis'] });
  const notes = evs(events, 'Note').map(n => n.text);
  assert.ok(notes.some(n => /Shield Sister cannot make its Shield Strike here against archer and has no card/.test(n)), notes.join(' | '));
  assert.ok(!evs(events, 'PowerUsed').some(p => p.combatantId === 'sis'), 'no swing at the adjacent brute');
});
