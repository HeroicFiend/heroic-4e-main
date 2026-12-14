/**
 * .dnd4e character import (WotC Character Builder / CBLoader files).
 *
 * The community still shares these files constantly. They're unusually easy
 * for US to import because their RulesElementTally identifies every pick by
 * the same internal-id space our database uses (ID_FMP_*, shared lineage) —
 * so race/class/feats/powers/equipment map directly instead of by fuzzy name.
 *
 * Produces a v3 builder payload plus an honest report of what mapped, what
 * didn't, and which steps deserve a manual once-over.
 */

import { classifyPowerUsage, assignPowerSlots, isFeatGrantedCard, isGrantedPower, isSubPower, type ResolvedImportPower, type GrantSources } from './importPowerSlots.js';
import { buildPropertyEffects, canonicalizeCustomBonusStat } from '@heroic4e/shared/rules/itemProperties.js';
import type { BonusType } from '@heroic4e/shared/rules/types.js';
import { parseCoinLine, toCopper, formatCoins, type CoinDelta } from './coinLedger.js';
import { importedCoinLedger } from './importedCoins.js';
import { fetchWithBackoff } from './fetchBackoff.js';
import { homebrewInventoryRow, homebrewEnchantmentRecord, homebrewOwnBaseName, homebrewSlotHint } from './homebrewInventoryRow.js';
import { resolveHomebrewBase } from './homebrewItemBase.js';

// `?.` so the module also loads outside Vite — the unit battery exercises the
// parser directly, which is how the two gaps below (zero-quantity loot,
// unresolved statlinks) would have been caught before a user found them.
const API_BASE = import.meta.env?.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

export interface Dnd4eElement {
  name: string;
  type: string;
  internalId: string | null;
}

/** A choice the file answers by NESTING: in the builder's construction tree a child that sits directly
 *  under a non-Grants element is that element's select answer — a Full Moon Coven under Moon Coven, a
 *  Shadow Raven familiar under the Arcane Familiar feat, a Guardian Fighter build under the Fighter
 *  class. The flat tally loses that; the tree keeps it, and it is exactly the store's
 *  `${selectionType}:${sourceEntryId}` key (0.8.316). */
export interface Dnd4eTreeChoice {
  type: string;
  internalId: string;
  parentType: string;
  parentInternalId: string;
  /** Position among same-type answers under the same parent (a two-slot select). */
  index: number;
  /** The element's name; a level-up increase is answered by NAME ("Dexterity"), not by id. */
  name?: string;
  /** The parent element's name, for matching an id our data files under another id (see `remapUnknownIds`). */
  parentName?: string;
}

/** A level-up increase sits under its <Level> as `type="Ability Increase (Level 4)" name="Dexterity"`; the
 *  store keeps the same pick as `Ability Increase (Level 4):ID_INTERNAL_LEVEL_4:<slot>` = "Dex". */
const isAbilityIncrease = (type: string) => /^Ability Increase \(Level \d+\)$/.test(type);
/** The race's chosen +2 sits under its <Race> as `type="Race Ability Bonus" name="Strength"`; the store keeps
 *  it as `Race Ability Bonus:<race id>` = "Strength" (the Race step writes the full name). A Human's "any
 *  ability" choice has no category to guess from, so the tree is the only place it can come from. */
const isNamedAnswer = (type: string) => isAbilityIncrease(type) || type === 'Race Ability Bonus';
const FULL_ABILITY = new Set(['Strength', 'Constitution', 'Dexterity', 'Intelligence', 'Wisdom', 'Charisma']);
const SHORT_ABILITY: Record<string, string> = {
  strength: 'Str', constitution: 'Con', dexterity: 'Dex', intelligence: 'Int', wisdom: 'Wis', charisma: 'Cha',
};

/** The element types the store resolves as inline choices keyed on their source element. Feats, powers and
 *  skill trainings have their own steps and are not mapped here. A language answered under its race (a
 *  Human's "one other language") is: it is the Race step's inline choice, and left out it was the one REQUIRED
 *  choice every imported Human and Shadar-kai still showed ("1 choice remaining", 0.8.317). A granted language
 *  sits under Grants and is not an answer. */
const TREE_CHOICE_TYPES = new Set(['Class Feature', 'Racial Trait', 'Familiar', 'Companion', 'Build', 'Background Choice', 'CountsAsRace', 'Deity', 'Trait Package', 'Language']);

/** The element types whose power children are laid out as that element's grant or select answer (never a
 *  class power slot's pick). */
const POWER_ANSWER_PARENTS = new Set(['Class Feature', 'Racial Trait', 'Feat', 'Paragon Path', 'Epic Destiny', 'Theme']);

/** A Power select the builder answers inline, keyed `Power:<element>` — a pact's at-will, a stance, a
 *  wizard's cantrips, a half-elf's Dilettante — rather than one of the Powers step's slots ("<class>,daily,1").
 *  The same test InlineChoices uses to decide what it renders. */
export function isInlinePowerCategory(category: string | null | undefined): boolean {
  const cat = (category ?? '').trim();
  if (!cat) return false;
  if (cat.toUpperCase().startsWith('$$NOT_CLASS')) return true;
  return !/,(ID_INTERNAL_CATEGORY_)?(AT-?WILL|ENCOUNTER|DAILY|UTILITY)\b/i.test(cat) && !/^\$\$/.test(cat);
}

/** Answer the selects a Grants block carries (its answer is written among the block's grants): for each open
 *  selection whose source is a Grants block the file nests children under, and whose category is a list of
 *  ids, the one child of that block the list names is the answer. The powers under a feature, trait, feat,
 *  path, destiny or theme answer its inline power select the same way (the parent's grants are left out of
 *  `grantsChildren` before this runs); a select whose category is a tag rather than a list of ids (a
 *  wizard's cantrips are filed under ID_FMP_CLASS_FEATURE_2870) takes the powers nested under its element
 *  when it is that element's only open power select, because the file writes a select's answers under it.
 *  Anything else stays for the player. */
export function answerGrantsSelects(
  grantsChildren: readonly Dnd4eTreeChoice[],
  open: ReadonlyArray<{ selectionType: string; sourceEntryId: string; category?: string | null; count?: number }>,
): Record<string, string> {
  const out: Record<string, string> = {};
  const base = (sel: { selectionType: string; sourceEntryId: string }) => `${sel.selectionType}:${sel.sourceEntryId}`;
  // Two selects of one type on one element are told apart by category (InlineChoices' own key scheme).
  const sharing = new Map<string, number>();
  for (const sel of open) sharing.set(base(sel), (sharing.get(base(sel)) ?? 0) + Math.max(1, sel.count ?? 1));
  for (const sel of open) {
    const category = (sel.category ?? '').trim();
    const options = category.split('|').map(s => s.trim()).filter(s => /^ID_/.test(s));
    const children = grantsChildren.filter(c => c.parentInternalId === sel.sourceEntryId && c.type === sel.selectionType);
    if (children.length === 0) continue;
    // A category naming the select's own element ("Slayer Fighter Stances": powers filed under
    // ID_FMP_CLASS_FEATURE_2854) accepts whatever of that type the file nests under it.
    const selfCategory = options.includes(sel.sourceEntryId);
    let hits = children.filter(c => selfCategory || options.includes(c.internalId));
    if (hits.length === 0 && sel.selectionType === 'Power' && isInlinePowerCategory(category)
        && children.every(c => POWER_ANSWER_PARENTS.has(c.parentType))
        && open.filter(o => o.selectionType === 'Power' && o.sourceEntryId === sel.sourceEntryId).length === 1) {
      hits = children;
    }
    const ids = [...new Set(hits.map(h => h.internalId))];
    const count = Math.max(1, sel.count ?? 1);
    if (ids.length === 0 || ids.length > count) continue;
    if (count > 1) ids.forEach((id, i) => { out[`${base(sel)}:${i}`] = id; });
    else if ((sharing.get(base(sel)) ?? 0) > 1 && category) out[`${base(sel)}:${category}`] = ids[0];
    else out[base(sel)] = ids[0];
  }
  return out;
}

/** Tree choices as the builder store's `resolvedChoices` entries: the bare `${type}:${parent}` key for the
 *  first answer (single-slot selects read that) and `${type}:${parent}:${index}` for every answer
 *  (multi-slot selects read those). */
export function treeChoicesToResolved(choices: Dnd4eTreeChoice[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const c of choices) {
    if (!/^ID_/.test(c.internalId) || !/^ID_/.test(c.parentInternalId)) continue;
    if (isAbilityIncrease(c.type)) {
      const short = SHORT_ABILITY[(c.name ?? '').toLowerCase()];
      if (short) out[`${c.type}:${c.parentInternalId}:${c.index}`] = short;
      continue;
    }
    if (c.type === 'Race Ability Bonus') {
      if (c.index === 0 && FULL_ABILITY.has(c.name ?? '')) out[`${c.type}:${c.parentInternalId}`] = c.name!;
      continue;
    }
    if (c.index === 0) out[`${c.type}:${c.parentInternalId}`] = c.internalId;
    out[`${c.type}:${c.parentInternalId}:${c.index}`] = c.internalId;
  }
  return out;
}

/** A stat contribution CB could only express as a NAMED statistic.
 *
 *  The defense carries `<statadd type="item" value="1" statlink="<name>" />`
 *  and a sibling `<Stat>` with `<alias name="<name>">` holds the real steps
 *  (+1 base, +1 more at paragon, +1 more at epic). Only links credited to
 *  something OUTSIDE our compendium survive parsing — see `isOfficialId`. */
export interface Dnd4eLinkedStat {
  /** Friendly Custom-Bonus label ('Reflex', 'AC', 'Athletics'). */
  stat: string;
  /** CB's own name for the linked statistic — the bonus's source line. */
  source: string;
  /** Multiplier × the linked statistic's value at this character's level. */
  value: number;
  type: BonusType;
  /** internal-id of the element CB credits (via charelem); '' when the file
   *  names no such element. */
  ownerInternalId: string;
  ownerName: string;
}

export interface Dnd4eParsed {
  name: string;
  level: number;
  abilities: Record<string, number>;
  /** BASE scores from CB's AbilityScores block (empty if absent). */
  baseAbilities: Record<string, number>;
  elements: Dnd4eElement[];
  /** Loot GROUPS: CB writes magic gear as composites — base item + magic
   *  template as sibling elements inside one <loot> ("Longsword" +
   *  "Flaming Weapon +1"). The flat `elements` list loses that pairing. */
  loot: Array<{ count: number; equipCount: number; elements: Dnd4eElement[] }>;
  /** Names of loot records the file says the character does not own
   *  (count="0") — reported, never imported as gear. */
  zeroCountLoot: string[];
  /** Custom linked statistics worth carrying (see Dnd4eLinkedStat). */
  linkedStats: Dnd4eLinkedStat[];
  /** statlinks whose named <Stat> is missing from the file — nothing to
   *  apply, so they surface as a note instead. */
  danglingStatLinks: Array<{ stat: string; link: string }>;
  /** <Details><CarriedMoney>, as gp/sp/cp. Null when the file carries none. */
  carriedMoney: CoinDelta | null;
  /** 0.8.351 (B-RULES3): <Details><StoredMoney> — coins owned, not carried (our stash; B-RULES2 writes it on export). */
  storedMoney?: CoinDelta | null;
  /** Choices answered by nesting in the construction tree (see Dnd4eTreeChoice). */
  treeChoices: Dnd4eTreeChoice[];
  /** Children that MAY answer a select but may equally be grants: class-feature / trait children of a Grants
   *  block, and powers nested under a feature, trait, feat, path, destiny or theme. See `answerGrantsSelects`. */
  grantsChildren?: Dnd4eTreeChoice[];
  /** Feat internal-id → the character level whose <Level> it sits under in the construction tree. */
  featLevels?: Record<string, number>;
  /** 0.8.317 round 2: a feat or skill training nested directly under a RACIAL TRAIT is that trait's select answer —
   *  the Human's Bonus Feat and Bonus Skill (CB_Gold_L1_Human_Fighter: Human Perseverance, Heal). Keyed like the
   *  store's own record (utils/raceBonusPicks.ts): `Feat:<trait>` → feat id, `Skill Training:<trait>` → skill name. */
  bonusPicks?: Record<string, string>;
  /** Feats and powers nested under an element other than a <Level>; see `grantedByParent`. */
  nestedPicks?: Array<{ internalId: string; type: 'Feat' | 'Power'; parentInternalId: string; parentType?: string }>;
  /** 0.8.318: the powers the character SWAPPED at 13/15/17/…, each with the power it replaced; see `PowerSwapRecord`. */
  powerSwaps?: PowerSwapRecord[];
  /** 0.8.363 (qfGa8GHw): CB's own <Details> biography fields (Notes = our backstory); the gender falls back to the
   *  tally's Gender element. Absent when the file fills none of them. */
  biography?: Record<'gender' | 'age' | 'height' | 'weight' | 'traits' | 'appearance' | 'companions' | 'backstory', string>;
}

