/**
 * 0.8.349 (U-ROUTE; D-SIGHT items 3 and 8, the client halves).
 *
 *   1. A drawn route for an ordinary move: the taps (`routeTap`), the squares the next tap may add (`routeNextCells`),
 *      the command (no `autoRoute` — the engine walks it as drawn) and the panel (`routeBanner`) built from the ENGINE's
 *      own `propose()` of that command: the cost, and which step provokes whom.
 *   3. The hero's Search: the button (`searchButtonModel`) and the target pane's "hidden from you" line read the view's
 *      per-observer hiding — for an enemy the side sees, which of the side's own creatures it is hidden from — and the
 *      `Search` command it sends finds the hider for that hero alone.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { routeBanner, routeCommand, routeNextCells, routeTap, type DrawnRoute } from '../../packages/client/src/components/proving/drawnRoute.ts';
import { hiddenFromHero, hiddenFromLine, searchButtonModel } from '../../packages/client/src/components/proving/heroSearch.ts';
import { view } from '../../packages/shared/src/combat/view.ts';
import { arena, cell, encounter, evs, monster, pc, runner, type Runner } from '../../packages/shared/tests/combat/harness.ts';

// ── 1. the drawn route ─────────────────────────────────────────────────────

/** D-SIGHT's fixture: the hero at (2,5) walks to (6,5); the orc stands at (4,3). Bent past the orc (y = 4) the route
 *  leaves squares beside it; the straight line along y = 5 does not. */
