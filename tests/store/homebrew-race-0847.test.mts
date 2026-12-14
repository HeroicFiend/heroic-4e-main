/**
 * 0.8.347 (Discord #homebrew — "on custom races the ability modifiers aren't working … that works but isn't
 * actually adding them to the Ability or it doubles them up"): a user's Revenant Shade on the live site is a .part round trip —
 * exported from here, loaded back — whose "+4 Dexterity, +2 Charisma, +2 Constitution" sat only in the Ability Bonuses
 * text (the importer's rules carried the trait grants and nothing for abilities), and the author's later fix added typed
 * (Racial) ability statadds by hand.
 *
 * Driven through the REAL builder store with the pack served by the harness stand-in for Firestore:
 *  1. the import as first loaded — the text is read because the rules say nothing about abilities: +4/+2/+2, once;
 *  2. the import with the author's typed statadds — the same totals, nothing doubled;
 *  3. an editor race with an Internal ID typed in — its fields apply (the id alone had switched them off);
 *  4. Counts As on a race — the engine's counts-as grant is on the character.
 *
 * Run: npm run test:store
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createPinia, setActivePinia } from 'pinia';

type Any = any;
const settle = (ms = 900) => new Promise(r => setTimeout(r, ms));

function servePacks(packs: Record<string, { name: string; entries: unknown[] }>) {
  (globalThis as unknown as Record<string, unknown>).__H4E_FAKE_HOMEBREW__ = {
    packs: Object.fromEntries(Object.entries(packs).map(([id, p]) => [id, { pack: { name: p.name, ownerUid: 'u' }, entries: p.entries }])),
  };
}

async function freshStore() {
  setActivePinia(createPinia());
  localStorage.clear();
  const { usePreferencesStore } = await import('../../packages/client/src/stores/preferences.js');
  usePreferencesStore().showHomebrew = true;
  const { useBuilderV3Store } = await import('../../packages/client/src/stores/builder-v3.js');
  const store: Any = useBuilderV3Store();
  await store.init();
  return store;
}

async function settleStore(store: Any) {
  store.recompute();
  await settle();
  store.recompute();
}

const ENTRY_DEFAULTS = {
  level: null, tier: null, keywords: [], actionType: null, powerUsage: null, powerType: null, attackType: null,
  className: null, displayText: null, magicItemType: null, rarity: null, itemSlot: null, goldCost: null,
  shortDescription: null, printPrereqs: null, flavor: null, description: '', rulesText: null,
};

const FIELDS = {
  Size: 'Medium', Speed: '6', Languages: 'Common, one additional language',
  'Ability Bonuses': '+4 Dexterity, +2 Charisma, +2 Constitution',
  'Racial Traits': 'Dark Reaping, Unnatural Vitality, Undead',
  Vision: 'Darkvision', 'Skill Bonuses': '+2 Stealth, +2 Intimidate, +2 Endurance',
};
const TRAIT_GRANTS = [
  { tag: 'grant', attrs: { name: 'ID_FMP_RACIAL_TRAIT_1870', type: 'Racial Trait' } },
  { tag: 'grant', attrs: { name: 'ID_FMP_RACIAL_TRAIT_1868', type: 'Racial Trait' } },
];
const SKILL_ADDS = [
  { tag: 'statadd', attrs: { name: 'Stealth Misc', value: '+2', type: 'Racial' } },
  { tag: 'statadd', attrs: { name: 'Intimidate Misc', value: '+2', type: 'Racial' } },
];
const TYPED_ABILITY_ADDS = [
  { tag: 'statadd', attrs: { type: 'Racial', value: '+4', name: 'Dexterity' } },
  { tag: 'statadd', attrs: { type: 'Racial', name: 'Constitution', value: '+2' } },
  { tag: 'statadd', attrs: { type: 'Racial', name: 'Charisma', value: '+2' } },
];

function race(id: string, over: Record<string, unknown>) {
  return { ...ENTRY_DEFAULTS, id, packId: 'packR', name: 'Revenant Shade', category: 'race', fields: FIELDS, ...over };
}

async function abilitiesWith(entry: Record<string, unknown>): Promise<{ store: Any; dex: number; con: number; cha: number; str: number }> {
  servePacks({ packR: { name: 'Sample-Realms', entries: [entry] } });
  const store = await freshStore();
  await store.setRace(`homebrew:packR:${entry.id}`);
  await settleStore(store);
  const a = store.totalAbilities ?? store.context.abilities;
  return { store, dex: a.Dex, con: a.Con, cha: a.Cha, str: a.Str };
}

test('the .part round trip as first loaded: the text’s +4 Dexterity, +2 Charisma, +2 Constitution apply, once', async () => {
  const { dex, con, cha, str } = await abilitiesWith(race('shade1', {
    sourceInternalId: 'ID_H4E_SAMPLE_REALMS_006',
    sourceXml: '<RulesElement name="Revenant Shade" type="Race" internal-id="ID_H4E_SAMPLE_REALMS_006" />',
    rules: [...TRAIT_GRANTS, ...SKILL_ADDS],
  }));
  assert.equal(dex - str, 4, `Dex ${dex} should sit 4 above the untouched Str ${str}`);
  assert.equal(con - str, 2);
  assert.equal(cha - str, 2);
});

test('the import with the typed (Racial) ability rows: the same totals, nothing doubled', async () => {
  const { dex, con, cha, str } = await abilitiesWith(race('shade2', {
    sourceInternalId: 'ID_H4E_SAMPLE_REALMS_006',
    sourceXml: '<RulesElement name="Revenant Shade" type="Race" internal-id="ID_H4E_SAMPLE_REALMS_006" />',
    rules: [...TRAIT_GRANTS, ...SKILL_ADDS, ...TYPED_ABILITY_ADDS],
  }));
  assert.equal(dex - str, 4, `Dex ${dex} vs Str ${str}: the typed +4 applies and the text adds nothing on top`);
  assert.equal(con - str, 2);
  assert.equal(cha - str, 2);
});

test('an editor race with an Internal ID typed in keeps its fields applied; Counts As lands as the engine’s grant', async () => {
  const { store, dex, str } = await abilitiesWith(race('shade3', {
    sourceInternalId: 'ID_MYPACK_RACE_1',
    fields: { ...FIELDS, 'Counts As': 'Dragonborn' },
    rules: [],
  }));
  assert.equal(dex - str, 4, `Dex ${dex} vs Str ${str}: the Ability Bonuses box applies with an id in the box`);
  assert.ok(store.grantedIds.has('ID_INTERNAL_COUNTSASRACE_DRAGONBORN'), 'counts as Dragonborn');
  assert.equal(store.speed, 6);
  const { buildEligibilityParams } = await import('../../packages/client/src/composables/useEligibilityParams.js');
  const params = new URLSearchParams();
  buildEligibilityParams(store, params);
  assert.equal(params.get('countsAsRaces'), 'Dragonborn', 'the server is told the name, not the id');
});
