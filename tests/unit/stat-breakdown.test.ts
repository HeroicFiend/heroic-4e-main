import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  fromResolvedBonuses, fromWorkupTerms, fromRollTerms, fromNamedParts,
  noBreakdown, isEmpty, formatTerm, formatBreakdown, residual, mapTermType, termBadge, reconcile, stripRepeatedValue, termLabel,
} from '../../packages/shared/src/rules/statBreakdown.ts';
import {
  skillBreakdown, passiveBreakdown, initiativeBreakdown, speedBreakdown,
  attackCardBreakdown, damageCardBreakdown, attackRollBreakdown, intakeBreakdown,
  unavailable, NO_TERMS_REASON, engineDefenceBreakdown,
} from '../../packages/client/src/utils/statBreakdowns.ts';

/** The one term model: producers hand it their own terms, it relabels them.
 *  Nothing in here may re-add the math — every total is the producer's. */

// ── (a) The builder's typed-bonus pool ───────────────────────────────────────

test('defence pool: two same-type item bonuses show one active, one suppressed', () => {
  // resolveTypedBonuses' own output for an AC pool with rival item bonuses.
  const resolved = {
    total: 18,
    active: [
      { value: 10, type: 'untyped', source: '', conditional: null },
      { value: 2, type: 'untyped', source: '', conditional: null },
      { value: 4, type: 'armor', source: 'Chainmail', conditional: null },
      { value: 2, type: 'item', source: 'Cloak of Distortion', conditional: null },
    ],
    suppressed: [
      { value: 1, type: 'item', source: 'Ring of Protection', conditional: null },
    ],
  };
  const data = fromResolvedBonuses(resolved, { level: 4 });

  assert.equal(data.total, 18, 'the total is the producer\'s, not a re-sum');
  assert.equal(data.terms.length, 4);
  // The scaffolding rows carry no source in the rules data — name them.
  assert.equal(data.terms[0].label, 'base');
  assert.equal(data.terms[0].type, 'base');
  assert.equal(data.terms[1].label, '½ level');
  assert.equal(data.terms[1].type, 'halfLevel');
  assert.equal(data.terms[2].label, 'Chainmail');
  assert.equal(data.terms[2].type, 'armor');
  assert.equal(data.terms[2].stacksWith, false, 'armor is a typed bonus');

  assert.equal(data.suppressed?.length, 1);
  const off = data.suppressed![0];
  assert.equal(off.label, 'Ring of Protection');
  assert.equal(off.note, 'does not stack with Cloak of Distortion',
    'the suppressed row names what displaced it');
  assert.equal(off.stacksWith, false);

  // The active rows account for the producer's total exactly.
  assert.equal(residual(data), 0);
});

test('scaffolding rows written by a Level entry are named, not left as "1"', () => {
  // The Level-1 entry writes the base 10 and the half-level into the AC pool
  // and its `source` is the entry NAME. The live sheet showed both rows as
  // "1" until these were recognized (pass69 live pass).
  const data = fromResolvedBonuses({
    total: 20,
    active: [
      { value: 10, type: 'untyped', source: '1', conditional: null },
      { value: 0, type: 'untyped', source: '1', conditional: null },
      { value: 6, type: 'armor', source: 'Chainmail', conditional: null },
      { value: 2, type: 'shield', source: 'Heavy Shield', conditional: null },
      { value: 2, type: 'feat', source: 'Armor Specialization', conditional: null },
    ],
    suppressed: [{ value: 1, type: 'feat', source: 'Shield Push', conditional: null }],
  }, { level: 1 });

  assert.equal(data.terms[0].label, 'base');
  assert.equal(data.terms[0].type, 'base');
  assert.equal(data.terms[1].label, '½ level', 'named even at level 1, where it is +0');
  assert.equal(data.terms[1].type, 'halfLevel');
  assert.equal(data.terms[2].label, 'Chainmail');
  assert.equal(data.terms[3].label, 'Heavy Shield');
  assert.equal(residual(data), 0);
  assert.equal(data.suppressed![0].note, 'does not stack with Armor Specialization');
});

test('at level 20 the half-level is also 10 — only the first row is the base', () => {
  const data = fromResolvedBonuses({
    total: 20,
    active: [
      { value: 10, type: 'untyped', source: '20', conditional: null },
      { value: 10, type: 'untyped', source: '20', conditional: null },
    ],
    suppressed: [],
  }, { level: 20 });
  assert.deepEqual(data.terms.map(t => t.label), ['base', '½ level']);
  assert.deepEqual(data.terms.map(t => t.type), ['base', 'halfLevel']);
});

