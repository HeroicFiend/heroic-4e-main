/**
 * 0.8.308 — the seat's half of a build rider (a user's Whirling Slayer, tracker vDb5q5zQ0LgmCvES5Exh).
 *
 * The compendium prints a build's change to a card under the FEATURE'S OWN NAME, as an indented field:
 *   Whirling Step     " Whirling Slayer":   "The number of squares you shift equals your Dexterity modifier."
 *   Thundering Howl   " Thunderborn Wrath": "The number of squares you push each enemy equals your Constitution modifier."
 * `withFeatureRiderLines` (0.8.290, 0.8.295) folds such a field into the Effect line — but only for a character
 * who HAS the feature. These rows pin that gate and the compiler's end of it together: a Whirling Slayer's
 * Whirling Step shifts Dexterity-modifier squares, anyone else's shifts the printed 2.
 *
 * Run: node --import tsx --test tests/unit/build-rider-distance-20260919.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { withFeatureRiderLines } from '../../packages/client/src/proving/heroSetup.ts';
import { compilePcPower } from '../../packages/shared/src/combat/compilePcPower.ts';
import type { Effect } from '../../packages/shared/src/combat/types.ts';

const ABILITIES = { str: 20, con: 16, dex: 16, int: 10, wis: 12, cha: 8 } as const;

const WHIRLING_STEP_EFFECT = 'You shift 2 squares. If the attack hit, you deal 1[W] damage (off-hand weapon) '
  + 'to one or two enemies that are adjacent to you at some point during the shift.';

/** The indented field exactly as the compendium keys it (note the leading space). */
const WHIRLING_STEP_FIELDS = { ' Whirling Slayer': 'The number of squares you shift equals your Dexterity modifier.' };

function whirlingStep(features: string[]): { effect: Effect[]; notAutomated: string[]; printed: string | null } {
  const effectLine = withFeatureRiderLines(WHIRLING_STEP_EFFECT, WHIRLING_STEP_FIELDS, features.map(name => ({ name })));
  const out = compilePcPower({
    id: 'ID_FMP_POWER_5215', name: 'Whirling Step',
    usage: 'Encounter', usageRaw: 'Encounter', actionType: 'Standard action',
    attackType: 'Melee', rangeLine: 'Melee weapon', keywords: ['Primal', 'Weapon'],
    className: 'Barbarian', level: 3, target: 'One creature',
    attackLine: 'Strength vs. AC (main weapon)', hitLine: '1[W] + Strength modifier damage.',
    missLine: null, effectLine, requirementLine: 'You must be wielding two melee weapons.',
    computedAttackBonus: 0, computedDamageExpression: null, targetDefense: 'AC', type: 'Attack',
  } as never, { level: 5, abilities: ABILITIES, className: 'barbarian' } as never);
  return { effect: out.def.effect, notAutomated: out.def.notAutomated ?? [], printed: out.def.text?.effect ?? null };
}

describe('0.8.308 — a build rider keyed under the feature name reaches the compiler', () => {
  it('folds the field in only for a character who has the feature', () => {
    const withIt = withFeatureRiderLines(WHIRLING_STEP_EFFECT, WHIRLING_STEP_FIELDS, [{ name: 'Whirling Slayer' }]);
    assert.match(withIt ?? '', /equals your Dexterity modifier/);
    const without = withFeatureRiderLines(WHIRLING_STEP_EFFECT, WHIRLING_STEP_FIELDS, [{ name: 'Thunderborn Wrath' }]);
    assert.equal(without, WHIRLING_STEP_EFFECT, 'another build gets the printed card');
  });

  it("a Whirling Slayer's Whirling Step shifts Dexterity-modifier squares", () => {
    const { effect, notAutomated, printed } = whirlingStep(['Whirling Slayer']);
    const shift = effect[0] as Extract<Effect, { kind: 'shift' }>;
    assert.equal(shift.kind, 'shift');
    assert.equal(shift.squares, 0);
    assert.equal(shift.ability, 'dex', 'Dexterity 16 → a 3-square shift at the table');
    assert.deepEqual(notAutomated, [], 'the rider is applied, not reported');
    assert.match(printed ?? '', /equals your Dexterity modifier/, 'the card still shows the sentence');
  });

  it('any other build keeps the printed 2', () => {
    const { effect, notAutomated } = whirlingStep(['Thunderborn Wrath']);
    const shift = effect[0] as Extract<Effect, { kind: 'shift' }>;
    assert.equal(shift.squares, 2);
    assert.equal(shift.ability, undefined);
    assert.deepEqual(notAutomated, []);
  });
});
