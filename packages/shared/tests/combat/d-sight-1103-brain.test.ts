/**
 * 0.8.348 (lane D-SIGHT, item 1) — the brain on the engine's own threat check, its charge lanes, the active Perception
 * search, and never re-proposing an attack already spent.
 *
 * Owed since 0.8.331 (lane sight-oa-1003, "Not reached"): the brain's risk estimates (`moveProvokes`, `adjacentEnemyAt`)
 * used `max(1, e.reach)` and `combatantsSee`, not the engine's `oaReach` and `seesCreature`; `chargeRouteTo` counted
 * threatened squares with the execution-time reading; "it succeeds at noticing you" had no active Perception command;
 * `wantsToHide` read `status.hidden` as hidden from everyone. HOTFIX-WATCH-DEFERRED D: three refused rows on 0.8.239
 * ("Glaive Sweep", "Tentacle Flurry", "Telescoping Tentacle": expended / no standard).
 *
 * RULES
 *   RC p.246 (Opportunity Attacks): leaving a square an enemy threatens provokes; a creature threatens the squares
 *     adjacent to it unless it has threatening reach; it must see you; one opportunity attack per combatant's turn.
 *   PHB p.290 / RC p.241 (Shift): a shift provokes no opportunity attack — Combat Challenge (PHB p.76) punishes a
 *     marked enemy's shift with an immediate interrupt.
 *   RC Stealth / Perception: a hidden creature stays hidden from an enemy until it "succeeds at noticing you" — an active
 *     Perception check opposed by the hider's Stealth check.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-sight-1103-brain.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, key, mba, monster, monsterAttack, pc, runner, type Runner } from './harness.js';
import { _brainInternal, monsterPlaybook, nextCommand, runBrainTurn } from '../../src/proving/brain.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { chargeRouteTo } from '../../src/combat/engine/movement.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import type { Combatant, TriggerDef } from '../../src/combat/types.js';

const { buildSituation, moveProvokes, adjacentEnemyAt, wantsToHide, quietChargeLane } = _brainInternal;
const sit = (r: Runner, id: string) => buildSituation(r.state, r.at(id), monsterPlaybook(r.at(id).role), true);
const alert = (r: Runner) => { for (const c of Object.values(r.state.combatants)) c.status.alerted = true; };

/** An orc (the brain) at (5,5); a hero placed per test. The orc's turn. */
function field(hero: Parameters<typeof pc>[1], extra: Parameters<typeof monster>[1] = {}): Runner {
  const r = runner(encounter({ battlefield: arena(14, 12), combatants: [
    monster('orc', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6, ...extra }),
    pc('hero', { initiativeBonus: 0, ...hero }),
  ] }));
  r.start();
  alert(r);
  assert.equal(r.turn(), 'orc');
  return r;
}

