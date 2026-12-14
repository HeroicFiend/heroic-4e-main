/**
 * Lane O-CONJ-C (0.8.351; owed from O-CONJ-A: "the hero bot never picks squares for these utility dailies"): the hero bot
 * picks placement squares by the nearest-useful-square rule, so it uses Static Mote and Guardian Archons again.
 *
 * Cards: PROD_CARDS (o-conj-b-1105-cards.ts, prod text read 2026-11-05) — Static Mote e7e4e88a…, Guardian Archons 9261e96c….
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-conj-c-1105-hero-placement.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, mba, monster, monsterAttack, pc, runner, type PowerDef, type Runner } from './harness.js';
import { compilePcPower, companionLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { nextCommand } from '../../src/proving/brain.js';
import { heroPlaybookFor } from '../../src/proving/heroBot.js';
import { heroPlacementSquares } from '../../src/proving/heroPlacement.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { buildTerrain } from '../../src/combat/geometry.js';
import { PROD_CARDS } from './o-conj-b-1105-cards.js';

const AB = { str: 10, con: 12, dex: 12, int: 18, wis: 14, cha: 18 };
function card(name: keyof typeof PROD_CARDS, level: number): PowerDef {
  const c = PROD_CARDS[name] as unknown as { id: string; usage: string; actionType: string; attackType: string | null; rangeLine: string | null; keywords: string[]; className: string | null; level: number | null; fields: Record<string, string> };
  const F = c.fields;
  const sustain = ['Sustain Minor', 'Sustain Move', 'Sustain Standard'].map(k => (F[k] ? `${k}: ${F[k]}` : null)).find(Boolean) ?? null;
  const input = {
    id: c.id, name, usage: c.usage, usageRaw: c.usage, actionType: c.actionType, attackType: c.attackType, rangeLine: c.rangeLine,
    keywords: [...c.keywords], className: c.className, level: c.level, target: F.Target ?? null, attackLine: F.Attack ?? null,
    hitLine: F.Hit ?? null, missLine: F.Miss ?? null, effectLine: F.Effect ?? null, requirementLine: F.Requirement ?? null, triggerLine: F.Trigger ?? null,
    sustainLine: sustain, computedAttackBonus: F.Attack ? 6 : null, computedDamageExpression: null, targetDefense: null, ...companionLinesFrom(F),
  } as PcPowerInput;
  return compilePcPower(input, { level, abilities: AB }).def;
}
const slam = monsterAttack('Slam', 8, 'ac', '1d8+3', { basic: 'melee' });

function board(power: PowerDef, orcs = 2, withBasic = true): Runner {
  const r = runner(encounter({
    battlefield: arena(24, 14),
    combatants: [
      pc('adept', { pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 20, level: 10, abilities: AB, powers: withBasic ? [mba(6), power] : [power], controller: 'brain', role: 'controller' }),
      ...Array.from({ length: orcs }, (_, i) => monster(`orc${i + 1}`, { pos: { x: 8 + i, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 60, powers: [slam] })),
    ],
  }));
  r.start();
  for (const c of Object.values(r.state.combatants)) c.status.alerted = true;
  return r;
}

describe('O-CONJ-C — the hero bot picks the squares', () => {
  it('Guardian Archons: three distinct squares within 5, the nearest beside the nearest orc', () => {
    const archons = card('Guardian Archons', 10);
    const r = board(archons);
    const enemies = Object.values(r.state.combatants).filter(c => c.side === 'enemy');
    const sq = heroPlacementSquares(r.state, buildTerrain(r.state.battlefield), r.at('adept'), archons, enemies)!;
    assert.equal(sq.length, 3);
    assert.equal(new Set(sq.map(c => `${c.x},${c.y}`)).size, 3);
    for (const c of sq) assert.ok(Math.max(Math.abs(c.x - 4), Math.abs(c.y - 6)) <= 5, `${c.x},${c.y} within the burst`);
    assert.equal(Math.max(Math.abs(sq[0].x - 8), Math.abs(sq[0].y - 6)), 1, 'beside orc1');
  });
  it('the hero bot uses Guardian Archons (two orcs near, no swing of its own this turn), and the engine accepts the squares: three guardians stand', () => {
    const archons = card('Guardian Archons', 10);
    const r = board(archons, 2, false);
    const step = nextCommand(r.state, 'adept', mulberry32(3), { playbook: heroPlaybookFor(r.at('adept')) });
    assert.ok(step && step.command.type === 'UsePower' && step.command.powerId === archons.id, step?.rationale);
    assert.match(step!.rationale, /places Guardian Archons at/);
    r.do(step!.command);
    assert.equal(r.state.conjurations.filter(c => c.label.startsWith('Guardian Archons')).length, 3);
  });
  it('a daily is kept when only one orc is near', () => {
    const archons = card('Guardian Archons', 10);
    const r = board(archons, 1, false);
    const step = nextCommand(r.state, 'adept', mulberry32(3), { playbook: heroPlaybookFor(r.at('adept')) });
    assert.ok(!(step?.command.type === 'UsePower' && step.command.powerId === archons.id), step?.rationale);
  });
  it('Static Mote (at-will): placed in the square nearest the orc, legal', () => {
    const mote = card('Static Mote', 1);
    const r = board(mote, 1);
    const enemies = Object.values(r.state.combatants).filter(c => c.side === 'enemy');
    const sq = heroPlacementSquares(r.state, buildTerrain(r.state.battlefield), r.at('adept'), mote, enemies)!;
    assert.equal(sq.length, 1);
    const check = r.check({ type: 'UsePower', actorId: 'adept', powerId: mote.id, targetIds: [], origin: sq[0] });
    assert.ok(check.legal, check.reasons.join('; '));
    const res = r.do({ type: 'UsePower', actorId: 'adept', powerId: mote.id, targetIds: [], origin: sq[0] });
    assert.ok(res.length > 0);
    assert.ok(r.state.conjurations.some(c => /Static Mote/.test(c.label)), 'the mote stands');
  });
});
