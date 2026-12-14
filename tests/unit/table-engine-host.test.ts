/**
 * F-TABLE (0.8.348): the host/seat command path of an engine run at a campaign table, on the delve's own composables
 * (useEncounterHost / useEncounterClient) and the table's (useTableEngine): the DM's seat is not the monsters, the
 * DM runs a monster by hand through the engine (cards, legal targets, the exact command, a drag's Move, Set HP), a
 * monster handed to the brain is the brain's turn, a DM-run monster's windows are answered for it, and a player's
 * hero commands through the same engine.
 *
 * The host publishes nothing here (its lease reads false, so no Firestore write is attempted); the table composable
 * is told it hosts. Run: node --import tsx --test tests/unit/table-engine-host.test.ts
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { nextTick } from 'vue';
import { createEncounter, execute } from '../../packages/shared/src/combat/engine.ts';
import { seededRng } from '../../packages/shared/src/combat/rng.ts';
import { nextHostStep } from '../../packages/shared/src/proving/hostLoop.ts';
import type { EncounterEvent, EncounterState } from '../../packages/shared/src/combat/types.ts';
import type { Monster, MonsterPower } from '../../packages/shared/src/monsterTypes.ts';
import { pc } from '../../packages/shared/tests/combat/harness.ts';
import { useEncounterHost } from '../../packages/client/src/composables/useEncounterHost.ts';
import { useEncounterClient } from '../../packages/client/src/composables/useEncounterClient.ts';
import { useEngineMirrors } from '../../packages/client/src/composables/useEngineMirrors.ts';
import { tableProvingBlock, useTableEngine, type TableEngineBlock, type TableTokenFull } from '../../packages/client/src/composables/useTableEngine.ts';
import { tableEncounterSetup } from '../../packages/client/src/proving/tableSetup.ts';
import { tableCreatureRows } from '../../packages/client/src/proving/tableMonsters.ts';

function kobold(): Monster {
  return {
    id: 'mm-kobold', name: 'Kobold Skirmisher', level: 1, role: 'skirmisher', groupRole: 'standard',
    origin: 'natural', type: 'humanoid', size: 'small', keywords: [],
    abilities: { str: 8, con: 11, dex: 16, int: 6, wis: 10, cha: 6 },
    hp: 27, bloodiedValue: 13, ac: 15, fortitude: 11, reflex: 14, will: 13,
    speed: 6, speedModifiers: [], initiative: 5, actionPoints: 0, savingThrows: 0,
    resistances: [], immunities: [], vulnerabilities: [],
    perception: 0, senses: [], languages: [], skills: {},
    equipment: [], alignment: 'evil', xp: 100, tags: [],
    createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: [
      { id: 'p1', name: 'Spear', actionType: 'standard', usage: 'at-will', keywords: ['weapon'], sortOrder: 0, basic: true,
        range: 'Melee 1', attackType: 'melee', attackBonus: 6, defense: 'AC', hitDamage: '1d8 damage', targets: 'One creature' },
    ] as unknown as MonsterPower[],
    traits: [],
  } as unknown as Monster;
}

const tokens: TableTokenFull[] = [
  { id: 'aria', name: 'Aria', x: 1, y: 1, characterId: 'char-aria', ownerId: 'u-player', isPlayerControlled: true },
  { id: 'kob', name: 'Kobold', x: 2, y: 1, size: 'small', monsterData: JSON.stringify(kobold()), currentHp: 27, maxHp: 27 },
];

/** Every host a test made: stopped at the end (an unpublished host re-queues its events on a timer). */
const hosts: Array<{ stop: () => void }> = [];
after(() => { for (const h of hosts) h.stop(); });

