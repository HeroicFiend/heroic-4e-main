/**
 * 0.8.309 — the superior property's `requires` is a real gate.
 *
 * 0.8.308 shipped the enchantment half of a user's ticket (m6rai8zCpEpFujka8QYR) and said so in the
 * changelog: "The training feat is not yet required for the bonus." This is that half.
 *
 * Prod data, /api/entries/74ebcce9… (ID_FMP_SUPERIOR_IMPLEMENT_100, category 'superior-implement'):
 *
 *   <statadd name="implement:attack(Accurate orb)" value="+1" type="Superior Implement"
 *            requires="Superior Implement Training (Accurate orb)" />
 *
 * The slot badge already read the feat ("Requires Superior Implement Training (Accurate orb)"); the attack
 * workup did not, because the +1 reaches the card through the PROPERTY channel (the item's printed
 * "Properties: Accurate" → implementPropertyAttackTerms), which never looked at the rule node. Badge and
 * math disagreed on the same orb.
 *
 * Run: node --import tsx --test tests/unit/superior-implement-requires.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  requiresMetByName, unmetPropertyRequires, allowedItemProperties, isSuperiorImplementProperty,
} from '../../packages/shared/src/rules/propertyRequires.js';
import {
  implementPropertyAttackTerms, implementPropertyDamageTerms,
} from '../../packages/shared/src/powerMath.js';
import { superiorImplementProficiency } from '../../packages/client/src/utils/weaplimentRules.js';

/** The Accurate orb's rule node, as the compendium writes it. */
const accurateOrbRules = [{
  tag: 'statadd' as const,
  attrs: {
    name: 'implement:attack(Accurate orb)', value: '+1', type: 'Superior Implement',
    requires: 'Superior Implement Training (Accurate orb)',
  },
}];

const TRAINED = ['Superior Implement Training (Accurate orb)', 'Implement Expertise (Orb)'];
const UNTRAINED = ['Implement Expertise (Orb)', 'Weapon Focus (Heavy Blade)'];

// ── 1. The by-name requires evaluator ─────────────────────────────────────

test('a named feat requirement is met only when the character has that feat', () => {
  assert.equal(requiresMetByName('Superior Implement Training (Accurate orb)', { names: TRAINED }), true);
  assert.equal(requiresMetByName('Superior Implement Training (Accurate orb)', { names: UNTRAINED }), false);
  assert.equal(requiresMetByName('Superior Implement Training (Accurate orb)', { names: [] }), false);
});

test('no requires at all is an open gate — the 99% case must not change', () => {
  for (const r of [null, undefined, '', '   ']) {
    assert.equal(requiresMetByName(r, { names: [] }), true, `${JSON.stringify(r)} is open`);
  }
});

test('matching ignores case and collapses whitespace, the way names arrive from three stores', () => {
  assert.equal(requiresMetByName('superior implement  training (accurate orb)', { names: TRAINED }), true);
  assert.equal(requiresMetByName('Superior Implement Training (Accurate orb)', { names: ['  SUPERIOR IMPLEMENT TRAINING (ACCURATE ORB) '] }), true);
});

test('the operator grammar the interpreter reads still works here — !, &, |, parens, level, tier', () => {
  const names = ['Weapon Focus (Heavy Blade)'];
  assert.equal(requiresMetByName('11 level', { names, level: 11 }), true);
  assert.equal(requiresMetByName('11 level', { names, level: 10 }), false);
  assert.equal(requiresMetByName('Paragon Tier', { names, level: 11 }), true);
  assert.equal(requiresMetByName('Paragon Tier', { names, level: 10 }), false);
  assert.equal(requiresMetByName('Epic Tier', { names, level: 21 }), true);
  assert.equal(requiresMetByName('Heroic Tier', { names, level: 10 }), true);
  assert.equal(requiresMetByName('!Weapon Focus (Heavy Blade)', { names }), false);
  assert.equal(requiresMetByName('!Toughness', { names }), true);
  assert.equal(requiresMetByName('Weapon Focus (Heavy Blade)&11 level', { names, level: 11 }), true);
  assert.equal(requiresMetByName('Weapon Focus (Heavy Blade)&11 level', { names, level: 6 }), false);
  assert.equal(requiresMetByName('Toughness|Weapon Focus (Heavy Blade)', { names }), true);
  assert.equal(requiresMetByName('(Toughness&Durable)|Weapon Focus (Heavy Blade)', { names }), true);
});

