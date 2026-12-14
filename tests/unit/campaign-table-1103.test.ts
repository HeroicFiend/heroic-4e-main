/**
 * 0.8.349 lane C-TABLE — the plain campaign table (VTT without the delve engine):
 *  - 4hrKEeXigA2eIxN6VKwe: End clears defeated monsters; a new encounter's rows replace an ended
 *    fight's leftovers (utils/encounterLifecycle);
 *  - telemetry from one campaign: the encounter doc's write queue — one transaction in flight, the rest
 *    coalesced, contention backed off, then a plain merge; never rejects (utils/docWriteQueue).
 *
 * Run: node --import tsx --test tests/unit/campaign-table-1103.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  endEncounterPatch, startEncounterPatch, pruneStaleRows, newEncounterRows, hpDeltaPatch, allEnemiesDown,
} from '../../packages/client/src/utils/encounterLifecycle.js';
import {
  composeMutators, createDocWriteQueue, isFirestoreContention, type DocMutator,
} from '../../packages/client/src/utils/docWriteQueue.js';
import type { EncounterCombatant, EncounterState } from '../../packages/shared/src/types.js';

function row(over: Partial<EncounterCombatant>): EncounterCombatant {
  return {
    id: over.id ?? Math.random().toString(36).slice(2, 8), name: 'X', type: 'monster', initiative: 10,
    initiativeModifier: 0, charId: null, tokenId: null, hp: 10, maxHp: 10, conditions: [], isDelayed: false,
    isReadied: false, isHidden: true, isDefeated: false, immediateUsedThisRound: false, ownerId: 'dm', ...over,
  };
}

// ── End / new encounter (4hrKEeXigA2eIxN6VKwe) ──────────────────────────────

test('End clears the order (0.8.366 lane F2: the rows rode on to the next map and fight); a dying PC keeps its row', () => {
  const cur = {
    combatants: [
      row({ id: 'pc', type: 'pc', name: 'Hero', hp: 0, isDefeated: true, deathSaveFails: 1, isDelayed: true }),
      row({ id: 'pc2', type: 'pc', name: 'Kael', hp: 20 }),
      row({ id: 'm1', name: 'Goblin 1', hp: 0, isDefeated: true }),
      row({ id: 'm2', name: 'Goblin 2', hp: 7 }),
      row({ id: 'n1', type: 'npc', name: 'Captive', isDelayed: true, isReadied: true, readiedTrigger: 'x', surprised: true, immediateUsedThisRound: true }),
    ],
  };
  const p = endEncounterPatch(cur);
  assert.equal(p.active, false);
  assert.equal(p.round, 0);
  assert.equal(p.turnIndex, 0);
  assert.deepEqual(p.combatants!.map(c => c.id), ['pc']);
  // The dying PC keeps its death-save track; its turn flags reset.
  assert.equal(p.combatants![0].deathSaveFails, 1);
  assert.equal(p.combatants![0].isDelayed, false);
});

test('Start from an ended tracker sheds defeated rows and rows whose token left the map; an active one is untouched', () => {
  const rows = [
    row({ id: 'pc', type: 'pc', tokenId: 'tp' }),
    row({ id: 'dead', isDefeated: true, tokenId: 't1' }),
    row({ id: 'gone', tokenId: 't-gone' }),
    row({ id: 'here', tokenId: 't2' }),
    row({ id: 'byhand', tokenId: null }),
  ];
  const onMap = new Set(['tp', 't1', 't2']);
  assert.deepEqual(pruneStaleRows({ active: false, combatants: rows }, onMap).map(c => c.id), ['pc', 'here', 'byhand']);
  // Unknown map: only the defeated go.
  assert.deepEqual(pruneStaleRows({ active: false, combatants: rows }, null).map(c => c.id), ['pc', 'gone', 'here', 'byhand']);
  // Mid-fight: never pruned.
  assert.equal(pruneStaleRows({ active: true, combatants: rows }, onMap).length, 5);
  const s = startEncounterPatch({ active: false, combatants: rows, groupInitiative: true }, onMap);
  assert.equal(s.active, true);
  assert.equal(s.round, 1);
  assert.equal(s.groupInitiative, true);
  assert.deepEqual(s.combatants!.map(c => c.id), ['pc', 'here', 'byhand']);
});

test('a newly placed encounter adds one row per new token; allies come in as visible NPC rows', () => {
  let n = 0;
  const rows = newEncounterRows(
    [{ tokenId: 'already' }],
    [
      { id: 'already', name: 'Old', initiativeModifier: 1 },
      { id: 'a', name: 'Orc 1', currentHp: 30, maxHp: 30, initiativeModifier: 2 },
      { id: 'b', name: 'Wolf', maxHp: 20, initiativeModifier: 3, ally: true },
      { id: 'a', name: 'Orc 1 dup', initiativeModifier: 2 },
    ],
    'dm-uid', () => 10, () => `id${n++}`,
  );
  assert.deepEqual(rows.map(r => [r.tokenId, r.type, r.initiative, r.isHidden, r.hp]), [
    ['a', 'monster', 12, true, 30],
    ['b', 'npc', 13, false, 20],
  ]);
  assert.equal(rows[0].ownerId, 'dm-uid');
});

test('HP steps read the fresh row; every monster down is detected (allied NPC rows do not count)', () => {
  assert.deepEqual(hpDeltaPatch({ hp: 5 }, -7), { hp: 0, isDefeated: true });
  assert.deepEqual(hpDeltaPatch({ hp: 0 }, 3), { hp: 3, isDefeated: false, deathSaveFails: 0 });
  assert.equal(hpDeltaPatch({ hp: null }, 3), null);
  const fight = (over: Partial<EncounterCombatant>[]) => ({ active: true, combatants: over.map(row) });
  // 0.8.351 (V-CTABLE): an NPC row counts by side — an ally is one whose token is on the party's side.
  assert.equal(allEnemiesDown(fight([{ type: 'pc' }, { isDefeated: true }, { isDefeated: true }, { type: 'npc', tokenId: 'ally-1' }]), ['ally-1']), true);
  assert.equal(allEnemiesDown(fight([{ type: 'pc' }, { isDefeated: true }, { isDefeated: false }])), false);
  assert.equal(allEnemiesDown(fight([{ type: 'pc' }])), false);
  assert.equal(allEnemiesDown({ active: false, combatants: [row({ isDefeated: true })] }), false);
});

// ── Write queue (telemetry: "stored version … base version" ×5 in 7 s) ─────

type Doc = { n: number; log: string[] };
type Patch = Partial<Doc>;

/** A fake Firestore doc with optimistic transactions: a commit fails with failed-precondition when another
 *  writer moved the version between the read and the commit. */
