/**
 * 0.8.317 — the custom print sheet's model (utils/customSheet.ts): the player's layout and how it is remembered,
 * and the words the page prints — the one-line basic attacks, the per-weapon numbers, the power summaries, the
 * detail levels. 4e Discord #feature-ideas: "put stat info across the top and list powers, feats, traits in a
 * separate thing below those … showing basic attack stats as a one-line thing, showing specified equipment to
 * show multiple weapons and each bonus".
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEFAULT_SETTINGS_KEY, SECTIONS_ADDED_LATER, SECTION_KEYS, actionShort, biographyBlocks, adoptLayout, attackNumbersText, basicAttackLine, defaultSettings, entryText,
  firstSentence, fullText, isGenericBasic, legacyNameKey, moveSection, normalizeSettings, numbersFromCard, oneLine, powerGroups,
  powerHead, powerSummary, readSettings, settingsKey, toggleWeapon, tracksUse, trainedSkillsLine, updateSection,
  visibleWeapons, weaponLine, type WeaponRow,
} from '../../packages/client/src/utils/customSheet.ts';
import type { StatBlockPower } from '../../packages/client/src/utils/mm3Block.ts';

const mba: StatBlockPower = { usage: 'at-will', basic: 'melee', card: { name: 'Melee Basic Attack', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Melee weapon', target: 'One creature', keywords: ['Weapon'], computedAttack: 'Strength (+9) vs. AC', computedHit: '1d8+5 damage.' } };
const rba: StatBlockPower = { usage: 'at-will', basic: 'ranged', card: { name: 'Ranged Basic Attack', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Ranged weapon', keywords: ['Weapon'] } };
const cleave: StatBlockPower = { usage: 'at-will', card: { name: 'Cleave', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Melee weapon', target: 'One creature', keywords: ['Martial', 'Weapon'], computedAttack: 'Strength (+9) vs. AC', computedHit: '1d8+5 damage, and an enemy adjacent to you other than the target takes damage equal to your Strength modifier.\rLevel 21: 2[W] + Strength modifier damage.' } };
const sweep: StatBlockPower = { usage: 'encounter', card: { name: 'Spinning Sweep', usage: 'Encounter', actionType: 'Standard Action', attackType: 'Close burst 1', target: 'Each enemy you can see in the burst', keywords: ['Martial', 'Weapon'], computedAttack: 'Strength (+9) vs. AC', computedHit: '1d8+5 damage, and you knock the target prone.' } };
const cloud: StatBlockPower = { usage: 'utility', card: { name: 'Cloud of Darkness', usage: 'Encounter', actionType: 'Minor Action', attackType: 'Close burst 1', keywords: ['Zone'], effect: 'The burst creates a cloud of darkness. It blocks line of sight for all creatures except you.' } };
const brute: StatBlockPower = { usage: 'daily', card: { name: 'Brute Strike', usage: 'Daily', actionType: 'Standard Action', attackType: 'Melee weapon', target: 'One creature', keywords: ['Martial', 'Reliable', 'Weapon'], computedAttack: 'Strength (+9) vs. AC', computedHit: '3d8+5 damage.' } };
const another: StatBlockPower = { usage: 'utility', card: { name: 'Another Day', usage: 'Encounter', actionType: 'Immediate Reaction', attackType: 'Personal', trigger: 'You are hit by an attack.', effect: 'You shift your speed + 4.' } };
const bullRush: StatBlockPower = { usage: 'at-will', card: { name: 'Bull Rush Attack', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Melee 1' } };
const oa: StatBlockPower = { usage: 'at-will', card: { name: 'Opportunity Attack', usage: 'At-Will', actionType: 'Opportunity Action', attackType: 'Melee' } };
const blast: StatBlockPower = { usage: 'at-will', basic: 'ranged', card: { name: 'Eldritch Blast', usage: 'At-Will', actionType: 'Standard Action', attackType: 'Ranged 10', target: 'One creature', keywords: ['Arcane', 'Implement'], computedAttack: 'Charisma (+7) vs. Reflex', computedHit: '1d10+4 force damage.' } };

test('a first visit prints every section, one line each, in the table order; the write-in boxes start off', () => {
  const d = defaultSettings();
  // 0.8.363 (qfGa8GHw): Biography is the seventh section, last.
  assert.deepEqual(d.sections.map(s => s.key), ['basics', 'powers', 'skills', 'feats', 'traits', 'equipment', 'biography']);
  assert.ok(d.sections.every(s => s.shown && s.detail === 'summary'));
  assert.equal(d.stats.defenses && d.stats.hp && d.stats.speed && d.stats.initiative && d.stats.abilities && d.stats.senses, true);
  assert.equal(d.stats.trackers, false);
  assert.equal(d.columns, 1);
});

test('a stored layout is made whole: junk dropped, a duplicate keeps its first place, a missing section joins at the end', () => {
  const n = normalizeSettings({
    sections: [
      { key: 'skills', shown: false, detail: 'names' },
      { key: 'bogus', shown: true, detail: 'full' },
      { key: 'powers', shown: true, detail: 'everything' },
      { key: 'skills', shown: true, detail: 'full' },
    ],
    stats: { hp: false, nonsense: true, trackers: 'yes' },
    columns: 2, compact: true, hiddenWeapons: ['w1', 'w1', 7, ''],
  });
  assert.deepEqual(n.sections.map(s => s.key), ['skills', 'powers', ...SECTION_KEYS.filter(k => k !== 'skills' && k !== 'powers')]);
  assert.deepEqual(n.sections[0], { key: 'skills', shown: false, detail: 'names' });
  assert.equal(n.sections[1].detail, 'summary', 'an unknown detail falls back');
  assert.equal(n.stats.hp, false);
  assert.equal(n.stats.trackers, false, 'a non-boolean keeps the default');
  assert.equal(n.columns, 2);
  assert.equal(n.compact, true);
  assert.deepEqual(n.hiddenWeapons, ['w1']);
  assert.deepEqual(normalizeSettings('garbage'), defaultSettings());
  assert.deepEqual(normalizeSettings(null), defaultSettings());
});

test('reorder, toggle, detail and weapon switches return a new layout and leave the old one alone', () => {
  const d = defaultSettings();
  const up = moveSection(d, 'skills', -1);
  assert.deepEqual(up.sections.map(s => s.key).slice(0, 3), ['basics', 'skills', 'powers']);
  assert.deepEqual(d.sections.map(s => s.key).slice(0, 3), ['basics', 'powers', 'skills']);
  assert.equal(moveSection(d, 'basics', -1), d, 'the top section cannot go higher');
  assert.equal(moveSection(d, 'biography', 1), d, 'the bottom section cannot go lower');
  const off = updateSection(d, 'feats', { shown: false, detail: 'full' });
  assert.deepEqual(off.sections.find(s => s.key === 'feats'), { key: 'feats', shown: false, detail: 'full' });
  const hid = toggleWeapon(d, 'dagger#2', false);
  assert.deepEqual(hid.hiddenWeapons, ['dagger#2']);
  assert.deepEqual(toggleWeapon(hid, 'dagger#2', true).hiddenWeapons, []);
});

test('the layout is remembered per character: its own, else the default template, else the built-in one', () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null };
  const key = settingsKey('abc123', 'd-1');
  assert.equal(key, 'heroic4e_custom_sheet:char:abc123');
  assert.equal(settingsKey(null, ' d-1 '), 'heroic4e_custom_sheet:draft:d-1', 'an unsaved character by its draft id, not its name');
  assert.equal(settingsKey(undefined, ''), 'heroic4e_custom_sheet:draft:none');

  assert.equal(readSettings(storage, key).source, 'built-in');
  const template = { ...defaultSettings(), columns: 2, hiddenWeapons: ['longbow-from-another-character'] };
  store.set(DEFAULT_SETTINGS_KEY, JSON.stringify(template));
  const fromTemplate = readSettings(storage, key);
  assert.equal(fromTemplate.source, 'default');
  assert.equal(fromTemplate.settings.columns, 2);
  assert.deepEqual(fromTemplate.settings.hiddenWeapons, [], "another character's weapons never carry over");

  store.set(key, JSON.stringify({ sections: [{ key: 'equipment', shown: true, detail: 'full' }], hiddenWeapons: ['w9'] }));
  const own = readSettings(storage, key);
  assert.equal(own.source, 'character');
  assert.equal(own.settings.sections[0].key, 'equipment');
  assert.equal(own.settings.columns, 2, 'what the saved layout does not say comes from the template');
  assert.deepEqual(own.settings.hiddenWeapons, ['w9']);

  store.set(key, '{not json');
  assert.equal(readSettings(storage, key).source, 'default');
  assert.equal(readSettings(null, key).source, 'built-in');
  const throwing = { getItem: () => { throw new Error('blocked'); } };
  assert.equal(readSettings(throwing, key).source, 'built-in', 'a browser that refuses storage still prints');
});

test('a layout made before the first save comes along when the character gets its cloud id', () => {
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); }, removeItem: (k: string) => { store.delete(k); } };
  // The store keeps the draft id through the first save, so the saved character still knows its draft.
  const draftKey = settingsKey(null, 'd-1');
  const savedKey = settingsKey('abc123', 'd-1');
  const layout = JSON.stringify({ sections: [{ key: 'feats', shown: true, detail: 'full' }], columns: 2 });
  store.set(draftKey, layout);
  assert.equal(adoptLayout(storage, { charId: 'abc123', draftId: 'd-1', name: 'Vultryx' }), true);
  assert.equal(store.get(savedKey), layout);
  assert.equal(store.has(draftKey), false, 'the draft slot is freed');
  assert.equal(readSettings(storage, savedKey).settings.columns, 2);
  // A saved character that already has a layout keeps it; an unsaved one has nothing newer to adopt.
  store.set(draftKey, '{"columns":1}');
  assert.equal(adoptLayout(storage, { charId: 'abc123', draftId: 'd-1', name: 'Vultryx' }), false);
  assert.equal(store.get(savedKey), layout);
  assert.equal(adoptLayout(storage, { charId: null, draftId: 'd-1', name: 'Vultryx' }), false);
  assert.equal(adoptLayout(null, { charId: 'abc123', draftId: 'd-1', name: 'Vultryx' }), false);
});

const memoryStorage = () => {
  const map = new Map<string, string>();
  return { map, storage: { getItem: (k: string) => map.get(k) ?? null, setItem: (k: string, v: string) => { map.set(k, v); }, removeItem: (k: string) => { map.delete(k); } } };
};

test('review 3 #5: a saved character never takes the layout of an unsaved one that only shares its name', () => {
  const { map, storage } = memoryStorage();
  const layout = JSON.stringify({ columns: 2 });
  // An unsaved Vultryx (draft d-1) lays the sheet out.
  map.set(settingsKey(null, 'd-1'), layout);
  // A different Vultryx, loaded from the cloud (the store gave it a new draft id), opens with no layout: it takes nothing.
  assert.equal(adoptLayout(storage, { charId: 'someone-else', draftId: 'd-2', name: 'Vultryx' }), false);
  assert.equal(readSettings(storage, settingsKey('someone-else', 'd-2')).source, 'built-in');
  assert.equal(map.get(settingsKey(null, 'd-1')), layout, 'the draft keeps its own layout');
  // Two unsaved characters of one name keep two layouts.
  assert.notEqual(settingsKey(null, 'd-1'), settingsKey(null, 'd-3'));
  // The draft itself, once saved (the store keeps d-1 through the save), takes it.
  assert.equal(adoptLayout(storage, { charId: 'mine', draftId: 'd-1', name: 'Vultryx' }), true);
  assert.equal(map.get(settingsKey('mine', 'd-1')), layout);
});

test('review 3 #5: a layout the first builds filed under a NAME moves once, and only to an unsaved character of that name', () => {
  const { map, storage } = memoryStorage();
  const layout = JSON.stringify({ columns: 2 });
  const legacy = legacyNameKey('Vultryx');
  assert.equal(legacy, 'heroic4e_custom_sheet:unsaved:vultryx');
  map.set(legacy, layout);
  // A saved character of that name cannot tell its own layout from another character's: it takes nothing.
  assert.equal(adoptLayout(storage, { charId: 'abc', draftId: 'd-9', name: 'Vultryx' }), false);
  assert.equal(map.get(legacy), layout);
  // This browser's one unsaved draft of that name takes it — once.
  assert.equal(adoptLayout(storage, { charId: null, draftId: 'd-4', name: ' vultryx ' }), true);
  assert.equal(map.get(settingsKey(null, 'd-4')), layout);
  assert.equal(map.has(legacy), false);
  assert.equal(adoptLayout(storage, { charId: null, draftId: 'd-5', name: 'Vultryx' }), false, 'a name slot is read once');
});

test('review 3 #5: the builder store gives an unsaved character a draft id that rides in the autosave and outlives the first save', () => {
  const src = readFileSync(new URL('../../packages/client/src/stores/builder-v3.ts', import.meta.url), 'utf8');
  const body = (name: string) => {
    const start = src.indexOf(`function ${name}(`);
    assert.ok(start > 0, name);
    let depth = 0;
    let i = src.indexOf('{', src.indexOf(')', start));
    const open = i;
    for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) break; }
    return src.slice(open, i + 1);
  };
  assert.match(src, /const draftId = ref<string>\(newDraftId\(\)\);/);
  assert.match(body('autosave'), /\._draftId = draftId\.value;/, 'the autosave carries it, so a reload keeps it');
  assert.match(body('restoreFromPayload'), /draftId\.value = typeof payload\._draftId === 'string' && payload\._draftId \? payload\._draftId : newDraftId\(\);/,
    'a restored draft gets its own back; a cloud load or an import is a new draft');
  assert.match(body('reset'), /draftId\.value = newDraftId\(\);/);
  assert.doesNotMatch(body('save'), /draftId/, 'the first save keeps it, so the saved character finds its draft\'s layout');
  assert.doesNotMatch(body('serializePayload'), /draftId/, 'never written to the cloud or an export');
});

test('basic attacks print as one line: "Melee Basic: Longsword +9 vs AC, 1d8+5"', () => {
  const nums = { attack: 9, defense: 'AC', damage: '1d8+5' };
  assert.equal(basicAttackLine('melee', 'Longsword', nums), 'Melee Basic: Longsword +9 vs AC, 1d8+5');
  assert.equal(basicAttackLine('ranged', 'Longbow', { attack: -1, defense: 'AC', damage: '1d10' }), 'Ranged Basic: Longbow -1 vs AC, 1d10');
  assert.equal(basicAttackLine('melee', 'Longsword', nums, 'names'), 'Melee Basic: Longsword');
  assert.equal(basicAttackLine('ranged', 'Dagger', nums, 'full', 'range 5/10'), 'Ranged Basic: Dagger +9 vs AC, 1d8+5 — range 5/10');
  assert.equal(basicAttackLine('ranged', 'Dagger', nums, 'summary', 'range 5/10'), 'Ranged Basic: Dagger +9 vs AC, 1d8+5');
  assert.equal(basicAttackLine('melee', 'unarmed', null, 'summary', 'Melee weapon (one creature); Strength vs AC'), 'Melee Basic: unarmed — Melee weapon (one creature); Strength vs AC');
  assert.equal(attackNumbersText({ attack: 7, defense: 'Reflex', damage: null }), '+7 vs Reflex');
});

test("a card's computed lines give the one-line numbers; a power usable as a basic attack reads the same way", () => {
  assert.deepEqual(numbersFromCard(mba.card), { attack: 9, defense: 'AC', damage: '1d8+5' });
  assert.deepEqual(numbersFromCard(blast.card), { attack: 7, defense: 'Reflex', damage: '1d10+4' });
  assert.deepEqual(numbersFromCard({ computedAttack: 'Dexterity (−2) vs. AC', computedHit: '2d6 + 3 lightning and thunder damage.' }), { attack: -2, defense: 'AC', damage: '2d6+3' });
  assert.equal(numbersFromCard({ computedAttack: 'Strength vs. AC' }), null, 'book text has no number to print');
  assert.deepEqual(numbersFromCard({ computedAttack: 'Wisdom (+8) vs. Will', computedHit: 'The target is dazed.' }), { attack: 8, defense: 'Will', damage: null });
});

test('each weapon prints its own melee and ranged numbers; a hidden one is left off, the wielded ones lead', () => {
  const rows: WeaponRow[] = [
    { key: 'bow', name: 'Longbow', where: null, melee: null, ranged: { attack: 7, defense: 'AC', damage: '1d10+3' }, range: '20/40', notes: 'Military ranged · bow' },
    { key: 'dagger', name: 'Dagger', where: 'off hand', melee: { attack: 8, defense: 'AC', damage: '1d4+5' }, ranged: { attack: 7, defense: 'AC', damage: '1d4+3' }, range: '5/10', notes: 'Simple melee · light blade · off-hand, light thrown' },
    { key: 'sword', name: 'Longsword +1', where: 'main hand', melee: { attack: 10, defense: 'AC', damage: '1d8+6' }, ranged: null, range: null, notes: 'Military melee · heavy blade · versatile' },
  ];
  assert.equal(weaponLine(rows[2]), 'Longsword +1 (main hand) — melee +10 vs AC, 1d8+6');
  assert.equal(weaponLine(rows[1]), 'Dagger (off hand) — melee +8 vs AC, 1d4+5 · ranged 5/10 +7 vs AC, 1d4+3');
  assert.equal(weaponLine(rows[0], 'names'), 'Longbow');
  assert.equal(weaponLine(rows[0], 'full'), 'Longbow — ranged 20/40 +7 vs AC, 1d10+3 · Military ranged · bow');
  assert.deepEqual(visibleWeapons(rows, []).map(w => w.key), ['sword', 'dagger', 'bow']);
  assert.deepEqual(visibleWeapons(rows, ['dagger']).map(w => w.key), ['sword', 'bow']);
  // A worn stand-in the sheet attacks with (Feral Armor's claws) ranks with the wielded ones, before the carried.
  const claws: WeaponRow = { key: 'feral', name: 'Feral Armor (as Feral Armor Claw)', where: 'armor', melee: null, ranged: null, range: null, notes: null };
  assert.deepEqual(visibleWeapons([rows[0], claws], []).map(w => w.key), ['feral', 'bow']);
});

test('Powers: by usage, name order, the generic basics left to their own section, Bull Rush and the OA off unless invested', () => {
  const groups = powerGroups([brute, sweep, cleave, mba, rba, cloud, another, bullRush, oa]);
  assert.deepEqual(groups.map(g => g.label), ['At-Will', 'Encounter', 'Daily', 'Utility']);
  assert.deepEqual(groups[0].powers.map(p => p.card.name), ['Cleave']);
  assert.deepEqual(groups[3].powers.map(p => p.card.name), ['Another Day', 'Cloud of Darkness']);
  const invested = powerGroups([cleave, bullRush], { investment: ['Bull Rush Expertise'] });
  assert.deepEqual(invested[0].powers.map(p => p.card.name), ['Bull Rush Attack', 'Cleave']);
  assert.equal(isGenericBasic(mba), true);
  assert.equal(isGenericBasic(blast), false, 'a class power usable as a basic attack stays a power');
});

test('encounter and daily powers get a box to tick; the head says the action (and a utility its recharge)', () => {
  assert.equal(tracksUse(sweep), true);
  assert.equal(tracksUse(brute), true);
  assert.equal(tracksUse(cleave), false);
  assert.equal(tracksUse(another), true, 'an encounter utility is ticked too');
  assert.equal(powerHead(cleave), 'Cleave · Standard');
  assert.equal(powerHead(another, true), 'Another Day · Encounter · Immediate Reaction');
  assert.equal(actionShort(oa), 'Opportunity');
  assert.equal(actionShort({ usage: 'other', card: { name: 'X', actionType: 'No Action' } }), 'No action');
});

test('one line per power: range and number, the first sentence of Hit or Effect, a trigger in front', () => {
  assert.equal(powerSummary(cleave, { level: 5 }), 'Melee weapon (one creature); +9 vs AC · Hit: 1d8+5 damage, and an enemy adjacent to you other than the target takes damage equal to your Strength modifier.');
  assert.equal(powerSummary(sweep), 'Close burst 1 (each enemy you can see in the burst); +9 vs AC · Hit: 1d8+5 damage, and you knock the target prone.');
  assert.equal(powerSummary(cloud), 'Close burst 1. The burst creates a cloud of darkness.', 'a burst keeps its effect, not just its range');
  assert.equal(powerSummary(another), 'Trigger: You are hit by an attack. · You shift your speed + 4.');
});

test('text helpers: one line, a sentence cut that ignores "vs.", the three detail levels', () => {
  assert.equal(oneLine('  Two\r\nlines  <b>here</b> '), 'Two lines here');
  const long = 'Make an attack: Strength vs. AC against one creature. ' + 'Then a great deal more text follows the first sentence and runs on. '.repeat(3);
  assert.equal(firstSentence(long, 200), 'Make an attack: Strength vs. AC against one creature.');
  assert.equal(oneLine(long, 40), 'Make an attack: Strength vs. AC against…');
  const fields = { 'Short Description': '+1 per tier to damage of weapon attacks with chosen weapon group' };
  const desc = 'Choose a weapon group, such as spear or heavy blade. You gain a +1 feat bonus to the damage rolls of weapon attacks that you make with a weapon from that group. This bonus increases to +2 at 11th level and +3 at 21st level.';
  assert.equal(entryText('names', fields, desc), '');
  assert.equal(entryText('summary', fields, desc), '+1 per tier to damage of weapon attacks with chosen weapon group');
  assert.equal(entryText('full', fields, desc), desc);
  const cut = entryText('summary', {}, desc);
  assert.ok(cut.startsWith('Choose a weapon group, such as spear or heavy blade.') && cut.length <= 160 && cut.length < desc.length, cut);
  assert.equal(fullText({ Benefit: 'You gain\ra +2 bonus.' }, 'ignored'), 'You gain a +2 bonus.');
  assert.equal(fullText({}, '<p>Line one.<br>Line two.</p>'), 'Line one. Line two.');
});

test('names only prints the trained skills with their totals', () => {
  assert.equal(trainedSkillsLine([
    { name: 'Acrobatics', totalStr: '+3', trained: false },
    { name: 'Athletics', totalStr: '+9', trained: true },
    { name: 'Endurance', totalStr: '+8', trained: true },
  ]), 'Athletics +9, Endurance +8');
});

// ── 0.8.363 (lane L, from lane B2): a saved layout survives a section it has never seen ─────────────────────────────
// B2 put Biography on every sheet but this one: adding a section key reset every player's saved template (wholeBase
// required this build's exact key count). A template or a character's layout from before keeps its own arrangement,
// and the new section is appended at the end, switched off.
const OLD_SIX = ['equipment', 'basics', 'skills', 'powers', 'traits', 'feats'];
const oldTemplate = {
  v: 1, columns: 2, compact: true, hiddenWeapons: [],
  sections: OLD_SIX.map((key, i) => ({ key, shown: i !== 2, detail: i === 0 ? 'full' : 'names' })),
  stats: { defenses: true, hp: true, speed: false, initiative: true, abilities: false, senses: true, trackers: true },
};

test('an old default template (six sections) keeps its order, its switches and its detail; Biography joins last, off', () => {
  assert.ok(SECTIONS_ADDED_LATER.has('biography'));
  const store = new Map<string, string>([[DEFAULT_SETTINGS_KEY, JSON.stringify(oldTemplate)]]);
  const r = readSettings({ getItem: (k: string) => store.get(k) ?? null }, settingsKey('c1', null));
  assert.equal(r.source, 'default');
  assert.deepEqual(r.settings.sections.map(s => s.key), [...OLD_SIX, 'biography'], 'the template was thrown away before');
  assert.deepEqual(r.settings.sections.slice(0, 6), oldTemplate.sections, 'every saved switch and detail is kept');
  assert.deepEqual(r.settings.sections[6], { key: 'biography', shown: false, detail: 'summary' });
  assert.equal(r.settings.columns, 2);
  assert.equal(r.settings.compact, true);
  assert.equal(r.settings.stats.speed, false);
});

test("a character's own old layout keeps its arrangement too, and Biography is there to switch on", () => {
  const n = normalizeSettings({ sections: oldTemplate.sections, columns: 1 });
  assert.deepEqual(n.sections.map(s => s.key), [...OLD_SIX, 'biography']);
  assert.equal(n.sections[6].shown, false);
  const on = updateSection(n, 'biography', { shown: true, detail: 'full' });
  assert.deepEqual(normalizeSettings(on).sections[6], { key: 'biography', shown: true, detail: 'full' }, 'once switched on it stays on');
  // A first visit (nothing saved) prints it like every other section.
  assert.equal(normalizeSettings(null).sections.find(s => s.key === 'biography')?.shown, true);
  // A template that names nothing this build knows is the built-in one.
  assert.deepEqual(normalizeSettings(null, { ...defaultSettings(), sections: [{ key: 'bogus', shown: true, detail: 'full' }] } as never), defaultSettings());
});

test('the Biography section prints the facts on one line, then the written blocks at the chosen detail', () => {
  const long = 'Born in the shadow of the Nentir Vale, she learned the sword from her father. Later she took up the shield and left home for good, and nobody there has seen her since that day, though rumours drift back.';
  const bio = { age: '24', gender: 'Female', size: 'Medium', height: '', weight: '150 lb', traits: 'Stubborn.', appearance: '', companions: 'Old Tam', backstory: long,
    backgroundElements: [{ label: 'Occupation', value: 'Smith' }] };
  assert.deepEqual(biographyBlocks(bio, 'names'), [{ key: 'facts', body: { kind: 'line', text: 'Age 24 · Gender Female · Size Medium · Weight 150 lb' } }]);
  const summary = biographyBlocks(bio, 'summary');
  assert.deepEqual(summary.map(b => b.key), ['facts', 'Personality traits', 'Companions and allies', 'Backstory', 'bg0']);
  const story = summary.find(b => b.key === 'Backstory')!.body as { text: string };
  assert.ok(story.text.length < long.length && story.text.startsWith('Born in the shadow'), 'one line: the first sentence of a long block');
  assert.equal((biographyBlocks(bio, 'full').find(b => b.key === 'Backstory')!.body as { text: string }).text, long);
  assert.deepEqual(biographyBlocks({ age: '', traits: '  ' }, 'full'), [], 'an empty biography prints nothing (the section is skipped)');
  assert.deepEqual(biographyBlocks(null, 'full'), []);
});

test('the custom print page builds the Biography section from the sheet', () => {
  const page = readFileSync(new URL('../../packages/client/src/pages/SheetCustomPrintPage.vue', import.meta.url), 'utf8');
  assert.match(page, /biographyBlocks\(sheet\.biography\.value, detailOfSection\('biography'\)\)/);
  assert.match(page, /feats, traits, equipment, biography \}/);
});
