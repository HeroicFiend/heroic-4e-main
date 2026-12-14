/**
 * Implements the CHARACTER grants, not the item.
 *
 * Most weapliments say so on the item and every surface can read it. But 15
 * feature and feat rows put the entitlement on the character instead — "You
 * can use a bow as an implement for your artificer powers" — and the Shaman's
 * Totem Blade goes further: the class feature grants an Internal element
 * carrying one unscoped `_ImplementForPower` per blade, targeted by weapon
 * INTERNAL ID (34 of them, every named light/heavy blade in the corpus).
 *
 * Two things were wrong:
 *   1. the interpreter matched a named target against the item's NAME only,
 *      so the id-targeted form reached nothing and a shaman's blade was never
 *      his implement anywhere;
 *   2. the sheet, the VTT and the delve seat read the ITEM's rules and never
 *      the character's, so even the name-targeted rows were invisible to them.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
// The SOURCE, not the built package: this worktree's root node_modules
// resolves @heroic4e/shared to the pilot's dist, which would test the
// wrong tree.
import { resolveWeapliments } from '../../packages/shared/src/interpreter/context.ts';
import type { CharacterEvalContext, EquipmentState, EquippedItem } from '../../packages/shared/src/interpreter/types.ts';
import { selectHeldImplement } from '../../packages/client/src/composables/usePowerUsage.ts';

/** The corpus's own ids. */
const LONGSWORD = 'ID_FMP_WEAPON_19';        // a heavy blade, in Totem Blade's list
const WARHAMMER = 'ID_FMP_WEAPON_9';         // a hammer, NOT in it
const SHAMAN = 'ID_FMP_CLASS_147';

const item = (over: Partial<EquippedItem> & { internalId: string; name: string }): EquippedItem => ({
  itemSlot: 'Weapon', weaponGroups: ['heavy blade'], ...over,
} as EquippedItem);

/** A context with one modify rule, as the grant graph delivers it. */
function contextWith(mods: Array<{ targetName: string; field: string; value?: string }>, equipment: EquipmentState): CharacterEvalContext {
  return {
    modifications: mods.map(m => ({ targetName: m.targetName, field: m.field, value: m.value ?? '' })),
    equipment, grantedIds: new Set([SHAMAN]), grantedNames: new Set(['Shaman']),
    className: 'Shaman', hybridClassName: null,
    stats: new Map(), statBonuses: new Map(), textProperties: new Map(),
  } as unknown as CharacterEvalContext;
}

test('Totem Blade: an id-targeted marker binds the shaman’s blade', () => {
  const blade = item({ internalId: LONGSWORD, name: 'Vanguard Longsword +2' });
  const equipment: EquipmentState = { mainHand: blade } as EquipmentState;
  // Exactly what ID_INTERNAL_INTERNAL_TOTEM_BLADE carries: unscoped, by id.
  const ctx = contextWith([{ targetName: LONGSWORD, field: '_ImplementForPower' }], equipment);
  resolveWeapliments(ctx);
  assert.equal(equipment.implement?.internalId, LONGSWORD,
    'the blade the feature names is the implement');
  assert.ok((equipment.implement?.implementTypes ?? []).includes('weapon-as-implement'));
});

test('Totem Blade names blades, so a hammer gains nothing', () => {
  const hammer = item({ internalId: WARHAMMER, name: 'Warhammer', weaponGroups: ['hammer'] });
  const equipment: EquipmentState = { mainHand: hammer } as EquipmentState;
  const ctx = contextWith([{ targetName: LONGSWORD, field: '_ImplementForPower' }], equipment);
  resolveWeapliments(ctx);
  assert.equal(equipment.implement, undefined, 'a weapon the feature does not name is not promoted');
});

test('the artificer’s name-targeted rows still bind, enchanted or not', () => {
  // Bow Caster / Arcane Weaponmaster write `modify Longbow _ImplementForPower`.
  for (const name of ['Longbow', 'Magic Longbow +3']) {
    const bow = item({ internalId: 'ID_FMP_WEAPON_33', name, weaponGroups: ['bow'] });
    const equipment: EquipmentState = { mainHand: bow } as EquipmentState;
    const ctx = contextWith([{ targetName: 'Longbow', field: '_ImplementForPower', value: 'ID_FMP_CLASS_125,PP ID_FMP_CLASS_125' }], equipment);
    resolveWeapliments(ctx);
    assert.equal(equipment.implement?.name, name, `${name} is the artificer's implement`);
  }
});

// ── the sheet, the VTT and the seat ───────────────────────────────────────

/** A shaman holding a plain longsword: the blade declares NOTHING of its own,
 *  and the entitlement is the character's Totem Blade feature. */
const shamanBuild = () => ({
  version: 3, level: 8, classInternalId: SHAMAN, resolvedChoices: {},
  selectedEquipment: [{
    id: 'eq-1', internalId: LONGSWORD, name: 'Longsword',
    equippedSlot: 'mainHand', weaponGroup: 'Heavy Blade', rawRules: [],
  }],
});

test('the sheet binds the blade from the stamp the builder resolved', () => {
  const build = shamanBuild();
  // Shamans have Implement Proficiency (Totem), never Heavy Blade — nothing
  // about the ITEM can make this bind.
  assert.equal(selectHeldImplement(build, ['Implement Proficiency (Totem)']), null,
    'without the character\'s own entitlement there is nothing to go on');

  const held = selectHeldImplement(build, ['Implement Proficiency (Totem)'], LONGSWORD);
  assert.equal(held?.name, 'Longsword', 'the stamped entitlement binds the blade');
});

test('the stamp names ONE item, and only that item', () => {
  const build = shamanBuild();
  (build.selectedEquipment as Array<Record<string, unknown>>).push({
    id: 'eq-2', internalId: WARHAMMER, name: 'Warhammer',
    equippedSlot: 'offHand', weaponGroup: 'Hammer', rawRules: [],
  });
  const held = selectHeldImplement(build, ['Implement Proficiency (Totem)'], LONGSWORD);
  assert.equal(held?.name, 'Longsword');
  assert.equal(selectHeldImplement(build, ['Implement Proficiency (Totem)'], WARHAMMER)?.name, 'Warhammer',
    'and a build whose feature named the hammer would bind the hammer instead');
});

test('an absent stamp changes nothing — a legacy save behaves as it always did', () => {
  const build = shamanBuild();
  for (const absent of [undefined, null, '']) {
    assert.equal(selectHeldImplement(build, ['Implement Proficiency (Totem)'], absent as string | null), null);
  }
});

test('an explicit implement in the implement slot still wins', () => {
  const build = shamanBuild();
  (build.selectedEquipment as Array<Record<string, unknown>>).push({
    id: 'eq-2', internalId: 'ID_FMP_MAGIC_ITEM_1', name: 'Totem of the Bear +2',
    equippedSlot: 'implement', magicItemType: 'Totem', enhancement: 2, rawRules: [],
  });
  assert.equal(selectHeldImplement(build, ['Implement Proficiency (Totem)'], LONGSWORD)?.name,
    'Totem of the Bear +2', 'the implement slot is still first in the order');
});
