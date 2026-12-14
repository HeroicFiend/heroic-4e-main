/**
 * 0.8.318 — the .dnd4e items owed since 0.8.317.
 *
 * (a) Every <Level N> the offline Character Builder writes has one child per rule of its Level element
 *     (ID_INTERNAL_LEVEL_N) — each grant, each select slot, each replace — in rule order, an empty placeholder for
 *     whatever is unmade: level 3 is the encounter select then the retrain; level 13 the encounter SWAP then the
 *     retrain; level 1 the race, class, feat, encounter, daily and deity. The export now lays each level out from
 *     those rules (our odd levels had one child where the builder writes two, a missing feat shifted a level's power
 *     into the feat slot, and the deity sat in the feat slot at level 1). A power a character swapped at 13/15/17/…
 *     or retrained stays in the tree where it was taken, and the new power names it (`replaces=`); an import keeps
 *     that history, and the export writes it back.
 * (b) A grant's `requires` can name an element ("Sun Domain"): the Sun-domain warpriest's Level 3 Sun Domain
 *     Encounter Power now carries its power, as the builder's own save does.
 * (c) An official-pack save names features ours files under a community id; a name ours qualifies with the class
 *     ("Level 17 Aspect of the Wild (Hunter)" for the pack's "Level 17 Aspect of the Wild") now maps too.
 *
 * Tree ground truth: tests/parity/files (seven CB-authored saves and six real ones). The Level rules are the golden
 * corpus's scaffolding (tests/data/scaffolding.json), which match the Character Builder's own data at every level.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DOMParser } from '@xmldom/xmldom';
import {
  grantRequirementMet, layoutElement, layoutLines, levelSlots, powerSelectUsage, requiresApplies, type BundleEntry, type LayoutInput,
} from '../../packages/client/src/export/dnd4eLayout.ts';
import { exportDnd4eXml, type ExportLayout } from '../../packages/client/src/export/exportDnd4eXml.ts';
import { loadExportLayout } from '../../packages/client/src/export/exportLayout.ts';
import { parseDnd4eFile, remapUnknownIds } from '../../packages/client/src/utils/importDnd4e.ts';
import { needsFiles } from './helpers/needs-files.ts';

(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;
const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const scaffolding = JSON.parse(readFileSync(here('../data/scaffolding.json'), 'utf8')).entries as BundleEntry[];
const LEVELS = new Map(scaffolding.filter(e => /^ID_INTERNAL_LEVEL_\d+$/.test(e.internalId)).map(e => [e.internalId, e]));
const level = (n: number) => LEVELS.get(`ID_INTERNAL_LEVEL_${n}`)!;
const FILES = here('../parity/files');

function saveLevels(xml: string): Element[] {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  return Array.from(doc.documentElement!.childNodes)
    .filter((n): n is Element => n.nodeType === 1 && (n as Element).tagName === 'Level')
    .map(l => Array.from(l.childNodes).find((n): n is Element => n.nodeType === 1 && (n as Element).tagName === 'RulesElement')!)
    .filter(Boolean);
}
const kids = (el: Element): Element[] =>
  Array.from(el.childNodes).filter((n): n is Element => n.nodeType === 1 && (n as Element).tagName === 'RulesElement');
/** `type:name` per child ("(ph)" for a placeholder), Level1Rules scaffolding left out; `[r]` marks `replaces=`. */
const line = (el: Element) => kids(el).filter(c => c.getAttribute('type') !== 'Level1Rules')
  .map(c => (c.getAttribute('type') || c.getAttribute('name') ? `${c.getAttribute('type')}:${c.getAttribute('name')}` : '(ph)') + (c.getAttribute('replaces') ? '[r]' : ''));

// ── (a) the Level element's rules ───────────────────────────────────────────