test('a requirement naming something nobody has fails closed rather than passing through', () => {
  assert.equal(requiresMetByName('Some Homebrew Feat Nobody Took', { names: TRAINED }), false);
});

test('a level gate with no level given reads as level 1 — it does not wave itself through', () => {
  assert.equal(requiresMetByName('11 level', { names: [] }), false);
});

// ── 2. The item's property rules, gated ───────────────────────────────────

test('the Accurate orb names its unmet requirement — and names nothing once the feat is taken', () => {
  assert.deepEqual(
    unmetPropertyRequires(accurateOrbRules, { names: UNTRAINED, level: 5 }),
    ['Superior Implement Training (Accurate orb)'],
  );
  assert.deepEqual(unmetPropertyRequires(accurateOrbRules, { names: TRAINED, level: 5 }), []);
});

test('the requirement the gate reports is the exact sentence the slot badge prints', () => {
  // useEquipmentProficiency: `Requires Superior Implement Training (${baseName})`. The two must agree or
  // the sheet says the feat is missing beside a number that counted it anyway — the whole bug.
  const [unmet] = unmetPropertyRequires(accurateOrbRules, { names: UNTRAINED });
  assert.equal(`Requires ${unmet}`, 'Requires Superior Implement Training (Accurate orb)');
  assert.equal(superiorImplementProficiency('Accurate orb', UNTRAINED), false);
  assert.equal(superiorImplementProficiency('Accurate orb', TRAINED), true);
});

test('rules that are not property rules are not read as gates', () => {
  // A grant, a non-bucket statadd and a modify carry `requires` of their own; the interpreter evaluates
  // those with the full context. Reading them here would suppress properties for unrelated reasons.
  const other = [
    { tag: 'grant' as const, attrs: { name: 'Something', requires: 'Nobody Has This' } },
    { tag: 'statadd' as const, attrs: { name: 'Fortitude Defense', value: '+2', requires: 'Nobody Has This' } },
    { tag: 'modify' as const, attrs: { Field: '_ImplementEquiv', requires: 'Nobody Has This' } },
  ];
  assert.deepEqual(unmetPropertyRequires(other, { names: [] }), []);
});

test('no rules, a non-array, or a rule with no requires: nothing is gated', () => {
  assert.deepEqual(unmetPropertyRequires(undefined, { names: [] }), []);
  assert.deepEqual(unmetPropertyRequires(null, { names: [] }), []);
  assert.deepEqual(unmetPropertyRequires('not rules', { names: [] }), []);
  assert.deepEqual(unmetPropertyRequires([{ tag: 'statadd', attrs: { name: 'implement:attack(Accurate orb)', value: '+1' } }], { names: [] }), []);
});

// ── 3. The property list the card math is handed ──────────────────────────

test('without the feat the superior property is withheld; with it, nothing changes', () => {
  const printed = ['off-hand', 'accurate'];
  assert.deepEqual(allowedItemProperties(printed, accurateOrbRules, { names: UNTRAINED }), ['off-hand']);
  assert.deepEqual(allowedItemProperties(printed, accurateOrbRules, { names: TRAINED }), ['off-hand', 'accurate']);
});

test('an ordinary weapon property survives the gate — dropping it would break the weapon', () => {
  // "off-hand", "versatile", "heavy thrown" drive wield checks and bucket tokens that have nothing to do
  // with the training feat. Only the superior property is priced by it.
  const dagger = ['light thrown', 'off-hand', 'accurate'];
  assert.deepEqual(
    allowedItemProperties(dagger, accurateOrbRules, { names: UNTRAINED }),
    ['light thrown', 'off-hand'],
  );
});

