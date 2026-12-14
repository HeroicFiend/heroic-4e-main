/**
 * 0.8.366 fix lane F1 — what the verifier still found wrong in a fight the table runs at a campaign table.
 *
 *  1. Clocks: with the campaign's Turn Timer off no clock answers for a person (utils/tableAuthority `decisionsWait`),
 *     the host arms no deadline even for a seat that sent its own pace, and the DM can answer a player's open window.
 *  2. The duration the DM picks goes into the fight (proving/tableEngineEdits `conditionEdit`).
 *  3. End ends what the end of an encounter ends, on both paths (tableConditions `outlasts`, conditionTiming
 *     `endsWithTheFight`); the token's badges and mark are cleared.
 *  4. Fly for a creature with no fly speed, at a table: a move at its speed, never a double move.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createEncounter, execute, propose } from '../../packages/shared/src/combat/engine.ts';
import { seededRng } from '../../packages/shared/src/combat/rng.ts';
import type { Monster, MonsterPower } from '../../packages/shared/src/monsterTypes.ts';
import type { Command, Decision, EncounterState } from '../../packages/shared/src/combat/types.ts';
import { pc } from '../../packages/shared/tests/combat/harness.ts';
import { tableEncounterSetup, tableTokenWriteBack, tableWriteBack, type TableMapSnapshot, type TableTokenLike } from '../../packages/client/src/proving/tableSetup.ts';
import { conditionEdit } from '../../packages/client/src/proving/tableEngineEdits.ts';
import { decisionsWait, decisionWindowMs, idleBackstopSeconds } from '../../packages/client/src/utils/tableAuthority.ts';
import { endsWithTheFight, liveEndsWithTheFight } from '../../packages/client/src/utils/conditionTiming.ts';
import { useEncounterHost } from '../../packages/client/src/composables/useEncounterHost.ts';

function kobold(): Monster {
  return {
    id: 'mm-kobold', name: 'Kobold', level: 1, role: 'skirmisher', groupRole: 'standard', origin: 'natural', type: 'humanoid',
    size: 'small', keywords: [], abilities: { str: 8, con: 11, dex: 16, int: 6, wis: 10, cha: 6 },
    hp: 27, bloodiedValue: 13, ac: 15, fortitude: 11, reflex: 14, will: 13, speed: 6, speedModifiers: [],
    initiative: 5, actionPoints: 0, savingThrows: 0, resistances: [], immunities: [], vulnerabilities: [], perception: 0,
    senses: [], languages: [], skills: {}, equipment: [], alignment: 'evil', xp: 100, tags: [], createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: [{ id: 'p1', name: 'Spear', actionType: 'standard', usage: 'at-will', keywords: ['weapon'], sortOrder: 0, basic: true,
      range: 'Melee 1', attackType: 'melee', attackBonus: 6, defense: 'AC', hitDamage: '1d8 damage', targets: 'One creature' }] as unknown as MonsterPower[],
    traits: [],
  } as unknown as Monster;
}
const map = (): TableMapSnapshot => ({ width: 14, height: 10, cellSize: 64, tiles: {}, walls: [], doors: [], terrainMarkers: [] });
const mon = (id: string, x: number, y: number, extra: Partial<TableTokenLike> = {}) =>
  ({ id, name: extra.name ?? `Kobold ${id}`, x, y, size: 'small', monsterData: JSON.stringify(kobold()), currentHp: 27, maxHp: 27, ownerId: 'u-dm', ...extra });

function fight(): EncounterState {
  const res = tableEncounterSetup({
    map: map(), tokens: [mon('m1', 8, 2), mon('m2', 8, 6)], heroes: [pc('h', { name: 'Mira', pos: { x: 1, y: 1, elev: 0 }, characterId: 'c-h' } as never)],
    seed: 2, reactionWindowMs: 0, hostUid: 'u-dm',
  });
  return execute(createEncounter(res.setup), { type: 'StartEncounter', actorId: 'host' }, seededRng(1)).state;
}
function run(s: EncounterState, cmds: Command[]): EncounterState {
  for (const c of cmds) {
    const r = execute(s, c, seededRng(3));
    assert.equal(r.legality.legal, true, `${c.type}: ${JSON.stringify(r.legality.reasons)}`);
    s = r.state;
  }
  return s;
}
const turnOf = (s: EncounterState, id: string): EncounterState => ({ ...s, turnIndex: s.order.indexOf(id) });

// ── 1. Clocks ─────────────────────────────────────────────────────────────────────────────────────────────────────────

test('one rule for every clock that answers for a person: a campaign table with no Turn Timer has none', () => {
  assert.equal(decisionsWait({ isDelve: false, timerSeconds: null }), true);
  assert.equal(decisionsWait({ isDelve: false, timerSeconds: 0 }), true);
  assert.equal(decisionsWait({ isDelve: false, timerSeconds: 90 }), false, 'the DM chose a table that moves on');
  assert.equal(decisionsWait({ isDelve: true, timerSeconds: null }), false, 'a delve keeps its pace');
  assert.equal(decisionWindowMs({ isDelve: false, timerSeconds: null, paceMs: 11_000 }), 0);
  assert.equal(decisionWindowMs({ isDelve: false, timerSeconds: 60, paceMs: 11_000 }), 11_000);
  assert.equal(decisionWindowMs({ isDelve: true, timerSeconds: null, paceMs: 8_000 }), 8_000);
  // The same rule as lane A's idle backstop.
  assert.equal(idleBackstopSeconds({ members: 4, timerSeconds: null, isDelve: false, delveBackstop: 600 }), null);
});

test('the host arms no deadline when the table waits — not the DM\'s, not a seat\'s own pace, not a rest prompt', () => {
  let wait = true;
  const host = useEncounterHost({
    campaignId: 'c1', uid: () => 'u1', clientId: () => 'tab-1', hasLease: () => true,
    holdMs: (ms: number) => ms, beat: async () => {}, onApplied: () => {},
    reactionWindowMs: () => 11_000, decisionsWait: () => wait,
  } as never);
  host.setSeatPrefs('p1', { reactionWindowMs: 13_000 });
  const oa = { id: 'd1', kind: 'opportunityAttack', forId: 'm1', againstId: 'h', provokedBy: 'move', defaultChoice: 'take' } as unknown as Decision;
  const rest = { id: 'd2', kind: 'restSurges', forId: 'h' } as unknown as Decision;
  assert.equal(host.windowFor(oa), 0);
  assert.equal(host.windowFor(rest), 0);
  wait = false;
  assert.equal(host.windowFor(oa), 11_000);
  assert.ok(host.windowFor(rest) >= 11_000);
});

test('the page, the banner and the panel read the same rule; a player\'s open window is the DM\'s to answer', () => {
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vtt, /decisionsWait: tableDecisionsWait,/);
  assert.match(vtt, /function provingWindowMsFor\(d: Decision\): number \{\r?\n  if \(tableDecisionsWait\(\)\) return 0;/);
  assert.match(vtt, /return decisionWindowMs\(\{ isDelve: isDelve\.value, timerSeconds: campaign\.value\?\.settings\?\.turnTimerSeconds/);
  const panel = readFileSync('packages/client/src/components/vtt/TableEnginePanel.vue', 'utf8');
  assert.match(panel, /Answer for \{\{ w\.name \}\}/);
  assert.match(panel, /@click="e\.actAsId\.value = w\.forId"/);
  const te = readFileSync('packages/client/src/composables/useTableEngine.ts', 'utf8');
  assert.match(te, /function seatWindows\(\)/);
});

// ── 2. The picker's duration ─────────────────────────────────────────────────────────────────────────────────────────

test('the duration the DM picks is the fight\'s clock (it was always "until the end of the encounter")', () => {
  let s = fight();
  const m1 = () => s.combatants.m1;
  const kinds = () => m1().conditions.map(c => `${c.kind}:${c.duration.kind}${'ownerId' in c.duration ? `:${(c.duration as { ownerId: string }).ownerId}` : ''}`).sort();
  s = run(s, conditionEdit(m1(), 'slowed', true, () => null, 'DM', { type: 'saveEnds' }));
  s = run(s, conditionEdit(m1(), 'dazed', true, () => null, 'DM', { type: 'untilEndOfNextTurn', whose: 'h' }, (id) => !!s.combatants[id]));
  s = run(s, conditionEdit(m1(), 'weakened', true, () => null, 'DM', { type: 'untilStartOfNextTurn', whose: 'self' }));
  s = run(s, conditionEdit(m1(), 'blinded', true, () => null, 'DM', { type: 'encounter' }));
  s = run(s, conditionEdit(m1(), 'prone', true, () => null, 'DM', { type: 'none' }));
  assert.deepEqual(kinds(), [
    'blinded:untilEndOfEncounter', 'dazed:untilEndOfOwnerNextTurn:h', 'prone:permanent', 'slowed:saveEnds', 'weakened:untilStartOfOwnerNextTurn:m1',
  ]);
  // A turn tied to a creature not in the fight is the creature's own; a one-tap toggle is the picker's first suggestion.
  s = run(s, conditionEdit(s.combatants.m2, 'deafened', true, () => null, 'DM', { type: 'untilEndOfNextTurn', whose: 'gone' }, (id) => !!s.combatants[id]));
  s = run(s, conditionEdit(s.combatants.m2, 'immobilized', true));
  const m2 = s.combatants.m2.conditions.map(c => `${c.kind}:${c.duration.kind}`).sort();
  assert.deepEqual(m2, ['deafened:untilEndOfOwnerNextTurn', 'immobilized:saveEnds']);
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vtt, /tableEngineConditionEdit\(t\.id, picked\.conditionId, true, picked\.source \|\| null, picked\.duration\)/);
});

// ── 3. End ────────────────────────────────────────────────────────────────────────────────────────────────────────────

test('End: marks, encounter, turn-timed and save-ends effects end; no set end, a hold and hit points stay', () => {
  let s = fight();
  s = run(s, [
    { type: 'ApplyEffect', actorId: 'host', targetId: 'm1', sourceId: 'h', label: 'by hand', effect: { kind: 'mark', duration: 'encounter', who: 'target' } },
    { type: 'SetHp', actorId: 'host', targetId: 'm1', hp: 20, tempHp: 3 },
    ...conditionEdit(s.combatants.m1, 'slowed', true, () => null, 'DM', { type: 'saveEnds' }),
    ...conditionEdit(s.combatants.m1, 'prone', true, () => null, 'DM', { type: 'none' }),
    ...conditionEdit(s.combatants.m1, 'flying', true, () => null, 'DM', { type: 'none' }),
    ...conditionEdit(s.combatants.m1, 'mounted', true, () => null, 'DM', { type: 'encounter' }),
    ...conditionEdit(s.combatants.h, 'dazed', true, () => null, 'DM', { type: 'untilEndOfNextTurn', whose: 'self' }),
    ...conditionEdit(s.combatants.h, 'deafened', true, () => null, 'DM', { type: 'none' }),
  ] as Command[]);
  assert.equal(s.combatants.m1.marks.markedBy, 'h');
  s = execute(s, { type: 'EndEncounter', actorId: 'host', outcome: 'manual' }, seededRng(1)).state;
  const back = tableTokenWriteBack(s.combatants.m1);
  assert.deepEqual(back.activeConditions.map(c => `${c.conditionId}:${c.duration.type}`).sort(), ['flying:none', 'prone:none']);
  assert.deepEqual(back.statusEffects.sort(), ['flying', 'prone'], 'the badges are the conditions that stay');
  assert.equal(back.markedBy, null, 'the mark is gone (the next Start carried it back in from markedBy)');
  assert.equal(back.markSource, null);
  assert.equal(back.currentHp, 20);
  assert.equal(back.tempHp, 3, 'temporary hit points stay');
  const heroTok = tableTokenWriteBack(s.combatants.h);
  assert.deepEqual([heroTok.activeConditions, heroTok.statusEffects, heroTok.markedBy], [[], [], null], 'a hero token\'s fight badges are cleared');
  const sheet = tableWriteBack(s.combatants.h, null) as { conditions: string[]; saveEnds: string[] };
  assert.deepEqual(sheet.conditions, ['deafened'], 'no set end stays on the sheet; the end-of-turn dazed ends');
  assert.deepEqual(sheet.saveEnds, []);
  // No mirror write may land after the write-back.
  const te = readFileSync('packages/client/src/composables/useTableEngine.ts', 'utf8');
  assert.match(te, /await deps\.mirrors\.quiesce\?\.\(\);\r?\n      const failed = s \? await writeBack/);
});

test('the by-hand End uses the same rule, on tokens and on a hero\'s sheet', () => {
  assert.equal(endsWithTheFight({ conditionId: 'marked', duration: { type: 'none' } }), true);
  assert.equal(endsWithTheFight({ conditionId: 'quarry', duration: { type: 'encounter' } }), true);
  assert.equal(endsWithTheFight({ conditionId: 'slowed', duration: { type: 'saveEnds' } }), true);
  assert.equal(endsWithTheFight({ conditionId: 'dazed', duration: { type: 'untilEndOfNextTurn' } }), true);
  assert.equal(endsWithTheFight({ conditionId: 'dazed', duration: { type: 'untilStartOfNextTurn' } }), true);
  assert.equal(endsWithTheFight({ conditionId: 'prone', duration: { type: 'none' } }), false);
  assert.equal(endsWithTheFight({ conditionId: 'grabbed', duration: null }), false);
  assert.deepEqual(liveEndsWithTheFight({
    conditions: ['marked', 'slowed', 'dazed', 'weakened', 'prone'], saveEnds: ['slowed'],
    conditionDurations: { dazed: 'encounter', weakened: 'endOfMyNextTurn' },
  }), ['marked', 'slowed', 'dazed', 'weakened']);
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vtt, /\(t\.activeConditions \?\? \[\]\)\.filter\(endsWithTheFight\)/);
  assert.match(vtt, /if \(t\.markedBy \|\| t\.markSource\) \{ t\.markedBy = null; t\.markSource = null;/);
});

// ── 4. Fly with no fly speed ─────────────────────────────────────────────────────────────────────────────────────────

test('at a table, the DM\'s Fly for a creature with no fly speed is a move at its speed — never its standard action', () => {
  const s = turnOf(fight(), 'm1');
  const cmd: Command = { type: 'Move', actorId: 'm1', path: [{ x: 9, y: 2 }, { x: 10, y: 2 }, { x: 11, y: 2 }, { x: 12, y: 2 }, { x: 13, y: 2 }], mode: 'fly' };
  const leg = propose(s, cmd);
  assert.equal(leg.legal, true, JSON.stringify(leg.reasons));
  assert.equal(leg.cost.action, 'move', 'a move action, not a double move');
  const r = execute(s, cmd, seededRng(2));
  assert.equal(r.state.combatants.m1.actions.standard, 1, 'the standard action is still there');
  assert.ok(r.events.some(e => e.body.type === 'Note' && /no fly speed of its own/.test(String((e.body as { text?: string }).text))), 'the log says so');
  // The DM's drag never spends a standard action without asking.
  const te = readFileSync('packages/client/src/composables/useTableEngine.ts', 'utf8');
  assert.match(te, /if \(!\(await askStandard\(leg2\.cost\.squares, true\)\)\) return false;/);
});
