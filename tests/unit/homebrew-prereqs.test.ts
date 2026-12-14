/**
 * 0.8.309 — printed prerequisites, read by one evaluator on both sides.
 *
 * A user (a races pack): a feat whose prerequisite names their homebrew race "Upland Quillfolk" was takeable
 * by anybody. Two separate reasons, and the fix is one evaluator both sides call:
 *
 *   - homebrewToListItem never sets `eligible`, and homebrew feats are merged into the list AFTER the
 *     server answered — so a homebrew feat's printPrereqs was printed under the row and enforced by
 *     nothing at all.
 *   - the server's checkFeatEligibility race branch keys on a ~50-name allowlist of OFFICIAL races, so a
 *     prerequisite naming a homebrew race fell through as unchecked.
 *
 * Run: node --import tsx --test tests/unit/homebrew-prereqs.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluatePrintedPrereqs, splitPrereqClauses, matchesRaceName,
  OFFICIAL_RACE_NAMES, OFFICIAL_CLASS_NAMES,
  type PrereqCharacter,
} from '../../packages/shared/src/rules/prereqText.js';
import { checkFeatEligibility, type BuildContext } from '../../packages/server/src/services/builder.js';

const quillfolk: PrereqCharacter = {
  level: 6,
  raceNames: ['Upland Quillfolk'],
  classNames: ['Paladin'],
  abilities: { Str: 16, Con: 12, Dex: 10, Int: 11, Wis: 14, Cha: 13 },
  trainedSkills: ['Religion', 'Diplomacy'],
  featureNames: ['Divine Challenge', 'Quill Mending', 'Toughness'],
};

const dwarf: PrereqCharacter = {
  level: 6,
  raceNames: ['Dwarf'],
  classNames: ['Fighter'],
  abilities: { Str: 18, Con: 16, Dex: 11, Int: 10, Wis: 12, Cha: 8 },
  trainedSkills: ['Athletics', 'Endurance'],
  featureNames: ['Combat Challenge', 'Cast-Iron Stomach'],
};

/** The pack's own names, as the client hands them over (homebrewVocabulary). */
const packVocab = { races: ['Upland Quillfolk', 'Ridge Dwarf'], features: ['Quill Mending'] };

// ── 1. A user's case ───────────────────────────────────────────────────────

test("a Quillfolk-only feat is takeable on a Quillfolk and greyed on a dwarf", () => {
  const prereq = 'Upland Quillfolk';
  const yes = evaluatePrintedPrereqs(prereq, quillfolk, packVocab);
  assert.equal(yes.eligible, true);
  assert.deepEqual(yes.reasons, []);
  assert.equal(yes.confidence, 'full');

  const no = evaluatePrintedPrereqs(prereq, dwarf, packVocab);
  assert.equal(no.eligible, false);
  assert.deepEqual(no.reasons, ['Requires Upland Quillfolk']);
  assert.equal(no.confidence, 'full');
});

test("without the pack vocabulary the dwarf case degrades to unchecked — never to a wrong block", () => {
  // The honest failure mode: an unknown name we have no reason to call a race stays unreadable, the feat
  // stays takeable, and the row says it could not be verified.
  const blind = evaluatePrintedPrereqs('Upland Quillfolk', dwarf);
  assert.equal(blind.eligible, true);
  assert.equal(blind.confidence, 'partial');
  assert.deepEqual(blind.unchecked, ['Upland Quillfolk']);
  // The Quillfolk themselves never need the vocabulary: their own race is always part of it.
  assert.equal(evaluatePrintedPrereqs('Upland Quillfolk', quillfolk).eligible, true);
});

test('a homebrew SUBRACE satisfies the parent-race clause, the way Longtooth Shifter does', () => {
  assert.equal(evaluatePrintedPrereqs('Quillfolk', quillfolk, packVocab).eligible, true);
  // …and never the other way: Half-Elf is not an Elf.
  const halfElf: PrereqCharacter = { ...dwarf, raceNames: ['Half-Elf'] };
  assert.equal(evaluatePrintedPrereqs('Elf', halfElf).eligible, false);
});

