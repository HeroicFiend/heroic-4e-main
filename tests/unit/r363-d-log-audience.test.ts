/**
 * 0.8.363 (Discord Dec 1 — "the activity log tells players what the DM placed ('3 × Hobgoblin Grunt added to
 * the map'), there is no way to place enemies hidden, and no way to clear the log or remove a line").
 *
 * Every line has an audience (utils/logAudience). A DM-only line goes to `dmLog` / `dmCombatLog`, collections only the
 * DM team may read (firestore.rules; check-vtt-rules.mjs pins them), so a player's client is never sent it.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { routeLine, routeCombatEntry, mergeAudienceLog, mergeAudienceCombat } from '../../packages/client/src/utils/logAudience.ts';

const HIDE = { showMonsterNames: false };
const SHOW = { showMonsterNames: true };
const tokens = [
  { id: 'o', name: 'Orc Raider', label: 'Creature A' },
  { id: 'h', name: 'Hobgoblin Grunt', label: 'Creature B', hidden: true },
  { id: 'k', name: 'Kael', isPlayerControlled: true },
];

test('DM-side setup is the DM\'s only', () => {
  assert.deepEqual(routeLine('3 × Hobgoblin Grunt added to the map.', tokens, SHOW, { audience: 'dm' }), { publicText: null, dmText: '3 × Hobgoblin Grunt added to the map.' });
});

test('a line about a creature hidden from the players is the DM\'s only, whoever wrote it', () => {
  assert.deepEqual(routeLine('Hobgoblin Grunt moves 4 squares.', tokens, SHOW), { publicText: null, dmText: 'Hobgoblin Grunt moves 4 squares.' });
});

test('a line naming a creature the players know by its label: theirs with the label, the DM\'s in full', () => {
  assert.deepEqual(routeLine('Orc Raider hits Kael for 7.', tokens, HIDE), { publicText: 'Creature A hits Kael for 7.', dmText: 'Orc Raider hits Kael for 7.' });
  assert.deepEqual(routeLine('Orc Raider hits Kael for 7.', tokens, SHOW), { publicText: 'Orc Raider hits Kael for 7.', dmText: null });
  assert.deepEqual(routeLine('Kael uses Second Wind.', tokens, HIDE), { publicText: 'Kael uses Second Wind.', dmText: null });
});

test('a writer\'s own public wording wins (the DM\'s numbers stay with the DM)', () => {
  const r = routeLine('Orc Raider uses Axe (+7 vs AC): 1/1 hit.', tokens, SHOW, { publicText: 'Orc Raider uses Axe: 1/1 hit.' });
  assert.deepEqual(r, { publicText: 'Orc Raider uses Axe: 1/1 hit.', dmText: 'Orc Raider uses Axe (+7 vs AC): 1/1 hit.' });
});

test('combat entries: hidden → DM only; labelled → a masked public copy; an unseen attacker\'s hit on the party is heard', () => {
  assert.deepEqual(routeCombatEntry({ kind: 'move', actor: { name: 'Hobgoblin Grunt', tokenId: 'h' } }, tokens, SHOW), { audience: 'dm' });
  const pair = routeCombatEntry({ kind: 'power', actor: { name: 'Orc Raider', tokenId: 'o', side: 'enemy' }, targets: [{ name: 'Kael', side: 'pc' }] }, tokens, HIDE);
  assert.equal(pair.audience, 'pair');
  assert.deepEqual((pair as { publicEntry: { actor: { name: string; tokenId: string } } }).publicEntry.actor, { name: 'Creature A', tokenId: 'o', side: 'enemy' });
  const heard = routeCombatEntry({ kind: 'power', actor: { name: 'Hobgoblin Grunt', hidden: true, side: 'enemy' }, targets: [{ name: 'Kael', side: 'pc' }] }, tokens, SHOW);
  assert.equal(heard.audience, 'pair');
  assert.equal((heard as { publicEntry: { actor: { name: string } } }).publicEntry.actor.name, 'An unseen creature');
  assert.deepEqual(routeCombatEntry({ kind: 'power', actor: { name: 'Kael', side: 'pc' }, targets: [] }, tokens, HIDE), { audience: 'everyone' });
});

test('the DM\'s screen: the full line takes its public twin\'s place; DM-only lines are marked; order kept', () => {
  const t = (s: number) => ({ seconds: s });
  const merged = mergeAudienceLog(
    [{ id: 'p1', timestamp: t(1), message: 'Creature A hits Kael.' }, { id: 'p2', timestamp: t(3), message: 'Kael heals.' }],
    [{ id: 'p1', timestamp: t(1), message: 'Orc Raider hits Kael.', replaces: 'p1' }, { id: 'd1', timestamp: t(2), message: 'Grunt placed.', replaces: null }],
  );
  assert.deepEqual(merged.map(e => [e.message, e.audience ?? null]), [['Orc Raider hits Kael.', 'pair'], ['Grunt placed.', 'dm'], ['Kael heals.', null]]);
  const combat = mergeAudienceCombat([{ id: 'a', ts: 1 }, { id: 'b', ts: 3 }], [{ id: 'a', ts: 1, replaces: 'a' }, { id: 'c', ts: 2 }]);
  assert.deepEqual(combat.map(e => [e.id, e.audience ?? null]), [['b', null], ['c', 'dm'], ['a', 'pair']]);
});

test('wiring: every writer routes — logDoorEvent, the combat log, the dice; setup lines are tagged; the DM can remove and clear', () => {
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(page, /\? routeLine\(message, store\.tokens, tableNaming\(\), opts\)/);
  assert.match(page, /if \(route\.dmText != null\) await addDmLogEntry\(campaignId, \{ \.\.\.base, message: route\.dmText, timestamp: serverTimestamp\(\) \}, publicId\);/);
  // 0.8.363 (lane T1): and at a table run with the engine — only a delve writes every entry as it is.
  assert.match(page, /route: \(entry\) => \(isDm\.value && !isDelve\.value \? routeCombatEntry\(entry, store\.tokens, tableNaming\(\)\) : null\),/);
  assert.match(page, /added to the map\$\{v\.hidden \? ' \(hidden from the players\)' : ''\}\.`, undefined, undefined, \{ audience: 'dm' \}\);/);
  assert.equal((page.match(/Initiative rolled for [^\n]*\{ audience: 'dm' \}\);/g) ?? []).length, 3);
  assert.match(page, /hidden: !em\.ally && !!opts\.hidden,/);
  assert.match(page, /@delete-line="onDeleteLogLine"/);
  assert.match(page, /@clear-log="onClearLog"/);
  const dialog = readFileSync(new URL('../../packages/client/src/components/vtt/AddToMapDialog.vue', import.meta.url), 'utf8');
  assert.match(dialog, /data-testid="atm-place-hidden"/);
  const dice = readFileSync(new URL('../../packages/client/src/composables/useDice.ts', import.meta.url), 'utf8');
  assert.match(dice, /const shown = user \? \(diceOpts\.route \? diceOpts\.route\(named\) : named\) : null;/);
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  assert.match(rules, /match \/dmLog\/\{logId\} \{\s*allow read, update, delete: if isDMorCoDM\(\);/);
  assert.match(rules, /match \/dmCombatLog\/\{entryId\} \{\s*allow read, create, update, delete: if isDMorCoDM\(\);/);
});