function fakeStore(initial: Doc) {
  let data: Doc = { ...initial, log: [...initial.log] };
  let version = 1;
  let inFlight = 0;
  let maxInFlight = 0;
  let transactions = 0;
  return {
    get data() { return data; },
    get maxInFlight() { return maxInFlight; },
    get transactions() { return transactions; },
    /** An outside writer (another client) — bumps the version. */
    externalWrite(p: Patch) { data = { ...data, ...p }; version++; },
    async transact(apply: DocMutator<Doc, Patch>, interfere?: () => void): Promise<void> {
      transactions++;
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      try {
        const readVersion = version;
        const patch = apply({ ...data, log: [...data.log] });
        await Promise.resolve();
        interfere?.();
        if (version !== readVersion) {
          const err = Object.assign(new Error(`the stored version (${version}) does not match the required base version (${readVersion})`), { code: 'failed-precondition' });
          throw err;
        }
        if (patch) { data = { ...data, ...patch }; version++; }
      } finally {
        inFlight--;
      }
    },
  };
}

const push = (tag: string): DocMutator<Doc, Patch> => (cur) => ({ n: (cur?.n ?? 0) + 1, log: [...(cur?.log ?? []), tag] });

test('composeMutators: each step sees the state the previous patch produced; null steps are skipped', () => {
  const m = composeMutators<Doc, Patch>([push('a'), () => null, push('b')]);
  assert.deepEqual(m({ n: 0, log: [] }), { n: 2, log: ['a', 'b'] });
  assert.equal(composeMutators<Doc, Patch>([() => null])({ n: 0, log: [] }), null);
});

test('queue: a burst of ten writes is one transaction in flight at a time, coalesced, nothing lost', async () => {
  const store = fakeStore({ n: 0, log: [] });
  const q = createDocWriteQueue<Doc, Patch>({
    transact: (apply) => store.transact(apply),
    fallback: async () => { throw new Error('should not fall back'); },
    isContention: isFirestoreContention,
    sleep: async () => {},
  });
  const results = await Promise.all(Array.from({ length: 10 }, (_, i) => q.enqueue(push(`w${i}`))));
  assert.ok(results.every(Boolean));
  assert.equal(store.data.n, 10);
  assert.deepEqual(store.data.log, Array.from({ length: 10 }, (_, i) => `w${i}`));
  assert.equal(store.maxInFlight, 1);
  assert.ok(store.transactions <= 2, `coalesced into ${store.transactions} transaction(s)`);
});