test('a named source that happens to be numeric-with-parens is still scaffolding', () => {
  const data = fromResolvedBonuses({
    total: 10, active: [{ value: 10, type: 'untyped', source: '1 (Level 1)', conditional: null }], suppressed: [],
  }, { level: 1 });
  assert.equal(data.terms[0].label, 'base');
});

test('defence pool: a conditional bonus keeps its condition as the note', () => {
  const data = fromResolvedBonuses({
    total: 3,
    active: [{ value: 3, type: 'feat', source: 'Arid Desert', conditional: 'wearing:armor:cloth' }],
    suppressed: [],
  });
  assert.equal(data.terms[0].note, 'wearing:armor:cloth');
});

test('an empty pool is the honest blank, not a zero', () => {
  const data = fromResolvedBonuses({ total: 0, active: [], suppressed: [] });
  assert.ok(isEmpty(data));
  assert.equal(formatBreakdown(data), 'no breakdown available');
});

test('a rules type with no badge of its own keeps its real word', () => {
  assert.deepEqual(mapTermType('proficiency'), { type: 'untyped', typeLabel: 'proficiency' });
  assert.deepEqual(mapTermType('armor'), { type: 'armor' });
  const data = fromResolvedBonuses({
    total: 2, active: [{ value: 2, type: 'insight', source: 'Insightful Riposte', conditional: null }], suppressed: [],
  });
  assert.equal(termBadge(data.terms[0]), 'insight', 'never silently renamed to untyped');
});

// ── (b) Power card attack and damage ─────────────────────────────────────────

test('power card attack: enhancement + feat + item terms, largest first', () => {
  const wu = {
    total: 13,
    defense: 'AC',
    ability: 'str',
    abilityChoiceNote: null,
    terms: [
      { label: 'Str modifier', value: 5, type: 'ability' },
      { label: '(½ level)', value: 3, type: 'base' },
      { label: 'proficiency (Longsword)', value: 3, type: 'proficiency' },
      { label: 'Longsword +1', value: 1, type: 'enhancement' },
      { label: 'Weapon Focus', value: 1, type: 'feat' },
    ],
  };
  const data = attackCardBreakdown(wu);
  assert.equal(data.total, 13, 'the workup\'s own total');
  assert.deepEqual(data.terms.map(t => t.value), [5, 3, 3, 1, 1], 'sorted largest first');
  assert.equal(data.terms[1].type, 'halfLevel');
  assert.equal(termBadge(data.terms[2]), 'proficiency');
  assert.equal(data.terms[3].type, 'enhancement');
  assert.equal(data.terms[4].type, 'feat');
  assert.equal(residual(data), 0);
  assert.match(data.caption ?? '', /vs\. AC/);
});

test('power card attack: a session-mode condition penalty rides as its own row', () => {
  const wu = {
    total: 13, defense: 'AC', ability: 'str',
    terms: [
      { label: 'Str modifier', value: 5, type: 'ability' },
      { label: '(½ level)', value: 3, type: 'base' },
      { label: 'proficiency (Longsword)', value: 3, type: 'proficiency' },
      { label: 'Weapon Focus', value: 2, type: 'feat' },
    ],
  };
  const data = attackCardBreakdown(wu, { total: -2, sources: ['prone −2'] });
  assert.equal(data.total, 11, 'the adjusted number the card face shows');
  const last = data.terms[data.terms.length - 1];
  assert.equal(last.value, -2);
  assert.equal(last.type, 'situational');
  // The condition must be counted once, not once by the adjuster and again
  // as an unaccounted gap.
  assert.equal(data.terms.filter(t => t.value === -2).length, 1);
  assert.equal(residual(data), 0);
});

// ── Reconciliation: a panel must never contradict the number above it ────────

test('reconcile: a small gap becomes its own labelled row', () => {
  const data = reconcile({
    total: 20,
    terms: [
      { label: 'base', value: 10, type: 'base' },
      { label: 'Chainmail', value: 6, type: 'armor' },
      { label: 'Heavy Shield', value: 2, type: 'shield' },
    ],
  });
  assert.equal(isEmpty(data), false);
  const last = data.terms[data.terms.length - 1];
  assert.equal(last.label, 'unaccounted');
  assert.equal(last.value, 2);
  assert.equal(last.note, 'not attributed to a named source');
  assert.equal(residual(data), 0, 'the rows now add up to the number above them');
});

