/**
 * Lane-4 adversarial probe for the Sustain label reader
 * (packages/client/src/components/powercards/types.ts, cardFromEntry),
 * specifically the one case tests/unit/sustain-label.test.ts does not
 * cover: a power whose fields carry BOTH a plain "Sustain" key and a
 * "Sustain Minor" key at once.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cardFromEntry } from '../../packages/client/src/components/powercards/types.js';

// RESOLVED in the 0.8.314 fix round: the labelled key wins. A sustain
// instruction always costs an action; a bare "Sustain" beside a labelled one
// is the same instruction with the action left off, so the labelled one is
// the card's line and the bare key is consumed rather than printed again.
test('pick order: "Sustain Minor" wins over a bare "Sustain" when both are present', () => {
  const card = cardFromEntry({
    name: 'Dual Sustain Test',
    fields: { Sustain: 'Plain sustain text.', 'Sustain Minor': 'Minor sustain text.' },
  } as never);
  assert.equal(card.sustain, 'Minor sustain text.', 'the labelled key is the one that says what it costs');
  assert.equal(card.sustainLabel, 'Sustain Minor');
});

test('the bare key does not print a second time; two LABELLED variants still do', () => {
  // A comment above the `pick` in cardFromEntry says an "unchosen variant (a
  // power with BOTH 'Sustain Minor' and 'Sustain Standard')" should "fall
  // through to extraLines instead of vanishing". That intent is for two
  // sustain ACTIONS landing together — two different costs, both worth
  // printing — and it still holds. A bare "Sustain" beside a labelled one is
  // not that: it is the same instruction unlabelled, and printing it twice
  // was the duplicate this probe found. It is consumed now.
  const card = cardFromEntry({
    name: 'Dual Sustain Test',
    fields: { Sustain: 'Plain sustain text.', 'Sustain Minor': 'Minor sustain text.' },
  } as never);
  assert.equal((card.extraLines ?? []).find(l => /^sustain/i.test(l.key)), undefined,
    'the bare Sustain key does not resurface as an extra stat line');

  const variants = cardFromEntry({
    name: 'Two Variant Sustain',
    fields: { 'Sustain Minor': 'Minor text.', 'Sustain Standard': 'Standard text.' },
  } as never);
  assert.equal(variants.sustainLabel, 'Sustain Minor', 'Minor is read before Standard');
  const standardExtra = (variants.extraLines ?? []).find(l => l.key === 'Sustain Standard');
  assert.ok(standardExtra, 'Standard falls through to an extra line, matching the documented intent');
  assert.equal(standardExtra!.text, 'Standard text.');
});