test('the superior property words, and only those, are recognised as superior', () => {
  for (const p of ['accurate', 'Deadly', 'unerring', 'undeniable', 'unstoppable', 'energized (fire)', 'distant', 'forceful', 'shielding']) {
    assert.ok(isSuperiorImplementProperty(p), `${p} is a superior property`);
  }
  for (const p of ['off-hand', 'versatile', 'heavy thrown', 'light thrown', 'reach', 'high crit', 'small', 'brutal 1']) {
    assert.ok(!isSuperiorImplementProperty(p), `${p} is an ordinary property`);
  }
});

test('an item with no rules at all keeps every property (the regression guard)', () => {
  const props = ['accurate', 'off-hand'];
  assert.deepEqual(allowedItemProperties(props, undefined, { names: [] }), props);
  assert.deepEqual(allowedItemProperties(props, [], { names: [] }), props);
});

// ── 4. The number that reaches the card ───────────────────────────────────

test('the +1 the workup counts is exactly the gate\'s output — untrained it is not there', () => {
  const trained = allowedItemProperties(['accurate'], accurateOrbRules, { names: TRAINED });
  const untrained = allowedItemProperties(['accurate'], accurateOrbRules, { names: UNTRAINED });
  assert.deepEqual(
    implementPropertyAttackTerms(trained, 'Will', 'Accurate orb of Resilient Tenacity +1'),
    [{ label: 'Accurate (Accurate orb of Resilient Tenacity +1)', value: 1, type: 'item' }],
  );
  assert.deepEqual(implementPropertyAttackTerms(untrained, 'Will', 'Accurate orb of Resilient Tenacity +1'), []);
});

test('the damage-side properties are gated by the same rule (Deadly, Energized)', () => {
  const deadlyRules = [{
    tag: 'statadd' as const,
    attrs: {
      name: 'implement:damage(Deadly staff)', value: '+1', type: 'Superior Implement',
      requires: 'Superior Implement Training (Deadly staff)',
    },
  }];
  const have = ['Superior Implement Training (Deadly staff)'];
  assert.equal(implementPropertyDamageTerms(allowedItemProperties(['deadly'], deadlyRules, { names: have }), 11, [], 'Deadly staff').length, 1);
  assert.equal(implementPropertyDamageTerms(allowedItemProperties(['deadly'], deadlyRules, { names: [] }), 11, [], 'Deadly staff').length, 0);
  const energized = [{
    tag: 'statadd' as const,
    attrs: { name: 'implement:damage(Energized staff)', value: '+2', type: 'Superior Implement', requires: 'Superior Implement Training (Energized staff)' },
  }];
  assert.equal(implementPropertyDamageTerms(allowedItemProperties(['energized (fire)'], energized, { names: [] }), 1, ['fire'], 'Energized staff').length, 0);
});

// ── 5. The gate is general, not an Accurate-orb special case ──────────────

test('a level-gated property rule holds the property back until the level', () => {
  const rules = [{
    tag: 'statadd' as const,
    attrs: { name: 'implement:attack(Prototype rod)', value: '+1', type: 'Superior Implement', requires: '11 level' },
  }];
  assert.deepEqual(allowedItemProperties(['accurate'], rules, { names: [], level: 10 }), []);
  assert.deepEqual(allowedItemProperties(['accurate'], rules, { names: [], level: 11 }), ['accurate']);
});

test('a homebrew feature name gates it too — the evaluator asks names, not an allowlist', () => {
  const rules = [{
    tag: 'statadd' as const,
    attrs: { name: 'implement:attack(Dreamshard focus)', value: '+1', type: 'Superior Implement', requires: 'Dreamer\'s Attunement' },
  }];
  assert.deepEqual(allowedItemProperties(['accurate'], rules, { names: ['Dreamer\'s Attunement'] }), ['accurate']);
  assert.deepEqual(allowedItemProperties(['accurate'], rules, { names: ['Toughness'] }), []);
});