test('reconcile: a gap bigger than the explanation falls back to the blank', () => {
  const data = reconcile({
    total: 20,
    terms: [{ label: 'Chainmail', value: 6, type: 'armor' }],
  });
  assert.ok(isEmpty(data), 'a panel that hides more than it explains is worse than none');
  assert.match(data.caption ?? '', /do not add up to 20/);
});

test('reconcile: dice rows and expression totals are left alone', () => {
  // A d20's rolled value is in the total but deliberately not in the rows.
  const withDie = reconcile({
    total: 23,
    terms: [{ label: 'd20', value: 0, type: 'dice', dice: 'd20' }, { label: 'Eldritch Blast +9', value: 9, type: 'base' }],
  });
  assert.equal(withDie.terms.length, 2, 'no unaccounted row for a die');
  const expr = reconcile({ total: '2d8+9', terms: [{ label: 'Str mod', value: 5, type: 'ability' }] });
  assert.equal(expr.terms.length, 1);
});

test('a live pool that balances is passed through untouched', () => {
  const data = fromResolvedBonuses({
    total: 18,
    active: [
      { value: 10, type: 'untyped', source: '1', conditional: null },
      { value: 8, type: 'armor', source: 'Plate', conditional: null },
    ],
    suppressed: [],
  }, { level: 1 });
  assert.equal(data.terms.length, 2, 'nothing appended when it already adds up');
  assert.equal(residual(data), 0);
});

test('power card damage: the total stays the dice expression, dice show as dice', () => {
  const wu = {
    expression: '2d8+9',
    weaponDiceNote: '2[W]',
    terms: [
      { label: '2d8 weapon dice', value: 0, type: 'dice' },
      { label: 'Str modifier', value: 5, type: 'ability' },
      { label: 'Longsword +1', value: 1, type: 'enhancement' },
      { label: 'Weapon Focus', value: 1, type: 'feat' },
      { label: 'Iron Armbands of Power', value: 2, type: 'item' },
    ],
  };
  const data = damageCardBreakdown(wu);
  assert.equal(data.total, '2d8+9', 'a dice expression is not a sum');
  const dice = data.terms.find(t => t.type === 'dice');
  assert.equal(dice?.dice, '2d8', 'the die expression is recovered from the label');
  assert.equal(dice?.value, 0, 'a dice term adds no flat value');
  assert.equal(termBadge(dice!), null, 'dice carry no bonus-type badge');
  assert.match(data.caption ?? '', /2\[W\]/);
});

test('damage: the workup keeps its dice in the expression, so the row is read from there', () => {
  // The live producer emits only the flat modifiers as terms; the dice live
  // in `expression` and `weaponDiceNote`. Without this the card showed
  // "1d10+4" over a lone "+4 Str mod" row (pass69 live pass).
  const data = damageCardBreakdown({
    expression: '1d10+4',
    weaponDiceNote: '1[W] = 1d10 (Warhammer)',
    terms: [{ label: 'Str mod', value: 4, type: 'base' }],
  });
  assert.equal(data.total, '1d10+4');
  assert.equal(data.terms[0].type, 'dice');
  assert.equal(data.terms[0].dice, '1d10');
  assert.equal(data.terms[0].label, '1[W] = 1d10 (Warhammer)', 'named by the producer, not invented');
  assert.equal(data.terms[1].label, 'Str mod');
});

test('damage: a producer that DOES emit a dice term is not given a second one', () => {
  const data = damageCardBreakdown({
    expression: '2d8+5',
    weaponDiceNote: '2[W]',
    terms: [{ label: '2d8 weapon dice', value: 0, type: 'dice' }, { label: 'Str mod', value: 5, type: 'ability' }],
  });
  assert.equal(data.terms.filter(t => t.type === 'dice').length, 1);
});

test('a power with no workup shows "no breakdown available"', () => {
  assert.ok(isEmpty(attackCardBreakdown(null)));
  assert.ok(isEmpty(damageCardBreakdown(undefined)));
});

// ── (c) Engine roll events ───────────────────────────────────────────────────

