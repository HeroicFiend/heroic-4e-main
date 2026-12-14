/**
 * Lane O-CONJ-C (0.8.351; owed from O-CONJ-A): the brain and conjurations — an encounter or recharge card on a conjuration
 * the at-will would not end, a move to a square it can swing from, and route planning that reads a hero's follow-up
 * (Fire Hawk) like a threatened square.
 *
 * Shaped Consciousness (bd26f8a1-74d5-4068-9d9f-523424a538cb) and Fire Hawk / Fire Hawk Attack (847bc339…, 0d43f0ef…): prod
 * text read 2026-11-05 (see o-conj-a-1105-attack-conjuration.test.ts and o-conj-a-1105-firehawk.test.ts).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-conj-c-1105-brain.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, monster, monsterAttack, pc, runner, type PowerDef, type Runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { nextCommand } from '../../src/proving/brain.js';
import { conjurationAttackCandidates } from '../../src/proving/brainConjurations.js';
import { followUpAt, followUpHolders } from '../../src/proving/brainFollowUps.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { buildTerrain } from '../../src/combat/geometry.js';

const AB = { str: 10, con: 12, dex: 12, int: 18, wis: 18, cha: 14 };
const SHAPED: PcPowerInput = {
  id: 'bd26f8a1-74d5-4068-9d9f-523424a538cb', name: 'Shaped Consciousness', usage: 'Encounter', actionType: 'Minor Action',
  attackType: 'Close', rangeLine: 'Close burst 10', keywords: ['Conjuration', 'Psionic'], className: 'Psion', level: null,
  target: null, attackLine: null, hitLine: null, missLine: null, type: 'Feature',
  effectLine: "You conjure a fragment of your consciousness in an unoccupied square in the burst. The fragment lasts until the end of the encounter or until you dismiss it as a minor action. The fragment occupies its square, and you and your allies can move through it. When you take a move action, you can also move your fragment a number of squares equal to your speed. You can see, hear, and use psion powers as if you were in your fragment's space.\r\tYour fragment can be attacked. If it takes any damage, it disappears. It is immune to your attacks.",
} as PcPowerInput;
const slam = monsterAttack('Slam', 8, 'ac', '1d8+3', { basic: 'melee' });
const crush = monsterAttack('Crushing Blow', 8, 'ac', '3d8+6', { usage: { kind: 'encounter' } } as Partial<PowerDef>);
const doom = monsterAttack('Doom Maul', 8, 'ac', '4d10+6', { usage: { kind: 'daily' } } as Partial<PowerDef>);

function board(fragAt: { x: number; y: number }, orcPowers: PowerDef[], orcSpeed = 6): Runner {
  const shaped = compilePcPower(SHAPED, { level: 1, abilities: AB }).def;
  const r = runner(encounter({
    battlefield: arena(24, 12),
    combatants: [
      pc('psion', { pos: { x: Math.max(2, fragAt.x - 8), y: 5, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [shaped], className: 'psion', defenses: { ac: 14, fort: 12, ref: 14, will: 15 } }),
      monster('orc', { pos: { x: 14, y: 5, elev: 0 }, initiativeBonus: 0, speed: orcSpeed, maxHp: 60, powers: orcPowers }),
    ],
  }));
  r.start();
  for (const c of Object.values(r.state.combatants)) c.status.alerted = true;
  r.do({ type: 'UsePower', actorId: 'psion', powerId: SHAPED.id, targetIds: [], origin: cell(fragAt.x, fragAt.y), cells: [cell(fragAt.x, fragAt.y)] });
  r.untilTurn('orc');
  return r;
}
const fragment = (r: Runner) => r.state.conjurations.find(c => c.label === 'Shaped Consciousness')!;

describe('O-CONJ-C — encounter and recharge cards on a conjuration', () => {
  it('the at-will would not end it (threshold 15): the orc uses its encounter card', () => {
    const r = board({ x: 13, y: 5 }, [slam, crush]);
    fragment(r).attackable = { defenses: 'owner', threshold: 15 };
    const cands = conjurationAttackCandidates(r.state, buildTerrain(r.state.battlefield), r.at('orc'));
    assert.equal(cands.length, 1);
    assert.equal(cands[0].command.type, 'AttackConjuration');
    assert.equal((cands[0].command as { powerId: string }).powerId, crush.id, cands[0].rationale);
  });
  it('the at-will would end it: the encounter card is kept', () => {
    const r = board({ x: 13, y: 5 }, [slam, crush]);
    const cands = conjurationAttackCandidates(r.state, buildTerrain(r.state.battlefield), r.at('orc'));
    assert.equal((cands[0].command as { powerId: string }).powerId, slam.id);
  });
  it('a daily is never spent on it', () => {
    const r = board({ x: 13, y: 5 }, [slam, doom]);
    fragment(r).attackable = { defenses: 'owner', threshold: 15 };
    assert.equal(conjurationAttackCandidates(r.state, buildTerrain(r.state.battlefield), r.at('orc')).length, 0);
  });
});

describe('O-CONJ-C — move, then attack a conjuration', () => {
  it('the fragment 4 squares off: the orc walks beside it, then swings', () => {
    const r = board({ x: 10, y: 5 }, [slam]);
    const step = nextCommand(r.state, 'orc', mulberry32(1));
    assert.ok(step);
    assert.equal(step!.command.type, 'Move', step!.rationale);
    assert.match(step!.rationale, /to attack Shaped Consciousness/);
    r.do(step!.command);
    const o = r.at('orc');
    assert.ok(Math.max(Math.abs(o.pos.x - 10), Math.abs(o.pos.y - 5)) <= 1, `beside the fragment (at ${o.pos.x},${o.pos.y})`);
    const next = nextCommand(r.state, 'orc', mulberry32(1));
    assert.equal(next?.command.type, 'AttackConjuration', next?.rationale);
  });
  it('out of its move\'s reach: no move-then-attack candidate', () => {
    const r = board({ x: 4, y: 5 }, [slam], 2);
    const cands = conjurationAttackCandidates(r.state, buildTerrain(r.state.battlefield), r.at('orc'));
    assert.equal(cands.length, 0);
  });
});

describe('O-CONJ-C — route planning reads a hero\'s Fire Hawk follow-up', () => {
  const FH: PcPowerInput = { id: '847bc339-0daa-414f-beaf-8056278dcce9', name: 'Fire Hawk', usage: 'At-Will', actionType: 'Standard action', attackType: 'Ranged', rangeLine: 'Ranged 10', keywords: ['Fire', 'Implement', 'Primal'], className: 'Druid', level: 1, target: 'One creature', attackLine: 'Wisdom vs. Reflex', hitLine: '1d8 + Wisdom modifier fire damage. Until the start of your next turn, you can use the Fire Hawk Attack against the target.', missLine: null, effectLine: null } as PcPowerInput;
  const FHA: PcPowerInput = { id: '0d43f0ef-d80f-470e-b6e9-de083c906930', name: 'Fire Hawk Attack', usage: 'At-Will', actionType: 'Opportunity Action', attackType: 'Ranged', rangeLine: 'Ranged 10', keywords: ['Fire', 'Implement', 'Primal'], className: null, level: null, target: null, attackLine: 'Wisdom vs. Reflex', hitLine: '1d8 + Wisdom modifier fire damage.', missLine: null, effectLine: null, triggerLine: 'The target takes any action that can provoke opportunity attacks' } as PcPowerInput;
  function hawkBoard(): Runner {
    const cards = [FH, FHA].map(p => { const d = compilePcPower(p, { level: 1, abilities: AB }).def; return { ...d, attack: { ...d.attack!, bonus: 6 } }; });
    const r = runner(encounter({
      battlefield: arena(20, 12),
      combatants: [
        pc('druid', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: cards }),
        pc('fighter', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 5 }),
        monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, powers: [slam] }),
      ],
    }));
    r.start();
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'druid', powerId: FH.id, targetIds: ['orc'] });
    r.untilTurn('orc');
    return r;
  }
  it('the druid holds the follow-up: leaving the fighter\'s square provokes it even with the fighter\'s attack spent; an open square does not', () => {
    const r = hawkBoard();
    const t = buildTerrain(r.state.battlefield);
    const orc = r.at('orc');
    assert.equal(followUpHolders(r.state, orc).length, 1);
    r.state.combatants.fighter.actions.oaUsedThisTurnAgainst.push('orc');
    assert.equal(followUpAt(r.state, t, orc, { x: 8, y: 5 }, 'move'), true, 'beside the fighter');
    assert.equal(followUpAt(r.state, t, orc, { x: 11, y: 8 }, 'move'), false, 'open ground');
    assert.equal(followUpAt(r.state, t, orc, { x: 11, y: 8 }, 'ranged'), true, 'a ranged attack provokes anywhere in the card\'s range');
  });
  it('the druid\'s opportunity action spent: no holder', () => {
    const r = hawkBoard();
    r.state.combatants.druid.actions.oaUsedThisTurnAgainst.push('orc');
    assert.equal(followUpHolders(r.state, r.at('orc')).length, 0);
  });
});
