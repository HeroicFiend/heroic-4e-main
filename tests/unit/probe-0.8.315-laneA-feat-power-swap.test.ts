/**
 * Lane A adversarial probes, 0.8.315 item 4 — the feat-power-swap READER (`readFeatPowerSwap`,
 * `featPowerSwapsFrom`). Extends feat-power-swap-reader-20260921.test.ts, which already covers: both real
 * prod pairs (Improved Razor Storm, Shade/Krinth Heritage), the three slot-swap shapes reading as null, a
 * feat with no such sentence, a null description, `featPowerSwapsFrom` reading off a build's features, and
 * the registry fallback for a description that did not load. This file probes what that file does not: an
 * apostrophe inside the matched power name (the regex explicitly allows one), an empty-string description,
 * and a sentence that would replace a power with itself.
 *
 * Run: npx tsx --test tests/unit/probe-0.8.315-laneA-feat-power-swap.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { featPowerSwapsFrom, readFeatPowerSwap } from '../../packages/client/src/proving/featPowerSwaps.js';

test('an apostrophe INSIDE the matched power name (the "named outright" shape) — NAME allows [A-Za-z\' -]', () => {
  // Synthetic (not a prod quote): exercises the regex's own apostrophe allowance in the captured group, not
  // just cosmetics on the feat's own name.
  const text = "You gain a +2 feat bonus to Stealth checks.\r\tReplace your fey step racial power with the raven's shadow power.";
  const swap = readFeatPowerSwap('Raven Heritage', text);
  assert.ok(swap, 'the sentence was read despite the apostrophe inside the captured name');
  assert.equal(swap!.replaces, 'fey step');
  assert.equal(swap!.powerName, "raven's shadow", 'the apostrophe survives into the captured power name');
});

test('an apostrophe in the FEAT\'s own name (the "with the following power" shape) rides straight through to powerName', () => {
  const text = 'Replace your aegis power with the following power.';
  const swap = readFeatPowerSwap("Guardian's Aegis", text);
  assert.ok(swap);
  assert.equal(swap!.feat, "guardian's aegis", 'norm() only lowercases/trims — the apostrophe is not stripped');
  assert.equal(swap!.replaces, 'aegis');
  assert.equal(swap!.powerName, "Guardian's Aegis", 'the feat\'s own name (apostrophe intact) becomes the power name');
});

test('an empty-string description takes the SAME early exit as a null one (no incremental risk, verified rather than assumed)', () => {
  assert.equal(readFeatPowerSwap('Improved Razor Storm', ''), null);
  assert.equal(readFeatPowerSwap('Improved Razor Storm', '   '), null, 'whitespace-only collapses the same way');
});

test('a sentence that would replace a power with ITSELF reads as no swap, not a self-referential pair', () => {
  // "Replace your razor storm racial power with the razor storm power." — same name on both sides. Source
  // comment at featPowerSwaps.ts:89 says this is deliberately rejected ("a sentence that replaces a power
  // with itself says nothing"); no existing test exercised it.
  const text = 'Replace your razor storm racial power with the razor storm power.';
  const swap = readFeatPowerSwap('Some Feat', text);
  assert.equal(swap, null, 'CONFIRMED: self-referential swap is rejected, not returned as a no-op pair');
});

test('featPowerSwapsFrom: the self-referential feat contributes nothing, and does not shadow a real pair after it', () => {
  const IMPROVED_RAZOR_STORM = 'Replace your razor storm power with the following power.';
  const swaps = featPowerSwapsFrom([
    { name: 'Self Ref', text: 'Replace your razor storm racial power with the razor storm power.' },
    { name: 'Improved Razor Storm', text: IMPROVED_RAZOR_STORM },
  ]);
  assert.deepEqual(swaps.map(s => s.feat), ['improved razor storm'], 'the self-referential entry produced no row at all');
});

test('a feat name that is itself just whitespace reads as no swap, same as an empty one', () => {
  assert.equal(readFeatPowerSwap('   ', 'Replace your razor storm power with the following power.'), null);
});