test('engine attack roll: named terms, and the d20 put back', () => {
  // AttackResolved.terms as computeAttack builds them — the d20 lives on the
  // event's `natural`, not in the term list.
  const terms = [
    { label: 'Eldritch Blast +9', value: 9, type: 'base' },
    { label: 'combat advantage', value: 2, type: 'situational' },
    { label: 'marked by Fighter', value: -2, type: 'penalty' },
  ];
  const data = attackRollBreakdown(terms,
    { total: 23, natural: 14, vsDefense: 'Reflex', defenceValue: 18, powerName: 'Eldritch Blast' });

  assert.equal(data.total, 23);
  assert.equal(data.terms[0].type, 'dice');
  assert.equal(data.terms[0].dice, 'd20');
  assert.equal(data.terms[0].note, 'rolled 14');
  assert.equal(data.terms[1].label, 'Eldritch Blast', 'the repeated +9 is dropped; the value has its own column');
  assert.equal(data.terms[1].value, 9);
  assert.equal(data.terms[2].type, 'situational');
  assert.equal(data.terms[3].type, 'penalty');
  assert.equal(data.terms[3].value, -2, 'a penalty keeps its sign');
  assert.match(data.caption ?? '', /natural 14/);
  assert.match(data.caption ?? '', /vs Reflex 18/);
});

test('a base term drops a repeat only against the name the caller knows', () => {
  // Live delve, Cleave: the engine seeds "Cleave +6" as the base label, which
  // read as "+6 Cleave +6" once the value had a column of its own.
  assert.equal(stripRepeatedValue('Cleave +6', 6, 'Cleave'), 'Cleave');
  assert.equal(stripRepeatedValue('AC 18', 18, 'AC'), 'AC');
  assert.equal(stripRepeatedValue('FORT 16', 16, 'Fort'), 'Fort', 'the key as the caller spells it');

  // Nothing is stripped on a guess. No rule over the string alone can tell
  // the engine's "AC 18" from an item called "Amulet of Protection +2" —
  // both are a name followed by their own value — so a name the caller did
  // not vouch for survives untouched rather than being quietly renamed.
  assert.equal(stripRepeatedValue('Amulet of Protection +2', 2, null), 'Amulet of Protection +2');
  assert.equal(stripRepeatedValue('Amulet of Protection +2', 2, undefined), 'Amulet of Protection +2');
  assert.equal(stripRepeatedValue('Amulet of Protection +2', 2, 'AC'), 'Amulet of Protection +2');
  assert.equal(stripRepeatedValue('Amulet of Protection +2', 2, 'Amulet of Protection +2'),
    'Amulet of Protection +2', 'the whole name is the prefix — nothing trails it to strip');
  assert.equal(stripRepeatedValue('Bloodclaw Weapon 15', 15, null), 'Bloodclaw Weapon 15');
  assert.equal(stripRepeatedValue('Bloodclaw Weapon 15', 15, 'Bloodclaw'), 'Bloodclaw Weapon 15');

  // A prefix that matches but a number that is not the value: left alone.
  assert.equal(stripRepeatedValue('Cleave +6', 7, 'Cleave'), 'Cleave +6');
  assert.equal(stripRepeatedValue('Longsword +1', 2, 'Longsword'), 'Longsword +1');
  assert.equal(stripRepeatedValue('Weapon Focus', 1, 'Weapon Focus'), 'Weapon Focus');
});

test('an attack roll sheds the power-name repeat, and only that', () => {
  const terms = [
    { label: 'Cleave +6', value: 6, type: 'base' },
    { label: 'One-handed Weapon Talent', value: 1, type: 'feat' },
  ];
  const named = attackRollBreakdown(terms, { total: 9, natural: 2, vsDefense: 'AC', powerName: 'Cleave' });
  assert.equal(named.terms[1].label, 'Cleave', 'the power name stays, the repeat goes');
  assert.equal(named.terms[1].value, 6);
  assert.equal(named.terms[2].label, 'One-handed Weapon Talent');

  // A caller that cannot name the power keeps the engine's label verbatim
  // rather than risking a guess.
  const anon = attackRollBreakdown(terms, { total: 9, natural: 2, vsDefense: 'AC' });
  assert.equal(anon.terms[1].label, 'Cleave +6');

  // An item-typed row is never touched, named power or not.
  const withItem = attackRollBreakdown(
    [{ label: 'Cleave +6', value: 6, type: 'base' }, { label: 'Amulet of Protection +2', value: 2, type: 'item' }],
    { total: 10, natural: 2, powerName: 'Cleave' },
  );
  assert.equal(withItem.terms[2].label, 'Amulet of Protection +2');
});

test('a delve defence names its seated base instead of stuttering the number', () => {
  // The engine writes the base value into its own label ("AC 18",
  // modifiers.ts), which rendered as "+18 AC 18" in the live delve panel.
  const data = engineDefenceBreakdown([{ label: 'AC 18', value: 18, type: 'base' }], 18, 'AC');
  assert.equal(data.terms.length, 1);
  assert.equal(data.terms[0].label, 'from your character sheet');
  assert.equal(data.terms[0].value, 18);
  assert.equal(data.total, 18);
  assert.match(data.caption ?? '', /Open the same defence on your sheet/);
});

