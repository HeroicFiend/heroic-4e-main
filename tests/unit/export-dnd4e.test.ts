import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportDnd4eXml, compendiumUrl, lootTypeOf, TRAINING_BONUS } from '../../packages/client/src/export/exportDnd4eXml.ts';

/**
 * Regression: characters imported from .dnd4e files carry NAME-ONLY
 * equipment (no ids) and feature-granted powers can lack keyword arrays.
 * Both crashed the exporter (issue DBz2xGQKj2zZ5Pcekomm — "Character does
 * not export to .dnd4e") because escapeXml called .replace on undefined.
 *
 * 0.8.314 (2YWfZzjscCgagEcKuMTU): the file now carries the shape a real Character Builder save has —
 * root Version/legality, charelem + legality on every rules element, a <Level> construction tree, typed loot,
 * CB's skill Stats. The structural-parity test asserts our shape against the fixtures' shape.
 *
 * 0.8.315: the file was finally opened in the real offline builder, which needed two more things —
 * the Level1Rules scaffolding siblings and the class picks nested under <Class>. Those live in
 * export-dnd4e-cb-load.test.ts; the assertions here stay about the writer not throwing and the root.
 */
function fakeSheet(overrides: Record<string, unknown> = {}) {
  const r = <T>(v: T) => ({ value: v });
  return {
    identity: r({ name: 'Repro', level: 14, alignment: null, race: 'Elf', class: 'Warlock', background: null, deity: null, paragonPath: null, epicDestiny: null }),
    combat: r({ hp: 90, bloodied: 45, surgeValue: 22, surges: 8, ac: 28, fort: 24, ref: 26, will: 27, initiative: 8, speed: 6 }),
    abilities: r([{ name: 'Strength', total: 10, mod: 0 }]),
    skills: r([{ name: 'Arcana', total: 15, trained: true }]),
    powersByUsage: r({
      'At-Will': [{
        id: undefined, name: 'Granted Feature Power', usage: 'At-Will',
        type: undefined, attackType: undefined, keywords: undefined,
        displayText: undefined, className: undefined, level: undefined,
      }],
    }),
    feats: r({ items: [{ name: 'Some Feat', id: undefined }] }),
    equipment: r([
      { name: 'Sword of the White Well' },                    // name-only (imported)
      { name: 'Staff of the Viper +4', id: 'abc-123', equipped: true },
    ]),
    passivePerception: r(17),
    passiveInsight: r(19),
    rituals: r([
      { id: 'r-1', internalId: 'ID_FMP_RITUAL_206', name: "Traveler's Chant", source: 'acquired', type: 'Ritual' },
    ]),
    ...overrides,
  } as unknown as Parameters<typeof exportDnd4eXml>[0];
}

test('exports without throwing on name-only equipment and keyword-less powers', () => {
  const xml = exportDnd4eXml(fakeSheet());
  assert.match(xml, /<RulesElement name="Sword of the White Well" type="Gear" charelem="\d+" legality="rules-legal" \/>/, 'name-only item omits internal-id');
  // A uuid is NOT an internal-id — writing ours there is what the offline CB could not resolve.
  assert.doesNotMatch(xml, /internal-id="abc-123"/);
  assert.match(xml, /<Power name="Granted Feature Power" >/);
  assert.doesNotMatch(xml, /undefined/, 'no undefined leaks into the XML');
});

test('the root carries what a CB save carries, and there is no XML prolog', () => {
  const xml = exportDnd4eXml(fakeSheet());
  assert.equal(xml.split('\n')[0], '<D20Character game-system="D&amp;D4E" Version="0.07a" legality="rules-legal" >');
  assert.ok(!xml.startsWith('<?xml'), 'a CB save starts at byte 0 with the root tag');
  // 0.8.315: a save the offline builder itself wrote DOES carry an empty <D20CampaignSetting>, so
  // a user was half right and we now write it. <Grabbag> still appears in no real save.
  assert.match(xml, /<D20CampaignSetting name="" >/);
  assert.doesNotMatch(xml, /Grabbag/);
  assert.ok(xml.includes('<Companions>') && xml.includes('<Journal>'));
});

