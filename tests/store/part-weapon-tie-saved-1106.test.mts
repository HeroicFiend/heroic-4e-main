/**
 * 0.8.353 (lane E-EXPORT3, B-HBW2's not-reached): the official-weapon tie SAVED into the pack, and written as the
 * weapon's <Category> on a .part export — so the Character Builder reads a custom "Quillwood Longbow" as a Longbow too.
 *
 * tests/data/homebrew/sample-weapon-tie-1105.part through the REAL parser; the official Longbow from the recorded prod
 * fixtures B-HBW2 recorded (GET /api/entries/ID_FMP_WEAPON_40, /api/builder/equipment?nameExact=…) — no new fixture.
 *
 * Run: node --import tsx --import ./tests/store-harness/shim.mjs --test tests/store/part-weapon-tie-saved-1106.test.mts
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DOMParser as XmlDOMParser } from '@xmldom/xmldom';

type Any = any;
(globalThis as unknown as Record<string, unknown>).DOMParser = XmlDOMParser;

let drafts: Any[] = [];
before(async () => {
  const { parsePartFileXml, rawToHomebrewEntry } = await import('../../packages/client/src/utils/partFile.js');
  const xml = readFileSync(new URL('../data/homebrew/sample-weapon-tie-1105.part', import.meta.url), 'utf8');
  drafts = parsePartFileXml(xml).elements.map(rawToHomebrewEntry);
});
const named = (list: Any[], name: string) => list.find(d => d.name === name);
const PACK = { id: 'p1106', name: 'Sample Weapons', ownerUid: 'u' } as Any;

test('a .part import ties the untied plain weapon and saves the tie; a weapon with its own Category ids keeps them', async () => {
  const { entriesWithWeaponTies, WEAPON_TIE_SAVED_FIELD, WEAPON_TIE_SAVED_NAME_FIELD } = await import('../../packages/client/src/utils/weaponTieSave.js');
  const tied = await entriesWithWeaponTies(drafts);
  const quillwood = named(tied, 'Quillwood Longbow');
  assert.equal(quillwood.fields[WEAPON_TIE_SAVED_FIELD], 'ID_FMP_WEAPON_40');
  assert.equal(quillwood.fields[WEAPON_TIE_SAVED_NAME_FIELD], 'Longbow');
  // Nothing else is written into the entry: its own fields stay as authored (no Weapon Category guessed into it).
  assert.equal(quillwood.fields['Weapon Category'], undefined);
  for (const n of ['Sylvan Warbow', 'Stormstring Longbow +2', 'Wyrmhide Jerkin']) {
    assert.equal(named(tied, n).fields[WEAPON_TIE_SAVED_FIELD], undefined, `${n}: no tie saved`);
  }
});

test('the .part export writes the saved tie as the weapon\'s <Category>; the file read back ties by that Category', async () => {
  const { entriesWithWeaponTies } = await import('../../packages/client/src/utils/weaponTieSave.js');
  const { buildPartExport } = await import('../../packages/client/src/utils/homebrewPackTransfer.js');
  const tied = (await entriesWithWeaponTies(drafts)).map((d: Any, i: number) => ({ ...d, id: `e${i}`, packId: PACK.id }));
  const { xml } = buildPartExport(PACK, tied);
  const el = (name: string) => new RegExp(`<RulesElement name="${name}"[\\s\\S]*?</RulesElement>`).exec(xml)?.[0] ?? '';
  // Its own Category ids (a group and two tags, no weapon) stay, and the Longbow's id joins them.
  assert.match(el('Quillwood Longbow'), /<Category>ID_INTERNAL_CATEGORY_TWO-HANDS,ID_FMP_WEAPON_GROUP_32,ID_INTERNAL_CATEGORY_TWO-HANDED,ID_FMP_WEAPON_40<\/Category>/);
  assert.doesNotMatch(el('Quillwood Longbow'), /_Weapon Tie/, 'the saved fields are never <specific> rows');
  assert.match(el('Sylvan Warbow'), /<Category>ID_FMP_WEAPON_40,ID_FMP_WEAPON_GROUP_32,ID_INTERNAL_CATEGORY_TWO-HANDED<\/Category>/, 'its own Category, as authored');
  // Read back: the weapon now states its Category, the Character Builder's own way (the tie follows from it).
  const { parsePartFileXml, rawToHomebrewEntry } = await import('../../packages/client/src/utils/partFile.js');
  const again = parsePartFileXml(xml).elements.map(rawToHomebrewEntry);
  const back = named(again, 'Quillwood Longbow');
  assert.match(String(back.fields.Category), /ID_FMP_WEAPON_40/);
  const { resolveOfficialWeaponTie } = await import('../../packages/client/src/utils/homebrewWeaponTie.js');
  const tie = await resolveOfficialWeaponTie(back);
  assert.equal(tie?.internalId, 'ID_FMP_WEAPON_40');
  assert.equal(tie?.via, 'category');
});

test('a saved tie exports without asking the server; offline nothing is tied or stored; a stale tie is dropped', async () => {
  const { entriesWithWeaponTies, fieldsWithSavedWeaponTie, WEAPON_TIE_SAVED_FIELD } = await import('../../packages/client/src/utils/weaponTieSave.js');
  const { buildPartExport } = await import('../../packages/client/src/utils/homebrewPackTransfer.js');
  let asked = 0;
  const counting = { byId: async () => { asked++; return null; }, byName: async () => { asked++; return null; } };
  const quillwood = named(drafts, 'Quillwood Longbow');
  const saved = { ...quillwood, id: 'e1', packId: PACK.id, fields: { ...quillwood.fields, [WEAPON_TIE_SAVED_FIELD]: 'ID_FMP_WEAPON_40', '_Weapon Tie Name': 'Longbow' } };
  const ready = await entriesWithWeaponTies([saved], counting);
  assert.equal(asked, 0);
  assert.match(buildPartExport(PACK, ready).xml, /<Category>[^<]*ID_FMP_WEAPON_40<\/Category>/);
  // Offline: the lookups fail — the entry is as authored, and its export has no Category (as before 0.8.353).
  const failing = { byId: async () => { throw new TypeError('Failed to fetch'); }, byName: async () => { throw new TypeError('Failed to fetch'); } };
  const off = await fieldsWithSavedWeaponTie(quillwood, failing);
  assert.equal(off[WEAPON_TIE_SAVED_FIELD], undefined);
  const offXml = buildPartExport(PACK, [{ ...quillwood, id: 'e2', packId: PACK.id, fields: off }]).xml;
  assert.doesNotMatch(offXml, /ID_FMP_WEAPON_40/);
  assert.match(offXml, /<Category>ID_INTERNAL_CATEGORY_TWO-HANDS,ID_FMP_WEAPON_GROUP_32,ID_INTERNAL_CATEGORY_TWO-HANDED<\/Category>/, 'as authored');
  // Given a Weapon Category of its own, the weapon is the author's word: the old tie goes.
  const own = await fieldsWithSavedWeaponTie({ ...saved, fields: { ...saved.fields, 'Weapon Category': 'Superior Ranged' } }, counting);
  assert.equal(own[WEAPON_TIE_SAVED_FIELD], undefined);
});