test("a delve defence keeps the fight's own rows and says so", () => {
  const data = engineDefenceBreakdown([
    { label: 'FORT 16', value: 16, type: 'base' },
    { label: 'total defense', value: 2, type: 'power' },
    { label: 'prone vs ranged', value: -2, type: 'condition' },
  ], 16, 'Fort');
  assert.deepEqual(data.terms.map(t => t.label),
    ['from your character sheet', 'total defense', 'prone vs ranged']);
  assert.equal(data.terms[2].type, 'situational', 'a condition row reads as situational');
  assert.match(data.caption ?? '', /what this fight is adding/);
});

test('a delve defence with no terms published is the honest blank', () => {
  const data = engineDefenceBreakdown(undefined, 18, 'AC');
  assert.ok(isEmpty(data));
  assert.equal(data.caption, NO_TERMS_REASON.engineDefense);
});

test('a base label that is NOT the stutter is left alone', () => {
  const data = engineDefenceBreakdown([{ label: 'Swordmage Warding', value: 3, type: 'base' }], 3, 'AC');
  assert.equal(data.terms[0].label, 'Swordmage Warding');
});

test('engine damage roll: dice groups and the flat modifier read apart', () => {
  // rollDice() breakdown for "2d10+7", plus the Curse dice the engine rolls
  // as their own labelled event.
  const data = fromRollTerms(
    [{ label: '2d10', value: 11, type: 'dice' }, { label: 'modifier', value: 7, type: 'flat' }],
    18,
  );
  assert.equal(data.terms[0].dice, '2d10');
  assert.equal(data.terms[0].note, 'rolled 11');
  assert.equal(data.terms[1].value, 7);
  assert.equal(data.terms[1].type, 'untyped');
  assert.equal(data.total, 18);
});

test('engine event with no terms is blank, never invented', () => {
  assert.ok(isEmpty(fromRollTerms([], 12)));
  assert.ok(isEmpty(attackRollBreakdown(null, { total: 23 })), 'no terms and no die: nothing to say');
});

test('a roll with no modifiers but a real die still shows the die', () => {
  // A producer reporting terms: [] with a natural and a total has one true
  // thing to show; the old guard returned the blank before the d20 went back.
  const data = attackRollBreakdown([], { total: 14, natural: 14, vsDefense: 'AC', defenceValue: 15 });
  assert.equal(isEmpty(data), false);
  assert.equal(data.terms.length, 1);
  assert.equal(data.terms[0].dice, 'd20');
  assert.equal(data.terms[0].note, 'rolled 14');
  assert.equal(data.total, 14);
  assert.match(data.caption ?? '', /natural 14/);
});

test('damage intake relabels the ledger the engine does publish', () => {
  const data = intakeBreakdown(
    [{ label: 'initial', delta: 18 }, { label: 'fire resist 5', delta: -5 }, { label: 'temp hp', delta: -3 }],
    10,
  );
  assert.equal(data.terms.length, 3);
  assert.equal(data.terms[1].value, -5);
  assert.equal(residual(data), 0);
});

// ── Sheet producers ──────────────────────────────────────────────────────────

test('skill: the sheet\'s own component fields, and the untrained caption', () => {
  const skill = {
    name: 'Acrobatics', ability: 'Dex', trained: false, total: 6,
    abilityMod: 4, trainedBonus: 0, racialBonus: 2, bgBonus: 0, halfLevel: 1, armorPenalty: -1,
  };
  const data = skillBreakdown(skill);
  assert.equal(data.total, 6);
  assert.deepEqual(data.terms.map(t => t.label),
    ['Dex modifier', '½ level', 'racial / misc bonus', 'armor check penalty']);
  assert.equal(data.terms[3].type, 'penalty');
  assert.equal(residual(data), 0, 'the named rows account for the sheet\'s total');
  assert.match(data.caption ?? '', /Untrained/);
});

test('passive skill: base 10 plus the skill\'s own rows', () => {
  const skill = {
    name: 'Perception', ability: 'Wis', trained: true, total: 11,
    abilityMod: 3, trainedBonus: 5, racialBonus: 0, bgBonus: 0, halfLevel: 3, armorPenalty: 0,
  };
  const data = passiveBreakdown(skill, 21);
  assert.equal(data.total, 21);
  assert.equal(data.terms[0].label, 'base');
  assert.equal(data.terms[0].value, 10);
  assert.equal(residual(data), 0);
});

