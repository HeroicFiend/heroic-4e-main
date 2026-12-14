/**
 * "Hide ineligible" must hide the race-locked feats — and nothing else.
 *
 * (0.8.314 wave): a Hobgoblin Warlock with eligible-only on still saw
 * Genasi, Dragonborn and Elf feats. The list's eligibility is checked against
 * the `prereqs` COLUMN, but the PRINTED prerequisite on the curated rows
 * carries atoms the column dropped — Acid Wash prints "Genasi, acid surge
 * racial power" and its column holds only "acid surge racial power". The
 * checker then had nothing to block on and answered eligible/partial, which
 * the client keeps (it drops only eligible:false).
 *
 * The list now asks the printed line as well, but adopts its verdict ONLY
 * when the checker can name the kind of atom that refused (`blockedBy`:
 * race, class, level, ability). The second half of this file is the reason
 * for that gate: six families whose printed lines read as confident misses
 * to a grammar that is in fact guessing, every one of them a feat the
 * character can take.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  adoptPrintedVerdict, checkFeatEligibility,
  type BuildContext, type EligibilityResult,
} from '../../packages/server/src/services/builder.js';

const hobgoblinWarlock: BuildContext = {
  level: 5,
  className: 'Warlock',
  raceName: 'Hobgoblin',
  trainedSkills: ['Arcana', 'Bluff'],
  selectedFeatNames: [],
};

/** What the `prereqs` column says when it can't settle the row. */
const COLUMN_ELIGIBLE: EligibilityResult = { eligible: true, note: '', confidence: 'partial' };

/** The published verdict for a row whose column left it eligible. */
const publish = (printed: string, ctx: BuildContext, tier: string | null = 'Heroic') =>
  adoptPrintedVerdict(COLUMN_ELIGIBLE, checkFeatEligibility(printed, tier, ctx.level, ctx));

// ── The rows that SHOULD go ──────────────────────────────────

test('a printed race prereq is a full-confidence miss even with an unreadable second atom', () => {
  for (const printed of [
    'Genasi, acid surge racial power',
    'Dragonborn, dragon breath racial power',
    'Elf, Aerenal background',
  ]) {
    const res = checkFeatEligibility(printed, 'Heroic', 5, hobgoblinWarlock);
    assert.equal(res.eligible, false, `${printed} must block`);
    assert.equal(res.confidence, 'full', `${printed} must block with full confidence`);
    assert.equal(res.blockedBy, 'race', `${printed} must say a race refused it`);
  }
});

test("those three rows leave the hobgoblin's eligible-only list", () => {
  for (const printed of [
    'Genasi, acid surge racial power',
    'Dragonborn, dragon breath racial power',
    'Elf, Aerenal background',
  ]) {
    assert.equal(publish(printed, hobgoblinWarlock).eligible, false, printed);
  }
});

test("the hobgoblin's OWN feats stay takeable", () => {
  for (const printed of ['Hobgoblin', 'Str 13, hobgoblin']) {
    assert.equal(checkFeatEligibility(printed, 'Heroic', 5, hobgoblinWarlock).eligible, true, printed);
    assert.equal(publish(printed, hobgoblinWarlock).eligible, true, printed);
  }
});

test('a printed line the checker cannot read is NOT a confirmed miss (never adopted)', () => {
  const res = checkFeatEligibility('Vistani Heritage', 'Heroic', 5, hobgoblinWarlock);
  assert.equal(res.eligible, true);
  assert.notEqual(res.confidence, 'full');
  assert.equal(publish('Vistani Heritage', hobgoblinWarlock).eligible, true);
});

// ── The rows that MUST STAY (the blockedBy gate) ─────────────
// Every one of these is a feat the character can take whose printed line the
// grammar reads as a confident miss. Before the gate, the list hid them.

test('multiclass-feat prereqs in either word order stay listed', () => {
  const sorcererMc: BuildContext = {
    level: 5, className: 'Fighter', raceName: 'Human',
    multiclassTargets: ['Sorcerer'], selectedFeatNames: ['Arcane Initiate'],
    trainedSkills: ['Athletics'],
  };
  for (const printed of ['Any sorcerer multiclass feat', 'Wizard multiclass feat']) {
    assert.equal(publish(printed, sorcererMc).eligible, true,
      `${printed} — the generic "X feat" branch is guessing, not judging`);
  }
});