/**
 * 0.8.318: one power swap the construction tree records. At levels 13, 15, 17, 19, 23, 25, 27 and 29 a character
 * replaces an encounter or daily power; the builder writes the new power under that <Level> with
 * `replaces="<charelem>"` — the charelem of the power it replaced, which stays in the tree at the level it was first
 * taken (CB_Gold_L25_Witch.dnd4e: Horrific Shadow at 17 replaces Cordon of Bones at 3). The tally lists only the new
 * power, so the replaced one exists nowhere else; the export writes it back where it was.
 */
export interface PowerSwapRecord {
  /** The level whose swap took the new power, and the new power. */
  level: number;
  internalId: string;
  name: string;
  /** The power it replaced, and the level it had been taken at. */
  replacedInternalId: string;
  replacedName: string;
  replacedLevel: number;
}

export interface ImportReport {
  mapped: number;
  unmapped: Dnd4eElement[];
  warnings: string[];
}

export interface Dnd4eImportResult {
  payload: Record<string, unknown>;
  name: string;
  report: ImportReport;
  /** Every internal-id the file's RulesElementTally named, including the picks this mapper has no slot for
   *  (a subrace, the traits a subrace trades between). The builder answers its own race-level selects from
   *  this after the payload is restored — see utils/importRaceSelects.ts. */
  elementIds: string[];
  /** Children of Grants blocks, for `answerGrantsSelects` once the builder knows its open selections. */
  grantsChildren: Dnd4eTreeChoice[];
  /** Powers held back from the picks because they answer the power select of the element they sit under (a
   *  wizard's four cantrips). `answerGrantsSelects` answers them once the builder has emitted that select;
   *  any it could not answer are the caller's to report, so none is lost without a word. */
  heldAnswers?: Dnd4eTreeChoice[];
}

const ABILITY_ALIASES: Record<string, string> = {
  Strength: 'Str', Constitution: 'Con', Dexterity: 'Dex',
  Intelligence: 'Int', Wisdom: 'Wis', Charisma: 'Cha',
};

// ── XML helpers ───────────────────────────────────────────────────
// getElementsByTagName rather than querySelector: the same traversal the
// parity harness uses, and the only one a non-browser XML DOM offers — so
// the unit battery can drive this parser over real fragments.
type Xel = Element;
const tags = (root: Document | Xel, name: string): Xel[] =>
  Array.from(root.getElementsByTagName(name));
const kids = (el: Xel, name: string): Xel[] =>
  Array.from(el.childNodes).filter(n => n.nodeType === 1 && n.nodeName === name) as Xel[];
const attr = (el: Xel | null | undefined, name: string): string | null =>
  el?.getAttribute(name) ?? null;
const textOf = (root: Document | Xel | null, name: string): string | null =>
  (root ? tags(root, name)[0]?.textContent?.trim() ?? null : null);
/** Is `el` inside an element named `name` (at any depth)? */
const within = (el: Xel, name: string): Xel | null => {
  for (let n: Node | null = el.parentNode; n; n = n.parentNode) {
    if (n.nodeType === 1 && n.nodeName === name) return n as Xel;
  }
  return null;
};

/** Content our own compendium carries: published elements are ID_FMP_*, CB's
 *  own scaffolding (levels, level-1 rules) is ID_INTERNAL_*, and ID_USER_EDIT_*
 *  is the bookkeeping wrapper CB puts around a swapped pick (see
 *  `unwrapUserEdit`). The interpreter re-derives every contribution from those
 *  out of the race / class / feat / item we imported, so importing CB's
 *  arithmetic for them again would double it. CBLoader house content carries
 *  its own ids ("id-cpg-magic-item-raes-aegis-potion-pack") and has no rules
 *  on our side — that is the only case worth carrying. */
const isOfficialId = (id: string | null): boolean =>
  !!id && /^ID_(FMP|INTERNAL|USER_EDIT)_/i.test(id);

/** Read through CB's edit wrapper to the element that actually contributes.
 *
 *  A house-ruled swap is exported as
 *  `<UserEdit><RulesElement name="" type="" internal-id="ID_USER_EDIT_5">`
 *  wrapping the real element (kaeltor12.dnd4e: a Weapon Proficiency feat).
 *  The wrapper is nameless bookkeeping and lives outside RulesElementTally, so
 *  nothing else in this file ever sees it — a statlink crediting the wrapper
 *  looked like unknown house content and got carried, doubling an official
 *  feat. Judge the contribution on the element inside instead. */
const unwrapUserEdit = (el: Xel): Xel =>
  (/^ID_USER_EDIT_/i.test(attr(el, 'internal-id') ?? '')
    ? kids(el, 'RulesElement')[0] ?? el
    : el);

const TIER_MIN: Record<string, number> = {
  'heroic tier': 1, 'paragon tier': 11, 'epic tier': 21,
};

/** Is a `<statadd requires="...">` satisfied at this level?
 *  true = yes, false = no, null = we cannot tell (never counted). */
export function statAddRequirementMet(requires: string | null, level: number): boolean | null {
  const r = (requires ?? '').trim();
  if (!r) return true;
  const tier = TIER_MIN[r.toLowerCase()];
  if (tier !== undefined) return level >= tier;
  const lvl = /^(?:level\s*)?(\d+)(?:st|nd|rd|th)?\+?$/i.exec(r);
  if (lvl) return level >= parseInt(lvl[1], 10);
  return null;
}

const BONUS_TYPES = new Set<string>([
  'untyped', 'enhancement', 'feat', 'item', 'power', 'racial', 'proficiency',
  'shield', 'armor', 'implement', 'morale', 'insight', 'circumstance', 'ability',
]);
/** CB writes the bonus type in whatever case it likes ('item', 'Enhancement',
 *  'Racial'). Anything we don't model stacks as untyped. */
const bonusTypeOf = (raw: string | null): BonusType => {
  const t = (raw ?? '').trim().toLowerCase();
  return (BONUS_TYPES.has(t) ? t : 'untyped') as BonusType;
};

/** Sum a named statistic's own steps at this character's level. The steps are
 *  plain `<statadd value="N" requires="...">` rows; requirements we can read
 *  are honoured, ones we cannot are left out (fail closed). */
export function linkedStatTotal(stat: Xel, level: number): number {
  let total = 0;
  for (const sa of kids(stat, 'statadd')) {
    const v = parseInt(attr(sa, 'value') ?? '', 10);
    if (isNaN(v)) continue;
    if (attr(sa, 'statlink')) continue; // a link inside a link — not chased
    if (statAddRequirementMet(attr(sa, 'requires'), level) === true) total += v;
  }
  return total;
}

