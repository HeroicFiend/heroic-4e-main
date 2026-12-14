/**
 * pass69 gap hunt — PART A.1: flanking between two heroes.
 *
 * Printed rule (RC p.221 "Flanking"): "When you and an ally are adjacent to
 * the same enemy and are on opposite sides of it, you flank it, and you gain
 * combat advantage against it. You must be able to attack the enemy, and you
 * can't be stunned, dazed or unconscious. ... To flank an enemy, you and your
 * ally must be adjacent to it and on directly opposite sides of its space."
 * Combat advantage is +2 to the attack roll (RC p.218).
 *
 * The party is the real compiled one (see gap-team-party.ts): the Fighter's
 * Cleave and the Rogue's Sly Flourish are melee weapon attacks, the Cleric's
 * Astral Seal is "Ranged 5" — the negative control for "melee attackers only".
 *
 * Run one file: npx tsx --test packages/shared/tests/combat/gap-team-flanking.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, arena, runner } from './harness.js';
import { hero, pid, foeMelee, foeLarge } from './gap-team-party.js';
import type { EncounterState, Legality } from '../../src/combat/index.js';

const FOE = { x: 8, y: 6, elev: 0 };

/** Fighter west of the foe, Rogue wherever the probe puts them. */
function board(over: {
  fighter?: { x: number; y: number };
  rogue?: { x: number; y: number };
  cleric?: { x: number; y: number };
  large?: boolean;
} = {}): EncounterState {
  const foe = over.large
    ? foeLarge('foe', { pos: FOE, initiativeBonus: 0 })
    : foeMelee('foe', { pos: FOE, initiativeBonus: 0 });
  return encounter({
    battlefield: arena(16, 12),
    combatants: [
      hero('fighter', { pos: { ...(over.fighter ?? { x: 7, y: 6 }), elev: 0 }, initiativeBonus: 30 }),
      hero('rogue', { pos: { ...(over.rogue ?? { x: 9, y: 6 }), elev: 0 }, initiativeBonus: 20 }),
      hero('cleric', { pos: { ...(over.cleric ?? { x: 2, y: 2 }), elev: 0 }, initiativeBonus: 10 }),
      foe,
    ],
  });
}

function attackPreview(state: EncounterState, seat: 'fighter' | 'rogue' | 'cleric', powerName: string): Legality {
  const r = runner(state);
  r.start();
  assert.equal(r.turn(), 'fighter', 'fighter leads the order');
  if (seat !== 'fighter') r.untilTurn(seat);
  return r.check({ type: 'Attack', actorId: seat, powerId: pid(seat, powerName), targetIds: ['foe'] });
}

function ca(legality: Legality): { ca: boolean; reasons: string[]; bonus: number } {
  const t = legality.preview?.perTarget?.[0];
  assert.ok(t, `no per-target preview (reasons: ${legality.reasons.join('; ')})`);
  const term = t.terms.find(x => /combat advantage/i.test(x.label));
  return { ca: t.ca, reasons: t.caReasons, bonus: term?.value ?? 0 };
}