describe('(a) a <Level> has one child per rule of its Level element', () => {
  it('reads the builder\'s own saves exactly: every level of every save in the corpus', () => {
    for (const f of readdirSync(FILES).filter(x => x.endsWith('.dnd4e'))) {
      for (const lv of saveLevels(readFileSync(`${FILES}/${f}`, 'utf8'))) {
        const slots = levelSlots(LEVELS.get(lv.getAttribute('internal-id')!)!, () => true);
        assert.equal(kids(lv).length, slots.length, `${f} level ${lv.getAttribute('name')}`);
      }
    }
  });

  it('names each slot: the level-1 selects, a select gated off, a swap, the retrain', () => {
    const shape = (n: number, met: (r: string) => boolean = () => true) => levelSlots(level(n), met)
      .map(s => s.kind === 'grant' ? `grant:${s.type}` : s.kind === 'select' ? `${s.type}${s.applies ? '' : '(off)'}` : s.kind === 'swap' ? `swap:${s.usage}` : 'retrain');
    assert.deepEqual(shape(1).slice(7), ['Race', 'Class', 'Feat', 'Power', 'Power', 'Deity']);
    assert.deepEqual(shape(3), ['Power', 'retrain']);
    assert.deepEqual(shape(3, r => r !== '!No Level 3 Encounter Power'), ['Power(off)', 'retrain'], 'an Essentials class: still a slot, written empty');
    assert.deepEqual(shape(4), ['Feat', 'Ability Increase (Level 4)', 'Ability Increase (Level 4)', 'retrain']);
    assert.deepEqual(shape(11), ['grant:Tier', 'Feat', 'Paragon Path', 'retrain']);
    assert.deepEqual(shape(13), ['swap:encounter', 'retrain']);
    assert.deepEqual(shape(15), ['swap:daily', 'retrain']);
    assert.equal(powerSelectUsage('$$CLASS,utility,22'), 'utility');
    assert.equal(powerSelectUsage('ID_FMP_CLASS_FEATURE_2870'), null);
  });
});

const r = <T>(v: T) => ({ value: v });
const ability = (name: string, key: string, base: number, total: number, mod: number) => ({ name, key, base, racial: total - base, boost: 0, total, mod });
type Pw = { name: string; internalId: string; usage: string; level: number | null; slotLevel?: number | null };
/** A Human Fighter at `lvl`, as useSheetData hands it to the exporter. */
function sheet(opts: { lvl: number; feats: string[]; powers: Pw[]; increases?: Array<{ level: number; name: string }>; deity?: string | null }) {
  const byUsage: Record<string, unknown[]> = { 'At-Will': [], Encounter: [], Daily: [], Utility: [] };
  for (const p of opts.powers) byUsage[p.usage].push({ id: p.internalId, internalId: p.internalId, name: p.name, usage: p.usage, level: p.level, slotLevel: p.slotLevel ?? null, className: 'Fighter' });
  return {
    identity: r({
      name: 'Levels', level: opts.lvl, alignment: null, race: 'Human', class: 'Fighter', size: 'Medium', languages: ['Common'],
      background: null, theme: null, deity: opts.deity ?? null, raceInternalId: 'ID_FMP_RACE_7', classInternalId: 'ID_FMP_CLASS_3',
      paragonPath: null, epicDestiny: null,
    }),
    combat: r({ hp: 40, bloodied: 20, surgeValue: 10, surges: 11, ac: 18, fort: 15, ref: 13, will: 12, initiative: 1, speed: 5 }),
    abilities: r([
      ability('Strength', 'Str', 16, 18, 4), ability('Constitution', 'Con', 14, 14, 2), ability('Dexterity', 'Dex', 13, 13, 1),
      ability('Intelligence', 'Int', 10, 10, 0), ability('Wisdom', 'Wis', 12, 12, 1), ability('Charisma', 'Cha', 8, 8, -1),
    ]),
    skills: r([{ name: 'Athletics', total: 9, trained: true, racialBonus: 0 }]),
    powersByUsage: r(byUsage),
    feats: r({ items: opts.feats.map((f, i) => ({ name: f, id: `f${i}`, internalId: `ID_FMP_FEAT_${900 + i}` })) }),
    racialTraits: r({ label: 'Racial Traits', items: [] }), classFeatures: r({ label: 'Class Features', items: [] }),
    paragonPath: r({ label: 'Paragon Path', items: [] }), epicDestiny: r({ label: 'Epic Destiny', items: [] }),
    raceAbilityBonuses: r(['Strength']), abilityIncreases: r(opts.increases ?? []), classBuild: r(null),
    equipment: r([]), passivePerception: r(11), passiveInsight: r(11), rituals: r([]),
  } as unknown as Parameters<typeof exportDnd4eXml>[0];
}
/** The Level elements as the export's layout carries them (export/exportLayout.ts adds them). */
function levelLayout(extra: Partial<ExportLayout> = {}): ExportLayout {
  return { entries: new Map(LEVELS), choices: {}, nameOf: () => undefined, ...extra };
}
const levelLines = (xml: string) => saveLevels(xml).map(line);

