/**
 * 0.8.315 — the shape the OFFLINE Character Builder actually needs to replay a save.
 *
 * A user (tracker 2YWfZzjscCgagEcKuMTU) said our .dnd4e "does not show/load" in the offline WotC
 * Character Builder. 0.8.314 rebuilt the writer against six real CB saves but nobody could open one
 * in the builder itself. This time we could: CBLoader + the Oct-2010 builder on the maintainer's machine,
 * driven through UIAutomation, loading the file and reading the result off the screen.
 *
 * What it showed: the builder opened our file without complaint and threw the whole <Level>
 * construction tree away — name, ability scores and inventory came back, race/class/feats/powers/
 * trained skills did not. Bisecting a CB-authored save of the same character found two structural
 * requirements, each independently fatal:
 *
 *   1. <Level> must carry the DetailsRules and Expansion1..5 siblings beside Level1Rules. Deleting
 *      only those six nodes from a save the builder had just written reproduced our failure exactly.
 *   2. The level-1 picks a class hands out must be CHILDREN of the <Class> element: the at-will
 *      powers first, then the Skill Training elements. Level-1 encounter and daily powers, and the
 *      feats, stay Level children — that is where CB itself puts them.
 *
 * With both in place the builder loads the character: Human Fighter 1, racial +2 applied, all four
 * level-1 powers ("All choices made"), the feat, the armour and the weapon. The gaps that remain are
 * listed at the bottom of this file.
 *
 * These assertions are the contract. They are cheap to keep and expensive to rediscover.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DOMParser } from '@xmldom/xmldom';
import { exportDnd4eXml } from '../../packages/client/src/export/exportDnd4eXml.ts';

const r = <T>(v: T) => ({ value: v });
/** Exactly as useSheetData builds it: `racial` is the WHOLE gap between base and total — the racial
 *  bonus, every level-up increase and the tier bumps in one number. A fixture that puts the racial +2
 *  there is not the shape the app produces, and that is what let the export ship writing a Race
 *  Ability Bonus for every raised ability and no Ability Increase at all. */
const ability = (name: string, key: string, base: number, total: number, mod: number) =>
  ({ name, key, base, racial: total - base, boost: 0, total, mod });

/** The level-1 Human Fighter that was actually loaded in the builder. */
function fighter(overrides: Record<string, unknown> = {}) {
  return {
    identity: r({
      name: 'Lane D Fighter', level: 1, alignment: 'Unaligned', race: 'Human', class: 'Fighter', size: 'Medium',
      languages: ['Common'], background: null, theme: null, deity: null,
      raceInternalId: 'ID_FMP_RACE_7', classInternalId: 'ID_FMP_CLASS_3',
      paragonPath: null, epicDestiny: null,
    }),
    combat: r({ hp: 30, bloodied: 15, surgeValue: 7, surges: 11, ac: 18, fort: 15, ref: 13, will: 12, initiative: 1, speed: 5 }),
    abilities: r([
      ability('Strength', 'Str', 16, 18, 4), ability('Constitution', 'Con', 14, 14, 2),
      ability('Dexterity', 'Dex', 13, 13, 1), ability('Intelligence', 'Int', 10, 10, 0),
      ability('Wisdom', 'Wis', 12, 12, 1), ability('Charisma', 'Cha', 8, 8, -1),
    ]),
    skills: r([
      { name: 'Athletics', total: 9, trained: true, racialBonus: 0 },
      { name: 'Endurance', total: 7, trained: true, racialBonus: 0 },
    ]),
    powersByUsage: r({
      'At-Will': [
        { id: 'p1', internalId: 'ID_FMP_POWER_992', name: 'Cleave', usage: 'At-Will', level: 1 },
        { id: 'p2', internalId: 'ID_FMP_POWER_997', name: 'Reaping Strike', usage: 'At-Will', level: 1 },
      ],
      Encounter: [{ id: 'p3', internalId: 'ID_FMP_POWER_1008', name: 'Steel Serpent Strike', usage: 'Encounter', level: 1 }],
      Daily: [{ id: 'p4', internalId: 'ID_FMP_POWER_1524', name: 'Brute Strike', usage: 'Daily', level: 1 }],
    }),
    feats: r({ items: [{ name: 'Toughness', id: 'f1', internalId: 'ID_FMP_FEAT_171' }] }),
    racialTraits: r({ label: 'Racial Traits', items: [{ name: 'Bonus Feat', internalId: 'ID_FMP_RACIAL_TRAIT_29' }] }),
    classFeatures: r({ label: 'Class Features', items: [{ name: 'Combat Challenge', internalId: 'ID_FMP_CLASS_FEATURE_54' }] }),
    paragonPath: r({ label: 'Paragon Path', items: [] }),
    epicDestiny: r({ label: 'Epic Destiny', items: [] }),
    raceAbilityBonuses: r(['Strength']),
    abilityIncreases: r([]),
    classBuild: r(null),
    equipment: r([{ name: 'Longsword', baseName: 'Longsword', internalId: 'ID_FMP_WEAPON_19', quantity: 1, equipped: true, equippedAsWeapon: true, isWeapon: true }]),
    passivePerception: r(11),
    passiveInsight: r(11),
    rituals: r([]),
    ...overrides,
  } as unknown as Parameters<typeof exportDnd4eXml>[0];
}