/** Parse the raw .dnd4e XML into structured data. */
export function parseDnd4eFile(xml: string): Dnd4eParsed {
  const doc = new DOMParser().parseFromString(xml, 'text/xml');
  if (tags(doc, 'parsererror').length > 0) {
    throw new Error('Not a valid .dnd4e file (XML parse failed).');
  }

  const details = tags(doc, 'Details')[0] ?? null;
  const name = textOf(details, 'name')
    || attr(tags(doc, 'D20Character')[0], 'name')
    || 'Imported Character';
  const level = parseInt(textOf(details, 'Level') ?? '1', 10) || 1;
  const carriedMoney = parseCoinLine(textOf(details, 'CarriedMoney'));
  const storedMoney = parseCoinLine(textOf(details, 'StoredMoney'));

  // Final ability scores from the stat block (Stat/@value + alias/@name)
  const statBlockStats = tags(doc, 'Stat').filter(st => st.parentNode?.nodeName === 'StatBlock');
  const abilities: Record<string, number> = {};
  for (const stat of statBlockStats) {
    const value = parseInt(attr(stat, 'value') ?? '', 10);
    if (isNaN(value)) continue;
    for (const alias of tags(stat, 'alias')) {
      const key = ABILITY_ALIASES[attr(alias, 'name') ?? ''];
      if (key) abilities[key] = value;
    }
  }

  // BASE ability scores (pre-racial/level) from CB's AbilityScores block —
  // when present these import exactly; the StatBlock finals above stay a
  // fallback for stripped files.
  const baseAbilities: Record<string, number> = {};
  const abilityScores = tags(doc, 'AbilityScores')[0] ?? null;
  for (const [long, short] of Object.entries(ABILITY_ALIASES)) {
    const score = parseInt(attr(abilityScores ? kids(abilityScores, long)[0] : null, 'score') ?? '', 10);
    if (!isNaN(score)) baseAbilities[short] = score;
  }

  const elements: Dnd4eElement[] = [];
  for (const el of tags(doc, 'RulesElement').filter(e => e.parentNode?.nodeName === 'RulesElementTally')) {
    elements.push({
      name: attr(el, 'name') ?? '',
      type: attr(el, 'type') ?? '',
      internalId: attr(el, 'internal-id'),
    });
  }

  // The construction tree's nesting answers the choices the tally cannot: a child directly under a
  // non-Grants element is that element's select answer (Grants children are grants, not picks).
  const treeChoices: Dnd4eTreeChoice[] = [];
  const grantsChildren: Dnd4eTreeChoice[] = [];
  const featLevels: Record<string, number> = {};
  const bonusPicks: Record<string, string> = {};
  const nestedPicks: Array<{ internalId: string; type: 'Feat' | 'Power'; parentInternalId: string; parentType?: string }> = [];
  const perParent = new Map<string, number>();
  for (const el of tags(doc, 'RulesElement')) {
    const parent = el.parentNode as Xel | null;
    if (!parent || parent.nodeName !== 'RulesElement') continue;
    if (within(el, 'RulesElementTally') || within(el, 'LootTally')) continue;
    const type = attr(el, 'type') ?? '';
    // A feat or power nested under anything but a <Level> is either that element's GRANT (Hunter's Quarry
    // under a Warrior of the Wild feat, Two-Weapon Defense under Tempest Technique) or its select answer (a
    // Human's bonus feat). Which one is the parent's rules' to say; the payload builder asks.
    if (type === 'Feat' || type === 'Power') {
      const pid = attr(parent, 'internal-id');
      const iid = attr(el, 'internal-id');
      if (pid && iid && attr(parent, 'type') !== 'Level') nestedPicks.push({ internalId: iid, type, parentInternalId: pid, parentType: attr(parent, 'type') ?? '' });
    }
    if (type === 'Feat') {
      // The nearest enclosing <Level> is the level the feat was taken at (a Human's bonus feat sits under
      // the race inside Level 1).
      let up: Xel | null = parent;
      while (up && !(up.nodeName === 'RulesElement' && attr(up, 'type') === 'Level')) up = up.parentNode as Xel | null;
      const lvl = up ? parseInt(attr(up, 'name') ?? '', 10) : NaN;
      const fid = attr(el, 'internal-id');
      if (fid && !isNaN(lvl) && !(fid in featLevels)) featLevels[fid] = lvl;
    }
    // A race's bonus select answered by nesting: the feat under Bonus Feat, the training under Bonus Skill.
    if ((type === 'Feat' || type === 'Skill Training') && attr(parent, 'type') === 'Racial Trait') {
      const pid = attr(parent, 'internal-id');
      const value = type === 'Feat' ? attr(el, 'internal-id') : (attr(el, 'name') ?? '').replace(/ Training$/i, '');
      const key = pid ? `${type}:${pid}` : '';
      if (key && value && !(key in bonusPicks)) bonusPicks[key] = value;
    }
    // A power a class feature, trait or feat lets you pick (a Slayer's stance, a pact boon's power) is that
    // element's select answer, keyed `Power:<element>` like the builder's own pipe-style power picks. A
    // power under the class, a hybrid half, the race or a level is a slot pick, which the power step owns.
    if (type === 'Power') {
      const pType = attr(parent, 'type') ?? '';
      const pid = attr(parent, 'internal-id');
      const iid = attr(el, 'internal-id');
      if (pid && iid && POWER_ANSWER_PARENTS.has(pType)) {
        const slotKey = `Power:${pid}`;
        const index = perParent.get(slotKey) ?? 0;
        perParent.set(slotKey, index + 1);
        grantsChildren.push({ type, internalId: iid, parentType: pType, parentInternalId: pid, index, name: attr(el, 'name') ?? '', parentName: attr(parent, 'name') ?? '' });
      }
      continue;
    }
    const named = isNamedAnswer(type);
    if (!TREE_CHOICE_TYPES.has(type) && !named) continue;
    const parentType = attr(parent, 'type') ?? '';
    const internalId = attr(el, 'internal-id');
    const parentInternalId = attr(parent, 'internal-id');
    // A Grants block can carry a select too (the Hybrid Cleric's Lore), and the builder writes its answer
    // among the grants in rule order. Nesting alone cannot tell it from a grant, so those children are kept
    // aside and matched against the builder's own open selections after the payload is restored.
    if (parentType === 'Grants' && TREE_CHOICE_TYPES.has(type) && internalId && parentInternalId) {
      grantsChildren.push({ type, internalId, parentType, parentInternalId, index: 0, name: attr(el, 'name') ?? '', parentName: attr(parent, 'name') ?? '' });
      continue;
    }
    if (!parentType || parentType === 'Grants' || (parentType === 'Level' && !isAbilityIncrease(type))) continue;
    if (!internalId || !parentInternalId) continue;
    const slotKey = `${type}:${parentInternalId}`;
    const index = perParent.get(slotKey) ?? 0;
    perParent.set(slotKey, index + 1);
    treeChoices.push({ type, internalId, parentType, parentInternalId, index, name: attr(el, 'name') ?? '', parentName: attr(parent, 'name') ?? '' });
  }

  // 0.8.318: the power swaps (PowerSwapRecord). The tally carries the same charelems, so only the construction
  // tree's elements are indexed — the replaced power is found only there.
  const powerSwaps: PowerSwapRecord[] = [];
  {
    const treeEls = tags(doc, 'RulesElement').filter(el => !within(el, 'RulesElementTally') && !within(el, 'LootTally'));
    const byCharelem = new Map<string, Xel>();
    for (const el of treeEls) { const ce = attr(el, 'charelem'); if (ce && !byCharelem.has(ce)) byCharelem.set(ce, el); }
    const levelOf = (el: Xel): number => {
      let up: Xel | null = el.parentNode as Xel | null;
      while (up && !(up.nodeName === 'RulesElement' && attr(up, 'type') === 'Level')) up = up.parentNode as Xel | null;
      return up ? parseInt(attr(up, 'name') ?? '', 10) : NaN;
    };
    for (const el of treeEls) {
      const rep = attr(el, 'replaces');
      if (!rep || attr(el, 'type') !== 'Power') continue;
      const old = byCharelem.get(rep);
      const internalId = attr(el, 'internal-id');
      const replacedInternalId = old ? attr(old, 'internal-id') : null;
      if (!old || attr(old, 'type') !== 'Power' || !internalId || !replacedInternalId) continue;
      const level = levelOf(el);
      const replacedLevel = levelOf(old);
      if (isNaN(level) || isNaN(replacedLevel) || replacedLevel >= level) continue;
      powerSwaps.push({ level, internalId, name: attr(el, 'name') ?? '', replacedInternalId, replacedName: attr(old, 'name') ?? '', replacedLevel });
    }
  }

  // Loot groups, preserving composite pairing (base + Magic Item overlay
  // inside one <loot>). Some CB files list every loot twice — dedup by
  // element-name signature.
  //
  // count="0" means the character does NOT own the record. CB keeps those
  // rows around (a renamed or re-levelled item leaves its old entry behind),
  // and importing them put a phantom second copy in the player's gear
  // (tracker p1lc6o7wfzVrbMKETuCe — "Rae's Aegis Potion Pack +2"
  // count="0" beside the real count="1" one). An absent or unreadable count
  // still means one: only an explicit zero drops the row.
  const loot: Dnd4eParsed['loot'] = [];
  const zeroCountLoot: string[] = [];
  const lootSeen = new Set<string>();
  const droppedLoot = new Set<Xel>();
  for (const lootTally of tags(doc, 'LootTally')) {
    for (const l of kids(lootTally, 'loot')) {
      const els: Dnd4eElement[] = [];
      for (const el of kids(l, 'RulesElement')) {
        els.push({
          name: attr(el, 'name') ?? '',
          type: attr(el, 'type') ?? '',
          internalId: attr(el, 'internal-id'),
        });
      }
      if (els.length === 0) continue;
      const parsedCount = parseInt(attr(l, 'count') ?? '', 10);
      const count = isNaN(parsedCount) ? 1 : parsedCount;
      if (count <= 0) {
        droppedLoot.add(l);
        const label = els.map(e => e.name).filter(Boolean).join(' + ');
        if (label && !zeroCountLoot.includes(label)) zeroCountLoot.push(label);
        continue;
      }
      const sig = els.map(e => `${e.type}:${e.name}`).join('|');
      if (lootSeen.has(sig)) continue;
      lootSeen.add(sig);
      loot.push({ count, equipCount: parseInt(attr(l, 'equip-count') ?? '0', 10) || 0, elements: els });
    }
  }

  // Loot (equipment) lives outside the tally — the flat list feeds the
  // legacy no-<loot> path and the "not imported" report. Rows the file says
  // are not owned stay out of it too.
  for (const lootTally of tags(doc, 'LootTally')) {
    for (const el of tags(lootTally, 'RulesElement')) {
      const type = attr(el, 'type') ?? '';
      if (!['Weapon', 'Armor', 'Shield', 'Gear', 'Magic Item', 'Item'].includes(type)) continue;
      const owner = within(el, 'loot');
      if (owner && droppedLoot.has(owner)) continue;
      elements.push({ name: attr(el, 'name') ?? '', type, internalId: attr(el, 'internal-id') });
    }
  }

  // ── Custom linked statistics ─────────────────────────────
  // A defense or skill whose <statadd> carries statlink="<name>" is pointing
  // at a sibling <Stat> that holds the real arithmetic. Nearly every one of
  // those is ours already (half level, ability mods, the class bonus,
  // Improved Defenses …), so the charelem the statadd credits decides: an
  // official id means the interpreter re-derives it and we keep out of the
  // way; anything else is CB-only and would otherwise be lost.
  const byAlias = new Map<string, Xel>();
  for (const st of statBlockStats) {
    for (const a of tags(st, 'alias')) {
      const n = attr(a, 'name');
      if (n && !byAlias.has(n)) byAlias.set(n, st);
    }
  }
  const ownerByCharelem = new Map<string, { internalId: string | null; name: string }>();
  for (const re of tags(doc, 'RulesElement')) {
    const ce = attr(re, 'charelem');
    if (!ce || ownerByCharelem.has(ce)) continue;
    const real = unwrapUserEdit(re);
    ownerByCharelem.set(ce, { internalId: attr(real, 'internal-id'), name: attr(real, 'name') ?? '' });
  }
  const linkedStats: Dnd4eLinkedStat[] = [];
  const danglingStatLinks: Array<{ stat: string; link: string }> = [];
  const linkSeen = new Set<string>();
  for (const st of statBlockStats) {
    // The friendly label the builder's custom-bonus math understands. CB
    // writes both "Reflex Defense" and "Reflex"; the shorter is the one the
    // Customize panel itself uses.
    const target = tags(st, 'alias')
      .map(a => attr(a, 'name') ?? '')
      .filter(n => n && canonicalizeCustomBonusStat(n))
      .sort((a, b) => a.length - b.length)[0];
    if (!target) continue;
    for (const sa of kids(st, 'statadd')) {
      const link = attr(sa, 'statlink');
      if (!link || attr(sa, 'abilmod') === 'true') continue;
      const owner = ownerByCharelem.get(attr(sa, 'charelem') ?? '');
      if (isOfficialId(owner?.internalId ?? null)) continue;
      const key = `${target}|${link}|${attr(sa, 'charelem') ?? ''}`;
      if (linkSeen.has(key)) continue;
      linkSeen.add(key);
      const linked = byAlias.get(link);
      if (!linked) { danglingStatLinks.push({ stat: target, link }); continue; }
      const mult = parseInt(attr(sa, 'value') ?? '', 10);
      const value = (isNaN(mult) ? 1 : mult) * linkedStatTotal(linked, level);
      if (value === 0) continue;
      linkedStats.push({
        stat: target,
        source: link,
        value,
        type: bonusTypeOf(attr(sa, 'type')),
        ownerInternalId: owner?.internalId ?? '',
        ownerName: owner?.name ?? '',
      });
    }
  }

  const biography = {
    gender: textOf(details, 'Gender') || elements.find(e => e.type === 'Gender')?.name || '',
    age: textOf(details, 'Age') ?? '',
    height: textOf(details, 'Height') ?? '',
    weight: textOf(details, 'Weight') ?? '',
    traits: textOf(details, 'Traits') ?? '',
    appearance: textOf(details, 'Appearance') ?? '',
    companions: textOf(details, 'Companions') ?? '',
    backstory: textOf(details, 'Notes') ?? '',
  };

  return {
    name, level, abilities, baseAbilities, elements, loot,
    zeroCountLoot, linkedStats, danglingStatLinks, carriedMoney, storedMoney, treeChoices, grantsChildren, featLevels, nestedPicks,
    ...(Object.keys(bonusPicks).length ? { bonusPicks } : {}),
    ...(Object.values(biography).some(Boolean) ? { biography } : {}),
    ...(powerSwaps.length ? { powerSwaps } : {}),
  };
}

/** Resolve a magic template by exact name into the builder's enchantment
 *  shape (id, enhancement, rules, parsed property effects) — the same
 *  record the ✨ Enchant flow attaches. Null when unresolvable. */
