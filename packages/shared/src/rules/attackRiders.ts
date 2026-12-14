/**
 * Attack/damage rider stamp — the engine-less contract for conditional
 * attack/damage bonuses (Wave 5 ENG-1).
 *
 * At character save, exportAttackRiders() resolves the interpreter's
 * conditional stat buckets (`cond,cond:attack|damage` — feat bonuses,
 * item property effects, custom bonuses) against the EQUIPPED wields:
 * every wield-shaped token (weapon group, exact item name, hands,
 * weapon property, implement type, dual-wield family) is evaluated NOW,
 * and what survives is a flat rider list whose remaining conditions are
 * POWER-shaped only (keyword / attack kind / usage / class / defense).
 * Engine-less readers (the delve quick math, VTT power cards) match
 * riders per power with riderApplies() — no interpreter, no bucket
 * grammar, no item Property text.
 *
 * Fail closed everywhere, matching bucketApplies: a bucket with a token
 * neither half understands stamps nothing, and situational bonuses
 * (conditional text like "when charging") never stamp — they stay sheet
 * reminders. The stamp refreshes on every save; old saves simply lack it.
 *
 * 0.8.306: one family of conditions is not situational at all — it is
 * decided by what the CHARACTER is rather than by what happens in play.
 * A genasi with one elemental manifestation is always manifesting it, so
 * "When manifesting firesoul …" (Shocking Flame) is resolved here beside
 * the wield tokens. See `conditionHoldsNow`.
 */

import type { TypedBonus, BonusType } from './types.js';
import { resolveTypedBonuses } from './bonusStacking.js';

/** What the stamp needs to know about one equipped wield. Built by the
 *  save path from the interpreter's EquipmentState (already-parsed groups
 *  and implement types — never raw item text). */
export interface RiderWield {
  /** Weapon groups, lowercase ('heavy blade', 'bow', …). */
  groups: string[];
  /** Item name, lowercase — exact-name bucket tokens (base name, no
   *  enchantment suffix). */
  name?: string | null;
  /** 'One-handed' / 'Two-handed'. */
  handsRequired?: string | null;
  /** Weapon properties, lowercase ('off-hand', 'heavy thrown', …). */
  properties?: string[];
  /** Implement types this wield satisfies, lowercase. */
  implementTypes?: string[];
  isImplement?: boolean;
  /** 'military melee' / 'simple ranged' / … — usually UNKNOWN at save
   *  (not stored on items); category tokens then fail closed. */
  weaponCategory?: string | null;
  /** A melee weapon in each hand (two-weapon bucket family). */
  dualWieldingMelee?: boolean;
  /** Off-hand weapon's groups, lowercase (two-blade token). */
  offHandGroups?: string[];
  /** 0.8.342: the held row's own catalogue ids (its base row's, an attached enchantment's) — an id-scoped bucket
   *  token can name the thing in hand (the Hexblade's "ID_WOG_HEXBLADE_TRAIT_WEAPON_2,ID_FMP_CLASS_7:attack"). */
  ids?: string[];
}

/** One stamped rider: a flat bonus plus the power-shaped conditions the
 *  reader can check from power fields alone. Short keys — this ships on
 *  every character doc. */
