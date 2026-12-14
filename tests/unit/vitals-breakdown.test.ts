import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  hitPointParts, healingSurgeParts, sumParts, bloodiedCaption, surgeValueCaption,
} from '../../packages/client/src/utils/statParts.ts';
import {
  hitPointBreakdown, bloodiedBreakdown, surgeCountBreakdown, surgeValueBreakdown,
} from '../../packages/client/src/utils/statBreakdowns.ts';
import { isEmpty, residual } from '../../packages/shared/src/rules/statBreakdown.ts';

/**
 * The builder's four vitals, end to end: the parts the store publishes, through
 * the adapters, to the panel. These were the last numbers on the sheet showing
 * "no breakdown available" — max HP and the surge count because nothing
 * published their addends, bloodied and surge value because they are built off
 * max HP and nothing said how.
 *
 * The invariant each test guards is that the rows ADD UP to the number above
 * them: `residual()` is 0 everywhere, so a panel can never contradict its own
 * total.
 */

// A Con-heavy dwarf: Fighter 4, Constitution 18, Toughness, Dwarven Durability.
const DWARF_HP = () => hitPointParts({
  className: 'Fighter',
  base: 15,
  perLevel: 6,
  level: 4,
  conScore: 18,
  misc: 0,
  extras: [{ value: 5, type: 'feat', source: 'Toughness' }],
});

test('a Con-heavy dwarf sees every addend of his maximum hit points', () => {
  const parts = DWARF_HP();
  const total = sumParts(parts);
  assert.equal(total, 15 + 18 + 18 + 5, 'class base + Con score + 3 levels of 6 + Toughness');

  const data = hitPointBreakdown(parts, total);
  assert.equal(isEmpty(data), false);
  assert.equal(data.total, 56);
  assert.deepEqual(data.terms.map(t => t.label), [
    'class base', 'Constitution score', '6 per level after 1st × 3', 'Toughness',
  ]);
  assert.equal(data.terms[0].source, 'Fighter');
  assert.equal(data.terms[1].type, 'ability');
  assert.equal(data.terms[3].type, 'feat', 'the feat is named and typed, not folded into "misc"');
  assert.equal(residual(data), 0, 'the rows add up to the number above them');
});

test('Auspicious Birth counts the highest score, and says which and why', () => {
  const parts = hitPointParts({
    className: 'Warlord', base: 12, perLevel: 5, level: 1, conScore: 20,
    highestInsteadOfCon: { ability: 'Cha', background: 'Auspicious Birth' },
    misc: 0, extras: [],
  });
  const data = hitPointBreakdown(parts, sumParts(parts));
  assert.equal(data.terms[1].label, 'Cha score');
  assert.equal(data.terms[1].source, 'Auspicious Birth');
  assert.match(data.terms[1].note ?? '', /highest ability score, not Constitution/);
  assert.equal(residual(data), 0);
});

test('the Ghost template shows the halving as its own row, not a silent total', () => {
  const parts = hitPointParts({
    className: 'Wizard', base: 10, perLevel: 4, level: 1, conScore: 13,
    misc: 0, extras: [], ghost: true,
  });
  const data = hitPointBreakdown(parts, sumParts(parts));
  const ghost = data.terms.find(t => t.label === 'Ghost template');
  assert.ok(ghost, 'the template that halved the number is on the card');
  assert.equal(ghost!.type, 'penalty');
  assert.equal(data.total, 11, 'floor(23 / 2)');
  assert.equal(residual(data), 0);
});

test('max HP with no parts published is the honest blank', () => {
  assert.ok(isEmpty(hitPointBreakdown([], 36)));
  assert.ok(isEmpty(hitPointBreakdown(null, 36)));
});

// ── Bloodied ─────────────────────────────────────────────────────────────────

