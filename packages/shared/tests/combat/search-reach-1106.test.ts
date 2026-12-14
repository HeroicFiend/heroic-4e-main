/**
 * 0.8.353 (lane O-FLOW-UX2): the Search command (an active Perception check, `searchForHidden`) reaches only the hidden
 * creatures no wall, rock or closed door stands between (searchReach1106.ts). A cloud or the dark does not stop it.
 * Before: it rolled against every creature hidden from the searcher, wherever it was on the map (movement.ts
 * `hiddenFromSearcher`).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { arena, encounter, monster, pc, runner, type Runner } from './harness.ts';
import { buildTerrain } from '../../src/combat/geometry.ts';
import { searchReaches } from '../../src/combat/searchReach1106.ts';

/** Ayla at (2,5) on a 16×12 floor; a wall down x=7 (rows 1–10) when `walled`; goblins hidden from her (Stealth 12). */
function hiders(o: { walled?: boolean; door?: boolean; goblins: Array<{ id: string; x: number; y: number }> }): Runner {
  const wall = o.walled ? Array.from({ length: 10 }, (_, i) => `7,${i + 1}`).filter(k => !(o.door && k === '7,5')) : [];
  const r = runner(encounter({
    battlefield: arena(16, 12, {
      blocked: wall,
      ...(o.door ? { doors: [{ id: 'd1', cells: [{ x: 7, y: 5 }], state: 'closed' as const }] } : {}),
    }),
    combatants: [
      pc('ayla', { name: 'Ayla', pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20 }),
      ...o.goblins.map(g => monster(g.id, { name: `Goblin ${g.id}`, pos: { x: g.x, y: g.y, elev: 0 }, initiativeBonus: 0 })),
    ],
  }));
  r.start();
  for (const g of o.goblins) {
    const c = r.at(g.id);
    c.status.seenBy = ['party', 'enemy'];
    c.status.hidden = true;
    c.conditions.push({ id: `h-${g.id}`, kind: 'hidden', sourceId: g.id, sourceLabel: 'from Ayla', duration: { kind: 'permanent' }, appliedRound: 1, armed: true, data: { vsId: 'ayla', stealth: 12 } } as never);
  }
  r.untilTurn('ayla');
  return r;
}
const checks = (events: ReturnType<Runner['do']>): string[] =>
  events.flatMap(e => (e.body.type === 'SkillChecked' && typeof e.body.purpose === 'string' && e.body.purpose.startsWith('search for ') ? [`${e.body.purpose.slice(11)}:${e.body.success}`] : []));

describe('O-FLOW-UX2 — a search reaches past no wall', () => {
  it('a goblin in the open is checked and found (unchanged)', () => {
    const r = hiders({ goblins: [{ id: 'a', x: 10, y: 5 }] });
    r.d20(15);
    assert.deepEqual(checks(r.do({ type: 'Search', actorId: 'ayla' })), ['Goblin a:true']);
    assert.equal(r.at('a').status.hidden, false);
  });

  it('two goblins, one behind a wall: only the one in reach is checked; the other stays hidden and unmentioned', () => {
    const r = hiders({ walled: true, goblins: [{ id: 'near', x: 5, y: 3 }, { id: 'far', x: 11, y: 5 }] });
    r.d20(15);
    const ev = r.do({ type: 'Search', actorId: 'ayla' });
    assert.deepEqual(checks(ev), ['Goblin near:true']);
    assert.equal(r.at('far').status.hidden, true);
    assert.ok(!ev.some(e => e.body.type === 'Note' && /Goblin far/.test(String((e.body as { text?: string }).text))), 'the far goblin is not named');
  });

  it('the only hidden goblin is behind a wall (or a closed door): the search is refused with the usual words, no roll', () => {
    for (const door of [false, true]) {
      const r = hiders({ walled: true, door, goblins: [{ id: 'far', x: 11, y: 5 }] });
      const leg = r.check({ type: 'Search', actorId: 'ayla' });
      assert.equal(leg.legal, false, door ? 'closed door' : 'wall');
      assert.match(leg.reasons.join(' '), /no creature Ayla knows of is hidden from it/);
    }
  });

  it('an open door lets the search through', () => {
    const r = hiders({ walled: true, door: true, goblins: [{ id: 'far', x: 11, y: 5 }] });
    r.state.battlefield.doors[0].state = 'open';
    r.d20(15);
    assert.deepEqual(checks(r.do({ type: 'Search', actorId: 'ayla' })), ['Goblin far:true']);
  });

  it('a goblin hiding inside a sight-blocking fog bank is still reached (a search listens; the fog is what hides it)', () => {
    const r = hiders({ goblins: [{ id: 'f', x: 9, y: 5 }] });
    const fog: string[] = [];
    for (let x = 6; x <= 11; x++) for (let y = 3; y <= 7; y++) fog.push(`${x},${y}`);
    r.state.zones.push({ id: 'fog', label: 'Fog bank', ownerId: 'f', cells: fog, effects: { blocksSight: true }, duration: { kind: 'untilEndOfEncounter' }, enteredThisTurn: [], createdRound: 1 } as never);
    r.d20(15);
    assert.deepEqual(checks(r.do({ type: 'Search', actorId: 'ayla' })), ['Goblin f:true']);
  });

  it('searchReaches: centre and corner lines of effect, footprints of any size', () => {
    const r = hiders({ walled: true, goblins: [{ id: 'a', x: 5, y: 5 }] });
    const t = buildTerrain(r.state.battlefield);
    assert.equal(searchReaches(t, { pos: { x: 2, y: 5 } }, { pos: { x: 5, y: 5 } }), true);
    assert.equal(searchReaches(t, { pos: { x: 2, y: 5 } }, { pos: { x: 11, y: 5 } }), false);
    assert.equal(searchReaches(t, { pos: { x: 2, y: 5 }, sizeCells: 2 }, { pos: { x: 8, y: 0 }, sizeCells: 1 }), false, 'the wall runs the whole floor');
  });
});