export interface StampedRider {
  /** Which roll this modifies. */
  t: 'attack' | 'damage';
  v: number;
  /** Bonus type for stacking (same type takes highest, untyped stacks). */
  type: BonusType;
  /** Display source ("Bracers of Archery", "Weapon Focus"). */
  src: string;
  /** Which wield satisfied the bucket's wield-half. Readers pick by the
   *  power's own keyword: weapon-keyword powers consume 'weapon' riders,
   *  implement-keyword powers 'implement' ones, 'any' always applies.
   *  0.8.305: this is a record of WHICH SLOT was holding the thing, not a
   *  constraint on the power — when `requires` is set, that word is the
   *  power-keyword scope and this one is ignored (Staff Expertise's
   *  "weapon powers … used with a staff" is stamped off the IMPLEMENT
   *  wield when the staff sits in the implement slot). */
  w: 'weapon' | 'implement' | 'any';
  /** 0.8.305: the weapon GROUP the bucket's wield-half named ("weapon,staff
   *  group" → 'staff'). The wield is resolved at save, so without this the
   *  restored modifier lost the scope and applied to every weapon power —
   *  and a weapon swapped mid-delve kept a bonus it no longer earns. */
  wg?: string[];
  /** 0.8.305: the implement TYPE the bucket's wield-half named ("staff
   *  implement" → 'staff', "wand implement" → 'wand'). Same reason. */
  it?: string[];
  /** 0.8.349: stamped although nothing held at save satisfied its scope (the bow's expertise saved with the longsword
   *  out) — applies only where the reader KNOWS the weapon group / implement type in hand and it matches; a reader
   *  that cannot say what is held leaves it off. */
  uh?: 1;
  /** Power's attack kind must be one of these (melee/ranged/close/area;
   *  a basic attack's melee/ranged identity counts). */
  kinds?: string[];
  /** Basic-attack-only scope. */
  basic?: 'melee' | 'ranged';
  /** Power must carry the Weapon / Implement keyword. */
  requires?: 'weapon' | 'implement';
  /** Usage scope, normalized: 'at-will' | 'encounter' | 'daily'. */
  usage?: string;
  /** Each tag must match the power's class name, its own name, or one of
   *  its keywords (lowercase) — the bucket grammar's name/keyword tokens. */
  tags?: string[];
  /** Power must attack this defense ('ac'|'fortitude'|'reflex'|'will'). */
  defense?: string;
  /** Power's Hit line must reference ALL these ability words ('strength'…,
   *  Tactician's Armor family). */
  hitAbilities?: string[];
  /** 0.8.317 (E1 fix round): the manifestation that SETTLED this rider — a genasi with exactly one ("When manifesting
   *  firesoul or stormsoul …" is simply on for a firesoul). The seat reads the damage type that manifestation deals off
   *  the source's own text (`manifestationDamageTypes`); the sheet counts the rider as it always did. */
  mf?: string;
  /** 0.8.317 (E1): a manifestation the SEAT says is active in play — a genasi with two (Dual Heritage, Extra
   *  Manifestation) gets one rider per manifestation, each switched on at the table; the sheet's own card math
   *  does not count it (it is a choice made in play). */
  man?: string;
}

/** Mirrors powerMath's BARE_WEAPON_GROUPS / BARE_IMPLEMENT_TYPES — keep in
 *  sync with bucketApplies. */
export const BARE_WEAPON_GROUPS = new Set([
  'axe', 'bow', 'crossbow', 'flail', 'hammer', 'heavy blade', 'light blade',
  'mace', 'pick', 'polearm', 'sling', 'spear',
]);
export const BARE_IMPLEMENT_TYPES = new Set([
  'orb', 'rod', 'tome', 'totem', 'wand', 'holy symbol', 'ki focus', 'instrument',
]);
const ABILITY_WORDS = new Set(['strength', 'constitution', 'dexterity', 'intelligence', 'wisdom', 'charisma']);

/**
 * The implement type an item's NAME declares, or null.
 *
 * (tracker yoIqs4YskfjEoQUlpLrn, 0.8.314): a level-1 cleric with
 * Versatile Expertise (Mace + Holy Symbol) and a holy symbol in hand read +3
 * on Lance of Faith where the mace half of the same feat paid out. The feat's
 * chosen row DOES carry its bucket — "+1 holy symbol implement:attack" is on
 * ID_INTERNAL_CLASS_FEATURE_VERSATILE_EXPERTISE_(HOLY_SYMBOL) — but the
 * mundane implement it has to match is ID_FMP_GEAR_27 "Holy Symbol", a gear
 * row with implementGroup, implementEquiv and magicItemType all null. The
 * readers derived the type from a " … Implement" name suffix ("Rod
 * Implement", "Tome Implement"), which the PHB's bare-named rows — Holy
 * Symbol, Totem, Ki Focus — do not have, so the wield carried NO type and
 * every typed implement bucket failed closed on them.
 *
 * The vocabulary is the one this file already keeps for the bucket grammar,
 * so the reading and the rule stay one list. Deliberately EXACT — the whole
 * name, or the whole name minus a trailing "Implement" — never a word found
 * somewhere inside it: "Rod of Reaving" and "Staff of Ruin" are magic rows
 * that carry their type in Magic Item Type, and a loose search here would
 * also read a type into things that are not implements at all.
 */