function levelTree(xml: string) {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  // <Details> has a <Level> of its own (the number); the construction tree is the <Level> that sits
  // directly under <D20Character>.
  const levels = Array.from(doc.documentElement!.childNodes)
    .filter((n): n is Element => n.nodeType === 1 && (n as Element).tagName === 'Level');
  assert.ok(levels.length > 0, 'the save has a <Level> block');
  return levels;
}
const kids = (el: Element, type?: string): Element[] =>
  Array.from(el.childNodes)
    .filter((n): n is Element => n.nodeType === 1 && (n as Element).tagName === 'RulesElement')
    .filter(e => type === undefined || e.getAttribute('type') === type);
const named = (els: Element[]): string[] => els.map(e => e.getAttribute('name') ?? '');

test('Level 1 carries CB\'s DetailsRules and Expansion1..5 scaffolding beside Level1Rules', () => {
  // Deleting exactly these six from a CB-authored save makes the builder drop the whole tree.
  const [level1] = levelTree(exportDnd4eXml(fighter()));
  const root = kids(level1)[0];
  const scaffolding = named(kids(root, 'Level1Rules'));
  assert.deepEqual(scaffolding, ['Level1Rules', 'DetailsRules', 'Expansion1', 'Expansion2', 'Expansion3', 'Expansion4', 'Expansion5']);
  // …and they come before the Race, the way CB writes them.
  const order = named(kids(root));
  assert.ok(order.indexOf('Expansion5') < order.indexOf('Human'), `scaffolding must precede the race: ${order.join(', ')}`);
});

test('the at-will powers and the trained skills hang off the <Class> element, at-wills first', () => {
  const [level1] = levelTree(exportDnd4eXml(fighter()));
  const root = kids(level1)[0];
  const cls = kids(root).find(e => e.getAttribute('type') === 'Class');
  assert.ok(cls, 'the Class element is a child of the Level element');
  // '' is the Build slot: CB fills a class's children BY POSITION, and with no slot there the first
  // Skill Training slid into it and was discarded (0.8.315 measured it: Athletics went missing).
  assert.deepEqual(named(kids(cls!)), ['Fighter', 'Cleave', 'Reaping Strike', '', 'Athletics', 'Endurance']);
  assert.equal(kids(cls!)[0].getAttribute('type'), 'Grants', 'Grants stays first');
  assert.equal(kids(cls!)[3].getAttribute('type'), '', 'the unmade Build choice is an empty placeholder');
});

test('a known class build fills the Build slot instead of the placeholder', () => {
  const sheet = fighter({ classBuild: r({ name: 'Guardian Fighter', id: 'ID_FMP_BUILD_4' }) });
  const [level1] = levelTree(exportDnd4eXml(sheet));
  const cls = kids(kids(level1)[0]).find(e => e.getAttribute('type') === 'Class')!;
  const slot = kids(cls)[3];
  assert.equal(slot.getAttribute('name'), 'Guardian Fighter');
  assert.equal(slot.getAttribute('type'), 'Build');
  assert.equal(slot.getAttribute('internal-id'), 'ID_FMP_BUILD_4');
});

