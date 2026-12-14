/**
 * The three residuals ENGINE-SEMANTICS.md left open under "Bug wave 2026-09-19
 * (lane/delve-feedback-0919)", measured rather than assumed.
 *
 *   1. "`attackNamePrefix` still reads the group, so an OA whose declaration and
 *      resolution land in different applied batches loses the prefix on the
 *      continuation entry." — REPRODUCED. The projection runs once per APPLIED
 *      batch, and an opportunity attack declared while a mover is still stepping
 *      can resolve in the next one. Worse than the note said: that batch also has
 *      no `AttackDeclared`, so the entry lost the power's printed NAME too and read
 *      as an ordinary attack called by its power id ("mba"). `attackFacts` — a map
 *      the caller keeps for the encounter — carries both.
 *
 *   2. "A repeated OA by the same taker against the same mover inside one batch is
 *      still one feed entry." — NOT REPRODUCED, either way round. Every real OA
 *      takes its own `atk-N` (movement.ts pre-mints it), so two land as two entries;
 *      and two `OATaken` sharing the fallback `oa:<taker>:<mover>` id — the
 *      non-attack stand-in, the only case where the id repeats — are not foldable,
 *      so they are two entries as well. The engine will not deal a same-pair repeat
 *      in one batch anyway: `opportunityAttackReason` refuses with "opportunity
 *      action already used this turn". Pinned below so it cannot quietly regress.
 *
 *   3. "The DM-private math still carries one row per resolution keyed by token id,
 *      so the log panel's `privateFor` lookup shows the first swing's numbers under
 *      both of a two-swing card's rows." — half true. The private rows were already
 *      in swing order, and the panel already counted earlier rows naming the same
 *      creature; what neither could do was tell two monsters that share a NAME
 *      apart, because `privateFor` falls back to matching on the name. Each row now
 *      carries `ref` — "<attackId>#<swing>" — on the public row and the private one
 *      alike, so they pair on the resolution itself.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { combatLogFromEvents, attackNamePrefix } from '../../src/combat/logEntries.js';
import type { EncounterEvent, EncounterEventBody, EncounterState } from '../../src/combat/types.js';

function combatant(id: string, name: string, side: 'party' | 'enemy', kind: 'pc' | 'monster') {
  return {
    id, name, side, kind,
    status: { seenBy: ['party', 'enemy'], hidden: false, dead: false, removed: false, dying: false, stable: false, deathFailures: 0, alerted: true },
    powers: [], marks: {}, conditions: [], history: {}, usage: {}, actions: {},
  } as unknown as EncounterState['combatants'][string];
}

const state = {
  combatants: {
    hero: combatant('hero', 'Kaeltor', 'party', 'pc'),
    foe: combatant('foe', 'Goblin Cutter', 'enemy', 'monster'),
    // Two monsters, one name: the case the name fallback could never resolve.
    twin: combatant('twin', 'Goblin Cutter', 'enemy', 'monster'),
  },
  objects: {},
  conjurations: [],
} as unknown as EncounterState;

let seq = 0;
const ev = (body: EncounterEventBody): EncounterEvent => ({ seq: ++seq, round: 3, body } as EncounterEvent);
const intake = { initial: 0, tempAbsorbed: 0, resisted: 0, vulnerable: 0, halved: 0 };

const oaTaken = (attackId: string, targetId = 'foe') =>
  ev({ type: 'OATaken', attackerId: 'hero', targetId, attackId } as EncounterEventBody);
const declared = (attackId: string, powerName = 'Melee Basic Attack') =>
  ev({ type: 'AttackDeclared', attackId, attackerId: 'hero', powerId: 'mba', powerName, targetIds: ['foe'], kind: 'melee', vs: 'ac' } as unknown as EncounterEventBody);
const resolved = (attackId: string, over: Record<string, unknown> = {}) => ev({
  type: 'AttackResolved', attackId, attackerId: 'hero', targetId: 'foe', powerId: 'mba',
  natural: 14, total: 22, vsDefense: 'ac', defenseValue: 16, outcome: 'hit', ca: false,
  terms: [{ label: 'Melee Basic Attack', value: 8, type: 'base' }], defenseTerms: [], ...over,
} as unknown as EncounterEventBody);
const damage = (attackId: string, over: Record<string, unknown> = {}) => ev({
  type: 'DamageApplied', attackId, targetId: 'foe', sourceId: 'hero', amount: 6, damageType: [],
  intake: { ...intake }, hpAfter: 9, tempAfter: 0, bloodied: false, dropped: false, ...over,
} as unknown as EncounterEventBody);

// ── 1. an OA split across two applied batches ───────────────────────────────────────

test('an OA that resolves in a LATER batch keeps its prefix and its power name', () => {
  const facts = new Map<string, { opportunity?: boolean; powerName?: string }>();
  // Batch one: the window opens and the swing is declared while the mover is still stepping.
  const first = combatLogFromEvents(state, [oaTaken('atk-7'), declared('atk-7')], { attackFacts: facts });
  assert.equal(first[0].entry.power!.name, 'Opportunity attack: Melee Basic Attack');
  // Batch two: the roll and its damage land on their own, with neither OATaken nor
  // AttackDeclared in hand.
  const second = combatLogFromEvents(state, [resolved('atk-7'), damage('atk-7')], { attackFacts: facts });
  const entry = second.find(d => d.entry.kind === 'power')!;
  assert.equal(entry.entry.power!.name, 'Opportunity attack: Melee Basic Attack',
    'the continuation read as an ordinary attack, and named itself "mba"');
  assert.equal(entry.entry.targets![0].outcome, 'hit');
  assert.equal(entry.entry.targets![0].damage!.total, 6);
});

test('without the memo each batch still stands alone — the option is opt-in', () => {
  combatLogFromEvents(state, [oaTaken('atk-8'), declared('atk-8')]);
  const second = combatLogFromEvents(state, [resolved('atk-8')]);
  assert.equal(second[0].entry.power!.name.startsWith('Opportunity attack: '), false,
    'nothing is remembered between calls unless the caller keeps the map');
});

test('the memo never turns an ordinary attack into an opportunity attack', () => {
  const facts = new Map<string, { opportunity?: boolean; powerName?: string }>();
  combatLogFromEvents(state, [oaTaken('atk-9'), declared('atk-9')], { attackFacts: facts });
  const other = combatLogFromEvents(state, [declared('atk-10', 'Cleave'), resolved('atk-10')], { attackFacts: facts });
  assert.equal(other[0].entry.power!.name, 'Cleave', 'a different attack id is a different attack');
});

test('the prefix helper takes the carried mark as well as the group', () => {
  assert.equal(attackNamePrefix([], null, { opportunity: true }), 'Opportunity attack: ');
  assert.equal(attackNamePrefix([], null, {}), '');
  assert.equal(attackNamePrefix([{ type: 'OATaken' } as EncounterEventBody], null), 'Opportunity attack: ');
});

// ── 2. one entry per OA ─────────────────────────────────────────────────────────────

test('two opportunity attacks in one batch are two entries, not one', () => {
  const drafts = combatLogFromEvents(state, [
    oaTaken('atk-1'), declared('atk-1'), resolved('atk-1'), damage('atk-1'),
    oaTaken('atk-2'), declared('atk-2'), resolved('atk-2', { natural: 3, total: 11, outcome: 'miss' }),
  ]);
  const power = drafts.filter(d => d.entry.kind === 'power');
  assert.equal(power.length, 2);
  assert.deepEqual(power.map(d => d.entry.targets![0].outcome), ['hit', 'miss']);
  for (const d of power) assert.equal(d.entry.power!.name, 'Opportunity attack: Melee Basic Attack');
});

test('two OATaken sharing the stand-in id are still two entries', () => {
  // A stand-in that is not an attack keeps the old `oa:<taker>:<mover>` id, which is the
  // one id that CAN repeat. It folds into no group, so each is its own note.
  const drafts = combatLogFromEvents(state, [oaTaken('oa:hero:foe'), oaTaken('oa:hero:foe')]);
  assert.equal(drafts.length, 2, 'one entry per opportunity attack, whatever the id');
});

// ── 3. the math under a row is the math of that row's swing ─────────────────────────

test('a two-swing card pairs each row with its own numbers by resolution', () => {
  const drafts = combatLogFromEvents(state, [
    declared('atk-t', 'Twin Strike'),
    resolved('atk-t', { natural: 3, total: 11, outcome: 'miss' }),
    resolved('atk-t', { natural: 17, total: 25, outcome: 'hit' }),
    damage('atk-t', { amount: 9 }),
  ]);
  const d = drafts[0];
  const rows = d.entry.targets!;
  assert.deepEqual(rows.map(r => r.ref), ['atk-t#0', 'atk-t#1'], 'each row names its swing');
  const priv = d.dmPrivate!.targets;
  assert.deepEqual(priv.map(p => p.ref), ['atk-t#0', 'atk-t#1'], 'and so does its math');
  // The pairing a panel does: find the private row whose ref matches.
  const mathFor = (ref: string | null | undefined) => priv.find(p => p.ref === ref)?.attackRoll;
  assert.equal(mathFor(rows[0].ref)!.d20, 3, 'the miss keeps the 3');
  assert.equal(mathFor(rows[1].ref)!.d20, 17, 'the hit keeps the 17 — both rows used to read 3');
  assert.equal(rows[1].damage!.total, 9, 'and the damage rode the swing that landed it');
});

test('two monsters that share a name each keep their own math', () => {
  const drafts = combatLogFromEvents(state, [
    declared('atk-b', 'Cleave'),
    resolved('atk-b', { targetId: 'foe', natural: 5, total: 13, outcome: 'miss' }),
    resolved('atk-b', { targetId: 'twin', natural: 19, total: 27, outcome: 'crit' }),
  ]);
  const d = drafts[0];
  const rows = d.entry.targets!;
  assert.deepEqual(rows.map(r => r.name), ['Goblin Cutter', 'Goblin Cutter']);
  assert.deepEqual(rows.map(r => r.tokenId), ['foe', 'twin']);
  const priv = d.dmPrivate!.targets;
  const mathFor = (ref: string | null | undefined) => priv.find(p => p.ref === ref)?.attackRoll;
  assert.equal(mathFor(rows[0].ref)!.d20, 5);
  assert.equal(mathFor(rows[1].ref)!.d20, 19,
    'matching on the NAME reached the wrong monster — the ref reaches the resolution');
});

test('an effect row carries no ref: there is no roll behind it', () => {
  const drafts = combatLogFromEvents(state, [
    declared('atk-c', 'Thunderwave'),
    resolved('atk-c', { targetId: 'foe' }),
    ev({ type: 'ConditionApplied', attackId: 'atk-c', targetId: 'twin', kind: 'slowed', label: 'Slowed', duration: { kind: 'untilEndOfOwnerNextTurn' }, sourceId: 'hero' } as unknown as EncounterEventBody),
  ]);
  const rows = drafts[0].entry.targets!;
  const effect = rows.find(r => r.outcome === 'effect')!;
  assert.equal(effect.ref, undefined, 'nothing to pair it with');
  assert.equal(rows.find(r => r.outcome === 'hit')!.ref, 'atk-c#0');
});

// ── the follow-up: a two-swing card SPLITS across applied batches ────────────────────
//
// Seen in a browser (lane/delve-log-0919c): a ranger's Twin Strike at one creature wrote
//
//     [CLAUDE-QA] Twin Strike Probe misses Decaying Skeleton with Twin Strike
//     [CLAUDE-QA] Twin Strike Probe misses Decaying Skeleton with Twin Strike
//
// as TWO entries, and the delve banner showed two one-row flashes rather than one
// two-row flash. The engine is right — it makes both swings (attack.ts `runSwings`,
// `for (; frame.swing < perTarget; …)`) — but a reroll window opens between them (an
// elf's Elven Accuracy fires on every miss), and every window ends the applied batch.
// So the projection sees swing 1 in one batch and swing 2 in the next, and BOTH batches
// used to number their first row "<attackId>#0".

test('a swing in a later batch keeps counting: #0 then #1, not #0 twice', () => {
  const facts = new Map<string, { opportunity?: boolean; powerName?: string; swings?: number }>();
  const first = combatLogFromEvents(state, [
    declared('atk-s', 'Twin Strike'),
    resolved('atk-s', { natural: 4, total: 13, outcome: 'miss' }),
  ], { attackFacts: facts });
  assert.deepEqual(first[0].entry.targets!.map(t => t.ref), ['atk-s#0']);

  // The reroll window ended the batch; the second swing lands in the next one.
  const second = combatLogFromEvents(state, [
    resolved('atk-s', { natural: 3, total: 12, outcome: 'miss' }),
  ], { attackFacts: facts });
  assert.deepEqual(second[0].entry.targets!.map(t => t.ref), ['atk-s#1'],
    'the second swing is a second resolution, not the first one again');
  assert.equal(second[0].dmPrivate!.targets[0].ref, 'atk-s#1');
  assert.equal(second[0].dmPrivate!.targets[0].attackRoll!.d20, 3,
    'and its own numbers travel with it');
  assert.equal(second[0].entry.power!.name, 'Twin Strike', 'the card is still named');
});

test('the swing count is per attack, so a different card starts at #0', () => {
  const facts = new Map<string, { opportunity?: boolean; powerName?: string; swings?: number }>();
  combatLogFromEvents(state, [declared('atk-x', 'Twin Strike'), resolved('atk-x')], { attackFacts: facts });
  const other = combatLogFromEvents(state, [declared('atk-y', 'Cleave'), resolved('atk-y')], { attackFacts: facts });
  assert.deepEqual(other[0].entry.targets!.map(t => t.ref), ['atk-y#0']);
});

test('two swings inside ONE batch still read #0 and #1', () => {
  const facts = new Map<string, { opportunity?: boolean; powerName?: string; swings?: number }>();
  const drafts = combatLogFromEvents(state, [
    declared('atk-z', 'Twin Strike'),
    resolved('atk-z', { natural: 3, total: 11, outcome: 'miss' }),
    resolved('atk-z', { natural: 17, total: 25, outcome: 'hit' }),
  ], { attackFacts: facts });
  assert.deepEqual(drafts[0].entry.targets!.map(t => t.ref), ['atk-z#0', 'atk-z#1'],
    'the unsplit case is unchanged');
});
