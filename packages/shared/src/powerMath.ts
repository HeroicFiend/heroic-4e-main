/**
 * Power math — full-accuracy computed attack/damage workups for power cards.
 *
 * Every number is derived from the character's evaluated stat buckets (the
 * interpreter's statadd output) plus the equipped weapon/implement — no
 * hardcoded feat/class knowledge. Conditional buckets use the CBLoader
 * grammar `cond,cond:attack|damage` (e.g. "weapon,axe group:attack"),
 * with named-stat indirection for per-tier values (Weapon Focus).
 *
 * Situational-in-combat effects (combat advantage, quarry dice, charge…)
 * are deliberately excluded; workups are labeled "before situational
 * bonuses". Anything unparseable yields no workup — callers fall back to
 * the book text rather than ever showing a wrong number.
 */

import type { TypedBonus, BonusType } from './rules/types.js';
import { resolveTypedBonuses } from './rules/bonusStacking.js';
import { implementTypesNamedBy } from './rules/attackRiders.js';
import { liftEffectDamageIncrease } from './rules/effectDamageIncrease.js';
import { SPLIT_AFTER_DOT_SEMI, SPLIT_AFTER_DOT_SEMI_OR_CR } from './rules/lookbehindFree.js';

// ── Inputs ──────────────────────────────────────────────────────────────────

export interface WeaponContext {
  /** Display name, e.g. "Longsword +1". */
  name: string;
  /** Weapon groups, lowercase, e.g. ["heavy blade"]. */
  groups: string[];
  /** "One-handed" / "Two-handed" — drives one-hand/two-hands bucket tokens. */
  handsRequired?: string | null;
  /** Proficiency bonus (+2/+3); applied to weapon attacks when proficient. */
  proficiencyBonus: number;
  /** Whether the character is proficient with this weapon. */
  proficient: boolean;
  /** Damage dice for one [W], e.g. "1d8". */
  damageDice: string;
  /** Enhancement bonus (magic weapon/implement plus). */
  enhancement: number;
  /** Equipped magic ammunition's enhancement bonus. Used IN PLACE of the
   *  weapon's own bonus (Rules Compendium) — but only on ranged/area attacks
   *  that actually fire the ammo, never on melee swings with the same weapon. */
  ammoEnhancement?: number;
  /** Display name for the ammo enhancement term, e.g. "Firestorm Arrow +1, ammo". */
  ammoLabel?: string;
  /** True when this context represents an implement, not a weapon. */
  isImplement?: boolean;
  /** Implement type keyword(s), lowercase — e.g. ["wand"] for a wand, or the
   *  weapliment equivalence for a weapon designated a class implement (a
   *  Songblade dagger routed as a bard "wand"). Drives "<type> implement"
   *  conditional buckets (Battle Song Expertise: "wand implement", "instrument
   *  implement"). Empty/undefined = an untyped or non-implement wield. */
  implementTypes?: string[];
  /** Item properties, lowercase (from the entry's Properties field), e.g.
   *  ["off-hand", "accurate"] or ["energized (fire)"]. Superior implement
   *  properties in this list feed attack/damage terms; weapon properties
   *  ("heavy thrown", "versatile", "reach") drive property bucket tokens. */
  properties?: string[];
  /** Base item name WITHOUT the attached enchantment ("Dagger" for
   *  "Dagger + Flaming Weapon +1") — exact-name bucket tokens (Implement
   *  Focus (Dagger)) must keep matching after an enchantment composes the
   *  display name (bucket-token audit 2026-08-04). */
  baseName?: string;
  /** 0.8.342: the held row's own catalogue ids — its base row's internal id and an attached enchantment's. An
   *  id-scoped bucket token can name the WEAPON rather than a class or a power: the Hexblade's pact-weapon features
   *  write "ID_WOG_HEXBLADE_TRAIT_WEAPON_2,ID_FMP_CLASS_7:attack" — attacks with the pact weapon, warlock powers. */
  ids?: string[];
  /** Weapon category, lowercase: "simple melee", "military ranged",
   *  "superior melee" — drives the bare "military"/"simple"/"superior"
   *  bucket tokens (Githzerai Blade Master). */
  weaponCategory?: string;
  /** True when a melee weapon is wielded in EACH hand — drives the
   *  two-weapon / two-melee-weapon family (Two-Weapon Fighting, Tempest
   *  Technique, Flashing Blade Mastery). */
  dualWieldingMelee?: boolean;
  /** Off-hand weapon's groups, lowercase — lets two-blade style tokens
   *  check both hands (Fey Blades). */
  offHandGroups?: string[];
  /** Extra flat damage from wield style (e.g. Versatile used two-handed: +1). */
  flatDamageBonus?: number;
  /** Label for flatDamageBonus in the workup, e.g. "versatile (two-handed)". */
  flatDamageLabel?: string;
  /** 0.8.351 (O-WEAPONS): a versatile weapon held in two hands (the sheet's 1H/2H switch on 2H, off hand empty). The
   *  "versatile" property bucket token (Scrappy: "When wielding a one-handed versatile weapon in two hands") needs it. */
  twoHandGrip?: boolean;
  /** 0.8.362 (C1KXpVa5): implement types a WEAPON attack is also made with — an attuned ki focus lending a
   *  proficient weapon its enhancement (HoS p.159). A bucket that names the type AND the weapon keyword ("Ki Focuses
   *  implement,weapon:attack", Ki Focus Expertise's weapon half) is a weapon attack using that implement. */
  withImplementTypes?: string[];
}

export interface PowerMathInput {
  level: number;
  /** Ability modifiers, keyed lowercase: str/con/dex/int/wis/cha. */
  abilityMods: Record<string, number>;
  /** Evaluated stat buckets from the interpreter (name → typed bonuses). */
  statBonuses: Map<string, TypedBonus[]>;
  /** Summed stats map for named-stat indirection lookups. */
  stats: Map<string, number>;
  /** Equipped weapon (for Weapon-keyword powers) — null = unarmed/none. */
  weapon: WeaponContext | null;
  /** Equipped implement (for Implement-keyword powers) — null = none. */
  implement: WeaponContext | null;
  /** Resolve an internal id (ID_FMP_CLASS_9) to its display name — class-
   *  scoped bonus buckets ("fire,ID_FMP_CLASS_9:damage", Elemental
   *  Empowerment) compare the resolved name to the power's class. Absent →
   *  those buckets fail closed, as before. */
  resolveIdName?: (id: string) => string | null;
  /** A feat's printed "Associated Powers" list, by the feat's internal id —
   *  "<feat id> association:damage" buckets (every Divine Power domain feat:
   *  Power of Poison's +2 poison damage) apply to exactly those powers.
   *  Absent or unknown feat → fail closed, as before. */
  resolveAssociatedPowers?: (featId: string) => string[] | null;
  /** Evaluated textstring properties — bucket-shaped keys
   *  ("ID_FMP_CLASS_9,At-Will:damage", Enlarge Spell) carry prose riders
   *  that surface as card reminders. */
  textProperties?: Map<string, string>;
  /** Parsed ':key ability' channels (parseKeyAbilityChannels) — basic-
   *  attack ability substitutions from features/feats/wielded items. */
  keyAbilityChannels?: KeyAbilityChannel[];
  /** Situational toggles the player switched ON (sheet "conditional
   *  modifiers" row — corpus ask). Lowercased fragments; a conditional
   *  bonus whose text contains one FOLDS into the numbers instead of
   *  dangling as a reminder. 'combat advantage' also adds the flat +2. */
  activeConditions?: string[];
  /** Inherent enhancement bonus (DMG2 campaign option, attack/damage
   *  track). Enhancement-typed by rule: the workup takes the HIGHER of
   *  this and the wielded item's own enhancement, never both. */
  inherentEnhancement?: number;
  /** Locked ability picks for choose-at-creation powers (Razor Storm,
   *  Dragon Breath: "choose Strength, Constitution, or Dexterity…"),
   *  keyed by power id, value = short ability key ('str'|'con'|…). A pin
   *  that's among the attack line's candidates replaces best-of; anything
   *  else is ignored (fail open to best-of — 2026-08-29). */
  abilityPicks?: Record<string, string>;
}

/** Weapon groups that fire ammunition — also the groups that force a
 *  dual-mode power into its ranged form (you can't swing a bow). */
export const PROJECTILE_WEAPON_GROUPS = new Set(['bow', 'crossbow', 'sling', 'superior crossbow']);

/** Resolve a power's effective single attack type from its raw "Attack
 *  Type" string. Dual-mode powers ("Melee or Ranged weapon" — Twin Strike)
 *  used to collapse to their FIRST token ('melee') everywhere a single
 *  type was needed, which read every ranged-scoped bucket (Prime Shot,
 *  Bracers of Archery) out of the math and the reminder lines whenever the
 *  wielder held a bow (four reports 2026-09-01). The
 *  wielded weapon decides the form: projectile → 'ranged'; anything else
 *  (including thrown-capable melee weapons, where melee is the dominant
 *  use) → the first-listed type. */
export function resolveDualAttackType(
  rawAttackType: string | null | undefined,
  wieldedProjectile: boolean,
): string | null {
  const raw = (rawAttackType ?? '').toLowerCase();
  if (raw.includes('melee') && raw.includes('ranged')) {
    return wieldedProjectile ? 'ranged' : 'melee';
  }
  return raw.split(/[ ,]/)[0] || null;
}

/**
 * The DELIVERY MARK a dual-mode card prints after each half of an alternation:
 * "(melee)", "(ranged)", "(melee weapon)", and the two-weapon ranger's spelling
 * that carries a qualifier inside the same parenthesis —
 * "Strength vs. AC (melee; main weapon and off-hand weapon) or Dexterity vs. AC
 * (ranged), two attacks" (Twin Strike, Two-Fanged Strike).
 *
 * 0.8.308 (KI4VtD68HF2HpDpJfIJP): the mark pattern used to stop at
 * the bare word, so the `;` spelling was seen as ONE mark and the half-picker gave
 * up on the line. Kept as one source string so every reader — the compiler's line
 * pre-pass, the level-scaling head and the sheet's own attack/damage math — agrees
 * on what a mark is.
 */
export const DELIVERY_MARK_SOURCE = String.raw`\((melee|ranged)(?:\s+weapon)?(?:\s*;[^)]*)?\)`;

/**
 * Keep the half of a printed "X (melee) or Y (ranged)" alternation that the wielded
 * weapon delivers, dropping the marks and the alternative. Everything after the second
 * mark is the line's shared tail and is kept whichever half wins:
 *
 *   "Strength vs. AC (melee; main weapon and off-hand weapon) or Dexterity vs. AC (ranged), two attacks"
 *      → ranged: "Dexterity vs. AC, two attacks"
 *   "1[W] + Strength modifier damage (melee) or 1[W] + Dexterity modifier damage (ranged) per attack. If both attacks hit, …"
 *      → ranged: "1[W] + Dexterity modifier damage per attack. If both attacks hit, …"
 *   "Strength (melee) or Dexterity (ranged) vs. AC"  (Wolf Howl Strike)
 *      → ranged: "Dexterity vs. AC"
 *
 * A line that does not print exactly two marks of opposite kinds is returned untouched —
 * the caller's best-of-abilities reading still applies, so nothing fails closed.
 */
export function pickDeliveryHalf(line: string | null | undefined, want: 'melee' | 'ranged'): string {
  const s = (line ?? '').trim();
  if (!s) return '';
  const marks = [...s.matchAll(new RegExp(DELIVERY_MARK_SOURCE, 'gi'))];
  if (marks.length !== 2) return s;
  const [a, b] = marks;
  const aKind = a[1].toLowerCase();
  if (aKind === b[1].toLowerCase()) return s;
  const optA = s.slice(0, a.index ?? 0).trim();
  const optB = s.slice((a.index ?? 0) + a[0].length, b.index ?? 0).replace(/^[\s,;]*(?:or|and)\s+/i, '').trim();
  const tail = s.slice((b.index ?? 0) + b[0].length);
  return `${aKind === want ? optA : optB}${tail}`.trim();
}

