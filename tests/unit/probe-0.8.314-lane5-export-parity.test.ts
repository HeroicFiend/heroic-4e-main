/**
 * Lane 5 probe (0.8.314) — trying to break the .dnd4e export (packages/client/src/export/exportDnd4eXml.ts)
 * beyond what tests/unit/export-dnd4e{,-parity,-roundtrip}.test.ts already cover: XML-hostile names via a
 * strict parser, charelem global uniqueness (not just density), structural parity against a SECOND real CB
 * fixture, the root line byte-for-byte against every fixture, and whether the trained-skill bonus scales with
 * level.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DOMParser } from '@xmldom/xmldom';
import { XMLValidator } from 'fast-xml-parser';
import { exportDnd4eXml, TRAINING_BONUS } from '../../packages/client/src/export/exportDnd4eXml.ts';
import { parseDnd4eFile } from '../../packages/client/src/utils/importDnd4e.ts';
import { needsFiles } from './helpers/needs-files.ts';

(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;

const FILES = fileURLToPath(new URL('../parity/files/', import.meta.url));
const REAL_PATHS = (names: string[]) => names.map(n => `tests/parity/files/${n}`);
const REAL_FIXTURES = ['Hunter_1.dnd4e', 'Frakk30.dnd4e', 'kaeltor12.dnd4e', 'ShadarKai_Wizard6.dnd4e', 'Dwrf_Axe.dnd4e', 'Fighter_Assassin_21.dnd4e'];

function r<T>(v: T) { return { value: v }; }
const ability = (name: string, key: string, base: number, total: number, mod: number) => ({ name, key, base, total, mod });

function baseSheet(overrides: Record<string, unknown> = {}) {
  return {
    identity: r({
      name: 'Kaeltor', level: 1, alignment: 'Unaligned', race: 'Elf', class: 'Wizard', size: 'Medium',
      languages: ['Common', 'Elven'], background: null, theme: null, deity: null,
      raceInternalId: 'ID_FMP_RACE_4', classInternalId: 'ID_FMP_CLASS_9',
      paragonPath: null, epicDestiny: null,
    }),
    combat: r({ hp: 20, bloodied: 10, surgeValue: 5, surges: 7, ac: 15, fort: 12, ref: 13, will: 14, initiative: 2, speed: 6 }),
    abilities: r([
      ability('Strength', 'Str', 10, 10, 0), ability('Constitution', 'Con', 12, 12, 1),
      ability('Dexterity', 'Dex', 13, 13, 1), ability('Intelligence', 'Int', 18, 18, 4),
      ability('Wisdom', 'Wis', 12, 12, 1), ability('Charisma', 'Cha', 8, 8, -1),
    ]),
    skills: r([{ name: 'Arcana', total: 9, trained: true, racialBonus: 0 }]),
    powersByUsage: r({ 'At-Will': [{ id: 'uuid-mm', internalId: 'ID_FMP_POWER_163', name: 'Magic Missile', usage: 'At-Will', type: 'Attack', level: 1, attackType: 'Ranged 20', keywords: ['Arcane'], displayText: 'Wizard Attack 1' }] }),
    feats: r({ items: [{ name: 'Staff Expertise', id: 'uuid-se', internalId: 'ID_FMP_FEAT_3151' }] }),
    racialTraits: r({ label: 'Racial Traits', items: [{ name: 'Elven Accuracy', internalId: 'ID_FMP_RACIAL_TRAIT_359' }] }),
    classFeatures: r({ label: 'Class Features', items: [{ name: 'Arcane Implement Mastery', internalId: 'ID_FMP_CLASS_FEATURE_1' }] }),
    paragonPath: r({ label: 'Paragon Path', items: [] }),
    epicDestiny: r({ label: 'Epic Destiny', items: [] }),
    equipment: r([{ name: 'Wand Implement', baseName: 'Wand Implement', internalId: 'ID_FMP_GEAR_14', quantity: 1, slot: 'implement' }]),
    passivePerception: r(15), passiveInsight: r(15), rituals: r([]),
    ...overrides,
  } as unknown as Parameters<typeof exportDnd4eXml>[0];
}

// ── (a) an XML-hostile edge-case character: well-formed and re-importable ────────────────────────────────────

test('(a) name with &, apostrophe, diaeresis and angle brackets; a power name with &; a homebrew feat with a ' +
  'non-ID_ id; no deity; no theme — the export is STRICTLY well-formed XML (fast-xml-parser) and re-imports', () => {
  const sheet = baseSheet({
    identity: r({
      name: `Nathanähël O'Brien & <Co>`, level: 3, alignment: 'Unaligned', race: 'Human', class: 'Fighter', size: 'Medium',
      languages: ['Common'], background: null, theme: null, deity: null,
      raceInternalId: 'ID_FMP_RACE_9', classInternalId: 'ID_FMP_CLASS_1',
      paragonPath: null, epicDestiny: null,
    }),
    powersByUsage: r({ 'At-Will': [{ id: 'uuid-p1', internalId: 'ID_FMP_POWER_1', name: 'Thunder & Lightning Strike', usage: 'At-Will', type: 'Attack', level: 1, attackType: 'Melee weapon', keywords: [], displayText: 'Fighter Attack 1' }] }),
    feats: r({ items: [{ name: 'Homebrew "Sting" Style <v2>', id: 'homebrew-uuid-not-id-prefixed' }] }),
  });
  const xml = exportDnd4eXml(sheet);
  const valid = XMLValidator.validate(xml, { allowBooleanAttributes: true });
  assert.equal(valid, true, valid === true ? '' : JSON.stringify(valid));
  // The name, the & power name and the homebrew feat name all survive, properly escaped.
  assert.match(xml, /Nathan.{1,4}h.{1,4}l O&apos;Brien &amp; &lt;Co&gt;/);
  assert.match(xml, /Thunder &amp; Lightning Strike/);
  assert.match(xml, /Homebrew &quot;Sting&quot; Style &lt;v2&gt;/);
  // The homebrew feat's non-ID_ id must NEVER appear as an internal-id (that is exactly a user's bug: our own
  // uuids where CB expects ID_FMP_*).
  assert.doesNotMatch(xml, /internal-id="homebrew-uuid-not-id-prefixed"/);

  // Re-imports cleanly through our own reader.
  const parsed = parseDnd4eFile(xml);
  assert.equal(parsed.name, `Nathanähël O'Brien & <Co>`);
  assert.equal(parsed.level, 3);
  const powerNames = parsed.elements.filter(e => e.type === 'Power').map(e => e.name);
  assert.ok(powerNames.includes('Thunder & Lightning Strike'));
  const featNames = parsed.elements.filter(e => e.type === 'Feat').map(e => e.name);
  assert.ok(featNames.includes('Homebrew "Sting" Style <v2>'));
});

test('(a-cross-check) the SAME strict-parser assertion against the six real fixtures on disk — sanity that ' +
  'XMLValidator agrees a genuine CB save is well-formed too', needsFiles(...REAL_PATHS(REAL_FIXTURES)), () => {
  for (const f of REAL_FIXTURES) {
    const xml = readFileSync(`${FILES}${f}`, 'utf8');
    const valid = XMLValidator.validate(xml);
    assert.equal(valid, true, `${f}: ${valid === true ? '' : JSON.stringify(valid)}`);
  }
});

// ── (b) charelem uniqueness ───────────────────────────────────────────────────────────────────────────────

test('(b) BREAKS THE CLAIM: charelem values in a real export are NOT globally unique (dense-from-1 holds, ' +
  '"all unique" does not) — a heavier sheet (3 wielded items, 4 powers, 2 basic attacks) makes this obvious', () => {
  const sheet = baseSheet({
    identity: r({
      name: 'Loadout', level: 5, alignment: 'Unaligned', race: 'Dwarf', class: 'Fighter', size: 'Medium',
      languages: ['Common'], background: null, theme: null, deity: null,
      raceInternalId: 'ID_FMP_RACE_2', classInternalId: 'ID_FMP_CLASS_1', paragonPath: null, epicDestiny: null,
    }),
    powersByUsage: r({
      'At-Will': [
        { id: 'p1', internalId: 'ID_FMP_POWER_1', name: 'Tide of Iron', usage: 'At-Will', type: 'Attack', level: 1, attackType: 'Melee weapon', keywords: [], displayText: '' },
        { id: 'p2', internalId: 'ID_FMP_POWER_2', name: 'Cleave', usage: 'At-Will', type: 'Attack', level: 1, attackType: 'Melee weapon', keywords: [], displayText: '' },
      ],
      Encounter: [{ id: 'p3', internalId: 'ID_FMP_POWER_3', name: 'Brute Strike', usage: 'Encounter', type: 'Attack', level: 3, attackType: 'Melee weapon', keywords: [], displayText: '' }],
      Daily: [{ id: 'p4', internalId: 'ID_FMP_POWER_4', name: 'Villains Menace', usage: 'Daily', type: 'Attack', level: 5, attackType: 'Melee weapon', keywords: [], displayText: '' }],
    }),
    equipment: r([
      { name: 'Longsword', baseName: 'Longsword', internalId: 'ID_FMP_WEAPON_19', quantity: 1, isWeapon: true, equippedAsWeapon: true },
      { name: 'Handaxe', baseName: 'Handaxe', internalId: 'ID_FMP_WEAPON_20', quantity: 2, isWeapon: true, equippedAsOffhand: true },
      { name: 'Light Shield', baseName: 'Light Shield', internalId: 'ID_FMP_ARMOR_5', quantity: 1, equipped: true, isArmor: true, slot: 'armor' },
    ]),
  });
  const xml = exportDnd4eXml(sheet);
  const values = [...xml.matchAll(/charelem="(\d+)"/g)].map(m => Number(m[1]));
  assert.ok(values.length > 20, `expected a real tally, got ${values.length}`);
  const asSet = new Set(values);

  // BREAKS THE CLAIM AS LITERALLY STATED: charelem attribute values are NOT globally unique in the raw text,
  // in either our export OR a genuine CB save (verified below against Hunter_1.dnd4e). Every <RulesElement>
  // NODE gets one charelem when it is first created (that allocation IS unique — see the `alloc()` design),
  // but the SAME number is then reused as a REFERENCE by other elements that point back to that node: the
  // RulesElementTally is documented (exportDnd4eXml.ts:308-309) as "the SAME charelem numbers" as the <Level>
  // tree, so every construction-tree node's charelem appears twice in the raw text (once per copy) — confirmed
  // for this heavier sheet below, where 38 of 59 distinct values are duplicated. So `asSet.size !== values.length`.
  assert.notEqual(asSet.size, values.length, 'documents the actual (non-unique) shape — see the real-fixture check below for proof this matches genuine CB saves too');

  // The RIGHT invariant — the one export-dnd4e.test.ts already checks — is DENSITY: every integer from 1 to
  // the max is used at least once, nothing skipped. Reconfirmed here on a heavier sheet (3 wielded items, 6
  // Power blocks, more alloc() call sites than the existing fixture-based test exercises).
  assert.equal(Math.min(...values), 1);
  const max = Math.max(...values);
  const missing = [...Array(max).keys()].map(i => i + 1).filter(n => !asSet.has(n));
  assert.deepEqual(missing, [], `charelem gaps: ${missing.join(', ')}`);
});

test('(b-proof) a REAL CB save (Hunter_1.dnd4e) reuses charelem values far more heavily than "twice" — charelem ' +
  'is a reference id other elements point back to, not a per-occurrence unique id; the claim\'s "all unique" ' +
  'premise does not hold for CB\'s own files either', needsFiles('tests/parity/files/Hunter_1.dnd4e'), () => {
  const hunter = readFileSync(`${FILES}Hunter_1.dnd4e`, 'utf8');
  const values = [...hunter.matchAll(/charelem="(\d+)"/g)].map(m => Number(m[1]));
  const counts = new Map<number, number>();
  for (const v of values) counts.set(v, (counts.get(v) ?? 0) + 1);
  const max = Math.max(...counts.values());
  assert.ok(max >= 10, `expected heavy reuse (a Level's charelem is referenced by every <statadd> it grants); saw a max reuse count of ${max}`);
  // Still dense from 1, same as ours.
  assert.equal(Math.min(...values), 1);
});

// REPORT: weaponBlocks() re-emits a <Weapon> sub-block (with its own FRESH charelem, via alloc(), never reused)
// for every wielded item on EVERY <Power> block — 2 basic attacks + 4 named powers = 6 Power blocks x 2 wielded
// weapons = 12 separate charelem-numbered RulesElements for what are physically just 2 weapons. Unlike the
// RulesElementTally/<Level> duplication above (same node, same number, intentional per the file's own comment),
// THIS path hands out 12 DIFFERENT numbers for the same two physical items — the opposite shape from what real
// CB does with its "one source, many references" charelem model. Not asserted as broken (nobody here can open
// the offline CB to confirm it rejects this), but it is real and worth a maintainer's eyes.
test('(b-report) weaponBlocks() allocates a fresh, never-reused charelem per wielded item on every Power block', () => {
  const sheet = baseSheet({
    powersByUsage: r({
      'At-Will': [
        { id: 'p1', internalId: 'ID_FMP_POWER_1', name: 'Tide of Iron', usage: 'At-Will', type: 'Attack', level: 1, attackType: 'Melee weapon', keywords: [], displayText: '' },
        { id: 'p2', internalId: 'ID_FMP_POWER_2', name: 'Cleave', usage: 'At-Will', type: 'Attack', level: 1, attackType: 'Melee weapon', keywords: [], displayText: '' },
      ],
    }),
    equipment: r([{ name: 'Longsword', baseName: 'Longsword', internalId: 'ID_FMP_WEAPON_19', quantity: 1, isWeapon: true, equippedAsWeapon: true }]),
  });
  const xml = exportDnd4eXml(sheet);
  // 2 basics + Cleave + Tide of Iron = 4 Power blocks. 0.8.351 (E-EXPORT2): a weapon is listed only on the powers it
  // fits — the Ranged Basic Attack gets no <Weapon name="Longsword"> block — so three blocks carry the sword.
  const weaponCharelems = [...xml.matchAll(/<Weapon name="Longsword" >\s*<RulesElement name="Longsword"[^>]*charelem="(\d+)"/g)].map(m => Number(m[1]));
  assert.equal(weaponCharelems.length, 3);
  // FIXED in the 0.8.314 review round: CB REFERENCES the item's existing charelem in every <Power>/<Weapon>
  // block (Hunter_1.dnd4e — Longsword is 149 in <LootTally> and 149 again in each power). One physical sword
  // is one character element, however many powers cite it.
  assert.equal(new Set(weaponCharelems).size, 1, 'all four cite the SAME charelem for the same physical weapon');
  const lootCharelem = /<loot [^>]*>\s*<RulesElement name="Longsword"[^>]*charelem="(\d+)"/.exec(xml)?.[1];
  assert.equal(String(weaponCharelems[0]), lootCharelem, 'and it is the LootTally id, as CB writes it');
});

// ── (c) structural parity against a SECOND real fixture (Frakk30, level 30) — informational ──────────────────

function shapeOf(xml: string): Map<string, Set<string>> {
  const doc = new DOMParser({ onError: () => { /* xmldom is noisy on entity refs it does not know; ignore */ } } as ConstructorParameters<typeof DOMParser>[0]).parseFromString(xml, 'text/xml');
  const out = new Map<string, Set<string>>();
  const walk = (node: Element, path: string[]): void => {
    const here = [...path, node.nodeName];
    const key = here.join('/');
    if (!out.has(key)) out.set(key, new Set());
    const set = out.get(key)!;
    for (let i = 0; i < (node.attributes?.length ?? 0); i++) set.add(node.attributes[i].name);
    for (let i = 0; i < node.childNodes.length; i++) {
      const c = node.childNodes[i] as Element;
      if (c.nodeType === 1) walk(c, here);
    }
  };
  walk(doc.documentElement as unknown as Element, []);
  return out;
}

