/**
 * 0.8.362 (lane E2) — (s2PipAEZ, the half lane E1 left): "seems like there's no prompt to use fey charge for
 * charges". Fey Charge (ID_FMP_FEAT_388, local mirror 2026-11-29): "When you charge, you can expend your fey step racial
 * power as a free action to replace up to 5 squares of your charge movement with teleportation. If the charge attack hits,
 * you do not expend fey step." The Charge command carries the teleport leg (`teleport: { to }`); the table offers it.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/e2-1129-fey-charge.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, mba, monster, pc, power, rect, runner, type Runner } from './harness.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import type { AbilityKey, PowerDef } from '../../src/combat/index.js';

const AB = { str: 18, con: 12, dex: 14, int: 20, wis: 10, cha: 12 } as Record<AbilityKey, number>;
const FEY_CHARGE = 'When you charge, you can expend your fey step racial power as a free action to replace up to 5 squares of your charge movement with teleportation. If the charge attack hits, you do not expend fey step.';
const feat = (name: string, text: string) => compileFeature({ id: name, name, kind: 'feat', text, hasBuilderRules: false } as never, { level: 15, abilities: AB } as never);
const FC = feat('Fey Charge', FEY_CHARGE);
const WAKE = compileFeature({ id: 'ID_FMP_CLASS_FEATURE_435', name: 'Slashing Wake', kind: 'class-feature', hasBuilderRules: false, level: 11,
  text: 'Once per turn, when you leave a square by teleporting, enemies adjacent to that square take damage equal to your Intelligence modifier.' } as never,
{ level: 15, abilities: AB, className: 'swordmage' } as never);
const FEY_STEP: PowerDef = power({
  id: 'pw-fey-step', name: 'Fey Step', kind: 'utility', action: 'move', usage: { kind: 'encounter' }, keywords: ['teleportation'],
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'teleport', squares: 5, who: 'self' }],
});

/** The hero at (2,5), speed 7, with a goblin beside it (2,4); the orc at (10,5), 7 squares to the square beside it, across a
 *  band of difficult ground (x 3–6) that a walk pays double for and a teleport does not. */
function table(features: string[] = FC.features): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { name: 'Aelric', pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 30, level: 15, abilities: AB, maxHp: 90, speed: 7,
      powers: [FEY_STEP, mba(20, '1d8+5', { id: 'mba-h' })], features, triggers: WAKE.triggers, speeds: { teleport: 5 } } as never),
    monster('goblin', { name: 'Goblin', pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    monster('orc', { name: 'Orc', pos: { x: 10, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
  ], battlefield: arena(12, 12, { difficult: rect(3, 1, 6, 10) }) }));
  r.start();
  assert.equal(r.turn(), 'hero');
  return r;
}
const feyStep = (r: Runner) => r.at('hero').powers.find(p => p.def.id === 'pw-fey-step')!;
const CHARGE = { type: 'Charge' as const, actorId: 'hero', targetId: 'orc', teleport: { to: { x: 7, y: 5 } }, path: [{ x: 8, y: 5 }, { x: 9, y: 5 }] };

describe('E2 item 4 — Fey Charge', () => {
  it('the feat compiles whole: the teleport leg (5 squares, fey step) and the refund on a hit — no "trigger not understood"', () => {
    assert.equal(FC.verdict, 'automated', JSON.stringify(FC.lines));
    assert.deepEqual(FC.features, ['chargeTeleport:5:fey step', 'chargeTeleportKeepOnHit']);
    assert.ok(!FC.lines.some(l => /trigger not understood/.test(l.note ?? '')));
  });

  it('across the difficult band at speed 7 the walk is refused; teleporting its 5 squares and walking 2 is a legal charge', () => {
    const r = table();
    const walk = r.check({ type: 'Charge', actorId: 'hero', targetId: 'orc', path: [3, 4, 5, 6, 7, 8, 9].map(x => ({ x, y: 5 })) });
    assert.equal(walk.legal, false);
    const tele = r.check(CHARGE);
    assert.equal(tele.legal, true, tele.legal ? '' : tele.reasons.join('; '));
  });

  it('the charge: fey step expended, the hero lands and walks, Slashing Wake answers the teleport, the goblin gets no opportunity attack; a hit keeps fey step', () => {
    const r = table();
    r.d20(19, 19);
    const events = r.do(CHARGE);
    const hero = r.at('hero');
    assert.deepEqual({ x: hero.pos.x, y: hero.pos.y }, { x: 9, y: 5 });
    assert.ok(r.at('goblin').hp < 200, 'Slashing Wake hit the goblin beside the square left');
    assert.equal(evs(events, 'AttackDeclared').filter(a => a.attackerId === 'goblin').length, 0, 'no opportunity attack on a teleport');
    assert.ok(r.at('orc').hp < 200, 'the charge attack landed');
    assert.equal(feyStep(r).expended, false, 'the hit kept fey step');
    assert.ok(evs(events, 'PowerRecharged').some(e => e.powerName === 'Fey Step'));
    assert.equal(hero.actions.charged, true);
  });

  it('a miss leaves fey step expended', () => {
    const r = table();
    r.d20(1, 1);
    r.do(CHARGE);
    assert.equal(feyStep(r).expended, true);
  });

  it('a teleport straight to the target (no walk) is a charge of its own squares', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 30, level: 15, abilities: AB, powers: [FEY_STEP, mba(20, '1d8+5', { id: 'mba-h' })], features: FC.features, speeds: { teleport: 5 } } as never),
      monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    const leg = r.check({ type: 'Charge', actorId: 'hero', targetId: 'orc', teleport: { to: { x: 6, y: 5 } }, path: [] });
    assert.equal(leg.legal, true, leg.legal ? '' : leg.reasons.join('; '));
  });

  it('refused: without the feat, with fey step spent, too far, or landing no closer to the target', () => {
    assert.match(table([]).check(CHARGE).reasons.join(' '), /no feat that lets a charge teleport/);
    const spent = table(); feyStep(spent).expended = true;
    assert.match(spent.check(CHARGE).reasons.join(' '), /already expended/);
    assert.match(table().check({ ...CHARGE, teleport: { to: { x: 8, y: 5 } }, path: [{ x: 9, y: 5 }] }).reasons.join(' '), /up to 5 squares/);
    assert.match(table().check({ ...CHARGE, teleport: { to: { x: 2, y: 7 } } }).reasons.join(' '), /closer/);
  });
});