async function resolveEnchantmentByName(name: string): Promise<Record<string, unknown> | null> {
  try {
    // level=30: exact lookups must never be filtered by character level —
    // pre-fix servers default the cap to level 1 and drop every real hit.
    const listRes = await fetchWithBackoff(`${API_BASE}/api/builder/equipment?nameExact=${encodeURIComponent(name)}&limit=1&level=30`);
    if (!listRes.ok) return null;
    const hit = (await listRes.json()).items?.[0];
    if (!hit) return null;
    let detail: any = null;
    try {
      const dRes = await fetchWithBackoff(`${API_BASE}/api/interpreter/equipment-details`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [hit.id] }),
      });
      if (dRes.ok) detail = (await dRes.json()).items?.[0];
    } catch { /* list-row fields only */ }
    const fx = buildPropertyEffects(detail?.property, { rawRules: detail?.rawRules, enhancement: detail?.enhancement });
    return {
      id: hit.id,
      internalId: hit.internalId,
      name: hit.name,
      enhancement: detail?.enhancement ?? undefined,
      goldCost: hit.goldCost ?? detail?.goldCost ?? undefined,
      rawRules: detail?.rawRules ?? undefined,
      ...(fx.length ? { propertyEffects: fx } : {}),
    };
  } catch {
    return null;
  }
}

/** Resolve one internal id against our entries API. */
async function resolveEntry(internalId: string): Promise<{ id: string; internalId: string; name: string; powerUsage?: string | null; powerType?: string | null; level?: number | null; fields?: Record<string, string> | null; className?: string | null } | null> {
  try {
    const res = await fetchWithBackoff(`${API_BASE}/api/entries/${encodeURIComponent(internalId)}`);
    if (!res.ok) return null;
    const data = await res.json();
    const e = data.entry;
    return e ? {
      id: e.id, internalId: e.internalId, name: e.name,
      powerUsage: e.powerUsage ?? e.fields?.['Power Usage'] ?? null,
      powerType: e.powerType ?? e.fields?.['Power Type'] ?? null,
      level: typeof e.level === 'number' ? e.level : null,
      fields: e.fields ?? null,
      className: e.className ?? null,
    } : null;
  } catch {
    return null;
  }
}

/** Last-ditch resolve: an official entry with the exact same name in the
 *  category. House-ruled .parts fork an element's internal-id but keep its
 *  name (a user's Sure Climber), so the id misses while the official
 *  entry sits right there. Callers surface a "matched by name" warning. */
async function resolveByName(name: string, category: string): Promise<{ id: string; internalId: string; name: string; powerUsage?: string | null; powerType?: string | null; level?: number | null; fields?: Record<string, string> | null; className?: string | null } | null> {
  try {
    const res = await fetchWithBackoff(`${API_BASE}/api/search?q=${encodeURIComponent(name)}&category=${category}&limit=5`);
    if (!res.ok) return null;
    const items: Array<{ entry?: Record<string, unknown> }> = (await res.json()).items ?? [];
    const hit = items.map(r => r.entry).find(e => typeof e?.name === 'string' && e.name.toLowerCase() === name.toLowerCase());
    if (!hit?.internalId) return null;
    // Re-resolve through the entries endpoint for the full shape (fields etc.).
    return resolveEntry(hit.internalId as string);
  } catch {
    return null;
  }
}

const byType = (els: Dnd4eElement[], ...types: string[]) =>
  els.filter(e => types.includes(e.type));

/** Search category for an element type, for name matching. */
const SEARCH_CATEGORY: Record<string, string> = {
  'Class Feature': 'class-feature', 'Racial Trait': 'racial-trait', 'Power': 'power', 'Feat': 'feat',
  'Build': 'build', 'Trait Package': 'trait-package', 'Familiar': 'familiar', 'Companion': 'companion',
  'Deity': 'deity', 'Paragon Path': 'paragon-path', 'Epic Destiny': 'epic-destiny', 'Theme': 'theme',
};

/**
 * Ids in the construction tree that our data files under ANOTHER id, matched by exact name and type. A save
 * written with the official data pack names a Hunter's Archery Style ID_FMP_CLASS_FEATURE_3322 where our
 * data (and CBLoader's merged rules) has ID_DBB_CLASS_FEATURE_100010, so the Bow Hunter chosen under it was
 * keyed to an element the builder never offers and was lost (Hunter_1.dnd4e, 0.8.317). Known ids are found
 * with one bundles request per 20; only the unknown ones are searched by name. An id with no exact-name match
 * is left as it is.
 *
 * 0.8.318: the qualifier can sit on OUR side too — the official pack's "Level 17 Aspect of the Wild" is ours
 * "Level 17 Aspect of the Wild (Hunter)", beside a "(Scout)" twin — so a name that matches nothing exactly is
 * matched to the one entry named `<name> (<class>)` for one of the character's own classes (`classWords`: the
 * file's Class, Hybrid Class and CountsAsClass names). Two such entries for the character's classes, or none, and
 * the id is left as it is.
 */
export async function remapUnknownIds(
  choices: ReadonlyArray<Dnd4eTreeChoice>,
  classWords: ReadonlyArray<string> = [],
  /** 0.8.349: the file's class, hybrid halves and race (their ids as the file writes them); see `closureTwins`. */
  rootIds: ReadonlyArray<string> = [],
  /** 0.8.351 (E-EXPORT2): an id one of the player's subscribed homebrew packs knows (a .part's own CBLoader id —
   *  buildImportPayload's resolveFallback). It is that pack's element and is never matched onto an official one by
   *  name: before this, a homebrew element sharing a name with an official one in its category was re-keyed to the
   *  official element by the name search. */
  homebrewKnows?: (id: string) => boolean,
  /** 0.8.353 (E-EXPORT3): the roots' own names and types (the file's Class / Race elements), so a root our data files
   *  under another id is found by name before its closure is read. */
  rootElements: ReadonlyArray<{ internalId?: string | null; name?: string | null; type?: string | null }> = [],
): Promise<Map<string, string>> {
  const named = new Map<string, { name: string; type: string }>();
  const ours = (id: string) => /^ID_/.test(id) && !homebrewKnows?.(id);
  for (const c of choices) {
    if (c.name && ours(c.internalId)) named.set(c.internalId, { name: c.name, type: c.type });
    if (c.parentName && ours(c.parentInternalId)) named.set(c.parentInternalId, { name: c.parentName, type: c.parentType });
  }
  for (const r of rootElements) {
    if (r.internalId && r.name && r.type && ours(r.internalId) && !named.has(r.internalId)) named.set(r.internalId, { name: r.name, type: r.type });
  }
  const out = new Map<string, string>();
  const ids = [...named.keys()];
  if (ids.length === 0) return out;
  const known = new Set<string>();
  try {
    for (let i = 0; i < ids.length; i += 20) {
      const res = await fetchWithBackoff(`${API_BASE}/api/interpreter/entry-bundles`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ids.slice(i, i + 20) }),
      });
      if (!res.ok) return out;
      for (const e of ((await res.json()) as { entries?: Array<{ internalId?: string }> }).entries ?? []) if (e.internalId) known.add(e.internalId);
    }
  } catch { return out; }
  // 0.8.349: the character's own class and race first — name (and so level: "Level 7 Aspect of the Wild") within the
  // grant closure, before any search. See `closureTwins`.
  const fileRoots = [...new Set(rootIds.filter(id => /^ID_/.test(id)))];
  // 0.8.353 (E-EXPORT3): a root our data files under another id (a community-pack class "ID_CMTY_CLASS_FIGHTER" in the
  // file, the official ID_FMP_CLASS_3 in ours) is found by its exact name first, and the closure is read from OUR id —
  // before, the closure of an unknown root came back empty and every feature under it fell to the name search, which
  // takes the first exact name another class may also use. See tests/unit/import-dnd4e-community-closure-1106.test.ts.
  const roots: string[] = [];
  for (const id of fileRoots) {
    const n = named.get(id);
    const category = n && !known.has(id) && !homebrewKnows?.(id) ? ROOT_SEARCH_CATEGORY[n.type] : undefined;
    const ourId = category && n ? await exactNameId(n.name, category) : null;
    if (ourId && ourId !== id) { out.set(id, ourId); roots.push(ourId); } else roots.push(id);
  }
  if (roots.length) {
    try {
      const res = await fetchWithBackoff(`${API_BASE}/api/interpreter/entry-bundles`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: roots.slice(0, 20) }),
      });
      if (res.ok) {
        const closure = (((await res.json()) as { entries?: ClosureEntry[] }).entries ?? []).filter(e => !!e?.internalId);
        for (const [from, to] of closureTwins(named, known, closure)) out.set(from, to);
      }
    } catch { /* the searches below still run */ }
  }
  // 0.8.351 (E-EXPORT2): an option outside the closure (Bow Hunter, chosen under the Hunter's Archery Style) is matched
  // among the options of the select it was chosen in — its parent's select, read from the parent's OWN id (ours, once
  // the closure step mapped it) — before any name search. See `optionTwins`.
  try {
    const parentOf = new Map<string, string>();
    for (const c of choices) if (/^ID_/.test(c.internalId) && /^ID_/.test(c.parentInternalId)) parentOf.set(c.internalId, c.parentInternalId);
    const waiting = ids.filter(id => !out.has(id) && !known.has(id) && parentOf.has(id));
    const ourParents = [...new Set(waiting.map(id => out.get(parentOf.get(id)!) ?? parentOf.get(id)!))];
    if (ourParents.length) {
      const parentRules = new Map<string, Array<{ tag?: string; attrs?: Record<string, string> }>>();
      for (let i = 0; i < ourParents.length; i += 20) {
        const res = await fetchWithBackoff(`${API_BASE}/api/interpreter/entry-bundles`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: ourParents.slice(i, i + 20) }),
        });
        if (!res.ok) break;
        for (const e of ((await res.json()) as { entries?: Array<{ internalId?: string; rules?: Array<{ tag?: string; attrs?: Record<string, string> }> }> }).entries ?? []) {
          if (e.internalId && ourParents.includes(e.internalId)) parentRules.set(e.internalId, e.rules ?? []);
        }
      }
      const optionCache = new Map<string, ClosureEntry[]>();
      const optionsOf = async (category: string, type: string): Promise<ClosureEntry[]> => {
        const key = `${category}|${type}`;
        if (!optionCache.has(key)) {
          let opts: ClosureEntry[] = [];
          try {
            const res = await fetchWithBackoff(`${API_BASE}/api/interpreter/category-options/${encodeURIComponent(category)}?type=${encodeURIComponent(type)}`);
            if (res.ok) opts = (((await res.json()) as { options?: ClosureEntry[] }).options ?? []).filter(o => !!o?.internalId);
          } catch { /* the search below still runs */ }
          optionCache.set(key, opts);
        }
        return optionCache.get(key)!;
      };
      const optionsByParent = new Map<string, ClosureEntry[]>();
      for (const [pid, rules] of parentRules) {
        const all: ClosureEntry[] = [];
        for (const r of rules) {
          const cat = (r.attrs?.Category ?? r.attrs?.category ?? '').trim();
          if (r.tag !== 'select' || !r.attrs?.type || !cat || /^\$\$/.test(cat)) continue;
          for (const o of await optionsOf(cat, r.attrs.type)) all.push({ ...o, elementType: o.elementType ?? r.attrs.type });
        }
        optionsByParent.set(pid, all);
      }
      for (const [from, to] of optionTwins(named, waiting, id => out.get(parentOf.get(id)!) ?? parentOf.get(id)!, optionsByParent)) out.set(from, to);
    }
  } catch { /* the searches below still run */ }
  const unknown = ids.filter(id => !out.has(id) && !known.has(id) && SEARCH_CATEGORY[named.get(id)!.type] && named.get(id)!.name);
  // A few at a time: a save written with the official pack can name a couple of dozen ids ours files
  // elsewhere, and one burst of searches is what the API's per-client limit refuses.
  for (let i = 0; i < unknown.length; i += 4) {
    await Promise.all(unknown.slice(i, i + 4).map(async id => {
      const { name, type } = named.get(id)!;
      const category = SEARCH_CATEGORY[type];
      // An older pack qualifies shared options with their class ("Mountain Guide (Ranger)", "Aspects of the Wild
      // (Hunter)") where ours names the shared element plainly; the qualifier is dropped only when the exact name
      // misses, and only when it names a class — "(Hybrid)" or "(Secondary Power)" names a different element.
      const qualifier = /\s*\(([^)]*)\)\s*$/.exec(name);
      const hit = await exactNameId(name, category)
        ?? (qualifier && CLASS_QUALIFIERS.has(qualifier[1].trim().toLowerCase()) ? await exactNameId(name.slice(0, qualifier.index), category) : null)
        ?? (!qualifier ? await classQualifiedNameId(name, category, classWords) : null);
      if (hit && hit !== id) out.set(id, hit);
    }));
  }
  return out;
}