describe('(a) the export lays each level out from those rules', () => {
  const powers: Pw[] = [
    { name: 'Cleave', internalId: 'ID_FMP_POWER_992', usage: 'At-Will', level: 1 },
    { name: 'Steel Serpent Strike', internalId: 'ID_FMP_POWER_1008', usage: 'Encounter', level: 1, slotLevel: 1 },
    { name: 'Brute Strike', internalId: 'ID_FMP_POWER_1524', usage: 'Daily', level: 1, slotLevel: 1 },
    { name: 'Boundless Endurance', internalId: 'ID_FMP_POWER_1560', usage: 'Utility', level: 2, slotLevel: 2 },
    { name: 'Rain of Steel', internalId: 'ID_FMP_POWER_1586', usage: 'Daily', level: 5, slotLevel: 5 },
  ];
  const increases = [{ level: 4, name: 'Strength' }, { level: 4, name: 'Constitution' }];

  it('a level-5 fighter: the builder\'s own shapes, the odd levels included', () => {
    const lines = levelLines(exportDnd4eXml(sheet({ lvl: 5, feats: ['Toughness', 'Weapon Focus', 'Power Attack'], powers, increases }), levelLayout()));
    assert.deepEqual(lines, [
      ['Race:Human', 'Class:Fighter', 'Feat:Toughness', 'Power:Steel Serpent Strike', 'Power:Brute Strike', '(ph)'],
      ['Feat:Weapon Focus', 'Power:Boundless Endurance', '(ph)'],
      ['(ph)', '(ph)'],
      ['Feat:Power Attack', 'Ability Increase (Level 4):Strength', 'Ability Increase (Level 4):Constitution', '(ph)'],
      ['Power:Rain of Steel', '(ph)'],
    ]);
    // Without the Level rules in hand: the shape before 0.8.318 (level 3 has the one trailing placeholder).
    const legacy = levelLines(exportDnd4eXml(sheet({ lvl: 5, feats: ['Toughness', 'Weapon Focus', 'Power Attack'], powers, increases })));
    assert.deepEqual(legacy[2], ['(ph)']);
  });

  it('a feat the character has not taken is an empty feat slot — the utility power stays in its own slot', () => {
    const lines = levelLines(exportDnd4eXml(sheet({ lvl: 4, feats: ['Toughness'], powers: powers.slice(0, 4) }), levelLayout()));
    assert.deepEqual(lines[1], ['(ph)', 'Power:Boundless Endurance', '(ph)'], 'was [Power, (ph)]: the power in the feat slot');
    assert.deepEqual(lines[3], ['(ph)', '(ph)', '(ph)', '(ph)']);
  });

  it('the deity is level 1\'s last child, after the feat and the powers', () => {
    const lines = levelLines(exportDnd4eXml(sheet({ lvl: 1, feats: ['Toughness'], powers: powers.slice(0, 3), deity: 'Kord' }), levelLayout()));
    assert.deepEqual(lines[0], ['Race:Human', 'Class:Fighter', 'Feat:Toughness', 'Power:Steel Serpent Strike', 'Power:Brute Strike', 'Deity:Kord']);
  });

  it('a select the character\'s own element switches off is written empty (an Essentials class\'s level-3 encounter)', () => {
    const lines = levelLines(exportDnd4eXml(sheet({ lvl: 3, feats: ['Toughness', 'Weapon Focus'], powers: powers.slice(0, 4) }),
      levelLayout({ names: ['Fighter', 'No Level 3 Encounter Power'] })));
    assert.deepEqual(lines[2], ['(ph)', '(ph)']);
  });

  it('a level-1 power picked in the level-3 slot fills level 3 when level 1\'s select is taken', () => {
    const lines = levelLines(exportDnd4eXml(sheet({ lvl: 3, feats: ['Toughness', 'Weapon Focus'], powers: [...powers.slice(0, 4),
      { name: 'Passing Attack', internalId: 'ID_FMP_POWER_1015', usage: 'Encounter', level: 1, slotLevel: 3 }] }), levelLayout()));
    assert.deepEqual(lines[2], ['Power:Passing Attack', '(ph)']);
  });
});

