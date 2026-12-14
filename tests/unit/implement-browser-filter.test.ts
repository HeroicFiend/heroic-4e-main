/**
 * The Implement browser offers what this character can actually hold.
 *
 * Ticket 8AFwGmCwcBk3f8bOc5nF: "the Implement browser shows armor, bracers,
 * gloves and tattoos — Arcane Gelatinous Arm showing up there is the same bug
 * wearing a costume." The narrowing to implement TYPES only ever ran in the
 * ENCHANT path; browsing the implement slot itself filtered nothing at all.
 *
 * The filter now asks the same question the sheet asks, through the same
 * declaration service, from four sources and no hand-written item list:
 * printed implement types the character is proficient with, superior
 * implements, the row's own declaration (weapon-implements — songblades), and
 * the character's own features (Totem Blade, Bow Caster).
 */
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  canUseAsImplement, implementProficiencyTypes, superiorImplementProficiency, type BrowseRow, type RowDeclaration,
} from '../../packages/client/src/utils/weaplimentRules.ts';

/** Rows exactly as /api/builder/equipment returns them for the implement slot. */
const ROWS: Record<string, BrowseRow> = {
  armor:      { id: 'a', internalId: 'ID_FMP_ARMOR_65', name: 'Aarakocra Feather Armor', category: 'armor', magicItemType: null, itemSlot: 'Body' },
  tattoo:     { id: 't', internalId: 'ID_FMP_MAGIC_ITEM_1', name: 'Arcane Gelatinous Arm', category: 'item', magicItemType: 'Tattoo', itemSlot: 'Tattoo' },
  bracers:    { id: 'b', internalId: 'ID_FMP_MAGIC_ITEM_2', name: 'Bracers of Mighty Striking', category: 'item', magicItemType: 'Arms', itemSlot: 'Arms' },
  wand:       { id: 'w', internalId: 'ID_FMP_MAGIC_ITEM_3', name: 'Wand of Psychic Ravaging +3', category: 'item', magicItemType: 'Wand', itemSlot: null },
  staff:      { id: 's', internalId: 'ID_FMP_MAGIC_ITEM_4', name: 'Staff of Ruin +2', category: 'item', magicItemType: 'Staff', itemSlot: null },
  orb:        { id: 'o', internalId: 'ID_FMP_MAGIC_ITEM_5', name: 'Orb of Inevitable Continuance +1', category: 'item', magicItemType: 'Orb', itemSlot: null },
  tome:       { id: 'm', internalId: 'ID_FMP_MAGIC_ITEM_6', name: 'Tome of Readiness +2', category: 'item', magicItemType: 'Tome', itemSlot: null },
  supOrb:     { id: 'so', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_100', name: 'Accurate orb', category: 'superior-implement', magicItemType: null, itemSlot: 'Orb' },
  supKi:      { id: 'sk', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_150', name: 'Accurate Ki Focus', category: 'superior-implement', magicItemType: null, itemSlot: 'Ki Focus' },
  songblade:  { id: 'sb', internalId: 'ID_FMP_MAGIC_ITEM_4769', name: 'Harsh Songblade +2', category: 'item', magicItemType: 'Weapon', itemSlot: null },
  longsword:  { id: 'ls', internalId: 'ID_FMP_WEAPON_19', name: 'Longsword', category: 'weapon', magicItemType: null, itemSlot: null },
  magicBow:   { id: 'mb', internalId: 'ID_FMP_MAGIC_ITEM_900', name: 'Magic Longbow +3', category: 'item', magicItemType: 'Weapon', itemSlot: null },
  // A mundane Staff-group weapon, as the group query returns it (0.8.304, NS9wk21sBnRdVzBWfp3B).
  quarterstaff: { id: 'qs', internalId: 'ID_FMP_WEAPON_38', name: 'Quarterstaff', category: 'weapon', magicItemType: null, itemSlot: 'Two-Hands', weaponGroup: 'Staff' },
};

/** What the declaration service says — only the songblade declares. */
const DECLARATIONS: Record<string, RowDeclaration> = {
  sb: { implementEquiv: 'Instrument', implementFor: ['Bard'] },
};

const admits = (row: BrowseRow, opts: Parameters<typeof canUseAsImplement>[1]) => canUseAsImplement(row, opts);

const offered = (opts: Parameters<typeof canUseAsImplement>[1]) =>
  Object.entries(ROWS).filter(([, r]) => admits(r, opts)).map(([k]) => k).sort();

test('implement proficiencies are read from the character, not guessed', () => {
  assert.deepEqual([...implementProficiencyTypes([
    'Implement Proficiency (Wand)', 'Implement Proficiency (Holy Symbol)',
    'Weapon Proficiency (Longsword)', 'Armor Proficiency (Cloth)',
  ])].sort(), ['holy symbol', 'wand']);
});

test('a Wizard is offered orbs, staffs, wands, tomes and superior implements', () => {
  const wizard = {
    implementTypes: implementProficiencyTypes(['Implement Proficiency (Orb)', 'Implement Proficiency (Staff)', 'Implement Proficiency (Wand)', 'Implement Proficiency (Tome)']),
    classNames: ['Wizard'],
    grantTargets: new Set<string>(),
    declaration: null,
  };
  const list = Object.entries(ROWS).filter(([k, r]) => admits(r, { ...wizard, declaration: DECLARATIONS[r.id!] ?? null })).map(([k]) => k).sort();
  assert.deepEqual(list, ['orb', 'quarterstaff', 'staff', 'supOrb', 'tome', 'wand'],
    'the four printed types, the superior orb and the quarterstaff — and not the armour, tattoo or bracers');
  // The Ki Focus is a superior implement, but not one a Wizard is proficient with.
  assert.equal(admits(ROWS.supKi, wizard), false);
});

test('a staff is also a quarterstaff (RC p.274): the Staff-group weapon is offered to staff users only', () => {
  // 0.8.304 (NS9wk21sBnRdVzBWfp3B): a druid's implement browser had no quarterstaff.
  const druid = {
    implementTypes: implementProficiencyTypes(['Implement Proficiency (Staff)', 'Implement Proficiency (Totem)']),
    classNames: ['Druid'], grantTargets: new Set<string>(), declaration: null,
  };
  assert.equal(admits(ROWS.quarterstaff, druid), true, 'the row says weapon, Group "Staff" — and the druid holds staffs');
  assert.equal(admits(ROWS.longsword, druid), false, 'a Heavy Blade is no implement of hers');
  const bard = {
    implementTypes: implementProficiencyTypes(['Implement Proficiency (Wand)', 'Implement Proficiency (Instrument)']),
    classNames: ['Bard'], grantTargets: new Set<string>(), declaration: null,
  };
  assert.equal(admits(ROWS.quarterstaff, bard), false, 'no staff proficiency, no quarterstaff implement');
});

test('a Bard is offered his songblade, through the declaration service', () => {
  const bard = {
    implementTypes: implementProficiencyTypes(['Implement Proficiency (Wand)', 'Implement Proficiency (Instrument)']),
    classNames: ['Bard'],
    grantTargets: new Set<string>(),
  };
  // The row says only "Weapon" about itself — nothing about it is an
  // implement until the service is asked.
  assert.equal(admits(ROWS.songblade, { ...bard, declaration: null }), false);
  assert.equal(admits(ROWS.songblade, { ...bard, declaration: DECLARATIONS.sb }), true,
    'its _ImplementEquiv "Instrument" matches the bard\'s proficiency');
  // And the class-scoped sentence alone is enough, even without the typing.
  assert.equal(admits(ROWS.songblade, { ...bard, declaration: { implementFor: ['Bard'] } }), true);
  // A plain longsword still is not an implement.
  assert.equal(admits(ROWS.longsword, { ...bard, declaration: {} }), false);
});

test('a class the sentence does not name gains nothing from it', () => {
  const wizard = {
    implementTypes: implementProficiencyTypes(['Implement Proficiency (Wand)']),
    classNames: ['Wizard'], grantTargets: new Set<string>(),
  };
  assert.equal(admits(ROWS.songblade, { ...wizard, declaration: { implementFor: ['Bard'] } }), false);
});

test('a feature-granted implement is offered, by weapon id and by name', () => {
  // Totem Blade grants its markers by weapon INTERNAL ID; Bow Caster by NAME.
  const shaman = {
    implementTypes: implementProficiencyTypes(['Implement Proficiency (Totem)']),
    classNames: ['Shaman'],
    grantTargets: new Set(['id_fmp_weapon_19']),
    declaration: null,
  };
  assert.equal(admits(ROWS.longsword, shaman), true, 'the blade Totem Blade names');
  assert.equal(admits(ROWS.wand, shaman), false, 'and nothing it does not');

  const artificer = {
    implementTypes: implementProficiencyTypes(['Implement Proficiency (Wand)']),
    classNames: ['Artificer'],
    grantTargets: new Set(['longbow']),
    declaration: null,
  };
  assert.equal(admits(ROWS.magicBow, artificer), true,
    'the feature names the base weapon; the row is the enchanted composite');
});

test('a Fighter with no entitlement at all is offered nothing', () => {
  assert.deepEqual(offered({
    implementTypes: new Set<string>(), classNames: ['Fighter'],
    grantTargets: new Set<string>(), declaration: null,
  }), [], 'the browser is empty rather than full of armour');
});

test('the drawer applies it outside the enchant path', () => {
  const src = fs.readFileSync('packages/client/src/components/builder/equipment/ItemPickerDrawer.vue', 'utf8');
  const display = src.match(/const displayEquipment = computed[\s\S]*?\n\}\);/)![0];
  assert.match(display, /browsingImplements\.value/,
    'the implement slot is filtered on the ordinary browse path, not only when enchanting');
  assert.match(display, /implementAdmits/);
  assert.match(src, /browsingImplements = computed\(\(\) => !props\.enchantFor && props\.slotType === 'implement'\)/,
    'and "browsing implements" means exactly that: the implement slot, not enchanting');
  assert.match(src, /fetchRowDeclarations/, 'the weapon-implements come from the declaration service');
});