/** 0.8.353 (E-EXPORT3): the search category of a closure root (the character's class or race). */
const ROOT_SEARCH_CATEGORY: Record<string, string> = { Class: 'class', Race: 'race' };

/** An element of the character's class or race grant closure (an entry-bundles row). */
export interface ClosureEntry { internalId: string; name: string; elementType?: string }

/** A name with a class qualifier dropped ("Aspects of the Wild (Hunter)" and "Aspects of the Wild" read alike) —
 *  only a CLASS qualifier: "(Hybrid)" or "(Sun)" names a different element. */
function closureName(name: string): string {
  const t = name.trim().toLowerCase();
  const m = /^(.*?)\s*\(([^)]*)\)\s*$/.exec(t);
  return m && CLASS_QUALIFIERS.has(m[2].trim()) ? m[1].trim() : t;
}

/**
 * 0.8.349 (official-id vs community-id saves): a file's element matched to the ONE element of the same type and name
 * in the character's own class/race grant closure. The name carries the level ("Level 7 Aspect of the Wild"), so the
 * match is name and level within the class, and a twin another class files under the same name is never the answer —
 * the search below takes the first exact name it is handed. A file id we do not know at all is matched this way
 * first; one we DO know but that is not in the closure is matched only across id families (the official pack's
 * ID_FMP_* against our community ID_DBB_* / ID_WOG_* element, or back) — a character built on a community class
 * names features our class grants under another id, and its choices were keyed to an element the builder never
 * offers. Two candidates, or none, and the id is left as it is.
 */
export function closureTwins(
  named: ReadonlyMap<string, { name: string; type: string }>,
  known: ReadonlySet<string>,
  closure: ReadonlyArray<ClosureEntry>,
): Map<string, string> {
  const out = new Map<string, string>();
  const inClosure = new Set(closure.map(e => e.internalId));
  const official = (id: string) => /^ID_FMP_/.test(id);
  for (const [id, { name, type }] of named) {
    if (!name || inClosure.has(id)) continue;
    const key = closureName(name);
    const hits = [...new Set(closure
      .filter(e => e.internalId !== id && (e.elementType ?? '') === type && closureName(e.name) === key)
      .map(e => e.internalId))];
    if (hits.length !== 1) continue;
    if (known.has(id) && official(id) === official(hits[0])) continue;
    out.set(id, hits[0]);
  }
  return out;
}

/**
 * 0.8.351 (E-EXPORT2): a file's chosen option matched to the ONE option of the same type and name that its parent's
 * select offers in our data (`optionsByParent`: our parent id → the options of its selects, from
 * /api/interpreter/category-options). The parent is read by id — ours, once the closure step mapped it (the official
 * pack's Archery Style ID_FMP_CLASS_FEATURE_3322 → our ID_DBB_CLASS_FEATURE_100010) — so Bow Hunter is found as the
 * Archery Style's own option, never a same-named element elsewhere. Two candidates, or none, and the id is left for
 * the name search.
 */
export function optionTwins(
  named: ReadonlyMap<string, { name: string; type: string }>,
  ids: readonly string[],
  ourParentOf: (id: string) => string | undefined,
  optionsByParent: ReadonlyMap<string, readonly ClosureEntry[]>,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const id of ids) {
    const n = named.get(id);
    const parent = ourParentOf(id);
    if (!n?.name || !parent) continue;
    const key = closureName(n.name);
    const hits = [...new Set((optionsByParent.get(parent) ?? [])
      .filter(o => o.internalId !== id && (!o.elementType || o.elementType === n.type) && closureName(o.name) === key)
      .map(o => o.internalId))];
    if (hits.length === 1) out.set(id, hits[0]);
  }
  return out;
}

/** The internal-id of the one entry of this category named `<name> (<class>)` for one of `classWords` (0.8.318; see
 *  `remapUnknownIds`), or null when there is none or more than one. */
async function classQualifiedNameId(name: string, category: string, classWords: ReadonlyArray<string>): Promise<string | null> {
  const mine = new Set(classWords.map(w => w.trim().toLowerCase().replace(/^hybrid\s+/, '')).filter(w => CLASS_QUALIFIERS.has(w)));
  if (mine.size === 0) return null;
  try {
    const res = await fetchWithBackoff(`${API_BASE}/api/search?q=${encodeURIComponent(name.trim())}&category=${category}&limit=10`);
    if (!res.ok) return null;
    const items: Array<{ entry?: Record<string, unknown> }> = (await res.json()).items ?? [];
    const base = name.trim().toLowerCase();
    const hits = items.map(r => r.entry).filter((e): e is Record<string, unknown> => {
      const m = typeof e?.name === 'string' ? /^(.*?)\s*\(([^)]*)\)\s*$/.exec(e.name) : null;
      return !!m && m[1].trim().toLowerCase() === base && mine.has(m[2].trim().toLowerCase()) && typeof e?.internalId === 'string';
    });
    const ids = [...new Set(hits.map(e => e.internalId as string))];
    return ids.length === 1 ? ids[0] : null;
  } catch {
    return null;
  }
}

/** Class and Essentials build names an older data pack puts in parentheses after a shared option's name. */
const CLASS_QUALIFIERS = new Set([
  'ardent', 'artificer', 'assassin', 'avenger', 'barbarian', 'bard', 'battlemind', 'binder', 'blackguard', 'bladesinger',
  'cavalier', 'cleric', 'druid', 'elementalist', 'executioner', 'fighter', 'hexblade', 'hunter', 'invoker', 'knight',
  'mage', 'monk', 'paladin', 'psion', 'ranger', 'rogue', 'runepriest', 'scout', 'seeker', 'sentinel', 'shaman',
  "sha'ir", 'skald', 'slayer', 'sorcerer', 'swordmage', 'thief', 'vampire', 'warden', 'warlock', 'warlord', 'warpriest',
  'witch', 'wizard', 'berserker', 'protector', 'druid (protector)', 'warlock (binder)', 'warlock (hexblade)',
]);

/** The internal-id of the one entry of this category named exactly `name` (one search request, no entry read). */
async function exactNameId(name: string, category: string): Promise<string | null> {
  try {
    const res = await fetchWithBackoff(`${API_BASE}/api/search?q=${encodeURIComponent(name.trim())}&category=${category}&limit=5`);
    if (!res.ok) return null;
    const items: Array<{ entry?: Record<string, unknown> }> = (await res.json()).items ?? [];
    const hit = items.map(r => r.entry).find(e => typeof e?.name === 'string' && e.name.toLowerCase() === name.trim().toLowerCase());
    return typeof hit?.internalId === 'string' ? hit.internalId : null;
  } catch {
    return null;
  }
}

/** What the nested feats and powers are to the element they sit under (see `Dnd4eParsed.nestedPicks`).
 *  `granted`: the parent's rules grant it (the builder regrants it; `<parent>><id>` pairs as well, to keep
 *  them out of the answers). `answers`: a power the parent's inline power select takes — a Slayer's stance
 *  (its category names the feature), a wizard's cantrips (the feature's only such select, category a tag),
 *  a pact boon's at-will — which `answerGrantsSelects` answers once the builder has emitted the select.
 *  Everything else is a pick. A select laid out as a Powers-step slot ("$$CLASS,at-will,1", a multiclass
 *  feat's "ID_FMP_CLASS_4,at-will,1") keeps its power a pick. */
async function grantedByParent(
  nested: ReadonlyArray<{ internalId: string; parentInternalId: string; type?: string; parentType?: string; ourId?: string }>,
  extraParents: readonly string[] = [],
): Promise<{ granted: Set<string>; grantedPairs: Set<string>; answers: Set<string>; selectTypesOf: Map<string, Set<string>> }> {
  const out = { granted: new Set<string>(), grantedPairs: new Set<string>(), answers: new Set<string>(), selectTypesOf: new Map<string, Set<string>>() };
  const parents = [...new Set([...nested.map(n => n.parentInternalId), ...extraParents].filter(id => /^ID_/.test(id)))];
  if (parents.length === 0) return out;
  const rulesOf = new Map<string, { grants: Set<string>; powerSelects: string[] }>();
  try {
    for (let i = 0; i < parents.length; i += 20) {
      const res = await fetchWithBackoff(`${API_BASE}/api/interpreter/entry-bundles`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: parents.slice(i, i + 20) }),
      });
      if (!res.ok) return out;
      const data = await res.json() as { entries?: Array<{ internalId?: string; rules?: Array<{ tag?: string; attrs?: Record<string, string> }> }> };
      for (const e of data.entries ?? []) {
        if (!e.internalId) continue;
        const grants = new Set<string>();
        const powerSelects: string[] = [];
        const selectTypes = new Set<string>();
        out.selectTypesOf.set(e.internalId, selectTypes);
        for (const r of e.rules ?? []) {
          if (r.tag === 'grant' && r.attrs?.name) grants.add(r.attrs.name);
          if (r.tag === 'select' && r.attrs?.type) selectTypes.add(r.attrs.type);
          if (r.tag === 'select' && r.attrs?.type === 'Power') {
            const cat = (r.attrs.Category ?? r.attrs.category ?? '').trim();
            if (isInlinePowerCategory(cat)) powerSelects.push(cat);
          }
        }
        rulesOf.set(e.internalId, { grants, powerSelects });
      }
    }
  } catch { return out; }
  for (const n of nested) {
    const rules = rulesOf.get(n.parentInternalId);
    if (!rules) continue;
    // The parent's rules name our id; an official-pack save may file the child under another (`ourId`).
    const ourId = n.ourId ?? n.internalId;
    if (rules.grants.has(ourId)) {
      out.granted.add(n.internalId);
      out.grantedPairs.add(`${n.parentInternalId}>${n.internalId}`);
      continue;
    }
    if (n.type !== 'Power' || !POWER_ANSWER_PARENTS.has(n.parentType ?? '') || rules.powerSelects.length === 0) continue;
    const listed = rules.powerSelects.some(cat => {
      const ids = cat.split('|').map(s => s.trim());
      return ids.includes(n.parentInternalId) || ids.includes(ourId);
    });
    if (listed || rules.powerSelects.length === 1) out.answers.add(n.internalId);
  }
  return out;
}