describe('(a) a swapped or retrained power stays where it was taken, and the new power names it', () => {
  const witch = readFileSync(`${FILES}/CB_Gold_L25_Witch.dnd4e`, 'utf8');
  const kaeltor = () => readFileSync(`${FILES}/kaeltor12.dnd4e`, 'utf8');

  it('the import reads each swap and each retrain off the construction tree', needsFiles('tests/parity/files/kaeltor12.dnd4e'), () => {
    const swaps = parseDnd4eFile(witch).powerSwaps ?? [];
    assert.deepEqual(swaps.map(s => `${s.name}@${s.level} replaces ${s.replacedName}@${s.replacedLevel}`), [
      'Enervation@15 replaces Ray of Fatigue@1',
      'Horrific Shadow@17 replaces Cordon of Bones@3',
      'Landslide@19 replaces Bigby\'s Icy Grasp@5',
      'Vampiric Strike@23 replaces Ghoul Strike@7',
      'Dooming Darkness@25 replaces Mirage Arcana@9',
    ]);
    assert.deepEqual((parseDnd4eFile(kaeltor()).powerSwaps ?? []).map(s => `${s.name}@${s.level} replaces ${s.replacedName}@${s.replacedLevel}`),
      ['Flying Steel@7 replaces Excruciating Shot@5'], 'a retrain at 7');
  });

  const known = (id: string) => (id.startsWith('ID_FMP_') ? 'known' : undefined);
  const base: Pw[] = [
    { name: 'Cleave', internalId: 'ID_FMP_POWER_992', usage: 'At-Will', level: 1 },
    { name: 'Steel Serpent Strike', internalId: 'ID_FMP_POWER_1008', usage: 'Encounter', level: 1, slotLevel: 1 },
    { name: 'Brute Strike', internalId: 'ID_FMP_POWER_1524', usage: 'Daily', level: 1, slotLevel: 1 },
  ];

  it('a swap at 13: the replaced power back at 3 (never in the tally), the new one at 13 naming it', () => {
    const powers: Pw[] = [...base, { name: 'Dizzying Blow', internalId: 'ID_FMP_POWER_2013', usage: 'Encounter', level: 13, slotLevel: 13 }];
    const xml = exportDnd4eXml(sheet({ lvl: 13, feats: [], powers }), levelLayout({
      nameOf: known,
      swaps: [{ level: 13, internalId: 'ID_FMP_POWER_2013', replacedInternalId: 'ID_FMP_POWER_1015', replacedName: 'Passing Attack', replacedLevel: 3 }],
    }));
    const lines = levelLines(xml);
    assert.deepEqual(lines[2], ['Power:Passing Attack', '(ph)']);
    assert.deepEqual(lines[12], ['Power:Dizzying Blow[r]', '(ph)']);
    const replacedCe = /name="Passing Attack" type="Power"[^>]*charelem="(\d+)"/.exec(xml)![1];
    assert.match(xml, new RegExp(`name="Dizzying Blow"[^>]*charelem="\\d+" replaces="${replacedCe}"`));
    const tally = xml.slice(xml.indexOf('<RulesElementTally>'), xml.indexOf('</RulesElementTally>'));
    assert.doesNotMatch(tally, /Passing Attack/, 'the replaced power is the character\'s no longer');
    assert.match(tally, /name="Dizzying Blow"[^>]*replaces=/);
  });

  it('a retrain at 7: the new power leaves the slot it fills here for level 7\'s retrain slot', () => {
    const powers: Pw[] = [...base,
      { name: 'Rain of Steel', internalId: 'ID_FMP_POWER_1586', usage: 'Daily', level: 5, slotLevel: 5 },
      { name: 'Sweeping Blow', internalId: 'ID_FMP_POWER_1602', usage: 'Encounter', level: 7, slotLevel: 7 }];
    const lines = levelLines(exportDnd4eXml(sheet({ lvl: 7, feats: [], powers }), levelLayout({
      nameOf: known,
      swaps: [{ level: 7, internalId: 'ID_FMP_POWER_1586', replacedInternalId: 'ID_FMP_POWER_1590', replacedName: 'Crack the Shell', replacedLevel: 5 }],
    })));
    assert.deepEqual(lines[4], ['Power:Crack the Shell', '(ph)']);
    assert.deepEqual(lines[6], ['Power:Sweeping Blow', 'Power:Rain of Steel[r]']);
  });

  it('a replaced power our data does not know is never written — the new power stays, naming nothing', () => {
    const powers: Pw[] = [...base, { name: 'Dizzying Blow', internalId: 'ID_FMP_POWER_2013', usage: 'Encounter', level: 13, slotLevel: 13 }];
    const xml = exportDnd4eXml(sheet({ lvl: 13, feats: [], powers }), levelLayout({
      nameOf: known,
      swaps: [{ level: 13, internalId: 'ID_FMP_POWER_2013', replacedInternalId: 'ID_INTERNAL_POWER_SWAP_DAILY_FOR_POISON_RECIPE', replacedName: 'Swap Daily For Poison Recipe', replacedLevel: 3 }],
    }));
    assert.deepEqual(levelLines(xml)[2], ['(ph)', '(ph)']);
    assert.doesNotMatch(xml, /replaces=|POISON_RECIPE/);
  });

  it('a history the character no longer matches (the new power changed since) is left out', () => {
    const powers: Pw[] = [...base, { name: 'Anvil of Doom', internalId: 'ID_FMP_POWER_2014', usage: 'Encounter', level: 13, slotLevel: 13 }];
    const xml = exportDnd4eXml(sheet({ lvl: 13, feats: [], powers }), levelLayout({
      nameOf: known,
      swaps: [{ level: 13, internalId: 'ID_FMP_POWER_2013', replacedInternalId: 'ID_FMP_POWER_1015', replacedName: 'Passing Attack', replacedLevel: 3 }],
    }));
    assert.doesNotMatch(xml, /Passing Attack|replaces=/);
  });
});