test('every <Level> ends with the empty placeholder child CB writes — none is self-closing', () => {
  // A level that gained nothing still has that one child. A level-11 export whose levels 6 and 10 came
  // out childless was refused outright: the builder went back to the Load screen, no dialog, no log.
  const sheet = fighter({
    identity: r({
      name: 'Eleven', level: 11, race: 'Human', class: 'Fighter', size: 'Medium', languages: ['Common'],
      alignment: null, background: null, theme: null, deity: null,
      raceInternalId: 'ID_FMP_RACE_7', classInternalId: 'ID_FMP_CLASS_3', paragonPath: null, epicDestiny: null,
    }),
  });
  const levels = levelTree(exportDnd4eXml(sheet));
  assert.equal(levels.length, 11);
  for (const lv of levels) {
    const children = kids(kids(lv)[0]);
    const last = children[children.length - 1];
    assert.equal(last.getAttribute('name'), '', `level ${kids(lv)[0].getAttribute('name')} has no placeholder`);
    assert.equal(last.getAttribute('type'), '');
  }
});

test('Heroic sits in Level1Rules and the later tiers are gained at 11 and 21', () => {
  // Writing "Paragon" into Level1Rules told CB the character had been paragon since level 1.
  const l1 = levelTree(exportDnd4eXml(fighter()));
  assert.match(exportDnd4eXml(fighter()), /name="Heroic" type="Tier"/);
  assert.equal(l1.length, 1);
  const sheet = fighter({
    identity: r({
      name: 'Eleven', level: 11, race: 'Human', class: 'Fighter', size: 'Medium', languages: ['Common'],
      alignment: null, background: null, theme: null, deity: null,
      raceInternalId: 'ID_FMP_RACE_7', classInternalId: 'ID_FMP_CLASS_3', paragonPath: null, epicDestiny: null,
    }),
  });
  const xml = exportDnd4eXml(sheet);
  const levels = levelTree(xml);
  assert.ok(named(kids(kids(levels[0])[0])).includes('Level1Rules'));
  assert.match(xml, /name="Heroic" type="Tier"/, 'level 1 is still heroic');
  assert.deepEqual(named(kids(kids(levels[10])[0], 'Tier')), ['Paragon']);
});

test('the level-1 encounter and daily powers, and the feats, stay OUT of the class element', () => {
  const [level1] = levelTree(exportDnd4eXml(fighter()));
  const root = kids(level1)[0];
  const atLevel = named(kids(root));
  assert.ok(atLevel.includes('Steel Serpent Strike'), `encounter power belongs at Level level: ${atLevel.join(', ')}`);
  assert.ok(atLevel.includes('Brute Strike'), 'daily power belongs at Level level');
  assert.ok(atLevel.includes('Toughness'), 'feats belong at Level level');
  const cls = kids(root).find(e => e.getAttribute('type') === 'Class')!;
  assert.deepEqual(named(kids(cls)).filter(n => ['Steel Serpent Strike', 'Brute Strike', 'Toughness'].includes(n)), []);
});

test('the race carries the ability it raised, so the racial bonus comes back', () => {
  // Human is "+2 to one ability of your choice": with no Race Ability Bonus element the builder has
  // nothing to re-apply and the score loads two low.
  const [level1] = levelTree(exportDnd4eXml(fighter()));
  const root = kids(level1)[0];
  const race = kids(root).find(e => e.getAttribute('type') === 'Race')!;
  const bonuses = kids(race, 'Race Ability Bonus');
  assert.deepEqual(named(bonuses), ['Strength']);
  assert.equal(bonuses[0].getAttribute('internal-id'), 'ID_INTERNAL_RACE_ABILITY_BONUS_STRENGTH');
});

test('with no class on the sheet the trained skills are not lost — they stay Level children', () => {
  const sheet = fighter();
  (sheet as unknown as { identity: { value: Record<string, unknown> } }).identity.value.class = null;
  const [level1] = levelTree(exportDnd4eXml(sheet));
  const root = kids(level1)[0];
  assert.deepEqual(named(kids(root, 'Skill Training')), ['Athletics', 'Endurance']);
});

test('powers earned above level 1 still sit at the level they were earned', () => {
  const sheet = fighter({
    identity: r({
      name: 'Higher', level: 3, race: 'Human', class: 'Fighter', size: 'Medium', languages: ['Common'],
      alignment: null, background: null, theme: null, deity: null,
      raceInternalId: 'ID_FMP_RACE_7', classInternalId: 'ID_FMP_CLASS_3', paragonPath: null, epicDestiny: null,
    }),
    powersByUsage: r({
      'At-Will': [{ id: 'p1', internalId: 'ID_FMP_POWER_992', name: 'Cleave', usage: 'At-Will', level: 1 }],
      Encounter: [{ id: 'p5', internalId: 'ID_FMP_POWER_1015', name: 'Passing Attack', usage: 'Encounter', level: 3 }],
    }),
  });
  const levels = levelTree(exportDnd4eXml(sheet));
  assert.equal(levels.length, 3);
  const third = kids(levels[2])[0];
  assert.ok(named(kids(third)).includes('Passing Attack'), 'a level-3 power belongs to <Level> 3');
});