test('bloodied shows the maximum and the halving, so the rule is on the card', () => {
  const data = bloodiedBreakdown(56, 28, bloodiedCaption(56));
  assert.equal(data.total, 28);
  assert.deepEqual(data.terms.map(t => t.label), ['maximum hit points', 'halved']);
  assert.equal(data.terms[0].value, 56);
  assert.equal(data.terms[1].value, -28);
  assert.equal(data.terms[1].type, 'penalty');
  assert.match(data.terms[1].note ?? '', /half your maximum, rounded down/);
  assert.match(data.caption ?? '', /half your maximum hit points \(56\)/);
  assert.equal(residual(data), 0);
});

test('bloodied rounds down on an odd maximum, and still adds up', () => {
  const data = bloodiedBreakdown(35, 17, bloodiedCaption(35));
  assert.equal(data.total, 17);
  assert.equal(data.terms[1].value, -18, 'the halving carries the rounding');
  assert.equal(residual(data), 0);
});

test('bloodied with no maximum yet is the honest blank', () => {
  assert.ok(isEmpty(bloodiedBreakdown(0, 0)));
});

// ── Healing surges ───────────────────────────────────────────────────────────

test('the surge count names the class share and the Constitution share apart', () => {
  // The scaffolding writes Con as a deferred ability-mod statadd, so the pool
  // already separates them when it agrees with the stat.
  const parts = healingSurgeParts({
    className: 'Fighter',
    surgeBase: 13,
    pool: [
      { value: 9, type: 'base', source: 'Fighter' },
      { value: 4, type: 'ability', source: 'Constitution modifier' },
    ],
  });
  const data = surgeCountBreakdown(parts, sumParts(parts));
  assert.equal(data.total, 13);
  assert.deepEqual(data.terms.map(t => t.label), ['Fighter', 'Constitution modifier']);
  assert.equal(residual(data), 0);
});

test('a hybrid averages its two classes and the rounding is its own row', () => {
  // PHB3 p. 136: the average of the two classes' surges, rounded down. The
  // pool reads 7.5 where the sheet reads 7.
  const parts = healingSurgeParts({
    className: 'Fighter|Cleric',
    surgeBase: 7,
    pool: [
      { value: 4.5, type: 'base', source: 'Fighter (hybrid half)' },
      { value: 3, type: 'ability', source: 'Constitution modifier' },
    ],
  });
  const data = surgeCountBreakdown(parts, 7);
  assert.equal(data.total, 7);
  const rounding = data.terms.find(t => t.label === 'rounded down');
  assert.ok(rounding, 'the half surge is accounted for, not dropped');
  assert.equal(rounding!.value, -0.5);
  assert.match(rounding!.note ?? '', /PHB3 p\. 136/);
  assert.equal(residual(data), 0, 'and the rows still add to the sheet number');
});

test('a surge row written by a Level entry is named, not left as "1 (Level 1)"', () => {
  // The scaffolding writes the Constitution share from the Level-1 entry, so
  // the pool's source is the entry NAME. The live sheet showed "+3 1 (Level 1)".
  const parts = healingSurgeParts({
    className: 'Fighter',
    surgeBase: 12,
    pool: [
      { value: 9, type: 'base', source: 'Fighter' },
      { value: 3, type: 'untyped', source: '1 (Level 1)' },
    ],
  });
  const data = surgeCountBreakdown(parts, 12);
  assert.deepEqual(data.terms.map(t => t.label), ['Fighter', 'class and level scaffolding']);
  assert.match(data.terms[1].note ?? '', /level 1 \(Level 1\) entry/);
  assert.equal(data.terms[1].source, undefined, 'the entry name is not a source a reader can use');
  assert.equal(data.terms[0].source, 'Fighter', 'a real source survives');
  assert.equal(residual(data), 0);
});

test('a bare numeric Level entry name is caught too', () => {
  const data = surgeCountBreakdown(
    [{ label: 'Cleric', value: 7, type: 'base' }, { label: '12', value: 2, type: 'untyped' }], 9);
  assert.equal(data.terms[1].label, 'class and level scaffolding');
  assert.equal(residual(data), 0);
});