/** A table run on an open 10×10 field: Aria (player u-player) beside one kobold the DM runs. */
function table() {
  const res = tableEncounterSetup({
    map: { width: 10, height: 10, cellSize: 64, tiles: {}, walls: [], doors: [], terrainMarkers: [] },
    tokens,
    heroes: [pc('aria', { name: 'Aria', controller: 'player:u-player', pos: { x: 1, y: 1, elev: 0 }, characterId: 'char-aria', maxHp: 40 } as never)],
    seed: 9, reactionWindowMs: 0,
  });
  const started = execute(createEncounter(res.setup), { type: 'StartEncounter', actorId: 'host' }, seededRng(4)).state;
  const applied: EncounterEvent[] = [];
  const host = useEncounterHost({
    campaignId: 'c1', uid: () => 'u-dm', clientId: () => 'tab-dm',
    hasLease: () => false, // publish nothing — no Firestore in a unit test
    holdMs: (ms: number) => ms, beat: async () => {},
    onApplied: (events) => { applied.push(...events); },
  });
  host.adopt(started, res.setup);
  hosts.push(host);
  const block: TableEngineBlock = { state: 'active', runId: 'run-1', hostUid: 'u-dm' };
  const dmClient = useEncounterClient({ campaignId: 'c1', uid: () => 'u-dm', clientId: () => 'tab-dm', host, hasLease: () => true, hostSeat: () => true });
  const engine = useTableEngine({
    campaignId: 'c1', uid: () => 'u-dm', clientId: () => 'tab-dm', isOwner: () => true,
    block: () => block, hasLease: () => true, host, client: dmClient,
    mirrors: { reset: () => {}, flushHeld: () => {} },
    map: () => ({ width: 10, height: 10, cellSize: 64, walls: [], doors: [] }),
    tokens: () => tokens,
    controllerUidOf: (t) => t.ownerId ?? null,
    pushTokenUpdate: async () => {},
    spawnOwnedCompanionToken: () => {},
    reactionWindowMs: () => 0,
    log: () => {}, toast: { info: () => {}, error: () => {}, success: () => {} },
  });
  return { host, engine, dmClient, applied };
}

/** End turns until `id` has the turn. */
async function untilTurn(host: ReturnType<typeof table>['host'], id: string): Promise<void> {
  for (let i = 0; i < 6; i++) {
    const s = host.state.value as EncounterState;
    const cur = s.order[s.turnIndex];
    if (cur === id) return;
    const r = await host.dispatch({ type: 'EndTurn', actorId: cur });
    assert.equal(r.legality.legal, true, r.legality.reasons.join('; '));
  }
  assert.fail(`never reached ${id}'s turn`);
}

test('the run block the delve machinery reads: active while running, gone once ended', () => {
  assert.equal(tableProvingBlock({ state: 'active', runId: 'r', hostUid: 'u' })?.state, 'active');
  assert.equal(tableProvingBlock({ state: 'ended', runId: 'r', hostUid: 'u' }), null);
  assert.equal(tableProvingBlock(null), null);
});

test('the DM\'s seat is not the monsters: they are the DM panel\'s; a player\'s seat is its hero', () => {
  const { host, dmClient } = table();
  assert.deepEqual(dmClient.myCombatants.value.map(c => c.id), [], 'a host-run enemy is not the host\'s seat');
  assert.equal(dmClient.me.value, null);
  const player = useEncounterClient({ campaignId: 'c1', uid: () => 'u-player', clientId: () => 'tab-p', host, hasLease: () => true, hostSeat: () => false });
  assert.equal(player.me.value?.id, 'aria');
});

test('the DM runs the kobold by hand: its cards, a legal target with the exact command, and the attack resolves', async () => {
  const { host, engine, applied } = table();
  await untilTurn(host, 'kob');
  assert.equal(engine.turnActor.value?.id, 'kob');
  const row = engine.focusRow.value!;
  const spear = row.powers!.find(p => p.name === 'Spear')!;
  assert.ok(spear.usable, spear.whyNot);
  const opts = engine.targetsFor('kob', spear.id);
  assert.deepEqual(opts.map(o => o.id), ['aria']);
  assert.equal(await engine.dmSend(opts[0].command), true);
  assert.ok(applied.some(e => e.body.type === 'AttackResolved'), 'the engine rolled the attack');
  const after = engine.focusRow.value!;
  assert.equal(after.actions?.standard, 0, 'the standard action is spent — the engine\'s action budget');
});

test('a DM drag is the monster\'s engine Move; Set HP is an engine SetHp', async () => {
  const { host, engine } = table();
  await untilTurn(host, 'kob');
  assert.equal(engine.dmRunsToken('kob'), true);
  assert.equal(engine.dmRunsToken('aria'), false, 'a hero is its player\'s');
  assert.equal(await engine.moveCreature('kob', { x: 2, y: 1 }, [{ x: 2, y: 1 }, { x: 3, y: 2 }, { x: 4, y: 3 }]), true);
  // Walking out of Aria's reach provokes: the engine holds the move on HER window (a player's seat decides).
  const oa = host.state.value!.pendingDecisions.find(d => d.forId === 'aria');
  assert.ok(oa, 'the player is asked about the opportunity attack');
  await host.dispatch({ type: 'ResolveDecision', actorId: 'host', decisionId: oa!.id, choice: 'default' });
  assert.deepEqual({ x: host.state.value!.combatants.kob.pos.x, y: host.state.value!.combatants.kob.pos.y }, { x: 4, y: 3 });
  assert.equal(await engine.setHp('kob', 9), true);
  assert.equal(host.state.value!.combatants.kob.hp, 9);
});

