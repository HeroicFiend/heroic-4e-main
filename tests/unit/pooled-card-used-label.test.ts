/**
 * A card backed by a shared POOL reads "Used" when the pool is empty.
 *
 * An optional-area power compiles to two cards on one encounter use
 * (Enlarged Dragon Breath's Blast 3 and Blast 5, pool
 * `optional-area:ID_FMP_POWER_1448`, `uses: 1`). Spending either empties the
 * pool — but neither card ever sets its own `expended` flag, and `usesLeft`
 * stays null, so `powerButtonLabel` read them as unspent and printed the
 * ordinary verb, disabled, with the real reason buried in the hint. The pass-69
 * journey receipt caught it:
 *
 *   cardsAfter: [{ name: "Dragon Breath",           usable: false, expended: false, usesLeft: null,
 *                  whyNot: "no optional-area:ID_FMP_POWER_1448 uses left" }, …]
 *
 * The pool's own count is the answer, and it sits on the seat beside the cards.
 * Pool ACCOUNTING is untouched — this is only what the button says.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { powerButtonLabel } from '../../packages/client/src/components/proving/engineUi.ts';

const POOL = 'optional-area:ID_FMP_POWER_1448';

/** The two optional-area siblings, exactly as the delve view emits them. */
const blast3 = {
  id: 'ID_FMP_POWER_1448', name: 'Dragon Breath', kind: 'attack', action: 'minor',
  usage: { kind: 'encounter', pool: POOL, uses: 1 }, expended: false, usesLeft: null,
  usable: false, whyNot: `no ${POOL} uses left`, area: { kind: 'closeBlast', size: 3 },
  targets: { count: 'each', filter: 'creature' },
} as never;
const blast5 = { ...(blast3 as object), id: `${'ID_FMP_POWER_1448'}:optional-area:close-blast-5`, name: 'Dragon Breath (Blast 5)', area: { kind: 'closeBlast', size: 5 } } as never;

test('both siblings read "Used" once the shared pool is empty', () => {
  for (const card of [blast3, blast5]) {
    const b = powerButtonLabel(card, { [POOL]: 0 });
    assert.equal(b.label, 'Used', `${(card as { name: string }).name} must read Used`);
    assert.equal(b.enabled, false);
    assert.equal(b.hint, `no ${POOL} uses left`, 'the hint still names the pool that is empty');
  }
});

test('while the pool holds a use, both siblings are offered normally', () => {
  const live = { ...(blast5 as object), usable: true, whyNot: undefined } as never;
  const b = powerButtonLabel(live, { [POOL]: 1 });
  assert.equal(b.label, 'Place template', 'a blast still places its template');
  assert.equal(b.enabled, true);
});

test('with no pools in hand the old reading stands — nothing is guessed', () => {
  // A caller that does not pass the seat's pools (or a card with no pool at
  // all) must behave exactly as before rather than inventing an answer.
  const b = powerButtonLabel(blast5);
  assert.equal(b.label, 'Place template', 'no pools passed: the card is judged on its own flags');
  assert.equal(b.enabled, false, 'and it is still not usable, because the view said so');
});

test('a card with its own uses is unaffected by the pool rule', () => {
  const healingWord = {
    id: 'hw', name: 'Healing Word', kind: 'utility', action: 'minor',
    usage: { kind: 'encounter', uses: 2 }, expended: false, usesLeft: 1,
    usable: true, area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'allyOrSelf' },
  } as never;
  assert.equal(powerButtonLabel(healingWord, {}).label, 'Place template');
  assert.equal(powerButtonLabel({ ...(healingWord as object), usesLeft: 0, usable: false } as never, {}).label, 'Used',
    'usesLeft 0 still reads Used, as it always did');
});

test('an at-will is never spent, pool or no pool', () => {
  const atWill = {
    id: 'aw', name: 'Cleave', kind: 'attack', action: 'standard',
    usage: { kind: 'atWill' }, expended: false, usesLeft: 0, usable: true,
    area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'creature' },
  } as never;
  assert.equal(powerButtonLabel(atWill, { [POOL]: 0 }).label, 'Choose targets');
});

test('the seat hands its pools to the label', () => {
  const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(vtt, /powerButtonLabel\(provingViewPower\(power\.id\), provingActingActor\.value\?\.pools \?\? null\)/,
    'provingButtonLabel must pass the acting seat\'s pools');
});
