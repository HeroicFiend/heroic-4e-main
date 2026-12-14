/**
 * Migration 088 (lane B-DATA, 0.8.348) — the prerequisite strings it writes, read back through the feat picker's
 * own reader (server builder.ts checkFeatEligibility; no database needed for these clauses).
 *
 * Tracker 2rUtimNyqVmzBRgUIc8G: Templar's Domain showed "May require: ID_FMP_CLASS_FEATURE_395" and could
 * never be taken. The id is the cleric's Healer's Lore (right feature, wrong form): the reader resolves racial-trait
 * and power ids, but a bare class-feature id fell through to "May require: <id>" for everyone.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkFeatEligibility } from '../../packages/server/src/services/builder.ts';

const SQL = readFileSync(new URL('../../packages/db/migrations/088_data_patches_1103.sql', import.meta.url), 'utf8');

const BEFORE = 'Cleric, ID_FMP_CLASS_FEATURE_395, !Warpriest, !ID_FMP_CLASS_FEATURE_4058';
const AFTER = "Cleric, Healer's Lore class feature, !Warpriest, !ID_FMP_CLASS_FEATURE_4058";

const cleric = (features: string[]) => ({
  level: 1, className: 'Cleric', classId: 'ID_FMP_CLASS_2', classFeatureNames: features,
  selectedFeatNames: [], grantedFeatNames: [], multiclassTargets: [], hybridClassNames: [],
}) as any;

test('088 writes the Templar\'s Domain prerequisite this test reads', () => {
  assert.ok(SQL.includes("replace(prereqs, 'ID_FMP_CLASS_FEATURE_395', 'Healer''s Lore class feature')"));
  assert.equal(BEFORE.replace('ID_FMP_CLASS_FEATURE_395', "Healer's Lore class feature"), AFTER);
});

test('the pre-088 raw id now resolves too (0.8.348 B-RULES): a cleric WITH Healer\'s Lore qualifies and no raw id leaks', () => {
  // Before 0.8.348 this string was refused for everyone with "May require: ID_FMP_CLASS_FEATURE_395" (the reported
  // bug); the server now resolves a raw class-feature id to its name, so the data patch and the reader agree.
  const r = checkFeatEligibility(BEFORE, 'Heroic', 1, cleric(["Healer's Lore", 'Channel Divinity', 'Healing Word']));
  assert.equal(r.eligible, true, r.note);
  // Without the id→name table loaded (setClassFeatureIdsForTest) the reader cannot name the feature, so it is
  // advisory ("Unchecked: …") rather than a refusal; the named form (AFTER) is checked at full confidence below.
  assert.notEqual(r.confidence, 'full');
});

test('after 088: a cleric with Healer\'s Lore qualifies for Templar\'s Domain', () => {
  const r = checkFeatEligibility(AFTER, 'Heroic', 1, cleric(["Healer's Lore", 'Channel Divinity', 'Healing Word']));
  assert.equal(r.eligible, true, r.note);
  assert.equal(r.confidence, 'full');
});

test('after 088: a battle cleric (Battle Cleric\'s Lore replaces Healer\'s Lore) is refused by name', () => {
  const r = checkFeatEligibility(AFTER, 'Heroic', 1, cleric(["Battle Cleric's Lore", 'Channel Divinity', 'Healing Word']));
  assert.equal(r.eligible, false);
  assert.equal(r.note, "Requires Healer's Lore class feature");
});

test('after 088: a non-cleric is still refused', () => {
  const r = checkFeatEligibility(AFTER, 'Heroic', 1, {
    level: 1, className: 'Fighter', classId: 'ID_FMP_CLASS_3', classFeatureNames: ['Combat Agility', 'Combat Challenge'],
    selectedFeatNames: [], grantedFeatNames: [], multiclassTargets: [], hybridClassNames: [],
  } as any);
  assert.equal(r.eligible, false);
});