test('"Let the engine play it": the brain takes the kobold\'s turn; back by hand, the host seat waits for the DM', async () => {
  const { host, engine } = table();
  await untilTurn(host, 'kob');
  assert.equal(nextHostStep(host.state.value!).kind, 'seatTurn');
  engine.setBrain('kob', true);
  assert.equal(host.state.value!.combatants.kob.controller, 'brain');
  assert.equal(nextHostStep(host.state.value!).kind, 'brainTurn');
  assert.equal(tableCreatureRows(host.state.value!).find(r => r.id === 'kob')?.brain, true);
  engine.setBrain('kob', false);
  assert.equal(nextHostStep(host.state.value!).kind, 'seatTurn');
});

test('a player\'s hero acts through the same engine: its attack, then End turn', async () => {
  const { host } = table();
  await untilTurn(host, 'aria');
  const mba = host.state.value!.combatants.aria.powers.find(p => p.def.basic === 'melee')!;
  const r = await host.dispatch({ type: 'Attack', actorId: 'aria', powerId: mba.def.id, targetIds: ['kob'] });
  assert.equal(r.legality.legal, true, r.legality.reasons.join('; '));
  assert.equal((await host.dispatch({ type: 'EndTurn', actorId: 'aria' })).legality.legal, true);
});

test('0.8.351 (V-TABLE-A): a DM-run monster\'s window (its opportunity attack) waits for the DM — 0.8.348 had the brain answer it at once', async () => {
  const { host, engine } = table();
  await untilTurn(host, 'aria');
  // Aria walks away from the kobold: it provokes.
  const r = await host.dispatch({ type: 'Move', actorId: 'aria', path: [{ x: 0, y: 2 }, { x: 0, y: 3 }], mode: 'walk' });
  assert.equal(r.legality.legal, true, r.legality.reasons.join('; '));
  await nextTick();
  await new Promise(res => setTimeout(res, 20));
  const left = host.state.value!.pendingDecisions.filter(d => d.forId === 'kob');
  assert.equal(left.length, 1, 'the kobold\'s window is still open — the DM answers it (table-engine-dm-hand-1105.test.ts)');
  assert.deepEqual(engine.dmDecisions().map(d => d.id), [left[0].id]);
});

test('End: EndEncounter ends the fight; the run publishes as a table, never a delve', async () => {
  const { host, engine } = table();
  assert.deepEqual(engine.viewExtras(), { table: true, runId: 'run-1' });
  const r = await host.dispatch({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
  assert.equal(r.legality.legal, true);
  assert.equal(host.state.value!.phase, 'ended');
  host.stop();
});

test('the token mirror leaves a table token\'s hidden flag to the DM', () => {
  const patches: Array<Record<string, unknown>> = [];
  const mk = (keep: boolean) => useEngineMirrors({
    campaignId: 'c1', uid: () => 'u-dm',
    tokens: () => [{ id: 'kob', x: 2, y: 1, hidden: true } as never],
    pushTokenMove: async () => {}, pushTokenUpdate: async (_id, patch) => { patches.push(patch as Record<string, unknown>); },
    rebuildTokens: () => {}, doors: () => [], setDoor: () => {}, traps: () => [], setTrap: () => {},
    persistRuntime: () => {}, recordLog: async () => {}, ownerOf: () => null,
    keepTokenHidden: () => keep,
  });
  const { host } = table();
  const s = host.state.value!;
  mk(true).mirrorTokens(s, new Set(['kob']));
  mk(false).mirrorTokens(s, new Set(['kob']));
  return new Promise<void>((resolve) => setTimeout(() => {
    assert.ok(patches.length >= 2);
    assert.equal('hidden' in patches[0], false, 'a table keeps the DM\'s flag');
    assert.equal('hidden' in patches[patches.length - 1], true, 'a delve mirrors sight onto it');
    resolve();
  }, 20));
});

test('a seat that watched the last run can forget its feed cursor (resetFeed)', () => {
  const { host } = table();
  const c = useEncounterClient({ campaignId: 'c1', uid: () => 'u-player', clientId: () => 'tab-p', host, hasLease: () => false });
  assert.equal(typeof c.resetFeed, 'function');
  c.resetFeed();
  assert.equal(c.view.value, null);
});