/** Resolved shape for the homebrew fallback (subset of a picker ListItem). */
export interface FallbackEntry {
  id: string;
  internalId: string;
  name: string;
  powerUsage?: string | null;
  powerType?: string | null;
  level?: number | null;
  /** Race/theme name for grant-source powers; homebrew rarely sets it. */
  className?: string | null;
  /** 0.8.362 (rDFVv6dE): a homebrew ITEM's list columns and card fields, so the loot importer can build its
   *  row (utils/homebrewInventoryRow.ts). Absent on the other kinds. */
  category?: string | null;
  magicItemType?: string | null;
  itemSlot?: string | null;
  goldCost?: number | null;
  fields?: Record<string, string> | null;
}

/** Build a v3 builder payload from parsed .dnd4e data (resolves ids via API).
 *  `resolveFallback` (optional) is consulted when the official compendium
 *  doesn't know an internal-id — subscribed homebrew packs imported from
 *  .part files keep their CBLoader ids, so a user's own homebrew elements
 *  resolve instead of landing in the unmapped list. */
export async function buildImportPayload(
  parsed: Dnd4eParsed,
  resolveFallback?: (internalId: string) => FallbackEntry | null,
): Promise<Dnd4eImportResult> {
  const report: ImportReport = { mapped: 0, unmapped: [], warnings: [] };
  const els = parsed.elements;
  let homebrewMatched = 0;
  /** internal-ids AS THE FILE WRITES THEM for every pick that resolved into
   *  the build. A custom linked statistic credited to one of these is the
   *  interpreter's to re-derive from that element's own rules; only the rest
   *  ride along as explicit bonuses (see the linked-stat block below). */
  const resolvedFileIds = new Set<string>();
  /** Lower-cased names of the same picks, for the one case an id cannot
   *  answer: older exports write Race/Class/Path rows name-only, so a
   *  statlink attributed to one of those cites an element with no
   *  internal-id at all. Consulted ONLY when the file gives no id. */
  const resolvedFileNames = new Set<string>();
  const markResolved = (el: Dnd4eElement) => {
    if (el.internalId) resolvedFileIds.add(el.internalId);
    if (el.name) resolvedFileNames.add(el.name.toLowerCase());
  };

  const resolveWithFallback = async (internalId: string) => {
    const official = await resolveEntry(internalId);
    if (official) return official;
    const hb = resolveFallback?.(internalId) ?? null;
    if (hb) homebrewMatched++;
    return hb;
  };

  const firstId = (...types: string[]): string | null => {
    const el = byType(els, ...types)[0];
    if (!el) return null;
    if (!el.internalId) { report.unmapped.push(el); return null; }
    report.mapped++;
    markResolved(el);
    return el.internalId;
  };

  /** firstId + exact-name fallback: older exports (and some third-party
   *  tools) write Race/Class elements name-only. */
  const firstIdOrName = async (category: string, ...types: string[]): Promise<string | null> => {
    const el = byType(els, ...types)[0];
    if (!el) return null;
    if (el.internalId) { report.mapped++; markResolved(el); return el.internalId; }
    const entry = el.name ? await resolveByName(el.name, category) : null;
    if (entry) {
      report.mapped++;
      markResolved(el);
      report.warnings.push(`"${el.name}" (${el.type}) carried no id — matched by name.`);
      return entry.internalId;
    }
    report.unmapped.push(el);
    return null;
  };

  const raceInternalId = await firstIdOrName('race', 'Race');
  // Hybrid characters carry TWO 'Hybrid Class' elements and no plain
  // 'Class'. The builder models that as the synthetic Hybrid class plus two
  // resolved Hybrid Class choices (the same keys InlineChoices writes) —
  // stuffing the first half into classInternalId produced a class step that
  // knew nothing (Discord 2026-07-29).
  const importedChoices: Record<string, string> = {};
  /** File id → our id for elements matched by name; choices nested under them are re-keyed to match. */
  const idRemap = new Map<string, string>();
  const hybridHalves = [...new Set(byType(els, 'Hybrid Class')
    .map(e => e.internalId).filter(Boolean) as string[])];
  let classInternalId = await firstIdOrName('class', 'Class');
  // The offline builder itself writes the synthetic class too (`Class: Hybrid`, ID_INTERNAL_CLASS_HYBRID)
  // with the two halves nested under it; the halves still have to be recorded (0.8.317: a real Fighter/
  // Executioner 21 came in with neither half, HP 20 of 133).
  if ((!classInternalId || classInternalId === 'ID_INTERNAL_CLASS_HYBRID') && hybridHalves.length > 0) {
    classInternalId = 'ID_INTERNAL_CLASS_HYBRID';
    for (const [i, id] of hybridHalves.slice(0, 2).entries()) {
      // Some halves live under another id here than in the builder's own data (the builder's Hybrid
      // Executioner is ID_FMP_HYBRID_CLASS_891; ours came from Dragon 400 as ID_CDJ_HYBRID_CLASS_40001).
      // An id we do not know falls back to the exact name, as Race/Class rows do.
      let useId = id;
      if (!(await resolveWithFallback(id))) {
        const el = byType(els, 'Hybrid Class').find(e => e.internalId === id);
        const byName = el?.name ? await resolveByName(el.name, 'class') : null;
        if (byName) {
          useId = byName.internalId;
          idRemap.set(id, useId);
          report.warnings.push(`"${el!.name}" (Hybrid Class) is filed under another id here — matched by name.`);
        }
      }
      importedChoices[`Hybrid Class:ID_INTERNAL_CLASS_HYBRID:${i}`] = useId;
      resolvedFileIds.add(id);
      report.mapped++;
    }
    if (hybridHalves.length === 1) {
      report.warnings.push('Only one hybrid half was found in the file — pick the second on the Class step.');
    }
  }
  // Choices the construction tree answers by nesting (class-feature options, a chosen racial trait, the
  // familiar, the class build, the background benefit) land as the store's own resolved-choice keys, so
  // the builder evaluates them the way it evaluates its own picks. A key the hybrid block already set wins.
  // Ids filed under another id here (an official-pack save's class features) are matched by name first.
  // The character's own class words, for an option ours files under "<name> (<class>)" (0.8.318).
  const classWords = byType(els, 'Class', 'Hybrid Class', 'CountsAsClass').map(e => e.name).filter(Boolean);
  const rootIds = byType(els, 'Class', 'Hybrid Class', 'Race').map(e => e.internalId).filter((id): id is string => !!id);
  const nameRemap = await remapUnknownIds([...(parsed.treeChoices ?? []), ...(parsed.grantsChildren ?? [])], classWords, rootIds,
    id => !!resolveFallback?.(id), byType(els, 'Class', 'Race'));
  for (const [from, to] of nameRemap) if (!idRemap.has(from)) idRemap.set(from, to);
  const remapChoice = (c: Dnd4eTreeChoice): Dnd4eTreeChoice => ({
    ...c,
    internalId: idRemap.get(c.internalId) ?? c.internalId,
    parentInternalId: idRemap.get(c.parentInternalId) ?? c.parentInternalId,
  });
  // A feat or power the file nests under an element that GRANTS it (its parent's rules carry a `grant` for
  // it) is the builder's own to regrant, never a pick: Two-Weapon Defense under a Tempest fighter's
  // technique, a witch's Arcane Familiar, Hunter's Quarry under Warrior of the Wild. Taken as picks, they
  // spent a feat slot or a power slot and came out a second time at the root of the export (0.8.317).
  // A power that answers its parent's inline power select (a wizard's cantrips) is held back from the picks
  // and answered once the builder has emitted the select; see `answerGrantsSelects`. The same read tells
  // which parents select a language at all.
  const languageParents = (parsed.treeChoices ?? []).filter(c => c.type === 'Language').map(c => idRemap.get(c.parentInternalId) ?? c.parentInternalId);
  const bonusParents = Object.keys(parsed.bonusPicks ?? {}).map(k => k.slice(k.indexOf(':') + 1)).map(id => idRemap.get(id) ?? id);
  const nestedRoles = await grantedByParent((parsed.nestedPicks ?? []).map(n => ({
    ...n, parentInternalId: idRemap.get(n.parentInternalId) ?? n.parentInternalId, ourId: idRemap.get(n.internalId) ?? n.internalId,
  })), [...languageParents, ...bonusParents]);
  const grantedIds = nestedRoles.granted;
  const answerIds = nestedRoles.answers;
  // A language under an element answers that element's Language select (a Human's "one other language"); an
  // element that grants its language outright (Transcendent Blessing's Supernal) has no select for it to
  // answer, and the key it made was an orphan choice. Kept when the parent's rules could not be read.
  const selectsLanguage = (parentId: string) => {
    const types = nestedRoles.selectTypesOf.get(parentId);
    return !types || types.has('Language');
  };
  const treeResolved = treeChoicesToResolved((parsed.treeChoices ?? []).map(remapChoice)
    .filter(c => c.type !== 'Language' || selectsLanguage(c.parentInternalId)));
  let treeMapped = 0;
  for (const [k, v] of Object.entries(treeResolved)) {
    if (k in importedChoices) continue;
    importedChoices[k] = v;
    if (!k.match(/:\d+$/)) treeMapped++;
  }
  report.mapped += treeMapped;
  const paragonPathInternalId = await firstIdOrName('paragon-path', 'Paragon Path');
  const epicDestinyInternalId = await firstIdOrName('epic-destiny', 'Epic Destiny');
  // Backgrounds and themes share CB's ID_FMP_* id scheme and land on the
  // Details step; the benefit choice (Background Choice) comes through the
  // tree when the file nests it, and still needs re-picking when it does not.
  const backgroundInternalId = await firstIdOrName('background', 'Background');
  const themeInternalId = await firstIdOrName('theme', 'Theme');
  // The deity sits in the tally like any element (Zehir = ID_FMP_DEITY_46); the store keeps its id in
  // `deityName`. It was left behind before 0.8.317, so a cleric's domain grants went with it.
  const deityInternalId = await firstIdOrName('deity', 'Deity');
  if (backgroundInternalId && !Object.keys(treeResolved).some(k => k.startsWith('Background Choice:'))) {
    report.warnings.push('Background imported — re-pick its benefit choice on the Details step (this file did not carry the pick).');
  }


  // Feats — resolve to entries for {id, internalId, name}
  const selectedFeats: Array<{ id: string; internalId: string; name: string }> = [];
  await Promise.all(byType(els, 'Feat').map(async (el) => {
    if (el.internalId && grantedIds.has(el.internalId)) { markResolved(el); report.mapped++; return; }
    let entry = el.internalId ? await resolveWithFallback(el.internalId) : null;
    if (!entry && el.name) {
      entry = await resolveByName(el.name, 'feat');
      if (entry) report.warnings.push(`"${el.name}" carried a modified id (house rules?) — matched the official feat by name.`);
    }
    if (entry) {
      selectedFeats.push({ id: entry.id, internalId: entry.internalId, name: entry.name });
      markResolved(el);
      report.mapped++;
    } else report.unmapped.push(el);
  }));
  // The fetches above finish in any order; the feat list is the schedule the export and the builder read,
  // so order it by the level each feat sits under in the construction tree, then by file order.
  const featOrder = new Map(byType(els, 'Feat').map((e, i) => [e.internalId ?? e.name, i] as const));
  const featLevel = (id: string) => parsed.featLevels?.[id] ?? 99;
  selectedFeats.sort((a, b) => featLevel(a.internalId) - featLevel(b.internalId)
    || (featOrder.get(a.internalId) ?? 999) - (featOrder.get(b.internalId) ?? 999));

  // Powers — resolve + slot. Utility powers group by POWER TYPE (class
  // utilities and skill powers carry ordinary usages like "Encounter"), and
  // slots fill lowest-level-first to match the builder's slot order.
  // Race- and theme-granted powers never occupy class power slots: the
  // race/theme replay grants them, and slotting them shifted every class
  // power one slot down (Nature's Mask claimed the Utility 2 slot,
  // Running Slash claimed Encounter 1). Their compendium rows carry the
  // race/theme as className — match against the file's Race/Theme elements.
  // B4rmS8ppOOlYPmbL0QlL: the paragon path's and epic destiny's powers are grants too — they were
  // slotted, the replay granted them again, and eleven cards drew twice across two files. isGrantedPower
  // (importPowerSlots.ts) holds the rule; the race/theme skip now also keeps a leveled racial or theme
  // utility (a real pick) instead of dropping it. Class-feature powers stay picks (a class entry that does
  // not grant the feature yet would otherwise lose the card); the sheet dedupes the doubled ones.
  const lcName = (e: Dnd4eElement) => e.name.trim().toLowerCase();
  // 0.8.285 (a user's Warden, Discord): the powers the class grants through its own feature tree — the
  // interpreter's bundle for the class (and each hybrid half) lists them transitively: Warden's Fury and
  // Warden's Grasp for a Warden, Assassin's Shroud and Shadow Step for an Assassin (Shade Form is NOT in that
  // bundle, so it stays a pick, as 0.8.279 wants). One request; a failure leaves the older rules in charge.
  const classGranted = new Set<string>();
  const grantRoots = [classInternalId, ...hybridHalves.slice(0, 2)]
    .filter((id): id is string => !!id && id !== 'ID_INTERNAL_CLASS_HYBRID');
  if (grantRoots.length > 0) {
    try {
      const res = await fetchWithBackoff(`${API_BASE}/api/interpreter/entry-bundles`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: grantRoots }),
      });
      if (res.ok) {
        const data = await res.json() as { entries?: Array<{ internalId?: string; elementType?: string }> };
        for (const e of data.entries ?? []) {
          if (e.elementType === 'Power' && e.internalId) classGranted.add(e.internalId);
        }
      }
    } catch { /* offline or a homebrew-only class: the name rules below still apply */ }
  }
  const grantSources: GrantSources = {
    raceTheme: new Set(byType(els, 'Race', 'Theme').map(lcName).filter(Boolean)),
    pathDestiny: new Set(byType(els, 'Paragon Path', 'Epic Destiny').map(lcName).filter(Boolean)),
    classGranted,
  };
  const resolvedPowers: ResolvedImportPower[] = [];
  // 0.8.332: the character's own class names (hybrid halves included), for the feature-card skip above.
  const ownClassNames = new Set(byType(els, 'Class', 'Hybrid Class').map(lcName).filter(Boolean).flatMap(n => [n, n.replace(/^hybrid\s+/, '')]));
  await Promise.all(byType(els, 'Power').map(async (el) => {
    let entry = el.internalId ? await resolveWithFallback(el.internalId) : null;
    if (!entry && el.name) {
      entry = await resolveByName(el.name, 'power');
      if (entry) report.warnings.push(`"${el.name}" carried a modified id (house rules?) — matched the official power by name.`);
    }
    if (!entry) { report.unmapped.push(el); return; }
    // Skip universal actions CB tallies for everyone
    if (/basic attack|bull rush|grab|opportunity|second wind|aid an/i.test(entry.name)) return;
    markResolved(el);
    if (el.internalId && grantedIds.has(el.internalId)) { report.mapped++; return; }
    // Counted when the builder takes the answer (BuilderPage), or reported there when it cannot.
    if (el.internalId && answerIds.has(el.internalId)) return;
    // A sub-power another power grants (Form of the Relentless Panther Attack) or a power the class's own
    // features grant is the replay's card, never a numbered pick.
    if (isSubPower(entry) || isGrantedPower(entry, grantSources)) {
      report.mapped++;
      return;
    }
    // 0.8.332: a familiar's card or another class's cantrip — a feat's grant, never a slot pick.
    if (isFeatGrantedCard(entry, ownClassNames)) {
      report.mapped++;
      return;
    }
    resolvedPowers.push({
      id: entry.id, internalId: entry.internalId, name: entry.name,
      level: entry.level ?? null,
      usage: classifyPowerUsage(entry.powerType, entry.powerUsage),
    });
    report.mapped++;
  }));
  const selectedPowers = assignPowerSlots(resolvedPowers);

  // Skills by name (names are enough) — but only CANONICAL skill names.
  // CBLoader house content can tally "Skill Training" elements under
  // custom names; those became invisible phantom picks that inflated the
  // Skills counter with no checkbox to uncheck (tracker tKmaPzJ0).
  const { ALL_SKILLS } = await import('@heroic4e/shared/rules/constants.js');
  const skillTallies = byType(els, 'Skill Training').map(e => e.name.replace(/ Training$/i, '')).filter(Boolean);
  const trainedSkills = skillTallies.filter(n => (ALL_SKILLS as readonly string[]).includes(n));
  for (const odd of skillTallies.filter(n => !(ALL_SKILLS as readonly string[]).includes(n))) {
    report.warnings.push(`Skill Training "${odd}" isn't a standard skill — skipped (house content?).`);
  }

  // The race's bonus-select answers the file nests (Human Bonus Feat / Bonus Skill) become the store's records
  // (utils/raceBonusPicks.ts) — only for a feat that was imported and a skill that is trained here, and never
  // over a key something above already set.
  // An official-pack save's ids are mapped like every tree choice's, a feat the trait GRANTS is no answer, and
  // a trait whose rules have no select of that type answers nothing (its rules unread: kept, as before).
  for (const [rawKey, rawValue] of Object.entries(parsed.bonusPicks ?? {})) {
    const sep = rawKey.indexOf(':');
    const type = rawKey.slice(0, sep);
    const traitId = idRemap.get(rawKey.slice(sep + 1)) ?? rawKey.slice(sep + 1);
    const k = `${type}:${traitId}`;
    const v = type === 'Feat' ? (idRemap.get(rawValue) ?? rawValue) : rawValue;
    if (k in importedChoices) continue;
    if (type === 'Feat' && nestedRoles.grantedPairs.has(`${traitId}>${rawValue}`)) continue;
    const selects = nestedRoles.selectTypesOf.get(traitId);
    if (selects && !selects.has(type)) continue;
    const ok = type === 'Feat'
      ? selectedFeats.some(f => f.internalId === v)
      : trainedSkills.includes(v);
    if (ok) importedChoices[k] = v;
  }

  // Rituals / formulas / practices — CB tallies all three as type="Ritual"
  // (ID_FMP_RITUAL_*). Our own exports write the same shape, so ritual books
  // round-trip. Meta (type badge, key skill, cost) comes from the entry's
  // fields; a resolve miss lands in the unmapped report like any other pick.
  const acquiredRituals: Array<Record<string, unknown>> = [];
  await Promise.all(byType(els, 'Ritual').map(async (el) => {
    let entry = el.internalId ? await resolveWithFallback(el.internalId) : null;
    if (!entry && el.name) {
      entry = await resolveByName(el.name, 'ritual');
      if (entry) report.warnings.push(`"${el.name}" carried a modified id (house rules?) — matched the official ritual by name.`);
    }
    if (!entry) { report.unmapped.push(el); return; }
    const fields = (entry as { fields?: Record<string, string> | null }).fields ?? null;
    acquiredRituals.push({
      id: entry.id, internalId: entry.internalId, name: entry.name,
      level: entry.level ?? null,
      type: fields?.['type'] ?? 'Ritual',
      keySkill: fields?.['Key Skill'] ?? undefined,
      componentCost: fields?.['Component Cost'] ?? undefined,
    });
    markResolved(el);
    report.mapped++;
  }));

  // Equipment: loot-group aware, preserving CB's composite pairing — a base
  // item + magic template inside one <loot> imports as ONE record with the
  // template attached as an enchantment (same shape the builder's ✨ Enchant
  // writes). Base items resolve to full records (id, type, slot, gold) so
  // they behave like bought items, marked acquiredFree so they don't charge
  // the gold budget; equip-count > 0 auto-equips into an inferred slot
  // (rows without ids couldn't be equipped or show their
  // enchantment). Resolution failures degrade to name-only rows as before.
  const EQUIP_TYPES = ['Weapon', 'Armor', 'Shield', 'Gear', 'Magic Item', 'Item'];
  const selectedEquipment: Array<Record<string, unknown>> = [];
  const usedSlots = new Set<string>();

  /** Full item record from the equipment endpoint. Tier-suffix fallback:
   *  our entries are stored as "Iron Armbands of Power (heroic tier)" while
   *  a file may carry the bare name. */
  const resolveBaseItem = async (name: string): Promise<Record<string, any> | null> => {
    try {
      for (const candidate of [name, `${name} (heroic tier)`]) {
        const res = await fetchWithBackoff(`${API_BASE}/api/builder/equipment?nameExact=${encodeURIComponent(candidate)}&limit=1&level=30`);
        if (!res.ok) continue;
        const hit = (await res.json()).items?.[0];
        if (hit) return hit;
      }
    } catch { /* degrade to name-only */ }
    return null;
  };

  /** Map a resolved item to a builder slot, first-come-first-served. */
  const claimSlot = (item: Record<string, any>): string | undefined => {
    const take = (slot: string) => (usedSlots.has(slot) ? undefined : (usedSlots.add(slot), slot));
    const islot = String(item.itemSlot ?? '').toLowerCase();
    const mtype = String(item.magicItemType ?? '').toLowerCase();
    if (item.category === 'armor' || islot === 'armor' || mtype === 'armor') {
      return /shield/i.test(String(item.name)) ? take('shield') : take('armor');
    }
    if (item.category === 'weapon' || mtype === 'weapon' || islot === 'one-hand' || islot === 'two-hand') {
      return take('mainHand') ?? take('offHand');
    }
    if (item.category === 'implement' || item.category === 'superior-implement'
      || /orb|wand|tome|holy symbol|staff|rod|ki focus|totem/.test(mtype)) {
      return take('implement');
    }
    // Two ring slots (AV: one ring per hand) — a file's second equipped ring
    // takes Ring 2 rather than arriving carried (jjIe4yyTe1rZL4Frjsds).
    if (islot === 'ring') return take('ring') ?? take('ring2');
    const direct: Record<string, string> = {
      'arms': 'arms', 'feet': 'feet', 'hands': 'hands', 'head': 'head',
      'neck': 'neck', 'waist': 'waist', 'off-hand': 'offHand',
    };
    return direct[islot] ? take(direct[islot]) : undefined;
  };

  /** 0.8.362 (rDFVv6dE): a loot element the official data does not know, found in the player's homebrew by
   *  the id its .part gave it (the file writes the same id) — a user's custom bow and its magic weapon were looked up
   *  by name on the server only, came in as two bare name-only rows, unpaired, with no details to show. Items only. */
  const homebrewItemFor = (src: Dnd4eElement): FallbackEntry | null => {
    if (!src.internalId || !resolveFallback) return null;
    const hb = resolveFallback(src.internalId);
    return hb && ['item', 'weapon', 'armor'].includes(String(hb.category ?? '')) ? hb : null;
  };

  const pushResolved = async (src: Dnd4eElement, equip: boolean, enchantment?: Record<string, unknown>) => {
    const name = src.name;
    const item = await resolveBaseItem(name);
    if (!item) {
      const hb = homebrewItemFor(src);
      if (hb) {
        homebrewMatched++;
        markResolved(src);
        // An editor item built on a compendium Weapon Base is that base with the item attached, as the Gear step adds it.
        const baseName = enchantment ? null : homebrewOwnBaseName(hb.fields);
        const base = baseName ? await resolveHomebrewBase(baseName, API_BASE) : null;
        const row = homebrewInventoryRow(hb, base, { acquiredFree: true });
        selectedEquipment.push({
          ...row,
          acquiredFree: true,
          ...(equip ? { equippedSlot: claimSlot({ ...homebrewSlotHint(hb, base), name: row.name }) } : {}),
          ...(enchantment ? { enchantment: { ...enchantment, acquiredFree: true } } : {}),
        });
        return;
      }
      selectedEquipment.push({ name, ...(enchantment ? { enchantment: { ...enchantment, acquiredFree: true } } : {}) });
      return;
    }
    markResolved(src);
    selectedEquipment.push({
      id: item.id, internalId: item.internalId, name: item.name,
      magicItemType: item.magicItemType || undefined,
      goldCost: item.goldCost ?? undefined,
      acquiredFree: true,
      ...(equip ? { equippedSlot: claimSlot(item) } : {}),
      // 0.8.353 (B-RULES4): the template rides free too — the file's gear is already paid for; CarriedMoney is what
      // was left (see `startingGold: 0` in the payload). A paid enchantment on a free base charged our level budget.
      ...(enchantment ? { enchantment: { ...enchantment, acquiredFree: true } } : {}),
    });
  };

  const lootGroups = parsed.loot ?? [];
  if (lootGroups.length > 0) {
    for (const g of lootGroups) {
      const gels = g.elements.filter(e => EQUIP_TYPES.includes(e.type) && e.name);
      if (gels.length === 0) continue;
      const equip = g.equipCount > 0;
      const base = gels.find(e => e.type !== 'Magic Item') ?? gels[0];
      const ench = gels.find(e => e !== base && e.type === 'Magic Item');
      if (ench) {
        let enchRecord = await resolveEnchantmentByName(ench.name);
        if (!enchRecord) {
          // 0.8.362 (rDFVv6dE): a .part's own magic weapon, by the id the file and the pack share.
          const hb = homebrewItemFor(ench);
          if (hb) { enchRecord = homebrewEnchantmentRecord(hb, { acquiredFree: true }); homebrewMatched++; }
        }
        if (enchRecord) {
          await pushResolved(base, equip, enchRecord);
          markResolved(ench);
          report.mapped++;
          continue;
        }
        report.warnings.push(`Couldn't pair "${ench.name}" onto "${base.name}" — imported separately.`);
      }
      for (const e of gels) await pushResolved(e, equip && e === base);
    }
  } else {
    // No loot structure (unusual file) — legacy flat name list.
    for (const e of byType(els, ...EQUIP_TYPES)) {
      if (e.name) await pushResolved(e, false);
    }
  }

  // Custom linked statistics (see Dnd4eLinkedStat). These come from CBLoader
  // / house content whose rules our compendium does not carry, so the
  // interpreter has nothing to re-derive them from — they ride as explicit
  // custom bonuses, the same carrier the Customize panel writes, which keeps
  // them through every recompute and shows them in the stat's breakdown under
  // CB's own name for the statistic. A link credited to an element that DID
  // resolve is left to that element's rules instead.
  const customBonuses: Array<{ stat: string; value: number; source: string; type: BonusType }> = [];
  for (const ls of parsed.linkedStats ?? []) {
    if (ls.ownerInternalId
      ? resolvedFileIds.has(ls.ownerInternalId)
      : !!ls.ownerName && resolvedFileNames.has(ls.ownerName.toLowerCase())) continue;
    customBonuses.push({ stat: ls.stat, value: ls.value, source: ls.source, type: ls.type });
    report.mapped++;
  }
  for (const b of customBonuses) {
    report.warnings.push(
      `"${b.source}" isn't in our data — carried its ${b.value > 0 ? '+' : ''}${b.value} ${b.type === 'untyped' ? '' : `${b.type} `}bonus to ${b.stat} across as a custom bonus (Customize panel). It won't re-derive if you re-level.`);
  }
  for (const d of parsed.danglingStatLinks ?? []) {
    report.warnings.push(`${d.stat} links to a statistic "${d.link}" the file never defines — no bonus applied.`);
  }
  const zeroCount = parsed.zeroCountLoot ?? [];
  if (zeroCount.length > 0) {
    report.warnings.push(
      `Left out of your gear (the file records quantity 0): ${zeroCount.slice(0, 6).join(', ')}${zeroCount.length > 6 ? ', …' : ''}.`);
  }

  // Everything else we consciously don't reconstruct
  const skippedTypes = new Set(els.map(e => e.type));
  ['Race', 'Class', 'Hybrid Class', 'Paragon Path', 'Epic Destiny', 'Feat', 'Power', 'Skill Training',
    'Weapon', 'Armor', 'Shield', 'Gear', 'Magic Item', 'Item', 'Ritual', 'Background', 'Theme', 'Deity', 'Alignment'].forEach(t => skippedTypes.delete(t));

  const hasBaseScores = Object.keys(parsed.baseAbilities).length === 6;
  if (hasBaseScores) {
    // CB AbilityScores block = exact base scores; racial bonuses apply
    // cleanly on top. Level-up +1s come from the construction tree when the file has one.
    const increasesRead = (parsed.treeChoices ?? []).some(c => isAbilityIncrease(c.type));
    if (parsed.level >= 4 && !increasesRead) {
      report.warnings.push('Level-up ability increases (levels 4, 8, …) need re-picking on the Abilities step.');
    }
  } else if (Object.keys(parsed.abilities).length === 6) {
    report.warnings.push('Ability scores were imported as final values — racial bonuses may apply on top. Double-check the Abilities step.');
  } else {
    report.warnings.push('Ability scores could not be read — set them on the Abilities step.');
  }
  if (!Object.keys(treeResolved).some(k => /^(Class Feature|Build):/.test(k))) {
    report.warnings.push('Class feature choices (builds, spirit types, etc.) need re-picking on the Class step — the file does not carry which option was chosen.');
  }
  if (homebrewMatched > 0) {
    report.warnings.push(`${homebrewMatched} pick${homebrewMatched === 1 ? '' : 's'} matched your homebrew packs (not official data) — they need the Homebrew toggle on to display.`);
  }
  // What the builder rebuilds from the choices themselves (the level scaffolding, the skill rows, grants, the
  // proficiencies, roles and power sources a class hands out, a feature's own options) is not "left out" —
  // listing it read like a list of errors on every import (the maintainer, 0.8.317). Only content types stay listed.
  const REBUILT = new Set(['Level', 'Level1Rules', 'Skill', 'Tier', 'Internal', 'Grants', 'Size', 'Vision', 'Proficiency',
    'Role', 'Power Source', 'CountsAsClass', 'CountsAsRace', 'CountsAsFeature', 'Class Feature', 'Racial Trait', 'Language',
    'Race Ability Bonus', 'Skill Training', 'Background Association', 'Background Choice', 'Build', 'Build Suggestions',
    'Trait Package', 'Domain', 'Multiclass', 'Gender', 'Alignment', 'Deity', 'Origin', 'Category', 'Familiar', 'Companion']);
  const leftOut = [...skippedTypes].filter(t => !REBUILT.has(t) && !/^Ability Increase \(Level \d+\)$/.test(t));
  if (leftOut.length > 0) {
    report.warnings.push(`Not imported: ${leftOut.slice(0, 8).join(', ')}.`);
  }

  const importedCoinLedgerRows = importedCoinLedger(parsed.carriedMoney, parsed.storedMoney ?? null);
  const payload: Record<string, unknown> = {
    version: 3,
    name: parsed.name,
    level: parsed.level,
    raceInternalId,
    classInternalId,
    paragonPathInternalId,
    epicDestinyInternalId,
    backgroundName: backgroundInternalId ?? '',
    themeName: themeInternalId ?? '',
    deityName: deityInternalId ?? '',
    // 0.8.363 (qfGa8GHw): the file's biography fields (the store clamps them on load — utils/biography.ts).
    ...(parsed.biography ? { biography: parsed.biography } : {}),
    // The alignment rides as its own element (Alignment: Good); the store keeps the name.
    ...(byType(els, 'Alignment')[0]?.name ? { alignment: byType(els, 'Alignment')[0].name } : {}),
    baseAbilities: hasBaseScores ? parsed.baseAbilities
      : Object.keys(parsed.abilities).length === 6 ? parsed.abilities
        : { Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10 },
    // 0.8.292 (Discord): the file's FINAL scores beside the base ones, so the builder can work out
    // which ability the race's +2 choice landed on (final minus base) and resolve that pick — the file never
    // names the choice, and the Race step stayed incomplete until the player found it.
    ...(hasBaseScores && Object.keys(parsed.abilities).length === 6 ? { importedFinalAbilities: parsed.abilities } : {}),
    resolvedChoices: importedChoices,
    trainedSkills,
    selectedPowers,
    selectedFeats,
    selectedEquipment,
    acquiredRituals,
    customBonuses,
    // 0.8.318: the powers the file swapped at 13/15/17/…, with the ones they replaced — the builder keeps one power
    // per slot, so the replaced power lives only here, for the .dnd4e export to write back (PowerSwapRecord).
    ...(parsed.powerSwaps?.length ? {
      powerSwapHistory: parsed.powerSwaps.map(s => ({
        ...s,
        internalId: idRemap.get(s.internalId) ?? s.internalId,
        replacedInternalId: idRemap.get(s.replacedInternalId) ?? s.replacedInternalId,
      })),
    } : {}),
    // The purse the file was carrying, as ONE ledger entry so it is visible
    // and removable on the sheet rather than silently folded into a budget.
    // 0.8.351 (B-RULES3): StoredMoney comes back as the stash (utils/importedCoins.ts — owned, then put away).
    ...(importedCoinLedgerRows.length ? { coinLedger: importedCoinLedgerRows } : {}),
    // 0.8.353 (B-RULES4, owed from B-RULES3 item 3): our purse is `starting budget − gear spend + ledger`, and the
    // file's CarriedMoney is what is left AFTER its gear was bought. The carried coins used to land on top of our
    // level budget (a 5th-level import carried its CarriedMoney plus the ~1,100 gp DMG package it never had). The
    // imported character starts on a starting budget of 0 (a custom number on the Gear step, editable) with the
    // file's gear taken free, so the purse is exactly CarriedMoney; anything bought afterwards spends from it.
    startingGold: 0,
  };

  if (parsed.storedMoney && toCopper(parsed.storedMoney) > 0) {
    report.warnings.push(`Stored money (${formatCoins(parsed.storedMoney)}) came across as the coin purse's stash — owned, not carried.`);
  }
  if (parsed.carriedMoney && toCopper(parsed.carriedMoney) !== 0) {
    report.warnings.push(
      `Carried money (${formatCoins(parsed.carriedMoney)}) came across as a coin-ledger entry, and the starting budget `
      + 'is set to 0 gp with the file\'s gear taken free, so the purse is what the file carried. The Gear step can change the budget.');
  }

  return {
    payload,
    name: parsed.name,
    report,
    elementIds: [...new Set(els.map(e => e.internalId).filter((id): id is string => !!id))],
    // A power its parent grants is no select's answer: left in, it could fill (or overfill) the parent's
    // select beside the real answer.
    grantsChildren: (parsed.grantsChildren ?? [])
      .filter(c => !(c.type === 'Power' && nestedRoles.grantedPairs.has(`${idRemap.get(c.parentInternalId) ?? c.parentInternalId}>${c.internalId}`)))
      .map(remapChoice),
    heldAnswers: (parsed.grantsChildren ?? []).filter(c => c.type === 'Power' && answerIds.has(c.internalId)).map(remapChoice),
  };
}