export function implementTypeFromName(
  name: string | null | undefined,
  opts: {
    /** Keep an unrecognised "<word> Implement" suffix as the type. The sheet
     *  math wants this — it has always read the suffix loosely and some rows
     *  name a type this vocabulary does not carry. The wield mapping does
     *  NOT: "Superior Implement" would become the type "superior" and
     *  "Healer's Implement" the type "healer's", neither of which any bucket
     *  ever names (0.8.314 review). */
    looseSuffix?: boolean;
  } = {},
): string | null {
  const raw = String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!raw) return null;
  const known = (t: string): string | null =>
    (BARE_IMPLEMENT_TYPES.has(t) || t === 'staff') ? t : null;
  // "Rod Implement" / "Staff Implement" — the suffix form the mundane
  // implement rows use when they use one at all.
  const suffix = /^(.*?) implement$/.exec(raw)?.[1]?.trim();
  if (suffix) return known(suffix) ?? (opts.looseSuffix ? suffix : null);
  return known(raw);
}

/** The implement types an item's NAME can declare: the bucket vocabulary plus the two weapons that are also
 *  implement types with their own superior implements, the staff and the dagger. */
export const NAMED_IMPLEMENT_TYPES: readonly string[] = [...BARE_IMPLEMENT_TYPES, 'staff', 'dagger'];

/**
 * 0.8.331 (tracker 9DJlZWDuf3OkeeuvJrzI — Versatile Expertise (Staff Implement) / (Dagger)): the
 * implement types an item HELD AS AN IMPLEMENT declares by its name's last words — "Dagger", "Incendiary dagger",
 * "Accurate staff", "Iron Wand". A dagger is a light blade by group, so no type column ever said "dagger" and a
 * "dagger implement" bucket matched nothing; the combat engine's implementType leaf already reads the name.
 *
 * Only for the implement wield: this is NOT implementTypeFromName, which types an item wherever it is held (a
 * dagger in the weapon hand must not become an implement). The last-words rule keeps "Staff of Ruin" (its type is
 * in Magic Item Type) and "Longsword" out.
 */
