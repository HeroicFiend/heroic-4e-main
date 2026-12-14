/**
 * 0.8.351 (lane O-GRAMMAR-C, item 2) — a seat's card window says which part of a partly read card stays by hand BEFORE it is
 * taken (`WindowOption.byHand` → `byHandWords` / `withByHandWords`, proving/triggerText.ts). The banner model in VttPage.vue
 * wraps its decision beat (`provingDecisionBeat` = `withByHandWords(provingDecisionBeatBase)`), outside the arms other banner
 * tests evaluate.
 *
 * Run: node --import tsx --test tests/unit/o-grammar-c-1105-by-hand-banner.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { byHandWords, withByHandWords } from '../../packages/client/src/components/proving/triggerText.ts';

const laugh = { powerId: 'laugh', label: 'Laugh it Off', actionCost: 'immediateInterrupt' as const, byHand: ['You gain a +2 power bonus to your next attack roll and damage roll against the triggering enemy made before the end of your next turn.'] };
const shield = { powerId: 'shield', label: 'Shield', actionCost: 'immediateInterrupt' as const };

test('byHandWords: the card and its clauses; nothing for a card that reads whole', () => {
  assert.equal(byHandWords([laugh, shield]), ' By hand if you take Laugh it Off: You gain a +2 power bonus to your next attack roll and damage roll against the triggering enemy made before the end of your next turn.');
  assert.equal(byHandWords([shield]), '');
  // An augment tier of the same card is not said twice.
  assert.equal(byHandWords([laugh, { ...laugh, label: 'Laugh it Off — augment 1 (1 pp)', augment: 1 }]).match(/Laugh it Off/g)?.length, 1);
});

test('withByHandWords: appended to a reaction / attack-roll / attack-hit window\'s sub-line; other beats unchanged', () => {
  const beat = { kind: 'decision', sub: 'You are hit. Press Laugh it Off to use it, or Let it go.', decision: { kind: 'reaction', options: [laugh] } };
  assert.match(withByHandWords(beat)!.sub!, /Let it go\. By hand if you take Laugh it Off: You gain a \+2/);
  const other = { kind: 'decision', sub: 'Double move?', decision: { kind: 'doubleMove', options: [laugh] } };
  assert.equal(withByHandWords(other), other);
  assert.equal(withByHandWords(null), null);
});

test('VttPage wraps its decision beat with withByHandWords', () => {
  const vue = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(vue, /const provingDecisionBeat = computed<BannerBeat \| null>\(\(\) => withByHandWords\(provingDecisionBeatBase\.value\)\);/);
});