test('every rules element carries charelem and legality, and the charelem numbering is dense from 1', () => {
  const xml = exportDnd4eXml(fakeSheet());
  const els = xml.match(/<RulesElement [^>]*>/g) ?? [];
  assert.ok(els.length > 20, `expected a real tally, got ${els.length}`);
  for (const e of els) {
    assert.match(e, /charelem="\d+"/, e);
    assert.match(e, /legality="rules-legal"/, e);
  }
  const used = new Set([...xml.matchAll(/charelem="(\d+)"/g)].map(m => Number(m[1])));
  assert.equal(Math.min(...used), 1);
  // Dense: nothing between 1 and the maximum is missing.
  const max = Math.max(...used);
  const missing = [...Array(max).keys()].map(i => i + 1).filter(n => !used.has(n));
  assert.deepEqual(missing, [], `charelem gaps: ${missing.join(', ')}`);
});

test('there is one <Level> per character level and the tree hangs off it', () => {
  const xml = exportDnd4eXml(fakeSheet());
  assert.equal((xml.match(/^   <Level>$/gm) ?? []).length, 14);
  assert.match(xml, /<RulesElement name="1" type="Level" internal-id="ID_INTERNAL_LEVEL_1" charelem="\d+" legality="rules-legal" >/);
  assert.match(xml, /<RulesElement name="14" type="Level" internal-id="ID_INTERNAL_LEVEL_14"/);
  // The scaffolding CB always writes at level 1.
  assert.match(xml, /name="SkillRules" type="Level1Rules"/);
  assert.match(xml, /name="Melee Basic Attack" type="Power" internal-id="ID_INTERNAL_POWER_MELEE_BASIC_ATTACK"/);
});

test('a trained skill is worth 5, as CB writes it, and gets its Trained/Misc siblings', () => {
  const xml = exportDnd4eXml(fakeSheet());
  assert.equal(TRAINING_BONUS, 5);
  // Every statadd cites the charelem that put it there — a charelem-less one reads as unattributed house
  // content to our own importer, which then adds the 5 a second time.
  assert.match(xml, /<Stat value="5" >\s*<alias name="Arcana Trained" \/>\s*<statadd type="trained" Level="1" value="5" charelem="\d+" \/>/);
  assert.doesNotMatch(xml, /<statadd(?![^>]*charelem=)[^>]*\/>/, 'no statadd without a charelem');
  assert.match(xml, /<alias name="Arcana Misc" \/>/);
  const untrained = exportDnd4eXml(fakeSheet({ skills: { value: [{ name: 'Arcana', total: 2, trained: false }] } }));
  assert.match(untrained, /<Stat value="0" >\s*<alias name="Arcana Trained" \/>\s*<\/Stat>/);
});

test('rituals go out both in the tally (our own importer reads it) and as CB-style loot', () => {
  const xml = exportDnd4eXml(fakeSheet());
  assert.match(xml, /<RulesElement name="Traveler&apos;s Chant" type="Ritual" internal-id="ID_FMP_RITUAL_206" url="[^"]+ritual\.aspx\?id=206" charelem="\d+" legality="rules-legal" >/);
  assert.match(xml, /<loot count="1" equip-count="0" ShowPowerCard="1" >\s*<RulesElement name="Traveler&apos;s Chant" type="Ritual"/);
  // Sheets without a rituals ref (older harnesses) must not throw.
  const bare = exportDnd4eXml(fakeSheet({ rituals: undefined }));
  assert.doesNotMatch(bare, /type="Ritual"/);
});

test('loot carries ShowPowerCard and the real element type, not everything-is-Gear', () => {
  const xml = exportDnd4eXml(fakeSheet({
    equipment: {
      value: [
        { name: 'Longsword', internalId: 'ID_FMP_WEAPON_19', equippedAsWeapon: true },
        { name: 'Leather Armor', internalId: 'ID_FMP_ARMOR_2', equipped: true },
        { name: "Adventurer's Kit", internalId: 'ID_FMP_GEAR_1' },
      ],
    },
  }));
  assert.match(xml, /<loot count="1" equip-count="1" ShowPowerCard="1" >/);
  assert.match(xml, /name="Longsword" type="Weapon" internal-id="ID_FMP_WEAPON_19" url="[^"]+item\.aspx\?fid=19&amp;ftype=3"/);
  assert.match(xml, /name="Leather Armor" type="Armor" internal-id="ID_FMP_ARMOR_2"/);
  assert.match(xml, /name="Adventurer&apos;s Kit" type="Gear" internal-id="ID_FMP_GEAR_1"/);
});

