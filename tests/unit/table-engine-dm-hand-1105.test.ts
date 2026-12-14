/**
 * 0.8.351 (V-TABLE-A, owed item 22 — the "Run with the engine" gaps a user's table wave started):
 *
 *   1. a DM-run monster's reaction / opportunity-attack window is the DM's (the delve banner via the DM's
 *      `decisionsForMe`), answered by hand; one that runs out is the brain's (`timeoutAnswer`), not its bare default;
 *   2. a DM-run monster's area card is placed with the template flow → `dmTemplateCommand` (origin + counted pick);
 *   3. the DM's drag previews the monster's own path (source pin: `provingDragMover`);
 *   4. the DM keeps Plan / Encounter / Tokens through a run (source pin: `delvePanelSet`);
 *   5. the brain toggle is the engine's `SetController` (host-only);
 *   6. an ally creature whose token the DM handed to a player is seated `player:<uid>` and is that seat's.
 *
 * On the real useEncounterHost / useEncounterClient / useTableEngine (no Firestore: the host publishes nothing while it
 * holds no lease). The engine half is packages/shared/tests/combat/v-table-a-1105.test.ts.
 */
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEncounter, execute } from '../../packages/shared/src/combat/engine.ts';
import { seededRng } from '../../packages/shared/src/combat/rng.ts';
import { nextHostStep } from '../../packages/shared/src/proving/hostLoop.ts';
import type { Decision, EncounterEvent, EncounterState } from '../../packages/shared/src/combat/types.ts';
import type { Monster, MonsterPower } from '../../packages/shared/src/monsterTypes.ts';
import { pc } from '../../packages/shared/tests/combat/harness.ts';
import { useEncounterHost } from '../../packages/client/src/composables/useEncounterHost.ts';
import { isSeatCreature, useEncounterClient } from '../../packages/client/src/composables/useEncounterClient.ts';
import { useTableEngine, type TableEngine, type TableEngineBlock, type TableTokenFull } from '../../packages/client/src/composables/useTableEngine.ts';
import { allyControllerFor, tableEncounterSetup } from '../../packages/client/src/proving/tableSetup.ts';
import { dmViewRow, tableCreatureRows } from '../../packages/client/src/proving/tableMonsters.ts';
import { dmTemplateCommand, isTemplateCard, seatCreatureBarGroups, templateOrigin } from '../../packages/client/src/proving/tableTemplates.ts';
import { propose } from '../../packages/shared/src/combat/engine.ts';

function statBlock(name: string, extra: unknown[] = []): Monster {
  return {
    id: `mm-${name}`, name, level: 1, role: 'skirmisher', groupRole: 'standard',
    origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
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
      ...extra,
    ] as unknown as MonsterPower[],
    traits: [],
  } as unknown as Monster;
}

const FIREBALL = { id: 'p2', name: 'Fire Burst', actionType: 'standard', usage: 'encounter', keywords: ['fire'], sortOrder: 1,
  range: 'Area burst 1 within 10', attackType: 'area', attackBonus: 4, defense: 'Reflex', hitDamage: '1d6 fire damage', targets: 'Each creature in the burst' };

const hosts: Array<{ stop: () => void }> = [];
after(() => { for (const h of hosts) h.stop(); });

interface Opts { allyOwner?: string | null; reactionWindowMs?: number; lease?: { on: boolean } }