export function implementTypesNamedBy(name: string | null | undefined): string[] {
  const raw = String(name ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
    .replace(/\s*\+\d+$/, '').replace(/ implement$/, '');
  if (!raw) return [];
  return NAMED_IMPLEMENT_TYPES.filter(t => raw === t || raw.endsWith(` ${t}`));
}

/** One wield-half check. `flexTag` marks the ambiguous token family
 *  (exact item name / weapon property / class / power name / keyword):
 *  when the wield doesn't satisfy it, the token falls back to a power
 *  tag instead of failing the bucket — mirroring bucketApplies' ordered
 *  fallthrough. */
/** 0.8.349: `scoped` — the check is a weapon GROUP or an implement TYPE the rider also carries as `wg` / `it`, which every
 *  reader tests against what is in hand at the roll (riderApplies, ridersToModifiers). */
type WieldCheck = { check: (w: RiderWield) => boolean; flexTag?: string; scoped?: true };

/** Classify one bucket's condition tokens into wield checks (evaluated at
 *  save) and power-shaped rider fields. Returns null when any token is
 *  outside both grammars — the bucket stamps nothing (fail closed). */
function classifyConds(
  conds: string[],
  resolveIdName?: (id: string) => string | null,
  /** 0.8.342: the ids of the rows in hand, lowercase. */
  heldIds?: ReadonlySet<string>,
): { wieldChecks: WieldCheck[]; rider: Partial<StampedRider> } | null {
  const wieldChecks: WieldCheck[] = [];
  const rider: Partial<StampedRider> = {};
  const addKind = (k: string) => { rider.kinds = [...(rider.kinds ?? []), k]; };
  const addTag = (t: string) => { rider.tags = [...(rider.tags ?? []), t]; };
  // 0.8.305: the wield-half is evaluated at SAVE, but the thing it named is the printed scope ("…that you use
  // with a staff") and has to survive onto the rider, or the restored modifier applies to every weapon or
  // implement power and a mid-delve swap keeps a bonus it no longer earns.
  const addGroup = (g: string) => { rider.wg = [...new Set([...(rider.wg ?? []), g])]; };
  const addImplementType = (t: string) => { rider.it = [...new Set([...(rider.it ?? []), t])]; };

  for (const raw of conds) {
    const cond = raw.trim().toLowerCase();
    if (!cond) continue;
    if (/^id_/.test(cond)) {
      // 0.8.342 (a user's Hexblade): an id that names a row IN HAND is a wield token — the pact weapon's own base
      // row in "ID_WOG_HEXBLADE_TRAIT_WEAPON_2,ID_FMP_CLASS_7:attack". Only when something held carries it, so every
      // class- and power-scoped bucket keeps the single tag rider it always stamped.
      if (heldIds?.has(cond)) {
        wieldChecks.push({ check: w => (w.ids ?? []).some(id => id.trim().toLowerCase() === cond) });
        continue;
      }
      const name = resolveIdName?.(raw.trim()) ?? null;
      if (!name) return null;
      addTag(name.toLowerCase());
    } else if (cond === 'weapon') {
      rider.requires = 'weapon';
    } else if (cond === 'implement') {
      rider.requires = 'implement';
    } else if (cond === 'melee' || cond === 'ranged' || cond === 'close' || cond === 'area') {
      addKind(cond);
    } else if (cond === 'melee basic' || cond === 'ranged basic') {
      rider.basic = cond.split(' ')[0] as 'melee' | 'ranged';
    } else if (cond === 'at-will' || cond === 'atwill' || cond === 'encounter' || cond === 'daily') {
      rider.usage = cond === 'atwill' ? 'at-will' : cond;
    } else if (cond === 'one-hand' || cond === 'one-handed') {
      wieldChecks.push({ check: w => /^one/i.test(w.handsRequired ?? '') });
    } else if (cond === 'two-hands' || cond === 'two-handed') {
      wieldChecks.push({ check: w => /^two/i.test(w.handsRequired ?? '') });
    } else if (cond.endsWith(' implement group')) {
      // 0.8.349: Implement Expertise's weapon-group picks ("Light Blade implement group") — an implement power made
      // through a weapon of that group held as the implement (powerMath.bucketApplies reads the same).
      const group = cond.slice(0, -' implement group'.length).trim();
      rider.requires = 'implement';
      addGroup(group);
      wieldChecks.push({ check: w => !!w.isImplement && w.groups.includes(group), scoped: true });
    } else if (cond.endsWith(' group')) {
      const group = cond.slice(0, -' group'.length).trim();
      addGroup(group);
      wieldChecks.push({ check: w => w.groups.includes(group), scoped: true });
    } else if (cond.endsWith(' implement')) {
      let type = cond.slice(0, -' implement'.length).trim();
      if (type === 'ki focuses') type = 'ki focus';
      else if (type === 'staves') type = 'staff';
      else if (type === 'holy symbols') type = 'holy symbol';
      rider.requires = 'implement';
      const t = type;
      addImplementType(t);
      // 0.8.305 (a user's druid): "a staff" is the staff IN HAND, whether the catalogue files it as an
      // implement type or as a staff-GROUP weapon used as an implement — a quarterstaff in the implement slot
      // is stamped with no implement type at all (the save drops 'weapon-as-implement'), so "staff implement"
      // matched nothing and Staff Expertise's implement half never stamped. The bare `staff` branch below has
      // always read both; this one now does too, which covers ki focuses as well.
      // 0.8.331: or the implement's own name says it ("dagger implement" on a dagger — implementTypesNamedBy).
      wieldChecks.push({ check: w => !!w.isImplement && ((w.implementTypes ?? []).includes(t)
        || w.groups.includes(t)
        || implementTypesNamedBy(w.name).includes(t)
        || (t.endsWith('s') && ((w.implementTypes ?? []).includes(t.slice(0, -1)) || w.groups.includes(t.slice(0, -1))))), scoped: true });
    } else if (cond === 'staff') {
      addImplementType('staff');
      wieldChecks.push({ check: w => w.groups.includes('staff') || (w.implementTypes ?? []).includes('staff') });
    } else if (BARE_IMPLEMENT_TYPES.has(cond)) {
      addImplementType(cond);
      wieldChecks.push({ check: w => (w.implementTypes ?? []).includes(cond), scoped: true });
    } else if (cond === 'fortitude' || cond === 'reflex' || cond === 'will' || cond === 'ac') {
      rider.defense = cond;
    } else if (BARE_WEAPON_GROUPS.has(cond)) {
      addGroup(cond);
      wieldChecks.push({ check: w => w.groups.includes(cond), scoped: true });
    } else if (cond === 'melee weapon') {
      rider.requires = 'weapon';
      addKind('melee');
      wieldChecks.push({ check: w => !w.isImplement });
    } else if (cond === 'two-weapon' || cond === 'two-melee-weapon' || cond === 'two-melee-weapon-close') {
      wieldChecks.push({ check: w => !!w.dualWieldingMelee });
    } else if (cond === 'two-melee-offhand' || cond === 'two-melee-offhand-close') {
      wieldChecks.push({ check: w => !!w.dualWieldingMelee && (w.properties ?? []).includes('off-hand') });
    } else if (cond === 'two-blade') {
      wieldChecks.push({ check: w => !!w.dualWieldingMelee
        && w.groups.includes('light blade') && (w.offHandGroups ?? []).includes('light blade') });
    } else if (ABILITY_WORDS.has(cond)) {
      rider.hitAbilities = [...(rider.hitAbilities ?? []), cond];
    } else if (cond === 'military' || cond === 'simple' || cond === 'superior') {
      wieldChecks.push({ check: w => (w.weaponCategory ?? '').startsWith(cond) });
    } else {
      // Exact wield name, weapon property, class name, power name, or
      // keyword — bucketApplies resolves these by ordered fallthrough.
      // Wield-half first; when the wield doesn't satisfy it, the token
      // falls back to a power tag at emission time.
      wieldChecks.push({
        check: w => cond === (w.name ?? '') || (w.properties ?? []).includes(cond),
        flexTag: cond,
      });
    }
  }
  return { wieldChecks, rider };
}

/** Build the stamped rider list from evaluated stat buckets + the two
 *  wield contexts. Buckets whose wield-half fails against BOTH wields (or
 *  whose tokens are unknown) stamp nothing. */
/**
 * 0.8.306 (tracker AXv3Cy3KeI5bXs9T1HrU — Shocking Flame): what the CHARACTER is, for the
 * conditions the stamp can decide at save time. A wield token is resolved against what is held; this is
 * resolved against what the build granted.
 */
export interface RiderCharacter {
  /** The genasi's elemental manifestations, lowercase, as the racial traits name them ('firesoul'). */
  manifestations?: string[];
}

/** "while manifesting firesoul", "when manifesting firesoul or stormsoul" — the manifestations a condition names. */
const MANIFESTING = /\b(?:while|when)\s+manifesting\s+([a-z]+soul(?:(?:\s*,\s*|\s+or\s+|\s+and\s+)[a-z]+soul)*)/i;

/**
 * 0.8.306: can the stamp DECIDE this condition now?
 *
 * A genasi has one elemental manifestation at a time (PHB3, Elemental Manifestation: "Choose one elemental
 * manifestation"), so a character granted exactly one of them is always manifesting it: "When manifesting
 * firesoul or stormsoul, your melee attacks deal an extra 2 fire damage or an extra 2 lightning damage,
 * respectively" (Shocking Flame, FRPG) is simply on for a firesoul genasi, and the compendium's own rules say
 * the same thing — Firesoul's Reflex and resistance lines are printed twice, once conditional and once
 * unconditional under `requires: "!watersoul|earthsoul|…"`, for exactly this case.
 *
 * A character with TWO manifestations (Dual Heritage, Extra Manifestation) chooses which one is active in play,
 * so the condition is not the stamp's to decide: it stays situational and the bonus stays a sheet reminder
 * until the seat can say which manifestation is up.
 *
 * Every other conditional bonus is situational, as it always was.
 */
function conditionHoldsNow(condition: string, character: RiderCharacter | null | undefined): boolean {
  const m = manifestationsSettling(condition, character);
  return !!m && m.length === 1 && (character?.manifestations ?? []).filter(Boolean).length === 1;
}

const MANIFESTATION_TYPE_WORDS = 'acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder';

/**
 * 0.8.317 (E1 fix round): the damage type each manifestation's bonus deals, READ OFF THE SOURCE'S OWN TEXT — never a
 * table of one card's pairs. Two printed shapes: the feat's benefit, "When manifesting firesoul or stormsoul, your melee
 * attacks deal an extra 2 fire damage or an extra 2 lightning damage, respectively" (the types paired with the
 * manifestations in order, which is what "respectively" says), and its summary line, "…when manifesting firesoul (type
 * is fire) or stormsoul (type is lightning)". A manifestation the text types nowhere is left out: its bonus stays
 * untyped rather than guessed.
 */
export function manifestationDamageTypes(text: string | null | undefined): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const s = String(text ?? '');
  for (const m of s.matchAll(new RegExp(String.raw`\b([a-z]+soul)\s*\(\s*type is (${MANIFESTATION_TYPE_WORDS})\s*\)`, 'gi'))) {
    out[m[1].toLowerCase()] ??= [m[2].toLowerCase()];
  }
  const head = MANIFESTING.exec(s);
  if (head && /\brespectively\b/i.test(s)) {
    const named = head[1].toLowerCase().split(/\s*,\s*(?:or\s+|and\s+)?|\s+or\s+|\s+and\s+/).map(x => x.trim()).filter(Boolean);
    const after = s.slice(head.index + head[0].length).split(/\brespectively\b/i)[0];
    const types = [...after.matchAll(new RegExp(String.raw`\b(?:extra|additional)\s+(?:\d+\s+)?(${MANIFESTATION_TYPE_WORDS})\s+damage\b`, 'gi'))].map(m => m[1].toLowerCase());
    if (types.length === named.length) named.forEach((n, i) => { out[n] ??= [types[i]]; });
  }
  return out;
}