// (Discord, 2026-09-12): the Mindwarp staff never appeared in the Implement browser. Real rows
// file "Off-hand" in the slot and the type in the Group — only ki focuses put the type in the slot — so
// the superior branch admitted no staff, orb, rod, wand, tome, totem or holy symbol.
test('a superior implement is admitted by its Group when the slot says only "Off-hand"', () => {
  const mindwarp: BrowseRow = { id: 'mw', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_110', name: 'Mindwarp staff', category: 'superior-implement', magicItemType: null, itemSlot: 'Off-hand', weaponGroup: 'Staff' };
  const dagger: BrowseRow = { id: 'ad', internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_1', name: 'Accurate dagger', category: 'superior-implement', magicItemType: null, itemSlot: 'Off-hand', weaponGroup: 'Light Blade' };
  const wizard = implementProficiencyTypes(['Implement Proficiency (Orb)', 'Implement Proficiency (Staff)', 'Implement Proficiency (Wand)']);
  const cleric = implementProficiencyTypes(['Implement Proficiency (Holy Symbol)']);
  assert.equal(canUseAsImplement(mindwarp, { implementTypes: wizard }), true);
  assert.equal(canUseAsImplement(mindwarp, { implementTypes: cleric }), false);
  // A weapon-shaped superior implement is still typed by its declaration, never by a weapon group.
  assert.equal(canUseAsImplement(dagger, { implementTypes: wizard }), false);
});

test('a superior implement is proficient only with its own Superior Implement Training', () => {
  assert.equal(superiorImplementProficiency('Mindwarp staff', ['White Lotus Dueling Expertise', 'Superior Implement Training (Mindwarp staff)', 'Weapon Focus (Staff)']), true);
  assert.equal(superiorImplementProficiency('Mindwarp staff', ['Superior Implement Training (Accurate staff)', 'Implement Proficiency (Staff)']), false);
  assert.equal(superiorImplementProficiency('Accurate Orb', new Set(['superior implement training (accurate orb)'])), true);
});

// (g8cIakWsFjdXwyK9V8JJ): "can't add ki focuses to a vampire — only showing holy symbols". Every
// ki-focus class prints the grant in the PLURAL — "Implement Proficiency (Ki Focuses)" for the monk, the
// vampire and their hybrids (prod name-map, 2026-09-28) — while the rows file the type in the singular
// ("Ki Focus"), so the browser never asked for a ki focus and admitted none.
test('the plural printed grant "Ki Focuses" reads as the singular type the rows carry', () => {
  const types = implementProficiencyTypes(['Implement Proficiency (Holy Symbol)', 'Implement Proficiency (Ki Focuses)']);
  assert.equal(types.has('ki focus'), true);
  assert.equal(types.has('holy symbol'), true);
  const vampire = { implementTypes: types, classNames: ['Vampire'], grantTargets: new Set<string>(), declaration: null };
  const magicKi: BrowseRow = { id: 'mk', internalId: 'ID_FMP_MAGIC_ITEM_8071', name: 'Magic Ki Focus +1', category: 'item', magicItemType: 'Ki Focus', itemSlot: 'Ki Focus' };
  const plainKi: BrowseRow = { id: 'pk', internalId: 'ID_FMP_GEAR_115', name: 'Ki Focus', category: 'item', magicItemType: 'Ki Focus', itemSlot: null };
  assert.equal(admits(magicKi, vampire), true);
  assert.equal(admits(plainKi, vampire), true);
  assert.equal(admits(ROWS.supKi, vampire), true, 'the superior ki focus files its type in the slot');
  assert.equal(admits(ROWS.wand, vampire), false, 'a wand is no implement of a vampire');
  // Grants already singular are unchanged, and a singular form is never clipped ("ki focus" stays).
  assert.deepEqual([...implementProficiencyTypes(['Implement Proficiency (Ki Focus)'])], ['ki focus']);
  assert.deepEqual([...implementProficiencyTypes(['Implement Proficiency (Staff)'])], ['staff']);
  assert.deepEqual([...implementProficiencyTypes(['Implement Proficiency (Holy Symbols)'])].sort(), ['holy symbol', 'holy symbols']);
});
