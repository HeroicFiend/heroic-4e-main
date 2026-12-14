/**
 * 0.8.350 D-OPEN2 — the two tickets still open after 0.8.348.
 *
 * 85114FjKwyEp3VtD4ouQ (enemies vanished after Ethereal Sidestep). Hypothesis
 * tested: "Shield Sister was still outside and could not see the three foes, so on 0.8.347 each was 'hidden from at least
 * one party creature' and the token mirror hid all three." The record says no (see the lane report): after the door
 * opened the engine's `status.hidden` stayed false for all three, `seenBy` held 'party' from the door on, and the engine
 * says Shield Sister at (11,27) saw all three anyway. The tests pin the code half: the 0.8.347 map rule never read
 * `status.hidden` at all (it read the side-wide `seenBy`), so even with the premise forced — each foe hidden from the
 * companion only — 0.8.347 drew all three on the map; only its tracker row would have read "???".
 *
 * mlwAXAnnjTOnllnFflg0 ("lost access to my character"). The refused Move was a
 * 21-square route from the hero's engine square to a corridor square of the hero's own walk 50 s earlier, on a host whose
 * engine commits took ~8.7 s each. `settleDragDrop` (utils/dragDropSettle.ts): a press on the hero that straddles a
 * late token write is a tap, never a Move to the square that write named; and the 0.8.349 mirror never drains a
 * walk's old squares after the teleport that ended it.
 *
 * Run: node --import tsx --test tests/unit/d-open2-1104.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hiddenFromParty } from '../../packages/client/src/utils/delveTokenVisibility.ts';
import { settleDragDrop } from '../../packages/client/src/utils/dragDropSettle.ts';
import { encounter, monster, pc } from '../../packages/shared/tests/combat/harness.ts';
import type { Combatant, ConditionInstance, EncounterState } from '../../packages/shared/src/combat/types.ts';

// ── a user: the state at the teleport, in the record's shape ─────────────────────────────────────────────────

const HERO = 'hero';
const SISTER = 'proving-comp-sister';
const FOES = ['corpse', 'hamadryad', 'kuotoa'] as const;

/** Event 483 of the run, rebuilt: hero on (9,26) after the teleport, Shield Sister on (11,27) behind him, the three
 *  foes of the room seen by the party since the door opened (Seen ×3, events 456–458), none hidden. */
function teleportState(): EncounterState {
  const s = encounter({ combatants: [
    pc(HERO, { pos: { x: 9, y: 26, elev: 0 } }),
    pc(SISTER, { pos: { x: 11, y: 27, elev: 0 } }),
    monster('corpse', { pos: { x: 6, y: 27, elev: 0 } }),
    monster('hamadryad', { pos: { x: 6, y: 23, elev: 0 } }),
    monster('kuotoa', { pos: { x: 8, y: 23, elev: 0 } }),
  ] });
  for (const id of FOES) { s.combatants[id].status.seenBy = ['enemy', 'party']; s.combatants[id].status.hidden = false; }
  return s;
}

/** The 0.8.347 rules, verbatim from 5630c0c6 (useEngineMirrors.ts l.135/140 and l.383). */
const mapHidden0347 = (c: Combatant): boolean => (c.side === 'enemy' && !c.status.seenBy.includes('party')) || !!c.status.removed;
const trackerHidden0347 = (c: Combatant): boolean => !!c.status.hidden;

const hiddenVs = (vsId: string): ConditionInstance => ({
  id: `hid-${vsId}`, kind: 'hidden', duration: { kind: 'permanent' }, data: { vsId },
} as unknown as ConditionInstance);

