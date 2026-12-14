/**
 * Lane-4 adversarial probe for the server printed-prereq eligibility check
 * (packages/server/src/services/builder.ts, checkFeatEligibility), run over
 * a Hobgoblin Warlock, a Genasi Warlock, a hybrid Fighter/Wizard, and a
 * Dragonborn Paladin, against the lines named in the 0.8.314 lane-4 brief.
 *
 * checkFeatEligibility is exported directly, so this calls the real
 * production logic — no mocking. See also
 * tests/store/builder-versatile-expertise.test.mts sibling
 * tests/unit/feat-printed-prereqs.test.ts (the committed lane test), which
 * this extends rather than duplicates.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkFeatEligibility, type BuildContext } from '../../packages/server/src/services/builder.js';

const genasiWarlock: BuildContext = {
  level: 8,
  className: 'Warlock',
  raceName: 'Genasi',
  abilities: { Str: 10, Dex: 13, Con: 12, Int: 13, Wis: 10, Cha: 16 },
  trainedSkills: ['Arcana', 'Bluff'],
  selectedFeatNames: [],
  racialPowerNames: ['Acid Surge'],
  classPowerSource: 'Arcane',
};

const hobgoblinWarlock: BuildContext = {
  level: 5,
  className: 'Warlock',
  raceName: 'Hobgoblin',
  abilities: { Str: 13, Dex: 12, Con: 14, Int: 10, Wis: 10, Cha: 16 },
  trainedSkills: ['Arcana', 'Bluff'],
  selectedFeatNames: [],
  classPowerSource: 'Arcane',
};

const hybridFighterWizard: BuildContext = {
  level: 6,
  className: 'Hybrid Fighter/Wizard',
  raceName: 'Human',
  hybridClassNames: ['Fighter', 'Wizard'],
  abilities: { Str: 16, Dex: 13, Con: 14, Int: 16, Wis: 10, Cha: 10 },
  trainedSkills: ['Arcana'],
  selectedFeatNames: [],
  classPowerSource: 'Martial, Arcane',
};

const humanWizard: BuildContext = {
  level: 6,
  className: 'Wizard',
  raceName: 'Human',
  abilities: { Str: 10, Dex: 13, Con: 14, Int: 18, Wis: 10, Cha: 10 },
  trainedSkills: ['Arcana'],
  selectedFeatNames: [],
  classPowerSource: 'Arcane',
};

const dragonbornPaladin: BuildContext = {
  level: 4,
  className: 'Paladin',
  raceName: 'Dragonborn',
  abilities: { Str: 16, Dex: 10, Con: 14, Int: 10, Wis: 12, Cha: 15 },
  trainedSkills: ['Religion'],
  selectedFeatNames: [],
  classPowerSource: 'Divine',
};

test('a race-and-power atom pair blocks full-confidence when the race does not match, passes when it does', () => {
  const blocked = checkFeatEligibility('Genasi, acid surge racial power', 'Heroic', 5, hobgoblinWarlock);
  assert.equal(blocked.eligible, false);
  assert.equal(blocked.confidence, 'full');
  const own = checkFeatEligibility('Genasi, acid surge racial power', 'Heroic', 8, genasiWarlock);
  assert.equal(own.eligible, true, `a genasi with the racial power must pass — got: ${JSON.stringify(own)}`);
});

test("Str 13, hobgoblin: the hobgoblin's own line passes for the hobgoblin, blocks for the genasi", () => {
  const own = checkFeatEligibility('Str 13, hobgoblin', 'Heroic', 5, hobgoblinWarlock);
  assert.equal(own.eligible, true);
  const other = checkFeatEligibility('Str 13, hobgoblin', 'Heroic', 8, genasiWarlock);
  assert.equal(other.eligible, false);
  assert.equal(other.confidence, 'full');
});

test('Elf or Eladrin blocks a Genasi full-confidence (neither race)', () => {
  const res = checkFeatEligibility('Elf or Eladrin', 'Heroic', 8, genasiWarlock);
  assert.equal(res.eligible, false);
  assert.equal(res.confidence, 'full');
});

test('Dex 13 or Int 13: an ability-only OR passes when either score meets it', () => {
  // Genasi context has Dex 13 AND Int 13 — either alone should suffice.
  const res = checkFeatEligibility('Dex 13 or Int 13', 'Heroic', 8, genasiWarlock);
  assert.equal(res.eligible, true, `should pass on Dex 13 alone — got ${JSON.stringify(res)}`);
  const failing: BuildContext = { ...genasiWarlock, abilities: { ...genasiWarlock.abilities!, Dex: 10, Int: 10 } };
  const blocked = checkFeatEligibility('Dex 13 or Int 13', 'Heroic', 8, failing);
  assert.equal(blocked.eligible, false);
  assert.equal(blocked.confidence, 'full');
});

test('11th level blocks a level-4 character full-confidence', () => {
  const res = checkFeatEligibility('11th level', 'Heroic', 4, dragonbornPaladin);
  assert.equal(res.eligible, false);
  assert.equal(res.confidence, 'full');
  assert.match(res.note, /level 11/);
});

test('Any arcane class passes the Genasi Warlock (arcane power source)', () => {
  const res = checkFeatEligibility('Any arcane class', 'Heroic', 8, genasiWarlock);
  assert.equal(res.eligible, true);
  assert.equal(res.confidence, 'full');
});

test('Trained in Arcana passes when the character trained it', () => {
  const res = checkFeatEligibility('Trained in Arcana', 'Heroic', 8, genasiWarlock);
  assert.equal(res.eligible, true);
  assert.equal(res.confidence, 'full');
  const untrained: BuildContext = { ...genasiWarlock, trainedSkills: ['Bluff'] };
  const blocked = checkFeatEligibility('Trained in Arcana', 'Heroic', 8, untrained);
  assert.equal(blocked.eligible, false);
});

test('a bare class name passes the matching primary class', () => {
  const res = checkFeatEligibility('Wizard', 'Heroic', 6, humanWizard);
  assert.equal(res.eligible, true);
  assert.equal(res.confidence, 'full');
});

test('a bare class name also passes a HYBRID half via hybridClassNames', () => {
  // hybridFighterWizard's primary className is "Hybrid Fighter/Wizard", not
  // "Wizard" — the classNames.has(lower) branch strips a "Hybrid " PREFIX
  // off ctx.className, but hybridClassNames is what actually satisfies it.
  const res = checkFeatEligibility('Wizard', 'Heroic', 6, hybridFighterWizard);
  assert.equal(res.eligible, true, `hybrid wizard half must satisfy a bare "Wizard" prereq — got ${JSON.stringify(res)}`);
});

test('a literal "Hybrid Wizard" printed prereq is confirmed for a hybrid wizard half (0.8.349 closed the gap)', () => {
  // Was a documented GAP: "hybrid wizard" fell through to the unknown-token
  // handling and degraded to partial. 0.8.349 (B-HYB, Dragon 400's "Hybrid
  // Blackguard" / "Hybrid Executioner" rows) reads a positive "Hybrid <class>"
  // atom against the hybrid halves at full confidence (hybridClassAtomMet).
  const res = checkFeatEligibility('Hybrid Wizard', 'Heroic', 6, hybridFighterWizard);
  assert.equal(res.eligible, true);
  assert.equal(res.confidence, 'full');
});

test('Vistani Heritage: an unreadable racial-heritage phrase is not a confirmed miss', () => {
  const res = checkFeatEligibility('Vistani Heritage', 'Heroic', 8, genasiWarlock);
  assert.equal(res.eligible, true);
  assert.notEqual(res.confidence, 'full');
});

test('Bard or Skald: a class-only OR blocks a Warlock full-confidence, passes a Bard', () => {
  const res = checkFeatEligibility('Bard or Skald', 'Heroic', 8, genasiWarlock);
  assert.equal(res.eligible, false);
  assert.equal(res.confidence, 'full');
  const bard: BuildContext = { ...genasiWarlock, className: 'Bard' };
  const passes = checkFeatEligibility('Bard or Skald', 'Heroic', 8, bard);
  assert.equal(passes.eligible, true);
});

test('Paladin, Cha 13: an AND of class + ability passes when both hold, blocks on either failing', () => {
  const res = checkFeatEligibility('Paladin, Cha 13', 'Heroic', 4, dragonbornPaladin);
  assert.equal(res.eligible, true, `Cha 15 Paladin should pass — got ${JSON.stringify(res)}`);
  const lowCha: BuildContext = { ...dragonbornPaladin, abilities: { ...dragonbornPaladin.abilities!, Cha: 10 } };
  const blockedByAbility = checkFeatEligibility('Paladin, Cha 13', 'Heroic', 4, lowCha);
  assert.equal(blockedByAbility.eligible, false);
  const blockedByClass = checkFeatEligibility('Paladin, Cha 13', 'Heroic', 4, { ...dragonbornPaladin, className: 'Cleric' });
  assert.equal(blockedByClass.eligible, false);
});