// ── 2. Each clause type ───────────────────────────────────────────────────

test('race', () => {
  assert.equal(evaluatePrintedPrereqs('Dwarf', dwarf).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Dwarf race', dwarf).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Eladrin', dwarf).eligible, false);
  assert.deepEqual(evaluatePrintedPrereqs('Eladrin', dwarf).reasons, ['Requires Eladrin']);
});

test('class, hybrid half and counts-as', () => {
  assert.equal(evaluatePrintedPrereqs('Fighter', dwarf).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Wizard', dwarf).eligible, false);
  const hybrid: PrereqCharacter = { ...dwarf, classNames: ['Fighter', 'Wizard'] };
  assert.equal(evaluatePrintedPrereqs('Wizard', hybrid).eligible, true);
});

test('level: "11th level", "11th-level", "Level 11"', () => {
  for (const form of ['11th level', '11th-level', 'Level 11', 'level 11']) {
    assert.equal(evaluatePrintedPrereqs(form, dwarf).eligible, false, `${form} blocks at level 6`);
    assert.equal(evaluatePrintedPrereqs(form, { ...dwarf, level: 11 }).eligible, true, `${form} opens at 11`);
  }
  assert.deepEqual(evaluatePrintedPrereqs('11th level', dwarf).reasons, ['Requires 11th level']);
});

test('tier words track the level they mean', () => {
  assert.equal(evaluatePrintedPrereqs('Paragon tier', dwarf).eligible, false);
  assert.equal(evaluatePrintedPrereqs('Paragon tier', { ...dwarf, level: 11 }).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Epic tier', { ...dwarf, level: 11 }).eligible, false);
  assert.equal(evaluatePrintedPrereqs('Heroic tier', dwarf).eligible, true);
});

test('ability thresholds, abbreviated and spelled out', () => {
  assert.equal(evaluatePrintedPrereqs('Str 13', dwarf).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Strength 13', dwarf).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Cha 13', dwarf).eligible, false);
  assert.deepEqual(evaluatePrintedPrereqs('Cha 13', dwarf).reasons, ['Requires Cha 13']);
  assert.equal(evaluatePrintedPrereqs('Wis 15', dwarf).eligible, false);
});

test('"Dex 15 or Int 15" — one alternative is enough', () => {
  const dexy: PrereqCharacter = { ...dwarf, abilities: { ...dwarf.abilities, Dex: 16, Int: 10 } };
  const inty: PrereqCharacter = { ...dwarf, abilities: { ...dwarf.abilities, Dex: 10, Int: 16 } };
  assert.equal(evaluatePrintedPrereqs('Dex 15 or Int 15', dexy).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Dex 15 or Int 15', inty).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Dex 15 or Int 15', dwarf).eligible, false);
  assert.deepEqual(evaluatePrintedPrereqs('Dex 15 or Int 15', dwarf).reasons, ['Requires Dex 15 or Int 15']);
});