type Tok = { id: string; x: number; y: number; hidden?: boolean; [k: string]: unknown };
async function mirrorsFor(tokens: Tok[], opts: { slowMove?: boolean } = {}) {
  const { useEngineMirrors } = await import('../../packages/client/src/composables/useEngineMirrors.ts');
  const moves: Array<[string, number, number]> = [];
  const gates: Array<() => void> = [];
  const m = useEngineMirrors({
    campaignId: 'd-open2-test', uid: () => 'u1', tokens: () => tokens as never,
    pushTokenMove: (id, x, y) => {
      moves.push([id, x, y]);
      return opts.slowMove ? new Promise<void>(r => { gates.push(r); }) : Promise.resolve();
    },
    pushTokenUpdate: async () => {},
    rebuildTokens: () => {}, doors: () => [], setDoor: () => {}, traps: () => [], setTrap: () => {},
    persistRuntime: () => {}, recordLog: async () => {}, ownerOf: () => null,
  });
  const settle = () => new Promise(r => setTimeout(r, 10));
  return { m, moves, gates, settle };
}

test('the record\'s state: no rule — 0.8.347 map, 0.8.347 tracker, 0.8.348 hiddenFromParty — hides the three foes', async () => {
  const s = teleportState();
  for (const id of FOES) {
    const c = s.combatants[id];
    assert.equal(mapHidden0347(c), false, `${id}: 0.8.347 drew it on the map`);
    assert.equal(trackerHidden0347(c), false, `${id}: 0.8.347 tracker named it`);
    assert.equal(hiddenFromParty(s, c), false, `${id}: 0.8.348 draws it`);
  }
  // The real mirror, every token starting hidden (the room's tokens before the door opened).
  const tokens: Tok[] = [HERO, SISTER, ...FOES].map(id => ({ id, x: 0, y: 0, hidden: true }));
  const { m, settle } = await mirrorsFor(tokens);
  m.mirrorTokens(s, new Set([HERO, SISTER, ...FOES]));
  await settle();
  for (const t of tokens.slice(2)) assert.equal(t.hidden, false, `${t.id} drawn`);
});

test('the hypothesis forced (each foe hidden from Shield Sister only): 0.8.347 still DREW them — the map rule never read status.hidden', () => {
  const s = teleportState();
  for (const id of FOES) {
    const c = s.combatants[id];
    c.status.hidden = true;
    c.conditions.push(hiddenVs(SISTER));
    // 0.8.347's map read the side-wide `seenBy` — set once by any hero, never cleared — so the companion's sight
    // could not take a token off the map. Its tracker copied `status.hidden` ("hidden from at least one creature"),
    // so under this premise the tracker row alone would have read "???" (the half D-TELE changed).
    assert.equal(mapHidden0347(c), false, `${id}: still on the 0.8.347 map`);
    assert.equal(trackerHidden0347(c), true, `${id}: "???" in the 0.8.347 tracker`);
    assert.equal(hiddenFromParty(s, c), false, `${id}: the hero sees it, so 0.8.348 draws it and names it`);
  }
});

// ── a user: a press on the hero is not a drag to wherever a late write put the token ───────────────────────────

const ENGINE = { x: 18, y: 30 };      // Javanne after Primal Travel (event 1645)
const OLD_WALK = { x: 34, y: 42 };    // a leg end of the hero's walk ~50 s earlier (event 1474) — the refused Move's end

test('settleDragDrop: a press that never left its cell is a tap, even when a late echo moved the token mid-press', () => {
  const s = settleDragDrop({ start: ENGINE, dragCell: { id: 'jav', ...ENGINE }, tokenId: 'jav', tokenNow: OLD_WALK, engineSquare: ENGINE });
  assert.equal(s.moved, false, '0.8.347 read this as a drop on (34,42): a 21-square Move, refused against speed 6');
  assert.equal(s.displaced, true);
  assert.deepEqual(s.at, ENGINE, 'in a delve the token rests on the engine\'s square');
});

test('settleDragDrop: a real drag drops where the pointer took it, whatever wrote the token in between', () => {
  const s = settleDragDrop({ start: ENGINE, dragCell: { id: 'jav', x: 20, y: 31 }, tokenId: 'jav', tokenNow: OLD_WALK, engineSquare: ENGINE });
  assert.equal(s.moved, true);
  assert.deepEqual(s.at, { x: 20, y: 31 });
});

