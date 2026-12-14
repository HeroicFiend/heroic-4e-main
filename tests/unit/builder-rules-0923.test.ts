/**
 * Lane C, 0.8.317 — builder prerequisite gaps from the tracker.
 *  - AY4JcHHi: "Psionic Augmentation class feature or Psuedo Psionic
 *    Augmentation class feature" read as ONE feature name → every Ardent,
 *    Battlemind and Psion was locked out of Psionic Celerity and friends.
 *  - ACel0FZi: a Pact Initiate warlord never had an arcane
 *    class for "any arcane class" prerequisites.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkFeatEligibility, foldMulticlassPowerSources } from '../../packages/server/src/services/builder.ts';

const AUGMENT = 'Psionic Augmentation class feature or Psuedo Psionic Augmentation class feature';

test('augment feats: an Ardent with Psionic Augmentation qualifies', () => {
  const r = checkFeatEligibility(AUGMENT, 'Heroic', 1,
    { level: 1, className: 'Ardent', classFeatureNames: ['Psionic Augmentation', 'Ardent Mantle'], multiclassTargets: [] } as any);
  assert.equal(r.eligible, true, r.note);
});

test('augment feats: a Fighter without either feature is still refused', () => {
  const r = checkFeatEligibility(AUGMENT, 'Heroic', 1,
    { level: 1, className: 'Fighter', classFeatureNames: ['Combat Challenge'], multiclassTargets: [] } as any);
  assert.equal(r.eligible, false);
});

const SOURCES = new Map([['warlock', 'Arcane'], ['warlord', 'Martial'], ['druid', 'Primal']]);

test('multiclass Warlock folds Arcane into the class power source', () => {
  const ctx = foldMulticlassPowerSources(
    { level: 21, className: 'Warlord', classPowerSource: 'Martial', multiclassTargets: ['Warlock'] } as any, SOURCES);
  assert.equal(ctx?.classPowerSource, 'Martial,Arcane');
  const r = checkFeatEligibility('21st level, any arcane class; Epic Tier', 'Epic', 21, ctx);
  assert.equal(r.eligible, true, r.note);
});

test('without the multiclass feat a Warlord still lacks an arcane class', () => {
  const ctx = foldMulticlassPowerSources(
    { level: 21, className: 'Warlord', classPowerSource: 'Martial', multiclassTargets: [] } as any, SOURCES);
  assert.equal(ctx?.classPowerSource, 'Martial');
  const r = checkFeatEligibility('21st level, any arcane class; Epic Tier', 'Epic', 21, ctx);
  assert.equal(r.eligible, false);
});

test('no base power source sent: the fold leaves the clause unchecked', () => {
  const ctx = foldMulticlassPowerSources({ level: 21, multiclassTargets: ['Warlock'] } as any, SOURCES);
  assert.equal(ctx?.classPowerSource, undefined);
});

test('paragon/epic ctx sends multiclass and counts-as classes', () => {
  const src = readFileSync(new URL('../../packages/client/src/composables/useEligibilityParams.ts', import.meta.url), 'utf8');
  const fn = src.slice(src.indexOf('export function buildEligibilityParams'), src.indexOf('export function buildCharacterCtxParams'));
  assert.match(fn, /params\.set\('multiclassTargets'/);
  assert.match(fn, /params\.set\('countsAsClasses'/);
  assert.match(fn, /POWER_SOURCES\.filter/);
});

test('Entrancing Mystic ("Warlock") opens for a Warlock multiclass', () => {
  const r = checkFeatEligibility('Warlock', null, 11,
    { level: 11, className: 'Warlord', classPowerSource: 'Martial', multiclassTargets: ['Warlock'] } as any);
  assert.equal(r.eligible, true, r.note);
});

// IhYIiWxD: the multiclass power-swap query took the
// endpoint's 50-row default, ordered by level — a level-30 Novice Power
// only ever saw a Warlock's heroic encounter powers.
test('multiclass power-swap query asks past the 50-row default', () => {
  const src = readFileSync(new URL('../../packages/client/src/components/builder/steps/PowersStep.vue', import.meta.url), 'utf8');
  const at = src.indexOf('targetClassName: store.multiclassClassName');
  assert.ok(at > 0);
  const block = src.slice(at, src.indexOf('});', at));
  const m = block.match(/limit:\s*'(\d+)'/);
  assert.ok(m, 'mcParams sets a limit');
  assert.ok(Number(m![1]) >= 500);
});

// (Discord): new characters above level 1 start on the DMG p.143
// package; saved characters keep the preset they had.
import { resolveStartingGoldMode, loadStartingGoldMode } from '../../packages/client/src/composables/equipmentGold.ts';

test('starting gold: an unsaved character uses DMG above level 1, site standard at 1', () => {
  assert.equal(resolveStartingGoldMode(null, 1), 'standard');
  assert.equal(resolveStartingGoldMode(null, 2), 'dmg1');
  assert.equal(resolveStartingGoldMode(null, 25), 'dmg1');
});

test('starting gold: an explicit choice wins at any level', () => {
  assert.equal(resolveStartingGoldMode('standard', 25), 'standard');
  assert.equal(resolveStartingGoldMode('dmg1', 1), 'dmg1');
});

test('starting gold: every load is pinned; saves from before keep the site standard', () => {
  assert.equal(loadStartingGoldMode(null), 'standard');
  assert.equal(loadStartingGoldMode(undefined), 'standard');
  assert.equal(loadStartingGoldMode('dmg1'), 'dmg1');
  assert.equal(loadStartingGoldMode('standard'), 'standard');
});

test('starting gold: the store saves the RESOLVED preset, never null or auto', () => {
  const src = readFileSync(new URL('../../packages/client/src/stores/builder-v3.ts', import.meta.url), 'utf8');
  assert.match(src, /startingGoldMode: effectiveStartingGoldMode\.value,/);
  assert.doesNotMatch(src, /'auto'/);
});

const src = (p: string) => readFileSync(new URL(`../../packages/client/src/${p}`, import.meta.url), 'utf8');

// A weapon/implement template bought with no base opened in the
// main hand untyped, and there was no way to give it one in place.
test('equipment: an unbased template asks for its base, and owned ones get a Base button', () => {
  const step = src('components/builder/steps/EquipmentStep.vue');
  assert.match(step, /if \(baseForTemplate\.value\) return applyBaseForTemplate\(item, free\);/);
  assert.match(step, /openBaseForTemplate\(item, free, browsedFrom, null\);/);
  assert.match(step, /:needs-base="needsBaseItem\(equippedInSlot\(slot\)\)"/);
  // A refused apply puts the inventory back.
  assert.match(step, /if \(!ok\) store\.setSelectedEquipment\(snapshot\);/);
  const row = src('components/builder/equipment/EquipmentSlotRow.vue');
  assert.match(row, /v-if="needsBase"[\s\S]{0,120}emit\('chooseBase', item\)/);
  const drawer = src('components/builder/equipment/ItemPickerDrawer.vue');
  // 0.8.349: the plain-row test is equipmentBase.isPlainBaseRow (no magic item type) — shared with the step's refusal.
  assert.match(drawer, /props\.baseFor \? list\.filter\(isPlainBaseRow\) : list/);
});

// Shard names cut to "Eberron Shard of A…" on a phone.
test('item picker: names wrap on phones and rows do not shrink under the next one', () => {
  const drawer = src('components/builder/equipment/ItemPickerDrawer.vue');
  const phone = drawer.slice(drawer.indexOf('@media (max-width: 640px)'));
  assert.match(phone, /\.picker-item-name \{ white-space: normal;/);
  assert.match(phone, /\.picker-item \{[^}]*flex-wrap: wrap;[^}]*flex-shrink: 0;/);
});

// Review of 037363a8: Base… on an owned template dropped the row's shard
// (refunding its gold), stack size and attack-implement mark, and an owned
// base came back carried with the hand left empty.
import { carryTemplateRowOntoBase } from '../../packages/client/src/composables/equipmentBase.ts';

test('equipment: Base… carries the template row state onto the base and keeps its slot', () => {
  const base = { id: 'club#2', internalId: 'ID_FMP_WEAPON_CLUB', name: 'Club', weaponGroup: 'Mace', goldCost: 1,
    propertyEffects: [{ id: 'p1', origin: 'parsed' }] };
  const templateRow = {
    id: 'tpl', internalId: 'ID_FMP_MAGIC_ITEM_1234', name: 'Goblin Totem +1', magicItemType: 'Weapon', goldCost: 520,
    equippedSlot: 'mainHand', quantity: 1, attackImplement: true, notes: 'from the goblin chief',
    augment: { id: 's', internalId: 'ID_S', name: 'Eberron Shard of Ruin', goldCost: 360 },
    propertyEffects: [{ id: 'manual:attack:1:item', origin: 'manual' }, { id: 't1', origin: 'parsed' }],
  };
  const out = carryTemplateRowOntoBase(base, templateRow);
  assert.equal(out.id, 'club#2');
  assert.equal(out.name, 'Club');
  assert.equal(out.weaponGroup, 'Mace');
  assert.equal(out.goldCost, 1, 'the base keeps its own price; the template rides as the enchantment');
  assert.equal(out.magicItemType, undefined);
  assert.equal(out.equippedSlot, 'mainHand', 'lands where the template was, never carried');
  assert.deepEqual(out.augment, templateRow.augment);
  assert.equal(out.attackImplement, true);
  assert.equal(out.quantity, 1);
  assert.equal(out.notes, 'from the goblin chief', 'fields added later ride along too');
  assert.deepEqual(out.propertyEffects.map((e: any) => e.id), ['p1', 'manual:attack:1:item']);
});

test('equipment: base + template bought together are one overspend check', () => {
  const step = src('components/builder/steps/EquipmentStep.vue');
  const fn = step.slice(step.indexOf('async function applyBaseForTemplate'), step.indexOf('function addBaseTemplateUntyped'));
  assert.match(fn, /\+ \(p\.rowId \|\| p\.free \? 0 : \(p\.template\.goldCost \?\? 0\)\)/);
  assert.match(fn, /carryTemplateRowOntoBase\(added, templateRow\)/);
});
