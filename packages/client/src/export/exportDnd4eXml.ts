/**
 * Export character to .dnd4e XML — the WotC D&D Insider / offline Character Builder save shape.
 *
 * 0.8.314 (tracker 2YWfZzjscCgagEcKuMTU: "the .dnd4e export cannot be opened by the offline Character
 * Builder"). The reporter compared our file against a real CB save byte by byte. What we used to write was a
 * `<CharacterSheet>` and nothing else: no root `Version`/`legality`, no `charelem` or `legality` on any
 * RulesElement, no `<Level>` construction tree, our own uuids where CB writes `ID_FMP_*`, every item typed
 * `Gear`, trained skills valued 1 where CB writes 5, and a three-line `<Power>` where CB writes a whole block
 * with a `<Weapon>` per implement.
 *
 * This file now writes the shape the six real CB saves in tests/parity/files/ have — root attributes, the
 * `<Level>` tree, `charelem`/`legality`/`url` on every rules element, typed loot, CB's skill Stats, CB's power
 * block, the empty `<Companions>`/`<Journal>` and the `<textstring>` tail.
 *
 * 0.8.315: it has now been opened by the real thing — CBLoader + the Oct-2010 offline builder, driven through
 * UIAutomation. The 0.8.314 file loaded and the builder threw the whole `<Level>` tree away (name, scores and
 * inventory came back; race, class, feats, powers and trained skills did not). Two structural requirements,
 * each independently fatal, came out of bisecting a save the builder itself wrote: the `DetailsRules` and
 * `Expansion1..5` siblings beside `Level1Rules`, and the level-1 class picks (at-wills, then Skill Training)
 * nested INSIDE the `<Class>` element. Both are written below and asserted in
 * tests/unit/export-dnd4e-cb-load.test.ts.
 *
 * Two things a user asked for do not exist in any of the six fixtures and are deliberately NOT written:
 * `<D20CampaignSetting>` and `<Grabbag>` (CB carries the campaign setting as
 * `<textstring name="CampaignSettingID">` holding an escaped nested XML document).
 *
 * Known gaps, stated plainly: the `<Weapon>` blocks inside `<PowerStats>` carry numbers only where the sheet's own
 * workup computed them (0.8.349: useExport hands them over per power and weapon; a power or weapon it computed nothing
 * for stays empty, and the component lines are our workup's terms, not the builder's wording); `<statadd>`
 * provenance children are not written; the `<Level>` tree places a feat at the level the feat SCHEDULE would grant
 * it, not the level the player actually took it, because we never recorded that. 0.8.349: the tally's elements carry
 * the compendium's Short Description and the LootTally's items their card fields, when the caller loaded them.
 *
 * This enables interop with Fantasy Grounds (via sieferpython), iPlay4e, and legacy CB viewers.
 */

import type { useSheetData, SheetPower, SheetSkill, SheetAbility } from '../composables/useSheetData.js';
import { carriedMoneyLine } from '../utils/coinLedger.js';
import { lootSpecificRows } from './dnd4eLootText.js';
import { unknownToBuilder } from './cbWeaponKeyedIds.js';
import { cbWeaponBlockName, isUnknownBlockPower } from './dnd4eWeaponExtras.js';
import { grantRequirementMet, layoutElement, levelSlots, planTrainings, powerSelectUsage, type BundleEntry, type LayoutConsumed, type LayoutInput, type LayoutNode, type LayoutPick } from './dnd4eLayout.js';

type SheetData = ReturnType<typeof useSheetData>;

