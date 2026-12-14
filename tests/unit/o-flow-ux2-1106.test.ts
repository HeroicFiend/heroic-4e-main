/**
 * 0.8.353 (lane O-FLOW-UX2; OWED-0.8.351-after "O-FLOW-UX" + "O-ROUTE-UX" leftovers).
 *
 *   4. Route shading: a Large hero's whole footprint; a shift shades only where a shift provokes (a "provokes when it
 *      shifts" condition — the engine's own `actProvokedIds`); the shading tracks what the route spends (a foe the drawn
 *      route already provokes) and what changes mid-turn (an ally's "cannot make opportunity attacks", an opportunity
 *      attack spent); foes the party cannot see stay unshaded, but the drawn route's own step list still names their
 *      swing (the engine counts every taker).
 *   5. The search shading is the engine's own reach (searchReach1106.ts): a wall stops it, a fog bank does not.
 *   + source pins: the VttPage wiring (mode + spent), the client search shading's predicate.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { view } from '../../packages/shared/src/combat/view.ts';
import { arena, encounter, monster, pc, runner, type Runner } from '../../packages/shared/tests/combat/harness.ts';
import { searchSquares, threatCellsFor, threatLabel } from '../../packages/client/src/components/proving/routeUx1105.ts';
import { routeBanner } from '../../packages/client/src/components/proving/drawnRoute.ts';

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');
const keys = (cells: Array<{ x: number; y: number }>): string[] => cells.map(c => `${c.x},${c.y}`).sort();

/** The hero at (2,5), the orc at (6,5), alerted, on a 14×12 floor; `large` makes the hero Large (2×2). */
function table(o: { large?: boolean; goblin?: boolean } = {}): Runner {
  const r = runner(encounter({ battlefield: arena(14, 12), combatants: [
    pc('hero', { name: 'Ayla', pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6, maxHp: 200, ...(o.large ? { size: 'large' as const } : {}) }),
    monster('orc', { name: 'Orc', pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ...(o.goblin ? [monster('gob', { name: 'Goblin', pos: { x: 6, y: 8, elev: 0 }, initiativeBonus: 0 })] : []),
  ] }));
  r.start();
  r.state.combatants.orc.status.alerted = true;
  if (o.goblin) r.state.combatants.gob.status.alerted = true;
  return r;
}
const ring = (cx: number, cy: number): string[] => {
  const out: string[] = [];
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) out.push(`${cx + dx},${cy + dy}`);
  return out.sort();
};

describe('O-FLOW-UX2 4a — a Large hero is shaded by its whole footprint', () => {
  it('a Medium hero: the eight squares around the orc (unchanged)', () => {
    const v = view(table().state, 'party');
    assert.deepEqual(keys(v.threatened!.cells), ring(6, 5));
  });

  it('a Large hero: the squares in the orc\'s reach that its footprint covers where leaving provokes — the same ring, never squares two away, never the orc\'s own', () => {
    const r = table({ large: true });
    assert.equal(r.at('hero').sizeCells, 2);
    const v = view(r.state, 'party');
    const got = keys(v.threatened!.cells);
    assert.deepEqual(got, ring(6, 5), 'any part of the hero on a red square provokes by leaving');
    assert.ok(!got.includes('6,5'));
  });

  it('it is the engine\'s answer: a Large hero whose footprint covers a red square provokes on leaving it; one clear of every red square does not', () => {
    const r = table({ large: true });
    // Footprint at origin (4,3) covers (4..5, 3..4): (5,4) is red, so a step west out of it provokes.
    r.at('hero').pos = { x: 4, y: 3, elev: 0 };
    const red = new Set(keys(view(r.state, 'party').threatened!.cells));
    assert.ok(red.has('5,4') && !red.has('4,4') && !red.has('4,3'));
    const leaving = r.check({ type: 'Move', actorId: 'hero', path: [{ x: 3, y: 3 }], mode: 'walk' });
    assert.ok(leaving.provokes.some(p => p.by === 'orc'));
    // Origin (2,3) covers (2..3, 3..4): none red.
    r.at('hero').pos = { x: 2, y: 3, elev: 0 };
    assert.ok(!['2,3', '3,3', '2,4', '3,4'].some(k => red.has(k)));
    const clear = r.check({ type: 'Move', actorId: 'hero', path: [{ x: 1, y: 3 }], mode: 'walk' });
    assert.equal(clear.provokes.length, 0);
  });
});

describe('O-FLOW-UX2 4b — a shift shades only where a shift provokes', () => {
  it('no "provokes when it shifts" rule: the view has no shift squares; the client shades nothing in shift mode and says so', () => {
    const v = view(table().state, 'party');
    assert.equal(v.threatened!.shiftCells, undefined);
    assert.equal(threatCellsFor(v, 'hero', { shift: true }).length, 0);
    assert.equal(threatCellsFor(v, 'hero').length, 8, 'a walk still shades the ring');
    assert.equal(threatLabel(v, 'hero', { shift: true }), 'A shift provokes from none of them');
  });

  it('a "provokes opportunity attacks when it shifts" condition on the hero (Dragotha\'s Curse, Warning Strike\'s family): the ring is red for a shift too, by the engine\'s own actProvokedIds', () => {
    const r = table();
    r.at('hero').conditions.push({ id: 'pv', kind: 'provokes', sourceId: 'orc', sourceLabel: 'test', duration: { kind: 'untilEndOfEncounter' }, appliedRound: 1, armed: true, data: { provokes: { acts: ['shift'], from: 'any' } } } as never);
    const v = view(r.state, 'party');
    assert.deepEqual(keys(v.threatened!.shiftCells ?? []), ring(6, 5));
    assert.equal(threatCellsFor(v, 'hero', { shift: true }).length, 8);
    // The engine agrees: a shift out of (5,5) provokes the orc.
    r.at('hero').pos = { x: 5, y: 5, elev: 0 };
    const ev = r.do({ type: 'Move', actorId: 'hero', path: [{ x: 4, y: 5 }], mode: 'shift' });
    assert.ok(ev.some(e => e.body.type === 'OAProvoked' && e.body.byId === 'orc'), 'the shift provoked');
  });
});

describe('O-FLOW-UX2 4c — the shading tracks what the route and the turn change', () => {
  it('a foe the drawn route already provokes has spent its opportunity attack: its squares further on are clear, another foe\'s stay red', () => {
    const r = table({ goblin: true });
    r.at('hero').pos = { x: 5, y: 6, elev: 0 };
    const v = view(r.state, 'party');
    // Leaving (5,6) provokes the orc (beside it); (4,6) and (4,7) are clear of both, so the route provokes the orc only.
    const leg = r.check({ type: 'Move', actorId: 'hero', path: [{ x: 4, y: 6 }, { x: 4, y: 7 }], mode: 'walk' });
    assert.deepEqual(leg.provokes.map(p => p.by), ['orc']);
    const before = keys(threatCellsFor(v, 'hero'));
    const after = keys(threatCellsFor(v, 'hero', { spent: leg.provokes }));
    assert.ok(before.includes('6,6') && before.includes('5,4'), 'the orc\'s ring');
    assert.ok(!after.includes('5,4'), 'the orc\'s squares clear once its swing is spent');
    assert.ok(after.includes('5,7') && after.includes('7,9'), 'the goblin\'s ring stays');
    assert.ok(after.includes('6,7') || after.includes('5,7'), 'a square both threaten stays red for the goblin');
    assert.match(threatLabel(v, 'hero', { spent: leg.provokes }) ?? '', /^Threatened by Goblin · Orc swings at step 1 \(its other squares are clear after\)$/);
  });

  it('mid-turn changes reach the view: an ally\'s "cannot make opportunity attacks" on the orc, or an opportunity attack it already spent, clears its squares', () => {
    const r = table({ goblin: true });
    assert.ok(keys(view(r.state, 'party').threatened!.cells).includes('5,4'));
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'noOpportunityActions', duration: { kind: 'untilEndOfEncounter' } } } as never);
    const v1 = view(r.state, 'party');
    assert.ok(!keys(v1.threatened!.cells).includes('5,4'), 'the orc can no longer swing');
    assert.ok(keys(v1.threatened!.cells).includes('5,9'), 'the goblin still threatens');
    const q = table({ goblin: true });
    q.at('gob').actions.oaUsedThisTurnAgainst.push('hero');
    q.state.lastSeq += 1; // a new engine moment (the view's cache is per moment)
    assert.ok(!keys(view(q.state, 'party').threatened!.cells).includes('5,9'), 'the goblin\'s swing is spent');
  });

  it('a foe the party cannot see is never shaded, yet the drawn route\'s steps still name its swing ("an enemy") — the engine counts every taker', () => {
    const r = table();
    const orc = r.at('orc');
    orc.status.hidden = true;
    orc.conditions.push({ id: 'h', kind: 'hidden', sourceId: 'orc', sourceLabel: 'from Ayla', duration: { kind: 'permanent' }, appliedRound: 1, armed: true, data: { vsId: 'hero', stealth: 20 } } as never);
    r.state.lastSeq += 1;
    r.at('hero').pos = { x: 5, y: 5, elev: 0 };
    const v = view(r.state, 'party');
    assert.equal(threatCellsFor(v, 'hero').length, 0);
    const leg = r.check({ type: 'Move', actorId: 'hero', path: [{ x: 4, y: 5 }], mode: 'walk' });
    assert.ok(leg.provokes.some(p => p.by === 'orc'), 'the engine: the unseen orc swings');
    const b = routeBanner({ actorId: 'hero', cells: [{ x: 4, y: 5 }] }, { x: 5, y: 5 }, leg, { nameOf: id => v.combatants.find(c => c.id === id)?.name ?? 'an enemy', budget: 6 });
    assert.ok(b.provokes.some(p => /provokes an enemy/.test(p.text)), b.provokes.map(p => p.text).join(' | '));
  });

  it('the label mentions a foe the party lost sight of', () => {
    const v = view(table().state, 'party');
    assert.equal(threatLabel({ ...v, lostToHiding: 1 }, 'hero'), 'Threatened by Orc · an enemy you lost sight of may also swing');
  });

  it('VttPage passes the route\'s mode and its spent foes to the shading and the label', () => {
    const vtt = src('../../packages/client/src/pages/VttPage.vue');
    assert.match(vtt, /function provingThreatOpts\(\): ThreatOpts \{\s*return \{ shift: provingEngineMode\(\) === 'shift', spent: provingRouteLeg\.value\?\.provokes \?\? null \};/);
    assert.match(vtt, /threatCellsFor\(engineClient\.view\.value, engineClient\.me\.value\?\.id, provingThreatOpts\(\)\)/);
    assert.match(vtt, /threatLabel\(engineClient\.view\.value, engineClient\.me\.value\?\.id, provingThreatOpts\(\)\)/);
  });
});