// ── The blockers from the 0.8.315 review ──────────────────────────────────────

/** A level-11 character built the way the app builds one: the picks are declared, and `racial` on
 *  every ability is just total-minus-base. */
function eleven(overrides: Record<string, unknown> = {}) {
  return fighter({
    identity: r({
      name: 'Eleven', level: 11, race: 'Human', class: 'Fighter', size: 'Medium', languages: ['Common'],
      alignment: null, background: null, theme: null, deity: null,
      raceInternalId: 'ID_FMP_RACE_7', classInternalId: 'ID_FMP_CLASS_3',
      paragonPath: 'Kensei', paragonPathInternalId: 'ID_FMP_PARAGON_PATH_21', epicDestiny: null,
    }),
    // Str 16 +2 race +1 at 4 +1 at 8 +1 tier = 21; the rest only gain the tier bump.
    abilities: r([
      ability('Strength', 'Str', 16, 21, 5), ability('Constitution', 'Con', 14, 17, 3),
      ability('Dexterity', 'Dex', 13, 14, 2), ability('Intelligence', 'Int', 10, 11, 0),
      ability('Wisdom', 'Wis', 12, 13, 1), ability('Charisma', 'Cha', 8, 9, -1),
    ]),
    raceAbilityBonuses: r(['Strength']),
    abilityIncreases: r([
      { level: 4, name: 'Strength' }, { level: 4, name: 'Constitution' },
      { level: 8, name: 'Strength' }, { level: 8, name: 'Constitution' },
    ]),
    ...overrides,
  });
}

test('a paragon character gets ONE Race Ability Bonus, not one per raised score', () => {
  // SheetAbility.racial is the whole gap between base and total, so "racial > 0" is true for every
  // ability of an 11th-level character — and each of those elements is a hard +2 inside CB. The
  // export used to derive them that way and gave a paragon Human six racial bonuses.
  const levels = levelTree(exportDnd4eXml(eleven()));
  assert.equal(levels.length, 11);
  const race = kids(kids(levels[0])[0]).find(e => e.getAttribute('type') === 'Race')!;
  assert.deepEqual(named(kids(race, 'Race Ability Bonus')), ['Strength']);
});

test('the ability increases are the picks, at the levels they were taken', () => {
  const levels = levelTree(exportDnd4eXml(eleven()));
  const at = (n: number) => named(kids(kids(levels[n - 1])[0], 'Ability Increase (Level ' + n + ')')).sort();
  assert.deepEqual(at(4), ['Constitution', 'Strength']);
  assert.deepEqual(at(8), ['Constitution', 'Strength']);
  // And none at all when the character took none — the old reconstruction always produced zero here,
  // which is why the real client never wrote a single one.
  assert.doesNotMatch(exportDnd4eXml(eleven({ abilityIncreases: r([]) })), /Ability Increase/);
});

test('the paragon path carries the compendium url CB resolves it by', () => {
  const xml = exportDnd4eXml(eleven());
  assert.match(xml, /type="Paragon Path" internal-id="ID_FMP_PARAGON_PATH_21" url="[^"]*paragonpath\.aspx\?id=21"/);
});