/** Aria (u-player) at 1,1 beside the DM's kobold (2,1); a guard NPC at 6,6 whose token is `allyOwner`'s. */
function table(opts: Opts = {}) {
  const tokens: TableTokenFull[] = [
    { id: 'aria', name: 'Aria', x: 1, y: 1, characterId: 'char-aria', ownerId: 'u-player', isPlayerControlled: true },
    { id: 'kob', name: 'Kobold', x: 2, y: 1, monsterData: JSON.stringify(statBlock('Kobold', [FIREBALL])), currentHp: 27, maxHp: 27 },
    { id: 'guard', name: 'Guard', x: 6, y: 6, monsterData: JSON.stringify(statBlock('Guard')), isPlayerControlled: true, alignment: 'ally', ...(opts.allyOwner ? { ownerId: opts.allyOwner } : {}) },
  ];
  const res = tableEncounterSetup({
    map: { width: 12, height: 12, cellSize: 64, tiles: {}, walls: [], doors: [], terrainMarkers: [] },
    tokens,
    heroes: [pc('aria', { name: 'Aria', controller: 'player:u-player', pos: { x: 1, y: 1, elev: 0 }, characterId: 'char-aria', maxHp: 40, initiativeBonus: 20 } as never)],
    seed: 9, reactionWindowMs: 0, hostUid: 'u-dm',
  });
  const started = execute(createEncounter(res.setup), { type: 'StartEncounter', actorId: 'host' }, seededRng(4)).state;
  const applied: EncounterEvent[] = [];
  const lease = opts.lease ?? { on: false };
  let engineRef: TableEngine | null = null;
  const host = useEncounterHost({
    campaignId: 'c1', uid: () => 'u-dm', clientId: () => 'tab-dm',
    hasLease: () => lease.on,
    holdMs: (ms: number) => ms, beat: async () => {},
    onApplied: (events) => { applied.push(...events); },
    reactionWindowMs: () => opts.reactionWindowMs ?? 8000,
    timeoutAnswer: (d, s) => engineRef?.timeoutAnswer(d, s) ?? null,
  });
  host.adopt(started, res.setup);
  hosts.push(host);
  const block: TableEngineBlock = { state: 'active', runId: 'run-1', hostUid: 'u-dm' };
  const dmClient = useEncounterClient({
    campaignId: 'c1', uid: () => 'u-dm', clientId: () => 'tab-dm', host, hasLease: () => true, hostSeat: () => true,
    extraDecisions: () => engineRef?.dmDecisions() ?? [],
  });
  const engine = useTableEngine({
    campaignId: 'c1', uid: () => 'u-dm', clientId: () => 'tab-dm', isOwner: () => true,
    block: () => block, hasLease: () => true, host, client: dmClient,
    mirrors: { reset: () => {}, flushHeld: () => {} },
    map: () => ({ width: 12, height: 12, cellSize: 64, walls: [], doors: [] }),
    tokens: () => tokens,
    controllerUidOf: (t) => t.ownerId ?? null,
    pushTokenUpdate: async () => {},
    spawnOwnedCompanionToken: () => {},
    reactionWindowMs: () => opts.reactionWindowMs ?? 8000,
    log: () => {}, toast: { info: () => {}, error: () => {}, success: () => {} },
  });
  engineRef = engine;
  return { host, engine, dmClient, applied, res, lease };
}