describe('export/exportLayout.ts: what the export lays the tree out from', () => {
  it('asks for the character\'s Level elements and hands over its names, ids and swaps', async () => {
    const asked: string[][] = [];
    const layout = await loadExportLayout({
      store: {
        level: 3, resolvedChoices: {}, nameMap: { ID_X: 'X' }, grantedNames: new Set(['Fighter', 'Sun Domain']), grantedIds: new Set(['ID_FMP_CLASS_3']),
        powerSwapHistory: [{ level: 13, internalId: 'ID_A', replacedInternalId: 'ID_B', replacedName: 'B', replacedLevel: 3 }],
      },
      sheet: { identity: { value: { classInternalId: 'ID_FMP_CLASS_3', level: 3 } }, feats: { value: { items: [] } } },
      getJson: async () => null,
      postJson: async (_p, body) => { asked.push((body as { ids: string[] }).ids); return { entries: [] }; },
    });
    const ids = asked.flat();
    assert.ok(['ID_INTERNAL_LEVEL_1', 'ID_INTERNAL_LEVEL_2', 'ID_INTERNAL_LEVEL_3'].every(id => ids.includes(id)));
    assert.ok(!ids.includes('ID_INTERNAL_LEVEL_4'));
    assert.deepEqual(layout?.names, ['Fighter', 'Sun Domain']);
    assert.deepEqual(layout?.ids, ['ID_FMP_CLASS_3']);
    assert.equal(layout?.swaps?.length, 1);
    assert.equal(layout?.nameOf('ID_X'), 'X');
  });
});

