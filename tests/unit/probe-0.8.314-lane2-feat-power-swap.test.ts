/**
 * Lane 2 adversarial probe — 0.8.314 claim 6 (Improved Razor Storm feat power swap): a END-TO-END check that
 * the swap's fields actually change what `compilePcPower` produces, not just what `featPowerSwapFields` hands
 * back raw. The pinned lane test (tests/unit/feat-power-swap-20260920.test.ts) stops at the raw return value;
 * this probe carries it through the compiler, using the REAL prod Razor Storm (ID_FMP_POWER_5599, racial,
 * Close burst 1) and Improved Razor Storm (ID_FMP_POWER_5600, feat, Close burst 2) field sets.
 *
 * Run: node --import tsx --test tests/unit/probe-0.8.314-lane2-feat-power-swap.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { featPowerSwapFields, featPowerSwapFor, featPowerSwapsFrom } from '../../packages/client/src/proving/featPowerSwaps.js';

/** 0.8.315: the swap list a build carrying these feature names resolves to. */
const swapsFor = (names: string[]) => featPowerSwapsFrom(names.map(name => ({ name })));
import { compilePcPower, type PcPowerInput } from '../../packages/shared/src/combat/compilePcPower.js';

const ABILITIES = { str: 18, con: 13, dex: 12, int: 10, wis: 11, cha: 8 };

/** The printed racial power exactly as prod carries it, ID_FMP_POWER_5599. */
const RAZOR_STORM: Record<string, string> = {
  Hit: '1d6 + Strength, Constitution, or Dexterity modifier damage.',
  Attack: 'Strength + 2, Constitution + 2, or Dexterity + 2 vs. Reflex.',
  Display: 'Bladeling Racial Power',
  Targets: 'Each creature in burst',
  'Action Type': 'Minor Action', 'Attack Type': 'Close burst 1', 'Power Usage': 'Encounter',
};

/** The feat's own replacement, ID_FMP_POWER_5600 (as the pinned test already fixtures it). */
const IMPROVED_RAZOR_STORM: Record<string, string> = {
  Hit: '1d8 + Dexterity modifier damage, and ongoing 5 damage (save ends).',
  Attack: 'Strength + 2 vs. Reflex, Constitution +2 vs. Reflex, or Dexterity + 2 vs. Reflex',
  Display: 'Feat Power',
  Targets: 'Each creature in burst',
  'Action Type': 'Minor Action', 'Attack Type': 'Close burst 2', 'Power Usage': 'Encounter',
};

function compileFromPrinted(fields: Record<string, string>, name = 'Razor Storm'): ReturnType<typeof compilePcPower>['def'] {
  const input = {
    id: 'pw-razor-storm', name,
    usage: fields['Power Usage'], usageRaw: fields['Power Usage'],
    actionType: fields['Action Type'], attackType: fields['Attack Type'], rangeLine: fields['Attack Type'],
    keywords: (fields.Keywords ?? '').split(',').map(s => s.trim()).filter(Boolean),
    className: 'bladeling racial', level: 5,
    target: fields.Targets ?? fields.Target ?? null,
    attackLine: fields.Attack ?? null, hitLine: fields.Hit ?? null, missLine: null,
    effectLine: fields.Effect ?? null, triggerLine: null, specialLine: fields.Special ?? null,
    requirementLine: null, sustainLine: null,
    computedAttackBonus: null, computedDamageExpression: null,
    targetDefense: null, type: fields['Power Type'] ?? 'Racial Power',
  } as unknown as PcPowerInput;
  return compilePcPower(input, { level: 5, abilities: ABILITIES } as never).def;
}