async function untilTurn(host: ReturnType<typeof table>['host'], id: string): Promise<void> {
  for (let i = 0; i < 8; i++) {
    const s = host.state.value as EncounterState;
    const cur = s.order[s.turnIndex];
    if (cur === id) return;
    for (const d of [...s.pendingDecisions]) await host.dispatch({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' });
    const r = await host.dispatch({ type: 'EndTurn', actorId: cur });
    assert.equal(r.legality.legal, true, r.legality.reasons.join('; '));
  }
  assert.fail(`never reached ${id}'s turn`);
}

/** Aria walks away from the kobold: the kobold's opportunity attack window opens. */
async function provoke(host: ReturnType<typeof table>['host']): Promise<Decision> {
  await untilTurn(host, 'aria');
  const r = await host.dispatch({ type: 'Move', actorId: 'aria', path: [{ x: 0, y: 2 }, { x: 0, y: 3 }], mode: 'walk' });
  assert.equal(r.legality.legal, true, r.legality.reasons.join('; '));
  const d = host.state.value!.pendingDecisions.find(x => x.forId === 'kob');
  assert.ok(d, 'the kobold has a window');
  return d!;
}

// ── 1. the DM's windows ─────────────────────────────────────────────

test('1. the kobold\'s opportunity attack is on the DM\'s banner (decisionsForMe), not answered by the brain', async () => {
  const { host, dmClient, engine } = table();
  const d = await provoke(host);
  assert.equal(d.kind, 'opportunityAttack');
  assert.deepEqual(dmClient.decisionsForMe.value.map(x => x.id), [d.id], 'the DM\'s tab is asked');
  assert.equal(nextHostStep(host.state.value!).kind, 'seatDecision', 'the host loop waits for a seat — the DM\'s');
  assert.deepEqual(engine.dmDecisions().map(x => x.id), [d.id]);
  // A player's tab is not asked about the DM's monster.
  const player = useEncounterClient({ campaignId: 'c1', uid: () => 'u-player', clientId: () => 'tab-p', host, hasLease: () => true, hostSeat: () => false });
  assert.ok(!player.decisionsForMe.value.some(x => x.id === d.id));
});

test('1. the DM declines it by hand through its own send: no attack, Aria walks on', async () => {
  const { host, dmClient, applied } = table();
  const d = await provoke(host);
  const res = await dmClient.send({ type: 'DeclineOA', actorId: 'kob', decisionId: d.id });
  assert.equal(res.accepted, true, res.reasons.join('; '));
  assert.ok(applied.some(e => e.body.type === 'OADeclined'));
  assert.ok(!applied.some(e => e.body.type === 'OATaken'));
  assert.deepEqual(dmClient.decisionsForMe.value, []);
  assert.deepEqual({ x: host.state.value!.combatants.aria.pos.x, y: host.state.value!.combatants.aria.pos.y }, { x: 0, y: 3 });
});

test('1. a window the DM lets run out is the brain\'s answer (timeoutAnswer), a player\'s still defaults', async () => {
  const { host, engine } = table();
  const d = await provoke(host);
  const cmd = engine.timeoutAnswer(d, host.state.value!);
  assert.ok(cmd && (cmd.type === 'TakeOA' || cmd.type === 'DeclineOA'), `the brain answers: ${cmd?.type}`);
  assert.equal(cmd!.actorId, 'kob');
  const ariaWindow = { ...d, forId: 'aria' } as Decision;
  assert.equal(engine.timeoutAnswer(ariaWindow, host.state.value!), null, 'a hero\'s window keeps its default');
});

test('1. the host\'s own deadline hands a lapsed DM window to the brain', async () => {
  const lease = { on: false };
  const { host, applied } = table({ reactionWindowMs: 40, lease });
  const d = await provoke(host);
  lease.on = true;               // the pump arms the DM's window with the DM's reaction window
  host.pump();
  await new Promise(res => setTimeout(res, 90));
  lease.on = false;              // before the flush timer: nothing is published in a unit test
  assert.ok(!host.state.value!.pendingDecisions.some(x => x.id === d.id), 'the window closed on its own');
  const rejected = applied.filter(e => e.body.type === 'CommandRejected');
  assert.deepEqual(rejected, []);
  const answered = applied.filter(e => e.body.type === 'CommandExecuted').map(e => (e.body as { command: { type: string; actorId: string } }).command);
  assert.ok(answered.some(c => (c.type === 'TakeOA' || c.type === 'DeclineOA') && c.actorId === 'kob'), 'answered by the kobold\'s brain, not a bare ResolveDecision');
});

// ── 5. the brain toggle is an engine command ────────────────────────

test('5. "Let the engine play it" is SetController in the record; a seat cannot send it', async () => {
  const { host, engine, applied } = table();
  await untilTurn(host, 'kob');
  assert.equal(await engine.setBrain('kob', true), true);
  const exec = applied.filter(e => e.body.type === 'CommandExecuted').map(e => (e.body as { command: { type: string } }).command);
  assert.ok(exec.some(c => c.type === 'SetController'), 'the hand-off is a command the record carries');
  assert.equal(host.state.value!.combatants.kob.controller, 'brain');
  assert.equal(tableCreatureRows(host.state.value!).find(r => r.id === 'kob')?.brain, true);
  assert.equal(await engine.setBrain('kob', false), true);
  assert.equal(nextHostStep(host.state.value!).kind, 'seatTurn');
  const bySeat = host.propose({ type: 'SetController', actorId: 'aria', targetId: 'kob', controller: 'player:u-player' } as never);
  assert.equal(bySeat?.legal, false);
});

test('5. handed to the brain while its window is open: the window is not defaulted away', async () => {
  const { host, engine, applied } = table();
  const d = await provoke(host);
  assert.equal(await engine.setBrain('kob', true), true);
  assert.ok(!applied.some(e => e.body.type === 'DecisionResolved' && (e.body as { decisionId: string }).decisionId === d.id), 'still open');
  assert.equal(nextHostStep(host.state.value!).kind, 'brainDecision', 'the brain answers it now');
  assert.deepEqual(engine.dmDecisions(), [], 'and it is off the DM\'s banner');
});

// ── 6. a creature handed to a player ────────────────────────────────

test('6. an ally token the DM handed to a player is seated player:<uid>; the DM\'s own or an unowned one is the brain\'s', () => {
  assert.equal(allyControllerFor({ ownerId: 'u-player' }, 'u-dm'), 'player:u-player');
  assert.equal(allyControllerFor({ ownerId: 'u-dm' }, 'u-dm'), 'brain');
  assert.equal(allyControllerFor({}, 'u-dm'), 'brain');
  const handed = table({ allyOwner: 'u-player' });
  assert.equal(handed.host.state.value!.combatants.guard.controller, 'player:u-player');
  assert.equal(handed.host.state.value!.combatants.guard.side, 'party');
  const dms = table({ allyOwner: 'u-dm' });
  assert.equal(dms.host.state.value!.combatants.guard.controller, 'brain');
  assert.ok(!tableCreatureRows(handed.host.state.value!).some(r => r.id === 'guard'), 'not on the DM\'s creature list');
});

test('6. the player\'s seat plays it: one of its combatants, the one it acts as on its turn, its cards on the strip', async () => {
  const { host } = table({ allyOwner: 'u-player' });
  const player = useEncounterClient({
    campaignId: 'c1', uid: () => 'u-player', clientId: () => 'tab-p', host, hasLease: () => true, hostSeat: () => false,
    preferredId: () => 'guard',
  });
  assert.deepEqual(player.myCombatants.value.map(c => c.id).sort(), ['aria', 'guard']);
  assert.equal(player.me.value?.id, 'guard', 'the seat may act as its creature');
  assert.ok(isSeatCreature(player.me.value!));
  const groups = seatCreatureBarGroups(player.view.value!, player.myCombatantIds.value);
  assert.deepEqual(groups.map(g => g.combatantId), ['guard']);
  assert.ok(groups[0].powers.some(p => p.name === 'Spear'), 'its stat-block card');
  await untilTurn(host, 'guard');
  assert.equal(player.isMyTurn.value, true);
  assert.deepEqual(nextHostStep(host.state.value!), { kind: 'seatTurn', actorId: 'guard', controller: 'player:u-player' });
  // The seat's own move for it is accepted by the host's seat rule (a player:<uid> creature is that uid's).
  const moved = await player.send({ type: 'Move', actorId: 'guard', path: [{ x: 6, y: 5 }], mode: 'walk' });
  assert.equal(moved.accepted, true, moved.reasons.join('; '));
});

// ── 2. area cards placed on the map ─────────────────────────────────

test('2. the kobold\'s area burst is a template card; the placed burst becomes the engine command the engine takes', async () => {
  const { host } = table();
  await untilTurn(host, 'kob');
  const s = host.state.value!;
  const row = dmViewRow(s, 'kob')!;
  const burst = row.powers!.find(p => p.name === 'Fire Burst')!;
  const spear = row.powers!.find(p => p.name === 'Spear')!;
  assert.equal(isTemplateCard(burst), true);
  assert.equal(isTemplateCard(spear), false);
  // A burst 1 centred on Aria (1,1): the nine squares around her.
  const cells = [] as Array<{ x: number; y: number }>;
  for (let y = 0; y <= 2; y++) for (let x = 0; x <= 2; x++) cells.push({ x, y });
  assert.deepEqual(templateOrigin('areaBurst', { cells, wallCells: [], anchor: null, selectedIds: [] }), { x: 1, y: 1 });
  const out = dmTemplateCommand(s, 'kob', burst.id, { cells, wallCells: [], anchor: null, selectedIds: [] });
  assert.ok('command' in out, 'refusal' in out ? out.refusal : '');
  if (!('command' in out)) return;
  assert.equal(out.command.type, 'Attack');
  const leg = propose(s, out.command);
  assert.equal(leg.legal, true, leg.reasons.join('; '));
  const res = await host.dispatch(out.command);
  assert.equal(res.legality.legal, true);
});

test('2. nothing placed: the confirm says so instead of sending', () => {
  const { host } = table();
  const s = host.state.value!;
  const burst = dmViewRow(s, 'kob')!.powers!.find(p => p.name === 'Fire Burst')!;
  const out = dmTemplateCommand(s, 'kob', burst.id, { cells: [], wallCells: [], anchor: null, selectedIds: [] });
  assert.ok('refusal' in out && /Place the template/.test(out.refusal));
});

// ── 3 + 4: VttPage wiring (source pins; the click-through is scripts/check-table-engine-dm-1105.mjs) ──

const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');

test('3. the drag preview measures the DM\'s monster, not only the hero', () => {
  assert.match(vtt, /function provingDragPreviewNow\(token: MapToken\): void \{\n[^\n]*\n\s*const me = provingDragMover\(token\);/);
  assert.match(vtt, /return tableEngine\.dmRunsToken\(token\.id\) \? tableHostRow\(token\.id\) : null;/);
  assert.match(vtt, /for \(const c of provingEnemyCells\(token\)\) blocked\.add\(c\);\n\s*const res = measurePath\(from, to/);
});

test('4. the DM keeps Plan, Encounter and Tokens during a table run; a delve and a table\'s players keep the slim set', () => {
  assert.match(vtt, /const delvePanelSet = computed\(\(\) => isDelve\.value \|\| \(isProving\.value && !isDm\.value\)\);/);
  // Update 2 (A1, A3): the same two sets, as the top bar's tabs (`panelTabDefs`) and the phone's bar (`mobileTabDefs`).
  assert.match(vtt, /const ids: PanelId\[\] = delvePanelSet\.value\n\s*\? \['party', 'initiative', 'powercards', 'dice', 'chat', 'log'\]\n\s*: isDm\.value\n\s*\? \['plan', 'encounter', 'party'/);
  assert.match(vtt, /isPanelOpen\('tokens'\) && !delvePanelSet/);
  // 0.8.365 (lane F): the delve's phone bar follows the campaign table's order (Turns, Vitals, Chat, Log; More: Party, Dice, Decks).
  assert.match(vtt, /if \(delvePanelSet\.value\) return \[turns, \.\.\.\(seatHasVitals\.value \? \[\{ id: 'vitals', label: 'Vitals', icon: 'vitals' \}\] : \[\]\), chat, log, party, dice, cards\];/);
});

test('2. the targeting confirm routes a DM placement to the host, and the template is aimed from the monster', () => {
  assert.match(vtt, /if \(tableDmTemplate\.value\) \{ await tableConfirmDmTemplate\(placed\); return; \}\n\s*await provingConfirmTemplate\(placed\);/);
  assert.match(vtt, /const attacker =\n\s*tableTemplateAttacker\(\)\n\s*\?\? selectedCharacterToken\(\)/);
  assert.match(vtt, /@place-template="tableStartDmTemplate"/);
});