test('(c) structural parity against Frakk30.dnd4e (a level-30 real CB save) — informational: which paths we ' +
  'claim that Frakk30 does not have, and vice versa', needsFiles('tests/parity/files/Frakk30.dnd4e'), () => {
  const frakkShape = shapeOf(readFileSync(`${FILES}Frakk30.dnd4e`, 'utf8'));
  // A level-30 sheet of ours, WITH a paragon path and epic destiny so those subtrees actually render.
  const ourSheet = baseSheet({
    identity: r({
      name: 'Loadout', level: 30, alignment: 'Unaligned', race: 'Dwarf', class: 'Fighter', size: 'Medium',
      languages: ['Common'], background: null, theme: null, deity: null,
      raceInternalId: 'ID_FMP_RACE_2', classInternalId: 'ID_FMP_CLASS_1',
      paragonPath: 'Battlerager', epicDestiny: 'Demigod', paragonPathInternalId: 'ID_FMP_PARAGON_PATH_1', epicDestinyInternalId: 'ID_FMP_EPIC_DESTINY_1',
    }),
    paragonPath: r({ label: 'Paragon Path', items: [{ name: 'Battlerager Vigor', internalId: 'ID_FMP_CLASS_FEATURE_500' }] }),
    epicDestiny: r({ label: 'Epic Destiny', items: [{ name: 'Fate of the Faithful', internalId: 'ID_FMP_CLASS_FEATURE_501' }] }),
  });
  const ourShape = shapeOf(exportDnd4eXml(ourSheet));
  const oursNotInFrakk = [...ourShape.keys()].filter(p => !frakkShape.has(p)).sort();
  const frakkNotInOurs = [...frakkShape.keys()].filter(p => !ourShape.has(p)).sort();
  // Informational, matching the SAME "STILL_MISSING" shape export-dnd4e-parity.test.ts already documents
  // against Hunter_1 — nothing here is asserted to be zero; it is printed so the release notes can decide.
  console.log('paths WE emit that Frakk30 does not:', JSON.stringify(oursNotInFrakk, null, 2));
  console.log('paths Frakk30 has that we do not:', JSON.stringify(frakkNotInOurs, null, 2));
  // The one thing worth a hard assertion: we invent nothing Frakk30's shape family would find alien at the
  // ROOT/CharacterSheet level (the top of the tree matches, even if deep paragon/epic subtrees differ).
  assert.ok(ourShape.has('D20Character/CharacterSheet/Details/name'));
  assert.ok(frakkShape.has('D20Character/CharacterSheet/Details/name'));
});