test('settleDragDrop: the token stood on a stale square before the press — a tap puts it back on the engine\'s square', () => {
  const s = settleDragDrop({ start: OLD_WALK, dragCell: { id: 'jav', ...OLD_WALK }, tokenId: 'jav', tokenNow: OLD_WALK, engineSquare: ENGINE });
  assert.equal(s.moved, false);
  assert.equal(s.displaced, false);
  assert.deepEqual(s.at, ENGINE);
});

test('settleDragDrop: on an ordinary table (no engine square) a press keeps the newest writer\'s square; another token\'s record never counts', () => {
  const dm = settleDragDrop({ start: { x: 1, y: 1 }, dragCell: { id: 'tok', x: 1, y: 1 }, tokenId: 'tok', tokenNow: { x: 5, y: 5 }, engineSquare: null });
  assert.equal(dm.moved, false);
  assert.deepEqual(dm.at, { x: 5, y: 5 }, 'the DM moved it: that is real at a table');
  const stale = settleDragDrop({ start: { x: 1, y: 1 }, dragCell: { id: 'other', x: 9, y: 9 }, tokenId: 'tok', tokenNow: { x: 1, y: 1 } });
  assert.equal(stale.moved, false);
  // "Use anyway" (replayTableDrop) records the replayed drop as the drag's own cell, so it still moves.
  const replay = settleDragDrop({ start: { x: 1, y: 1 }, dragCell: { id: 'tok', x: 3, y: 1 }, tokenId: 'tok', tokenNow: { x: 3, y: 1 } });
  assert.equal(replay.moved, true);
  assert.deepEqual(replay.at, { x: 3, y: 1 });
});

test('a user\'s walk on a slow link: after the teleport the mirror never writes an old square of the walk again', async () => {
  // The leg ends of the hero's last walk (events 1401–1552) and the teleport (1645), as the mirror saw them one batch each.
  const legs = [[38, 42], [38, 43], [33, 43], [38, 42], [34, 42], [33, 42], [30, 41], [29, 38], [29, 35], [21, 33]];
  const s = encounter({ combatants: [pc('jav', { pos: { x: 45, y: 45, elev: 0 } }), monster('m', { pos: { x: 17, y: 30, elev: 0 } })] });
  const tokens: Tok[] = [{ id: 'jav', x: 45, y: 45 }, { id: 'm', x: 17, y: 30 }];
  const { m, moves, gates, settle } = await mirrorsFor(tokens, { slowMove: true });
  m.mirrorTokens(s, new Set(['jav', 'm']));
  await settle();
  // Every write waits on the one before it; on that host each took ~8.7 s. None is acknowledged during the walk.
  for (const [x, y] of legs) { s.combatants.jav.pos = { x, y, elev: 0 }; m.mirrorTokens(s, new Set(['jav'])); }
  s.combatants.jav.pos = { ...ENGINE, elev: 0 };
  m.mirrorTokens(s, new Set(['jav']));
  const queuedAt = moves.length;
  for (let i = 0; i < 20; i++) { gates.splice(0).forEach(r => r()); await settle(); }
  const after = moves.slice(queuedAt).filter(([id]) => id === 'jav');
  assert.ok(!after.some(([, x, y]) => x === OLD_WALK.x && y === OLD_WALK.y), `(34,42) is never written after the teleport: ${JSON.stringify(after)}`);
  assert.deepEqual(after[after.length - 1], ['jav', ENGINE.x, ENGINE.y], 'the last write is the engine\'s square');
  assert.ok(after.length <= 1, `one write after the queue caught up, not the whole walk: ${JSON.stringify(after)}`);
  assert.equal(tokens[0].x, ENGINE.x);
});