function table(): Runner {
  const r = runner(encounter({ battlefield: arena(12, 10), combatants: [
    pc('hero', { name: 'Ayla', pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6, maxHp: 200 }),
    monster('orc', { name: 'Orc', pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start();
  r.state.combatants.orc.status.alerted = true;
  return r;
}
const nameOf = (r: Runner) => (id: string): string => r.state.combatants[id]?.name ?? id;

describe('U-ROUTE 1 — drawing a route square by square', () => {
  it('a tap adds the next square, a tap on the last takes it back; a gap, a repeat or the hero\'s own square is refused with a reason', () => {
    const start: DrawnRoute = { actorId: 'hero', cells: [] };
    const hero = { x: 2, y: 5 };
    let t = routeTap(start, { x: 3, y: 4 }, hero, 12);
    assert.equal(t.warn, null);
    assert.deepEqual(t.route.cells, [{ x: 3, y: 4 }]);
    assert.match(routeTap(t.route, { x: 5, y: 4 }, hero, 12).warn ?? '', /one square at a time/);
    assert.match(routeTap(t.route, { x: 2, y: 5 }, hero, 12).warn ?? '', /already crosses/);
    t = routeTap(t.route, { x: 4, y: 4 }, hero, 12);
    assert.match(routeTap(t.route, { x: 3, y: 4 }, hero, 12).warn ?? '', /already crosses/);
    assert.deepEqual(routeTap(t.route, { x: 4, y: 4 }, hero, 12).route.cells, [{ x: 3, y: 4 }], 'the last square again = take it back');
    assert.match(routeTap(t.route, { x: 5, y: 4 }, hero, 2).warn ?? '', /as far as you can move \(2 squares\)/);
  });

  it('the next squares: around the route\'s end, open, not on the route and not the hero\'s', () => {
    const next = routeNextCells({ actorId: 'hero', cells: [{ x: 3, y: 4 }] }, { x: 2, y: 5 }, c => !(c.x === 4 && c.y === 3));
    const keys = next.map(c => `${c.x},${c.y}`).sort();
    assert.deepEqual(keys, ['2,3', '2,4', '3,3', '3,5', '4,4', '4,5'].sort());
  });

  it('the command walks the squares as drawn: no autoRoute', () => {
    const cmd = routeCommand({ actorId: 'hero', cells: [cell(3, 4), cell(4, 4)] }, 'walk');
    assert.deepEqual(cmd, { type: 'Move', actorId: 'hero', path: [{ x: 3, y: 4 }, { x: 4, y: 4 }], mode: 'walk' });
    assert.equal('autoRoute' in cmd, false);
  });

  it('the panel reads the engine\'s answer: the bent route costs 4 of 6 and its second step (out of 3,4) provokes the orc', () => {
    const r = table();
    const route: DrawnRoute = { actorId: 'hero', cells: [cell(3, 4), cell(4, 4), cell(5, 4), cell(6, 5)] };
    const leg = r.check(routeCommand(route, 'walk'));
    assert.ok(leg.legal, leg.reasons.join('; '));
    const b = routeBanner(route, { x: 2, y: 5 }, leg, { nameOf: nameOf(r), budget: 6 });
    assert.equal(b.title, 'Your route: 4 squares');
    assert.match(b.sub, /^4 squares of 6/);
    assert.match(b.sub, /provokes once/);
    assert.equal(b.provokes.length, 1);
    // The engine's step index: the orc threatens (3,4); leaving it is the step to (4,4) — step 2.
    const p = b.provokes[0];
    assert.equal(p.by, 'Orc');
    assert.deepEqual(p.from, leg.provokes[0].atStep === 0 ? { x: 2, y: 5 } : route.cells[leg.provokes[0].atStep! - 1]);
    assert.equal(b.painted.filter(s => s.provoke).length, 1, 'one square on the map carries the provoke ring');
    assert.equal(b.painted.findIndex(s => s.provoke), leg.provokes[0].atStep);
    assert.equal(p.text, 'Step 2 (out of 3,4) provokes Orc');
    assert.ok(b.canGo);
    assert.match(b.goLabel, /and provoke$/);
  });

  it('the straight route provokes nothing, and the panel says so', () => {
    const r = table();
    const route: DrawnRoute = { actorId: 'hero', cells: [cell(3, 5), cell(4, 5), cell(5, 5), cell(6, 5)] };
    const b = routeBanner(route, { x: 2, y: 5 }, r.check(routeCommand(route, 'walk')), { nameOf: nameOf(r), budget: 6 });
    assert.equal(b.provokes.length, 0);
    assert.match(b.sub, /provokes nothing/);
    assert.equal(b.goLabel, 'Go to 6,5');
  });

  it('Go = the same command executed: the drawn route is walked and the orc gets its opportunity attack (the log)', () => {
    const r = table();
    const route: DrawnRoute = { actorId: 'hero', cells: [cell(3, 4), cell(4, 4), cell(5, 4), cell(6, 5)] };
    const events = r.do(routeCommand(route, 'walk'));
    assert.ok(evs(events, 'OAProvoked').some(e => e.byId === 'orc' && e.moverId === 'hero'));
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [6, 5]);
  });

  it('a route through a wall: the engine\'s refusal is the panel\'s problem and Go is off; a route past the budget asks on Go (double move)', () => {
    const r = runner(encounter({ battlefield: arena(12, 10, { blocked: ['4,5'] }), combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6, maxHp: 200 }),
      monster('orc', { pos: { x: 9, y: 8, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    const wall: DrawnRoute = { actorId: 'hero', cells: [cell(3, 5), cell(4, 5)] };
    const b = routeBanner(wall, { x: 2, y: 5 }, r.check(routeCommand(wall, 'walk')), { nameOf: nameOf(r), budget: 6 });
    assert.ok(b.problem, 'refused');
    assert.equal(b.canGo, false);
    const long: DrawnRoute = { actorId: 'hero', cells: [] };
    for (let x = 3; x <= 10; x++) long.cells.push(cell(x, 4));
    const leg = r.check(routeCommand(long, 'walk'));
    const lb = routeBanner(long, { x: 2, y: 5 }, leg, { nameOf: nameOf(r), budget: 6 });
    assert.equal(!!leg.preview?.needsDoubleMove, true, 'the engine says this needs a double move');
    assert.equal(lb.problem, null, 'asked about on Go, as a drag asks');
    assert.ok(lb.canGo);
    assert.match(lb.sub, /needs a double move/);
    assert.ok(lb.painted.some(s => s.over), 'squares past the move are hatched');
  });

  it('a guest seat before its host answers: the route can still be sent and the panel says the engine rules on Go', () => {
    const route: DrawnRoute = { actorId: 'hero', cells: [cell(3, 4)] };
    const pending = routeBanner(route, { x: 2, y: 5 }, undefined, { nameOf: x => x, budget: 6 });
    assert.equal(pending.pending, true);
    assert.ok(pending.canGo);
    const empty = routeBanner({ actorId: 'hero', cells: [] }, { x: 2, y: 5 }, undefined, { nameOf: x => x, budget: 6 });
    assert.equal(empty.canGo, false);
    assert.match(empty.sub, /Esc cancels/);
  });
});

// ── 3. Search ──────────────────────────────────────────────────────────────

/** Two heroes and a goblin skulk the party saw. The skulk is hidden from Ayla only (Bren still sees it). */
function skulking(): Runner {
  const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
    pc('ayla', { name: 'Ayla', pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 20 }),
    pc('bren', { name: 'Bren', pos: { x: 3, y: 7, elev: 0 }, initiativeBonus: 19 }),
    monster('skulk', { name: 'Goblin Skulk', pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start();
  const g = r.at('skulk');
  g.status.seenBy = ['party', 'enemy'];
  g.status.hidden = true;
  g.conditions.push({ id: 'h-ayla', kind: 'hidden', sourceId: 'skulk', sourceLabel: 'from Ayla', duration: { kind: 'permanent' }, appliedRound: 1, armed: true, data: { vsId: 'ayla', stealth: 15 } } as never);
  return r;
}

describe('U-ROUTE 3 — the hero\'s Search button and the "hidden from you" line', () => {
  it('the party\'s view says which of its heroes the skulk is hidden from; the button shows for Ayla, not for Bren', () => {
    const r = skulking();
    const v = view(r.state, 'party');
    const skulk = v.combatants.find(c => c.id === 'skulk');
    assert.ok(skulk, 'Bren sees it, so the party does');
    assert.deepEqual(skulk!.status.hiddenFrom, ['ayla']);
    assert.deepEqual(skulk!.status.seenBy, ['bren']);
    assert.deepEqual(hiddenFromHero('ayla', 'party', v.combatants).map(c => c.id), ['skulk']);
    const b = searchButtonModel({ id: 'ayla', side: 'party', perception: 7 }, v.combatants, v.lostToHiding);
    assert.equal(b?.label, 'Search (minor)');
    assert.match(b!.hint, /Perception \+7/);
    assert.match(b!.hint, /Goblin Skulk/);
    assert.equal(searchButtonModel({ id: 'bren', side: 'party' }, v.combatants, v.lostToHiding), null, 'Bren sees it — nothing to search for');
  });

  it('the target pane: "Hidden from you" for Ayla, "Hidden from Ayla" for Bren, nothing once found', () => {
    const r = skulking();
    const v = view(r.state, 'party');
    const skulk = v.combatants.find(c => c.id === 'skulk')!;
    const name = (id: string): string => v.combatants.find(c => c.id === id)?.name ?? id;
    assert.match(hiddenFromLine(skulk, 'ayla', name) ?? '', /^Hidden from you/);
    assert.equal(hiddenFromLine(skulk, 'bren', name), 'Hidden from Ayla');
  });

  it('hidden from the whole party: gone from the view, but `lostToHiding` keeps the button for every hero', () => {
    const r = skulking();
    r.at('skulk').conditions.push({ id: 'h-bren', kind: 'hidden', sourceId: 'skulk', sourceLabel: 'from Bren', duration: { kind: 'permanent' }, appliedRound: 1, armed: true, data: { vsId: 'bren', stealth: 15 } } as never);
    const v = view(r.state, 'party');
    assert.equal(v.combatants.some(c => c.id === 'skulk'), false, 'no hero sees it');
    assert.equal(v.lostToHiding, 1);
    const b = searchButtonModel({ id: 'bren', side: 'party' }, v.combatants, v.lostToHiding);
    assert.match(b?.hint ?? '', /one enemy none of you can see/);
    // A lurker the party never saw is not counted (nothing to search for that the seat knows of).
    r.at('skulk').status.seenBy = ['enemy'];
    assert.equal(view(r.state, 'party').lostToHiding, undefined);
  });

  it('the command the button sends: a minor action, Perception vs the recorded Stealth — a success finds it for Ayla alone', () => {
    const r = skulking();
    r.at('skulk').conditions.push({ id: 'h-bren', kind: 'hidden', sourceId: 'skulk', sourceLabel: 'from Bren', duration: { kind: 'permanent' }, appliedRound: 1, armed: true, data: { vsId: 'bren', stealth: 15 } } as never);
    r.untilTurn('ayla');
    assert.ok(r.check({ type: 'Search', actorId: 'ayla' }).legal);
    r.d20(19);
    const events = r.do({ type: 'Search', actorId: 'ayla' });
    const check = evs(events, 'SkillChecked').find(e => e.combatantId === 'ayla');
    assert.ok(check?.success, 'the search found it');
    assert.equal(check?.dc, 15);
    assert.ok(evs(events, 'Note').some(n => /Ayla searches \(Perception \d+\) and finds Goblin Skulk/.test(n.text)), 'the log says who it found');
    const v = view(r.state, 'party');
    const skulk = v.combatants.find(c => c.id === 'skulk');
    assert.deepEqual(skulk?.status.hiddenFrom, ['bren'], 'still hidden from Bren');
    assert.equal(searchButtonModel({ id: 'ayla', side: 'party' }, v.combatants, v.lostToHiding), null, 'Ayla has nothing left to search for');
    assert.ok(searchButtonModel({ id: 'bren', side: 'party' }, v.combatants, v.lostToHiding), 'Bren still does');
  });
});