test('(a) the replacement fields, carried through the compiler: burst 2, the feat\'s own hit line, same id/usage', () => {
  const swap = featPowerSwapFor('Razor Storm', swapsFor(['Improved Razor Storm']))!;
  const swapped = featPowerSwapFields(swap, IMPROVED_RAZOR_STORM)!;
  assert.ok(swapped, 'the swap fields resolved');
  // Compile with the SWAPPED fields, but the same card id the sheet's printed power keeps (the point of a
  // swap is that it is still "the same card slot", not a new independent power).
  const def = compileFromPrinted({
    Hit: swapped.hitLine!, Attack: swapped.attackLine!, Targets: swapped.target!,
    'Action Type': swapped.actionType!, 'Attack Type': swapped.attackType!, 'Power Usage': swapped.usage!,
  }, swapped.name);
  assert.equal(def.id, 'pw-razor-storm', 'same card id as the printed power it replaces');
  assert.equal(def.name, 'Improved Razor Storm');
  assert.equal(def.area.kind, 'closeBurst');
  assert.equal((def.area as { size: number }).size, 2, 'burst 2 (the feat), not burst 1 (the racial power)');
  assert.equal(def.usage.kind, 'encounter');
  assert.ok(def.hit.some(e => e.kind === 'damage'), 'the feat\'s own hit line compiled');
  assert.ok(def.hit.some(e => e.kind === 'ongoing'), 'the ongoing 5 from the feat compiled too');
});

test('(b) the fetch fails (undefined fields): the printed card compiles UNCHANGED — still burst 1', () => {
  const swap = featPowerSwapFor('Razor Storm', swapsFor(['Improved Razor Storm']))!;
  const swapped = featPowerSwapFields(swap, undefined);
  assert.equal(swapped, null, 'no swap fields — the printed power stands');
  // Hero Setup's own fallback: compile straight from the PRINTED fields when the swap fails.
  const def = compileFromPrinted(RAZOR_STORM, 'Razor Storm');
  assert.equal(def.area.kind, 'closeBurst');
  assert.equal((def.area as { size: number }).size, 1, 'still the printed racial burst 1');
  assert.match(def.hit.find(e => e.kind === 'damage') ? JSON.stringify(def.hit) : '', /1d6/, 'still the racial 1d6, not the feat\'s 1d8');
});

test('(c) the replacement\'s fields arrive with no Hit line (only a bare range/usage): no crash, the printed hit is kept', () => {
  const swap = featPowerSwapFor('Razor Storm', swapsFor(['Improved Razor Storm']))!;
  // A malformed/partial compendium row — the exact shape the new guard in featPowerSwaps.ts exists for.
  const bareRow: Record<string, string> = { 'Attack Type': 'Close burst 2', 'Power Usage': 'Encounter', 'Action Type': 'Minor Action' };
  const swapped = featPowerSwapFields(swap, bareRow);
  assert.equal(swapped, null, 'a card with neither Hit nor Effect is not seated — nothing to DO with it');
  // Hero Setup falls back to the printed card exactly as in case (b); compiling it must not throw.
  assert.doesNotThrow(() => compileFromPrinted(RAZOR_STORM, 'Razor Storm'));
  const def = compileFromPrinted(RAZOR_STORM, 'Razor Storm');
  assert.equal((def.area as { size: number }).size, 1, 'the printed racial power\'s burst 1 is kept, not silently dropped to nothing');
  assert.ok(def.hit.length > 0, 'the printed hit line is still there — nothing was lost by the failed swap');
});

test('(c-control) a replacement whose fields carry only an Effect line (no Hit) IS accepted — either line is enough', () => {
  const swap = featPowerSwapFor('Razor Storm', swapsFor(['Improved Razor Storm']))!;
  const utilityRow: Record<string, string> = { 'Attack Type': 'Close burst 2', 'Power Usage': 'Encounter', Effect: 'You shift 1 square.' };
  const swapped = featPowerSwapFields(swap, utilityRow);
  assert.ok(swapped, 'an Effect-only replacement is still a playable card');
  assert.doesNotThrow(() => compileFromPrinted({ Effect: swapped!.effectLine!, 'Attack Type': swapped!.attackType!, 'Power Usage': swapped!.usage!, Targets: 'Each creature in burst' }, swapped!.name));
});