describe('gap-team A.1 — flanking between two heroes', () => {
  it('POSITIVE: Fighter west + Rogue east of a Medium foe is a flank; the Fighter gets combat advantage worth +2', () => {
    const p = attackPreview(board(), 'fighter', 'Cleave');
    const got = ca(p);
    assert.equal(got.ca, true, `expected flanking CA; reasons: ${got.reasons.join(', ')}`);
    assert.ok(got.reasons.some(x => /flanking with/i.test(x)), `expected a flanking reason, got ${JSON.stringify(got.reasons)}`);
    assert.equal(got.bonus, 2, 'combat advantage is +2 (RC p.218)');
  });

  it('POSITIVE: flanking is mutual — the Rogue, on the far side, has it too', () => {
    const got = ca(attackPreview(board(), 'rogue', 'Sly Flourish'));
    assert.equal(got.ca, true);
    assert.ok(got.reasons.some(x => /flanking with/i.test(x)));
  });

  it('NEGATIVE CONTROL: adjacent but at right angles (north/west) is not opposite sides — no flank', () => {
    const got = ca(attackPreview(board({ rogue: { x: 8, y: 5 } }), 'fighter', 'Cleave'));
    assert.equal(got.ca, false, `expected no CA; reasons: ${got.reasons.join(', ')}`);
    assert.equal(got.bonus, 0);
  });

  it('NEGATIVE CONTROL: an ally two squares away is not adjacent — no flank', () => {
    const got = ca(attackPreview(board({ rogue: { x: 10, y: 6 } }), 'fighter', 'Cleave'));
    assert.equal(got.ca, false, `expected no CA; reasons: ${got.reasons.join(', ')}`);
  });

  it('POSITIVE: opposite CORNERS flank too (RC p.221 "directly opposite sides of its space")', () => {
    const got = ca(attackPreview(board({ fighter: { x: 7, y: 5 }, rogue: { x: 9, y: 7 } }), 'fighter', 'Cleave'));
    assert.equal(got.ca, true, `expected corner flank; reasons: ${got.reasons.join(', ')}`);
  });

  it('a DAZED flanking partner grants no flank ("you can\'t be dazed": RC p.221)', () => {
    const state = board();
    const r = runner(state); r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'rogue', effect: { kind: 'condition', condition: 'dazed', duration: 'eont' } as never });
    const p = r.check({ type: 'Attack', actorId: 'fighter', powerId: pid('fighter', 'Cleave'), targetIds: ['foe'] });
    const got = ca(p);
    assert.equal(got.ca, false, `a dazed flanker must not flank; reasons: ${got.reasons.join(', ')}`);
  });

  it('an UNCONSCIOUS (dying) flanking partner grants no flank', () => {
    const state = board();
    const r = runner(state); r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'rogue', hp: -1 });
    assert.equal(r.at('rogue').status.dying || r.at('rogue').conditions.some(c => c.kind === 'unconscious'), true, 'rogue is down');
    const got = ca(r.check({ type: 'Attack', actorId: 'fighter', powerId: pid('fighter', 'Cleave'), targetIds: ['foe'] }));
    assert.equal(got.ca, false, `a downed flanker must not flank; reasons: ${got.reasons.join(', ')}`);
  });

  it('a STUNNED flanking partner grants no flank', () => {
    const state = board();
    const r = runner(state); r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'rogue', effect: { kind: 'condition', condition: 'stunned', duration: 'saveEnds' } as never });
    const got = ca(r.check({ type: 'Attack', actorId: 'fighter', powerId: pid('fighter', 'Cleave'), targetIds: ['foe'] }));
    assert.equal(got.ca, false, `a stunned flanker must not flank; reasons: ${got.reasons.join(', ')}`);
  });

  it('NEGATIVE CONTROL: a RANGED attack never flanks — the Cleric\'s Astral Seal ("Ranged 5") gets no flanking CA even standing opposite the Fighter', () => {
    // Cleric east of the foe, Fighter west: geometrically a flank, but Astral
    // Seal is a ranged implement attack and RC p.221 requires a melee attack.
    const got = ca(attackPreview(board({ cleric: { x: 9, y: 6 }, rogue: { x: 2, y: 3 } }), 'cleric', 'Astral Seal'));
    assert.equal(got.reasons.some(x => /flanking/i.test(x)), false,
      `a ranged attack must not report flanking; reasons: ${JSON.stringify(got.reasons)}`);
  });

  it('a LARGE (2x2) foe is flanked across its footprint: Fighter at the west edge, Rogue at the east edge', () => {
    // Ogre occupies (8,6)-(9,7). West-adjacent column is x=7, east is x=10.
    // Row y=6 is a line through the footprint: midpoint of (7,6) and (10,6)
    // is (8.5, 6), inside the space.
    const got = ca(attackPreview(board({ large: true, fighter: { x: 7, y: 6 }, rogue: { x: 10, y: 6 } }), 'fighter', 'Cleave'));
    assert.equal(got.ca, true, `expected a flank across the Large footprint; reasons: ${got.reasons.join(', ')}`);
    assert.ok(got.reasons.some(x => /flanking with/i.test(x)));
  });

  it('NEGATIVE CONTROL on the Large foe: both heroes on the same side of the footprint do not flank', () => {
    const got = ca(attackPreview(board({ large: true, fighter: { x: 7, y: 6 }, rogue: { x: 7, y: 7 } }), 'fighter', 'Cleave'));
    assert.equal(got.ca, false, `same-side pair must not flank; reasons: ${got.reasons.join(', ')}`);
  });
});