/** How many attack ROLLS one use of this power makes, read from its attack
 *  line ("…, two attacks", "make the attack twice"). Twin Strike and Plant
 *  to the Hilt are 2; Split the Tree-style three-attack powers are 3.
 *  Everything else is 1. One definition shared by the VTT's resolution
 *  path and the card's damage-per-use math (qV2CA6t6). */
export function parseAttackCount(attackLine: string | null | undefined): number {
  const line = attackLine ?? '';
  if (/\bthree attacks\b/i.test(line)) return 3;
  if (/\b(?:two attacks|attacks? twice|make the attack twice)\b/i.test(line)) return 2;
  return 1;
}

/** Does a bonus's conditional text match one of the toggled situations? */
export function conditionActive(conditional: string | undefined, input: PowerMathInput): boolean {
  if (!conditional || !input.activeConditions?.length) return false;
  const c = conditional.toLowerCase();
  return input.activeConditions.some(a => a && c.includes(a));
}

export interface PowerInfo {
  /** Power name — exact-name bucket tokens ("flurry of blows:damage")
   *  scope a bonus to this one power. */
  name?: string;
  /** Power keywords, lowercase (from the entry's keywords). */
  keywords: string[];
  /** The "Attack:" field text, e.g. "Strength vs. AC". */
  attackLine: string | null;
  /** The "Hit:" field text, e.g. "1[W] + Strength modifier damage". */
  hitLine: string | null;
  /** The "Effect:" field text — attack-less powers (walls, zones, auras)
   *  carry their damage here ("…takes 1d8 + your Intelligence modifier
   *  cold damage"). Used only when hitLine is absent. */
  effectLine?: string | null;
  /** Attack type: melee/ranged/close/area (lowercase), if known. */
  attackType: string | null;
  /** Set for the Melee/Ranged Basic Attack power (the basic attacks' own
   *  attackType field is often null in the data, so this discriminant carries
   *  the melee/ranged distinction from the power identity). Enables basic-
   *  attack-only ability substitution (Melee Training). */
  basicAttack?: 'melee' | 'ranged';
  /** The power's class ("Wizard") — class-scoped bonus buckets match on it. */
  className?: string | null;
  /** Power usage, lowercase ("at-will"/"encounter"/"daily") — usage-scoped
   *  bucket tokens match on it. */
  usage?: string | null;
  /** The power's full mechanical text (all fields joined), when the caller
   *  has it. Lets surge-conditional healing riders gate on whether the
   *  power actually spends a healing surge. Absent ⇒ riders fail open. */
  text?: string | null;
  /** Power id (UUID) — keys the abilityPicks lookup for choose-at-creation
   *  ability locks. Absent ⇒ no pin, best-of as always. */
  id?: string | null;
  /** A damage type the sheet switched this power to (damageRetypeFor) — the
   *  workup carries it so the card prints the new type word. */
  damageRetype?: string | null;
}

/** Stat convention (data-expressible via statadd) for basic-attack ability
 *  substitution: `Melee Basic Attack Ability:wis` > 0 means "Wis is allowed
 *  for melee basic attack rolls" (Melee Training). The workup adds the flagged
 *  ability to the attack candidates and best-of picks the higher. */
/** An optional third segment names the WEAPON the substitution requires:
 *  `Melee Basic Attack Ability:dex:Monk Unarmed Strike` applies only when
 *  that weapon is the one making the basic attack — Internalize the Basic
 *  Kata is scoped to the monk unarmed strike (its data says
 *  wearing="weapon:Monk Unarmed Strike"), and applying Dex to a rapier MBA
 *  was wrong (round 3). No suffix = any weapon (Melee Training). */
const BASIC_ATTACK_ABILITY_STAT = /^Melee Basic Attack Ability:(str|con|dex|int|wis|cha)(?::(.+))?$/i;
/** DAMAGE-roll substitution is a separate flag: post-errata Melee Training
 *  swaps the ATTACK roll only, while Internalize the Basic Kata explicitly
 *  swaps both rolls ("for the attack rolls and the damage rolls"). */
const BASIC_DAMAGE_ABILITY_STAT = /^Melee Basic Damage Ability:(str|con|dex|int|wis|cha)(?::(.+))?$/i;

function wieldMatchesRequirement(req: string | undefined, wield: WeaponContext | null): boolean {
  if (!req) return true;
  if (!wield) return false;
  const want = req.toLowerCase();
  return wield.name.toLowerCase() === want || (wield.baseName ?? '').toLowerCase() === want;
}

function basicAttackAbilityOverrides(stats: Map<string, number>, wield: WeaponContext | null): string[] {
  const out: string[] = [];
  for (const [key, val] of stats) {
    const m = key.match(BASIC_ATTACK_ABILITY_STAT);
    if (m && val > 0 && wieldMatchesRequirement(m[2], wield)) out.push(m[1].toLowerCase());
  }
  return out;
}

function basicDamageAbilityOverrides(stats: Map<string, number>, wield: WeaponContext | null): string[] {
  const out: string[] = [];
  for (const [key, val] of stats) {
    const m = key.match(BASIC_DAMAGE_ABILITY_STAT);
    if (m && val > 0 && wieldMatchesRequirement(m[2], wield)) out.push(m[1].toLowerCase());
  }
  return out;
}

const ABILITY_ABBR: Record<string, string> = {
  strength: 'str', constitution: 'con', dexterity: 'dex',
  intelligence: 'int', wisdom: 'wis', charisma: 'cha',
};

/**
 * Producer for the basic-attack ability-substitution stat, derived from a
 * character's granted feat names. Bridges zero-rule feats whose data carries
 * no mechanical rule: "Melee Training (Wisdom)" → `Melee Basic Attack
 * Ability:wis` = 1. (When the compendium data grows a marker statadd on the
 * variants, this can be dropped — the consumer reads the same stat either way.)
 */
export function basicAttackAbilityStatsFromFeats(grantedNames: Iterable<string>): Map<string, number> {
  const out = new Map<string, number>();
  for (const name of grantedNames) {
    // Internalize the Basic Kata (Dragon 404): Dex in place of Str for
    // melee basics with the monk unarmed strike ONLY — its data channel
    // says the broader "melee weapon", but the feat text scopes it to monk
    // weapons/unarmed and the table-tested behavior (round 3) is
    // unarmed-only. Kept as a name bridge overriding the generic channel
    // consumer below, which skips this source by name.
    if (/^Internalize the Basic Kata$/i.test(name)) {
      out.set('Melee Basic Attack Ability:dex:Monk Unarmed Strike', 1);
      out.set('Melee Basic Damage Ability:dex:Monk Unarmed Strike', 1);
      continue;
    }
    // Weapon Finesse and Melee Training moved to the generic ':key ability'
    // channel consumer (parseKeyAbilityChannels) — their data carries the
    // channels, and Melee Training's is DMG-only per the 2011 errata (the
    // old name bridge over-granted the attack roll too).
  }
  return out;
}

// ── ':key ability' textstring channels ──────────────────────────────────────
//
// CB's data expresses basic-attack ability substitutions as textstring
// channels: "<conditions>:key ability" = "<abilities>". Sixteen features,
// feats, and items ride this (Weapon Finesse Str,Dex; Intelligent
// Blademaster int incl. thrown; Serene Archery wis with bows; Precision
// Throw dex; Melee Training DMG-only; Striking Staff int while wielded…).
// Conditions use the familiar bucket tokens; values are ability lists with
// an optional DMG: prefix (damage roll only — Melee Training post-errata)
// and stray CB markers (*, !) stripped.
//
// Fail-closed: a channel with ANY unrecognized condition token is skipped
// (per-power variants "ID_FMP_POWER_*", feat associations, multiclass/
// dilettante scopes, whole-power-source scopes — all out of scope here; the
// per-power variants are separate selectable powers already).

export interface KeyAbilityChannel {
  /** 'melee' | 'ranged' — which basic attack this applies to. */
  basic: 'melee' | 'ranged';
  /** Extra wield conditions (beyond the basic): all must hold. */
  conditions: Array<
    | { kind: 'meleeWeapon' }
    | { kind: 'group'; group: string }
    | { kind: 'hands'; hands: 'one' | 'two' }
    | { kind: 'itemSelf'; itemName: string }
  >;
  abilities: string[];       // lowercase abbrevs: str/con/dex/int/wis/cha
  damageOnly: boolean;
  /** Attack roll only — the starred Melee Training pair splits into an
   *  attack-only full channel + a damage-only half channel. */
  attackOnly?: boolean;
  /** Damage roll uses HALF the ability modifier (Melee Training's 2011
   *  errata — the data marks it 'DMG:Dexterity*'). Attack unaffected. */
  halfDamage?: boolean;
  source: string;
}

const FULL_ABILITY: Record<string, string> = {
  strength: 'str', constitution: 'con', dexterity: 'dex',
  intelligence: 'int', wisdom: 'wis', charisma: 'cha',
  str: 'str', con: 'con', dex: 'dex', int: 'int', wis: 'wis', cha: 'cha',
};

export function parseKeyAbilityChannels(
  raw: Array<{ key: string; value: string; sourceName: string;
    /** Set when the source is an item wielded in a hand/implement slot —
     *  its channel applies only to attacks made WITH that item. */
    wieldedItemName?: string | null }>,
): KeyAbilityChannel[] {
  const out: KeyAbilityChannel[] = [];
  for (const r of raw) {
    // Internalize the Basic Kata keeps its narrower name-bridge behavior.
    if (/^Internalize the Basic Kata$/i.test(r.sourceName)) continue;
    const condPart = r.key.replace(/:key ability$/i, '');
    const tokens = condPart.split(',').map(t => t.trim().toLowerCase()).filter(Boolean);
    let basic: 'melee' | 'ranged' | null = null;
    const conditions: KeyAbilityChannel['conditions'] = [];
    let supported = true;
    for (const t of tokens) {
      if (t === 'melee basic' || t === 'ranged basic') {
        basic = t.split(' ')[0] as 'melee' | 'ranged';
      } else if (t === 'melee weapon') {
        conditions.push({ kind: 'meleeWeapon' });
      } else if (t.endsWith(' group')) {
        conditions.push({ kind: 'group', group: t.slice(0, -' group'.length).trim() });
      } else if (t === 'one-hand' || t === 'one-handed') {
        conditions.push({ kind: 'hands', hands: 'one' });
      } else if (t === 'two-hands' || t === 'two-handed') {
        conditions.push({ kind: 'hands', hands: 'two' });
      } else {
        supported = false;
        break;
      }
    }
    if (!supported || !basic) continue;

    let val = r.value.trim();
    const damageOnly = /^dmg:/i.test(val);
    val = val.replace(/^dmg:/i, '');
    // 'DMG:<Ability>*' is Melee Training's post-errata encoding: the paired
    // modify nodes say Attack = "<Ability> vs. AC" and Hit = "half <Ability>
    // modifier" — full ability on the ATTACK roll, HALF on damage (a user
    // caught v0.8.110 reading it as full-damage-only). The starred value
    // therefore expands to attack(full) + damage(half), overriding the
    // DMG: prefix.
    const starred = /\*\s*$/.test(val);
    const abilities = val.split(',')
      .map(a => FULL_ABILITY[a.trim().toLowerCase().replace(/[*!]+$/, '')])
      .filter((a): a is string => !!a);
    if (abilities.length === 0) continue;

    if (r.wieldedItemName) conditions.push({ kind: 'itemSelf', itemName: r.wieldedItemName });
    if (starred) {
      out.push({ basic, conditions: [...conditions], abilities, damageOnly: false, attackOnly: true, source: r.sourceName });
      out.push({ basic, conditions: [...conditions], abilities, damageOnly: true, halfDamage: true, source: r.sourceName });
      continue;
    }
    out.push({ basic, conditions, abilities, damageOnly, source: r.sourceName });
  }
  return out;
}