test('trained skills, single and alternatives, long and short forms', () => {
  assert.equal(evaluatePrintedPrereqs('Trained in Athletics', dwarf).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Training in Athletics', dwarf).eligible, true);
  assert.equal(evaluatePrintedPrereqs('You must be trained in Athletics', dwarf).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Trained in Stealth', dwarf).eligible, false);
  assert.equal(evaluatePrintedPrereqs('Trained in Dungeoneering or Nature', dwarf).eligible, false);
  assert.equal(evaluatePrintedPrereqs('Trained in Stealth or Athletics', dwarf).eligible, true);
});

test('named feats, class features, racial traits and powers', () => {
  assert.equal(evaluatePrintedPrereqs('Toughness feat', quillfolk).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Toughness', quillfolk).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Divine Challenge class feature', quillfolk).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Combat Challenge class feature', quillfolk).eligible, false);
  assert.equal(evaluatePrintedPrereqs('Quill Mending racial power', quillfolk).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Quill Mending racial power', dwarf).eligible, false);
});

test('a named feat with a parenthetical variant counts for the bare name', () => {
  const expert: PrereqCharacter = { ...dwarf, featureNames: ['Weapon Expertise (Heavy Blade)'] };
  assert.equal(evaluatePrintedPrereqs('Weapon Expertise feat', expert).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Weapon Focus feat', expert).eligible, false);
});

test('"any <something>" stays unchecked rather than guessing', () => {
  const r = evaluatePrintedPrereqs('Any martial class', dwarf);
  assert.equal(r.eligible, true);
  assert.equal(r.confidence, 'partial');
});

// ── 3. Splitting: AND parts, OR groups, Oxford commas ─────────────────────

test('"A; B" and "A, B" are both AND — every clause must hold', () => {
  assert.equal(evaluatePrintedPrereqs('Dwarf; Str 13', dwarf).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Dwarf, Str 13', dwarf).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Dwarf; Cha 13', dwarf).eligible, false);
  assert.deepEqual(evaluatePrintedPrereqs('Eladrin; Cha 13', dwarf).reasons,
    ['Requires Eladrin', 'Requires Cha 13']);
});

test('an Oxford-comma list ending in "or" is ONE group of alternatives, not three blocks', () => {
  // The bug this rule exists for: flattened, the list hard-blocked everyone on whichever one they lacked.
  const clauses = splitPrereqClauses('Dwarf, elf, or halfling');
  assert.equal(clauses.length, 1);
  assert.deepEqual(clauses[0].alternatives, ['Dwarf', 'elf', 'halfling']);
  assert.equal(evaluatePrintedPrereqs('Dwarf, elf, or halfling', dwarf).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Eladrin, elf, or halfling', dwarf).eligible, false);
});

test('a leading "Prerequisite:" label is not a clause', () => {
  assert.equal(evaluatePrintedPrereqs('Prerequisite: Dwarf', dwarf).eligible, true);
  assert.equal(evaluatePrintedPrereqs('Prerequisites: Dwarf, Str 13', dwarf).eligible, true);
});

test('a mixed line: race AND level AND ability AND a trained skill', () => {
  const line = 'Dwarf; 11th level; Str 15; Trained in Endurance';
  assert.equal(evaluatePrintedPrereqs(line, dwarf).eligible, false);
  assert.deepEqual(evaluatePrintedPrereqs(line, dwarf).reasons, ['Requires 11th level']);
  assert.equal(evaluatePrintedPrereqs(line, { ...dwarf, level: 11 }).eligible, true);
});

// ── 4. The safe defaults ──────────────────────────────────────────────────

test('no prerequisites at all: eligible, full confidence, nothing to say', () => {
  for (const p of [null, undefined, '', '   ']) {
    const r = evaluatePrintedPrereqs(p, dwarf);
    assert.deepEqual(r, { eligible: true, reasons: [], unchecked: [], confidence: 'full' });
  }
});

test('free text nobody can read is unchecked, not a block', () => {
  const r = evaluatePrintedPrereqs('Must have impressed the hill elders at least once', dwarf);
  assert.equal(r.eligible, true);
  assert.equal(r.confidence, 'partial');
  assert.equal(r.unchecked.length, 1);
});

test('smart apostrophes and en-dashes fold before matching', () => {
  const cursed: PrereqCharacter = { ...dwarf, featureNames: ["Warlock's Curse"] };
  assert.equal(evaluatePrintedPrereqs('Warlock’s Curse class feature', cursed).eligible, true);
  assert.equal(evaluatePrintedPrereqs('11th–level', { ...dwarf, level: 11 }).eligible, true);
});

test('case and spacing do not matter', () => {
  assert.equal(evaluatePrintedPrereqs('  dwarf  ', dwarf).eligible, true);
  assert.equal(evaluatePrintedPrereqs('TRAINED IN ATHLETICS', dwarf).eligible, true);
});

test('the official name lists are exported once, for both callers', () => {
  assert.ok(OFFICIAL_RACE_NAMES.includes('dwarf'));
  assert.ok(OFFICIAL_RACE_NAMES.includes('longtooth shifter'));
  assert.ok(OFFICIAL_CLASS_NAMES.includes('fighter'));
  assert.ok(OFFICIAL_CLASS_NAMES.includes("sha'ir"));
});

// ── 5. The stamping contract the picker row depends on ────────────────────

test('a failed clause produces a note the row can grey itself with', () => {
  const r = evaluatePrintedPrereqs('Upland Quillfolk; Wis 15', dwarf, packVocab);
  assert.equal(r.eligible, false);
  assert.equal(r.reasons.join('; '), 'Requires Upland Quillfolk; Requires Wis 15');
});

test('an ability clause with no scores given is unchecked, not a false block', () => {
  const noScores: PrereqCharacter = { level: 6, raceNames: ['Dwarf'] };
  const r = evaluatePrintedPrereqs('Str 13', noScores);
  assert.equal(r.eligible, true);
  assert.equal(r.confidence, 'partial');
});

// ── 6. The server's race branch, through the same name matcher ────────────

test('matchesRaceName answers only about the names it is handed', () => {
  assert.equal(matchesRaceName(['Upland Quillfolk'], 'Upland Quillfolk'), true);
  assert.equal(matchesRaceName(['Upland Quillfolk'], 'Quillfolk'), true, 'subrace suffix');
  assert.equal(matchesRaceName(['Upland Quillfolk'], 'Quillfolk race'), true, '" race" suffix stripped');
  assert.equal(matchesRaceName(['Upland Quillfolk'], 'Dwarf'), false);
  // It must NEVER claim a class or a feat name — that was the first cut of this
  // fix and it blocked every "fighter or rogue" feat on a dwarf fighter.
  assert.equal(matchesRaceName(['Dwarf'], 'fighter'), false);
  assert.equal(matchesRaceName(['Dwarf'], 'Weapon Expertise'), false);
  assert.equal(matchesRaceName([], 'Dwarf'), false);
  assert.equal(matchesRaceName(['Half-Elf'], 'Elf'), false, 'Half-Elf is not an Elf');
});

test("server: an official feat whose prerequisite names the character's HOMEBREW race", () => {
  // Before, the race branch keyed on a ~50-name allowlist of official races, so "Upland Quillfolk" matched
  // nothing, the clause fell through as unchecked, and the feat read as takeable by anyone.
  const ctx: BuildContext = {
    level: 6, className: 'Paladin', raceName: 'Upland Quillfolk',
    trainedSkills: ['Religion'], selectedFeatNames: [],
  };
  const yes = checkFeatEligibility('Upland Quillfolk', null, 6, ctx);
  assert.equal(yes.eligible, true);
  assert.equal(yes.confidence, 'full', 'the clause is READ now, not skipped');

  const dwarfCtx: BuildContext = { ...ctx, raceName: 'Dwarf' };
  const no = checkFeatEligibility('Upland Quillfolk', null, 6, dwarfCtx);
  // The dwarf does not have the race, and the server has no vocabulary that says "Upland Quillfolk" is a
  // race at all, so the clause stays unreadable rather than becoming a wrong block. The homebrew feat
  // itself is judged on the CLIENT, where the pack's names are known (the rows above).
  assert.equal(no.confidence !== 'full' || no.eligible === false, true);
});

test('server: the official races still answer exactly as they did', () => {
  const dwarfCtx: BuildContext = { level: 6, className: 'Fighter', raceName: 'Dwarf', selectedFeatNames: [] };
  assert.equal(checkFeatEligibility('Dwarf', null, 6, dwarfCtx).eligible, true);
  assert.equal(checkFeatEligibility('Eladrin', null, 6, dwarfCtx).eligible, false);
  const shifterCtx: BuildContext = { ...dwarfCtx, raceName: 'Longtooth Shifter' };
  assert.equal(checkFeatEligibility('Shifter', null, 6, shifterCtx).eligible, true);
});
