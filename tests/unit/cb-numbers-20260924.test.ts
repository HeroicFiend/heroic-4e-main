/**
 * The .dnd4e round trip's last number gaps (0.8.317 round 2's lane N, finished in 0.8.318):
 * - Fighter_Assassin_21: the Rhythm Blade +4's "While you wield this weapon in your off hand, your shield bonus to
 *   AC and Reflex increases by 1" — rules a bare AC +1 / Reflex +1 — now counts in the off hand only, the way the
 *   Character Builder stamps it (`wearing="offhand-magic item:<id>"`).
 * - Fighter_Assassin_21: Silent Hunter's +1 Perception / +1 Stealth counted twice (the background element carries
 *   the benefit since migration 050, and the save also carries the benefit pick).
 * - The export waits for the gear's rules instead of writing a sheet with the armor missing.
 *
 * Run: node --import tsx --test tests/unit/cb-numbers-20260924.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { gateItemRulesByProperty } from '../../packages/shared/src/interpreter/equipment-rules.ts';
import { backgroundBenefitRules } from '../../packages/shared/src/interpreter/background-benefit.ts';
import { checkWearing } from '../../packages/shared/src/interpreter/requires-checker.ts';
import { createContext } from '../../packages/shared/src/interpreter/context.ts';
import type { RuleNode } from '../../packages/shared/src/interpreter/types.ts';

const RHYTHM = 'ID_FMP_MAGIC_ITEM_6988';
const stat = (name: string, value: string, extra: Record<string, string> = {}): RuleNode =>
  ({ tag: 'statadd', attrs: { name, value, ...extra } } as RuleNode);

test('the Rhythm Blade\'s bare AC and Reflex rules take its printed off-hand condition', () => {
  const rules = [stat('AC', '+1'), stat('Reflex Defense', '+1'), stat('ID_FMP_ITEM_SET_3 Set Count', '+1', { type: 'Rhythm Blade' })];
  const gated = gateItemRulesByProperty(rules, [
    { stat: 'AC', value: 1, equipCondition: 'offHand' },
    { stat: 'Reflex Defense', value: 1, equipCondition: 'offHand' },
  ], RHYTHM)!;
  assert.equal(gated[0].attrs.wearing, `offhand-magic item:${RHYTHM}`);
  assert.equal(gated[1].attrs.wearing, `offhand-magic item:${RHYTHM}`);
  assert.equal(gated[2].attrs.wearing, undefined, 'a rule the sentence does not restate is left alone');
  // No printed condition: nothing moves.
  assert.equal(gateItemRulesByProperty(rules, [{ stat: 'AC', value: 1 }], RHYTHM), rules);
  // A rule that already has a gate keeps it.
  const own = [stat('AC', '+1', { wearing: 'DUAL-WIELDING:' })];
  assert.equal(gateItemRulesByProperty(own, [{ stat: 'AC', value: 1, equipCondition: 'offHand' }], RHYTHM), own);
});

test('the off-hand item condition reads the held item or the enchantment on it, in that hand only', () => {
  const ctx = createContext();
  ctx.equipment = {
    mainHand: { internalId: 'ID_FMP_WEAPON_SHORT_SWORD', name: 'Short sword' },
    offHand: { internalId: 'ID_FMP_WEAPON_57', name: 'Parrying dagger', enchantmentInternalId: RHYTHM, isOffHand: true },
  } as typeof ctx.equipment;
  assert.equal(checkWearing(`offhand-magic item:${RHYTHM}`, ctx), true);
  assert.equal(checkWearing(`mainhand-magic item:${RHYTHM}`, ctx), false);
  assert.equal(checkWearing(`magic item:${RHYTHM}`, ctx), true, 'any hand');
  ctx.equipment = {
    mainHand: { internalId: 'ID_FMP_WEAPON_57', name: 'Parrying dagger', enchantmentInternalId: RHYTHM },
    offHand: { internalId: 'ID_FMP_WEAPON_SHORT_SWORD', name: 'Short sword', isOffHand: true },
  } as typeof ctx.equipment;
  assert.equal(checkWearing(`offhand-magic item:${RHYTHM}`, ctx), false, 'in the main hand the blade gives nothing');
});

test('a background benefit pick adds only what the background element does not already carry', () => {
  const background = [stat('Perception', '+1', { type: 'Background' }), stat('Stealth', '+1', { type: 'Background' })];
  const pick = [stat('Perception', '+1'), stat('Stealth', '+1'), { tag: 'select', attrs: { type: 'Language', number: '1' } } as RuleNode];
  const left = backgroundBenefitRules(pick, background);
  assert.deepEqual(left.map(n => n.tag), ['select'], 'the two bonuses count once; the language pick stays');
  assert.equal(backgroundBenefitRules(pick, []), pick, 'a background with no rules leaves its pick untouched');
});

test('the export waits for the store\'s equipment reads, and says so when that takes a while', () => {
  const src = readFileSync('packages/client/src/composables/useExport.ts', 'utf8');
  const i = src.indexOf('hydration.equipmentHydrated(60_000)');
  assert.ok(i > 0 && i < src.indexOf('await settleSheet();', i), 'before the numbers settle');
  assert.match(src, /Waiting for your gear's rules to load before exporting/);
  const store = readFileSync('packages/client/src/stores/builder-v3.ts', 'utf8');
  assert.match(store, /async function equipmentHydrated\(timeoutMs: number\): Promise<boolean>/);
});