test('a pool that disagrees with the stat declines to split the number', () => {
  const parts = healingSurgeParts({
    className: 'Cleric', surgeBase: 10,
    pool: [{ value: 4, type: 'base', source: 'Cleric' }],   // does not reach 10
  });
  const data = surgeCountBreakdown(parts, 10);
  assert.equal(data.terms.length, 1, 'one honest term beats a split that could drift');
  assert.equal(data.terms[0].value, 10);
  assert.equal(residual(data), 0);
});

test('a ghost has two surges whatever its Constitution', () => {
  const parts = healingSurgeParts({ className: 'Wizard', surgeBase: 8, pool: [], ghost: true });
  const data = surgeCountBreakdown(parts, sumParts(parts));
  assert.equal(data.total, 2);
  assert.match(data.terms[0].note ?? '', /whatever its Constitution/);
});

// ── Surge value ──────────────────────────────────────────────────────────────

test('surge value is a quarter of the maximum plus what is named on top', () => {
  // The Con-heavy dwarf: 56 max HP, Dwarven Durability adding his Con mod.
  const resolved = {
    total: 4,
    active: [{ value: 4, type: 'untyped', source: 'Dwarven Durability', conditional: null }],
    suppressed: [],
  };
  const data = surgeValueBreakdown(56, resolved, 18, surgeValueCaption(56, 4, ['Dwarven Durability']));
  assert.equal(data.total, 18, 'floor(56 / 4) + 4');
  assert.deepEqual(data.terms.map(t => t.label),
    ['a quarter of your maximum hit points', 'Dwarven Durability']);
  assert.equal(data.terms[0].value, 14);
  assert.match(data.terms[0].note ?? '', /maximum 56, rounded down/);
  assert.match(data.caption ?? '', /\+4 from Dwarven Durability/);
  assert.equal(residual(data), 0);
});

test('surge value keeps the quarter rounding honest on an odd maximum', () => {
  const data = surgeValueBreakdown(35, null, 8, surgeValueCaption(35, 0, []));
  assert.equal(data.total, 8, 'floor(35 / 4)');
  assert.equal(data.terms.length, 1);
  assert.equal(residual(data), 0);
});

test('a displaced surge-value bonus shows greyed rather than silently missing', () => {
  const resolved = {
    total: 2,
    active: [{ value: 2, type: 'item', source: 'Healer\'s Brooch +2', conditional: null }],
    suppressed: [{ value: 1, type: 'item', source: 'Healer\'s Brooch +1', conditional: null }],
  };
  const data = surgeValueBreakdown(40, resolved, 12, undefined);
  assert.equal(data.total, 12);
  assert.equal(data.suppressed?.length, 1);
  assert.match(data.suppressed![0].note ?? '', /does not stack with Healer's Brooch \+2/);
  assert.equal(residual(data), 0, 'the displaced one is not counted in the total');
});

test('surge value with no maximum yet is the honest blank', () => {
  assert.ok(isEmpty(surgeValueBreakdown(0, null, 0)));
});

// ── The guard that matters ───────────────────────────────────────────────────

test('a producer that drifts from its own total never shows mismatched rows', () => {
  // reconcile() is what stops a panel teaching the wrong arithmetic: a small
  // gap becomes its own row, a large one falls back to the blank.
  const small = hitPointBreakdown(
    [{ label: 'class base', value: 15, type: 'base' }, { label: 'Constitution score', value: 18, type: 'ability' }],
    36,
  );
  assert.equal(small.terms[small.terms.length - 1].label, 'unaccounted');
  assert.equal(residual(small), 0);

  const large = hitPointBreakdown([{ label: 'class base', value: 5, type: 'base' }], 56);
  assert.ok(isEmpty(large), 'a breakdown that hides more than it explains is replaced by the blank');
});