test('the loot type comes off the internal id first, then the sheet flags', () => {
  assert.equal(lootTypeOf({ internalId: 'ID_FMP_WEAPON_19' }), 'Weapon');
  assert.equal(lootTypeOf({ internalId: 'ID_FMP_ARMOR_2' }), 'Armor');
  assert.equal(lootTypeOf({ internalId: 'ID_FMP_MAGIC_ITEM_2977' }), 'Magic Item');
  assert.equal(lootTypeOf({ internalId: 'ID_FMP_SUPERIOR_IMPLEMENT_109' }), 'Superior Implement');
  assert.equal(lootTypeOf({ id: 'uuid-1', isWeapon: true }), 'Weapon');
  assert.equal(lootTypeOf({ id: 'uuid-1', slot: 'armor' }), 'Armor');
  assert.equal(lootTypeOf({ id: 'uuid-1', type: 'Arms' }), 'Magic Item');
  assert.equal(lootTypeOf({ id: 'uuid-1' }), 'Gear');
});

test('compendium urls only where CB writes one', () => {
  assert.equal(compendiumUrl('ID_FMP_SKILL_1'), 'http://www.wizards.com/dndinsider/compendium/skill.aspx?id=1');
  assert.equal(compendiumUrl('ID_FMP_MAGIC_ITEM_149555.7'), 'http://www.wizards.com/dndinsider/compendium/item.aspx?fid=149555.7&ftype=1');
  assert.equal(compendiumUrl('ID_INTERNAL_TIER_HEROIC'), null);
  assert.equal(compendiumUrl('ID_FMP_RACIAL_TRAIT_20'), null, 'the fixtures carry no url on a racial trait');
  assert.equal(compendiumUrl(null), null);
});

test('the power block is CB-shaped: basic attacks first, a Weapon sub-block, the class by internal id', () => {
  const xml = exportDnd4eXml(fakeSheet({
    identity: { value: { name: 'Repro', level: 1, race: 'Elf', class: 'Wizard', classInternalId: 'ID_FMP_CLASS_9', languages: [] } },
    equipment: { value: [{ name: 'Wand Implement', internalId: 'ID_FMP_GEAR_14', slot: 'implement' }] },
    // 0.8.351: an item is listed only on the powers it is used with — the wand on an implement power.
    powersByUsage: { value: { 'At-Will': [
      { id: 'p1', name: 'Granted Feature Power', usage: 'At-Will' },
      { id: 'p2', name: 'Magic Missile', usage: 'At-Will', keywords: ['Arcane', 'Implement'], attackType: 'Ranged 20' },
    ] } },
  }));
  const first = xml.indexOf('<Power name="Melee Basic Attack" >');
  const second = xml.indexOf('<Power name="Ranged Basic Attack" >');
  const other = xml.indexOf('<Power name="Granted Feature Power" >');
  assert.ok(first > 0 && second > first && other > second, 'the two basic attacks lead PowerStats');
  assert.match(xml, /<specific name="Class" > ID_FMP_CLASS_9 <\/specific>/);
  assert.match(xml, /<Weapon name="Wand Implement" >/);
  assert.match(xml, /<Weapon name="Unarmed" >/);
  const block = (name: string) => {
    const at = xml.indexOf(`<Power name="${name}" >`);
    return xml.slice(at, xml.indexOf('</Power>', at));
  };
  assert.match(block('Magic Missile'), /<Weapon name="Wand Implement" >[\s\S]*<Weapon name="Unarmed" >/);
  assert.doesNotMatch(block('Melee Basic Attack'), /Wand Implement/, 'a wand is no weapon');
  assert.doesNotMatch(block('Granted Feature Power'), /<Weapon /, 'no attack, no block');
});

test('escapes XML-hostile names', () => {
  const xml = exportDnd4eXml(fakeSheet({
    equipment: { value: [{ name: `Bilbo's "Sting" <+1>` }] },
  }));
  assert.match(xml, /Bilbo&apos;s &quot;Sting&quot; &lt;\+1&gt;/);
});
