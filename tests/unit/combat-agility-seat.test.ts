/**
 * 0.8.318 — the seat's half of a user's Combat Agility (tracker Oewa6G0T6FF1iWSvIv3J): the engine offers an
 * opportunity-action card whose trigger is the provocation itself in the opportunity-attack window, beside the attack
 * (`provokeResponses`), and one that resolves "after the triggering enemy completes the action" is marked
 * `afterAction`. The bar points at the window; the window's button says when the card is made.
 *
 * Run: node --import tsx --test tests/unit/combat-agility-seat.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { powerButtonLabel, type ViewPower } from '../../packages/client/src/components/proving/engineUi.ts';

const read = (rel: string): string => readFileSync(new URL(rel, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const vttScript = read('../../packages/client/src/pages/VttPage.vue').match(/<script setup[^>]*>([\s\S]*?)<\/script>/)![1];

const card = (action: ViewPower['action']): ViewPower => ({
  id: 'pw-ca', name: 'Combat Agility', usage: { kind: 'atWill' }, expended: false, action, kind: 'attack',
  usable: true, area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
  vs: 'ac', attackBonus: 8, keywords: ['martial', 'weapon'],
} as ViewPower);

test('an opportunity card on the bar points at the opportunity-attack window', () => {
  const b = powerButtonLabel(card('opportunity'));
  assert.equal(b.label, 'On the banner');
  assert.equal(b.enabled, false);
  assert.match(b.hint, /when an enemy provokes an opportunity attack from you, the window offers it beside the attack/);
});

test('an immediate card keeps its reaction-banner hint', () => {
  assert.match(powerButtonLabel(card('immediateReaction')).hint, /reaction banner offers it when its trigger happens/);
});

test('the window names a card made after the provoking action ("after its move" / "after its attack")', () => {
  // 0.8.351 (O-CONJ-C): a card's provoking stand-up says "stand-up" (`provokedAct`).
  assert.match(vttScript, /o\.afterAction \? ` \(after its \$\{d\.provokedBy === 'move' \? 'move' : d\.provokedAct === 'standUp' \? 'stand-up' : 'attack'\}\)` : ''/);
});
