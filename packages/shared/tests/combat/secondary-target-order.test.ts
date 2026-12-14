/**
 * The secondary-target window: enemies first, allies marked.
 *
 * Passing Attack's secondary target is "one creature other than the primary
 * target", and in 4e a creature may be an ally — so the candidate SET stays
 * exactly as the rules leave it. The ORDER is not a rule, and sorting by
 * distance alone (`attack.ts`) put a party member at the head of the list
 * whenever they stood as close as the nearest enemy, with nothing in the row
 * to distinguish them. Pass 68's harness clicked candidate #1 and made a
 * fighter swing at his own cleric.
 *
 * Enemies now sort ahead of allies; distance and then id still break ties
 * inside each group. The banner marks an ally "(ally)".
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { byCodePoint } from '../../src/combat/compare.js';

const attackSrc = readFileSync(new URL('../../src/combat/engine/attack.ts', import.meta.url), 'utf8');

/** The real comparator out of the secondary-window block. */
const comparator = (() => {
  const anchor = attackSrc.indexOf('choose the secondary attack target');
  assert.ok(anchor > 0, 'the secondary window was not found');
  const from = attackSrc.lastIndexOf('.sort((a, b) =>', anchor);
  assert.ok(from > 0, 'the secondary window has no sort');
  const end = attackSrc.indexOf(');', from);
  const body = attackSrc.slice(from + '.sort('.length, end);
  // 0.8.330 (review fixes 2): the id tie-break is the engine's code-unit comparator (combat/compare.ts).
  const fn = new Function('actor', 'distanceBetween', 'byCodePoint', `return (${body});`);
  return (actor: unknown, distanceBetween: unknown) => fn(actor, distanceBetween, byCodePoint);
})();

interface C { id: string; side: string; d: number }

function order(actor: { side: string }, list: C[]): string[] {
  const distanceBetween = (_a: unknown, c: C) => c.d;
  return [...list].sort(comparator(actor, distanceBetween)).map(c => c.id);
}

describe('secondary attack — candidate order', () => {
  const actor = { side: 'party' };

  it('an equidistant ally sorts after the enemy', () => {
    // Exactly pass 68's shape: the cleric and the bandit both one square away.
    assert.deepEqual(
      order(actor, [
        { id: 'a-cleric', side: 'party', d: 1 },
        { id: 'z-bandit', side: 'enemy', d: 1 },
      ]),
      ['z-bandit', 'a-cleric'],
      'the enemy leads even though the ally sorts first by id',
    );
  });

  it('a nearer ally still sorts after a farther enemy — the group decides first', () => {
    assert.deepEqual(
      order(actor, [
        { id: 'cleric', side: 'party', d: 1 },
        { id: 'bandit', side: 'enemy', d: 4 },
      ]),
      ['bandit', 'cleric'],
    );
  });

  it('inside each group, distance then id still decide', () => {
    assert.deepEqual(
      order(actor, [
        { id: 'b-ally', side: 'party', d: 1 },
        { id: 'a-ally', side: 'party', d: 1 },
        { id: 'far-foe', side: 'enemy', d: 5 },
        { id: 'b-foe', side: 'enemy', d: 2 },
        { id: 'a-foe', side: 'enemy', d: 2 },
      ]),
      ['a-foe', 'b-foe', 'far-foe', 'a-ally', 'b-ally'],
    );
  });

  it('the candidate SET is untouched — an ally is still a legal secondary target', () => {
    const all = [
      { id: 'cleric', side: 'party', d: 1 },
      { id: 'bandit', side: 'enemy', d: 1 },
    ];
    assert.equal(order(actor, all).length, all.length,
      'sorting must not drop the ally: "one creature other than the primary target" includes them');
    // And the engine still builds the set with the card's own filter.
    const block = attackSrc.slice(attackSrc.lastIndexOf('const candidates', attackSrc.indexOf('choose the secondary attack target')),
      attackSrc.indexOf('choose the secondary attack target'));
    assert.doesNotMatch(block, /side !== actor\.side/,
      'no side FILTER may creep in — the fix is ordering and labelling, not narrowing the rule');
  });

  it('the banner marks an ally in the list', () => {
    const vtt = readFileSync(new URL('../../../client/src/pages/VttPage.vue', import.meta.url), 'utf8');
    const arm = vtt.slice(vtt.indexOf("case 'chooseTarget':", vtt.indexOf('const provingDecisionBeat')));
    const line = arm.slice(0, arm.indexOf('\n    case '));
    assert.match(line, /\(ally\)/, 'an ally candidate carries a visible marker');
    assert.match(line, /sideOfIsMine\(id\)/, 'the marker is decided by side, not by name');
    assert.match(vtt, /const sideOfIsMine = \(id: string\): boolean =>[\s\S]{0,220}c\.side === me\.side && c\.id !== me\.id/,
      'the seat itself is not marked as its own ally');
  });
});
