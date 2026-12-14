import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  mapElementTypeToCategory, rawToHomebrewEntry, buildImportPlan,
  checkImportGuardrails, MAX_PART_ELEMENTS,
  type ParsedRulesElement,
} from '../../packages/client/src/utils/partFile.ts';

/**
 * CBLoader .part import — pure conversion layer. DOM extraction is exercised
 * live in the browser; these lock the type mapping, entry drafting, and the
 * conflict plan (shadows-official / duplicate-in-file / collides-with-pack
 * semantics, plus AppendNodes overlay drafting).
 */

function el(over: Partial<ParsedRulesElement>): ParsedRulesElement {
  return {
    name: 'X', type: 'Weapon', internalId: 'ID_TEST_1', source: null,
    flavor: null, prereqs: null, printPrereqs: null,
    specifics: {}, rules: [], categoryRefs: [], description: '',
    ...over,
  };
}

test('element types map to homebrew categories, everything else to component', () => {
  assert.equal(mapElementTypeToCategory('Power'), 'power');
  assert.equal(mapElementTypeToCategory('Weapon'), 'item');
  assert.equal(mapElementTypeToCategory('Magic Item'), 'item');
  assert.equal(mapElementTypeToCategory('Hybrid Class'), 'class');
  assert.equal(mapElementTypeToCategory('Paragon Path'), 'paragonPath');
  assert.equal(mapElementTypeToCategory('Ritual'), 'ritual');
  // The long tail all lands in component — nothing is dropped
  assert.equal(mapElementTypeToCategory('Class Feature'), 'component');
  assert.equal(mapElementTypeToCategory('Build'), 'component');
  assert.equal(mapElementTypeToCategory('Racial Trait'), 'component');
  assert.equal(mapElementTypeToCategory('Deity'), 'component');
  assert.equal(mapElementTypeToCategory('Skill'), 'component');
  assert.equal(mapElementTypeToCategory('Grants'), 'component');
});

test('weapon element drafts an item entry with preserved id, rules, and specifics', () => {
  // Modeled on a user's Arytoth (superior Khopesh)
  const raw = el({
    name: 'Arytoth', type: 'Weapon', internalId: 'ID_LAD_WEAPON_127',
    source: 'Superior Khopesh',
    specifics: {
      'Damage': '1d8', 'Proficiency Bonus': '3', 'Group': 'Axe, Heavy Blade',
      'Weapon Category': 'Superior Melee', 'Gold': '20', 'Item Slot': 'One-hand',
      'Properties': 'Versatile, Brutal',
    },
    rules: [{ tag: 'grant', attrs: { name: 'ID_INTERNAL_CATEGORY_SUPERIOR', type: 'Category' } }],
    description: 'This weapon is an oddly well balanced version of Khopesh.',
  });
  const draft = rawToHomebrewEntry(raw);
  assert.equal(draft.category, 'item');
  assert.equal(draft.sourceInternalId, 'ID_LAD_WEAPON_127');
  // 0.8.349 (p3tmNC7vh9SnjbH2VKCO): a mundane weapon (dice + group) is NOT given a made-up magic item type —
  // the base-weapon picker drops every row with one. The bridge lists it with category 'weapon' instead
  // (utils/homebrewWeapon.ts), which the slot browse's Weapon filter admits.
  assert.equal(draft.magicItemType, null);
  assert.equal(draft.fields['Element Type'], 'Weapon');
  assert.equal(draft.goldCost, 20);
  assert.equal(draft.itemSlot, 'One-hand');
  assert.equal(draft.fields['Damage'], '1d8');
  assert.equal(draft.fields['_Source'], 'Superior Khopesh');
  assert.equal(draft.rules?.length, 1);
});

test('component keeps its original element type visible for pack organization', () => {
  // Modeled on the repo Mantle Power fix element
  const raw = el({
    name: 'Mantle Power', type: 'Class Feature', internalId: 'ID_FMP_CLASS_FEATURE_2345',
    specifics: { 'Level': '1', 'Short Description': 'Gain power of mantle you chose' },
    rules: [
      { tag: 'grant', attrs: { name: 'ID_FMP_POWER_10272', type: 'Power', requires: 'Mantle of Clarity' } },
      { tag: 'grant', attrs: { name: 'ID_FMP_POWER_11060', type: 'Power', requires: 'Mantle of Elation' } },
    ],
  });
  const draft = rawToHomebrewEntry(raw);
  assert.equal(draft.category, 'component');
  assert.equal(draft.fields['Element Type'], 'Class Feature');
  assert.equal(draft.level, 1);
  assert.equal(draft.tier, 'heroic');
  assert.equal(draft.shortDescription, 'Gain power of mantle you chose');
  assert.equal(draft.rules?.length, 2);
});

test('guardrails: block base-data dumps, allow genuine homebrew and fix files', () => {
  // Full base-data rip: huge and almost entirely official ids → blocked
  assert.match(checkImportGuardrails(MAX_PART_ELEMENTS + 1, 0) ?? '', /game data file/);
  assert.match(checkImportGuardrails(300, 280) ?? '', /official D&D 4e data/);
  // Mostly-official medium file → blocked (over 50% shadowed)
  assert.match(checkImportGuardrails(30, 21) ?? '', /official D&D 4e data/);
  // Genuine homebrew: mostly new ids → allowed
  assert.equal(checkImportGuardrails(60, 3), null);
  // Small fix file overriding a handful of official elements → allowed
  assert.equal(checkImportGuardrails(4, 4), null);
  assert.equal(checkImportGuardrails(1, 1), null);
});