test('queue: writes that arrive while one is in flight ride the next transaction together', async () => {
  const store = fakeStore({ n: 0, log: [] });
  let release!: () => void;
  const gate = new Promise<void>(r => { release = r; });
  let first = true;
  const q = createDocWriteQueue<Doc, Patch>({
    transact: async (apply) => { if (first) { first = false; await gate; } await store.transact(apply); },
    fallback: async () => { throw new Error('no'); },
    isContention: isFirestoreContention,
    sleep: async () => {},
  });
  const p1 = q.enqueue(push('first'));
  await new Promise(r => setTimeout(r, 0));
  const rest = [q.enqueue(push('a')), q.enqueue(push('b')), q.enqueue(push('c'))];
  assert.equal(q.pending, 3);
  release();
  await Promise.all([p1, ...rest]);
  assert.deepEqual(store.data.log, ['first', 'a', 'b', 'c']);
  assert.equal(store.transactions, 2);
});

test('queue: contention from another writer backs off and retries against the new state', async () => {
  const store = fakeStore({ n: 0, log: [] });
  let interfereTimes = 2;
  const sleeps: number[] = [];
  const q = createDocWriteQueue<Doc, Patch>({
    transact: (apply) => store.transact(apply, () => { if (interfereTimes-- > 0) store.externalWrite({ n: 100 }); }),
    fallback: async () => { throw new Error('no'); },
    isContention: isFirestoreContention,
    sleep: async (ms) => { sleeps.push(ms); },
    random: () => 0.5,
    baseDelayMs: 100,
    maxContentionRetries: 3,
  });
  assert.equal(await q.enqueue(push('mine')), true);
  assert.equal(store.data.n, 101, 'applied on top of the other writer');
  assert.deepEqual(sleeps, [100, 200]);
});

test('queue: persistent contention degrades to the fallback merge; a dead fallback resolves false, never rejects', async () => {
  const store = fakeStore({ n: 0, log: [] });
  const fallbacks: string[] = [];
  const q = createDocWriteQueue<Doc, Patch>({
    transact: (apply) => store.transact(apply, () => store.externalWrite({})),
    fallback: async (apply) => { const p = apply(store.data); fallbacks.push(JSON.stringify(p)); if (p) store.externalWrite(p); },
    isContention: isFirestoreContention,
    sleep: async () => {},
    maxContentionRetries: 2,
  });
  assert.equal(await q.enqueue(push('x')), true);
  assert.equal(fallbacks.length, 1);
  assert.deepEqual(store.data.log, ['x']);

  const errors: unknown[] = [];
  const dead = createDocWriteQueue<Doc, Patch>({
    transact: async () => { throw Object.assign(new Error('offline'), { code: 'unavailable' }); },
    fallback: async () => { throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }); },
    isContention: isFirestoreContention,
    onError: (e) => errors.push(e),
  });
  assert.equal(await dead.enqueue(push('y')), false);
  assert.equal(errors.length, 1);
});

test('isFirestoreContention: the telemetry message and the SDK codes', () => {
  assert.equal(isFirestoreContention({ code: 'failed-precondition', message: 'x' }), true);
  assert.equal(isFirestoreContention({ code: 'aborted' }), true);
  assert.equal(isFirestoreContention(new Error('The stored version (1730247300) does not match the required base version (0).')), true);
  assert.equal(isFirestoreContention({ code: 'permission-denied', message: 'Missing or insufficient permissions.' }), false);
  assert.equal(isFirestoreContention(null), false);
});

// ── Owed from 0.8.345 / 0.8.347 ──────────────────────────────────────────────

import {
  budgetLeft, budgetAffordable, budgetPayer, dragMoveCost, CLOSED_LEG, type TurnBudgetUsed,
} from '../../packages/client/src/utils/tableTurnBudget.js';
import {
  surgeAdjustPatch, mergeDmPicker, tokenVitalsSnapshot, liveVitalsSnapshot, liveRestorePatch,
} from '../../packages/client/src/utils/tableDmEdits.js';
import { rowRestorePatch } from '../../packages/client/src/utils/encounterLifecycle.js';
import { skillRowsWithDcs, withLevelDcs, skillDcLabel } from '../../packages/client/src/utils/skillChallengeDcs.js';
import { resolveEncounterRoster } from '../../packages/client/src/utils/resolveEncounterRoster.js';
import type { Monster } from '../../packages/shared/src/types.js';

