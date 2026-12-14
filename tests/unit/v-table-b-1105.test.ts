/**
 * 0.8.351 (V-TABLE-B, owed item 22): "Run with the engine" at a campaign table, part two.
 *   1. every floor seated (plan decision 26): the other floors' creatures are seated away; the DM's floor switch and a
 *      token reaching the fight's floor are engine commands (useTableFloors `floorCommands`);
 *   2. co-hosts (decision 21): any DM of the campaign hosts — the client gate;
 *   3. every table condition carried in (tableConditions.ts) and back out at End;
 *   4. the strip's maxima and the engine's (savedVitals.ts);
 *   6. the source hooks in VttPage (feed names, per-seat explored, the DM's fog push, Tokens-panel HP).
 *
 * Run: node --import tsx --test tests/unit/v-table-b-1105.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEncounter, execute } from '../../packages/shared/src/combat/engine.ts';
import { seededRng } from '../../packages/shared/src/combat/rng.ts';
import { view } from '../../packages/shared/src/combat/view.ts';
import type { Monster, MonsterPower } from '../../packages/shared/src/monsterTypes.ts';
import type { Command, EncounterState } from '../../packages/shared/src/combat/types.ts';
import { pc } from '../../packages/shared/tests/combat/harness.ts';
import {
  tableBattlefield, tableEncounterSetup, tableTokenWriteBack, tableWriteBack, type TableMapSnapshot, type TableTokenLike,
} from '../../packages/client/src/proving/tableSetup.ts';
import { carryConditions, carryKindOf, tableCarryCommands, PLAIN_CONDITIONS } from '../../packages/client/src/proving/tableConditions.ts';
import { floorCommands } from '../../packages/client/src/composables/useTableFloors.ts';
import { savedVitals, stripMaxima, stripMaximaFromLive, withSavedVitals } from '../../packages/client/src/proving/savedVitals.ts';
import { CONDITIONS_4E } from '../../packages/client/src/data/conditions4e.ts';

function kobold(hp = 27): Monster {
  return {
    id: 'mm-kobold', name: 'Kobold', level: 1, role: 'skirmisher', groupRole: 'standard', origin: 'natural', type: 'humanoid',
    size: 'small', keywords: [], abilities: { str: 8, con: 11, dex: 16, int: 6, wis: 10, cha: 6 },
    hp, bloodiedValue: Math.floor(hp / 2), ac: 15, fortitude: 11, reflex: 14, will: 13, speed: 6, speedModifiers: [],
    initiative: 5, actionPoints: 0, savingThrows: 0, resistances: [], immunities: [], vulnerabilities: [], perception: 0,
    senses: [], languages: [], skills: {}, equipment: [], alignment: 'evil', xp: 100, tags: [], createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: [{ id: 'p1', name: 'Spear', actionType: 'standard', usage: 'at-will', keywords: ['weapon'], sortOrder: 0, basic: true,
      range: 'Melee 1', attackType: 'melee', attackBonus: 6, defense: 'AC', hitDamage: '1d8 damage', targets: 'One creature' }] as unknown as MonsterPower[],
    traits: [],
  } as unknown as Monster;
}
const map = (): TableMapSnapshot => ({ width: 12, height: 10, cellSize: 64, tiles: {}, walls: [], doors: [], terrainMarkers: [] });
const mon = (id: string, x: number, y: number, extra: Partial<TableTokenLike> & { floor?: number } = {}) =>
  ({ id, name: extra.name ?? `Kobold ${id}`, x, y, size: 'small', monsterData: JSON.stringify(kobold()), currentHp: 27, maxHp: 27, ownerId: 'u-dm', ...extra });

function start(setup: ReturnType<typeof tableEncounterSetup>['setup']): EncounterState {
  return execute(createEncounter(setup), { type: 'StartEncounter', actorId: 'host' }, seededRng(1)).state;
}
function run(s: EncounterState, cmds: Command[]): EncounterState {
  for (const c of cmds) {
    const r = execute(s, c, seededRng(3));
    assert.equal(r.legality.legal, true, `${c.type}: ${JSON.stringify(r.legality.reasons)}`);
    s = r.state;
  }
  return s;
}

// ── 1. Floors ────────────────────────────────────────────────────────────────────────

test('Start seats every floor: the other floors\' monsters (and a hero) are away, on the battlefield of the active floor', () => {
  const res = tableEncounterSetup({
    map: map(), tokens: [mon('m1', 3, 2)], heroes: [pc('h', { pos: { x: 1, y: 1, elev: 0 } }), pc('h2', { pos: { x: 6, y: 6, elev: 0 }, away: 1 })],
    seed: 2, reactionWindowMs: 0, hostUid: 'u-dm', floor: 0, awayTokens: [mon('m2', 5, 5, { floor: 1 })],
  });
  assert.equal(res.setup.battlefield.floor, 0);
  assert.deepEqual(res.enemyIds.sort(), ['m1', 'm2']);
  const s = start(res.setup);
  assert.equal(s.combatants.m2.status.away, 1);
  assert.equal(s.combatants.h2.status.away, 1);
  assert.deepEqual(view(s, 'party').combatants.map(c => c.id).sort(), ['h', 'm1'], 'only this floor is on the board');
});

test('floorCommands: the DM shows another floor → one SwitchFloor (its creatures arrive, the rest go away)', () => {
  const res = tableEncounterSetup({
    map: map(), tokens: [mon('m1', 3, 2)], heroes: [pc('h', { pos: { x: 1, y: 1, elev: 0 } })],
    seed: 2, reactionWindowMs: 0, hostUid: 'u-dm', floor: 0, awayTokens: [mon('m2', 5, 5, { floor: 1 })],
  });
  let s = start(res.setup);
  // The hero's token is carried up to floor 1 with the DM's switch; the kobold m1 stays on floor 0.
  const tokens = [{ id: 'h', x: 4, y: 4, floor: 1 }, { id: 'm1', x: 3, y: 2, floor: 0 }, { id: 'm2', x: 5, y: 5, floor: 1 }];
  const cmds = floorCommands(s, 1, tokens, () => tableBattlefield(map(), 1));
  assert.equal(cmds.length, 1);
  const sw = cmds[0] as Extract<Command, { type: 'SwitchFloor' }>;
  assert.equal(sw.type, 'SwitchFloor');
  assert.deepEqual(sw.arrive.map(a => a.id).sort(), ['h', 'm2']);
  assert.deepEqual(sw.away, ['m1']);
  s = run(s, cmds);
  assert.equal(s.battlefield.floor, 1);
  assert.deepEqual([s.combatants.h.pos.x, s.combatants.h.pos.y], [4, 4]);
  assert.equal(s.combatants.m1.status.away, 0);
  assert.deepEqual(floorCommands(s, 1, tokens, () => tableBattlefield(map(), 1)), [], 'agreed: nothing more to send');
});

test('floorCommands: a token brought to the fight\'s floor arrives; one taken off it goes away', () => {
  const res = tableEncounterSetup({
    map: map(), tokens: [mon('m1', 3, 2)], heroes: [pc('h', { pos: { x: 1, y: 1, elev: 0 } })],
    seed: 2, reactionWindowMs: 0, hostUid: 'u-dm', floor: 0, awayTokens: [mon('m2', 5, 5, { floor: 1 })],
  });
  let s = start(res.setup);
  const cmds = floorCommands(s, 0, [{ id: 'h', x: 1, y: 1, floor: 0 }, { id: 'm1', x: 3, y: 2, floor: 2 }, { id: 'm2', x: 7, y: 7, floor: 0 }], () => tableBattlefield(map(), 0));
  assert.deepEqual(cmds.map(c => `${c.type}:${(c as { targetId: string }).targetId}:${(c as { away: number | null }).away}`).sort(), ['SetAway:m1:2', 'SetAway:m2:null']);
  s = run(s, cmds);
  assert.equal(s.combatants.m2.status.away, null);
  assert.deepEqual([s.combatants.m2.pos.x, s.combatants.m2.pos.y], [7, 7]);
  assert.ok(s.order.includes('m2'), 'it rolled initiative on arrival');
  assert.equal(s.combatants.m1.status.away, 2);
});

test('floorCommands: the DM looks at a floor none of the fight stands on — nothing is sent, the fight stays', () => {
  const res = tableEncounterSetup({
    map: map(), tokens: [mon('m1', 3, 2)], heroes: [pc('h', { pos: { x: 1, y: 1, elev: 0 } })], seed: 2, reactionWindowMs: 0, hostUid: 'u-dm', floor: 0,
  });
  const s = start(res.setup);
  assert.deepEqual(floorCommands(s, 3, [{ id: 'h', x: 1, y: 1, floor: 0 }, { id: 'm1', x: 3, y: 2, floor: 0 }], () => tableBattlefield(map(), 3)), []);
});

test('End writes back to an away creature\'s token too (its numbers kept while it waited)', () => {
  const res = tableEncounterSetup({
    map: map(), tokens: [mon('m1', 3, 2)], heroes: [pc('h', { pos: { x: 1, y: 1, elev: 0 } })],
    seed: 2, reactionWindowMs: 0, hostUid: 'u-dm', floor: 0, awayTokens: [mon('m2', 5, 5, { floor: 1, currentHp: 12 })],
  });
  const s = start(res.setup);
  assert.equal(tableTokenWriteBack(s.combatants.m2).currentHp, 12);
});

test('the table hooks: all floors, the floor switch watcher, the away list, co-host gate (source pins)', () => {
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vtt, /allTokens: \(\) => store\.tokens,\s+activeFloor: \(\) => store\.currentFloor,/);
  assert.match(vtt, /const tableFloors = useTableFloors\(\{/);
  assert.match(vtt, /:floors="tableFloors" :away-note="tableAwayNote"/);
  assert.match(vtt, /canHost: \(\) => isDm\.value,/);
  assert.match(vtt, /const isProvingHost = computed\(\(\) => isProving\.value && isDm\.value\);/);
  const mirrors = readFileSync('packages/client/src/composables/useEngineMirrors.ts', 'utf8');
  assert.match(mirrors, /if \(c\.status\.away != null\) \{ lastPatch\.delete\(id\); tokenSig\.delete\(id\); continue; \}/);
  const panel = readFileSync('packages/client/src/components/vtt/TableEnginePanel.vue', 'utf8');
  assert.match(panel, /data-testid="table-engine-away"/);
});

// ── 2. Co-hosts ──────────────────────────────────────────────────────────────────────

test('co-hosts: the readiness gate asks for a DM, not the owner', () => {
  const src = readFileSync('packages/client/src/composables/useTableEngine.ts', 'utf8');
  assert.match(src, /const canHost = \(\): boolean => deps\.canHost\?\.\(\) \?\? deps\.isOwner\(\);/);
  assert.match(src, /if \(!canHost\(\)\) reasons\.push\('Only a DM of this campaign can start a fight the table runs\.'\);/);
  assert.doesNotMatch(src, /co-DMs watch\)/);
  const rules = readFileSync('firestore.rules', 'utf8');
  assert.match(rules, /\|\| \(isDMorCoDM\(\) && writesTableEngineOnly\(\)\);/);
});

// ── 3. Conditions ────────────────────────────────────────────────────────────────────

test('every table condition id has a carry rule; the nine plain ones are the engine\'s', () => {
  for (const id of PLAIN_CONDITIONS) assert.equal(carryKindOf(id), 'engine', id);
  const kinds = Object.keys(CONDITIONS_4E).map(id => `${id}:${carryKindOf(id)}`);
  assert.ok(kinds.includes('marked:sourced') && kinds.includes('quarry:sourced') && kinds.includes('dominated:sourced'));
  assert.ok(kinds.includes('bloodied:derived') && kinds.includes('dying:derived'));
  assert.ok(kinds.includes('grabbed:noted') && kinds.includes('flying:noted') && kinds.includes('hidden:noted'));
  assert.ok(kinds.includes('partialConcealment:engine') && kinds.includes('helpless:engine') && kinds.includes('insubstantial:engine'));
});

test('a monster token\'s conditions ride in: engine ones applied, a mark from its marker, the rest as NOTED chips the seat sees', () => {
  const res = tableEncounterSetup({
    map: map(), tokens: [mon('m1', 2, 1, { name: 'Gnoll', markedBy: 'Aria',
      activeConditions: [
        { conditionId: 'slowed', duration: { type: 'saveEnds' }, source: 'DM' },
        { conditionId: 'partialConcealment', duration: { type: 'encounter' }, source: 'DM' },
        { conditionId: 'grabbed', duration: { type: 'encounter' }, source: 'DM' },
        { conditionId: 'flying', duration: { type: 'encounter' }, source: 'DM' },
        { conditionId: 'bloodied', duration: { type: 'encounter' }, source: 'DM' },
      ] } as never)],
    heroes: [pc('h', { name: 'Aria', pos: { x: 1, y: 1, elev: 0 } })], seed: 2, reactionWindowMs: 0, hostUid: 'u-dm',
  });
  const carried = tableCarryCommands(res.setup.combatants, [{ id: 'h', token: { id: 'h', name: 'Aria' }, live: null }], [
    { id: 'm1', name: 'Gnoll', markedBy: 'Aria', activeConditions: [
      { conditionId: 'slowed', duration: { type: 'saveEnds' } }, { conditionId: 'partialConcealment', duration: { type: 'encounter' } },
      { conditionId: 'grabbed' }, { conditionId: 'flying' }, { conditionId: 'bloodied' },
    ], ongoingDamage: [{ amount: 5, type: 'fire' }] },
  ]);
  let s = start(res.setup);
  s = run(s, carried.commands);
  const g = s.combatants.m1;
  const kinds = g.conditions.map(c => `${c.kind}:${c.duration.kind}`).sort();
  assert.ok(kinds.includes('slowed:saveEnds'));
  assert.ok(kinds.includes('concealed:untilEndOfEncounter'));
  assert.ok(kinds.includes('ongoing:saveEnds'));
  assert.equal(g.marks.markedBy, 'h', 'Aria\'s mark, from Aria');
  const chips = g.conditions.filter(c => c.kind === 'custom').map(c => c.data?.tableCarry).sort();
  assert.deepEqual(chips, ['flying', 'grabbed'], 'NOTED, not applied (no grabber hold, no fly speed)');
  assert.ok(!g.conditions.some(c => c.kind === 'grabbed' || c.kind === 'flying'));
  assert.equal(carried.noted.length, 2);
  // The party (a player) sees the chips on the creature, in words.
  const row = view(s, 'party').combatants.find(c => c.id === 'm1')!;
  assert.ok(row.conditions.some(c => /Grabbed \(noted from the table\)/.test(c.label)), JSON.stringify(row.conditions.map(c => c.label)));
  // End (0.8.366, fix lane F1): what has no set end goes back to the token (the NOTED grabbed and flying); the save-ends
  // slowed and ongoing fire, the encounter-long concealment and Aria's mark end with the fight, and the token's mark is cleared.
  const back = tableTokenWriteBack(s.combatants.m1);
  assert.deepEqual(back.activeConditions?.map(c => c.conditionId).sort(), ['flying', 'grabbed']);
  assert.deepEqual(back.statusEffects.sort(), ['flying', 'grabbed']);
  assert.equal(back.markedBy, null);
  assert.deepEqual(back.ongoingDamage, []);
});

test('a mark whose marker is not in the fight, and a hero\'s sheet conditions with their clocks', () => {
  const r = carryConditions({ targetId: 'm', conditions: [{ conditionId: 'marked', markerName: 'Somebody Else' }], idOfName: () => null });
  assert.equal(r.noted[0]?.conditionId, 'marked');
  assert.match(r.noted[0]?.why ?? '', /Somebody Else is not in the fight/);
  const res = tableEncounterSetup({ map: map(), tokens: [mon('m1', 5, 5)], heroes: [pc('h', { pos: { x: 1, y: 1, elev: 0 }, characterId: 'c-h' } as never)], seed: 2, reactionWindowMs: 0 });
  const carried = tableCarryCommands(res.setup.combatants, [{ id: 'h', token: { id: 'h', name: 'h' },
    live: { conditions: ['dazed', 'weakened', 'mounted', 'bloodied'], saveEnds: ['dazed'], conditionDurations: { weakened: 'endOfMyNextTurn', mounted: 'encounter' } } }], []);
  let s = start(res.setup);
  s = run(s, carried.commands);
  const kinds = s.combatants.h.conditions.map(c => (c.kind === 'custom' ? `custom:${c.data?.tableCarry}` : c.kind) + ':' + c.duration.kind).sort();
  assert.ok(kinds.includes('dazed:saveEnds'));
  assert.ok(kinds.some(k => k.startsWith('weakened:untilEndOf')), kinds.join());
  assert.ok(kinds.includes('custom:mounted:untilEndOfEncounter'));
  // End (0.8.366, fix lane F1): the save-ends dazed, the encounter-long mounted and the end-of-turn weakened all end with the
  // fight; the sheet keeps nothing timed.
  const patch = tableWriteBack(s.combatants.h, null) as { conditions: string[]; saveEnds: string[]; conditionDurations: Record<string, string> };
  assert.deepEqual(patch.conditions.sort(), []);
  assert.deepEqual(patch.saveEnds, []);
  assert.deepEqual(patch.conditionDurations, {});
});

// ── 4. Saved maxima ──────────────────────────────────────────────────────────────────

test('savedVitals: the stamp first, the live doc second, the strip\'s constants only with neither', () => {
  assert.deepEqual(savedVitals({ maxHp: 31, surgesPerDay: 9 }, { maxHp: 29, maxSurges: 11 }).source, 'cachedStats');
  assert.deepEqual(savedVitals(undefined, { maxHp: 29, maxSurges: 11 }), { maxHp: 29, surgesPerDay: 11, surgeValue: null, source: 'live' });
  assert.deepEqual(stripMaxima(undefined), { maxHp: 30, surgesPerDay: 8, fallback: true });
  assert.equal(stripMaximaFromLive({ maxHp: 29, maxSurges: 11 }, false), null, 'a stamped strip keeps its numbers outside a run');
  assert.deepEqual(stripMaximaFromLive({ maxHp: 29, maxSurges: 11, engine: true }, false), { maxHp: 29, surgesPerDay: 11 });
  const { setup, note } = withSavedVitals(pc('h', { maxHp: 29, surges: 11, hp: 29 } as never), savedVitals({ maxHp: 31, surgesPerDay: 9 }, null));
  assert.deepEqual([setup.maxHp, setup.surges], [31, 9]);
  assert.match(note ?? '', /derived 29/);
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vtt, /const maxima = stripMaxima\(cached,/);
  assert.match(vtt, /const liveMax = stripMaximaFromLive\(s as LiveMaxima, stripMaxFellBack\);/);
});

// ── 6. What a seat reads; per-seat explored; the DM's fog brush; Tokens-panel HP; F-MISC's two gaps ─────────────────

test('a seat-hidden creature is unnamed in the log entries and log lines this seat reads (the DM reads them whole)', async () => {
  const { maskSeatCombatEntry, maskSeatText, seatHiddenNames, SEAT_UNSEEN_NAME } = await import('../../packages/client/src/utils/seatVisibility.ts');
  const v = { combatants: [{ id: 'kA', name: 'Kobold A' }, { id: 'kAr', name: 'Kobold Archer' }, { id: 'h', name: 'Kael' }] } as never;
  const names = seatHiddenNames(v, new Set(['kA']));
  assert.deepEqual(names, ['Kobold A']);
  // Hidden from the whole side: the view does not place it; the token's name is used.
  assert.deepEqual(seatHiddenNames({ combatants: [] } as never, new Set(['kA']), (id) => (id === 'kA' ? 'Kobold A' : null)), ['Kobold A']);
  const entry = { kind: 'power', ts: 1, createdBy: 'x', actor: { name: 'Kobold A', tokenId: 'kA', side: 'enemy' as const },
    targets: [{ name: 'Kael', tokenId: 'h' }], note: 'Kobold A flanks Kael beside Kobold Archer.' };
  const m = maskSeatCombatEntry(entry, new Set(['kA']), names);
  assert.equal(m.actor.name, SEAT_UNSEEN_NAME);
  assert.equal(m.actor.tokenId, null);
  assert.equal(m.targets?.[0].name, 'Kael');
  assert.equal(m.note, 'An unseen creature flanks Kael beside Kobold Archer.', 'whole names only: Kobold Archer stays');
  assert.equal(maskSeatCombatEntry(entry, new Set(), []), entry, 'the DM: untouched');
  assert.equal(maskSeatText('Spotted: Kobold A.', names), 'Spotted: an unseen creature.');
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vtt, /const nameOf = \(id: string \| null \| undefined\): string => provingFeedName\(v, id\);/);
  assert.match(vtt, /if \(id && seatKeepsFromMe\(id\)\) return SEAT_UNSEEN_NAME;/);
  assert.match(vtt, /if \(seatKeepsFromMe\(id\)\) return SEAT_UNSEEN_NAME;/, 'the decision banner too');
  assert.match(vtt, /:entries="seatLogEntries"/);
  assert.match(vtt, /:combat-entries="seatCombatEntries"/);
  // 0.8.353 (V-SIGHT-SEAT2): the unnamed list (kept ∪ never in the seat's own sight), still guarded.
  assert.match(vtt, /function seatKeepsFromMe\(id: string\): boolean \{\s+(\/\/[^\n]*\n\s+)?try \{ return provingSeatUnnamedIds\.value\.has\(id\); \} catch \{ return false; \}/, 'no setup TDZ');
});

test('the feed arms keep calling nameOf (the delve-feed tests evaluate the arms; the seat rule lives outside them)', () => {
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  const arms = vtt.slice(vtt.indexOf("case 'AttackResolved': {"), vtt.indexOf("case 'Seen':"));
  assert.doesNotMatch(arms, /provingSeatHiddenIds|seatKeepsFromMe/);
});

test('per-seat explored squares: the doc shape; Start / End clear them; the rule exists', async () => {
  const { encodeCells, decodeCells } = await import('../../packages/client/src/composables/useSeatExplored.ts');
  assert.equal(encodeCells(['1,2', '3,4']), '1,2;3,4');
  assert.deepEqual(decodeCells('1,2;3,4;;junk'), ['1,2', '3,4']);
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vtt, /const seatExplored = useSeatExplored\(\{[\s\S]{0,300}active: \(\) => engineTableFog\.value && !isDm\.value,/);
  const host = readFileSync('packages/client/src/composables/useTableEngine.ts', 'utf8');
  assert.match(host, /collection\(db, 'campaigns', campaignId, 'seatFog'\)/);
  const rules = readFileSync('firestore.rules', 'utf8');
  assert.match(rules, /match \/seatFog\/\{uid\}/);
});

test('the DM\'s reveal / hide during a run writes reveals only; a fog doc adds to a seat\'s trail instead of replacing it', () => {
  const fog = readFileSync('packages/client/src/composables/useFogSync.ts', 'utf8');
  // 0.8.353 (T-FOG): a delve's doc only adds too (`exploredOnlyGrows`) — the same add-not-replace branch.
  assert.match(fog, /if \(opts\?\.seatOwnsExplored\?\.\(\)( \|\| opts\?\.exploredOnlyGrows\?\.\(\))?\) \{ for \(const c of data\.exploredCells\) store\.exploredCells\.add\(c\); \}/);
  // 0.8.353 (V-SIGHT-SEAT2): the merge write also carries the brush action as a delta (`seatBrush`), never exploredCells.
  assert.match(fog, /await setDoc\(fogDocRef\(\), \{ revealedCells: \[\.\.\.store\.fogRevealed\], fogMode: store\.fogMode, mapId: currentMapId, \.\.\.\(seatBrush \? \{ seatBrush \} : \{\}\), updatedAt: serverTimestamp\(\) \}, \{ merge: true \}\);/);
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vtt, /seatOwnsExplored: \(\) => isEngineTable\.value,/);
});

test('Tokens-panel HP during an engine run is the engine\'s SetHp on the hosting tab', () => {
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vtt, /function updateTokenHp\(tokenId: string, hp: number\): void \{\s+if \(tableEngineHpEdit\(tokenId, hp\)\) return;/);
  assert.match(vtt, /if \(!engineHost\.state\.value\?\.combatants\[tokenId\]\) return false;\s+void tableEngine\.setHp\(tokenId, hp\);/);
});

test('F-MISC gap (a): the DM\'s Attack / Damage misc ride a monster\'s attack from the engine panel into the engine\'s roll', async () => {
  const { withMiscOptions } = await import('../../packages/client/src/components/proving/miscUi.ts');
  const res = tableEncounterSetup({ map: map(), tokens: [mon('m1', 2, 1)], heroes: [pc('h', { pos: { x: 1, y: 1, elev: 0 } })], seed: 2, reactionWindowMs: 0, hostUid: 'u-dm' });
  let s = start(res.setup);
  for (let i = 0; i < 4 && s.order[s.turnIndex] !== 'm1'; i++) s = execute(s, { type: 'EndTurn', actorId: s.order[s.turnIndex] }, seededRng(1)).state;
  const spear = s.combatants.m1.powers[0].def.id;
  const cmd = withMiscOptions({ type: 'Attack', actorId: 'm1', powerId: spear, targetIds: ['h'] }, 3, 2) as Extract<Command, { type: 'Attack' }>;
  assert.deepEqual(cmd.options, { miscAttack: 3, miscDamage: 2 });
  assert.deepEqual(withMiscOptions({ type: 'EndTurn', actorId: 'm1' }, 3, 2), { type: 'EndTurn', actorId: 'm1' });
  const r = execute(s, cmd, seededRng(5));
  assert.equal(r.legality.legal, true, JSON.stringify(r.legality.reasons));
  const resolved = r.events.find(e => e.body.type === 'AttackResolved')!.body as { terms: Array<{ label: string; value: number }> };
  assert.ok(resolved.terms.some(t => t.label === 'by hand' && t.value === 3), JSON.stringify(resolved.terms));
  const panel = readFileSync('packages/client/src/components/vtt/TableEnginePanel.vue', 'utf8');
  assert.match(panel, /const ok = await e\.dmSend\(withMiscOptions\(cmd, miscAtk\.value, miscDmg\.value\)\);/);
  assert.match(panel, /<MiscRollFields v-if="openIsAttack" v-model:attack="miscAtk" v-model:damage="miscDmg"/);
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vtt, /tableEngine\.dmSend\(withMiscOptions\(res\.command, miscAttack\.value, miscDamage\.value\)\)\) resetMisc\(\);/);
});

test('F-MISC gap (b): the phone\'s collapsed hero strip carries the "± misc" defense editor', () => {
  const eap = readFileSync('packages/client/src/components/proving/EngineActorPanel.vue', 'utf8');
  const strip = eap.slice(eap.indexOf('<div v-if="collapsed" class="eap-strip-row">'), eap.indexOf('<template v-else>'));
  assert.match(strip, /data-testid="eap-strip-misc-defense"[\s\S]*@click="emit\('misc-defense'\)"/);
  assert.match(eap, /\.eap-strip-misc \{ flex: 0 0 auto; min-width: 44px; min-height: 40px; \}/, 'a thumb-sized target');
});
