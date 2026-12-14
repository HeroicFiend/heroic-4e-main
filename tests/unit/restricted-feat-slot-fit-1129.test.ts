/**
 * Lane B1's leftover (item 7 of lane B2): Traveler's Harlequin's Master of Many Paths ("one additional feat, which must
 * be a class-specific multiclass feat"), Multiclass Mastery (two multiclass feats) and the Radiant Fist (a divinity
 * feat) add a feat slot from `select Feat Category="…"`, but the list for it was not narrowed. The builder does not bind
 * feats to slots, so a feat is refused when taking it would leave a feat with no seat: every feat beyond the ordinary
 * slots must sit in a restricted slot whose category it carries. The feat's kinds are its category_refs (local mirror,
 * 2026-11-29: Arcane Initiate → MULTICLASS_WIZARD, MULTICLASS, CLASS-SPECIFIC_MULTICLASS; Novice Power → MULTICLASS only;
 * Armor of Bahamut → DIVINITY; Toughness → none).
 *
 * Run: node --import tsx --test tests/unit/restricted-feat-slot-fit-1129.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { featCategoryRef, restrictedFeatSlots } from '../../packages/client/src/utils/restrictedFeatSlots.ts';
import { featFitsCategory, featsSeatable, restrictedSlotRefusal } from '../../packages/client/src/utils/restrictedFeatFit.ts';

const ARCANE_INITIATE = { categoryRefs: ['ID_INTERNAL_CATEGORY_MULTICLASS_WIZARD', 'ID_INTERNAL_CATEGORY_MULTICLASS', 'ID_INTERNAL_CATEGORY_CLASS-SPECIFIC_MULTICLASS'] };
const NOVICE_POWER = { categoryRefs: ['ID_INTERNAL_CATEGORY_MULTICLASS_ENCOUNTER', 'ID_INTERNAL_CATEGORY_MULTICLASS'] };
const TOUGHNESS = { categoryRefs: [] as string[] };
const ARMOR_OF_BAHAMUT = { categoryRefs: ['ID_INTERNAL_CATEGORY_DIVINITY'] };
const HARLEQUIN = { categoryRef: featCategoryRef('Class-Specific Multiclass'), restriction: 'class-specific multiclass feat', sourceEntryName: 'Master of Many Paths' };

test('the select\'s category reads as a category_refs id; the slot carries it', () => {
  assert.equal(featCategoryRef('Class-Specific Multiclass'), 'ID_INTERNAL_CATEGORY_CLASS-SPECIFIC_MULTICLASS');
  assert.equal(featCategoryRef('Divinity'), 'ID_INTERNAL_CATEGORY_DIVINITY');
  assert.equal(featCategoryRef('ID_INTERNAL_CATEGORY_MULTICLASS'), 'ID_INTERNAL_CATEGORY_MULTICLASS');
  const [slot] = restrictedFeatSlots([{ selectionType: 'Feat', category: 'Divinity', count: 1, sourceEntryId: 'x', sourceEntryName: 'Channel Divinity - Radiant Fist' }], 5);
  assert.equal(slot.categoryRef, 'ID_INTERNAL_CATEGORY_DIVINITY');
});

test('a feat fits by its refs; without refs a class-specific slot reads multiclassTarget; otherwise unknown', () => {
  assert.equal(featFitsCategory(ARCANE_INITIATE, HARLEQUIN.categoryRef), true);
  assert.equal(featFitsCategory(NOVICE_POWER, HARLEQUIN.categoryRef), false);
  assert.equal(featFitsCategory(NOVICE_POWER, 'ID_INTERNAL_CATEGORY_MULTICLASS'), true);
  assert.equal(featFitsCategory({ multiclassTarget: 'Wizard' }, HARLEQUIN.categoryRef), true);
  assert.equal(featFitsCategory({ multiclassTarget: null }, HARLEQUIN.categoryRef), false);
  assert.equal(featFitsCategory({ multiclassTarget: null }, 'ID_INTERNAL_CATEGORY_DIVINITY'), null);
  assert.equal(featFitsCategory(null, HARLEQUIN.categoryRef), null);
});

test('Harlequin with 1 ordinary slot left: anything goes; with the ordinary slots full, only a class-specific multiclass feat', () => {
  // 9 ordinary slots, 8 taken: Toughness may take the 9th ordinary slot.
  const eight = Array.from({ length: 8 }, () => TOUGHNESS);
  assert.equal(restrictedSlotRefusal(TOUGHNESS, eight, 9, [HARLEQUIN]), null);
  // 9 taken: the open slot is the Harlequin's.
  const nine = [...eight, TOUGHNESS];
  const why = restrictedSlotRefusal(TOUGHNESS, nine, 9, [HARLEQUIN]);
  assert.equal(why, 'Your open feat slot takes only a class-specific multiclass feat (Master of Many Paths)');
  assert.equal(restrictedSlotRefusal(NOVICE_POWER, nine, 9, [HARLEQUIN]) !== null, true, 'Novice Power is multiclass but not class-specific');
  assert.equal(restrictedSlotRefusal(ARCANE_INITIATE, nine, 9, [HARLEQUIN]), null);
  // A multiclass feat already taken in an ordinary slot can move into the Harlequin's, freeing an ordinary one.
  const withInitiate = [...eight, ARCANE_INITIATE];
  assert.equal(restrictedSlotRefusal(TOUGHNESS, withInitiate, 9, [HARLEQUIN]), null);
});

test('Multiclass Mastery\'s two slots and the Radiant Fist\'s; an unknown feat is never refused; a broken save blames no row', () => {
  const mm = { categoryRef: 'ID_INTERNAL_CATEGORY_MULTICLASS', restriction: 'multiclass feat', sourceEntryName: 'Multiclass Mastery' };
  assert.equal(featsSeatable([TOUGHNESS, NOVICE_POWER, ARCANE_INITIATE], 1, [mm, mm]), true);
  assert.equal(featsSeatable([TOUGHNESS, TOUGHNESS, ARCANE_INITIATE], 1, [mm, mm]), false);
  const fist = { categoryRef: 'ID_INTERNAL_CATEGORY_DIVINITY', restriction: 'divinity feat', sourceEntryName: 'Channel Divinity - Radiant Fist' };
  assert.equal(restrictedSlotRefusal(ARMOR_OF_BAHAMUT, [TOUGHNESS], 1, [fist]), null);
  assert.match(String(restrictedSlotRefusal(TOUGHNESS, [TOUGHNESS], 1, [fist])), /divinity feat \(Channel Divinity - Radiant Fist\)/);
  assert.equal(restrictedSlotRefusal({ multiclassTarget: null }, [TOUGHNESS], 1, [fist]), null, 'unknown kind: not refused');
  assert.equal(restrictedSlotRefusal(TOUGHNESS, [TOUGHNESS, TOUGHNESS], 1, [fist]), null, 'already unseatable: not blamed on the candidate');
});

test('wiring: the server sends categoryRefs; the Feats step stamps, hides under Eligible only, and refuses at take time', () => {
  const server = fs.readFileSync(new URL('../../packages/server/src/services/builder.ts', import.meta.url), 'utf8');
  assert.match(server, /const categoryRefs: string\[\] = Array\.isArray\(row\.category_refs\) \? row\.category_refs : \[\];/);
  const feats = fs.readFileSync(new URL('../../packages/client/src/components/builder/steps/FeatsStep.vue', import.meta.url), 'utf8');
  assert.match(feats, /let result = slotJudgedFeats\.value;/);
  assert.match(feats, /if \(slotRefusal\(feat\) && !store\.featPrereqOverride\) return;/);
  assert.match(feats, /noteFeatKinds\(all\);/);
});
