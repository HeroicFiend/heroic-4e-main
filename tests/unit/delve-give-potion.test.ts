/**
 * Handing a potion to the hero standing next to you.
 *
 * 1K4AM2oxMO67L0ylrLUN: "is there a way to give my ally a potion?" There was not. The engine's
 * `DrinkPotion` has carried an optional `targetId` since Session A and 0.8.307 made it the RC rule —
 * ADMINISTER A POTION is a standard action, the creature "must be adjacent … and must be either helpless or
 * willing", the surge and the hit points are the drinker's and the potion comes off the giver's belt — but no
 * client had ever sent one, so every potion in the game was drunk by whoever carried it.
 *
 * These rows are the seat's half: who is offered, what the button says, and that the press sends the target.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { potionRecipients, givePotionButton, STANDARD_ACTION_BUTTONS } from '../../packages/client/src/components/proving/engineUi.ts';

const ME = { id: 'hero-1', side: 'party' };

const rows = [
  { id: 'hero-1', name: 'Vultryx', side: 'party', kind: 'pc', wound: 'healthy', distance: 0, surges: 9 },
  { id: 'hero-2', name: 'Rusk', side: 'party', kind: 'pc', wound: 'bloodied', distance: 1, surges: 4 },
  { id: 'hero-3', name: 'Mira', side: 'party', kind: 'pc', wound: 'down', distance: 1, surges: 2, dying: true },
  { id: 'hero-4', name: 'Далеко', side: 'party', kind: 'pc', wound: 'healthy', distance: 2, surges: 6 },
  { id: 'corpse', name: 'Jan', side: 'party', kind: 'pc', wound: 'dead', distance: 1, surges: 0 },
  { id: 'orc', name: 'orc', side: 'enemy', kind: 'monster', wound: 'healthy', distance: 1, surges: 1 },
  { id: 'ward', name: 'Ward-stone', side: 'party', kind: 'object', wound: 'healthy', distance: 1 },
];

test('an adjacent ally is offered — standing or bleeding out; nobody else is', () => {
  const who = potionRecipients(ME, rows).map(r => r.id);
  assert.deepEqual(who, ['hero-2', 'hero-3'], 'exactly the adjacent, living, same-side creatures');
  assert.ok(!who.includes('hero-1'), 'the self-drink is its own button');
  assert.ok(!who.includes('hero-4'), 'a square away is not adjacent — the engine says so too');
  assert.ok(!who.includes('orc'), 'an enemy is not willing');
  assert.ok(!who.includes('ward'), 'a ward-stone cannot drink');
  assert.ok(!who.includes('corpse'), 'the dead are past a potion');
});

test('one candidate names them; several open the picker', () => {
  const one = potionRecipients(ME, rows.filter(r => r.id !== 'hero-3'));
  assert.equal(givePotionButton(one, 'standard', 10).label, 'Give a potion to Rusk');
  assert.equal(givePotionButton(potionRecipients(ME, rows), 'standard', 10).label, 'Give a potion…');
});

test('the button says what the press costs, from the engine’s own preview', () => {
  const one = potionRecipients(ME, rows.filter(r => r.id !== 'hero-3'));
  assert.match(givePotionButton(one, 'standard', 10).hint, /^Standard action: Rusk drinks it/);
  assert.match(givePotionButton(one, 'free', 10).hint, /^No action while exploring: Rusk drinks it/);
  assert.match(givePotionButton(one, 'standard', 10).hint, /regain 10 hp/);
});

test('a target with no surge left is still offered, and the button says why it will fail', () => {
  const surgeless = [{ id: 'hero-2', name: 'Rusk', side: 'party', kind: 'pc', wound: 'bloodied', distance: 1, surges: 0 }];
  const offered = potionRecipients(ME, surgeless);
  assert.equal(offered.length, 1, 'the engine refuses it by name — the seat does not hide the ally');
  assert.match(givePotionButton(offered, 'standard', 10).hint, /Rusk has no healing surge left to spend\./);
});

test('the delve wires the verb: a targeted DrinkPotion, gated on the standard action in a fight', () => {
  assert.ok(STANDARD_ACTION_BUTTONS.has('givePotion') === false,
    'the gate is passed per press (free while exploring), not by the blanket set');
  const vtt = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  assert.match(vtt, /cmd = \{ type: 'DrinkPotion', actorId: me\.id, consumableId: potion\.id, targetId \}/,
    'the press sends the target');
  assert.match(vtt, /add\('givePotion', give\.label, giveCmd, \{ targetId: one\?\.id, hint: give\.hint \}, inCombat \? 'standard' : 'free'\)/,
    'the button is added with the cost the engine charges');
  assert.match(vtt, /provingPickPotionTarget/, 'more than one neighbour opens a picker');
});
