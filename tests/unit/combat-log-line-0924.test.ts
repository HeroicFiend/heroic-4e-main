/**
 * (Discord, 0.8.311): "attacks not showing up in the log at all."
 *
 * The engine battery (packages/shared/tests/combat/log-every-attack-0924.test.ts) shows every resolved attack
 * reaching the log's documents. Two things between those documents and the panel still hid lines:
 *
 *   1. SessionLogPanel dropped every entry whose actor was hidden for a reader without the DM's math — so a
 *      co-op guest hit by a creature nobody had seen ("Something in the dark") saw nothing at all.
 *   2. A `power` entry with a sentence and no power or target — an opportunity attack provoked, a utility
 *      power used — was printed through the attack headline, which said only the actor's name.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { CombatLogEntry } from '../../packages/shared/src/types.ts';
import { combatEntrySummary, combatEntryVisible, combatRollFor } from '../../packages/client/src/utils/combatLogLine.ts';

const entry = (over: Partial<CombatLogEntry>): CombatLogEntry => ({
  id: 'e1', ts: 1, createdBy: 'u', round: 2, kind: 'power',
  actor: { name: 'Something in the dark', tokenId: null, side: 'enemy', hidden: true },
  ...over,
} as CombatLogEntry);

const onTheParty = entry({
  power: { name: 'Claw', usage: 'at-will' },
  targets: [{ name: 'Aelar', tokenId: 't1', side: 'pc', outcome: 'hit', damage: { total: 7, type: null } }],
});

test('an unseen attacker\'s hit on the party shows to a player, masked', () => {
  assert.equal(combatEntryVisible(onTheParty, false), true, 'it used to vanish for everyone but the DM');
  assert.equal(combatEntrySummary(onTheParty, false), '??? hits Aelar with Claw — 7 damage');
  assert.equal(combatEntrySummary(onTheParty, true), 'Something in the dark hits Aelar with Claw — 7 damage',
    'the DM reads the name the engine wrote');
});

test('damage from the dark on the party is heard too', () => {
  const tick = entry({ kind: 'damage', power: { name: 'Burning Ground', usage: null }, targets: [{ name: 'Aelar', tokenId: 't1', side: 'pc', outcome: 'effect', damage: { total: 5, type: 'fire' } }] });
  assert.equal(combatEntryVisible(tick, false), true);
});

test('what a hidden actor does to nobody at the table stays off a player\'s log', () => {
  const stealth = entry({ kind: 'skill', check: { skill: 'Stealth', total: 23, dc: null, success: null } });
  assert.equal(combatEntryVisible(stealth, false), false, 'a DM\'s secret Stealth roll is not the table\'s business');
  assert.equal(combatEntryVisible(stealth, true), true);
  const onMonsters = entry({ power: { name: 'Claw', usage: 'at-will' }, targets: [{ name: 'Goblin', tokenId: 't2', side: 'enemy', outcome: 'hit' }] });
  assert.equal(combatEntryVisible(onMonsters, false), false);
  const save = entry({ kind: 'save', check: { skill: 'Saving throw', total: 12, dc: 10, success: true } });
  assert.equal(combatEntryVisible(save, false), false);
});

test('a seen actor is always shown, and a note always was', () => {
  assert.equal(combatEntryVisible(entry({ actor: { name: 'Borin', tokenId: 't3', side: 'pc' } }), false), true);
  assert.equal(combatEntryVisible(entry({ kind: 'note', note: 'The dungeon stirs.' }), false), true);
});

test('a power line with only a sentence prints the sentence, not the bare actor name', () => {
  const provoke = entry({ actor: { name: 'Borin', tokenId: 't3', side: 'pc' }, note: 'The orc provokes an opportunity attack from Borin.' });
  assert.equal(combatEntrySummary(provoke, false), 'The orc provokes an opportunity attack from Borin.',
    'it read "Borin" and nothing else');
  const utility = entry({ actor: { name: 'Borin', tokenId: 't3', side: 'pc' }, note: 'Borin uses Inspiring Word on Aelar.' });
  assert.equal(combatEntrySummary(utility, true), 'Borin uses Inspiring Word on Aelar.');
});

test('an attack still reads as its headline', () => {
  const seen = { ...onTheParty, actor: { name: 'Goblin Cutter', tokenId: 't9', side: 'enemy' as const } };
  assert.equal(combatEntrySummary(seen, false), 'Goblin Cutter hits Aelar with Claw — 7 damage');
});

test('a hidden actor\'s damage dice are masked for players; the DM reads them (review)', () => {
  // An entry written before 0.8.317 still has the dice on the public row: masked for a player.
  const old = { ...onTheParty, targets: [{ ...onTheParty.targets![0], roll: '1d8+3 → [1] = 4' }] };
  assert.equal(combatRollFor(old, old.targets[0], false), null, 'the live feed withholds that roll; so does the log');
  assert.equal(combatRollFor(old, old.targets[0], true), '1d8+3 → [1] = 4');
  // From 0.8.317 the projection files it with the DM math.
  const now = onTheParty;
  assert.equal(combatRollFor(now, now.targets![0], false, null), null);
  assert.equal(combatRollFor(now, now.targets![0], true, { roll: '1d8+3 → [1] = 4' }), '1d8+3 → [1] = 4');
  // A seen actor's dice are everyone's, as before.
  const seen = { ...old, actor: { name: 'Goblin Cutter', tokenId: 't9', side: 'enemy' as const } };
  assert.equal(combatRollFor(seen, seen.targets[0], false), '1d8+3 → [1] = 4');
});

test('the panel and its export read the same rule', () => {
  const panel = readFileSync(new URL('../../packages/client/src/components/vtt/SessionLogPanel.vue', import.meta.url), 'utf8');
  assert.equal(/e\.actor\.hidden && !props\.canSeeMath\) continue/.test(panel), false, 'the blanket skip is gone');
  assert.equal((panel.match(/combatEntryVisible\(e, !!props\.canSeeMath\)/g) ?? []).length, 2, 'the timeline and the export');
  assert.ok(panel.includes('return combatEntrySummary(e, !!props.canSeeMath);'));
  assert.equal(/v-if="t\.roll"/.test(panel), false, 'the dice row reads rollFor, not the public row');
  assert.ok(panel.includes('const roll = rollFor(e, t, ti);'), 'the export masks the same way');
});