test("only the CLASS's own picks go under <Class>", () => {
  // A Human's bonus at-will and a race- or background-granted training are not class slots; feeding
  // them to the class pushes a real pick out of position, which is how a trained skill went missing.
  const sheet = fighter({
    powersByUsage: r({
      'At-Will': [
        { id: 'p1', internalId: 'ID_FMP_POWER_992', name: 'Cleave', usage: 'At-Will', level: 1, className: 'Fighter' },
        { id: 'p2', internalId: 'ID_FMP_POWER_997', name: 'Reaping Strike', usage: 'At-Will', level: 1, className: 'Fighter' },
        { id: 'p3', internalId: 'ID_FMP_POWER_1758', name: 'Sure Strike', usage: 'At-Will', level: 1, className: 'Human' },
      ],
    }),
    skills: r([
      { name: 'Athletics', total: 9, trained: true, autoTrained: false, racialBonus: 0 },
      { name: 'Endurance', total: 7, trained: true, autoTrained: false, racialBonus: 0 },
      { name: 'Intimidate', total: 5, trained: true, autoTrained: false, racialBonus: 0 },
      { name: 'Streetwise', total: 5, trained: true, autoTrained: true, racialBonus: 0 },
    ]),
  });
  const [level1] = levelTree(exportDnd4eXml(sheet));
  const root = kids(level1)[0];
  const cls = kids(root).find(e => e.getAttribute('type') === 'Class')!;
  assert.deepEqual(named(kids(cls)), ['Fighter', 'Cleave', 'Reaping Strike', '', 'Athletics', 'Endurance', 'Intimidate']);
  const atLevel = named(kids(root));
  assert.ok(atLevel.includes('Streetwise'), 'a granted training stays at Level level: ' + atLevel.join(', '));
  assert.ok(!named(kids(cls)).includes('Sure Strike'), 'the racial bonus at-will is not a class slot');
});

test('the empty choice slots never reach the RulesElementTally', () => {
  // Our own importer would file a nameless, typeless row under skippedTypes.
  const xml = exportDnd4eXml(eleven());
  const tally = xml.slice(xml.indexOf('<RulesElementTally>'), xml.indexOf('</RulesElementTally>'));
  assert.doesNotMatch(tally, /name="" type=""/);
  assert.match(xml, /name="" type=""/, 'they are still in the Level tree, where CB wants them');
});

test('a hyphenated race gets the grants id CB has, and an off-list size gets no id at all', () => {
  const xml = exportDnd4eXml(fighter({
    identity: r({
      name: 'Kreen', level: 1, race: 'Thri-kreen', class: 'Fighter', size: 'Large', languages: [],
      alignment: null, background: null, theme: null, deity: null,
      raceInternalId: 'ID_FMP_RACE_1000', classInternalId: 'ID_FMP_CLASS_3', paragonPath: null, epicDestiny: null,
    }),
  }));
  assert.match(xml, /internal-id="ID_INTERNAL_GRANTS_THRI_KREEN"/);
  assert.match(xml, /<RulesElement name="Large" type="Size" charelem=/, 'no invented ID_INTERNAL_SIZE_LARGE');
});

// ── The same predicates, against the save the builder itself wrote ────────────
// CB_Gold_L1_Human_Fighter.dnd4e is 91 KB of ground truth, produced by the offline builder's own
// Auto Build and Save. If a rule above is wrong ABOUT CB, this is where it shows up — rather than in
// a screenshot nobody re-takes.
test('the golden CB-authored save satisfies every structural rule we assert about ourselves', () => {
  const gold = readFileSync(fileURLToPath(new URL('../parity/files/CB_Gold_L1_Human_Fighter.dnd4e', import.meta.url)), 'utf8');
  const [level1] = levelTree(gold);
  const root = kids(level1)[0];

  assert.deepEqual(named(kids(root, 'Level1Rules')),
    ['Level1Rules', 'DetailsRules', 'Expansion1', 'Expansion2', 'Expansion3', 'Expansion4', 'Expansion5'],
    'scaffolding, in order');
  const order = named(kids(root));
  assert.ok(order.indexOf('Expansion5') < order.indexOf('Human'), 'scaffolding precedes the race');

  const cls = kids(root).find(e => e.getAttribute('type') === 'Class')!;
  const clsKids = kids(cls);
  assert.equal(clsKids[0].getAttribute('type'), 'Grants', 'Grants first');
  assert.equal(clsKids[1].getAttribute('type'), 'Power', 'then the at-wills');
  assert.equal(clsKids[2].getAttribute('type'), 'Power');
  assert.equal(clsKids[3].getAttribute('type'), 'Build', 'then the Build slot — the one we kept losing a skill into');
  assert.deepEqual([...new Set(clsKids.slice(4).map(e => e.getAttribute('type')))], ['Skill Training'], 'then the trainings');

  const last = kids(root)[kids(root).length - 1];
  assert.equal(last.getAttribute('name'), '', 'every Level ends with the empty placeholder');
  assert.equal(last.getAttribute('type'), '');

  assert.match(gold, /<D20CampaignSetting name="" >/, 'and it does carry an empty campaign setting');
  const race = kids(root).find(e => e.getAttribute('type') === 'Race')!;
  assert.deepEqual(named(kids(race, 'Race Ability Bonus')), ['Strength'], 'exactly one, for a Human');
});
