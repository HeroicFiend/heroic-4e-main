/**
 * Encounter Tracker, the three things 0.8.309 left owed (release 0.8.317 round 2).
 *
 *   1. "Conditions are reminders only." The save-ends prompts, the ongoing damage
 *      prompt and the turn-keyed expiries were already there (encounter-tracker.test.ts
 *      pins them); what was missing was the NUMBERS. A dazed, prone ogre showed two
 *      reminders and left the DM to add them up. `conditionEffects` does the sum by
 *      the Rules Compendium's conditions list, and `startOfTurnNotices` says what the
 *      creature coming up may still do.
 *   2. "Undo excludes typing." Typed hit points and initiative changed the board with
 *      nothing on the stack. `snapshotTyping` makes one burst of typing one step.
 *   3. "Cloud rows without a compendium match have no powers." A Monster Builder
 *      monster has no entry to fetch, so the row had no statblock to open. The row now
 *      points at its own stored block (`blockId`), kept outside the undo stack.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  makeCombatant, makeCondition, emptyState, advanceTurn, addCondition,
  conditionEffects, effectChips, effectiveDefense, startOfTurnNotices,
  secondWind, snapshotTyping, undoLast, pushSnapshot, HISTORY_LIMIT,
  readEncounterDraft, combatantFromStatblock, hydrateState,
  localBlockId, referencedBlockIds, pruneBlocks,
  type TrackerState, type Combatant, type TrackerSnapshot,
} from '../../packages/client/src/utils/encounterTracker.ts';

function seed(...combatants: Combatant[]): TrackerState {
  return { ...emptyState(), combatants };
}
const ogre = (over: Partial<Combatant> = {}) => makeCombatant({
  id: 'ogre', name: 'Ogre Savage', kind: 'monster', initiative: 12, initiativeBonus: 3,
  hp: 111, maxHp: 111, ac: 20, fortitude: 21, reflex: 16, will: 16, ...over,
});
const rogue = (over: Partial<Combatant> = {}) => makeCombatant({
  id: 'rogue', name: 'Riardon', kind: 'pc', initiative: 24, initiativeBonus: 8, hp: 30, maxHp: 30,
  surges: 6, surgesPerDay: 6, ac: 18, fortitude: 14, reflex: 17, will: 13, ...over,
});
const withConds = (c: Combatant, ...ids: string[]): Combatant => ({
  ...c, conditions: ids.map((id, i) => makeCondition({ id: `x${i}`, conditionId: id, label: id[0].toUpperCase() + id.slice(1) })),
});

// ───────────────────── 1. what the conditions add up to ─────────────────────

test('prone: −2 to its attacks and combat advantage for melee attackers only', () => {
  const e = conditionEffects(withConds(ogre(), 'prone'));
  assert.equal(e.attack, -2);
  assert.equal(e.grantsCA, 'melee');
  assert.equal(e.defenses, 0, 'the +2 against ranged is conditional, so it is a note, not a number');
  assert.ok(e.notes.some(n => /\+2 defenses vs ranged/.test(n)));
});

test('dazed: one action, no immediate or opportunity actions, grants combat advantage — no attack penalty', () => {
  const e = conditionEffects(withConds(ogre(), 'dazed'));
  assert.equal(e.attack, 0, 'RC dazed has no −2 to attacks; the brief asked, the book says no');
  assert.equal(e.grantsCA, 'all');
  assert.equal(e.actions, 'one');
  assert.equal(e.noReactions, true);
  assert.deepEqual(effectChips(e).map(c => c.text), ['Grants CA (+2 to hit it)', 'One action, no OAs or immediates']);
});

test('stunned and unconscious take every action; unconscious also costs 5 on every defense', () => {
  assert.equal(conditionEffects(withConds(ogre(), 'stunned')).actions, 'none');
  const ko = conditionEffects(withConds(ogre(), 'unconscious'));
  assert.equal(ko.actions, 'none');
  assert.equal(ko.defenses, -5);
  assert.equal(ko.grantsCA, 'all');
  assert.equal(effectiveDefense(20, ko), 15, 'AC 20 reads 15 on the row');
  assert.equal(effectiveDefense(null, ko), null, 'a row with no defenses typed stays blank');
});

test('restrained and prone penalties add: −4 to attacks, and it cannot move', () => {
  const e = conditionEffects(withConds(ogre(), 'restrained', 'prone'));
  assert.equal(e.attack, -4, 'different conditions are different sources — their penalties stack');
  assert.equal(e.grantsCA, 'all', 'restrained grants it to everyone; prone only to melee — the wider one wins');
  assert.equal(e.movement, 'none');
});

test('slowed is speed 2; immobilized beats it; weakened halves what it deals', () => {
  assert.equal(conditionEffects(withConds(ogre(), 'slowed')).movement, 2);
  assert.equal(conditionEffects(withConds(ogre(), 'slowed', 'immobilized')).movement, 'none');
  const weak = conditionEffects(withConds(ogre(), 'weakened'));
  assert.equal(weak.halfDealt, true);
  assert.ok(effectChips(weak).some(c => c.text === 'Deals half damage'));
});

test('blinded: −5 to hit (every target has total concealment) and it grants combat advantage', () => {
  const e = conditionEffects(withConds(ogre(), 'blinded'));
  assert.equal(e.attack, -5);
  assert.equal(e.grantsCA, 'all');
});

test('granting combat advantage twice is still +2, and the same condition twice counts once', () => {
  const e = conditionEffects(withConds(ogre(), 'dazed', 'grantingAdvantage', 'dazed'));
  assert.equal(effectChips(e).filter(c => c.key === 'ca').length, 1);
  assert.deepEqual(e.why.actions, ['dazed'], 'two dazes from two powers are one daze');
});

test('cover and concealment each count their worst, and the two kinds add', () => {
  assert.equal(conditionEffects(withConds(ogre(), 'cover', 'superiorCover')).attackersTake, -5);
  assert.equal(conditionEffects(withConds(ogre(), 'cover', 'partialConcealment')).attackersTake, -4);
});

test('second wind moves the printed defenses by +2 until it expires', () => {
  const s = secondWind(seed(rogue()), 'rogue').state;
  const e = conditionEffects(s.combatants[0]);
  assert.equal(e.defenses, 2);
  assert.equal(effectiveDefense(18, e), 20);
});

test('a dying character counts as unconscious whether or not anyone put the condition on', () => {
  const e = conditionEffects(rogue({ hp: -3 }));
  assert.equal(e.defenses, -5);
  assert.equal(e.actions, 'none');
});

test('dying beside unconscious is ONE unconsciousness — AC 18 reads 13, not 8 (review)', () => {
  const both = conditionEffects(withConds(rogue({ hp: -3 }), 'dying', 'unconscious'));
  assert.equal(both.defenses, -5, 'RC: dying means unconscious; the two do not stack');
  assert.equal(effectiveDefense(18, both), 13);
  assert.equal(conditionEffects(withConds(ogre(), 'unconscious', 'dying')).defenses, -5, 'whichever came first');
});

test('unconscious and dying carry what helpless and falling prone bring', () => {
  for (const c of [withConds(ogre(), 'unconscious'), rogue({ hp: -3 })]) {
    const e = conditionEffects(c);
    assert.ok(e.notes.includes('open to a coup de grace'), 'helpless: the coup de grace line');
    assert.ok(e.notes.includes('+2 defenses vs ranged attacks from non-adjacent enemies'), 'fallen prone: the ranged line');
    assert.equal(e.notes.some(n => /stands/.test(n)), false, 'but not "stands as a move action" — it has no actions');
  }
  // Unconscious AND prone and helpless on one row: each line once.
  const all = conditionEffects(withConds(ogre(), 'unconscious', 'prone', 'helpless'));
  assert.equal(all.notes.filter(n => n === 'open to a coup de grace').length, 1);
  assert.equal(all.notes.filter(n => /non-adjacent/.test(n)).length, 1);
});

test('petrified is not unconscious (RC): no actions and resist 20, defenses untouched', () => {
  const e = conditionEffects(withConds(ogre(), 'petrified'));
  assert.equal(e.actions, 'none');
  assert.equal(e.resistAll, 20);
  assert.equal(e.defenses, 0);
  assert.equal(e.grantsCA, null);
});

test('a free-text condition carries no rule — the DM wrote what it does', () => {
  const c = { ...ogre(), conditions: [makeCondition({ conditionId: '', label: '-2 to attacks (pollen)' })] };
  assert.deepEqual(effectChips(conditionEffects(c)), []);
});

test('the start of a dazed creature\'s turn says what it may still do; nothing is said for a healthy one', () => {
  let s = seed(rogue(), withConds(ogre(), 'dazed', 'slowed'));
  const first = advanceTurn(s); // the rogue's turn
  assert.deepEqual(first.notices, []);
  s = first.state;
  const second = advanceTurn(s); // the ogre's
  assert.equal(second.notices.length, 1);
  assert.match(second.notices[0].text, /^dazed, slowed: one action this turn/);
  assert.match(second.notices[0].text, /no immediate or opportunity actions/);
  assert.match(second.notices[0].text, /speed 2/);
});

test('a stunned creature is told only that it has no actions', () => {
  const s = seed(withConds(ogre(), 'stunned', 'slowed'));
  const n = startOfTurnNotices(s, 'ogre');
  assert.equal(n.length, 1);
  assert.equal(n[0].text, 'stunned: no actions this turn.');
});

test('a condition that ends at the start of the turn is not announced for that turn', () => {
  // Dazed by the rogue "until the start of the rogue's next turn": it ends as the rogue's turn begins.
  let s = seed(rogue(), ogre());
  s = advanceTurn(s).state; // rogue acts (turn 1)
  s = addCondition(s, 'rogue', { conditionId: 'dazed', label: 'Dazed', duration: 'startOfSourceNextTurn', sourceId: 'rogue' });
  s = advanceTurn(s).state; // ogre
  const back = advanceTurn(s); // the rogue again: the daze falls off first
  assert.deepEqual(back.notices, []);
});

// ─────────────────────────── 2. typing is undoable ───────────────────────────

test('one burst of typing into one box is one undo step', () => {
  const before = seed(ogre());
  let h: TrackerSnapshot[] = [];
  let key: string | null = null;
  // "1", "11", "112" into the ogre's hit points: three keystrokes, one step.
  for (let i = 0; i < 3; i++) {
    const r = snapshotTyping(h, before, key, 'hp:ogre', "typing Ogre Savage's hit points");
    h = r.history; key = r.activeKey;
  }
  assert.equal(h.length, 1);
  assert.equal(undoLast(h)!.state.combatants[0].hp, 111, 'Undo gives back the hit points from before the typing');
});

test('a different box, or the same box after it lost focus, is a new step', () => {
  const s = seed(ogre());
  let r = snapshotTyping([], s, null, 'hp:ogre', 'hp');
  r = snapshotTyping(r.history, s, r.activeKey, 'init:ogre', 'init');
  assert.equal(r.history.length, 2, 'moving to the initiative box starts a new step');
  const blurred = snapshotTyping(r.history, s, null, 'init:ogre', 'init');
  assert.equal(blurred.history.length, 3, 'focus left the box: typing into it again is a new step');
});

test('typing still respects the stack\'s bound', () => {
  let h: TrackerSnapshot[] = [];
  for (let i = 0; i < HISTORY_LIMIT; i++) h = pushSnapshot(h, emptyState(), `step ${i}`);
  const r = snapshotTyping(h, emptyState(), null, 'name:ogre', 'name');
  assert.equal(r.history.length, HISTORY_LIMIT);
});

// ───────────────────── 3. a row carries its own statblock ─────────────────────

const homebrew = {
  name: 'Mire Hag', level: 5, role: 'controller', groupRole: 'standard', hp: 62, ac: 19, fortitude: 17, reflex: 17, will: 18, initiative: 4,
  powers: [
    { id: 'p1', name: 'Claw', usage: 'at-will' },
    { id: 'p2', name: 'Bog Breath', usage: 'recharge', rechargeValue: 5 },
  ],
};

test('a homebrew draft row keeps its Monster Builder block', () => {
  const read = readEncounterDraft({
    name: 'Swamp',
    roster: [
      { name: 'Mire Hag', level: 5, qty: 2, groupRole: 'standard', role: 'controller', monsterData: JSON.stringify(homebrew) },
      { name: 'Kobold', level: 1, qty: 1, entryId: 'uuid-1', groupRole: 'minion', role: 'Skirmisher' },
    ],
  })!;
  assert.equal(JSON.parse(read.rows[0].monsterData).name, 'Mire Hag');
  assert.equal(read.rows[0].groupRole, 'standard');
  assert.equal(read.rows[0].combatRole, 'controller');
  assert.equal(read.rows[1].monsterData, '', 'a compendium row has no block of its own');
});

test('a row made from a block points at it, and keeps its recharge powers', () => {
  const json = JSON.stringify(homebrew);
  const id = localBlockId(json);
  const row = combatantFromStatblock(homebrew, 0, 1, { blockId: id });
  assert.equal(row.blockId, id);
  assert.equal(row.entryId, '');
  assert.deepEqual(row.recharge.map(p => p.name), ['Bog Breath']);
  assert.equal(localBlockId(json), id, 'the same block always gets the same id');
  assert.notEqual(localBlockId(JSON.stringify({ ...homebrew, hp: 63 })), id);
});

test('the block id survives a save and a reload', () => {
  const row = combatantFromStatblock(homebrew, 0, 1, { blockId: 'lb-abc' });
  const back = hydrateState(JSON.parse(JSON.stringify(seed(row))));
  assert.equal(back.combatants[0].blockId, 'lb-abc');
  assert.equal(hydrateState({ combatants: [{ id: 'x', name: 'Old row' }] }).combatants[0].blockId, '',
    'a row saved before blocks existed opens with none');
});

test('blocks nothing points at are dropped; one an undo snapshot still names is kept', () => {
  const live = combatantFromStatblock(homebrew, 0, 1, { id: 'a', blockId: 'lb-live' });
  const gone = combatantFromStatblock(homebrew, 0, 1, { id: 'b', blockId: 'lb-undo' });
  const doc = { state: seed(live), history: [{ kind: 'edit' as const, label: 'removing it', state: seed(live, gone) }] };
  assert.deepEqual([...referencedBlockIds(doc)].sort(), ['lb-live', 'lb-undo']);
  const kept = pruneBlocks({ 'lb-live': 1, 'lb-undo': 2, 'lb-orphan': 3 }, doc);
  assert.deepEqual(Object.keys(kept).sort(), ['lb-live', 'lb-undo']);
});

// ───────────────── the page wires all three (source checks) ─────────────────

import { readFileSync } from 'node:fs';
const page = readFileSync(new URL('../../packages/client/src/pages/EncounterTrackerPage.vue', import.meta.url), 'utf8');

test('the typed boxes go through the undoable path, not a bare patch', () => {
  assert.equal(/@input="patch\(/.test(page), false, 'no typed box writes the board without a snapshot');
  for (const k of ['hp', 'maxHp', 'initBonus', 'name', 'notes']) assert.ok(page.includes(`typeInto(c, '${k}'`), `${k} is undoable`);
  assert.ok(page.includes("typing(`init:${c.id}`"), 'initiative typing is undoable');
});

test('the row prints the effects, the notices and the stored statblock', () => {
  assert.ok(page.includes('rowEffects[c.id]?.chips.length'), 'the effect chips are on the row');
  assert.ok(page.includes('v-for="n in notices"'), 'the start-of-turn notices are in the This turn panel');
  assert.ok(page.includes('v-if="hasStatBlock(c)"'), 'a row with its own block gets the Stat block button');
  assert.ok(page.includes('rememberBlock(r.monster)'), 'the cloud import keeps the block of a row with no compendium entry');
});