/** 0.8.317 (E1): the character's manifestations a "when manifesting X or Y" condition names — null when the
 *  condition is not that shape (or names none the character has). */
function manifestationsSettling(condition: string, character: RiderCharacter | null | undefined): string[] | null {
  // `wearing:` / `not-wearing:` segments were already checked against real equipment at eval time; what is
  // left is the narrative condition, and this reads it only when the manifestation clause is the whole of it.
  const narrative = condition.split(';').map(s => s.trim()).filter(Boolean).filter(s => !/^(?:not-)?wearing:/i.test(s));
  if (narrative.length !== 1) return null;
  const m = MANIFESTING.exec(narrative[0]);
  if (!m || narrative[0].replace(MANIFESTING, '').replace(/[\s,.]/g, '') !== '') return null;
  const have = (character?.manifestations ?? []).map(s => s.trim().toLowerCase()).filter(Boolean);
  const named = m[1].toLowerCase().split(/\s*,\s*|\s+or\s+|\s+and\s+/).map(s => s.trim()).filter(Boolean);
  const held = have.filter(h => named.includes(h));
  return held.length ? held : null;
}

export function exportAttackRiders(
  statBonuses: Map<string, TypedBonus[]>,
  weapon: RiderWield | null,
  implement: RiderWield | null,
  resolveIdName?: (id: string) => string | null,
  character?: RiderCharacter | null,
): StampedRider[] {
  const out: StampedRider[] = [];
  const heldIds = new Set([...(weapon?.ids ?? []), ...(implement?.ids ?? [])].map(id => id.trim().toLowerCase()).filter(Boolean));
  for (const [name, bonuses] of statBonuses) {
    const m = name.toLowerCase().match(/:(attack|damage)$/);
    if (!m) continue;
    const t = m[1] as 'attack' | 'damage';
    const conds = name.slice(0, name.length - (m[1].length + 1)).split(',');
    const classified = classifyConds(conds, resolveIdName, heldIds);
    if (!classified) continue;
    const { wieldChecks, rider } = classified;

    // Evaluate the wield-half. "Flex" tokens (exact-name/property vs
    // class/power-name/keyword ambiguity) pass as wield-half when the
    // wield matches, otherwise convert to a power tag. With no wield at
    // all, flex tokens still convert — only hard wield tokens fail.
    const evalWield = (w: RiderWield | null): { pass: boolean; extraTags: string[] } => {
      const extraTags: string[] = [];
      for (const wc of wieldChecks) {
        if (w && wc.check(w)) continue;
        if (wc.flexTag) { extraTags.push(wc.flexTag); continue; }
        return { pass: false, extraTags };
      }
      return { pass: true, extraTags };
    };

    const emit = (w: StampedRider['w'], extraTags: string[], unheld = false) => {
      for (const b of bonuses) {
        if (!b.value) continue;
        // Situational — never stamped, unless it is a condition the character itself settles (0.8.306). 0.8.317
        // (E1): the settled manifestation also names the damage TYPE (firesoul → fire), and a character with TWO
        // gets one rider per manifestation for the seat to switch on in play.
        // E1 fix round: the rider records WHICH manifestation it is for (`mf` settled, `man` the seat's toggle); the
        // type that manifestation deals is read off the source's own text where the seat has it (`ridersToModifiers`).
        let variants: Array<{ mf?: string; man?: string }> = [{}];
        if (b.conditional) {
          const held = manifestationsSettling(b.conditional, character);
          if (!held) continue;
          const single = conditionHoldsNow(b.conditional, character);
          variants = single ? [{ mf: held[0] }] : held.map(h => ({ man: h }));
        }
        for (const variant of variants) out.push({
          ...variant,
          t, v: b.value, type: b.type, src: b.source, w,
          ...(rider.kinds?.length ? { kinds: [...new Set(rider.kinds)] } : {}),
          ...(rider.basic ? { basic: rider.basic } : {}),
          ...(rider.requires ? { requires: rider.requires } : {}),
          ...(rider.usage ? { usage: rider.usage } : {}),
          ...((rider.tags?.length || extraTags.length)
            ? { tags: [...new Set([...(rider.tags ?? []), ...extraTags])] } : {}),
          ...(rider.defense ? { defense: rider.defense } : {}),
          ...(rider.hitAbilities?.length ? { hitAbilities: [...new Set(rider.hitAbilities)] } : {}),
          ...(rider.wg?.length ? { wg: [...rider.wg] } : {}),
          ...(rider.it?.length ? { it: [...rider.it] } : {}),
          ...(unheld ? { uh: 1 as const } : {}),
        });
      }
    };

    if (wieldChecks.length === 0) {
      emit('any', []);
      continue;
    }
    // All-flex buckets (pure keyword/class scopes like "fire:damage") have
    // no hard wield requirement: emit an 'any' rider with every token as a
    // tag so wield-less builds keep them. When a wield ALSO satisfies a
    // flex token by name/property, the wield-specific emission below drops
    // that tag — the same-source dedup in stackRiders collapses overlap.
    if (wieldChecks.every(wc => wc.flexTag)) {
      emit('any', wieldChecks.map(wc => wc.flexTag!));
    }
    const wpn = evalWield(weapon && !weapon.isImplement ? weapon : null);
    if (wpn.pass) emit('weapon', wpn.extraTags);
    const impl = evalWield(implement ?? null);
    if (impl.pass) emit('implement', impl.extraTags);
    // 0.8.349 (owed since 0.8.319): a bucket scoped ONLY by a weapon group or an implement type that nothing held at
    // save satisfies — Weapon Expertise (Bow) on a character saved with the longsword out — used to stamp nothing, so
    // a mid-delve swap to the bow (SwapWeapon) or a table card for the other weapon never saw the bonus. Stamped now
    // with its scope (wg / it) for every reader to test against the weapon in hand at the roll.
    if (!wpn.pass && !impl.pass && wieldChecks.every(wc => wc.scoped)) {
      const implementScoped = rider.requires === 'implement' || (!!rider.it?.length && !rider.wg?.length);
      emit(rider.requires ? 'any' : implementScoped ? 'implement' : 'weapon', [], true);
    }
  }
  return out;
}