test('movement budget: the first drag opens the move action, a drag past speed opens another (paid by the standard), a third is asked', () => {
  const used: TurnBudgetUsed = { standard: 0, move: 0, minor: 0, extraStandard: 0 };
  const pay = (kind: 'standard' | 'move' | 'minor') => { used[budgetPayer(used, kind)]++; };
  // Drag 1: 3 squares, speed 6 — a new move action.
  let r = dragMoveCost(CLOSED_LEG, 3, 6, 'walk');
  assert.equal(r.newMove, true);
  pay('move');
  // Drag 2: 3 more squares — the same move (6 of 6).
  r = dragMoveCost(r.leg, 3, 6, 'walk');
  assert.equal(r.newMove, false);
  assert.deepEqual(r.leg, { open: true, squares: 6 });
  // Drag 3: 1 more — past speed: a new move action, which the standard pays for (the move is spent).
  r = dragMoveCost(r.leg, 1, 6, 'walk');
  assert.equal(r.newMove, true);
  assert.equal(budgetAffordable(used, 'move'), true);
  assert.equal(budgetPayer(used, 'move'), 'standard');
  pay('move');
  assert.deepEqual(budgetLeft(used), { standard: 0, move: 0, minor: 1 });
  // Drag 4 past the new move's speed: nothing left to pay — VttPage asks ("Use anyway").
  r = dragMoveCost(r.leg, 6, 6, 'walk');
  assert.equal(r.newMove, true);
  assert.equal(budgetAffordable(used, 'move'), false);
  // An action point puts a standard back.
  used.extraStandard = 1;
  assert.equal(budgetAffordable(used, 'move'), true);
});

test('movement budget: shift is its own move action, charge costs nothing here, a card closes the leg', () => {
  assert.deepEqual(dragMoveCost({ open: true, squares: 1 }, 1, 6, 'shift'), { newMove: true, leg: CLOSED_LEG });
  assert.deepEqual(dragMoveCost(CLOSED_LEG, 5, 6, 'charge'), { newMove: false, leg: CLOSED_LEG });
  // After a card use VttPage resets the leg to CLOSED_LEG: the next drag is a new move even inside speed.
  assert.equal(dragMoveCost(CLOSED_LEG, 1, 6, 'walk').newMove, true);
  assert.equal(dragMoveCost({ open: true, squares: 0 }, 0, 6, 'walk').newMove, false);
  // Minor falls back to move, then standard (the 0.8.345 card rule, unchanged).
  const used: TurnBudgetUsed = { standard: 0, move: 0, minor: 1, extraStandard: 0 };
  assert.equal(budgetPayer(used, 'minor'), 'move');
  used.move = 1;
  assert.equal(budgetPayer(used, 'minor'), 'standard');
});

test('DM surge adjust: clamped to the day, null when nothing moves', () => {
  assert.deepEqual(surgeAdjustPatch({ surgesUsed: 2, maxSurges: 8 }, -1), { surgesUsed: 3, maxSurges: 8 });
  assert.deepEqual(surgeAdjustPatch({ surgesUsed: 2, maxSurges: 8 }, 1), { surgesUsed: 1, maxSurges: 8 });
  assert.equal(surgeAdjustPatch({ surgesUsed: 0, maxSurges: 8 }, 1), null);
  assert.equal(surgeAdjustPatch({ surgesUsed: 8, maxSurges: 8 }, -1), null);
  assert.equal(surgeAdjustPatch({}, -1), null);
});

test("the DM's picker lists their own characters, then the party's by id (a player's copy beside the DM's own)", () => {
  const list = mergeDmPicker(
    [{ id: 'dm-illathar', name: 'Illathar' }],
    [{ id: 'player-illathar', name: "Illathar (a player's)" }, { id: 'dm-illathar', name: 'dup' }],
  );
  assert.deepEqual(list.map(c => c.id), ['dm-illathar', 'player-illathar']);
});

