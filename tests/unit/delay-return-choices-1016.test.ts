/**
 * 0.8.342 (lane readings-1016) — the delve's Delay asks where to come back, and a crossing offer names its enemy.
 *
 * A player: "not sure how the 'delay' option works. is there a way to indicate an initiative value you want to delay to?"
 * RC p.241 (Delay): the delayer acts after any other creature's turn ends, and its initiative is then that position.
 * Pitted Flowstone: "Once per turn, you can deal 5 acid damage to an enemy when you enter its space by shifting." — a
 * shift through two enemies opens one window per enemy, and each must say which.
 *
 * Run: node --import tsx --test tests/unit/delay-return-choices-1016.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { delayReturnChoices } from '../../packages/client/src/components/proving/engineUi.ts';
import { describeTrigger } from '../../packages/client/src/components/proving/triggerText.ts';

const row = (id: string, name: string, initiative: number, extra: Record<string, unknown> = {}) => ({ id, name, initiative, wound: 'healthy' as const, ...extra });

test('the turns still to come before my initiative returns, in order, each with its count; next round marked', () => {
  // Order: orc 25, hero 20, goblin 12, wolf (the ranger's beast, acts on its owner's turn), kobold 5.
  const order = ['orc', 'hero', 'goblin', 'wolf', 'kobold'];
  const combatants = [
    row('orc', 'Orc', 25), row('hero', 'Hero', 20), row('goblin', 'Goblin', 12),
    row('wolf', 'Wolf', 12, { companion: { kind: 'beast', acts: 'ownersTurn' } }), row('kobold', 'Kobold', 5),
  ];
  assert.deepEqual(delayReturnChoices('hero', order, combatants as never).map(c => c.label), [
    'After Goblin (initiative 12)', 'After Kobold (initiative 5)', 'After Orc (initiative 25) — next round',
  ]);
});

test('the fallen and an unseen creature are not offered; a hero not in the order is offered nothing', () => {
  const order = ['hero', 'goblin', 'shade', 'kobold'];
  const combatants = [row('hero', 'Hero', 20), row('goblin', 'Goblin', 12, { wound: 'dead' }), row('kobold', 'Kobold', 5)];
  assert.deepEqual(delayReturnChoices('hero', order, combatants as never).map(c => c.id), ['kobold']);
  assert.deepEqual(delayReturnChoices('nobody', order, combatants as never), []);
});

test('a crossing window names the enemy whose space was entered', () => {
  assert.equal(describeTrigger('movedThroughEnemy', 'the orc'), "You moved into the orc's space.");
  assert.equal(describeTrigger('movedThroughEnemy'), "You moved into an enemy's space");
});

test('the bar: Delay opens the picker, Act now says the chosen turn', () => {
  const src = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(src, /case 'delay': cmd = await provingDelayPicker\(\); if \(!cmd\) return; break;/);
  assert.match(src, /\{ type: 'Delay', actorId: me\.id, \.\.\.\(pick !== 'later' \? \{ afterId: pick \} : \{\}\) \}/);
  assert.match(src, /Otherwise your turn starts by itself after/);
});