/** Abilities a matching channel unlocks for this basic attack. Damage-side
 *  callers use keyAbilityDamageOverrides to get half-modifier flags. */
export function keyAbilityOverrides(
  channels: KeyAbilityChannel[] | undefined,
  power: PowerInfo,
  wield: WeaponContext | null,
  kind: 'attack' | 'damage',
): string[] {
  if (!channels || !power.basicAttack) return [];
  const out: string[] = [];
  for (const ch of channels) {
    if (ch.basic !== power.basicAttack) continue;
    if (kind === 'attack' && ch.damageOnly) continue;
    if (kind === 'damage' && (ch.attackOnly || ch.halfDamage)) continue;
    if (!channelMatches(ch, wield)) continue;
    for (const ab of ch.abilities) { if (!out.includes(ab)) out.push(ab); }
  }
  return out;
}

/** Damage-roll substitutions with their half-modifier flag (Melee Training:
 *  half the chosen ability's modifier replaces Str on the damage roll). */
export function keyAbilityDamageOverrides(
  channels: KeyAbilityChannel[] | undefined,
  power: PowerInfo,
  wield: WeaponContext | null,
): Array<{ ability: string; half: boolean }> {
  if (!channels || !power.basicAttack) return [];
  const out: Array<{ ability: string; half: boolean }> = [];
  for (const ch of channels) {
    if (ch.basic !== power.basicAttack) continue;
    if (ch.attackOnly) continue;
    if (!channelMatches(ch, wield)) continue;
    for (const ab of ch.abilities) {
      if (!out.some(o => o.ability === ab && o.half === !!ch.halfDamage)) {
        out.push({ ability: ab, half: !!ch.halfDamage });
      }
    }
  }
  return out;
}

function channelMatches(ch: KeyAbilityChannel, wield: WeaponContext | null): boolean {
  for (const c of ch.conditions) {
    if (c.kind === 'meleeWeapon') {
      // The WIELDED ITEM is a melee weapon — the attack itself may be
      // ranged (Intelligent Blademaster covers thrown melee weapons).
      if (!wield || wield.isImplement || !/melee/i.test(wield.weaponCategory ?? '')) return false;
    } else if (c.kind === 'group') {
      if (!wield || !wield.groups.includes(c.group)) return false;
    } else if (c.kind === 'hands') {
      if (!wield || !new RegExp(`^${c.hands}`, 'i').test(wield.handsRequired ?? '')) return false;
    } else {
      // itemSelf: this channel came from a wielded item — only attacks
      // made with that item qualify (Striking Staff).
      const wn = (wield?.baseName ?? wield?.name ?? '').toLowerCase();
      if (!wn || wn !== c.itemName.toLowerCase()) return false;
    }
  }
  return true;
}

// ── Output ──────────────────────────────────────────────────────────────────

export interface WorkupTerm {
  label: string;
  value: number;
  type: BonusType | 'base';
}

export interface AttackWorkup {
  total: number;
  defense: string;
  /** The ability actually used (best of choices). */
  ability: string;
  terms: WorkupTerm[];
  /** Present when the attack line offered an ability choice. */
  abilityChoiceNote: string | null;
  /** All candidate abilities (short keys, attack-line order) — >1 means
   *  the power offers a choice the sheet can let the player lock. */
  candidates: string[];
}

export interface DamageWorkup {
  /** Full dice expression, e.g. "2d8+7" or "1d10+6". */
  expression: string;
  terms: WorkupTerm[];
  /** e.g. "2[W]" when weapon dice were substituted, else null. */
  weaponDiceNote: string | null;
  /** The switched damage type (PowerInfo.damageRetype), when there is one. */
  retype?: string;
}

export interface PowerWorkup {
  attack: AttackWorkup | null;
  damage: DamageWorkup | null;
}

// ── Attack line parsing ─────────────────────────────────────────────────────

const ABILITIES = ['strength', 'constitution', 'dexterity', 'intelligence', 'wisdom', 'charisma'] as const;
const ABILITY_SHORT: Record<string, string> = {
  strength: 'str', constitution: 'con', dexterity: 'dex',
  intelligence: 'int', wisdom: 'wis', charisma: 'cha',
};
const DEFENSES = ['AC', 'Fortitude', 'Reflex', 'Will'];

export interface ParsedAttackLine {
  abilities: string[];      // lowercase short names, 1+ (choices)
  defense: string;
  inlineBonus: number;      // "Strength + 2 vs. AC" → 2
  /** 0.8.309 (Dual Strike): the hand the card marks for THIS attack — "Strength vs. AC (off-hand weapon)" on a
   *  secondary stage, "(main weapon)" on the primary. The same parenthetical the damage grammar reads after a
   *  weapon term (`handMarkAt`), printed after the defense instead. Absent when the line marks no hand, which is
   *  every card that wields one weapon. */
  hand?: 'main' | 'offHand';
}

export function parseAttackLine(line: string | null | undefined, level?: number | null): ParsedAttackLine | null {
  if (!line) return null;
  // Normalize whitespace; take the first clause before any comma/period detail
  const text = line.replace(/\s+/g, ' ').trim();
  // The racial and theme cards print their tier bump on the Attack line itself — "Dexterity +2 vs. Reflex …
  // Increase to +4 bonus at 11th level, and to +6 at 21st level." (Firepulse and the other Genasi soul powers,
  // Dragon Breath). The inline "+2" was read as printed at every level, so a paragon Genasi attacked two short
  // (J87VdvLQBBQdKvg709YN). With a level, the highest tier reached replaces the printed bonus.
  const scaledInline = (() => {
    if (level == null) return null;
    const tiers: Array<{ at: number; bonus: number }> = [];
    for (const sentence of text.split(SPLIT_AFTER_DOT_SEMI)) {
      if (!/\bincreases?\s+(?:the\s+)?(?:bonus\s+)?to\s+[+-]\s?\d+/i.test(sentence)) continue;
      for (const m of sentence.matchAll(/\bto\s+([+-]\s?\d+)(?:\s+bonus)?\s+at\s+(\d+)(?:st|nd|rd|th)\s+level/gi)) {
        tiers.push({ at: parseInt(m[2], 10), bonus: parseInt(m[1].replace(/\s/g, ''), 10) });
      }
    }
    const reached = tiers.filter(t => t.at <= level).sort((a, b) => b.at - a.at)[0];
    return reached ? reached.bonus : null;
  })();
  // Find defense
  const defMatch = text.match(/\bvs\.?\s+(AC|Fortitude|Reflex|Will)/i);
  if (!defMatch) return null;
  const defense = DEFENSES.find(d => d.toLowerCase() === defMatch[1].toLowerCase())!;

  const before = text.slice(0, defMatch.index).toLowerCase();
  const abilities: string[] = [];
  for (const ab of ABILITIES) {
    if (before.includes(ab)) abilities.push(ABILITY_SHORT[ab]);
  }
  // Multi-alternative lines give each ability its OWN "vs." clause — the
  // two-way form "Strength vs. AC (melee …) or Dexterity vs. AC (ranged)"
  // (Twin Strike) and the serial three-way form "Strength +4
  // vs. AC, Constitution +4 vs. AC, or Dexterity +4 vs. AC" (Goring Charge
  // and the Genasi soul powers). The old or-split missed middle clauses:
  // Constitution sat between the first "vs. AC" and the "or", so those
  // powers computed off Str/Dex only (tracker 1p4gyTrz). Scan every
  // same-defense clause; the workup already picks the higher mod and notes
  // the choice.
  const lower = text.toLowerCase();
  for (const m of lower.matchAll(/([^.;]*?)\bvs\.?\s+(ac|fortitude|reflex|will)/gi)) {
    if (m[2].toLowerCase() !== defMatch[1].toLowerCase()) continue;
    for (const ab of ABILITIES) {
      if (m[1].includes(ab) && !abilities.includes(ABILITY_SHORT[ab])) {
        abilities.push(ABILITY_SHORT[ab]);
      }
    }
  }
  // "Your highest ability modifier vs. Fortitude" (Primordial Adept theme
  // powers and friends) names no ability at all — candidates are all six
  // (or the mental/physical subset when the line says so); the workup
  // already picks the best and footnotes the choice.
  if (abilities.length === 0) {
    const hm = lower.match(/highest (mental |physical )?ability (?:score|modifier)/);
    if (hm) {
      const subset = hm[1]?.startsWith('mental') ? ['intelligence', 'wisdom', 'charisma']
        : hm[1]?.startsWith('physical') ? ['strength', 'constitution', 'dexterity']
        : ABILITIES;
      abilities.push(...subset.map(ab => ABILITY_SHORT[ab]));
    }
  }
  if (abilities.length === 0) return null; // e.g. "Level + 2 vs. Will" (traps) — no workup

  const bonusMatch = before.match(/([+-]\s?\d+)\s*$/);
  const printedInline = bonusMatch ? parseInt(bonusMatch[1].replace(/\s/g, ''), 10) : 0;
  const inlineBonus = scaledInline != null && bonusMatch ? scaledInline : printedInline;

  // 0.8.309: the hand mark sits after the defense — "Strength vs. AC (off-hand weapon)". `handMarkAt` is the one
  // definition of the parenthetical, shared with the damage grammar.
  const hand = handMarkAt(text, (defMatch.index ?? 0) + defMatch[0].length);
  return { abilities, defense, inlineBonus, ...(hand ? { hand } : {}) };
}

// ── Hit line parsing ────────────────────────────────────────────────────────

/** 0.8.309: the compendium marks WHICH HAND a weapon term is rolled with by a parenthetical right after it —
 *  "(off-hand weapon)", "(main weapon)", "(off-hand)", and the cahulak's "(off-hand end)". Read positionally
 *  from `text` at `at`, so an expression that annotates two terms stamps each with its own hand. */
export function handMarkAt(text: string, at: number): 'main' | 'offHand' | undefined {
  const m = /^[\s,]*\((?:an?\s+|the\s+|your\s+)?(main|off[\s-]?hand|primary)(?:[\s-](?:weapon|hand|end|blade))?\)/i.exec(text.slice(at));
  return m ? (/^off/i.test(m[1]) ? 'offHand' : 'main') : undefined;
}

/** 0.8.309: one `N[W]` term of a damage expression with the hand the card marked for it. */
export interface WeaponTerm { count: number; hand?: 'main' | 'offHand' }

export interface ParsedDamageLine {
  wCount: number | null;    // the [W] multiplier — the SUM of `wTerms` ("2[W] + 1[W]" → 3); null when no [W]
  /** 0.8.309: every `N[W]` term of the expression in printed order, each with its own hand mark when the card
   *  prints one ("2[W] + 1[W] (off-hand weapon) + Strength modifier damage" — Blood-Spattered Frenzy, Whirling
   *  Frenzy, Binding Cahulaks; "2[W] (main weapon) + 2[W] (off-hand weapon) + …" — Eruption of Steel). Before
   *  this only the FIRST term was read and the second was counted as a flat "+1". */
  wTerms: WeaponTerm[];
  flatDice: string | null;  // "2d8" when present instead of [W]
  extraDice: string[];      // additive dice beyond the primary term — the
                            // "+ 1d8" in "1[W] + 1d8 + Strength modifier"
  abilities: string[];      // ability modifiers referenced (flat union)
  /** Additive GROUPS of either-or candidates: one ability is picked per
   *  group, the groups' mods ADD. "Dexterity modifier + Charisma modifier"
   *  (Sly Flourish) → [['dex'],['cha']]; "Charisma or Constitution
   *  modifier" (Eldritch Blast) → [['cha','con']]. The corpus has 67
   *  additive and 78 either-or lines — a flat list can't serve both
   *  (pick-one under-stated every additive power; summing over-stated
   *  every either-or power). */
  abilityGroups: string[][];
  flatBonus: number;        // literal "+ 2" style additions
  /** The roll is the modifier alone — "Wisdom modifier radiant damage"
   *  (no die, no number). The workup rolls no dice for it. */
  abilityHead?: boolean;
  /** 0.8.351 (B-RULES2): "twice Intelligence modifier damage" (2) / "half Strength modifier damage" (0.5) — an
   *  ability head multiplied, as Chilling Cloud's 21st-level tier prints it. Absent = 1. */
  abilityFactor?: number;
}