// ── (b) name-gated grants ────────────────────────────────────────────────────

describe('(b) a grant\'s requires can name an element', () => {
  const bundle = JSON.parse(readFileSync(here('../data/cb/warpriest-domain-bundle.json'), 'utf8')) as Record<string, BundleEntry>;
  const LEVEL_3_DOMAIN = 'ID_FMP_CLASS_FEATURE_3098';
  const SUN_DOMAIN = 'ID_FMP_TRAIT_PACKAGE_708';
  const input = (extra: Partial<LayoutInput>): LayoutInput => ({
    entries: new Map(Object.entries(bundle)), choices: {}, nameOf: id => bundle[id]?.name,
    atWills: [], chosenTrainings: [], feats: [], extraLanguages: [], raceAbilityBonuses: [], classBuild: null, className: 'Warpriest', ...extra,
  });
  const sunLines = (inp: LayoutInput) => layoutLines(layoutElement(LEVEL_3_DOMAIN, inp));

  it('the Sun-domain warpriest\'s Level 3 Sun Domain Encounter Power carries its power, the other domains bare (CB_Gold_L11_Warpriest)', () => {
    const lines = sunLines(input({ names: new Set(['warpriest', 'sun domain']) }));
    const i = lines.indexOf('Class Feature: Level 3 Sun Domain Encounter Power');
    assert.ok(i >= 0, lines.join('\n'));
    assert.match(lines[i + 1], /^\s+Power: /, 'its granted power nested under it');
    assert.ok(!lines.some(l => /Storm Domain Encounter Power/.test(l) && lines[lines.indexOf(l) + 1]?.startsWith('    ')), 'Storm stays bare');
    assert.equal(lines.filter(l => /^\s+Power: /.test(l)).length, 1, 'exactly one domain\'s power');
  });

  it('the chosen trait package\'s own name answers it when the store\'s names are not handed over', () => {
    const lines = sunLines(input({ choices: { 'Trait Package:ID_FMP_CLASS_FEATURE_2988': SUN_DOMAIN } }));
    assert.equal(lines.filter(l => /^\s+Power: /.test(l)).length, 1);
  });

  it('with neither, every domain\'s grant is written bare, as before', () => {
    assert.equal(sunLines(input({})).filter(l => /^\s+Power: /.test(l)).length, 0);
  });

  it('a feature granted above the character\'s level is written with no children (the level-11 warpriest\'s Level 13 Domain Encounter Power)', () => {
    const e = (internalId: string, name: string, rules: BundleEntry['rules'], elementType = 'Class Feature'): BundleEntry => ({ internalId, name, elementType, rules });
    const entries = [
      e('ID_HOLDER', 'Grants: Warpriest', [{ tag: 'grant', attrs: { name: 'ID_REACHED', type: 'Class Feature', Level: '3' } }, { tag: 'grant', attrs: { name: 'ID_LATER', type: 'Class Feature', Level: '13' } }], 'Grants'),
      e('ID_REACHED', 'Level 3 Domain Encounter Power', [{ tag: 'grant', attrs: { name: 'ID_P3', type: 'Power' } }, { tag: 'select', attrs: { type: 'Power', number: '1', Category: 'ID_REACHED' } }]),
      e('ID_LATER', 'Level 13 Domain Encounter Power', [{ tag: 'grant', attrs: { name: 'ID_P13', type: 'Power' } }, { tag: 'select', attrs: { type: 'Power', number: '1', Category: 'ID_LATER' } }]),
      e('ID_P3', 'Resurgent Sun', [], 'Power'), e('ID_P13', 'Awakening Sun', [], 'Power'),
    ];
    const base: LayoutInput = { entries: new Map(entries.map(x => [x.internalId, x])), choices: {}, nameOf: () => undefined, atWills: [], chosenTrainings: [], feats: [], extraLanguages: [], raceAbilityBonuses: [], classBuild: null };
    assert.deepEqual(layoutLines(layoutElement('ID_HOLDER', { ...base, level: 11 })), [
      'Class Feature: Level 3 Domain Encounter Power', '  Power: Resurgent Sun', '  (placeholder)',
      'Class Feature: Level 13 Domain Encounter Power',
    ]);
    // Without the level (a caller that does not say), everything is laid out, as before.
    assert.equal(layoutLines(layoutElement('ID_HOLDER', base)).length, 6);
  });

  it('the requires grammar: ids, names, the class, negation', () => {
    const inp = { choices: { 'Trait Package:X': SUN_DOMAIN }, className: 'Warpriest', names: new Set(['sun domain']), ids: new Set(['ID_GRANTED']) };
    assert.equal(grantRequirementMet('Sun Domain', inp), true);
    assert.equal(grantRequirementMet('Storm Domain', inp), false);
    assert.equal(grantRequirementMet('!Storm Domain', inp), true);
    assert.equal(grantRequirementMet(SUN_DOMAIN, inp), true);
    assert.equal(grantRequirementMet('ID_GRANTED', inp), true, 'an id the character was granted');
    assert.equal(grantRequirementMet('Warpriest|Cleric', inp), true);
    assert.equal(requiresApplies('!Binder|Hexblade', 'Warpriest', new Set(['sun domain'])), true);
    assert.equal(requiresApplies('Sun Domain', 'Warpriest', new Set(['sun domain'])), true);
    assert.equal(requiresApplies('Sun Domain', 'Warpriest'), false, 'no names: only the class answers');
  });
});