test('import plan flags official shadows and in-file duplicates (last wins)', () => {
  const elements = [
    el({ name: 'First Def', internalId: 'ID_DUP' }),
    el({ name: 'Official Shadow', internalId: 'ID_FMP_WEAPON_50' }),
    el({ name: 'Fresh', internalId: 'ID_LAD_NEW_1' }),
    el({ name: 'Second Def', internalId: 'ID_DUP' }),
  ];
  const plan = buildImportPlan(elements, new Set(['ID_FMP_WEAPON_50']));
  assert.deepEqual(plan.map(p => p.status),
    ['duplicate-in-file', 'shadows-official', 'new', 'new']);
  // The LAST duplicate definition is the one that imports
  assert.equal(plan[3].draft.name, 'Second Def');
});

// Parsed shape of:
//   <AppendNodes internal-id="ID_FMP_CLASS_1">
//     <rules><grant name="ID_FMP_POWER_9" type="Power" /></rules>
//     <specific name="Short Description">Extra mantle option</specific>
//   </AppendNodes>
function overlayEl(targetId: string, over: Partial<ParsedRulesElement> = {}): ParsedRulesElement {
  return el({
    name: targetId, type: '', internalId: targetId,
    overlayTargetId: targetId, ...over,
  });
}

test('AppendNodes overlay drafts an overlay entry targeting the official id', () => {
  const raw = overlayEl('ID_FMP_CLASS_1', {
    rules: [{ tag: 'grant', attrs: { name: 'ID_FMP_POWER_9', type: 'Power' } }],
    specifics: { 'Short Description': 'Extra mantle option' },
  });
  const draft = rawToHomebrewEntry(raw);
  assert.equal(draft.category, 'overlay');
  assert.equal(draft.sourceInternalId, 'ID_FMP_CLASS_1');
  assert.equal(draft.name, 'Modifies ID_FMP_CLASS_1');
  assert.deepEqual(draft.rules,
    [{ tag: 'grant', attrs: { name: 'ID_FMP_POWER_9', type: 'Power' } }]);
  assert.equal(draft.fields['Short Description'], 'Extra mantle option');
  assert.equal(draft.fields['_Overlay Target'], 'ID_FMP_CLASS_1');
});

test('RemoveNodes / DeleteElement / Obsolete draft typed overlay entries', () => {
  const rm = rawToHomebrewEntry(overlayEl('ID_FMP_FEAT_1', {
    overlayKind: 'remove',
    rules: [{ tag: 'statadd', attrs: { name: 'AC' } }],
    specifics: { 'Short Description': '' },
  }));
  assert.equal(rm.category, 'overlay');
  assert.equal(rm.name, 'Removes from ID_FMP_FEAT_1');
  assert.equal(rm.fields['_Overlay Kind'], 'remove');
  assert.deepEqual(rm.rules, [{ tag: 'statadd', attrs: { name: 'AC' } }]);

  const del = rawToHomebrewEntry(overlayEl('ID_FMP_FEAT_2', { overlayKind: 'delete' }));
  assert.equal(del.name, 'Deletes ID_FMP_FEAT_2');
  assert.equal(del.fields['_Overlay Kind'], 'delete');
  assert.equal('rules' in del, false); // no payload → key omitted (Firestore)

  const obs = rawToHomebrewEntry(overlayEl('ID_FMP_FEAT_3', { overlayKind: 'obsolete' }));
  assert.equal(obs.name, 'Obsoletes ID_FMP_FEAT_3');
  assert.equal(obs.fields['_Overlay Kind'], 'obsolete');

  // Default (AppendNodes) stays 'append'.
  const app = rawToHomebrewEntry(overlayEl('ID_FMP_FEAT_4'));
  assert.equal(app.fields['_Overlay Kind'], 'append');
});

test('destructive overlays are exempt from shadow flags in the import plan', () => {
  const elements = [
    overlayEl('ID_FMP_FEAT_1', { overlayKind: 'delete' }),
    overlayEl('ID_FMP_FEAT_1', { overlayKind: 'remove' }),
  ];
  const plan = buildImportPlan(elements, new Set(['ID_FMP_FEAT_1']));
  assert.deepEqual(plan.map(p => [p.status, p.kind ?? null]),
    [['new', 'overlay'], ['new', 'overlay']]);
});

test('import plan: overlays carry kind overlay and are exempt from shadow/duplicate flags', () => {
  const elements = [
    overlayEl('ID_FMP_CLASS_1'),
    // Two appends to one target both import — appends stack, last-wins does not apply
    overlayEl('ID_FMP_CLASS_1'),
    el({ name: 'Fresh', internalId: 'ID_LAD_NEW_1' }),
  ];
  const plan = buildImportPlan(elements, new Set(['ID_FMP_CLASS_1']));
  assert.deepEqual(plan.map(p => [p.status, p.kind ?? null]),
    [['new', 'overlay'], ['new', 'overlay'], ['new', null]]);
});

test('import plan flags ids already claimed by another subscribed pack', () => {
  const elements = [
    el({ name: 'Mine', internalId: 'ID_LAD_NEW_1' }),
    el({ name: 'Claimed', internalId: 'ID_LAD_CLAIMED_1' }),
    el({ name: 'Official Shadow', internalId: 'ID_FMP_WEAPON_50' }),
  ];
  const plan = buildImportPlan(
    elements,
    new Set(['ID_FMP_WEAPON_50']),
    new Set(['ID_LAD_CLAIMED_1', 'ID_FMP_WEAPON_50']),
  );
  // shadows-official outranks the pack collision when both apply
  assert.deepEqual(plan.map(p => p.status),
    ['new', 'collides-with-pack', 'shadows-official']);
});
