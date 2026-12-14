/**
 * Lane O-CONJ-A (0.8.351; owed from 0.8.348 F-CONJ "Honest gaps": "Monsters never attack the fragment (the brain has no
 * AttackConjuration), so 'Your fragment can be attacked. If it takes any damage, it disappears' only ever happens by a
 * seat's own command — which is refused for its owner").
 *
 * Shaped Consciousness (bd26f8a1-74d5-4068-9d9f-523424a538cb, prod text read 2026-11-05): "… Your fragment can be attacked.
 * If it takes any damage, it disappears. It is immune to your attacks." Compiles to an attackable conjuration with the
 * owner's defenses and a threshold of 1.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-conj-a-1105-attack-conjuration.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, evs, monster, monsterAttack, pc, runner, type Runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { nextCommand } from '../../src/proving/brain.js';
import { conjurationAttackCandidates, conjurationWorth } from '../../src/proving/brainConjurations.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { buildTerrain } from '../../src/combat/geometry.js';

const AB = { str: 10, con: 12, dex: 12, int: 18, wis: 10, cha: 14 };
const SHAPED: PcPowerInput = {
  id: 'bd26f8a1-74d5-4068-9d9f-523424a538cb', name: 'Shaped Consciousness', usage: 'Encounter', actionType: 'Minor Action',
  attackType: 'Close', rangeLine: 'Close burst 10', keywords: ['Conjuration', 'Psionic'], className: 'Psion', level: null,
  target: null, attackLine: null, hitLine: null, missLine: null, type: 'Feature',
  effectLine: "You conjure a fragment of your consciousness in an unoccupied square in the burst. The fragment lasts until the end of the encounter or until you dismiss it as a minor action. The fragment occupies its square, and you and your allies can move through it. When you take a move action, you can also move your fragment a number of squares equal to your speed. You can see, hear, and use psion powers as if you were in your fragment's space.\r\tYour fragment can be attacked. If it takes any damage, it disappears. It is immune to your attacks.",
} as PcPowerInput;

const slam = monsterAttack('Slam', 8, 'ac', '1d8+3', { basic: 'melee' });

/** The psion at 2,5 (out of the orc's reach and its move), the orc at 12,5; the fragment placed at 11,5 beside the orc. */
function board(opts: { psionAt?: { x: number; y: number }; wallBetween?: boolean } = {}): Runner {
  const shaped = compilePcPower(SHAPED, { level: 1, abilities: AB }).def;
  const walls = opts.wallBetween ? [{ a: { x: 11, y: 5 }, b: { x: 12, y: 5 } }] : [];
  const r = runner(encounter({
    battlefield: arena(24, 12, walls.length ? { walls } as never : {}),
    combatants: [
      pc('psion', { pos: { x: (opts.psionAt ?? { x: 2, y: 5 }).x, y: (opts.psionAt ?? { x: 2, y: 5 }).y, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [shaped], className: 'psion', defenses: { ac: 14, fort: 12, ref: 14, will: 15 } }),
      monster('orc', { pos: { x: 12, y: 5, elev: 0 }, initiativeBonus: 0, speed: 2, maxHp: 60, powers: [slam] }),
    ],
  }));
  r.start();
  for (const c of Object.values(r.state.combatants)) c.status.alerted = true;
  r.do({ type: 'UsePower', actorId: 'psion', powerId: SHAPED.id, targetIds: [], origin: cell(11, 5), cells: [cell(11, 5)] });
  r.untilTurn('orc');
  return r;
}

const fragment = (r: Runner) => r.state.conjurations.find(c => c.label === 'Shaped Consciousness');

describe('O-CONJ-A — the brain attacks a conjuration that threatens or shields', () => {
  it('the fragment is worth attacking: its owner attacks through it, and it stands beside the orc', () => {
    const r = board();
    const cj = fragment(r);
    assert.ok(cj, 'the fragment stands at 11,5');
    const w = conjurationWorth(r.state, r.at('orc'), cj!);
    assert.ok(w.worth > 0, w.why);
    assert.match(w.why, /attacks through it/);
  });

  it('with no hero in reach, the orc swings at the fragment (not a stroll toward the psion)', () => {
    const r = board();
    const step = nextCommand(r.state, 'orc', mulberry32(1));
    assert.ok(step, 'the brain acts');
    assert.equal(step!.command.type, 'AttackConjuration', step!.rationale);
    assert.match(step!.rationale, /Shaped Consciousness/);
  });

  it('the swing is judged against the psion\'s defense (the fragment uses its owner\'s) and any damage ends it', () => {
    const r = board();
    const cj = fragment(r)!;
    r.d20(15);
    const out = r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: slam.id, conjurationId: cj.id });
    const roll = ev(out, 'RollMade');
    assert.equal(roll.value, 15 + 8);
    const dmg = ev(out, 'ConjurationDamaged');
    assert.equal(dmg.destroyed, true);
    assert.ok(evs(out, 'ConjurationEnded').some(e => e.conjurationId === cj.id), 'it disappears');
    assert.equal(fragment(r), undefined);
  });

  it('a miss against AC 14 leaves it standing', () => {
    const r = board();
    const cj = fragment(r)!;
    r.d20(3);
    const out = r.do({ type: 'AttackConjuration', actorId: 'orc', powerId: slam.id, conjurationId: cj.id });
    assert.equal(evs(out, 'ConjurationDamaged').length, 0);
    assert.ok(fragment(r));
  });

  it('a hero in reach outscores the fragment: the orc hits the psion', () => {
    const r = board({ psionAt: { x: 13, y: 5 } });
    const step = nextCommand(r.state, 'orc', mulberry32(1));
    assert.ok(step);
    assert.notEqual(step!.command.type, 'AttackConjuration', step!.rationale);
  });

  it('no candidate when the conjuration neither threatens nor shields', () => {
    const r = board();
    const cj = fragment(r)!;
    delete cj.originFor; delete cj.blocks;
    assert.equal(conjurationAttackCandidates(r.state, buildTerrain(r.state.battlefield), r.at('orc')).length, 0);
  });

  it('a swing with little chance of ending it is no candidate (a threshold the orc\'s 1d8+3 rarely clears — the spirit\'s 10 + half level)', () => {
    const r = board();
    const cj = fragment(r)!;
    cj.attackable = { defenses: 'owner', threshold: 15 };
    assert.equal(conjurationAttackCandidates(r.state, buildTerrain(r.state.battlefield), r.at('orc')).length, 0);
  });

  it('the owner still cannot attack its own fragment (immune to your attacks), and nobody attacks through a wall', () => {
    const r = board();
    const cj = fragment(r)!;
    assert.equal(conjurationAttackCandidates(r.state, buildTerrain(r.state.battlefield), r.at('psion')).length, 0);
    const walled = board({ wallBetween: true });
    const wcj = fragment(walled)!;
    const check = walled.check({ type: 'AttackConjuration', actorId: 'orc', powerId: slam.id, conjurationId: wcj.id });
    assert.equal(check.legal, false);
    assert.match(check.reasons.join(' '), /line of effect|cannot see/);
    void cj;
  });
});