describe('D-SIGHT 1 — moveProvokes / adjacentEnemyAt read the engine\'s threat', () => {
  it('a reach-2 hero two squares away does not threaten without Threatening Reach (it did, max(1, reach))', () => {
    const r = field({ pos: { x: 7, y: 5, elev: 0 }, reach: 2 } as never);
    const s = sit(r, 'orc');
    assert.equal(moveProvokes(s, cell(5, 3)), false, 'leaving (5,5) — two from the hero');
    assert.equal(adjacentEnemyAt(s, cell(5, 5)), false, 'a shot from (5,5) provokes nothing');
  });

  it('…and does with Threatening Reach', () => {
    const r = field({ pos: { x: 7, y: 5, elev: 0 }, reach: 2 } as never);
    r.at('hero').reach = 2;
    r.at('hero').passives.traits.push('threateningReach');
    const s = sit(r, 'orc');
    assert.equal(moveProvokes(s, cell(5, 2)), true);
    assert.equal(adjacentEnemyAt(s, cell(5, 5)), true);
  });

  it('a blinded hero beside the orc does not threaten it (seesCreature)', () => {
    const r = field({ pos: { x: 6, y: 5, elev: 0 } });
    r.at('hero').conditions.push({ id: 'b1', kind: 'blinded', sourceId: 'orc', duration: { kind: 'untilEndOfEncounter' }, appliedRound: 1, armed: true } as never);
    const s = sit(r, 'orc');
    assert.equal(moveProvokes(s, cell(3, 5)), false);
    assert.equal(adjacentEnemyAt(s, cell(5, 5)), false);
  });

  it('a hero that already took its opportunity attack this turn does not threaten again', () => {
    const r = field({ pos: { x: 6, y: 5, elev: 0 } });
    const s0 = sit(r, 'orc');
    assert.equal(moveProvokes(s0, cell(3, 5)), true, 'control: it threatens');
    r.at('hero').actions.oaUsedThisTurnAgainst = ['orc'];
    assert.equal(moveProvokes(sit(r, 'orc'), cell(3, 5)), false);
  });

  it('the walk is judged square by square: a path that passes beside the hero provokes, though the start is clear', () => {
    // A wall column at x = 6 from y = 0 to y = 7 forces the orc round its south end, past the hero at (7,9).
    const blocked = [0, 1, 2, 3, 4, 5, 6, 7].map(y => key(6, y));
    const r = runner(encounter({ battlefield: arena(14, 12, { blocked }), combatants: [
      monster('orc', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, speed: 8 }),
      pc('hero', { pos: { x: 7, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start(); alert(r);
    const s = sit(r, 'orc');
    assert.ok(s.reach.has(key(8, 6)), 'the orc can get round the wall to (8,6)');
    assert.equal(moveProvokes(s, cell(8, 6)), true, 'its path leaves a square beside the hero');
    assert.equal(moveProvokes(s, cell(4, 3)), false, 'a walk the other way passes nobody');
  });

  it('a one-square shift is free — unless the orc is marked by an adjacent fighter whose Combat Challenge punishes it', () => {
    const challenge: TriggerDef = { when: 'markedEnemyShifts', actionCost: 'immediateInterrupt', label: 'Combat Challenge', auto: true, then: { usePower: '$mba' } } as never;
    const r = field({ pos: { x: 6, y: 5, elev: 0 }, triggers: [challenge] } as never);
    assert.equal(moveProvokes(sit(r, 'orc'), cell(4, 5)), false, 'not marked: the shift is free');
    r.at('orc').marks.markedBy = 'hero';
    assert.equal(moveProvokes(sit(r, 'orc'), cell(4, 5)), true, 'marked by the challenger: the shift is punished');
  });
});

describe('D-SIGHT 1 — wantsToHide reads hidden per enemy', () => {
  it('a lurker hidden from one hero but seen by the other still wants to hide; hidden from both, it does not', () => {
    const r = runner(encounter({ battlefield: arena(14, 12), combatants: [
      monster('skulk', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, role: 'lurker' }),
      pc('a', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 0 }),
      pc('b', { pos: { x: 9, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    const sk = r.at('skulk');
    sk.status.hidden = true;
    sk.conditions.push({ id: 'h-a', kind: 'hidden', sourceId: 'skulk', duration: { kind: 'permanent' }, appliedRound: 1, armed: true, data: { vsId: 'a' } } as never);
    assert.equal(wantsToHide(r.state, sk), true);
    sk.conditions.push({ id: 'h-b', kind: 'hidden', sourceId: 'skulk', duration: { kind: 'permanent' }, appliedRound: 1, armed: true, data: { vsId: 'b' } } as never);
    assert.equal(wantsToHide(r.state, sk), false);
  });
});

describe('D-SIGHT 1 — the active Perception search (a minor action)', () => {
  /** The rogue hid from the ogre (Stealth 18 recorded); the ogre's turn. */
  function hidden(perception = 4): Runner {
    const r = runner(encounter({ battlefield: arena(14, 12), combatants: [
      monster('ogre', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 20, perception } as never),
      pc('rogue', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start(); alert(r);
    const rogue = r.at('rogue');
    rogue.status.hidden = true;
    rogue.conditions.push({ id: 'h-o', kind: 'hidden', sourceId: 'rogue', sourceLabel: 'from ogre', duration: { kind: 'permanent' }, appliedRound: 1, armed: true, data: { vsId: 'ogre', stealth: 18 } } as never);
    return r;
  }

  it('Perception 14 + 4 = 18 ties the Stealth 18: the rogue is found, revealed, and the minor action is spent', () => {
    const r = hidden();
    r.d20(14);
    const res = r.do({ type: 'Search', actorId: 'ogre' });
    const chk = evs(res, 'SkillChecked')[0];
    assert.deepEqual([chk.skill, chk.total, chk.dc, chk.success], ['Perception', 18, 18, true]);
    assert.equal(r.at('rogue').status.hidden, false);
    assert.equal(r.at('ogre').actions.minor, 0);
    assert.ok(evs(res, 'Note').some(n => /ogre searches \(Perception 18\) and finds rogue \(Stealth 18\)/.test(n.text)));
  });

  it('a low roll finds nothing; the rogue stays hidden', () => {
    const r = hidden();
    r.d20(3);
    const res = r.do({ type: 'Search', actorId: 'ogre' });
    assert.equal(evs(res, 'SkillChecked')[0].success, false);
    assert.equal(r.at('rogue').status.hidden, true);
  });

  it('refused with nobody hidden from the searcher, and for a blinded searcher', () => {
    const r = hidden();
    r.at('rogue').conditions = r.at('rogue').conditions.filter(c => c.kind !== 'hidden');
    r.at('rogue').status.hidden = false;
    assert.ok(r.check({ type: 'Search', actorId: 'ogre' }).reasons.some(x => /no creature ogre knows of is hidden from it/.test(x)));
    const r2 = hidden();
    r2.at('ogre').conditions.push({ id: 'bl', kind: 'blinded', sourceId: 'rogue', duration: { kind: 'untilEndOfEncounter' }, appliedRound: 1, armed: true } as never);
    assert.equal(r2.check({ type: 'Search', actorId: 'ogre' }).legal, false);
  });

  it('found by one, still hidden from the other ogre it fooled', () => {
    const r = runner(encounter({ battlefield: arena(14, 12), combatants: [
      monster('ogre', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 20, perception: 4 } as never),
      monster('ogre2', { pos: { x: 3, y: 9, elev: 0 }, initiativeBonus: 10, perception: 4 } as never),
      pc('rogue', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start(); alert(r);
    const rogue = r.at('rogue');
    rogue.status.hidden = true;
    for (const id of ['ogre', 'ogre2']) rogue.conditions.push({ id: `h-${id}`, kind: 'hidden', sourceId: 'rogue', duration: { kind: 'permanent' }, appliedRound: 1, armed: true, data: { vsId: id, stealth: 15 } } as never);
    r.d20(15);
    r.do({ type: 'Search', actorId: 'ogre' });
    assert.equal(r.at('rogue').status.hidden, true, 'still hidden from ogre2');
    assert.deepEqual(r.at('rogue').conditions.filter(c => c.kind === 'hidden').map(c => c.data?.vsId), ['ogre2']);
  });

  it('the brain searches first when it has lost a hero nearby', () => {
    const r = hidden();
    const step = nextCommand(r.state, 'ogre', mulberry32(3), { playbook: monsterPlaybook('brute') });
    assert.equal(step?.command.type, 'Search');
    assert.match(step?.rationale ?? '', /searches for rogue/);
  });

  it('a Hide records the Stealth total on each mark (what a search opposes)', () => {
    // Out of the ogre's sight behind a wall column at x = 6 (RC: out of sight is enough to become hidden).
    const blocked = [2, 3, 4, 5, 6, 7, 8].map(y => key(6, y));
    const r = runner(encounter({ battlefield: arena(14, 12, { blocked }), combatants: [
      pc('rogue', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6 }),
      monster('ogre', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 0, perception: 2 } as never),
    ] }));
    r.start();
    r.do({ type: 'Move', actorId: 'rogue', path: [cell(8, 5)], mode: 'walk' });
    r.d20(19);
    r.do({ type: 'Hide', actorId: 'rogue' });
    const mark = r.at('rogue').conditions.find(c => c.kind === 'hidden' && c.data?.vsId === 'ogre');
    assert.ok(mark, 'hidden from the ogre');
    assert.equal(typeof mark!.data?.stealth, 'number', 'the mark keeps the check total');
  });
});

describe('D-SIGHT 1 — charge lanes count the creatures they provoke', () => {
  /** The orc at (2,5) charges the hero at (9,5); a guard (the hero's ally) stands at (5,3), one row off the straight lane. */
  function lane(): Runner {
    const r = runner(encounter({ battlefield: arena(14, 12), combatants: [
      monster('orc', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, speed: 8 }),
      pc('hero', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 0 }),
      pc('guard', { pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start(); alert(r);
    return r;
  }

  it('chargeRouteTo takes the lane that leaves no square beside the guard', () => {
    const r = lane();
    const ctx = new Ctx(r.state, { die: () => 1 }, r.state.lastCmd + 1);
    const route = chargeRouteTo(ctx, r.at('orc'), r.at('hero'), cell(8, 5), false);
    assert.ok(route, 'a lane exists');
    const besideGuard = route!.slice(0, -1).some(p => Math.max(Math.abs(p.x - 5), Math.abs(p.y - 3)) <= 1);
    assert.equal(besideGuard, false, `route ${JSON.stringify(route)}`);
  });

  it('the brain\'s charge walks the quiet lane when its own leg would provoke', () => {
    const r = lane();
    // A greedy leg that bends up past the guard: (3,4) (4,4) (5,4) (6,4) (7,5) (8,5).
    const loud = { type: 'Charge' as const, actorId: 'orc', targetId: 'hero', path: [cell(3, 4), cell(4, 4), cell(5, 4), cell(6, 4), cell(7, 5), cell(8, 5)] };
    assert.ok(r.check(loud).provokes.length > 0, 'the loud lane provokes the guard');
    const picked = quietChargeLane(r.state, loud);
    assert.equal(picked.type, 'Charge');
    assert.equal(r.check(picked).provokes.length, 0);
  });
});

describe('D-SIGHT 1 — the brain never re-proposes an attack it has already spent (HOTFIX-WATCH D)', () => {
  it('three turns of a soldier with an encounter power and a recharge: no refused command', () => {
    const glaive = monsterAttack('Glaive Sweep', 8, 'ac', '2d8+4', { usage: { kind: 'encounter' }, area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' } });
    const tentacle = monsterAttack('Telescoping Tentacle', 8, 'ref', '1d8+3', { usage: { kind: 'recharge', on: [5, 6] } as never, area: { kind: 'melee', reach: 2 } });
    let r = runner(encounter({ battlefield: arena(14, 12), combatants: [
      monster('kuo', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 200, powers: [monsterAttack('Slam', 8, 'ac', '1d8+3', { basic: 'melee' }), glaive, tentacle] }),
      pc('a', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
      pc('b', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
    ] }));
    r.start(); alert(r);
    let rejected = 0;
    const refused: string[] = [];
    for (let turn = 0; turn < 3; turn++) {
      if (r.turn() !== 'kuo') r.untilTurn('kuo');
      const out = runBrainTurn(r.state, 'kuo', r.rng, mulberry32(11 + turn), (c: Combatant) => monsterPlaybook(c.role));
      r.state = out.state;
      rejected += out.rejected;
      refused.push(...out.commands.filter(c => !c.legal).map(c => `${c.rationale}: ${c.reasons.join('; ')}`));
    }
    assert.equal(rejected, 0, refused.join(' | '));
  });
});
