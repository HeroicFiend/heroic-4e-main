/**
 * 0.8.363 verify lane (zkYg1hhH): a hybrid with Paragon Multiclassing (or a power-swap feat) whose slot
 * holds the only power of its class cannot swap that slot — PHB3 p.135 keeps one power of each hybrid class per
 * category — and the picker already left the second class's powers out of such a slot. But the At-Will group's note
 * still said "open any slot here — Druid at-will powers are in its list": a dwarf bard|cleric 11 (two at-wills, one
 * of each class) opened either slot and found no druid power, with nothing saying why. The note now reads each slot
 * the way the picker reads it (hybridAtWillGapAt / requiredHalvesForGap, moved out of the Powers step) and names the
 * closed slots, or says no slot can take the swap.
 * The headless probe scripts/qa-tmp/r363/v2-item02-pmc.mjs shows both notes on the reported build (human and dwarf).
 *
 * Run: node --import tsx --test tests/unit/hybrid-multiclass-swap-note-1205.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { hybridAtWillGapAt, requiredHalvesForGap } from '../../packages/client/src/utils/hybridPowerPairing.ts';

const parents = ['bard', 'cleric'];
const required = (halves: Array<string | null>, idx: number, granted: string[] = [], level1 = halves.map((_, i) => i)) =>
  requiredHalvesForGap(hybridAtWillGapAt({ parents, level1Indices: level1, halfAt: (i) => halves[i] ?? null, grantedAtWillHalves: granted }, idx), parents.length);

test('two at-wills, one of each class: each slot must stay its class (no swap)', () => {
  const halves = ['cleric', 'bard'];
  assert.deepEqual(required(halves, 0), ['cleric']);
  assert.deepEqual(required(halves, 1), ['bard']);
});

test('a human\'s three at-wills (cleric, bard, cleric): the only bard is locked, either cleric can be swapped', () => {
  const halves = ['cleric', 'bard', 'cleric'];
  assert.equal(required(halves, 0), null);
  assert.deepEqual(required(halves, 1), ['bard']);
  assert.equal(required(halves, 2), null);
});

test('a granted at-will attack covers its class (an Executioner half): the other slots are free', () => {
  assert.equal(required(['cleric', 'bard'], 1, ['bard']), null);
});

test('both slots empty binds nothing; a later (non-level-1) at-will slot is never bound', () => {
  assert.equal(required([null, null], 0), null);
  assert.equal(required(['cleric', 'bard', null], 2, [], [0, 1]), null);
});

test('the Powers step reads the swap note and the picker note from the same rule', () => {
  const src = fs.readFileSync('packages/client/src/components/builder/steps/PowersStep.vue', 'utf8');
  assert.match(src, /hybridAtWillGapAt\(\{/);
  assert.match(src, /return requiredHalvesForGap\(hybridAtWillGap\(idx\)/);
  assert.match(src, /if \(usage === 'At-Will'\) return !!atWillRequiredClassesAt\(idx\);/);
  assert.match(src, /data-testid="mc-swap-note"/);
  assert.match(src, /hybridSwapClosed\[usage\]\?\.all/);
  assert.match(src, /no slot here can take a \{\{ store\.multiclassClassName \}\}/);
  assert.match(src, /v-if="activeSlotSwapClosed">, so it cannot take a/);
});