test('undo snapshots: token vitals are deep copies; a live doc restores HP, temp HP, conditions and ongoing', () => {
  const tok = { currentHp: 12, tempHp: 3, statusEffects: ['dazed'], activeConditions: [{ conditionId: 'dazed' }], ongoingDamage: [{ amount: 5, type: 'fire' }] };
  const snap = tokenVitalsSnapshot(tok);
  tok.statusEffects.push('prone');
  (tok.activeConditions[0] as { conditionId: string }).conditionId = 'stunned';
  assert.deepEqual(snap.statusEffects, ['dazed']);
  assert.deepEqual(snap.activeConditions, [{ conditionId: 'dazed' }]);
  const live = liveVitalsSnapshot({ currentHp: 20, tempHp: 0, conditions: ['bloodied'], conditionDurations: { bloodied: 'x' }, ongoingDamage: [] })!;
  assert.deepEqual(liveRestorePatch(live), { currentHp: 20, tempHp: 0, conditions: ['bloodied'], conditionDurations: { bloodied: 'x' }, ongoingDamage: [] });
  assert.equal(liveVitalsSnapshot(null), null);
  assert.deepEqual(rowRestorePatch({ id: 'r', tokenId: null, hp: 7, isDefeated: false, conditions: ['slowed'] }),
    { hp: 7, isDefeated: false, conditions: ['slowed'], deathSaveFails: 0 });
});

test('skill challenge: secondary skills get their DCs from the level (missing tier = easy)', () => {
  const rows = skillRowsWithDcs([{ skill: 'History', tier: 'hard' }, { skill: 'Insight' }, { skill: '' }, null], 5, 'easy');
  assert.deepEqual(rows.map(r => [r.skill, r.tier]), [['History', 'hard'], ['Insight', 'easy']]);
  assert.ok(rows[0].dc > rows[1].dc);
  const at10 = withLevelDcs(rows, 10);
  assert.ok(at10[0].dc > rows[0].dc, 'a higher level reads higher DCs');
  assert.match(skillDcLabel(at10[1]), /^Insight DC \d+ \(easy\)$/);
});

test("cloud rows with no compendium match take the user's own imported block (powers) before a generated stand-in", async () => {
  const imported = { id: 'hb1', name: 'Kobold Wyrmpriest', level: 3, hp: 36, powers: [{ name: 'Energy Orb' }] } as unknown as Monster;
  const [r] = await resolveEncounterRoster(
    [{ name: 'Kobold Wyrmpriest', level: 3, role: 'artillery' }], [],
    { searchCompendium: async () => [], ownMonsters: async () => [imported] },
  );
  assert.equal(r.monster, imported);
  // Nothing anywhere: the generator still answers.
  const [g] = await resolveEncounterRoster(
    [{ name: 'Nobody', level: 2, role: 'brute' }], [],
    { searchCompendium: async () => [], ownMonsters: async () => [] },
  );
  assert.equal(g.monster.name, 'Nobody');
});

test('a placed encounter: closes an all-down fight and replaces its rows; mid-fight it reinforces; no duplicates', async () => {
  const { placeEncounterPatch } = await import('../../packages/client/src/utils/encounterLifecycle.js');
  const pc = row({ id: 'pc', type: 'pc', tokenId: 'tp', initiative: 15 });
  const dead1 = row({ id: 'd1', tokenId: 'old1', isDefeated: true, hp: 0 });
  const dead2 = row({ id: 'd2', tokenId: 'old2', isDefeated: true, hp: 0 });
  const fresh = [row({ id: 'n1', tokenId: 'new1', initiative: 20 }), row({ id: 'n2', tokenId: 'new2', initiative: 5 })];
  const onMap = new Set(['tp', 'old1', 'old2', 'new1', 'new2']);
  // The fight was never ended — both mobs down, tracker still active.
  const p = placeEncounterPatch({ active: true, combatants: [pc, dead1, dead2] }, fresh, onMap)!;
  assert.equal(p.active, false, 'the old fight is closed; Start / Roll Initiative begins the new one');
  // 0.8.366 lane F2: closing the old fight clears its order — the hero rolls again for the new one.
  assert.deepEqual(p.combatants!.map(c => c.id), ['n1', 'n2']);
  // Ended tracker with leftovers: same result.
  const q = placeEncounterPatch({ active: false, combatants: [pc, dead1] }, fresh, onMap)!;
  assert.deepEqual(q.combatants!.map(c => c.id), ['n1', 'pc', 'n2']);
  assert.equal('active' in q, false, 'an ended tracker stays as it is');
  // Mid-fight (an enemy still standing): reinforcements join the running fight.
  const alive = row({ id: 'a1', tokenId: 'old3' });
  const r = placeEncounterPatch({ active: true, combatants: [pc, alive, dead1] }, fresh, onMap)!;
  assert.equal('active' in r, false);
  assert.deepEqual(r.combatants!.map(c => c.id).sort(), ['a1', 'd1', 'n1', 'n2', 'pc']);
  // Already there: nothing to write.
  assert.equal(placeEncounterPatch({ active: true, combatants: [pc, alive, ...fresh] }, fresh, onMap), null);
});
