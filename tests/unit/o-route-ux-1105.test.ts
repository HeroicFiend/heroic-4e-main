/**
 * 0.8.351 (lane O-ROUTE-UX; OWED-1105 item 9 — U-ROUTE's "Still not done", O-GEN's board finding, O-FLOW-UX's phone gap).
 *
 *   1. Threatened squares: the view carries, for the side's creature on its turn, the squares it would provoke by leaving —
 *      the engine's own provoke question (`threatSquares.ts`), from the foes the side sees only; checked against the
 *      engine's `propose()` of real Moves. A long press on your own hero starts a route.
 *   2. The route panel's dock: away from the route's squares.
 *   3. A Search in a banner and on the map, from the events a real engine Search records.
 *   5. The board: each hero's best run, with its attempts; the source characters key a hero.
 *   6. The phone's Targets band folds to one line (the source pins: the bottom stack's variables).
 *   + source pins: the fog re-shades on a height change (item 4's fix), the search listener lives outside the delve
 *     feed's case arms, the board route and the heroKey stamp on the server.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { view } from '../../packages/shared/src/combat/view.ts';
import { threatenedSquares } from '../../packages/shared/src/combat/threatSquares.ts';
import { arena, encounter, monster, pc, runner, type Runner } from '../../packages/shared/tests/combat/harness.ts';
import {
  foldedTargetsLine, longPressStartsRoute, pickRoutePanelDock, screenBoxOf, searchBeat, searchResultsOf, searchSquares, threatCellsFor, threatLabel,
} from '../../packages/client/src/components/proving/routeUx1105.ts';
import { bestRunPerHero, entryMillis, heroKeyFor, heroKeyOf } from '../../packages/shared/src/proving/boardBest1105.ts';

const src = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8');

/** U-ROUTE's fixture: the hero at (2,5), the orc at (4,3), alerted, on a 12×10 floor. */
function table(): Runner {
  const r = runner(encounter({ battlefield: arena(12, 10), combatants: [
    pc('hero', { name: 'Ayla', pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6, maxHp: 200 }),
    monster('orc', { name: 'Orc', pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start();
  r.state.combatants.orc.status.alerted = true;
  return r;
}
const keys = (cells: Array<{ x: number; y: number }>): string[] => cells.map(c => `${c.x},${c.y}`).sort();

describe('O-ROUTE-UX 1 — the squares a route would provoke by leaving', () => {
  it('the view carries the eight squares around the orc on the hero\'s turn, each threatened by the orc', () => {
    const r = table();
    const v = view(r.state, 'party');
    assert.equal(v.threatened?.moverId, 'hero');
    const want: string[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) want.push(`${4 + dx},${3 + dy}`);
    assert.deepEqual(keys(v.threatened!.cells), want.sort());
    assert.ok(v.threatened!.cells.every(c => c.by.length === 1 && c.by[0] === 'orc'));
  });

  it('it is the engine\'s own answer: leaving a shaded square provokes in propose(), leaving an unshaded one does not', () => {
    const r = table();
    const shaded = new Set(keys(view(r.state, 'party').threatened!.cells));
    // Walk out of (3,4) [shaded] and out of (3,5) [not]: the engine's provoke list for the step that leaves each.
    const viaShaded = r.check({ type: 'Move', actorId: 'hero', path: [{ x: 3, y: 4 }, { x: 2, y: 3 }], mode: 'walk' });
    const viaPlain = r.check({ type: 'Move', actorId: 'hero', path: [{ x: 3, y: 5 }, { x: 3, y: 6 }], mode: 'walk' });
    assert.ok(shaded.has('3,4') && !shaded.has('3,5'));
    assert.ok(viaShaded.provokes.some(p => p.by === 'orc'), 'leaving (3,4) provokes');
    assert.equal(viaPlain.provokes.length, 0, 'leaving (3,5) does not');
  });

  it('only what the seat may know: an orc hidden from the whole party threatens nothing on the map; an unalerted one neither (the engine says it would not swing)', () => {
    const r = table();
    const orc = r.at('orc');
    orc.status.hidden = true;
    orc.conditions.push({ id: 'h', kind: 'hidden', sourceId: 'orc', sourceLabel: 'from Ayla', duration: { kind: 'permanent' }, appliedRound: 1, armed: true, data: { vsId: 'hero', stealth: 20 } } as never);
    assert.equal(view(r.state, 'party').threatened?.cells.length ?? 0, 0);
    const q = table();
    q.at('orc').status.alerted = false;
    assert.equal(view(q.state, 'party').threatened?.cells.length ?? 0, 0);
  });

  it('nothing on the other side\'s turn, nothing for the other side\'s view, nothing out of a fight', () => {
    const r = table();
    assert.equal(view(r.state, 'enemy').threatened, undefined, 'the orc\'s side has no creature on its turn');
    r.do({ type: 'EndTurn', actorId: 'hero' });
    assert.equal(view(r.state, 'party').threatened, undefined, 'the orc\'s turn');
    assert.equal(threatenedSquares({ ...r.state, phase: 'exploration' } as never, 'party'), null);
  });

  it('the client: the squares only for the hero they were drawn for, and the line names who threatens', () => {
    const r = table();
    const v = view(r.state, 'party');
    assert.equal(threatCellsFor(v, 'hero').length, 8);
    assert.equal(threatCellsFor(v, 'someone-else').length, 0);
    assert.equal(threatLabel(v, 'hero'), 'Threatened by Orc');
    assert.equal(threatLabel(undefined, 'hero'), null);
  });

  it('a long press starts a route only on my own hero, on my turn in a fight, with no route, charge or window', () => {
    const base = { proving: true, myTurn: true, inFight: true, routing: false, charging: false, windowOpen: false, me: { pos: { x: 5, y: 5 }, sizeCells: 1 }, cell: { x: 5, y: 5 } };
    assert.equal(longPressStartsRoute(base), true);
    assert.equal(longPressStartsRoute({ ...base, cell: { x: 6, y: 5 } }), false, 'not on the hero: the menu');
    assert.equal(longPressStartsRoute({ ...base, me: { pos: { x: 5, y: 5 }, sizeCells: 2 }, cell: { x: 6, y: 6 } }), true, 'any square of a Large hero');
    for (const k of ['myTurn', 'inFight', 'proving'] as const) assert.equal(longPressStartsRoute({ ...base, [k]: false }), false, k);
    for (const k of ['routing', 'charging', 'windowOpen'] as const) assert.equal(longPressStartsRoute({ ...base, [k]: true }), false, k);
  });
});

describe('O-ROUTE-UX 2 — the route panel docks away from the route', () => {
  const o = { vw: 412, vh: 915, width: 380, height: 150, bottomInset: 209, topInset: 174 };
  it('home at the foot; at the top when the route sits under the foot; the foot again when both would cover and the top covers more', () => {
    assert.equal(pickRoutePanelDock(null, o), 'bottom');
    assert.equal(pickRoutePanelDock(screenBoxOf([{ x: 200, y: 300 }], 20), o), 'bottom', 'the route is in the middle');
    assert.equal(pickRoutePanelDock(screenBoxOf([{ x: 200, y: 640 }, { x: 240, y: 600 }], 20), o), 'top', 'the route is where the panel would be');
    assert.equal(pickRoutePanelDock(screenBoxOf([{ x: 200, y: 180 }, { x: 200, y: 620 }], 20), o), 'bottom', 'a long route: the foot covers less of it');
  });
  it('centred on the map (centerX), not the viewport: a route off to the side of the map leaves the foot alone', () => {
    const wide = { vw: 1280, vh: 800, width: 460, height: 150, bottomInset: 170, topInset: 140, centerX: 530 };
    assert.equal(pickRoutePanelDock(screenBoxOf([{ x: 900, y: 560 }], 20), wide), 'bottom');
    assert.equal(pickRoutePanelDock(screenBoxOf([{ x: 500, y: 560 }], 20), wide), 'top');
  });
});

/** U-ROUTE's search fixture: a goblin skulk hidden from both heroes; Ayla searches. */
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
  for (const who of ['ayla', 'bren']) g.conditions.push({ id: `h-${who}`, kind: 'hidden', sourceId: 'skulk', sourceLabel: `from ${who}`, duration: { kind: 'permanent' }, appliedRound: 1, armed: true, data: { vsId: who, stealth: 15 } } as never);
  return r;
}

describe('O-ROUTE-UX 3 — a Search shows in a banner and on the map', () => {
  it('a success: the banner names the roll and the find; the map marks the skulk\'s square and the squares Ayla sees', () => {
    const r = skulking();
    r.untilTurn('ayla');
    r.d20(19);
    const events = r.do({ type: 'Search', actorId: 'ayla' });
    const [res] = searchResultsOf(events);
    assert.equal(res.searcherId, 'ayla');
    assert.ok(res.total != null && res.total >= 19);
    assert.deepEqual(res.checks, [{ name: 'Goblin Skulk', dc: 15, found: true }]);
    const b = searchBeat(res, id => (id === 'ayla' ? 'Ayla' : id), true);
    assert.equal(b.kind, 'result');
    assert.match(b.kind === 'result' ? b.title : '', /^Ayla searches — Perception \d+$/);
    assert.equal(b.kind === 'result' ? b.sub : '', 'Found Goblin Skulk (Stealth 15)');
    assert.equal(b.kind === 'result' ? b.tone : '', 'good');
    const v = view(r.state, 'party');
    const sq = searchSquares(v, res);
    assert.deepEqual(keys(sq.found), ['8,5']);
    assert.ok(sq.looked.some(c => c.x === 8 && c.y === 5), 'the square it was found on is one Ayla sees');
    assert.ok(sq.looked.length > 50, 'an open floor: everything in reach');
  });

  it('a miss: "still hidden", nothing marked where the skulk stands (its square is not the seat\'s to know)', () => {
    const r = skulking();
    r.untilTurn('ayla');
    r.d20(1);
    const events = r.do({ type: 'Search', actorId: 'ayla' });
    const [res] = searchResultsOf(events);
    assert.deepEqual(res.checks.map(c => c.found), [false]);
    const b = searchBeat(res, () => 'Ayla', true);
    assert.match(b.kind === 'result' ? b.sub ?? '' : '', /still hidden: Goblin Skulk/);
    assert.equal(b.kind === 'result' ? b.tone : '', 'neutral');
    assert.deepEqual(searchSquares(view(r.state, 'party'), res).found, []);
  });

  it('a wall keeps the squares behind it out of what was searched', () => {
    const r = runner(encounter({ battlefield: arena(12, 8, { blocked: ['5,2', '5,3', '5,4', '5,5', '5,6', '5,1', '5,0', '5,7'] }), combatants: [
      pc('ayla', { name: 'Ayla', pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 20 }),
      monster('m', { pos: { x: 10, y: 4, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    const sq = searchSquares(view(r.state, 'party'), { searcherId: 'ayla', total: 10, checks: [] });
    assert.ok(sq.looked.length > 0 && sq.looked.every(c => c.x < 5), 'nothing past the wall');
  });
});

describe('O-ROUTE-UX 5 — the board keeps each hero\'s best run', () => {
  const e = (o: Partial<Record<string, unknown>>) => ({
    runId: 'r', weekId: '2026-W45', tier: 'adventurer', solo: true, partySize: 1, members: [{ name: 'Ayla', className: 'Rogue', level: 5 }],
    roomsCleared: 1, rounds: 1, surgesSpent: 0, attemptNumber: 1, rankScore: 999_000, verified: true, hostUid: 'u1', createdAt: { seconds: 100 }, ...o,
  }) as never;
  it('one row per hero per board, the best score, with its attempt count; another hero is its own row', () => {
    const rows = bestRunPerHero([
      e({ runId: 'a1', attemptNumber: 1, rankScore: 999_000 }),
      e({ runId: 'a2', attemptNumber: 2, rankScore: 1_998_000 }),
      e({ runId: 'b1', members: [{ name: 'Bren', className: 'Fighter', level: 5 }], rankScore: 1_000_000 }),
      e({ runId: 'a3', attemptNumber: 3, rankScore: 1_998_000, createdAt: { seconds: 300 } }),
    ]) as Array<{ runId: string; attempts: number }>;
    assert.deepEqual(rows.map(r => [r.runId, r.attempts]), [['a2', 3], ['b1', 1]], 'a tie keeps the earlier run');
  });
  it('tiers, Parties/Solo and Official/Homebrew are separate boards', () => {
    const rows = bestRunPerHero([e({ runId: 'x' }), e({ runId: 'y', tier: 'veteran' }), e({ runId: 'z', legality: 'homebrew' })]);
    assert.equal(rows.length, 3);
  });
  it('the hero key: the source characters when every clone names one (any host), else the host and the roster', () => {
    assert.equal(heroKeyFor({ hostUid: 'u1', members: [{ name: 'A', className: 'X' }, { name: 'B', className: 'Y' }], sourceCharIds: ['c2', 'c1'] }), 'c:c1+c2');
    assert.equal(heroKeyFor({ hostUid: 'u9', members: [{ name: 'B', className: 'Y' }, { name: 'A', className: 'X' }], sourceCharIds: ['c1', 'c2'] }), 'c:c1+c2');
    assert.match(heroKeyFor({ hostUid: 'u1', members: [{ name: 'A', className: 'X' }], sourceCharIds: [null] }), /^r:u1\|a\/x$/);
    assert.equal(heroKeyOf({ hostUid: 'u1', members: [{ name: ' A ', className: 'X', level: 1 }] }), 'r:u1|a/x');
    assert.equal(entryMillis({ seconds: 2, nanoseconds: 5e6 }), 2005);
    assert.equal(entryMillis({ _seconds: 3 }), 3000);
    assert.equal(entryMillis(null), null);
  });
});

describe('O-ROUTE-UX 6 — the phone\'s Targets line', () => {
  it('the card, then the count or what to do next', () => {
    assert.deepEqual(foldedTargetsLine({ power: { name: 'Booming Blade' }, targets: [1], whyNot: null, canRoll: true }, null), { title: 'Booming Blade', sub: '1 target' });
    assert.deepEqual(foldedTargetsLine({ power: { name: 'Booming Blade' }, targets: [], whyNot: 'Tap a creature', canRoll: false }, null), { title: 'Booming Blade', sub: 'Tap a creature' });
    assert.deepEqual(foldedTargetsLine({ power: null, targets: [], whyNot: null, canRoll: false }, 'Orc'), { title: 'Looking at Orc', sub: '' });
  });
});

describe('O-ROUTE-UX source pins', () => {
  const vtt = src('../../packages/client/src/pages/VttPage.vue');
  const script = vtt.match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];
  it('the long press tries the route before the menu', () => {
    const i = script.indexOf('if (provingLongPressRoute(pressCell)) return;');
    assert.ok(i > 0 && i < script.indexOf('openVttContextMenu(startX, startY);', i));
  });
  it('the search display is its own listener, outside the delve feed\'s case arms', () => {
    assert.match(script, /const stopSearchFeed = engineClient\.onEvents\(provingShowSearches\);/);
    const feed = script.slice(script.indexOf('engineClient.onEvents((events, v) => {'), script.indexOf('const stopSearchFeed'));
    assert.ok(!/case 'SkillChecked'/.test(feed.slice(0, feed.indexOf('function provingShowSearches'))), 'no new case arm in the feed');
  });
  it('the threatened squares are painted while a route is drawn, and the panel is told who threatens', () => {
    assert.match(script, /engine\.renderOverlay\('routeThreat', threatCellsFor\(/);
    assert.match(vtt, /:threat="provingRouteThreat"/);
  });
  it('item 4\'s fix: the fog re-shades when a creature\'s height changes and when a cloud\'s band or the ground\'s heights change', () => {
    const fog = src('../../packages/client/src/composables/useFogSync.ts');
    assert.match(fog, /\$\{id\}:\$\{p\.x\},\$\{p\.y\}\$\{p\.altitude \? `\^\$\{p\.altitude\}` : ''\}/);
    assert.match(fog, /z\.band \? `@\$\{z\.band\.low\}-\$\{z\.band\.high\}` : ''/);
  });
  it('the phone stack: the folded Targets line sets --delve-targets-h and the banner sits above it', () => {
    assert.match(vtt, /'vtt-canvas-wrap--targets': provingTargetsLine/);
    assert.match(vtt, /\.vtt-canvas-wrap--targets \{ --delve-targets-h: 48px; \}/);
    const banner = src('../../packages/client/src/components/proving/ProvingActionBanner.vue');
    assert.match(banner, /bottom: calc\(56px \+ var\(--delve-notes-h, 0px\) \+ var\(--delve-targets-h, 0px\)\);/);
    const etp = src('../../packages/client/src/components/proving/EngineTargetPanel.vue');
    assert.match(etp, /\.etp\.etp--folded \{\s*bottom: calc\(56px \+ var\(--delve-notes-h, 0px\)\)/);
    assert.match(vtt, /:compact="isPhoneViewport"\s+:folded="provingTargetsFolded"/);
  });
  it('the board: the header says what a row is; the toggle; no "Best run counts" over every attempt', () => {
    const board = src('../../packages/client/src/pages/GauntletBoardPage.vue');
    assert.ok(!/Best run counts/.test(board.slice(board.indexOf('<template>'))), 'the template no longer says it');
    assert.match(board, /data-testid="gb-all-attempts"/);
    assert.match(board, /Best run per hero: each hero \(or party\) is listed once/);
    // 0.8.353 (O-GEN2): the viewer's own runs come first in where the page opens.
    assert.match(board, /otherwise on Parties, or on Solo when this tier has only solo runs this week/);
  });
  it('the server: the board route and the heroKey stamped at submit', () => {
    const server = src('../../packages/server/src/routes/proving.ts');
    assert.match(server, /app\.get<[^>]*>\('\/api\/proving\/board\/:weekId'/);
    assert.match(server, /heroKey: heroKeyFor\(\{ hostUid: uid, members, sourceCharIds \}\)/);
  });
});