function escapeXml(s: unknown): string {
  // Null-safe: characters imported from .dnd4e files carry name-only
  // equipment (no ids) — a raw undefined here crashed the whole export.
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** CB indents with three spaces and writes ` >` / ` />` — cosmetic, but it is what every fixture looks like. */
const pad = (depth: number): string => '   '.repeat(depth);

/** The compendium link CB hangs off an ID_FMP_* element. Only the families the fixtures actually carry a url
 *  for: a Racial Trait or Class Feature element has none. */
export function compendiumUrl(internalId: string | null | undefined): string | null {
  if (!internalId) return null;
  const base = 'http://www.wizards.com/dndinsider/compendium';
  const m = /^ID_FMP_([A-Z_]+?)_([0-9.]+)$/.exec(internalId);
  if (!m) return null;
  const [, family, id] = m;
  const page: Record<string, string> = {
    SKILL: 'skill', RACE: 'race', CLASS: 'class', POWER: 'power', FEAT: 'feat', RITUAL: 'ritual',
    // kaeltor12.dnd4e writes a url on its paragon path; ours had none, and CB left the path unmade.
    PARAGON_PATH: 'paragonpath', EPIC_DESTINY: 'epicdestiny',
  };
  if (page[family]) return `${base}/${page[family]}.aspx?id=${id}`;
  const ftype: Record<string, number> = { MAGIC_ITEM: 1, ARMOR: 2, WEAPON: 3, GEAR: 4 };
  if (ftype[family] !== undefined) return `${base}/item.aspx?fid=${id}&ftype=${ftype[family]}`;
  return null;
}

/** The loot element type CB writes for an item. The internal id is the truth when we have one — CB's id
 *  families ARE its types — and the sheet's own flags are the fallback. Everything used to go out as "Gear",
 *  which is how weapons and armour lost their identity on re-import. */
export function lootTypeOf(item: { internalId?: string | null; id?: string | null; type?: string | null; isWeapon?: boolean; isArmor?: boolean; slot?: string | null }): string {
  const id = item.internalId ?? (typeof item.id === 'string' && item.id.startsWith('ID_') ? item.id : null);
  if (id) {
    if (id.includes('_SUPERIOR_IMPLEMENT_')) return 'Superior Implement';
    if (id.includes('_MAGIC_ITEM_')) return 'Magic Item';
    if (id.includes('_WEAPON_')) return 'Weapon';
    if (id.includes('_ARMOR_')) return 'Armor';
    if (id.includes('_GEAR_')) return 'Gear';
    if (id.includes('_RITUAL_')) return 'Ritual';
  }
  if (item.isWeapon) return 'Weapon';
  if (item.isArmor || item.slot === 'armor' || item.slot === 'shield') return 'Armor';
  if (item.type) return 'Magic Item';
  return 'Gear';
}

/** The 17 skills with the compendium ids CB's SkillRules block lists them by. */
const SKILL_IDS: Array<[string, number]> = [
  ['Acrobatics', 1], ['Arcana', 2], ['Bluff', 3], ['Diplomacy', 6], ['Dungeoneering', 7], ['Endurance', 8],
  ['Heal', 9], ['History', 11], ['Insight', 13], ['Intimidate', 14], ['Nature', 16], ['Perception', 17],
  ['Religion', 18], ['Stealth', 20], ['Streetwise', 21], ['Thievery', 23], ['Athletics', 27],
];
const SKILL_ABILITY: Record<string, string> = {
  Acrobatics: 'Dexterity', Arcana: 'Intelligence', Athletics: 'Strength', Bluff: 'Charisma',
  Diplomacy: 'Charisma', Dungeoneering: 'Wisdom', Endurance: 'Constitution', Heal: 'Wisdom',
  History: 'Intelligence', Insight: 'Wisdom', Intimidate: 'Charisma', Nature: 'Wisdom',
  Perception: 'Wisdom', Religion: 'Intelligence', Stealth: 'Dexterity', Streetwise: 'Charisma',
  Thievery: 'Dexterity',
};
/** The training bonus itself. CB puts 5 in the "<Skill> Trained" Stat; we used to put 1, so anything summing
 *  that stat came out four short. */
export const TRAINING_BONUS = 5;

/** CB's id for the grant block of a named element. Every separator in the NAME becomes an underscore,
 *  not just whitespace: "Shadar-kai" and "Thri-kreen" are ID_INTERNAL_GRANTS_SHADAR_KAI and
 *  ID_INTERNAL_GRANTS_THRI_KREEN, and a hyphen left in place is an id CB cannot resolve. */
export function grantsId(name: string): string {
  return `ID_INTERNAL_GRANTS_${name.toUpperCase().replace(/[\s\-–—'’.]+/g, '_')}`;
}

/** The levels a character earns a feat slot at: 1, every even level, and 11 and 21 (the builder's own Level
 *  elements carry a Feat select at exactly these; 10, 20 and 30 were missing before 0.8.317). The
 *  build never recorded WHICH level a feat was taken at, so the Level tree places them in this order. */
const FEAT_LEVELS = [1, 2, 4, 6, 8, 10, 11, 12, 14, 16, 18, 20, 21, 22, 24, 26, 28, 30];

/** One node of the construction tree. `charelem` is CB's per-character element counter: a dense 1..N integer
 *  handed out in creation order and then REFERENCED (not re-issued) by the tally, the stat block and the power
 *  stats. We hand ours out in tree order, which is a legal dense numbering even though it is not the order a
 *  CB session would have produced. */
interface CEl {
  name: string;
  type: string;
  internalId?: string | null;
  charelem: number;
  children: CEl[];
  /** 0.8.318: a level-13+ swap's new power names the power it replaced by that power's charelem (`replaces=`). */
  replaces?: number;
  /** 0.8.318: a power a later swap replaced — it stays in the <Level> tree where it was taken, never in the tally. */
  replaced?: boolean;
  /** 0.8.351: a grant the character does not have (LayoutNode.inactive) — in the tree, never in the tally. */
  inactive?: boolean;
}

/** The interpreter's entry bundles plus the builder's resolved choices — what the construction tree needs
 *  to nest picks the way the offline builder does (see dnd4eLayout.ts). Optional: without it the race and
 *  class are written with the hand-built shape that loads for the common two-at-will-plus-Build classes. */
export interface ExportLayout {
  entries: Map<string, BundleEntry>;
  choices: Record<string, string>;
  nameOf: (id: string) => string | undefined;
  /** Skill Training select Category → the skills it allows (null = any); see LayoutInput.skillCategories. */
  skillCategories?: Record<string, string[] | null>;
  /** 0.8.318: the names and ids of every element the character has (the store's grantedNames / grantedIds), for a
   *  `requires` that names an element ("Sun Domain", "!No Level 3 Encounter Power"); see LayoutInput.names. */
  names?: Iterable<string>;
  ids?: Iterable<string>;
  /** 0.8.318: the power swaps an imported save carried (store.powerSwapHistory; importDnd4e.ts PowerSwapRecord). */
  swaps?: Array<{ level: number; internalId: string; replacedInternalId: string; replacedName: string; replacedLevel: number }>;
  /** 0.8.349: the compendium fields of the character's elements and items, by internal id (exportLayout.ts
   *  loadCompendiumText, read from /api/builder/entry-details). The tally's elements carry their "Short Description"
   *  and the LootTally's items their whole card as `<specific>` rows, as the builder's own saves do. Absent: bare
   *  elements, as before. */
  text?: Map<string, Record<string, string>>;
  /** 0.8.349: `choices` carries the store's answer (record or default) for every race bonus select; see
   *  LayoutInput.bonusPicksAnswered. */
  bonusPicksAnswered?: boolean;
}

/** 0.8.349: the numbers one power has with one wielded weapon or implement — what the builder prints inside a
 *  `<Power>`'s `<Weapon>` block (CB_Gold_L1_Human_Fighter.dnd4e: Sure Strike, Unarmed, AttackBonus 8, Damage 1d4+0,
 *  AttackStat Strength, Defense AC, and the terms each on its own line). Built from the sheet's own workup
 *  (dnd4eWeaponLine); nothing here is recomputed. */
export interface Dnd4eWeaponLine {
  /** The wielded item's base name ("Longsword"), or "Unarmed". */
  weapon: string;
  attackBonus: number | null;
  damage: string | null;
  attackStat: string | null;
  defense: string | null;
  hitComponents: string[];
  damageComponents: string[];
  /** 0.8.353 (E-EXPORT3, dnd4eWeaponExtras.ts): the builder's `<Conditions>` lines (situational bonuses), its
   *  `<CritDamage>` / `<CritComponents>` and `<CritRange>`. Absent: not written, as before 0.8.353. */
  conditions?: string[];
  critDamage?: string | null;
  critComponents?: string[];
  critRange?: number | null;
}

/** Power key (a sheet power's `id`, or "Melee Basic Attack" / "Ranged Basic Attack" / "Bull Rush Attack" / "Grab
 *  Attack") → its lines, one per item it is used with, "Unarmed" last (dnd4eWeaponNumbers.ts). A power absent from
 *  the map has no attack the sheet could work out. */
export type Dnd4eWeaponNumbers = Map<string, Dnd4eWeaponLine[]>;

/** What decides a power's `<Weapon>` blocks when the sheet's numbers are not in hand. */
export interface WeaponBlockPower {
  name: string;
  keywords?: readonly string[] | null;
  attackType?: string | null;
  /** The power makes an attack (Bull Rush, Grab, an attack with neither the Weapon nor the Implement keyword). */
  hasAttack?: boolean | null;
}

/** An equipment row as the sheet lists it, narrowed to what picks a power's items. */
export interface WeaponBlockRow {
  name: string;
  baseName?: string | null;
  slot?: string | null;
  equippedAsWeapon?: boolean;
  equippedAsOffhand?: boolean;
  isWeapon?: boolean;
  weaponProperties?: string | null;
}

const PROJECTILE_NAME = /\b(bow|longbow|shortbow|greatbow|crossbow|sling|blowgun)\b/i;

/**
 * 0.8.351 (E-EXPORT2): the equipment rows (by index, inventory order) a power's `<Weapon>` blocks name, and whether
 * it ends with the Unarmed block — what the builder's saves list (tests/parity/files): Dwrf_Axe's Ranged Basic Attack
 * names no Craghammer, Hunter_1's names the Greatbow and the thrown Dagger; ShadarKai_Wizard6's implement powers name
 * the wand and the staff; Combat Challenge, Second Wind and every stance or utility have no block at all; Bull Rush
 * Attack, Grab Attack and Iron Wolf Charge (no Weapon or Implement keyword) have the Unarmed block alone.
 *
 * `computed`: the item names the sheet worked this power out with (dnd4eWeaponNumbers), which then decide — a row
 * listed only when the sheet computed numbers with it, Unarmed only when it computed that line. Null (a headless
 * caller with no numbers): the power's keywords and attack type decide, by the rows' own flags.
 */
export function dnd4eWeaponRows(
  power: WeaponBlockPower,
  equipment: readonly WeaponBlockRow[],
  computed: readonly string[] | null,
): { rows: number[]; unarmed: boolean } {
  const idx = equipment.map((e, i) => ({ e, i }));
  if (computed) {
    const order = computed.map(n => n.trim().toLowerCase());
    const want = new Set(order);
    const rank = (e: WeaponBlockRow) => Math.min(...[String(e.baseName ?? e.name), e.name].map(n => order.indexOf(n.trim().toLowerCase())).filter(k => k >= 0));
    // In the order the sheet worked them out (a "Melee or Ranged" power's ranged weapons first, as the builder lists them).
    const rows = idx.filter(({ e }) => want.has(String(e.baseName ?? e.name).trim().toLowerCase()) || want.has(e.name.trim().toLowerCase()))
      .sort((a, b) => rank(a.e) - rank(b.e) || a.i - b.i).map(({ i }) => i);
    return { rows, unarmed: want.has('unarmed') };
  }
  const kw = (power.keywords ?? []).map(k => String(k).trim().toLowerCase());
  const at = String(power.attackType ?? '').toLowerCase();
  const implementPower = kw.includes('implement');
  const weaponPower = !implementPower && (kw.includes('weapon') || /\bweapon\b/.test(at));
  if (implementPower) {
    const rows = idx.filter(({ e }) => e.slot === 'implement' || ((e.equippedAsWeapon || e.equippedAsOffhand) && !e.isWeapon)).map(({ i }) => i);
    return { rows, unarmed: true };
  }
  if (weaponPower) {
    const ranged = /\branged\b/.test(at);
    const melee = /\bmelee\b/.test(at) || !ranged;
    const rows = idx.filter(({ e }) => {
      if (!(e.equippedAsWeapon || e.equippedAsOffhand) || e.isWeapon === false) return false;
      const projectile = PROJECTILE_NAME.test(String(e.baseName ?? e.name));
      const thrown = /thrown/i.test(String(e.weaponProperties ?? ''));
      return (melee && !projectile) || (ranged && (projectile || thrown));
    }).map(({ i }) => i);
    return { rows, unarmed: true };
  }
  // 0.8.353 (E-EXPORT3): a Healing power with no attack line gets the builder's lone "Unknown" Unarmed block.
  return { rows: [], unarmed: !!power.hasAttack || isUnknownBlockPower(power.keywords, !!power.hasAttack, power.name) };
}

const ABILITY_LONG: Record<string, string> = {
  str: 'Strength', con: 'Constitution', dex: 'Dexterity', int: 'Intelligence', wis: 'Wisdom', cha: 'Charisma',
};

/** The bonus type as the builder names it in a component line ("+1 Feat bonus - Weapon Focus (Bow)", "+2 item bonus
 *  - Iron Armbands of Power (paragon tier)", "+1 Power bonus - Superior Warlock's Ally", "+1 bonus - Weapon Talent"
 *  for an untyped one): the case the builder's own saves use. */
const CB_BONUS_TYPE: Record<string, string> = {
  feat: 'Feat', item: 'item', power: 'Power', racial: 'Racial', proficiency: 'proficiency', shield: 'shield',
  armor: 'armor', implement: 'implement', morale: 'morale', insight: 'insight', circumstance: 'circumstance',
  enhancement: 'enhancement', untyped: '',
};
/** The kind tag our bonus sources end with ("Weapon Focus (Bow) (Feat)") — the builder names the source alone. A
 *  qualifier that is part of the name ("Tempest Technique (Hybrid)") stays. */
const SOURCE_KIND_TAG = /\s*\((?:Feat|Class Feature|Racial Trait|Race|Class|Power|Item|Magic Item|Paragon Path|Epic Destiny|Theme|Background|Feature|Trait|Weapon|Armor|Implement)\)\s*$/i;

/**
 * 0.8.351 (E-EXPORT2): one workup term as the builder words a component line, read off its saves
 * (tests/parity/files, 1,000+ lines): "+5 Strength modifier.", "+0 half your level.", "+3 proficiency bonus.", "+2
 * enhancement bonus.", "+2 power modifier." (a bonus printed in the power's attack line, Sure Strike), and a bonus from
 * the character's build as "<sign><n> <Type> bonus - <source>" with no full stop. The 0.8.349 lines were our workup's
 * own terms ("+3 proficiency (Longsword).", "+1 One-handed Weapon Talent (Feat).").
 */
export function cbComponentLine(t: { label: string; value: number; type?: string }): string {
  const sign = `${t.value >= 0 ? '+' : ''}${t.value}`;
  const ability = /^(half )?(Str|Con|Dex|Int|Wis|Cha) mod\b/.exec(t.label);
  if (ability) return `${sign} ${ability[1] ?? ''}${ABILITY_LONG[ability[2].toLowerCase()]} modifier.`;
  if (t.label === '(½ level)') return `${sign} half your level.`;
  if (/^power bonus\b/.test(t.label)) return `${sign} power modifier.`;
  if (t.type === 'proficiency' || /^proficiency \(/.test(t.label)) return `${sign} proficiency bonus.`;
  if (/^enhancement \(/.test(t.label)) return `${sign} enhancement bonus.`;
  if (!t.type || t.type === 'base') return `${sign} ${t.label}.`;
  const kind = CB_BONUS_TYPE[t.type] ?? t.type;
  return `${sign} ${kind ? `${kind} ` : ''}bonus - ${t.label.replace(SOURCE_KIND_TAG, '')}`;
}

/** The builder's component order: a power's own modifier first, then the ability, half your level (written even at
 *  +0), proficiency, enhancement, and the build's bonuses in the order the workup stacked them. */
function cbComponentLines(terms: ReadonlyArray<{ label: string; value: number; type?: string }>, withHalfLevel: boolean): string[] {
  const rank = (t: { label: string; type?: string }): number => /^power bonus\b/.test(t.label) ? 0
    : /^(half )?(Str|Con|Dex|Int|Wis|Cha) mod\b/.test(t.label) ? 1 : t.label === '(½ level)' ? 2
      : (t.type === 'proficiency' || /^proficiency \(/.test(t.label)) ? 3 : /^enhancement \(/.test(t.label) ? 4
        // Typed bonuses before untyped ones (Hunter_1: "+1 Feat bonus - Bow Expertise" then "+1 bonus - Weapon Talent").
        : (t.type && t.type !== 'base' && t.type !== 'untyped') ? 5 : 6;
  const list = [...terms];
  if (withHalfLevel && !list.some(t => t.label === '(½ level)')) list.push({ label: '(½ level)', value: 0, type: 'base' });
  return list.map((t, i) => ({ t, i })).sort((a, b) => rank(a.t) - rank(b.t) || a.i - b.i).map(({ t }) => cbComponentLine(t));
}

/**
 * 0.8.349: a power's workup with one weapon (the sheet's computePowerWorkup result) as the builder's Weapon-block
 * numbers. 0.8.351: the component lines in the builder's wording and order (cbComponentLine), and the damage the way
 * the builder writes it — a "+0" dropped when a term sums to it (Hunter_1: "1d8" with Strength +0) and kept when the
 * roll has no term at all (Sure Strike's "1d4+0", a Spined Devil Lackey's "5+0").
 */
export function dnd4eWeaponLine(
  weapon: string,
  wu: { attack: { total: number; defense: string; ability: string; terms: Array<{ label: string; value: number; type?: string }> } | null;
    damage: { expression: string; terms: Array<{ label: string; value: number; type?: string }> } | null },
): Dnd4eWeaponLine {
  const dmg = wu.damage ? wu.damage.expression.replace(/\s+/g, '').replace(/\+0(?![\d])/g, '') : null;
  return {
    weapon,
    attackBonus: wu.attack ? wu.attack.total : null,
    damage: dmg != null && wu.damage && wu.damage.terms.length === 0 && !/[+-]\d+$/.test(dmg) ? `${dmg}+0` : dmg,
    attackStat: wu.attack ? (ABILITY_LONG[wu.attack.ability.toLowerCase().slice(0, 3)] ?? wu.attack.ability) : null,
    defense: wu.attack?.defense ?? null,
    hitComponents: wu.attack ? cbComponentLines(wu.attack.terms, true) : [],
    damageComponents: wu.damage ? cbComponentLines(wu.damage.terms, false) : [],
  };
}

/** The element types whose tally rows carry the compendium's "Short Description" in the builder's own saves (the
 *  seven golden saves: races, classes, hybrid classes, racial traits, class features, feats, a trait package —
 *  never a power, skill, proficiency or scaffolding element). */
const SHORT_DESCRIPTION_TYPES = new Set(['Race', 'Class', 'Hybrid Class', 'Racial Trait', 'Class Feature', 'Feat',
  'Trait Package', 'Paragon Path', 'Epic Destiny', 'Theme', 'Background']);

export function exportDnd4eXml(
  sheet: SheetData,
  layout?: ExportLayout,
  /** 0.8.349: the sheet's own numbers per power and weapon, for the `<Weapon>` blocks (useExport builds them). */
  weaponNumbers?: Dnd4eWeaponNumbers,
): string {
  const identity = sheet.identity.value;
  const combat = sheet.combat.value;
  const abilities: SheetAbility[] = sheet.abilities.value;
  const skills: SheetSkill[] = sheet.skills?.value ?? [];
  const powers: Record<string, SheetPower[]> = sheet.powersByUsage.value;
  const feats = sheet.feats?.value ?? { items: [] };
  const equipment = sheet.equipment?.value ?? [];
  const level = Math.max(1, Number(identity.level) || 1);

  // ── charelem allocator ─────────────────────────────────────────────────
  let nextCharelem = 0;
  const alloc = (): number => ++nextCharelem;
  /** Only an ID_* string is an internal id. Legacy saves hold a NAME ("Elf - Urban Elf", "Bahamut") or a
   *  homebrew key ("sheepy_race_123") in the same field, and writing one of those as internal-id is exactly
   *  the unresolvable reference a user found. The guard lives here so every element goes through it. */
  // 0.8.351 (E-EXPORT2): nor a proficiency id the builder does not define (cbWeaponKeyedIds.ts) — our data grants weapon
  // proficiencies from later books (Dwrf_Axe: Arytoth, Flying Spin Kick under Weapon Group (Axe)), and one id the builder
  // cannot resolve refuses the file. Those go out by name; the builder regrants proficiencies from its own rules.
  const internalIdOf = (v: string | null | undefined): string | null => (v && /^ID_/.test(v) && !unknownToBuilder(v) ? v : null);
  const el = (name: string, type: string, internalId?: string | null, children: CEl[] = []): CEl =>
    ({ name, type, internalId: internalIdOf(internalId), charelem: alloc(), children });

  /** The `internal-id` we can honestly write. Our sheet rows carry a compendium uuid on the picks the player
   *  made in OUR builder; the CB id lives on `internalId` (or on `id` when the store already holds one).
   *  Writing the uuid is what made twelve of a user's references unresolvable. */
  // Test harnesses and imported sheets build PARTIAL sheets — a missing section is an empty one, never a throw.
  const section = (s: { value?: { items?: Array<{ name: string; id?: string; internalId?: string }> } | null } | undefined) => s?.value?.items ?? [];
  const cbId = (row: { internalId?: string | null; id?: string | null }): string | null =>
    internalIdOf(row.internalId) ?? internalIdOf(row.id);
  /** A laid-out tree (dnd4eLayout.ts) into charelem-numbered elements, tree order. */
  const fromLayout = (n: LayoutNode): CEl =>
    ({ name: n.name, type: n.type, internalId: internalIdOf(n.internalId), charelem: alloc(), children: n.children.map(fromLayout), ...(n.inactive ? { inactive: true } : {}) });
  const canLayout = (id: string | null | undefined): id is string => !!layout && !!id && layout.entries.has(id);

  const attrs = (n: CEl, extra = ''): string => {
    const url = compendiumUrl(n.internalId);
    return `name="${escapeXml(n.name)}" type="${escapeXml(n.type)}"`
      + (n.internalId ? ` internal-id="${escapeXml(n.internalId)}"` : '')
      + (url ? ` url="${escapeXml(url)}"` : '')
      + ` charelem="${n.charelem}"${n.replaces ? ` replaces="${n.replaces}"` : ''}${extra} legality="rules-legal"`;
  };

  // ── The construction tree ──────────────────────────────────────────────
  // CB's <Level> blocks are "everything this character gained at level N", nested by what granted what. We
  // build the same shape from the build data we have, level by level, and then project it (flattened and
  // de-duplicated) into <RulesElementTally>, exactly as CB does.
  const levelNodes: Array<{ level: number; node: CEl }> = [];
  // A character does not START paragon: Level1Rules always carries Heroic, and the later tiers are
  // gained AT level 11 and 21 (kaeltor12.dnd4e, a level-12 save, has Heroic at 1 and Paragon at 11).
  // Writing "Paragon" into Level1Rules is how a level-11 export told CB the character had been paragon
  // since level 1.
  const trainedSkills = skills.filter(s => s.trained);

  // Level 1: the scaffolding CB always writes, then race, class, the character's declarations.
  const skillRules = el('SkillRules', 'Level1Rules', 'ID_INTERNAL_LEVEL1RULES_SKILLRULES',
    SKILL_IDS.map(([n, id]) => el(n, 'Skill', `ID_FMP_SKILL_${id}`)));
  const level1Rules = el('Level1Rules', 'Level1Rules', 'ID_INTERNAL_LEVEL1RULES_LEVEL1RULES', [
    skillRules,
    el('Heroic', 'Tier', 'ID_INTERNAL_TIER_HEROIC'),
    el('Melee Basic Attack', 'Power', 'ID_INTERNAL_POWER_MELEE_BASIC_ATTACK'),
    el('Ranged Basic Attack', 'Power', 'ID_INTERNAL_POWER_RANGED_BASIC_ATTACK'),
    // 0.8.351 (E-EXPORT2): the rest of Level1Rules' own grants (the builder's rules element, and all seven golden
    // saves): Bull Rush, Grab, the opportunity attack and Second Wind. The builder regrants them on load either way;
    // its saves carry them in the tree and the tally, and so do ours now.
    el('Bull Rush Attack', 'Power', 'ID_INTERNAL_POWER_BULL_RUSH_ATTACK'),
    el('Grab Attack', 'Power', 'ID_INTERNAL_POWER_GRAB_ATTACK'),
    el('Opportunity Attack', 'Power', 'ID_INTERNAL_POWER_OPPORTUNITY_ATTACK'),
    el('Second Wind', 'Power', 'ID_KDM_POWER_SECOND_WIND'),
  ]);

  // CB's own Level-1 scaffolding, and it is NOT decoration: with these six siblings missing the
  // offline Character Builder walks away from the whole <Level> tree — it opened our file with the
  // name, the ability scores and the inventory, and no race, no class, no feats, no powers, no
  // trained skills (0.8.315, verified against the real builder on the maintainer's machine; removing just
  // these six nodes from a CB-authored save reproduces it exactly). They carry no data of their own;
  // CB fills them with its own choice slots on the next save.
  const scaffold: CEl[] = [
    el('DetailsRules', 'Level1Rules', 'ID_INTERNAL_LEVEL1RULES_DETAILSRULES'),
    el('Expansion1', 'Level1Rules', 'ID_INTERNAL_LEVEL1RULES_EXPANSION1'),
    el('Expansion2', 'Level1Rules', 'ID_INTERNAL_LEVEL1RULES_EXPANSION2'),
    el('Expansion3', 'Level1Rules', 'ID_INTERNAL_LEVEL1RULES_EXPANSION3'),
    el('Expansion4', 'Level1Rules', 'ID_INTERNAL_LEVEL1RULES_EXPANSION4'),
    el('Expansion5', 'Level1Rules', 'ID_INTERNAL_LEVEL1RULES_EXPANSION5'),
  ];

  const l1: CEl[] = [level1Rules, ...scaffold];

  // The level-1 picks a class hands out — trained skills and the starting powers — are CHILDREN of the
  // <Class> element in every save the real builder writes (Hunter_1.dnd4e:1731-1737, and a Quick
  // Character the builder itself saved). Emitted as siblings at Level level instead, the builder throws
  // the whole <Level> tree away: no race, no class, no feats, no powers (0.8.315, measured). Feats and
  // anything gained at level 2+ stay Level children, which is where CB puts them.
  // Only the AT-WILLS nest under the class, and they come before the trained skills — CB's own saves
  // keep the level-1 encounter and daily powers out at Level level beside the feats
  // (ShadarKai_Wizard6.dnd4e: Magic Missile and Nightmare Eruption inside <Class>, Darkening Flame and
  // Wizard's Fury outside it).
  const allPowers = Object.values(powers).flat();
  const isAtWill = (p: SheetPower): boolean => /at-?will/i.test(String(p.usage ?? ''));
  // ONLY the class's own picks: a Human's bonus at-will and a race/background/feat-granted skill
  // training are not class slots, and feeding them to the class pushes a real pick out of position.
  // A power with no className at all is treated as the class's, which is what it was before any of
  // this and what a sheet imported from a .dnd4e (where className is name-only) still looks like.
  // A hybrid's powers carry their half's class ("Fighter", "Executioner"), never "Hybrid".
  const hybridClasses = new Set(Object.entries(layout?.choices ?? {})
    .filter(([k]) => k.startsWith('Hybrid Class:'))
    .map(([, v]) => (layout?.entries.get(String(v))?.name ?? layout?.nameOf(String(v)) ?? '').replace(/^Hybrid\s+/i, ''))
    .filter(Boolean));
  const isClassPower = (p: SheetPower): boolean =>
    !identity.class || !p.className || p.className === identity.class || hybridClasses.has(p.powerClass ?? p.className);
  const classPicks: CEl[] = [];
  // A power the sheet could not resolve to a CB internal id must NOT take a positional slot: the builder
  // cannot read a name-only element there, every later pick shifts one place, and the whole level-1 build
  // is thrown away (measured on the first real character through the builder, 0.8.315). It goes out at
  // Level level by name instead — lost to the builder, but the rest of the character survives.
  const nestedAtWills = new Set<SheetPower>();
  const chosenTrainings = trainedSkills.filter(s => !s.autoTrained);
  const grantedTrainings = trainedSkills.filter(s => s.autoTrained);
  // Granted feats ("Two-Weapon Defense (granted)", a witch's Arcane Familiar) are written by the element that
  // grants them; a second copy in the feat schedule took a real feat's slot and showed up at the root.
  const featRows = feats.items.filter(f => !/\(granted\)\s*$/.test(f.name));
  // ── The data-driven shape: lay the race and the class out from their own rules ──────────────────
  // The builder fills an element's child slots BY POSITION from that element's `select` rules (a Witch:
  // two at-wills, no Build, three trainings; a Fighter: two at-wills, a Build, three trainings; a Human's
  // Bonus Skill: six gated selects), and a chosen option nests UNDER the trait or feature that offered it
  // (Human Power Selection → Bonus At-Will Power → the power). Read off the builder's own saves; see
  // dnd4eLayout.ts. When the bundles are in hand, every at-will, training, feat and language the layout
  // consumed stays out of the Level-level lists below.
  const layoutConsumed: LayoutConsumed & { slotPowers: Set<LayoutPick> } = { atWills: new Set<LayoutPick>(), trainings: new Set<string>(), feats: new Set<LayoutPick>(), slotPowers: new Set<LayoutPick>() };
  // A GRANTED power (a class feature's, a race's, a feat's, a path's) is never a Level child: the builder
  // regenerates grants under the element that gives them, and a second copy at the root made it throw the
  // whole class away — HP 21 for a level-25 witch — on the first real character through it (0.8.315,
  // found by transplanting our tree into the builder's own save one piece at a time).
  const isGranted = (p: SheetPower): boolean => !!p.granted || !!p.itemName;
  const atWillPicks: Array<LayoutPick & { row: SheetPower }> = allPowers
    .filter(p => !isGranted(p) && (p.level ?? 1) <= 1 && isAtWill(p) && isClassPower(p) && cbId(p))
    .map(p => ({ name: p.name, internalId: cbId(p), powerType: p.type ?? null, row: p }));
  // Every other slot pick, for a class feature that carries its own usage/level slot (Essentials).
  const slotPowerPicks: Array<LayoutPick & { usage: string; level: number; row: SheetPower }> = allPowers
    .filter(p => !isGranted(p) && cbId(p) && !atWillPicks.some(a => a.row === p))
    .map(p => ({ name: p.name, internalId: cbId(p), usage: String(p.usage ?? ''), level: p.level ?? 1, row: p }));
  const featPicks: Array<LayoutPick & { row: { name: string; id?: string; internalId?: string } }> =
    featRows.map(f => ({ name: f.name, internalId: cbId(f), row: f }));
  const grantedLanguages = new Set<string>();
  if (layout) for (const e of layout.entries.values()) if (e.elementType === 'Language') grantedLanguages.add(e.name);
  const layoutInput: LayoutInput | null = layout ? {
    entries: layout.entries,
    choices: layout.choices,
    nameOf: layout.nameOf,
    atWills: atWillPicks,
    chosenTrainings: chosenTrainings.map(s => s.name),
    feats: featPicks,
    extraLanguages: (identity.languages ?? []).filter(l => !grantedLanguages.has(l)),
    raceAbilityBonuses: sheet.raceAbilityBonuses?.value ?? [],
    classBuild: sheet.classBuild?.value ? { name: sheet.classBuild.value.name, internalId: sheet.classBuild.value.id } : null,
    className: identity.class ?? undefined,
    slotPowers: slotPowerPicks,
    skillCategories: layout.skillCategories,
    level,
    ...(layout.bonusPicksAnswered ? { bonusPicksAnswered: true } : {}),
    ...(layout.names ? { names: new Set([...layout.names].map(n => String(n).trim().toLowerCase()).filter(Boolean)) } : {}),
    ...(layout.ids ? { ids: new Set([...layout.ids].map(String)) } : {}),
  } : null;
  const useLayoutFor = (id: string | null | undefined): boolean => !!layoutInput && canLayout(id);
  const layoutClass = useLayoutFor(identity.classInternalId);
  const layoutRace = useLayoutFor(identity.raceInternalId);

  if (!layoutClass) {
    for (const p of allPowers) {
      if (!isGranted(p) && (p.level ?? 1) <= 1 && isAtWill(p) && isClassPower(p) && cbId(p)) { classPicks.push(el(p.name, 'Power', cbId(p))); nestedAtWills.add(p); }
    }
  }
  // Between the at-wills and the trained skills sits the class BUILD slot, and CB fills a class's child
  // slots BY POSITION. With the slot missing, the first Skill Training slid into it and was thrown away
  // — that is where the third trained skill went in 0.8.315's first pass. When we know the build we
  // write it; when we do not we write the same empty placeholder CB itself writes for an unmade choice
  // (ShadarKai_Wizard6.dnd4e has `<RulesElement name="" type="" />` in exactly this position).
  const build = sheet.classBuild?.value ?? null;
  const trainingCharelem = new Map<string, number>();
  if (!layoutClass) {
    classPicks.push(build
      ? el(build.name, 'Build', build.id)
      : { name: '', type: '', internalId: null, charelem: alloc(), children: [] });
    // `autoTrained` is a training the character did not spend a class slot on — a race, a background or
    // a feat handed it over. CB re-grants those itself; put one in a class slot and it displaces a skill
    // the player actually chose.
    for (const s of chosenTrainings) {
      const node = el(s.name, 'Skill Training', `ID_INTERNAL_SKILL_TRAINING_${s.name.toUpperCase()}`);
      trainingCharelem.set(s.name, node.charelem);
      classPicks.push(node);
    }
  }
  /** Record the charelem of every Skill Training node a laid-out tree produced, so the skill statadds
   *  can cite it the way the builder's own saves do. */
  const noteTrainings = (n: CEl): void => {
    if (n.type === 'Skill Training' && n.name) trainingCharelem.set(n.name, n.charelem);
    n.children.forEach(noteTrainings);
  };

  // Plan the skill trainings before anything is laid out: walk every element that will be laid out (class,
  // race, the feats the race's selects do not claim, background, theme, path, destiny) collecting its Skill
  // Training slots, then give each slot a training its category allows (planTrainings). See dnd4eLayout.ts.
  if (layoutInput) {
    const dry: LayoutConsumed = { atWills: new Set(), trainings: new Set(), feats: new Set(), skillSlots: [] };
    const roots = [identity.classInternalId, identity.raceInternalId];
    for (const id of roots) if (useLayoutFor(id)) layoutElement(id as string, layoutInput, dry);
    for (const f of featPicks) if (!dry.feats.has(f) && useLayoutFor(f.internalId)) layoutElement(f.internalId as string, layoutInput, dry);
    // The same gates the writing below uses: a path id left on a level-9 character is never written, so its
    // slots must not take a training that would then be written nowhere.
    const later = [
      identity.background ? identity.backgroundInternalId : null,
      identity.theme ? identity.themeInternalId : null,
      identity.paragonPath && level >= 11 ? identity.paragonPathInternalId : null,
      identity.epicDestiny && level >= 21 ? identity.epicDestinyInternalId : null,
    ];
    for (const id of later) if (useLayoutFor(id)) layoutElement(id as string, layoutInput, dry);
    layoutInput.trainingPlan = planTrainings(dry.skillSlots ?? [], layoutInput.chosenTrainings, layoutInput.skillCategories ?? {});
  }

  // The class claims its picks first (its at-will and training selects), the race's bonus selects take
  // what is left — the builder's own order of consumption, even though the race is WRITTEN first.
  const classLaid = layoutClass && layoutInput
    ? layoutElement(identity.classInternalId as string, layoutInput, layoutConsumed) : null;
  if (layoutRace && layoutInput) {
    const node = fromLayout(layoutElement(identity.raceInternalId as string, layoutInput, layoutConsumed));
    noteTrainings(node);
    l1.push(node);
  } else if (identity.race) {
    const grants: CEl[] = [];
    // CB only has scaffolding elements for the two PC sizes; a Tiny or Large homebrew race goes out
    // by name with no internal-id rather than pointing at an id that does not exist.
    if (identity.size) {
      const size = String(identity.size);
      const sizeId = /^(small|medium)$/i.test(size) ? `ID_INTERNAL_SIZE_${size.toUpperCase()}` : null;
      grants.push(el(size, 'Size', sizeId));
    }
    for (const lang of identity.languages ?? []) grants.push(el(lang, 'Language'));
    for (const t of section(sheet.racialTraits)) grants.push(el(t.name, 'Racial Trait', cbId(t)));
    // Which ability the race raised. CB carries it as its own element beside the Grants block — for
    // Human and the "+2 to one of two" races it is a CHOICE, and with it missing the racial bonus
    // simply does not come back. It comes from the build's own picks, NOT from total-minus-base:
    // SheetAbility.racial is the whole gap including every level-up increase, so deriving it that way
    // gave a paragon character six Race Ability Bonus elements, each a hard +2 in CB.
    const raceBonuses = (sheet.raceAbilityBonuses?.value ?? [])
      .map(name => el(name, 'Race Ability Bonus', `ID_INTERNAL_RACE_ABILITY_BONUS_${name.toUpperCase()}`));
    l1.push(el(identity.race, 'Race', identity.raceInternalId ?? null, [
      el(identity.race, 'Grants', grantsId(identity.race), grants),
      ...raceBonuses,
    ]));
  }
  if (classLaid) {
    const node = fromLayout(classLaid);
    noteTrainings(node);
    l1.push(node);
    for (const p of atWillPicks) if (layoutConsumed.atWills.has(p)) nestedAtWills.add(p.row);
  } else if (identity.class) {
    const grants = section(sheet.classFeatures).map(f => el(f.name, 'Class Feature', cbId(f)));
    l1.push(el(identity.class, 'Class', identity.classInternalId ?? null, [
      el(identity.class, 'Grants', grantsId(identity.class), grants),
      ...classPicks,
    ]));
  } else {
    // No class on the sheet: there is nothing to nest them under, so they stay where they were.
    l1.push(...classPicks);
  }
  if (layoutRace || layoutClass) {
    // A training no slot took is NOT written at the Level root: a Skill Training there made the builder drop
    // a multiclass fighter's whole class (0.8.317, bisected on the reporter's own save). The planned slots (class, race,
    // feats) hold every training they can; the builder asks for the rest.
  } else {
    // Trainings the character did not pick with a class slot sit at Level level, where CB keeps the
    // things a race or a background handed over.
    for (const s of grantedTrainings) {
      const node = el(s.name, 'Skill Training', `ID_INTERNAL_SKILL_TRAINING_${s.name.toUpperCase()}`);
      trainingCharelem.set(s.name, node.charelem);
      l1.push(node);
    }
  }
  // The background and theme are NOT Level children: the builder files them in the Level-1 scaffolding,
  // the background (then the Background Benefit element, then two empty slots) in Expansion1 and the theme
  // in Expansion2, and the gender then the alignment in DetailsRules — by position, like every slot.
  // Written at the Level root instead, three real saves (an Elf Ranger 12, a Dwarf Fighter 10, a hybrid
  // 21) lost their whole class in the builder (0.8.317; the saves without a background or theme loaded).
  const scaffoldNode = (id: string) => scaffold.find(n => n.internalId === id)!;
  const PH = (): CEl => ({ name: '', type: '', internalId: null, charelem: alloc(), children: [] });
  const laidOrBare = (id: string | null | undefined, name: string, type: string): CEl =>
    id && useLayoutFor(id) && layoutInput ? fromLayout(layoutElement(id, layoutInput, layoutConsumed)) : el(name, type, id ?? null);
  // Expansion1 is always the background slot (or empty), the Background Benefit element, and five empty
  // slots for the extra backgrounds its second select allows — with or without a background (every save).
  {
    const benefitId = 'ID_INTERNAL_INTERNAL_BACKGROUND_BENEFIT';
    scaffoldNode('ID_INTERNAL_LEVEL1RULES_EXPANSION1').children.push(
      identity.background ? laidOrBare(identity.backgroundInternalId, identity.background, 'Background') : PH(),
      layout?.entries.has(benefitId) && layoutInput ? fromLayout(layoutElement(benefitId, layoutInput, layoutConsumed)) : el('Background Benefit', 'Internal', benefitId),
      PH(), PH(), PH(), PH(), PH());
  }
  scaffoldNode('ID_INTERNAL_LEVEL1RULES_EXPANSION2').children.push(
    identity.theme ? laidOrBare(identity.themeInternalId, identity.theme, 'Theme') : PH());
  const ALIGNMENT_IDS: Record<string, number> = { 'unaligned': 1, 'lawful good': 2, 'good': 3, 'evil': 4, 'chaotic evil': 5 };
  // 0.8.351 (E-EXPORT2): Unaligned is the builder's default — every golden save that says "Unaligned" in its Details
  // leaves this slot empty; only a chosen alignment is an element here.
  const alignKey = String(identity.alignment ?? '').trim().toLowerCase();
  const alignId = alignKey === 'unaligned' ? undefined : ALIGNMENT_IDS[alignKey];
  scaffoldNode('ID_INTERNAL_LEVEL1RULES_DETAILSRULES').children.push(
    PH(), alignId ? el(String(identity.alignment), 'Alignment', `ID_FMP_ALIGNMENT_${alignId}`) : PH());
  if (identity.deity) l1.push(el(identity.deity, 'Deity', (identity as { deityInternalId?: string | null }).deityInternalId ?? null));

  // 0.8.318: a `<Level>` is laid out from the Level element's own rules when its bundle is in hand (levelSlots): one
  // child per grant, select slot and replace, in rule order, a placeholder for every slot nothing fills. The nodes
  // below are the candidates; `roleOf` says which slot each can fill.
  const roleOf = new Map<CEl, string>();
  const levelRuled = (n: number): BundleEntry | null => {
    const e = layout?.entries.get(`ID_INTERNAL_LEVEL_${n}`);
    return e?.rules?.length ? e : null;
  };

  // Feats and powers by level. We never recorded WHICH level a feat was taken at, so the standard feat
  // schedule stands in; a power sits at the level its compendium entry belongs to, clamped into range.
  const byLevel = new Map<number, CEl[]>();
  const at = (n: number): CEl[] => { const k = Math.min(level, Math.max(1, n)); if (!byLevel.has(k)) byLevel.set(k, []); return byLevel.get(k)!; };
  // A feat the race's Bonus Feat select claimed sits under that trait, not in the level schedule.
  const unscheduled = featPicks.filter(f => !layoutConsumed.feats.has(f)).map(f => f.row);
  // 0.8.351 (E-EXPORT2): a race bonus feat slot the store had no answer for is written empty (the builder asks), and
  // the feat that filled it still has to come out of the schedule, or every later feat lands one feat level late —
  // a level-4 Human's second level-1 feat at level 2, its level-2 feat at 4, its level-4 feat with no slot (0.8.349
  // left it so). With more feats than the schedule has places up to this level, the surplus is the bonus slot's: the
  // feat right after the first (pick order is level order) is left for the builder to ask about, and the rest keep
  // their own levels.
  const featPlaces = FEAT_LEVELS.filter(l => l <= level).length;
  const bonusGap = Math.min(layoutConsumed.unansweredBonusFeats ?? 0, Math.max(0, unscheduled.length - featPlaces));
  const scheduledFeats = bonusGap > 0 ? [unscheduled[0], ...unscheduled.slice(1 + bonusGap)] : unscheduled;
  // A feat is laid out like any element when its rules are in hand: a multiclass feat carries its own skill
  // select and grants (Warrior of the Wild: the Nature it trained, Hunter's Quarry, CountsAsClass Ranger,
  // Multiclass), which is how the builder's own saves nest it.
  scheduledFeats.forEach((f, i) => {
    const id = cbId(f);
    const node = useLayoutFor(id) && layoutInput
      ? fromLayout(layoutElement(id as string, layoutInput, layoutConsumed))
      : el(f.name, 'Feat', id);
    roleOf.set(node, 'feat');
    at(FEAT_LEVELS[i] ?? level).push(node);
  });
  const rootPowerSlots = new Set<string>();
  const nestedSlotPowers = new Set(slotPowerPicks.filter(p => layoutConsumed.slotPowers?.has(p)).map(p => p.row));
  // A power a laid-out tree already holds as an element's pick (a Slayer's stances under Slayer Fighter
  // Stances) is not written a second time at the root.
  const nestedIds = new Set<string>();
  const collect = (n: CEl): void => { if (n.type === 'Power' && n.internalId) nestedIds.add(n.internalId); n.children.forEach(collect); };
  l1.forEach(collect);
  for (const nodes of byLevel.values()) nodes.forEach(collect);
  // A power the compendium dates keeps its level's slot ahead of one it does not (a feat's swap-in).
  const rootOrder = [...allPowers].sort((a, b) => Number(a.level == null) - Number(b.level == null));
  /** Powers a level's select of their usage was already taken for; see the second pass below. */
  const unplaced: SheetPower[] = [];
  for (const p of rootOrder) {
    if (nestedAtWills.has(p)) continue; // already nested under the class
    if (isGranted(p)) continue;         // a grant, written (if at all) under its giver, never at the root
    // Nested under the class feature whose slot it fills; the level's own power slot stays empty, which
    // is what the builder writes (CB_Gold_L15_Slayer.dnd4e: level 2 is Feat, empty, empty).
    if (!nestedSlotPowers.has(p) && cbId(p) && nestedIds.has(cbId(p) as string)) continue;
    if (nestedSlotPowers.has(p)) { at(p.level ?? p.slotLevel ?? 1).push({ name: '', type: '', internalId: null, charelem: alloc(), children: [] }); continue; }
    // No utility is a level-1 pick in the builder (the first utility slot is level 2). A utility that would land
    // at level 1 — a feature power whose choice did not come across, a power with no level in the data — made
    // the builder throw the whole class away (Hunter_1 and Frakk30 through a round trip, 0.8.317); it is left
    // out of the tree instead, and the builder asks for it.
    const placeAt = p.level ?? p.slotLevel ?? 1;
    if (placeAt <= 1 && /utility/i.test(String(p.usage ?? ''))) continue;
    // A <Level> has ONE power select per usage it grants (level 1: an encounter and a daily). A second power of
    // the same usage at the same level is a pick with no slot — Shade Step, which the Shade Heritage feat swaps
    // in, written beside a Shadar-kai Wizard's level-1 encounter power made the builder drop her class
    // (0.8.317, found by transplanting our level 1 into her own save). The extra is left for the builder to ask.
    const usageKey = `${Math.min(level, Math.max(1, placeAt))}:${String(p.usage ?? '').toLowerCase()}`;
    if (rootPowerSlots.has(usageKey)) { unplaced.push(p); continue; }
    rootPowerSlots.add(usageKey);
    const node = el(p.name, 'Power', cbId(p));
    roleOf.set(node, `power:${String(p.usage ?? '').toLowerCase()}`);
    at(placeAt).push(node);
  }
  // 0.8.318: with the Level elements' own slots in hand, a power whose own level's select was taken goes to the
  // select of the slot it was TAKEN in, when that is free and not below the power's level (a level-1 encounter power
  // picked in the level-3 slot fills level 3's select instead of being left out).
  if (levelRuled(1)) {
    for (const p of unplaced) {
      const lv = p.slotLevel ?? null;
      if (lv == null || lv > level || lv < (p.level ?? 1)) continue;
      const usageKey = `${lv}:${String(p.usage ?? '').toLowerCase()}`;
      if (rootPowerSlots.has(usageKey)) continue;
      rootPowerSlots.add(usageKey);
      const node = el(p.name, 'Power', cbId(p));
      roleOf.set(node, `power:${String(p.usage ?? '').toLowerCase()}`);
      at(lv).push(node);
    }
  }
  // The tier a character gains at 11 and 21, and the level-up ability increases at 4/8/14/18/24/28.
  // The increases are the player's OWN picks, read off the build; an earlier pass reconstructed them
  // from total-minus-base and, because that arithmetic is always zero once the racial bonus is taken
  // out of the same number, wrote none at all in the real app.
  if (level >= 11) at(11).unshift(el('Paragon', 'Tier', 'ID_INTERNAL_TIER_PARAGON'));
  if (level >= 21) at(21).unshift(el('Epic', 'Tier', 'ID_INTERNAL_TIER_EPIC'));
  for (const inc of sheet.abilityIncreases?.value ?? []) {
    const node = el(inc.name, `Ability Increase (Level ${inc.level})`,
      `ID_INTERNAL_ABILITY_INCREASE_(LEVEL_${inc.level})_${inc.name.toUpperCase()}`);
    roleOf.set(node, `increase:${inc.level}`);
    at(inc.level).push(node);
  }
  // 11 and 21 hand out a feat AND the path/destiny, and CB reads a level's children positionally the
  // same way it reads a class's. kaeltor12.dnd4e's level 11 is Tier, Feat, Paragon Path; ours had no
  // feat at 11, the path slid into the feat slot and CB showed "Paragon Path <Choose Above>". An
  // empty placeholder holds the feat's place when the character took none there.
  for (const n of [11, 21]) {
    if (n > level) continue;
    if (!(byLevel.get(n) ?? []).some(c => c.type === 'Feat')) {
      at(n).push({ name: '', type: '', internalId: null, charelem: alloc(), children: [] });
    }
  }
  if (identity.paragonPath && level >= 11) {
    const node = useLayoutFor(identity.paragonPathInternalId) && layoutInput
      ? fromLayout(layoutElement(identity.paragonPathInternalId as string, layoutInput, layoutConsumed))
      : el(identity.paragonPath, 'Paragon Path', identity.paragonPathInternalId ?? null,
        section(sheet.paragonPath).map(f => el(f.name, 'Class Feature', cbId(f))));
    roleOf.set(node, 'Paragon Path');
    at(11).push(node);
  }
  if (identity.epicDestiny && level >= 21) {
    const node = useLayoutFor(identity.epicDestinyInternalId) && layoutInput
      ? fromLayout(layoutElement(identity.epicDestinyInternalId as string, layoutInput, layoutConsumed))
      : el(identity.epicDestiny, 'Epic Destiny', identity.epicDestinyInternalId ?? null,
        section(sheet.epicDestiny).map(f => el(f.name, 'Class Feature', cbId(f))));
    roleOf.set(node, 'Epic Destiny');
    at(21).push(node);
  }

  /** A `requires` on a Level element's rule ("!Nonstandard Feats", "!No Level 3 Encounter Power"): an element the
   *  character has, by name — the store's names when the layout carries them, else the bundles' own. */
  const levelRequirementMet = (requires: string): boolean => {
    if (layoutInput?.names) return grantRequirementMet(requires, layoutInput);
    const names = new Set([...(layout?.entries.values() ?? [])].map(e => e.name.trim().toLowerCase()));
    return grantRequirementMet(requires, { choices: layout?.choices ?? {}, className: identity.class ?? undefined, names });
  };
  // 0.8.318: the power swaps an imported save recorded (store.powerSwapHistory), each while the character still holds
  // its new power: the power it replaced goes back into the select it was taken in — found by that level and the new
  // power's usage — and the new power names it (`replaces=`), as the builder's own saves do. A swap at 13/15/17/…
  // keeps the new power in that level's swap slot; a RETRAIN (kaeltor12.dnd4e: Flying Steel at 7 replaces
  // Excruciating Shot at 5) moves it out of the slot it fills here into that level's retrain slot. A replaced power
  // our data does not know is never written (one unresolvable internal-id refuses the whole file) — that record is
  // left out and the new power stays where it was.
  const swapBack = new Map<string, { name: string; internalId: string; swapIn: CEl }>();
  const retrainAt = new Map<number, CEl[]>();
  const knownId = (id: string): boolean => !!layout && (layout.entries.has(id) || !!layout.nameOf(id));
  for (const rec of layout?.swaps ?? []) {
    if (rec.replacedLevel >= rec.level || rec.replacedLevel < 1 || rec.level > level || !knownId(rec.replacedInternalId)) continue;
    let found: { lv: number; node: CEl } | null = null;
    for (const [lv, nodes] of byLevel) {
      const node = nodes.find(c => c.internalId === rec.internalId && (roleOf.get(c) ?? '').startsWith('power:') && !c.replaces);
      if (node && (!found || lv === rec.level)) found = { lv, node };
    }
    if (!found) continue;
    const usage = (roleOf.get(found.node) ?? '').slice('power:'.length);
    const key = `${rec.replacedLevel}:${usage}`;
    if (swapBack.has(key)) continue;
    if (found.lv !== rec.level) {
      // A retrain: only into a level that has its retrain slot, and only out of the select the replaced power fills.
      const ruled = levelRuled(rec.level);
      if (!ruled || !levelSlots(ruled, () => true).some(s => s.kind === 'empty') || found.lv !== rec.replacedLevel) continue;
      if ((retrainAt.get(rec.level) ?? []).length) continue;
      const from = byLevel.get(found.lv)!;
      from.splice(from.indexOf(found.node), 1);
      retrainAt.set(rec.level, [found.node]);
    }
    swapBack.set(key, { name: rec.replacedName, internalId: rec.replacedInternalId, swapIn: found.node });
  }
  const replacedPower = (n: number, usage: string): CEl | null => {
    const s = swapBack.get(`${n}:${usage}`);
    if (!s) return null;
    swapBack.delete(`${n}:${usage}`);
    const node: CEl = { ...el(s.name, 'Power', s.internalId), replaced: true };
    s.swapIn.replaces = node.charelem;
    return node;
  };
  /** The children of `<Level n>` from the Level element's rules: each slot takes the candidate for it (the race, the
   *  class, the level's feat, its power of that usage, its ability increases, the tier, the path or destiny, the
   *  deity), and a slot nothing fills — or one its `requires` switches off — is the empty placeholder the builder
   *  itself writes. A candidate no slot takes is left out (the builder asks for it): a second power of one usage,
   *  or a psionic's swapped at-will, which the builder files elsewhere. */
  const ruledLevelChildren = (n: number, entry: BundleEntry): CEl[] => {
    const pool = [...(n === 1 ? l1 : []), ...(byLevel.get(n) ?? [])];
    const take = (pred: (c: CEl) => boolean): CEl | null => {
      const i = pool.findIndex(pred);
      return i < 0 ? null : pool.splice(i, 1)[0];
    };
    const byRole = (role: string) => take(c => roleOf.get(c) === role);
    const kids: CEl[] = [];
    for (const slot of levelSlots(entry, levelRequirementMet)) {
      let node: CEl | null = null;
      if (slot.kind === 'grant') {
        node = take(c => c.internalId === slot.id);
        if (!node) {
          const e = layout?.entries.get(slot.id);
          node = el(e?.name ?? layout?.nameOf(slot.id) ?? slot.id, e?.elementType ?? slot.type ?? 'Internal', slot.id);
        }
      } else if (slot.kind === 'swap') {
        node = slot.applies ? byRole(`power:${slot.usage}`) : null;
      } else if (slot.kind === 'empty') {
        // The retrain slot: a retrained power a save recorded (above), else the empty slot every level ends with.
        node = retrainAt.get(n)?.shift() ?? null;
      } else if (slot.kind === 'select' && slot.applies) {
        if (slot.type === 'Race' || slot.type === 'Class' || slot.type === 'Deity') node = take(c => !roleOf.has(c) && c.type === slot.type);
        else if (slot.type === 'Feat') node = byRole('feat');
        else if (slot.type === 'Power') { const usage = powerSelectUsage(slot.category); node = usage ? byRole(`power:${usage}`) ?? replacedPower(n, usage) : null; }
        else if (slot.type === `Ability Increase (Level ${n})`) node = byRole(`increase:${n}`);
        else if (slot.type === 'Paragon Path' || slot.type === 'Epic Destiny') node = byRole(slot.type);
      }
      kids.push(node ?? PH());
    }
    return kids;
  };

  for (let n = 1; n <= level; n++) {
    // Every <Level> CB writes ends with an empty placeholder child, and a level that gained nothing is
    // still a <Level> with that one child — never a self-closing element. A level-11 export whose
    // levels 6 and 10 came out childless was REFUSED outright by the builder: it bounced straight back
    // to the Load Character screen with the previous character still loaded, no dialog, nothing in
    // CBLoader.log (0.8.315). The level-5 export, which happens to gain something at every level,
    // loaded fine — which is why this took a paragon character to find.
    // 0.8.318: with the Level element's rules in hand the level is laid out from them (its last rule is the
    // optional retrain, or at level 1 the deity — the trailing placeholder is that slot).
    const ruled = levelRuled(n);
    const kids = ruled ? ruledLevelChildren(n, ruled) : [...(n === 1 ? l1 : []), ...(byLevel.get(n) ?? []),
      { name: '', type: '', internalId: null, charelem: alloc(), children: [] } as CEl];
    levelNodes.push({ level: n, node: { name: String(n), type: 'Level', internalId: `ID_INTERNAL_LEVEL_${n}`, charelem: alloc(), children: kids } });
  }

  // The LootTally gets its OWN charelems — in CB the same physical item is numbered twice, once in the tally
  // and once in the <Level> it was bought at.
  const lootCharelem = new Map<number, number>();
  equipment.forEach((_, i) => lootCharelem.set(i, alloc()));
  const lootLevelCharelem = new Map<number, number>();
  equipment.forEach((_, i) => lootLevelCharelem.set(i, alloc()));
  // 0.8.353 (E-EXPORT3): the attached magic item's (and augment's) tally charelem too — a power's Weapon block names
  // both elements by the LootTally's numbers (Fighter_Assassin_21.dnd4e: Short sword 288 and Spiderkissed Weapon +5 289,
  // in the tally and again inside every power that lists the sword).
  const lootExtraCharelem = new Map<number, number[]>();
  equipment.forEach((e, i) => {
    const extras = [(e as { enchantment?: unknown }).enchantment, (e as { augment?: unknown }).augment].filter(Boolean);
    lootExtraCharelem.set(i, extras.map(() => alloc()));
  });

  // ── Render ─────────────────────────────────────────────────────────────
  const lines: string[] = [];
  // No XML prolog: a CB save starts at byte 0 with the root tag.
  lines.push('<D20Character game-system="D&amp;D4E" Version="0.07a" legality="rules-legal" >');
  lines.push('   <!--');
  lines.push('      Dungeons and Dragons Insider: Character Builder character save file');
  lines.push('   -->');
  lines.push('   <CharacterSheet>');

  // ── Details ── CB writes all seventeen, in this order, empty ones as two spaces.
  const detail = (tag: string, value: unknown): string => `         <${tag}> ${escapeXml(value ?? '')} </${tag}>`;
  // 0.8.363 (qfGa8GHw): the biography fills CB's own fields (the backstory is CB's Notes); absent = empty.
  const bio = (sheet as { biography?: { value?: Partial<Record<'gender' | 'age' | 'height' | 'weight' | 'traits' | 'appearance' | 'companions' | 'backstory', string>> } }).biography?.value ?? {};
  lines.push('      <Details>');
  lines.push(detail('name', identity.name));
  lines.push(detail('Level', level));
  lines.push(detail('Player', ''));
  lines.push(detail('Height', bio.height ?? ''));
  lines.push(detail('Weight', bio.weight ?? ''));
  lines.push(detail('Gender', bio.gender ?? ''));
  lines.push(detail('Age', bio.age ?? ''));
  lines.push(detail('Alignment', identity.alignment ?? ''));
  lines.push(detail('Company', ''));
  lines.push(detail('Portrait', ''));
  lines.push(detail('Experience', 0));
  // The purse, in CB's own wording ("41 pp; 30 gp"). A partial harness sheet
  // carries no purse at all, and an empty purse stays the empty field CB writes.
  lines.push(detail('CarriedMoney', carriedMoneyLine(sheet.purse?.value ?? null)));
  // 0.8.351 (B-RULES2): the stash (coins owned, not carried) is CB's StoredMoney; empty when there is none.
  lines.push(detail('StoredMoney', carriedMoneyLine(sheet.purse?.value?.stash ?? null)));
  lines.push(detail('Traits', bio.traits ?? ''));
  lines.push(detail('Appearance', bio.appearance ?? ''));
  lines.push(detail('Companions', bio.companions ?? ''));
  lines.push(detail('Notes', bio.backstory ?? ''));
  lines.push('      </Details>');

  // ── AbilityScores (BASE scores, pre-racial/level — CB format) ──
  // Import prefers these over the StatBlock finals so racial bonuses don't double-apply on re-import.
  lines.push('      <AbilityScores legality="rules-legal" >');
  const longName: Record<string, string> = {
    Str: 'Strength', Con: 'Constitution', Dex: 'Dexterity',
    Int: 'Intelligence', Wis: 'Wisdom', Cha: 'Charisma',
  };
  for (const a of abilities) {
    // Harness-built partial sheets may lack base scores — omit, never "undefined"
    if (typeof a.base !== 'number' || !Number.isFinite(a.base)) continue;
    lines.push(`         <${longName[a.key] ?? a.name} score="${a.base}" />`);
  }
  lines.push('      </AbilityScores>');

  // ── StatBlock ──
  // CB gives a Stat one-or-more <alias> children; the short forms are how half the downstream tools look a
  // stat up. Skills come as a TRIPLE: "<Skill>", "<Skill> Trained" (5 when trained, 0 when not) and
  // "<Skill> Misc" (the racial/feat/item pile).
  const stat = (aliases: string[], value: number | string | null, adds: string[] = []): string[] => {
    const out = [`         <Stat value="${escapeXml(String(value))}" >`];
    for (const a of aliases) out.push(`            <alias name="${escapeXml(a)}" />`);
    out.push(...adds.map(a => `            ${a}`));
    out.push('         </Stat>');
    return out;
  };
  lines.push('      <StatBlock>');
  const ABILITY_SHORT: Record<string, string> = { Strength: 'STR', Constitution: 'con', Dexterity: 'DEX', Intelligence: 'INT', Wisdom: 'WIS', Charisma: 'CHA' };
  for (const a of abilities) {
    lines.push(...stat([a.name, ABILITY_SHORT[a.name]].filter(Boolean), a.total));
    lines.push(...stat([`${a.name} modifier`], a.mod));
  }
  lines.push(...stat(['Level'], level));
  lines.push(...stat(['HALF-LEVEL'], Math.floor(level / 2)));
  lines.push(...stat(['Hit Points'], combat.hp));
  lines.push(...stat(['Healing Surges'], combat.surges));
  lines.push(...stat(['AC', 'Armor Class'], combat.ac));
  lines.push(...stat(['Fortitude Defense', 'Fortitude'], combat.fort));
  lines.push(...stat(['Reflex Defense', 'Reflex'], combat.ref));
  lines.push(...stat(['Will Defense', 'Will'], combat.will));
  lines.push(...stat(['Initiative'], combat.initiative));
  lines.push(...stat(['Speed'], combat.speed));
  lines.push(...stat(['Passive Perception'], sheet.passivePerception.value));
  lines.push(...stat(['Passive Insight'], sheet.passiveInsight.value));
  // Our own two extras. CB has no Stat for either, but every consumer of OUR files reads them and dropping
  // them would break more than it fixed.
  lines.push(...stat(['Bloodied'], combat.bloodied));
  lines.push(...stat(['Healing Surge Value'], combat.surgeValue));
  for (const s of skills) {
    const trained = !!s.trained;
    const ability = SKILL_ABILITY[s.name] ?? '';
    // Every <statadd> CB writes cites the charelem that put it there (Hunter_1.dnd4e:232-236). Ours cite the
    // SkillRules node for the skill scaffolding and the skill's own Skill Training element for the training
    // bonus. A charelem-less statadd is what our importer calls unattributed house content — it then re-adds
    // the 5 on top of the Skill Training element and a trained skill comes back at +10.
    const ce = ` charelem="${skillRules.charelem}"`;
    lines.push(...stat([s.name], s.total, [
      `<statadd Level="1" value="1" statlink="HALF-LEVEL"${ce} />`,
      ...(ability ? [`<statadd type="Ability" Level="1" value="1" statlink="${escapeXml(ability)}" abilmod="true"${ce} />`] : []),
      `<statadd Level="1" value="1" statlink="${escapeXml(s.name)} Trained"${ce} />`,
      `<statadd Level="1" value="1" statlink="${escapeXml(s.name)} Misc"${ce} />`,
    ]));
    const trainCe = trainingCharelem.get(s.name) ?? skillRules.charelem;
    lines.push(...stat([`${s.name} Trained`], trained ? TRAINING_BONUS : 0,
      trained ? [`<statadd type="trained" Level="1" value="${TRAINING_BONUS}" charelem="${trainCe}" />`] : []));
    const misc = Number(s.racialBonus ?? 0) + Number(s.bgBonus ?? 0);
    lines.push(...stat([`${s.name} Misc`], Number.isFinite(misc) ? misc : 0));
  }
  lines.push('      </StatBlock>');

  // ── RulesElementTally ── CB's tally is the flattened, de-duplicated projection of the <Level> trees, and it
  // carries the SAME charelem numbers. Ours now says so too, instead of inventing a short list of its own.
  lines.push('      <RulesElementTally>');
  const seen = new Set<string>();
  const tally = (n: CEl): void => {
    const key = `${n.type}|${n.internalId ?? n.name}`;
    // The empty `name="" type=""` slots are unmade choices in the construction tree, not rules
    // elements. CB's own tally has none of them, and ours would hand our importer a nameless,
    // typeless row to file under skippedTypes.
    if (!n.type && !n.name) { for (const c of n.children) tally(c); return; }
    // 0.8.318: a power a later swap replaced is the character's no longer — the builder's own tally leaves it out.
    if (n.replaced) return;
    // 0.8.351 (E-EXPORT2): nor a grant the character does not have (an unmet `requires`, a level not reached).
    if (n.inactive) return;
    if (!seen.has(key)) {
      seen.add(key);
      lines.push(`         <RulesElement ${attrs(n)} >`);
      // 0.8.349: the compendium's one-line description, as the builder's own tally carries it.
      const sd = n.internalId && SHORT_DESCRIPTION_TYPES.has(n.type) ? layout?.text?.get(n.internalId)?.['Short Description'] : undefined;
      if (sd && String(sd).trim()) lines.push(`            <specific name="Short Description" > ${escapeXml(String(sd).trim())} </specific>`);
      lines.push('         </RulesElement>');
    }
    for (const c of n.children) tally(c);
  };
  for (const { node } of levelNodes) tally(node);
  // Rituals: CB keeps the ritual book in <LootTally>, but its tally carries most of them too, and OUR importer
  // reads the tally. Both, then. Null-safe: test harnesses build partial sheets.
  for (const r of sheet.rituals?.value ?? []) {
    const n: CEl = { name: r.name, type: 'Ritual', internalId: internalIdOf(r.internalId), charelem: alloc(), children: [] };
    lines.push(`         <RulesElement ${attrs(n)} >`);
    lines.push('         </RulesElement>');
  }
  lines.push('      </RulesElementTally>');

  // ── LootTally ──
  /** `withText` (0.8.349, LootTally only): the item's compendium card as `<specific>` rows, in the card's own field
   *  order, as the builder's saves carry them (Hunter_1.dnd4e: a Longsword's Full Text, Weight, Gold, Damage,
   *  Proficiency Bonus, Weapon Category, Hands Required, Item Slot, Group, Properties). The copies under <Level> and
   *  inside a power's <Weapon> stay bare, as the builder writes them. */
  const lootElement = (indent: number, name: string, type: string, internalId: string | null, charelem: number, withText = false): string[] => {
    const n: CEl = { name, type, internalId: internalIdOf(internalId), charelem, children: [] };
    const fields = withText && n.internalId ? layout?.text?.get(n.internalId) : undefined;
    // 0.8.351: the builder's field order, names and Full Text form (dnd4eLootText.ts).
    const rows = lootSpecificRows(type, fields);
    if (!rows.length) return [`${pad(indent)}<RulesElement ${attrs(n)} />`];
    return [
      `${pad(indent)}<RulesElement ${attrs(n)} >`,
      ...rows.map(([k, v]) => `${pad(indent + 1)}<specific name="${escapeXml(k)}" > ${escapeXml(v)} </specific>`),
      `${pad(indent)}</RulesElement>`,
    ];
  };
  /** Attached enchantment / dragonshard augment: CB's composite loot — base + magic template as sibling elements inside
   *  the same <loot> (and inside a power's <Weapon>, 0.8.353). `charelems`: the numbers to reuse, in order (the
   *  LootTally's); a missing one is allocated. */
  const extraElements = (indent: number, e: typeof equipment[number], charelems: readonly number[], withText = false): string[] => {
    const out: string[] = [];
    let k = 0;
    for (const extra of [(e as { enchantment?: { name: string; id?: string | null } | null }).enchantment,
      (e as { augment?: { name: string; id?: string | null } | null }).augment]) {
      if (!extra) continue;
      out.push(...lootElement(indent, extra.name, 'Magic Item', extra.id && /^ID_/.test(extra.id) ? extra.id : null, charelems[k] ?? alloc(), withText));
      k++;
    }
    return out;
  };
  const lootBlock = (indent: number, e: typeof equipment[number], charelemFor: (n: number) => number, i: number, withText = false): string[] => {
    const equipped = e.equipped || e.equippedAsWeapon || e.equippedAsOffhand || e.equippedAsAmmo;
    const out = [`${pad(indent)}<loot count="${e.quantity ?? 1}" equip-count="${equipped ? 1 : 0}" ShowPowerCard="1" >`];
    // e.name is the COMPOSITE display name for enchanted gear ("Mace + Vicious Weapon +1") — the loot element
    // must carry the BASE name or reimport name-matching breaks.
    const baseName = (e as { baseName?: string }).baseName ?? e.name;
    out.push(...lootElement(indent + 1, baseName, lootTypeOf(e), cbId(e), charelemFor(i), withText));
    // Attached enchantment / dragonshard augment: CB's composite loot — base + magic template as sibling
    // elements inside the same <loot>.
    out.push(...extraElements(indent + 1, e, withText ? lootExtraCharelem.get(i) ?? [] : [], withText));
    out.push(`${pad(indent)}</loot>`);
    return out;
  };
  lines.push('      <LootTally>');
  equipment.forEach((e, i) => lines.push(...lootBlock(3, e, n => lootCharelem.get(n) ?? alloc(), i, true)));
  for (const r of sheet.rituals?.value ?? []) {
    lines.push('         <loot count="1" equip-count="0" ShowPowerCard="1" >');
    lines.push(...lootElement(4, r.name, 'Ritual', r.internalId, alloc(), true));
    lines.push('         </loot>');
  }
  lines.push('      </LootTally>');

  // ── PowerStats ──
  // CB's order is Flavor, Power Usage, Display, Keywords, Action Type, Attack Type, Target, Attack, Hit, Miss,
  // Effect, Special, Class, Level, Power Type — and `Class` holds the class's INTERNAL ID, not its name.
  const specific = (name: string, value: unknown): string => `            <specific name="${escapeXml(name)}" > ${escapeXml(value)} </specific>`;
  /** The numbers inside one `<Weapon>` block: the sheet's workup for this power with this weapon when the caller
   *  handed one over (0.8.349, `weaponNumbers`), else empty — never a number the sheet did not compute. */
  const numberRows = (indent: number, n: Dnd4eWeaponLine | undefined): string[] => {
    const one = (tag: string, v: unknown) => (v == null || v === '' ? `${pad(indent)}<${tag}>  </${tag}>` : `${pad(indent)}<${tag}> ${escapeXml(v)} </${tag}>`);
    const many = (tag: string, rows: string[] | undefined) => rows?.length
      ? `${pad(indent)}<${tag}> ${rows.map(r => escapeXml(r)).join('\n')}\n\n${pad(indent)}</${tag}>`
      : `${pad(indent)}<${tag}>  </${tag}>`;
    // 0.8.353 (E-EXPORT3): then the builder's Conditions (one line each, the closing tag on the last line's own line, as
    // Fighter_Assassin_21.dnd4e writes it), CritDamage, CritComponents and CritRange — each only when the sheet had it.
    const tail: string[] = [];
    if (n?.conditions?.length) tail.push(`${pad(indent)}<Conditions> ${n.conditions.map(r => escapeXml(r)).join('\n')}${pad(indent)}</Conditions>`);
    if (n?.critDamage != null) tail.push(one('CritDamage', n.critDamage));
    if (n?.critComponents?.length) tail.push(`${pad(indent)}<CritComponents> ${n.critComponents.map(r => escapeXml(r)).join('\n')}\n${pad(indent)}</CritComponents>`);
    if (n?.critRange != null) tail.push(one('CritRange', n.critRange));
    return [
      one('AttackBonus', n?.attackBonus), one('Damage', n?.damage), one('AttackStat', n?.attackStat), one('Defense', n?.defense),
      many('HitComponents', n?.hitComponents), many('DamageComponents', n?.damageComponents),
      ...tail,
    ];
  };
  const weaponBlocks = (indent: number, powerKey: string | null, power: WeaponBlockPower): string[] => {
    // 0.8.351 (E-EXPORT2): only the items this power is used with, as the builder lists them (dnd4eWeaponRows): a
    // melee weapon power's melee weapons, a ranged one's ranged and thrown weapons, an implement power's implements,
    // then the Unarmed block; a power with no attack (a stance, a utility, Second Wind) has none. The 0.8.349 export put
    // every wielded item and Unarmed on every power. Each block carries the numbers the sheet computed for this power
    // with that item, empty for an item it computed nothing with.
    const out: string[] = [];
    const numbers = weaponNumbers && powerKey ? weaponNumbers.get(powerKey) ?? null : null;
    const numbersFor = (...names: Array<string | null | undefined>) => {
      const want = new Set(names.filter(Boolean).map(s => String(s).trim().toLowerCase()));
      return numbers?.find(n => want.has(n.weapon.trim().toLowerCase()));
    };
    // With the sheet's numbers in hand, a power it computed no attack for has no blocks (the builder writes none for
    // Combat Challenge, a stance, Second Wind); without them (a headless caller) the power's keywords decide.
    const sel = dnd4eWeaponRows(power, equipment, weaponNumbers ? (numbers ?? []).map(n => n.weapon) : null);
    // CB REFERENCES the item's existing charelem here rather than issuing a new one — Hunter_1's Longsword is
    // charelem 149 in <LootTally> and 149 again inside every <Power>/<Weapon>. Allocating a fresh id per power
    // block made the same sword a different character element in each one.
    for (const i of sel.rows) {
      const e = equipment[i];
      const baseName = (e as { baseName?: string }).baseName ?? e.name;
      // 0.8.353 (E-EXPORT3): the builder's composite name ("Spiderkissed Short sword +5", dnd4eWeaponExtras.ts) and BOTH
      // elements, base then magic item, under their LootTally charelems — the 0.8.351 block carried our display name and
      // the base alone.
      const magic = (e as { enchantment?: { name: string } | null }).enchantment?.name ?? null;
      out.push(`${pad(indent)}<Weapon name="${escapeXml(cbWeaponBlockName(baseName, magic))}" >`);
      out.push(...lootElement(indent + 1, baseName, lootTypeOf(e), cbId(e), lootCharelem.get(i) ?? alloc()));
      out.push(...extraElements(indent + 1, e, lootExtraCharelem.get(i) ?? []));
      out.push(...numberRows(indent + 1, numbersFor(baseName, e.name)));
      out.push(`${pad(indent)}</Weapon>`);
    }
    // The Unarmed block, with no RulesElement: the empty hand for a weapon power, no implement for an implement
    // power, the plain attack for one with neither keyword (Bull Rush, Grab, a close burst).
    if (sel.unarmed) {
      out.push(`${pad(indent)}<Weapon name="Unarmed" >`);
      out.push(...numberRows(indent + 1, numbersFor('Unarmed')));
      out.push(`${pad(indent)}</Weapon>`);
    }
    return out;
  };
  lines.push('      <PowerStats>');
  // CB's first two Power blocks are always the basic attacks.
  for (const [name, attackType, display] of [
    ['Melee Basic Attack', 'Melee weapon', 'Basic Attack'],
    ['Ranged Basic Attack', 'Ranged weapon', 'Basic Attack'],
  ]) {
    lines.push(`         <Power name="${escapeXml(name)}" >`);
    lines.push(specific('Power Usage', 'At-Will'));
    lines.push(specific('Display', display));
    lines.push(specific('Keywords', 'Weapon'));
    lines.push(specific('Action Type', 'Standard Action'));
    lines.push(specific('Attack Type', attackType));
    lines.push(specific('Target', 'One creature'));
    lines.push(...weaponBlocks(3, name, { name, keywords: ['Weapon'], attackType, hasAttack: true }));
    lines.push('         </Power>');
  }
  // 0.8.351 (E-EXPORT2): then Bull Rush Attack and Grab Attack, which the builder grants every character
  // (Level1Rules) and prints next, each with its Unarmed block (CB_Gold_L25_Witch.dnd4e: +15 vs Fortitude, no damage).
  for (const name of ['Bull Rush Attack', 'Grab Attack']) {
    lines.push(`         <Power name="${escapeXml(name)}" >`);
    lines.push(specific('Power Usage', 'At-Will'));
    lines.push(specific('Action Type', 'Standard Action'));
    lines.push(...weaponBlocks(3, name, { name, keywords: [], attackType: 'Melee 1', hasAttack: true }));
    lines.push('         </Power>');
  }
  // The four written above are written once: a sheet that also lists one as a feature-granted power (a Hexblade's pact
  // weapon grants a "Melee Basic Attack") wrote a second <Power> of the same name (0.8.351, the golden-save diff).
  const writtenAbove = new Set(['melee basic attack', 'ranged basic attack', 'bull rush attack', 'grab attack']);
  for (const group of Object.values(powers)) {
    for (const p of group) {
      if (writtenAbove.has(p.name.trim().toLowerCase())) continue;
      lines.push(`         <Power name="${escapeXml(p.name)}" >`);
      if (p.usage) lines.push(specific('Power Usage', p.usage));
      if (p.displayText) lines.push(specific('Display', p.displayText));
      if (p.keywords?.length) lines.push(specific('Keywords', p.keywords.join(', ')));
      const fields = p.fields ?? {};
      if (fields['Action Type']) lines.push(specific('Action Type', fields['Action Type']));
      if (p.attackType) lines.push(specific('Attack Type', p.attackType));
      for (const k of ['Target', 'Attack', 'Hit', 'Miss', 'Effect', 'Trigger', 'Requirement', 'Special']) {
        if (fields[k]) lines.push(specific(k, fields[k]));
      }
      // CB writes the class's internal id here, not its name — a name never resolved on the other side.
      if (identity.classInternalId) lines.push(specific('Class', identity.classInternalId));
      if (p.level != null) lines.push(specific('Level', p.level));
      if (p.type) lines.push(specific('Power Type', p.type));
      lines.push(...weaponBlocks(3, p.id, { name: p.name, keywords: p.keywords, attackType: p.attackType,
        hasAttack: !!(fields['Attack'] ?? fields['Primary Attack']) }));
      lines.push('         </Power>');
    }
  }
  lines.push('      </PowerStats>');

  // CB always writes these two, always empty, never self-closed.
  lines.push('      <Companions>');
  lines.push('      </Companions>');
  lines.push('      <Journal>');
  lines.push('      </Journal>');
  lines.push('   </CharacterSheet>');

  // ── D20CampaignSetting ──
  // None of the six imported fixtures has one, which is why 0.8.314 refused to write it; a save the
  // offline builder itself wrote in 0.8.315 does, empty, right here. Empty is all we can honestly say:
  // the campaign a character belongs to is not something this sheet records.
  lines.push('   <D20CampaignSetting name="" >');
  lines.push('      <!--');
  lines.push('         Dungeons and Dragons Insider: Character Builder campaign save file');
  lines.push('      -->');
  lines.push('   </D20CampaignSetting>');

  // ── The <Level> construction tree ──────────────────────────────────────
  lines.push('   <!--');
  lines.push('      Level tags are an internal tree of rules elements, see RulesElementTally');
  lines.push('      above for the final list of rules elements,  taking into account');
  lines.push('      retraining, etc.');
  lines.push('   -->');
  const renderNode = (n: CEl, depth: number): string[] => {
    if (!n.children.length) return [`${pad(depth)}<RulesElement ${attrs(n)} />`];
    const out = [`${pad(depth)}<RulesElement ${attrs(n)} >`];
    for (const c of n.children) out.push(...renderNode(c, depth + 1));
    out.push(`${pad(depth)}</RulesElement>`);
    return out;
  };
  for (const { level: n, node } of levelNodes) {
    lines.push('   <Level>');
    lines.push(...renderNode(node, 2));
    // CB re-emits the whole current inventory as <loot> siblings on the character's current level.
    if (n === level) equipment.forEach((e, i) => lines.push(...lootBlock(2, e, k => lootLevelCharelem.get(k) ?? alloc(), i)));
    lines.push('   </Level>');
  }

  // ── textstrings ── CB's builder variables. We write the ones we actually know.
  lines.push('   <!--');
  lines.push('      Textstrings are builder variables and contain entered text data, such');
  lines.push('      as character names, as well as internal data');
  lines.push('   -->');
  const textstring = (name: string, body: unknown): void => {
    lines.push(`   <textstring name="${escapeXml(name)}" >`);
    lines.push(`      ${escapeXml(body ?? '')}`);
    lines.push('   </textstring>');
  };
  textstring('name', identity.name);
  textstring('Experience Points', 0);
  for (let n = 1; n <= level; n++) textstring(`_PER_LEVEL_${n}_Carried Money`, '');

  lines.push('</D20Character>');

  return lines.join('\n');
}