describe('O-FLOW-UX2 5 — the search shading is the engine\'s reach', () => {
  it('a wall stops it; a sight-blocking fog bank does not (the hero can listen into it)', () => {
    const wall = ['6,1', '6,2', '6,3', '6,4', '6,5', '6,6', '6,7', '6,8', '6,9', '6,10'];
    const r = runner(encounter({ battlefield: arena(14, 12, { blocked: wall }), combatants: [
      pc('ayla', { name: 'Ayla', pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20 }),
      monster('m', { pos: { x: 10, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.state.zones.push({ id: 'fog', label: 'Fog bank', ownerId: 'm', cells: ['4,4', '4,5', '4,6', '5,4', '5,5', '5,6'], effects: { blocksSight: true }, duration: { kind: 'untilEndOfEncounter' }, enteredThisTurn: [], createdRound: 1 } as never);
    const sq = searchSquares(view(r.state, 'party'), { searcherId: 'ayla', total: 10, checks: [] });
    const got = new Set(keys(sq.looked));
    assert.ok(sq.looked.every(c => c.x < 6), 'nothing past the wall');
    assert.ok(got.has('5,5') && got.has('4,5'), 'the fog bank\'s squares are searched');
  });

  it('routeUx1105 asks the shared searchReachesSquare (one rule with the engine)', () => {
    const ux = src('../../packages/client/src/components/proving/routeUx1105.ts');
    assert.match(ux, /import \{ searchReachesSquare \} from '@heroic4e\/shared\/combat\/searchReach1106\.js';/);
    assert.match(ux, /if \(searchReachesSquare\(t, viewer, \{ x, y \}\)\) looked\.push/);
  });
});

describe('O-FLOW-UX2 1 — the phone Targets panel, opened, takes the bottom stack row', () => {
  it('the opened (compact) panel sits on the hero strip, where its folded line was — not at 176px', () => {
    const etp = src('../../packages/client/src/components/proving/EngineTargetPanel.vue');
    assert.match(etp, /\.etp\.etp--compact \{ bottom: calc\(56px \+ var\(--delve-notes-h, 0px\)\); \}/);
    assert.match(etp, /\.etp\.etp--folded \{\s*bottom: calc\(56px \+ var\(--delve-notes-h, 0px\)\);/);
  });
  it('the route panel says "Red squares" only when some square is red', () => {
    const prp = src('../../packages/client/src/components/proving/ProvingRoutePanel.vue');
    assert.match(prp, /const threatRed = computed\(\(\) => \/\^Threatened by \/\.test\(props\.threat \?\? ''\)\);/);
    assert.match(prp, /\{\{ threatRed \? 'Red squares: leaving one provokes\. ' : '' \}\}\{\{ props\.threat \}\}\./);
  });
});
