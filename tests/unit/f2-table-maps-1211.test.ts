/**
 * 0.8.366 lane F2 — what the verifier still found wrong at a campaign table (tokens, maps, the tracker):
 *  1. removing the map the players are on deleted the heroes' tokens (utils/mapRemoval);
 *  2. Defeat in a by-hand fight only flagged the row (utils/encounterLifecycle downOnMap; + clamped to the maximum);
 *  3. rows rode on to other maps (End clears the order; dropRowsForTokens; rowsOffMap);
 *  5. where the party lands on a new map (utils/partyArrival);
 *  6. the Your hero card over the player's own token (utils/clearOfCard).
 *
 * Run: node --import tsx --test tests/unit/f2-table-maps-1211.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planMapRemoval, mapRemovalWords } from '../../packages/client/src/utils/mapRemoval.js';
import { planPartyArrival, arrivalCells } from '../../packages/client/src/utils/partyArrival.js';
import { dropRowsForTokens, rowsOffMap, downOnMap, endEncounterPatch, hpDeltaPatch } from '../../packages/client/src/utils/encounterLifecycle.js';
import { moveOutFromUnderCard } from '../../packages/client/src/utils/clearOfCard.js';
import type { EncounterCombatant } from '../../packages/shared/src/types.js';

const row = (over: Partial<EncounterCombatant>): EncounterCombatant => ({
  id: over.id ?? 'r', name: 'X', type: 'monster', initiative: 10, initiativeModifier: 0, charId: null, tokenId: null, hp: 10, maxHp: 10,
  conditions: [], isDelayed: false, isReadied: false, isHidden: true, isDefeated: false, immediateUsedThisRound: false, ownerId: 'dm', ...over,
});

test('1. removing the players\' map never deletes a hero: the heroes go to the map the table lands on; only the rest is removed', () => {
  const toks = [
    { id: 'kael', name: 'Kael', characterId: 'c-kael', mapId: 'crypt' },
    { id: 'mira', name: 'Mira', characterId: 'c-mira', mapId: 'crypt' },
    { id: 'k1', name: 'Kobold', mapId: 'crypt' },
    { id: 'k2', name: 'Kobold', mapId: 'crypt' },
    { id: 'old', name: 'Guard', mapId: null }, // an older document: the session's map's
    { id: 'gate-orc', name: 'Orc', mapId: 'gate' },
  ];
  const p = planMapRemoval(toks, 'crypt', 'crypt', ['gate', 'temple', 'crypt']);
  assert.equal(p.tableMoves, true);
  assert.equal(p.landing, 'gate');
  assert.deepEqual(p.heroIds, ['kael', 'mira']);
  assert.deepEqual(p.deleteIds.sort(), ['k1', 'k2', 'old']);
  const words = mapRemovalWords(p, id => ({ gate: 'Keep Gate' } as Record<string, string>)[id] ?? id);
  assert.match(words, /the table moves to Keep Gate/);
  assert.match(words, /Kael, Mira\) go to Keep Gate; no hero's token is removed/);
  assert.match(words, /Removed with the map: Kobold ×2, Guard \(3 tokens\)/);
});

test('1. another map: a hero\'s placeholder set up ahead goes with it; a hero with no other token goes to the table\'s map', () => {
  const toks = [
    { id: 'kael', characterId: 'c-kael', mapId: 'gate', name: 'Kael' },
    { id: 'kael-ahead', characterId: 'c-kael', mapId: 'temple', name: 'Kael' },
    { id: 'rook', characterId: 'c-rook', mapId: 'temple', name: 'Rook' },
    { id: 'drake', mapId: 'temple', name: 'Guard Drake' },
  ];
  const p = planMapRemoval(toks, 'temple', 'gate', ['gate', 'temple']);
  assert.equal(p.tableMoves, false);
  assert.equal(p.landing, 'gate');
  assert.deepEqual(p.heroIds, ['rook']);
  assert.deepEqual(p.deleteIds, ['kael-ahead', 'drake']);
  assert.deepEqual(p.deleteNames, ['Kael (set up ahead)', 'Guard Drake']);
  // The last map: the heroes keep their tokens and wait for the next one.
  const last = planMapRemoval([{ id: 'kael', characterId: 'c', mapId: 'gate' }], 'gate', 'gate', ['gate']);
  assert.deepEqual([last.landing, last.heroIds, last.deleteIds], [null, ['kael'], []]);
});

test('5. the party arrives together, a square clear of the map\'s creatures (hidden ones and its own tokens too); a square set up ahead wins', () => {
  const grid = { gridWidth: 12, gridHeight: 10, anchor: { x: 6, y: 5 } };
  const drake = { x: 6, y: 5, size: 2 };
  const plan = planPartyArrival([{ id: 'a', characterId: 'ca', size: 1 }, { id: 'b', characterId: 'cb', size: 1 }, { id: 'c', characterId: 'cc', size: 1 }],
    [{ id: 'b-ahead', characterId: 'cb', x: 1, y: 1, floor: 0 }], [drake], grid);
  assert.deepEqual(plan.drop, ['b-ahead']);
  const b = plan.moves.find(m => m.id === 'b')!;
  assert.deepEqual([b.x, b.y], [1, 1]);
  const a = plan.moves.find(m => m.id === 'a')!;
  const c = plan.moves.find(m => m.id === 'c')!;
  for (const m of [a, c]) {
    // Not on or next to the drake's 2×2 (squares 5..8 × 4..7 are its square plus the ring).
    assert.ok(!(m.x >= 5 && m.x <= 8 && m.y >= 4 && m.y <= 7), `${m.id} at ${m.x},${m.y} is beside the drake`);
  }
  assert.ok(Math.max(Math.abs(a.x - c.x), Math.abs(a.y - c.y)) <= 1, 'the two land side by side');
  // No room to keep clear (a 3×1 board with a creature in the middle): the nearest free squares.
  const tight = arrivalCells([1, 1], [{ x: 1, y: 0, size: 1 }], { gridWidth: 3, gridHeight: 1, anchor: { x: 1, y: 0 } });
  assert.deepEqual(tight.map(s => s.x).sort(), [0, 2]);
});

test('2. a creature down on the map is not seated again; + stops at the maximum', () => {
  assert.equal(downOnMap({ currentHp: 0, maxHp: 27 }), true);
  assert.equal(downOnMap({ currentHp: 0, maxHp: 29, characterId: 'kael' }), false, 'a hero at 0 is dying, not defeated');
  assert.equal(downOnMap({ currentHp: 27, maxHp: 27 }), false);
  assert.equal(downOnMap({ currentHp: 0, maxHp: null }), false);
  assert.deepEqual(hpDeltaPatch({ hp: 27, maxHp: 27 }, 1), { hp: 27, isDefeated: false, deathSaveFails: 0 });
  assert.deepEqual(hpDeltaPatch({ hp: 25, maxHp: 27 }, 5), { hp: 27, isDefeated: false, deathSaveFails: 0 });
  assert.equal(hpDeltaPatch({ hp: 30, maxHp: 27 }, 1)!.hp, 30, 'a DM\'s own number above the maximum is not lowered by +');
  assert.equal(hpDeltaPatch({ hp: 30, maxHp: 27 }, -1)!.hp, 29);
  // The by-hand start and Roll all leave the defeated out (the table engine already seats no monster at 0).
  const src = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  const start = src.slice(src.indexOf('async function startFightByHand('), src.indexOf('async function startFightByHand(') + 900);
  assert.match(start, /!downOnMap\(t\)/);
  const tracker = readFileSync('packages/client/src/components/campaign/InitiativeTracker.vue', 'utf8');
  assert.match(tracker, /@click="emit\('defeat', defeatRow\(c\)\)"/, 'Defeat goes to the host, which puts the token at 0');
  assert.match(src, /@defeat="onTrackerDefeat"/);
});

test('3. Remove Token drops its row (the turn stays on its creature); the table\'s move drops rows not on the new map; End clears', () => {
  const rows = [row({ id: 'a', tokenId: 'ta' }), row({ id: 'b', tokenId: 'tb' }), row({ id: 'c', tokenId: 'tc' }), row({ id: 'd', tokenId: null })];
  const p = dropRowsForTokens({ combatants: rows, turnIndex: 2 }, new Set(['ta']))!;
  assert.deepEqual(p.combatants!.map(c => c.id), ['b', 'c', 'd']);
  assert.equal(p.turnIndex, 1, 'still c\'s turn');
  assert.equal(dropRowsForTokens({ combatants: rows, turnIndex: 0 }, new Set(['zz'])), null);
  assert.deepEqual([...rowsOffMap({ combatants: rows }, new Set(['tb']))].sort(), ['ta', 'tc']);
  assert.deepEqual(endEncounterPatch({ combatants: rows }).combatants, []);
});

test('6. the Your hero card over the player\'s token moves the map so the token is in the open beside it', () => {
  const map = { left: 348, top: 116, right: 935, bottom: 800 };
  const card = { left: 362, top: 340, right: 640, bottom: 788 };
  const tok = { left: 615, top: 490, right: 670, bottom: 545 };
  const mv = moveOutFromUnderCard(card, tok, map)!;
  assert.ok(mv, 'covered');
  const cx = (tok.left + tok.right) / 2 + mv.dx;
  assert.ok(cx - 28 > card.right, `the token's new middle ${cx} is clear of the card`);
  assert.equal(moveOutFromUnderCard(card, { left: 800, top: 200, right: 850, bottom: 250 }, map), null);
});