test('named parts that fall short of the total say so instead of hiding it', () => {
  const data = fromNamedParts(
    [{ label: 'Dex modifier', value: 3 }, { label: '½ level', value: 2 }],
    7,
  );
  const last = data.terms[data.terms.length - 1];
  assert.equal(last.label, 'other');
  assert.equal(last.value, 2);
  assert.equal(last.note, 'not attributed to a named source');
  assert.equal(residual(data), 0);
});

test('initiative reads the parts the sheet already publishes', () => {
  const data = initiativeBreakdown(
    [{ label: 'Dex modifier', value: 4 }, { label: '(½ level)', value: 3 }, { label: 'Improved Initiative (feat)', value: 4 }],
    11,
  );
  assert.equal(data.total, 11);
  assert.equal(data.terms.length, 3, 'no residual row when the parts account for it');
});

test('speed: the additive pool plus the armor penalty the sheet applies', () => {
  const data = speedBreakdown(
    [{ value: 6, type: 'untyped', source: 'Human' }, { value: 1, type: 'item', source: 'Boots of Speed' }],
    -1,
    6,
  );
  assert.equal(data.total, 6);
  assert.deepEqual(data.terms.map(t => t.label), ['Human', 'Boots of Speed', 'armor speed penalty']);
  assert.equal(residual(data), 0);
  assert.ok(isEmpty(speedBreakdown([], 0, 6)));
});

test('producers that publish only a scalar return a named blank', () => {
  const hp = unavailable('hp');
  assert.ok(isEmpty(hp));
  assert.equal(hp.caption, NO_TERMS_REASON.hp);
  assert.ok(isEmpty(noBreakdown()));
});

// ── Formatting ───────────────────────────────────────────────────────────────

test('a term line reads "+4 armor (Chainmail)"', () => {
  assert.equal(
    formatTerm({ label: 'Chainmail', value: 4, type: 'armor', source: 'Chainmail' }),
    '+4 armor Chainmail',
  );
  assert.equal(
    formatTerm({ label: 'Armor Specialization', value: 2, type: 'feat' }),
    '+2 feat Armor Specialization',
  );
  assert.equal(formatTerm({ label: '½ level', value: 3, type: 'halfLevel' }), '+3 ½ level');
  assert.equal(formatTerm({ label: '2d8', value: 0, type: 'dice', dice: '2d8' }), '2d8 2d8');
  assert.equal(formatTerm({ label: 'marked', value: -2, type: 'penalty' }), '-2 penalty marked');
});

test('a dice row does not print its expression twice', () => {
  // Live delve: the value column showed "d20" and the label showed "d20"
  // again. The note still says what it came to.
  const die = fromRollTerms([{ label: 'd20', value: 14, type: 'dice' }], 14).terms[0];
  assert.equal(die.dice, 'd20');
  assert.equal(termLabel(die), '', 'the label column stays out of the way');
  assert.equal(die.note, 'rolled 14');

  // A die whose label says more than the expression keeps saying it.
  const named = fromRollTerms([{ label: "2d6 Warlock's Curse", value: 7, type: 'dice' }], 7).terms[0];
  assert.equal(named.dice, '2d6');
  assert.equal(termLabel(named), "2d6 Warlock's Curse");

  // And a flat term is never blanked.
  assert.equal(termLabel({ label: 'Weapon Focus', value: 1, type: 'feat' }), 'Weapon Focus');
  assert.equal(termLabel({ label: '', value: 1, type: 'untyped' }), '');
});

test('the whole breakdown flattens to one readable line', () => {
  const data = fromResolvedBonuses({
    total: 18,
    active: [
      { value: 10, type: 'untyped', source: '', conditional: null },
      { value: 4, type: 'armor', source: 'Chainmail', conditional: null },
    ],
    suppressed: [{ value: 1, type: 'armor', source: 'Leather', conditional: null }],
  });
  const line = formatBreakdown(data);
  assert.match(line, /^18 = /);
  assert.match(line, /\+4 armor Chainmail/);
  assert.match(line, /does not stack with Chainmail/);
});

test('a dice-expression total has no numeric residual to check', () => {
  const data = fromWorkupTerms([{ label: 'Str modifier', value: 5, type: 'ability' }], '1d8+5');
  assert.equal(residual(data), null);
});