// ── (c) official-pack ids ────────────────────────────────────────────────────

describe('(c) an official-pack save\'s feature ids map to ours by name', () => {
  /** The live search results (heroic4e.com/api/search, 2026-09-24) for the names asked, and no bundle for any
   *  official-pack id — our data files these features under community ids. */
  const SEARCH: Record<string, Array<{ name: string; internalId: string }>> = {
    'Archery Style': [{ name: 'Archery Style', internalId: 'ID_DBB_CLASS_FEATURE_100010' }, { name: 'Close Combat Archery', internalId: 'ID_DBB_CLASS_FEATURE_100023' }],
    'Mountain Guide (Ranger)': [{ name: 'Druid Wilderness Knacks', internalId: 'ID_WOG_SENTINEL_CLASS_FEATURE_4' }],
    'Mountain Guide': [{ name: 'Mountain Guide', internalId: 'ID_WOG_SHARED_CLASS_FEATURE_KNACK_2' }],
    'Level 17 Aspect of the Wild': [
      { name: 'Level 17 Aspect of the Wild (Scout)', internalId: 'ID_DBB_CLASS_FEATURE_123443218' },
      { name: 'Level 17 Aspect of the Wild (Hunter)', internalId: 'ID_DBB_CLASS_FEATURE_10000030' },
      { name: 'Level 7 Aspect of the Wild (Scout)', internalId: 'ID_DBB_CLASS_FEATURE_123443217' },
    ],
  };
  async function withSearch<T>(run: () => Promise<T>): Promise<T> {
    const real = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = new URL(String(input), 'https://heroic4e.com');
      if (url.pathname === '/api/interpreter/entry-bundles') return new Response(JSON.stringify({ entries: [] }), { status: 200 });
      if (url.pathname === '/api/search') {
        const hits = SEARCH[url.searchParams.get('q') ?? ''] ?? [];
        return new Response(JSON.stringify({ items: hits.map(e => ({ entry: e })) }), { status: 200 });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    try { return await run(); } finally { globalThis.fetch = real; }
  }
  const choice = (internalId: string, name: string) => ({ type: 'Class Feature', internalId, name, parentType: 'Grants', parentInternalId: 'ID_INTERNAL_GRANTS_HUNTER', parentName: 'Hunter', index: 0 });

  it('exact names, a qualifier on the pack\'s side, and (0.8.318) a class qualifier on ours', async () => {
    const map = await withSearch(() => remapUnknownIds([
      choice('ID_FMP_CLASS_FEATURE_3322', 'Archery Style'),
      choice('ID_FMP_CLASS_FEATURE_3241', 'Mountain Guide (Ranger)'),
      choice('ID_FMP_CLASS_FEATURE_3351', 'Level 17 Aspect of the Wild'),
    ], ['Hunter', 'Ranger']));
    assert.equal(map.get('ID_FMP_CLASS_FEATURE_3322'), 'ID_DBB_CLASS_FEATURE_100010');
    assert.equal(map.get('ID_FMP_CLASS_FEATURE_3241'), 'ID_WOG_SHARED_CLASS_FEATURE_KNACK_2');
    assert.equal(map.get('ID_FMP_CLASS_FEATURE_3351'), 'ID_DBB_CLASS_FEATURE_10000030', 'the Hunter\'s, not the Scout\'s');
  });

  it('a class qualifier is taken only for one of the character\'s own classes, and only when it is the one match', async () => {
    const noClass = await withSearch(() => remapUnknownIds([choice('ID_FMP_CLASS_FEATURE_3351', 'Level 17 Aspect of the Wild')], []));
    assert.equal(noClass.has('ID_FMP_CLASS_FEATURE_3351'), false);
    const both = await withSearch(() => remapUnknownIds([choice('ID_FMP_CLASS_FEATURE_3351', 'Level 17 Aspect of the Wild')], ['Hunter', 'Scout']));
    assert.equal(both.has('ID_FMP_CLASS_FEATURE_3351'), false, 'two of the character\'s classes match: left as it is');
  });

  it('Hunter_1.dnd4e names every alias pair the parity run prints, and its classes', needsFiles('tests/parity/files/Hunter_1.dnd4e'), () => {
    const parsed = parseDnd4eFile(readFileSync(`${FILES}/Hunter_1.dnd4e`, 'utf8'));
    const named = new Set([...parsed.treeChoices, ...(parsed.grantsChildren ?? [])].flatMap(c => [c.internalId, c.parentInternalId]));
    for (const id of ['ID_FMP_CLASS_FEATURE_3322', 'ID_FMP_CLASS_FEATURE_3323', 'ID_FMP_CLASS_FEATURE_3238', 'ID_FMP_CLASS_FEATURE_3351']) {
      assert.ok(named.has(id), `${id} reaches remapUnknownIds`);
    }
    assert.deepEqual(parsed.elements.filter(e => e.type === 'Class' || e.type === 'CountsAsClass').map(e => e.name).sort(), ['Hunter', 'Ranger']);
  });
});