test('an alignment OR phrase stays listed', () => {
  const paladin: BuildContext = {
    level: 5, className: 'Paladin', raceName: 'Human',
    alignment: 'Lawful Good', trainedSkills: ['Religion'], selectedFeatNames: [],
  };
  assert.equal(publish('Good or lawful good alignment', paladin).eligible, true);
});

test('a racial-trait atom the client never sends stays listed', () => {
  const dragonborn: BuildContext = {
    level: 5, className: 'Fighter', raceName: 'Dragonborn',
    racialTraitNames: ['Dragonborn Fury', 'Draconic Heritage'],
    trainedSkills: ['Athletics'], selectedFeatNames: [],
  };
  assert.equal(publish('Dragonborn, dragon breath racial trait', dragonborn).eligible, true,
    'the race half passes and the trait half is not a race/class/level/ability refusal');
});

test("a Revenant's race in life satisfies an OR of races", () => {
  const revenant: BuildContext = {
    level: 5, className: 'Rogue', raceName: 'Revenant',
    countsAsRaces: ['Elf'], trainedSkills: ['Stealth'], selectedFeatNames: [],
  };
  // The or-branch handler reads countsAsRaces now, so this is eligible on its
  // own merits — not merely un-adopted.
  assert.equal(checkFeatEligibility('Elf or Eladrin', 'Heroic', 5, revenant).eligible, true);
  assert.equal(publish('Elf or Eladrin', revenant).eligible, true);
});

test('Dual Heritage satisfies an OR of its parent races', () => {
  const halfElf: BuildContext = {
    level: 5, className: 'Bard', raceName: 'Half-Elf',
    racialTraitNames: ['Dual Heritage'], trainedSkills: ['Diplomacy'], selectedFeatNames: [],
  };
  assert.equal(checkFeatEligibility('Human or elf', 'Heroic', 5, halfElf).eligible, true);
});

test('"any arcane class" stays listed for a multiclassed fighter', () => {
  const fighterMc: BuildContext = {
    level: 5, className: 'Fighter', raceName: 'Dwarf',
    multiclassTargets: ['Wizard'], trainedSkills: ['Athletics'], selectedFeatNames: ['Arcane Initiate'],
  };
  assert.equal(publish('Any arcane class', fighterMc).eligible, true);
});

// ── The adoption wrapper itself ──────────────────────────────

test('the wrapper adopts only a named, confident printed refusal', () => {
  const eligible: EligibilityResult = { eligible: true, note: '', confidence: 'partial' };
  const namedMiss: EligibilityResult = { eligible: false, note: 'Requires Genasi', confidence: 'full', blockedBy: 'race' };
  const unnamedMiss: EligibilityResult = { eligible: false, note: 'Requires a multiclass feat', confidence: 'full' };
  const softMiss: EligibilityResult = { eligible: false, note: 'May require', confidence: 'partial', blockedBy: 'race' };

  assert.equal(adoptPrintedVerdict(eligible, namedMiss), namedMiss, 'a named full-confidence miss wins');
  assert.equal(adoptPrintedVerdict(eligible, unnamedMiss), eligible, 'an unnamed miss never wins');
  assert.equal(adoptPrintedVerdict(eligible, softMiss), eligible, 'a partial miss never wins');
  assert.equal(adoptPrintedVerdict(eligible, eligible), eligible);

  // A column verdict that already blocks is never second-guessed.
  const columnMiss: EligibilityResult = { eligible: false, note: 'Requires level 11', confidence: 'full', blockedBy: 'level' };
  assert.equal(adoptPrintedVerdict(columnMiss, namedMiss), columnMiss);
});

test('level and ability refusals are named too', () => {
  const low: BuildContext = {
    level: 5, className: 'Fighter', raceName: 'Human',
    abilities: { Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10 },
    trainedSkills: ['Athletics'], selectedFeatNames: [],
  };
  assert.equal(checkFeatEligibility('Str 15', 'Heroic', 5, low).blockedBy, 'ability');
  assert.equal(checkFeatEligibility('11th level', 'Heroic', 5, low).blockedBy, 'level');
  assert.equal(checkFeatEligibility(null, 'Paragon', 5, low).blockedBy, 'level');
  assert.equal(checkFeatEligibility('Wizard', 'Heroic', 5, low).blockedBy, 'class');
});