/** Power context for rider matching — built from a power's fields by the
 *  engine-less reader. All strings lowercase. Callers should add 'weapon'
 *  to keywords when the Hit line carries [W] but the keyword list is
 *  incomplete (same heuristic the sheet math uses). */
export interface RiderPowerCtx {
  keywords: string[];
  attackType: string | null;
  basic?: 'melee' | 'ranged' | null;
  usage: string | null;
  className: string | null;
  name: string | null;
  defense: string | null;
  hitLine: string | null;
  /** 0.8.306 (Versatile Expertise): the weapon GROUPS in hand for this roll,
   *  lowercase. When the reader knows them, a rider that named a group
   *  (`wg` — "Heavy Blade group:attack", the Versatile Expertise pick) is
   *  tested against them, so the +N follows the longsword and a dagger gets
   *  nothing. Omitted = not known, and the scope is not tested: every reader
   *  that does not pass it keeps the numbers it had (the stamp is resolved
   *  against the wield at save, so the sheet's own rows are unchanged). */
  weaponGroups?: string[] | null;
  /** The implement TYPES in hand for this roll, lowercase — the same reading
   *  for `it` ("wand implement:attack"), so an orb gets nothing. */
  implementTypes?: string[] | null;
}

/** Does one stamped rider apply to this power? */
export function riderApplies(r: StampedRider, p: RiderPowerCtx): boolean {
  // 0.8.317 (E1): a manifestation the seat switches on in play is not the sheet's to count.
  if (r.man) return false;
  const isWeaponPower = p.keywords.includes('weapon');
  const isImplementPower = p.keywords.includes('implement');
  const wieldKind = isWeaponPower ? 'weapon' : isImplementPower ? 'implement' : null;
  // 0.8.305 (Staff Expertise): `w` is the SLOT the thing was in, `requires` the bucket's own printed
  // word about the power. Testing both refused every power for a bucket whose wield-half matched the other slot —
  // "weapon powers … that you use with a staff" is stamped off the implement wield, so it demanded a power with
  // the weapon AND the implement keyword. When `requires` is set it is the authority.
  if (!r.requires && r.w !== 'any' && r.w !== wieldKind) return false;
  if (r.requires === 'weapon' && !isWeaponPower) return false;
  if (r.requires === 'implement' && !isImplementPower) return false;
  if (r.kinds?.length
    && !(r.kinds.includes(p.attackType ?? '') || (p.basic && r.kinds.includes(p.basic)))) return false;
  if (r.basic && p.basic !== r.basic) return false;
  if (r.usage && (p.usage ?? '').replace(/\s+/g, '-') !== r.usage) return false;
  // 0.8.306 (Versatile Expertise, ID_FMP_FEAT_2785): the feat is authored on its two PICKS — the chosen
  // "Versatile Expertise (Heavy Blade)" row carries `Heavy Blade group:attack` and the chosen
  // "Versatile Expertise (Wand)" row `wand implement:attack` — so the stamp already carries the group and
  // the type (`wg` / `it`, 0.8.305). The engine reads them as weaponGroup/implementType leaves; the
  // engine-less readers did not, so a rider stamped for a longsword still paid a dagger attack and one
  // stamped for a wand still paid an orb. Tested only when the reader says what is in hand — with nothing
  // passed the scope is unknown and the rider stands, which is what every existing caller gets.
  if (r.uh && ((r.wg?.length && !p.weaponGroups) || (r.it?.length && !p.implementTypes))) return false;
  if (r.wg?.length && p.weaponGroups && !r.wg.some(g => p.weaponGroups!.includes(g))) return false;
  if (r.it?.length && p.implementTypes && !r.it.some(t => p.implementTypes!.includes(t))) return false;
  if (r.defense && (p.defense ?? '') !== r.defense) return false;
  for (const tag of r.tags ?? []) {
    // 0.8.340 (Fzn8HcT1xIktRzMXStkU — the Hexblade's Pact Reward, "ID_FMP_CLASS_7:damage"): the tag is the resolved
    // name lowercased ("warlock"); the card's class name comes capitalised ("Warlock"), so the rider never applied.
    const cls = (p.className ?? '').toLowerCase();
    const nm = (p.name ?? '').toLowerCase();
    if (tag !== cls && tag !== nm && !p.keywords.some(k => k.toLowerCase() === tag)) return false;
  }
  if (r.hitAbilities?.length) {
    const h = p.hitLine ?? '';
    for (const ab of r.hitAbilities) if (!h.includes(ab)) return false;
  }
  return true;
}

/** Sum the riders that apply to a power for one roll, with real stacking:
 *  same-source dedup (a two-group weapon matching two OR buckets counts
 *  once, highest), then typed stacking (same type takes highest, untyped
 *  stack). Returns the total and the surviving terms for tooltips. */
export function stackRiders(
  riders: StampedRider[] | null | undefined,
  p: RiderPowerCtx,
  t: 'attack' | 'damage',
): { total: number; terms: Array<{ label: string; value: number }> } {
  const matched = (riders ?? []).filter(r => r.t === t && riderApplies(r, p));
  if (matched.length === 0) return { total: 0, terms: [] };
  const bySource = new Map<string, StampedRider>();
  for (const r of matched) {
    const key = `${r.src}|${r.type}`;
    const prev = bySource.get(key);
    if (!prev || r.v > prev.v) bySource.set(key, r);
  }
  const resolved = resolveTypedBonuses([...bySource.values()].map(r => ({
    value: r.v, type: r.type, source: r.src, conditional: null,
  }) as TypedBonus));
  const active = resolved.active.filter(b => b.value !== 0);
  return {
    total: active.reduce((s, b) => s + b.value, 0),
    terms: active.map(b => ({ label: b.source, value: b.value })),
  };
}