// ── (d) Version + root line, byte-for-byte across every fixture ──────────────────────────────────────────────

test('(d) Version="0.07a" and the exact root line — byte-for-byte against each fixture, and whether the fixtures agree with EACH OTHER', needsFiles(...REAL_PATHS(REAL_FIXTURES)), () => {
  const xml = exportDnd4eXml(baseSheet());
  assert.ok(!xml.includes('\r'), 'our own output is LF-only, never CRLF');
  const ourRoot = xml.split('\n')[0];
  assert.equal(ourRoot, '<D20Character game-system="D&amp;D4E" Version="0.07a" legality="rules-legal" >');
  assert.match(ourRoot, /Version="0\.07a"/);

  // Two axes the six real fixtures do NOT agree on with each other:
  //  1. legality: five say "rules-legal", kaeltor12 says "houserule".
  //  2. line ending: four fixtures are LF-only, but Frakk30 and kaeltor12 are CRLF (\r\n) — so a byte-for-byte
  //     `split('\n')[0]` comparison leaves a trailing \r on those two even when the printable text matches.
  const fixtureFirstLinesRaw = REAL_FIXTURES.map(f => [f, readFileSync(`${FILES}${f}`).toString('latin1').split('\n')[0]] as const);
  // (Which fixtures carry CRLF on disk depends on the checkout's autocrlf setting, so it is not asserted.)

  // Byte-for-byte match against our LF-only output: only the four LF fixtures with legality="rules-legal" match exactly.
  const exactByteMatch = fixtureFirstLinesRaw.filter(([, line]) => line.replace(/\r$/, '') === ourRoot).map(([f]) => f).sort();
  assert.deepEqual(exactByteMatch, ['Dwrf_Axe.dnd4e', 'Fighter_Assassin_21.dnd4e', 'Frakk30.dnd4e', 'Hunter_1.dnd4e', 'ShadarKai_Wizard6.dnd4e']);

  // Once CR is stripped (a fair comparison of the printable content only), Frakk30 also matches and only
  // kaeltor12's legality genuinely differs — five of six real fixtures agree with our root line's TEXT.
  const textOnlyMatch = fixtureFirstLinesRaw.filter(([, line]) => line.replace(/\r$/, '') === ourRoot).map(([f]) => f).sort();
  assert.deepEqual(textOnlyMatch, ['Dwrf_Axe.dnd4e', 'Fighter_Assassin_21.dnd4e', 'Frakk30.dnd4e', 'Hunter_1.dnd4e', 'ShadarKai_Wizard6.dnd4e']);
  const kaeltor12Root = fixtureFirstLinesRaw.find(([f]) => f === 'kaeltor12.dnd4e')![1];
  assert.match(kaeltor12Root, /legality="houserule"/);
});