/**
 * 0.8.330 (Venomous Bloodfang, "1[W] + Strength, Dexterity, or Constitution damage + 2d6 necrotic damage"): an ability —
 * or a list of them — added into a damage expression with the word "modifier" left out is the modifier: "5[W] + Strength
 * damage" (Reaving Strike), "1d10 + Wisdom cold damage" (Chains of Letherna), "3d6 + Intelligence or Charisma psychic
 * damage" (Reshape Battlefield). 4e has no other ability damage. The ability was dropped from the roll — on the sheet and
 * in the delve — and the head read the next packet's type. The word is restored for every reader.
 */
export function restoreModifierWord(line: string): string {
  const AB = 'strength|constitution|dexterity|intelligence|wisdom|charisma';
  const TYPE = 'acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder';
  return line.replace(new RegExp(String.raw`(\+\s*(?:your\s+)?)((?:${AB})(?:(?:\s*,\s*(?:or\s+)?|\s+or\s+)(?:${AB}))*)(?!\s+modifier\b)(?=\s+(?:(?:${TYPE})(?:\s*,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+|\s+))*damage\b)`, 'gi'), '$1$2 modifier');
}

export function parseDamageLine(line: string | null | undefined): ParsedDamageLine | null {
  if (!line) return null;
  line = restoreModifierWord(line);
  // A "Level 21: …" scaling clause is a FUTURE expression, never today's — the
  // level scaler (scaleHitLineForLevel) folds it into the head once the
  // character reaches it. Grasping Shards prints "Wisdom modifier radiant
  // damage…\rLevel 21: 1d10 + Wisdom modifier radiant damage."; with no die in
  // the head the mid-line fallback below found the clause's 1d10 and a level-11
  // invoker's card read 1d10+9 (Hs28wVKe8PUgbbCDNss4).
  const text = line.replace(/\s+/g, ' ').trim().split(/\bLevel\s+\d+\s*:/i)[0].trim();
  // Primary: the line starts with the damage expression (the common case).
  let w = text.match(/^(\d+)\s*\[\s*W\s*\]/i);
  let dice: RegExpMatchArray | null = w ? null : text.match(/^(\d+d\d+)/i);
  // A FLAT head: "3 + Strength modifier damage." (Slash and Pummel's secondary, every "N + ability modifier"
  // stage line), "5 fire damage". No die leads the line, so both start-anchored reads above miss it and the
  // mid-line fallback below wants a die too — the whole line returned null, and the Brawler's second swing
  // marked its target and dealt nothing (7iLRPy95DAofYyfgg3K2). The number is the flat term.
  const flatHead = !w && !dice
    ? text.match(/^(\d+)\s*(?:\+\s*(?:your\s+)?(?:strength|constitution|dexterity|intelligence|wisdom|charisma|highest)\b|(?:[a-z]+\s+(?:and\s+[a-z]+\s+)?)?damage\b)/i)
    : null;
  // An ABILITY head: the whole roll is a modifier — "Wisdom modifier radiant damage" (Grasping Shards and the
  // other heroic invoker/cleric at-wills whose dice arrive at 21st level). No die and no number: the ability
  // scan below reads the modifier, and the workup adds the usual flat terms to it.
  // 0.8.351 (B-RULES2): with a factor word in front — "twice Intelligence modifier cold damage" (a 21st-level tier).
  const factorHead = !w && !dice && !flatHead ? /^(twice|one-?half|half)\s+/i.exec(text) : null;
  const abilityText = factorHead ? text.slice(factorHead[0].length) : text;
  const abilityHead = !w && !dice && !flatHead
    && /^(?:your\s+)?(?:strength|constitution|dexterity|intelligence|wisdom|charisma)(?:(?:\s*,\s*(?:or\s+)?|\s+or\s+)(?:strength|constitution|dexterity|intelligence|wisdom|charisma))*\s+modifier\b[^.;]*?\bdamage\b/i.test(abilityText);
  // Where to scan for ability mods / flat additions: from the damage expression
  // onward. For a start-anchored line that's the whole line.
  let scope = text;

  if (!w && !dice && !flatHead && !abilityHead) {
    // Fallback: the damage roll appears MID-line. A whole family of errata
    // "pull/slide-then-damage" powers (e.g. Come and Get It — "…it takes 1[W]
    // damage.") lead with movement text, so the roll isn't at the start. Only
    // accept an expression that is actually the damage roll — immediately (or
    // via "+ ability modifier") followed by the word "damage". [W]/NdN forms
    // can't match "2 squares", and the trailing "damage" excludes "save ends"
    // riders and other bare numbers.
    const midW = text.match(/(\d+)\s*\[\s*W\s*\](?:\s*\+\s*[^.,;]*?)?\s+damage\b/i);
    const midDice = midW ? null : text.match(/(\d+d\d+)(?:\s*\+\s*[^.,;]*?)?\s+damage\b/i);
    if (!midW && !midDice) return null;
    if (midW) { w = midW; scope = text.slice(midW.index); }
    else { dice = midDice; scope = text.slice(midDice!.index); }
  }

  // Ability mods and flat additions both scan ONLY the damage clause — the
  // segment up to the word "damage". Scanning the whole line pulled in
  // ability references from LATER effect clauses: Thunderwave's "…push the
  // target a number of squares equal to your Wisdom modifier" inflated its
  // damage to 1d6+Int+Wis (builder→cards net catch, 2026-08-04).
  const head = scope.split(/damage/i)[0] ?? scope;
  const abilities: string[] = [];
  const abilityGroups: string[][] = [];
  const lower = head.toLowerCase();
  // Match the full alternation phrase before "modifier" — "Charisma or
  // Constitution modifier" carries BOTH choices, and the old adjacent-word
  // scan saw only Constitution (Eldritch Strike, a user's report).
  // Each MATCH is one additive group; the or/comma chain INSIDE a match is
  // that group's either-or candidate set (see abilityGroups above).
  const ALT = /\b((?:strength|constitution|dexterity|intelligence|wisdom|charisma)(?:(?:\s*,\s*(?:or\s+)?|\s+or\s+)(?:strength|constitution|dexterity|intelligence|wisdom|charisma))*)\s+modifier/g;
  for (const m of lower.matchAll(ALT)) {
    // Text order, not canonical order — the printed-first ability wins
    // modifier ties in the best-of pick, matching the book's presentation.
    const group: string[] = [];
    for (const am of m[1].matchAll(/strength|constitution|dexterity|intelligence|wisdom|charisma/g)) {
      const short = ABILITY_SHORT[am[0]];
      if (!group.includes(short)) group.push(short);
      if (!abilities.includes(short)) abilities.push(short);
    }
    // The same phrase repeated in one clause is the parser seeing an echo
    // (scaling text is already head-scoped away), not a second addition.
    if (group.length > 0 && !abilityGroups.some(g => g.join() === group.join())) {
      abilityGroups.push(group);
    }
  }
  // "…+ your highest ability modifier cold damage" (Primordial Adept):
  // no named ability — all six (or the stated subset) as EITHER-OR
  // candidates; the workup's best-of already follows the attack's pick,
  // matching the printed same-ability rule (with the attack-line
  // twin above).
  if (abilities.length === 0) {
    const hm = lower.match(/highest (mental |physical )?ability (?:score|modifier)/);
    if (hm) {
      const subset = hm[1]?.startsWith('mental') ? ['intelligence', 'wisdom', 'charisma']
        : hm[1]?.startsWith('physical') ? ['strength', 'constitution', 'dexterity']
        : ABILITIES;
      abilities.push(...subset.map(ab => ABILITY_SHORT[ab]));
      abilityGroups.push(subset.map(ab => ABILITY_SHORT[ab]));
    }
  }
  // Literal numeric additions like "+ 2" that aren't part of dice or "save ends" noise:
  // only accept the pattern "[W]/dice ... + N damage" segment
  let flatBonus = flatHead ? parseInt(flatHead[1], 10) : 0;
  // 0.8.309: "+ 1[W]" is a SECOND WEAPON TERM, not a flat +1. The old scan counted it as one, so
  // Blood-Spattered Frenzy's "2[W] + 1[W] (off-hand weapon)" rolled two weapon dice and a +1 instead of three
  // dice — a whole weapon die lost, and the off hand's die never rolled at all.
  const flatMatches = head.match(/\+\s*(\d+)(?!\s*(?:d\d|\[\s*W))/gi);
  if (flatMatches) {
    for (const m of flatMatches) flatBonus += parseInt(m.replace(/[^\d-]/g, ''), 10);
  }
  // Additive dice BEYOND the primary term — "1[W] + 1d8 + Strength modifier
  // damage" (Devastating Strike): the +1d8 had no representation, so the
  // workup silently under-stated the damage (a user's ticket). Scan is
  // clause-scoped like the ability/flat scans; when the primary is itself a
  // dice term, the first NdN in the clause IS that primary — skip it.
  const extraDice: string[] = [];
  let skipPrimaryDice = dice !== null;
  for (const m of head.matchAll(/\d+d\d+/gi)) {
    if (skipPrimaryDice) { skipPrimaryDice = false; continue; }
    extraDice.push(m[0].toLowerCase());
  }
  // 0.8.309: EVERY `N[W]` term of the expression, each with the hand the card marks for it. The multiplier the
  // rest of the code reads (`wCount`) is their sum, so a reader that knows only it is never told less than the
  // card prints; `wTerms` is what rolls each term against its own weapon.
  const wTerms: WeaponTerm[] = [];
  for (const m of head.matchAll(/(\d+)\s*\[\s*W\s*\]/gi)) {
    const hand = handMarkAt(scope, (m.index ?? 0) + m[0].length);
    wTerms.push({ count: parseInt(m[1], 10), ...(hand ? { hand } : {}) });
  }
  // A mark printed AFTER the word "damage" closes the expression, so it belongs to that expression's last term
  // ("1[W] + Strength modifier damage (off-hand weapon)" — Ruffling Sting; Two-Wolf Pounce's "(main weapon)").
  if (wTerms.length && !wTerms[wTerms.length - 1].hand) {
    const dm = /\bdamage\b/i.exec(scope);
    const h = dm ? handMarkAt(scope, dm.index + dm[0].length) : undefined;
    if (h) wTerms[wTerms.length - 1].hand = h;
  }
  return {
    wCount: wTerms.length ? wTerms.reduce((s, t) => s + t.count, 0) : w ? parseInt(w[1], 10) : null,
    wTerms,
    flatDice: dice ? dice[1] : null,
    extraDice,
    abilities,
    abilityGroups,
    flatBonus,
    ...(abilityHead ? { abilityHead: true } : {}),
    ...(abilityHead && factorHead ? { abilityFactor: /twice/i.test(factorHead[1]) ? 2 : 0.5 } : {}),
  };
}

// ── Conditional stat bucket matching ────────────────────────────────────────

/**
 * Does a conditional stat name like "weapon,axe group:attack" apply to this
 * power+weapon context? Unknown condition tokens fail closed (bonus not
 * applied) — never guess a bonus in.
 */
/** 4e weapon groups whose bare name can appear as a bucket token. Excludes
 *  'staff' (also an implement type and a weapon name) and 'unarmed' (power
 *  keyword) — ambiguous tokens keep their existing meanings. */
const BARE_WEAPON_GROUPS = new Set([
  'axe', 'bow', 'crossbow', 'flail', 'hammer', 'heavy blade', 'light blade',
  'mace', 'pick', 'polearm', 'sling', 'spear',
]);

/** Implement types whose bare name can appear as a bucket token ("tome,
 *  implement:attack"). Excludes 'staff' (handled with its group/type dual
 *  meaning above). */
const BARE_IMPLEMENT_TYPES = new Set([
  'orb', 'rod', 'tome', 'totem', 'wand', 'holy symbol', 'ki focus', 'instrument',
]);

export function bucketApplies(
  conditions: string[],
  power: PowerInfo,
  wield: WeaponContext | null,
  resolveIdName?: (id: string) => string | null,
  resolveAssociated?: (featId: string) => string[] | null,
): boolean {
  for (const raw of conditions) {
    const cond = raw.trim().toLowerCase();
    if (!cond) continue;
    const assoc = /^(id_\S+)\s+association$/.exec(cond);
    if (assoc) {
      // "<feat id> association" — the feat's own Associated Powers list
      // (Power of Poison: Overwhelming Strike, Enfeebling Strike, Grasping
      // Shards, Righteous Brand). Every domain feat's damage bonus rode
      // this token and failed closed at the id branch below (
      // Hs28wVKe8PUgbbCDNss4).
      const list = resolveAssociated?.(raw.trim().replace(/\s+association$/i, '')) ?? null;
      const name = (power.name ?? '').toLowerCase();
      if (!list || !name || !list.some(p => p.trim().toLowerCase() === name)) return false;
      continue;
    }
    if (/^id_/.test(cond)) {
      // 0.8.342 (a user's Hexblade): the id of the thing IN HAND — the pact-weapon features scope their off-hand
      // enhancement, expertise, focus and superior-implement bonuses to "ID_WOG_HEXBLADE_TRAIT_WEAPON_<n>", the
      // pact weapon's own base row. Matched by id, never by name: the row is renamed for its item (Blade of
      // Annihilation), and a pact weapon NOT in hand falls through to the class/power reading below and fails.
      if (wield?.ids?.some(id => id.trim().toLowerCase() === cond)) continue;
      // ID-scoped token: a CLASS id ("ID_FMP_CLASS_9" = wizard powers —
      // Elemental Empowerment) or a POWER id ("ID_FMP_POWER_1590:healing"
      // = Inspiring Word only — Cragborn Courage and four other healing
      // feats, census 2026-08-03). Resolve to the display name and match
      // the power's class OR its own name; unresolvable stays fail-closed.
      const name = resolveIdName?.(raw.trim()) ?? null;
      if (!name) return false;
      const lower = name.toLowerCase();
      if (lower !== (power.className ?? '').toLowerCase()
        && lower !== (power.name ?? '').toLowerCase()) return false;
    } else if (cond === 'weapon') {
      if (!power.keywords.includes('weapon') || !wield || wield.isImplement) return false;
    } else if (cond === 'implement') {
      if (!power.keywords.includes('implement')) return false;
    } else if (cond === 'melee' || cond === 'ranged' || cond === 'close' || cond === 'area') {
      // Basic attacks often carry a null attackType in the data — their
      // basicAttack discriminant is authoritative for melee/ranged, so a
      // "ranged" bucket (Bracers of Archery) reaches the RBA too.
      if (power.attackType !== cond && power.basicAttack !== cond) return false;
    } else if (cond.endsWith(' implement group')) {
      // 0.8.349 (owed since 0.8.331): Implement Expertise's weapon-group picks — "Light Blade implement group:attack"
      // (Implement Expertise (Light Blade), (Heavy Blade), (Spear), …) — an IMPLEMENT power made through a weapon of
      // that group used as the implement (a sorcerer's dagger, a swordmage's blade). It fell into the plain ' group'
      // branch as the group "light blade implement" and never matched, so the pick paid nothing.
      const group = cond.slice(0, -' implement group'.length).trim();
      if (!power.keywords.includes('implement') || !wield || !wield.isImplement || !wield.groups.includes(group)) return false;
    } else if (cond.endsWith(' group')) {
      const group = cond.slice(0, -' group'.length).trim();
      if (!wield || !wield.groups.includes(group)) return false;
    } else if (cond.endsWith(' implement')) {
      // "<type> implement" (e.g. "wand implement", "instrument implement"):
      // the power must have the implement keyword AND the wielded implement
      // must be of that type. Bard weapliments carry implementTypes too, so
      // this reaches a Songblade used as an implement — not only dedicated
      // wands/instruments. (The bare "implement" token is handled above.)
      // CB pluralizes some type tokens ("Ki Focuses implement" — Ki Focus
      // Expertise; our implementTypes carry the singular). Normalize the
      // irregulars, then a bare trailing-s, before matching (two users:
      // the expertise bonus never applied).
      let type = cond.slice(0, -' implement'.length).trim();
      if (type === 'ki focuses') type = 'ki focus';
      else if (type === 'staves') type = 'staff';
      else if (type === 'holy symbols') type = 'holy symbol';
      // 0.8.362 (C1KXpVa5): "<type> implement" beside "weapon" — Ki Focus Expertise's "Ki Focuses
      // implement,weapon:attack" — is a WEAPON attack made using that implement: the weapon context says which implement
      // it draws on (an attuned ki focus, `withImplementTypes`). It used to demand the implement keyword, which no weapon
      // power has, so the weapon half never paid on the sheet (the table's stamped rider paid it).
      if (wield && !wield.isImplement && power.keywords.includes('weapon')
        && conditions.some(c => c.trim().toLowerCase() === 'weapon')
        && (wield.withImplementTypes ?? []).includes(type)) continue;
      if (!power.keywords.includes('implement')) return false;
      // 0.8.331 (Versatile Expertise (Dagger)): a dagger's type column reads "light blade" — its own name
      // ("Dagger", "Incendiary dagger") is what says it is a dagger implement (implementTypesNamedBy).
      const types = [...(wield?.implementTypes ?? []),
        ...(wield?.isImplement ? implementTypesNamedBy(wield.baseName ?? wield.name) : [])];
      if (!wield || !wield.isImplement
        || !(types.includes(type) || (type.endsWith('s') && types.includes(type.slice(0, -1))))) return false;
    } else if (cond === 'melee basic' || cond === 'ranged basic') {
      // Basic-attack-scoped buckets (feat-coverage sweep: 14 nodes).
      if (power.basicAttack !== cond.split(' ')[0]) return false;
    } else if (cond === 'at-will' || cond === 'atwill' || cond === 'encounter' || cond === 'daily') {
      const usage = (power.usage ?? '').toLowerCase().replace(/\s+/g, '-');
      if (usage !== (cond === 'atwill' ? 'at-will' : cond)) return false;
    } else if (cond === 'one-hand' || cond === 'one-handed') {
      if (!wield || !/^one/i.test(wield.handsRequired ?? '')) return false;
    } else if (cond === 'two-hands' || cond === 'two-handed') {
      if (!wield || !/^two/i.test(wield.handsRequired ?? '')) return false;
    } else if (cond === (power.className ?? '').toLowerCase()) {
      // bare class-name token ("psion") — matches this power's class
    } else if (wield && (cond === wield.name.toLowerCase()
      || cond === (wield.baseName ?? '').toLowerCase())) {
      // exact weapon name condition — matches (baseName keeps this working
      // when an enchantment composes the display name)
    } else if (cond === 'staff') {
      // Bare 'staff' is excluded from BARE_WEAPON_GROUPS (it's also an
      // implement type), but Implement Focus (Staff) writes
      // "staff,implement:damage" — match when the wielded item is staff-
      // group OR a staff-type implement (the +1/+2/+3 never
      // applied to the reporter's Mindwarp staff).
      if (!wield || !(wield.groups.includes('staff') || (wield.implementTypes ?? []).includes('staff'))) return false;
    } else if (BARE_IMPLEMENT_TYPES.has(cond)) {
      // Bare implement-type token — "tome,implement:attack" (Tome
      // Expertise, Implement Focus (Tome), the Chronicle of the Dawn War
      // items), "ki focus:damage", … Only the "<type> implement" suffix
      // form was recognized; the bare form failed closed on ~40 rules
      // (quality-sweep token audit, 2026-08-02).
      if (!wield || !(wield.implementTypes ?? []).includes(cond)) return false;
    } else if (cond === 'fortitude' || cond === 'reflex' || cond === 'will' || cond === 'ac') {
      // Defense-target token — Resplendent Gloves' "will:damage" (+N when
      // attacking Will). Match against the defense this power attacks,
      // parsed from its attack line; unknown → fail closed like every
      // other token (quality-sweep token audit, 2026-08-02).
      const m = (power.attackLine ?? '').match(/vs\.?\s+(AC|Fortitude|Reflex|Will)/i);
      if (!m || m[1].toLowerCase() !== cond) return false;
    } else if (BARE_WEAPON_GROUPS.has(cond)) {
      // Bare group token — some CB buckets write "axe" where others write
      // "axe group" (feat-coverage sweep 2026-07-31). Only tokens that are
      // group names and NOT weapon/power names are in the set, so this
      // can't shadow the exact-name matches above.
      if (!wield || !wield.groups.includes(cond)) return false;
    } else if (cond === (power.name ?? '').toLowerCase()) {
      // exact power-name token ("flurry of blows:damage" — the bucket
      // applies to that one power) — matches
    } else if (cond === 'melee weapon') {
      // "melee weapon attacks" (Dirty Fighting) — weapon-keyword melee power.
      if (!power.keywords.includes('weapon') || power.attackType !== 'melee'
        || !wield || wield.isImplement) return false;
    } else if (cond === 'two-weapon' || cond === 'two-melee-weapon' || cond === 'two-melee-weapon-close') {
      // Wielding a melee weapon in each hand (Two-Weapon Fighting +1 damage,
      // Tempest Technique, Flashing Blade / Spinning Axe Mastery). The flag
      // is computed from the equipped hands; absent → fail closed. The
      // "-close" spelling is CB's close-weapon-attack twin of the same gate.
      if (!wield?.dualWieldingMelee) return false;
    } else if (cond === 'two-melee-offhand' || cond === 'two-melee-offhand-close') {
      // Attack made WITH an off-hand-property weapon while dual wielding —
      // Tempest Technique's +1 attack and its extra +1 damage rode these
      // buckets and failed closed (off-hand damage +1 not +2, no
      // attack bonus at all). A double weapon's secondary end carries the
      // off-hand property, so an urgrosh qualifies.
      if (!wield?.dualWieldingMelee || !(wield.properties ?? []).includes('off-hand')) return false;
    } else if (cond === 'two-blade') {
      // Fey Blades: a light blade in EACH hand.
      if (!wield?.dualWieldingMelee
        || !wield.groups.includes('light blade')
        || !(wield.offHandGroups ?? []).includes('light blade')) return false;
    } else if (cond === 'strength' || cond === 'constitution' || cond === 'dexterity'
      || cond === 'intelligence' || cond === 'wisdom' || cond === 'charisma') {
      // Ability-scope token (Tactician's Armor "Intelligence:damage" — +1 to
      // Int-modifier-derived damage values): the power's Hit line must
      // derive from that ability's modifier.
      if (!(power.hitLine ?? '').toLowerCase().includes(cond)) return false;
    } else if (cond === 'military' || cond === 'simple' || cond === 'superior') {
      // Weapon-category token (Githzerai Blade Master's "military").
      if (!wield || !(wield.weaponCategory ?? '').startsWith(cond)) return false;
    } else if (cond === 'versatile' && (wield?.properties ?? []).includes(cond)) {
      // 0.8.351 (O-WEAPONS): Scrappy's "versatile:damage" — "When wielding a one-handed versatile weapon IN TWO HANDS".
      // It had matched any versatile weapon in any grip.
      if (!wield?.twoHandGrip) return false;
    } else if ((wield?.properties ?? []).includes(cond)) {
      // Weapon-property token — "heavy thrown" (Power Throw, Spiritbond),
      // "light thrown", "reach" (Raging Reach).
      // The wielded weapon carries the property — matches.
    } else if (power.keywords.includes(cond)) {
      // power keyword condition (e.g. "fire", "arcane") — matches
    } else {
      return false; // unknown condition → fail closed
    }
  }
  return true;
}

/** Collect applicable conditional bonuses for :attack or :damage. */
export function collectConditionalBonuses(
  input: PowerMathInput,
  power: PowerInfo,
  wield: WeaponContext | null,
  target: 'attack' | 'damage',
): TypedBonus[] {
  const out: TypedBonus[] = [];
  const suffix = `:${target}`;
  for (const [name, bonuses] of input.statBonuses) {
    const lower = name.toLowerCase();
    if (!lower.endsWith(suffix)) continue;
    const condPart = name.slice(0, name.length - suffix.length);
    const conditions = condPart.split(',');
    if (!bucketApplies(conditions, power, wield, input.resolveIdName, input.resolveAssociatedPowers)) continue;
    for (const b of bonuses) {
      if (b.conditional && !conditionActive(b.conditional, input)) continue; // situational — excluded unless toggled ON
      // A toggled-on situational bonus folds as UNCONDITIONAL: the toggle
      // is the player's statement that the condition holds. Keeping the
      // conditional text made resolveTypedBonuses (called without an
      // active-condition set in stackedTerms) filter the bonus right back
      // out — the chip showed "✓ applied" while the number never moved
      // (jMfpbhSM part 1).
      out.push(b.conditional ? { ...b, conditional: null } : b);
    }
  }
  // One SOURCE matching through several buckets applies ONCE. Elemental
  // Empowerment writes a bucket per element ("fire…:damage",
  // "lightning…:damage"); a fire-and-lightning power (Summon Balor)
  // matched both and double-dipped +8 — the same named bonus can't stack
  // with itself. Keep the highest value per source+type.
  const bySource = new Map<string, TypedBonus>();
  for (const b of out) {
    const key = `${b.source}|${b.type}`;
    const prev = bySource.get(key);
    if (!prev || b.value > prev.value) bySource.set(key, b);
  }
  return [...bySource.values()];
}

/** The ORIGINAL condition texts of the toggled-on bonuses that fold into this
 *  power's :attack or :damage (collectConditionalBonuses strips them once
 *  folded). A condition can state a cost or a change the number alone can't
 *  carry — Power Attack's "if you take a -2 penalty to the attack roll", Power
 *  of Poison's "if you change the damage type to poison". */
export function appliedConditions(
  input: PowerMathInput,
  power: PowerInfo,
  wield: WeaponContext | null,
  target: 'attack' | 'damage',
): Array<{ condition: string; source: string }> {
  const out: Array<{ condition: string; source: string }> = [];
  if (!input.activeConditions?.length) return out;
  const suffix = `:${target}`;
  for (const [name, bonuses] of input.statBonuses) {
    if (!name.toLowerCase().endsWith(suffix)) continue;
    const conditions = name.slice(0, name.length - suffix.length).split(',');
    if (!bucketApplies(conditions, power, wield, input.resolveIdName, input.resolveAssociatedPowers)) continue;
    for (const b of bonuses) {
      if (!b.conditional || !conditionActive(b.conditional, input)) continue;
      if (!out.some(o => o.condition.toLowerCase() === b.conditional!.toLowerCase())) {
        out.push({ condition: b.conditional, source: b.source });
      }
    }
  }
  return out;
}

const DAMAGE_TYPE_WORDS = ['acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'poison', 'psychic', 'radiant', 'thunder'];

/** The damage type a toggled-on "change the damage type to X" rider gives this
 *  power, or null. Power of Poison (its four associated powers) and the Widow
 *  of Arach-Tinilith's 10th-level feature (every divine attack power) share
 *  the condition, so one switch on the sheet retypes both (
 *  Hs28wVKe8PUgbbCDNss4 and yAwGah00g7sIwD0snq9g). The caller swaps the
 *  keywords BEFORE the workup, so keyword-scoped riders for the new type
 *  apply. */
export function damageRetypeFor(input: PowerMathInput, power: PowerInfo): string | null {
  if (!input.activeConditions?.length) return null;
  const isWeaponPower = power.keywords.includes('weapon');
  const wield = isWeaponPower ? input.weapon : power.keywords.includes('implement') ? input.implement : null;
  for (const { condition } of appliedConditions(input, power, wield, 'damage')) {
    const m = /\bchange\s+(?:the\s+|its\s+)?damage\s+type\s+to\s+([a-z]+)/i.exec(condition);
    if (m && DAMAGE_TYPE_WORDS.includes(m[1].toLowerCase())) return m[1].toLowerCase();
  }
  return null;
}

/** Healing bonuses for a healing-keyword power (2026-08-03 — the
 *  healer item families were invisible). Three shapes compose:
 *  - plain `Healing` statadds (Healer's Brooch: universal healing bonus);
 *  - `<scope>:healing` buckets (Holy Healer's Weapon writes
 *    "Healing Word:healing" — power-name scoped, CB's own idiom);
 *  - `<scope>:healing` textstrings (dice riders like Gloves of the Healer).
 *  Unconditional entries fold; conditional ones return as reminders. */
export function collectHealingBonuses(
  input: PowerMathInput,
  power: PowerInfo,
): {
  fold: Array<{ value: number; source: string }>;
  reminders: Array<{ text: string }>;
} {
  const fold: Array<{ value: number; source: string }> = [];
  const reminders: Array<{ text: string }> = [];
  // Plain 'Healing' bonuses (Healer's Brooch) need the Healing keyword —
  // but SCOPED entries carry their own gate in the bucket conds, and some
  // deliberately target non-Healing powers (Rageblood Armor's "rage:healing"
  // regen fires on barbarian Rage powers). Scoped loops below run
  // for every power; bucketApplies decides.
  const isHealingPower = power.keywords.includes('healing');
  const isWeaponPower = power.keywords.includes('weapon');
  const isImplementPower = power.keywords.includes('implement');
  const wield = isWeaponPower ? input.weapon : isImplementPower ? input.implement : null;

  // Surge-conditional riders ("…when a target spends a healing surge")
  // only belong on powers that actually let someone spend one — Astral
  // Seal has the Healing keyword but spends no surge, and Gloves of the
  // Healer's rider showed on it anyway. No power text from the
  // caller ⇒ fail open, a visible-but-conditional line beats a lost one.
  const surgeGateOk = (line: string): boolean => {
    if (!/\bsurge/i.test(line)) return true;
    if (power.text == null) return true;
    return /healing surge/i.test(power.text);
  };

  const consider = (b: TypedBonus) => {
    if (b.conditional) {
      // A PURELY surge-scoped condition ("when the target spends a healing
      // surge (Healer's Armor)") is verifiable here: if this power's text
      // says it spends a healing surge, the condition is MET — fold the
      // bonus into the number instead of dangling a reminder (
      // Healer's Armor's +6 never reached Healing Word's computed value).
      const surgeOnly = /^when(ever)?\b[^,;]*spends? a healing surge\s*(\([^)]*\))?$/i.test(b.conditional.trim());
      if (surgeOnly && power.text != null && /healing surge/i.test(power.text)) {
        fold.push({ value: b.value, source: b.source });
        return;
      }
      const line = `${b.value >= 0 ? '+' : ''}${b.value} to hit points restored ${b.conditional}`;
      if (surgeGateOk(line)) reminders.push({ text: line });
    } else fold.push({ value: b.value, source: b.source });
  };
  if (isHealingPower) for (const b of input.statBonuses.get('Healing') ?? []) consider(b);
  for (const [name, bonuses] of input.statBonuses) {
    if (!/:healing$/i.test(name)) continue;
    const conds = name.slice(0, name.length - ':healing'.length).split(',');
    if (!bucketApplies(conds, power, wield, input.resolveIdName, input.resolveAssociatedPowers)) continue;
    for (const b of bonuses) consider(b);
  }
  for (const [key, text] of input.textProperties ?? []) {
    if (!text) continue;
    // Plain 'Healing' textstrings apply to every healing power (Battle
    // Cleric's Lore's surge-spender rider — census 2026-08-03).
    if (key === 'Healing') {
      if (!isHealingPower) continue;
      for (const line of String(text).split('\n')) {
        if (line.trim() && surgeGateOk(line)) reminders.push({ text: line });
      }
      continue;
    }
    if (!/:healing$/i.test(key)) continue;
    const conds = key.slice(0, key.length - ':healing'.length).split(',');
    if (!bucketApplies(conds, power, wield, input.resolveIdName, input.resolveAssociatedPowers)) continue;
    for (const line of String(text).split('\n')) {
      if (line.trim() && surgeGateOk(line)) reminders.push({ text: line });
    }
  }
  return { fold, reminders };
}

/** Area/close size adjustment for a power's blast or burst, from ":size"
 *  buckets (authored channel — CB has no size math). Unconditional entries
 *  auto-fold into the range line ("Area burst 1" → 2, Resounding Thunder);
 *  conditional ones (Enlarge Spell's -2-per-die trade) are returned
 *  separately so the card can say "+1 more if …" without baking it in.
 *  Feat size bumps stack per the books (RT + Enlarge explicitly combine). */
export function collectAreaSizeBonuses(
  input: PowerMathInput,
  power: PowerInfo,
): {
  auto: Array<{ source: string; value: number }>;
  optional: Array<{ source: string; value: number; condition: string }>;
} {
  const auto: Array<{ source: string; value: number }> = [];
  const optional: Array<{ source: string; value: number; condition: string }> = [];
  const isWeaponPower = power.keywords.includes('weapon');
  const isImplementPower = power.keywords.includes('implement');
  const wield = isWeaponPower ? input.weapon : isImplementPower ? input.implement : null;
  for (const [name, bonuses] of input.statBonuses) {
    const lower = name.toLowerCase();
    if (!lower.endsWith(':size')) continue;
    const conds = name.slice(0, name.length - ':size'.length).split(',');
    if (!bucketApplies(conds, power, wield, input.resolveIdName, input.resolveAssociatedPowers)) continue;
    for (const b of bonuses) {
      if (b.conditional) optional.push({ source: b.source, value: b.value, condition: b.conditional });
      else auto.push({ source: b.source, value: b.value });
    }
  }
  return { auto, optional };
}

/** Situational bucket bonuses that MATCH this power but are excluded from
 *  the computed fold (their `conditional` text gates them) — surfaced as
 *  card reminder lines so a taken feat is never silently invisible
 *  (a user's level-30 sweep: Destructive Wizardry, Enlarge Spell, …).
 *  Same bucket grammar and wield selection as the fold itself. */
export function collectConditionalReminders(
  input: PowerMathInput,
  power: PowerInfo,
): Array<{ source: string; condition: string; target: 'attack' | 'damage'; value: number; applied?: boolean; type?: string }> {
  // 0.8.353 (E-EXPORT3): `type` = the bonus type ("feat", "racial"…), for the .dnd4e's Conditions lines ("+1 Racial bonus
  // to attack rolls against bloodied foes - Bloodhunt."); untyped and the prose rows carry none.
  const out: Array<{ source: string; condition: string; target: 'attack' | 'damage'; value: number; applied?: boolean; type?: string }> = [];
  const isWeaponPower = power.keywords.includes('weapon');
  const isImplementPower = power.keywords.includes('implement');
  const wield = isWeaponPower ? input.weapon : isImplementPower ? input.implement : null;
  for (const [name, bonuses] of input.statBonuses) {
    const m = name.toLowerCase().match(/:(attack|damage)$/);
    if (!m) continue;
    const conds = name.slice(0, name.length - (m[1].length + 1)).split(',');
    if (!bucketApplies(conds, power, wield, input.resolveIdName, input.resolveAssociatedPowers)) continue;
    for (const b of bonuses) {
      if (!b.conditional) continue;
      // Toggled-on situations fold into the numbers; the reminder STAYS,
      // flagged applied — the silently vanishing line read as a bug
      // ("goes away when you click charging... seems backwards",
      // a user).
      const applied = conditionActive(b.conditional, input);
      out.push({ source: b.source, condition: b.conditional, target: m[1] as 'attack' | 'damage', value: b.value, ...(applied ? { applied: true } : {}),
        ...(b.type && b.type !== 'untyped' ? { type: b.type } : {}) });
    }
  }
  // Prose riders stored as bucket-shaped textstrings (Enlarge Spell:
  // "ID_FMP_CLASS_9,At-Will:damage" → "If you take a -2 (…bigger burst)").
  // value 0 marks them text-only; the source feat name isn't retained by
  // the textstring pipeline, so the prose speaks for itself.
  for (const [key, text] of input.textProperties ?? []) {
    const m = key.toLowerCase().match(/:(attack|damage)$/);
    if (!m || !text) continue;
    const conds = key.slice(0, key.length - (m[1].length + 1)).split(',');
    if (!bucketApplies(conds, power, wield, input.resolveIdName, input.resolveAssociatedPowers)) continue;
    // A bucket can carry one line per source entry (newline-joined by the
    // evaluator) — one reminder each.
    for (const line of String(text).split('\n')) {
      if (line.trim()) out.push({ source: 'Feat', condition: line, target: m[1] as 'attack' | 'damage', value: 0 });
    }
  }
  return out;
}

// ── Superior implement properties ───────────────────────────────────────────
// Rule text (MME/HotFL): Accurate +1 attack; Unerring/Undeniable/Unstoppable
// +1 attack vs. Reflex/Will/Fortitude; Deadly +1/+2/+3 damage by tier;
// Energized (type) +2/+3/+4 damage when the power has that keyword.
// Distant/Forceful/Empowered Crit/Shielding are situational — display only.

/** Tier index 0/1/2 for heroic/paragon/epic scaling. */
function tierIndex(level: number): number {
  return level >= 21 ? 2 : level >= 11 ? 1 : 0;
}

/** Attack-roll terms from superior implement properties, given the target
 *  defense. Only called for implement powers wielding an implement. */
export function implementPropertyAttackTerms(
  properties: string[], defense: string, name: string,
): WorkupTerm[] {
  const out: WorkupTerm[] = [];
  const vsDefense: Record<string, string> = {
    unerring: 'Reflex', undeniable: 'Will', unstoppable: 'Fortitude',
  };
  for (const raw of properties) {
    const p = raw.trim().toLowerCase();
    if (p === 'accurate') {
      out.push({ label: `Accurate (${name})`, value: 1, type: 'item' });
    } else if (vsDefense[p] && vsDefense[p] === defense) {
      out.push({ label: `${raw.trim()} (${name})`, value: 1, type: 'item' });
    }
  }
  return out;
}

/** Damage-roll terms from superior implement properties. */
export function implementPropertyDamageTerms(
  properties: string[], level: number, powerKeywords: string[], name: string,
): WorkupTerm[] {
  const out: WorkupTerm[] = [];
  const tier = tierIndex(level);
  for (const raw of properties) {
    const p = raw.trim().toLowerCase();
    if (p === 'deadly') {
      out.push({ label: `Deadly (${name})`, value: tier + 1, type: 'item' });
    } else {
      const m = p.match(/^energized \(([a-z]+)\)$/);
      if (m && powerKeywords.includes(m[1])) {
        out.push({ label: `Energized ${m[1]} (${name})`, value: tier + 2, type: 'item' });
      }
    }
  }
  return out;
}

/**
 * A Hit line's tier bumps, resolved for the character's level so the ordinary parser sees the level-appropriate
 * dice: "Level 21: 2[W] + Strength modifier damage", "Increase damage to 2[W] … at 21st level" (the basic attacks),
 * and the racial cards' chained form without the word "damage" — "Increase to 2d6 + … fire damage at 11th level,
 * and to 3d6 + … at 21st level." (Firepulse; J87VdvLQBBQdKvg709YN). The whole dice chain is swapped,
 * not just the leading term (Devastating Strike's "Level 11: 1[W] + 2d8 + …" bumps the extra dice). Shared by the
 * sheet's workup and the delve's quick math, which used to read the level-1 dice at every level.
 */
export function scaleHitLineForLevel(hitLine: string, level: number): string {
  // 0.8.351 (B-RULES2, Chilling Cloud): an increase to an ability-only expression ("Increase damage to twice
  // Intelligence modifier at 21st level") replaces the line's ability head once the level is reached.
  const AB = 'strength|constitution|dexterity|intelligence|wisdom|charisma';
  const ABILITY_EXPR = String.raw`(?:(?:twice|one-?half|half)\s+)?(?:your\s+)?(?:${AB})(?:(?:\s*,\s*(?:or\s+)?|\s+or\s+)(?:your\s+)?(?:${AB}))*\s+modifier`;
  let abilityScaled: string | null = null;
  for (const sentence of hitLine.split(SPLIT_AFTER_DOT_SEMI_OR_CR)) {
    const m = new RegExp(String.raw`\bIncreases?\s+(?:the\s+)?(?:damage\s+)?to\s+(${ABILITY_EXPR})(?:\s+damage)?\s+at\s+(\d+)(?:st|nd|rd|th)\s+level`, 'i').exec(sentence);
    if (m && parseInt(m[2], 10) <= level) abilityScaled = m[1];
  }
  const headRe = new RegExp(String.raw`^\s*${ABILITY_EXPR}`, 'i');
  if (abilityScaled && headRe.test(hitLine)) hitLine = hitLine.replace(headRe, abilityScaled);
  let scaled: string | null = null;
  const CHAIN = String.raw`(?:\d+\s*\[\s*W\s*\]|\d+d\d+)(?:\s*\+\s*\d+d\d+)*`;
  for (const m of hitLine.matchAll(new RegExp(`Level (\\d+):\\s*(${CHAIN})`, 'gi'))) {
    if (parseInt(m[1], 10) <= level) scaled = m[2];
  }
  for (const sentence of hitLine.split(SPLIT_AFTER_DOT_SEMI_OR_CR)) {
    if (!/\bIncreases?\s+(?:the\s+)?(?:damage\s+)?to\s+/i.test(sentence)) continue;
    for (const m of sentence.matchAll(new RegExp(String.raw`\bto\s+(${CHAIN})[^.;]*?\bat\s+(\d+)(?:st|nd|rd|th)\s+level`, 'gi'))) {
      if (parseInt(m[2], 10) <= level) scaled = m[1];
    }
  }
  if (!scaled) return hitLine;
  // A head with no dice of its own ("Wisdom modifier radiant damage…
  // Level 21: 1d10 + Wisdom modifier radiant damage" — Grasping Shards):
  // the clause ADDS the dice in front of the modifier.
  if (!new RegExp(`^\\s*${CHAIN}`, 'i').test(hitLine)
    && /^\s*(?:your\s+)?(?:strength|constitution|dexterity|intelligence|wisdom|charisma)\b[^.;]*?\bmodifier\b/i.test(hitLine)) {
    return `${scaled} + ${hitLine.trimStart()}`;
  }
  return hitLine.replace(new RegExp(`^${CHAIN}`, 'i'), () => scaled!);
}

// ── Workup assembly ─────────────────────────────────────────────────────────

const CAP: Record<string, string> = { str: 'Str', con: 'Con', dex: 'Dex', int: 'Int', wis: 'Wis', cha: 'Cha' };

export function computePowerWorkup(input: PowerMathInput, power: PowerInfo): PowerWorkup {
  const isWeaponPower = power.keywords.includes('weapon');
  const isImplementPower = power.keywords.includes('implement');
  const wield = isWeaponPower ? input.weapon : isImplementPower ? input.implement : null;

  // Magic ammo's enhancement replaces the weapon's — but only on attacks
  // that fire it (ranged/area), never melee swings with the same weapon.
  const firesAmmo = !!wield && !wield.isImplement && wield.ammoEnhancement != null
    && (power.attackType === 'ranged' || power.attackType === 'area'
      || power.basicAttack === 'ranged');
  const enhValue = firesAmmo ? wield!.ammoEnhancement! : wield?.enhancement ?? 0;
  const enhLabel = firesAmmo ? (wield!.ammoLabel ?? 'magic ammo') : wield?.name ?? '';

  const halfLevel = Math.floor(input.level / 2);
  const parsedAttack = parseAttackLine(power.attackLine);
  let attack: AttackWorkup | null = null;

  if (parsedAttack) {
    // Candidate abilities = those in the attack line, plus basic-attack
    // ability substitutions: the flag-stat bridge (Internalize the Basic
    // Kata) and the generic ':key ability' channels (Weapon Finesse,
    // Intelligent Blademaster, Serene Archery, Striking Staff…). Best-of
    // semantics — a substitution the player wouldn't want never hurts.
    const candidates = [...parsedAttack.abilities];
    if (power.basicAttack === 'melee') {
      for (const ab of basicAttackAbilityOverrides(input.stats, wield)) {
        if (!candidates.includes(ab)) candidates.push(ab);
      }
    }
    for (const ab of keyAbilityOverrides(input.keyAbilityChannels, power, wield, 'attack')) {
      if (!candidates.includes(ab)) candidates.push(ab);
    }
    // Best ability among candidates — unless the player LOCKED one
    // (choose-at-creation powers: Razor Storm, Dragon Breath). A pin that
    // isn't a real candidate is ignored, fail open to best-of.
    const pin = power.id && input.abilityPicks ? input.abilityPicks[power.id] : undefined;
    const pinApplies = !!pin && candidates.includes(pin);
    let ability = candidates[0];
    if (pinApplies) {
      ability = pin!;
    } else {
      for (const ab of candidates) {
        if ((input.abilityMods[ab] ?? 0) > (input.abilityMods[ability] ?? 0)) ability = ab;
      }
    }
    const terms: WorkupTerm[] = [
      { label: `${CAP[ability]} mod${pinApplies ? ' (your pick)' : ''}`, value: input.abilityMods[ability] ?? 0, type: 'base' },
    ];
    // Parenthesized like every other term's qualifier — "+15 ½ level" read
    // as a typo next to "+4 Icy Heart (Feat)".
    if (halfLevel !== 0) terms.push({ label: '(½ level)', value: halfLevel, type: 'base' });
    if (parsedAttack.inlineBonus) terms.push({ label: 'power bonus (in attack line)', value: parsedAttack.inlineBonus, type: 'base' });
    if (isWeaponPower && wield && !wield.isImplement && wield.proficient && wield.proficiencyBonus) {
      terms.push({ label: `proficiency (${wield.name})`, value: wield.proficiencyBonus, type: 'proficiency' });
    }
    // Enhancement: the wielded item's own, or the inherent-bonus campaign
    // option's — whichever is higher, never both (enhancement type rule).
    const inh = input.inherentEnhancement ?? 0;
    if (inh > (wield ? enhValue : 0)) {
      terms.push({ label: 'enhancement (inherent)', value: inh, type: 'enhancement' });
    } else if (wield && enhValue) {
      terms.push({ label: `enhancement (${enhLabel})`, value: enhValue, type: 'enhancement' });
    }
    if (isImplementPower && wield?.isImplement && wield.properties?.length) {
      for (const t of implementPropertyAttackTerms(wield.properties, parsedAttack.defense, wield.name)) terms.push(t);
    }
    // Combat advantage is a flat rule, not a pool bonus — the toggle adds
    // the +2 directly (corpus ask: "CA situational row").
    if (input.activeConditions?.some(a => a.includes('combat advantage'))) {
      terms.push({ label: 'combat advantage', value: 2, type: 'base' });
    }
    const conditional = collectConditionalBonuses(input, power, wield, 'attack');
    for (const t of stackedTerms(conditional)) terms.push(t);
    keepHighestEnhancement(terms);

    attack = {
      total: terms.reduce((s, t) => s + t.value, 0),
      defense: parsedAttack.defense,
      ability: CAP[ability],
      terms,
      abilityChoiceNote: pinApplies
        ? `your locked pick (of ${candidates.map(a => CAP[a]).join('/')})`
        : candidates.length > 1
          ? `best of ${candidates.map(a => CAP[a]).join('/')}`
          : null,
      candidates: [...candidates],
    };
  }

  // At-will scaling clauses ("Level 21: 2d6 psychic damage.", "Level 11:
  // 2[W]…") bake in once the character reaches the threshold — the base
  // dice silently understated every 21+ character's computed damage.
  // Below the threshold the clause stays untouched book text:
  // annotating a future tier with today's stats would be wrong.
  let effectiveHitLine = power.hitLine;
  // No Hit line at all: walls/zones/auras deal automatic damage from the
  // EFFECT text (Wall of Winter). parseDamageLine's mid-line fallback
  // handles the prose lead-in; attack stays null — no to-hit exists, so
  // downstream renders an average-damage line instead of hit%.
  if (!effectiveHitLine && power.effectLine
      && /(\d+\s*\[\s*W\s*\]|\d+d\d+)(?:\s*\+\s*[^.,;]*?)?\s+damage\b/i.test(power.effectLine)) {
    effectiveHitLine = power.effectLine;
  }
  // 0.8.351 (B-RULES2): a damage tier printed in the Effect (Chilling Cloud) rides the Hit (rules/effectDamageIncrease).
  if (effectiveHitLine && effectiveHitLine === power.hitLine) {
    effectiveHitLine = liftEffectDamageIncrease(effectiveHitLine, power.effectLine)?.hit ?? effectiveHitLine;
  }
  if (effectiveHitLine) effectiveHitLine = scaleHitLineForLevel(effectiveHitLine, input.level);
  const parsedDamage = parseDamageLine(effectiveHitLine);
  let damage: DamageWorkup | null = null;
  if (parsedDamage) {
    // Dice part
    let dicePart: string | null = null;
    let weaponDiceNote: string | null = null;
    if (parsedDamage.wCount !== null) {
      if (!wield || wield.isImplement || !wield.damageDice) {
        dicePart = null; // [W] power with no weapon — no honest workup
      } else {
        const m = wield.damageDice.match(/^(\d+)d(\d+)$/i);
        if (m) {
          dicePart = `${parsedDamage.wCount * parseInt(m[1], 10)}d${m[2]}`;
          weaponDiceNote = `${parsedDamage.wCount}[W] = ${dicePart} (${wield.name})`;
        }
      }
    } else {
      // An ability-only roll ("Wisdom modifier radiant damage") has no dice
      // part at all — '' still builds the workup from its flat terms.
      dicePart = parsedDamage.flatDice ?? (parsedDamage.abilityHead ? '' : null);
    }

    if (dicePart !== null) {
      const terms: WorkupTerm[] = [];
      // Damage-roll ability substitution on melee basics (Internalize the
      // Basic Kata: Dex replaces Str for BOTH rolls; "still isn't
      // adding Dex to damage"). Best-of the printed ability and any
      // substitution flags, mirroring the attack-roll treatment above.
      let damageEntries = parsedDamage.abilities.map(ab => ({ ability: ab, half: false }));
      // One entry per GROUP. Within a group ("Charisma or Constitution
      // modifier", Eldritch Strike) ONE ability powers the swing — follow
      // the attack roll's pick when it's among the choices (printed rule:
      // same ability for attack and damage), else take the best modifier.
      // ACROSS groups ("Dexterity modifier + Charisma modifier", Sly
      // Flourish) the mods ADD — the old flat pick-one under-stated all
      // 67 additive powers in the corpus.
      if (parsedDamage.abilityGroups.length > 0) {
        const attackAb = attack ? attack.ability.toLowerCase() : null;
        damageEntries = parsedDamage.abilityGroups.map(group => {
          if (attackAb && group.includes(attackAb)) return { ability: attackAb, half: false };
          let best = group[0];
          for (const ab of group) {
            if ((input.abilityMods[ab] ?? 0) > (input.abilityMods[best] ?? 0)) best = ab;
          }
          return { ability: best, half: false };
        });
      }
      if (power.basicAttack && parsedDamage.abilities.length === 1) {
        const cands: Array<{ ability: string; half: boolean }> = [...damageEntries];
        if (power.basicAttack === 'melee') {
          for (const ab of basicDamageAbilityOverrides(input.stats, wield)) {
            if (!cands.some(c => c.ability === ab && !c.half)) cands.push({ ability: ab, half: false });
          }
        }
        // Half-mod (Melee Training) substitutions are one PACKAGE with the
        // attack roll — you use the feat for the whole swing or not at all.
        // If the attack roll chose the feat's ability, damage is its half
        // modifier and the printed Str is off the table; if the attack kept
        // another ability, the half entry never applies.
        const attackAb = attack ? attack.ability.toLowerCase() : null;
        const dmgOverrides = keyAbilityDamageOverrides(input.keyAbilityChannels, power, wield);
        const halfForAttack = attackAb ? dmgOverrides.find(o => o.half && o.ability === attackAb) : undefined;
        if (halfForAttack) {
          cands.length = 0;
          cands.push(halfForAttack);
        } else {
          for (const o of dmgOverrides) {
            if (o.half) continue;
            if (!cands.some(c => c.ability === o.ability && c.half === o.half)) cands.push(o);
          }
        }
        // Best by EFFECTIVE modifier — half-mod substitutions (Melee
        // Training errata) compare at floor(mod/2).
        const eff = (c: { ability: string; half: boolean }) => {
          const m = input.abilityMods[c.ability] ?? 0;
          return c.half ? Math.floor(m / 2) : m;
        };
        let best = cands[0];
        for (const c of cands) { if (eff(c) > eff(best)) best = c; }
        damageEntries = [best];
      }
      // 0.8.351 (B-RULES2): "twice Intelligence modifier" (a 21st-level tier) doubles the term; "half" halves it.
      const factor = parsedDamage.abilityFactor ?? 1;
      for (const d of damageEntries) {
        const mod = input.abilityMods[d.ability] ?? 0;
        const base = d.half ? Math.floor(mod / 2) : mod;
        terms.push({
          label: factor === 2 ? `twice ${CAP[d.ability]} mod` : factor === 0.5 ? `half ${CAP[d.ability]} mod`
            : d.half ? `half ${CAP[d.ability]} mod` : `${CAP[d.ability]} mod`,
          value: factor === 2 ? base * 2 : factor === 0.5 ? Math.floor(base / 2) : base,
          type: 'base',
        });
      }
      if (parsedDamage.flatBonus) terms.push({ label: 'power bonus', value: parsedDamage.flatBonus, type: 'base' });
      // Same higher-of rule as the attack side: item enhancement vs the
      // inherent-bonus campaign option.
      const dmgInh = input.inherentEnhancement ?? 0;
      if (dmgInh > (wield ? enhValue : 0)) {
        terms.push({ label: 'enhancement (inherent)', value: dmgInh, type: 'enhancement' });
      } else if (wield && enhValue) {
        terms.push({ label: `enhancement (${enhLabel})`, value: enhValue, type: 'enhancement' });
      }
      if (wield?.flatDamageBonus) {
        terms.push({ label: wield.flatDamageLabel ?? 'wield style', value: wield.flatDamageBonus, type: 'base' });
      }
      if (isImplementPower && wield?.isImplement && wield.properties?.length) {
        for (const t of implementPropertyDamageTerms(wield.properties, input.level, power.keywords, wield.name)) terms.push(t);
      }
      const conditional = collectConditionalBonuses(input, power, wield, 'damage');
      for (const t of stackedTerms(conditional, input.stats)) terms.push(t);
      keepHighestEnhancement(terms);

      const bonusTotal = terms.reduce((s, t) => s + t.value, 0);
      // Extra additive dice ride the dice part ("1d12+1d8"), not the flat
      // bonus — every downstream consumer (diceStats, parseDiceExpression,
      // the VTT extractors) already handles multi-dice chains.
      const diceExpr = [dicePart, ...parsedDamage.extraDice].filter(Boolean).join('+');
      damage = {
        expression: !diceExpr ? String(bonusTotal)
          : bonusTotal !== 0 ? `${diceExpr}${bonusTotal > 0 ? '+' : ''}${bonusTotal}` : diceExpr,
        terms,
        weaponDiceNote,
        ...(power.damageRetype ? { retype: power.damageRetype } : {}),
      };
    }
  }

  // A folded damage rider whose condition IS an attack penalty ("+2 damage if
  // you take a -2 penalty to the attack roll" — Power Attack, and the other
  // trade feats) pays that penalty on this same attack. The toggle folded the
  // damage alone: damage 1d8+7 beside an unchanged +8 (
  // IqA78Osj9aq976rHqDSU). One penalty per distinct condition — Power
  // Attack's one- and two-handed riders share their condition and cost -2 once.
  if (attack && damage) {
    for (const { condition, source } of appliedConditions(input, power, wield, 'damage')) {
      const m = /\btake\s+an?\s+[-−–](\d+)\s+penalty\s+to\s+(?:the\s+|your\s+|its\s+)?attack\s+rolls?\b/i.exec(condition);
      if (!m) continue;
      const pen = -parseInt(m[1], 10);
      attack.terms.push({ label: `${source.replace(/ \((?:Feat|feat)\)$/, '')} (the trade)`, value: pen, type: 'base' });
      attack.total += pen;
    }
  }

  return { attack, damage };
}

/** 0.8.342: enhancement bonuses never stack — a roll takes the highest one. The held item's own (or the inherent
 *  track's) term is pushed before the conditional buckets, and a bucket can carry an enhancement of its own: the
 *  Hexblade's pact weapon shares the implement's enhancement through an 'off-hand enhancement' bucket. Keeps the
 *  highest enhancement term in place and drops the rest (in place — the callers hold `const` arrays). */
function keepHighestEnhancement(terms: WorkupTerm[]): void {
  let best: WorkupTerm | null = null;
  for (const t of terms) if (t.type === 'enhancement' && (!best || t.value > best.value)) best = t;
  if (!best) return;
  for (let i = terms.length - 1; i >= 0; i--) {
    if (terms[i].type === 'enhancement' && terms[i] !== best) terms.splice(i, 1);
  }
}

/**
 * Run conditional bonuses through the interpreter's own stacking engine
 * (same-type → highest, untyped stack) and emit one workup term per bonus
 * that survives. Suppressed bonuses simply don't appear — the tooltip
 * shows exactly what counts.
 */
function stackedTerms(bonuses: TypedBonus[], _stats?: Map<string, number>): WorkupTerm[] {
  if (bonuses.length === 0) return [];
  const resolved = resolveTypedBonuses(bonuses);
  return resolved.active
    .filter(b => b.value !== 0)
    .map(b => ({ label: b.source, value: b.value, type: b.type }));
}