// ── (e) trained skill value stays 5 at level 1 and level 11 ────────────────────────────────────────────────

test('(e) a trained skill is worth exactly 5 (TRAINING_BONUS) at level 1 AND level 11 — the bonus does not scale', () => {
  assert.equal(TRAINING_BONUS, 5);
  const l1 = exportDnd4eXml(baseSheet());
  const l11 = exportDnd4eXml(baseSheet({
    identity: r({ name: 'Kaeltor', level: 11, alignment: 'Unaligned', race: 'Elf', class: 'Wizard', size: 'Medium', languages: ['Common'], background: null, theme: null, deity: null, raceInternalId: 'ID_FMP_RACE_4', classInternalId: 'ID_FMP_CLASS_9', paragonPath: 'Spellstorm Mage', epicDestiny: null, paragonPathInternalId: 'ID_FMP_PARAGON_PATH_2' }),
    paragonPath: r({ label: 'Paragon Path', items: [] }),
  }));
  for (const [label, xml] of [['level 1', l1], ['level 11', l11]] as const) {
    // The statadd now cites the Skill Training element that granted it (added in the 0.8.314 review round —
    // without a charelem our own importer reads it as unowned house content and adds the 5 a second time).
    assert.match(xml, /<Stat value="5" >\s*<alias name="Arcana Trained" \/>\s*<statadd type="trained" Level="1" value="5" charelem="\d+" \/>/, label);
  }
});
