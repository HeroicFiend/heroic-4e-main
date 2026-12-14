/**
 * 0.8.362 (C1KXpVa5 — "It [the Rubicant Blade] is even selected as the weapon for the shuriken power, even though
 * it is not a shuriken"): a power whose Requirement names the weapon it must be used with is worked out with a weapon
 * the character carries that satisfies it — the held one when it qualifies, otherwise a carried one that does — and,
 * when nothing carried qualifies, the card says so instead of borrowing the main hand's numbers.
 *
 * Read from the Requirement line's own words. The shapes handled (census of `entries.fields->>'Requirement'`, Nov 29):
 *   "You must use this power with shuriken."                                   (a named weapon)
 *   "You must be wielding a dagger." / "You must use this power with a hand crossbow."
 *   "You must be wielding a light blade." / "… a crossbow, a light blade, or a sling."   (weapon groups)
 *   "You must be wielding a light blade and have a hand free."   (the weapon clause; the rest is not about the weapon)
 * Everything else is left exactly as it was (null here): a property ("a thrown weapon", "a two-handed weapon", "a light
 * blade with the light thrown property"), "a melee weapon", "two weapons", "a crossbow and a light blade", a named magic
 * item ("with your Blade of Annihilation"), an implement ("a tome"), or any word this file does not know as a weapon.
 */
import { NAMED_WEAPONS } from '@heroic4e/shared/combat/vocabulary.js';
import { isStandInWeapon, standInCoversPower, type StandInPowerView, type WeaponStandIn } from './weaponStandIns.js';

/** The weapon groups of the 4e rules (PHB, AV, AV2, Dark Sun). */
const WEAPON_GROUPS = new Set([
  'axe', 'bow', 'crossbow', 'flail', 'hammer', 'heavy blade', 'light blade', 'mace', 'pick', 'polearm', 'sling', 'spear',
  'staff', 'unarmed', 'whip', 'blowgun',
]);
const NAMED = new Set<string>(NAMED_WEAPONS);

export interface RequiredWeaponTerm { kind: 'group' | 'weapon'; word: string }
export interface WeaponRequirement {
  terms: RequiredWeaponTerm[];
  /** The weapon phrase as printed ("shuriken", "a crossbow, a light blade, or a sling"). */
  phrase: string;
}

const LEAD = /^\s*(?:requirements?:\s*)?(?:you\s+)?must\s+(?:be\s+(?:wielding|using|holding)|use\s+this\s+power\s+with|make\s+this\s+attack\s+(?:using|with))\s+(.+?)\s*\.?\s*$/i;
/** A trailing clause that is about something other than the weapon ("and have a hand free", "and use it to attack with
 *  this power", ", and you must charge …"). */
const TAIL = /\s*,?\s+and\s+(?:you\s+must\s+|must\s+)?(?:have|has|use|be|been|scored|make|charge|is)\b.*$/i;

/** The weapon a Requirement line names, or null when the line is not one of the shapes above. */
export function weaponRequirementOf(text: string | null | undefined): WeaponRequirement | null {
  const m = LEAD.exec((text ?? '').replace(/\s+/g, ' '));
  if (!m) return null;
  const phrase = m[1].replace(TAIL, '').trim();
  if (!phrase || /[()]|\b(?:and|two|both|your|weapons?|with|not|in|one|implements?|shields?)\b/i.test(phrase)) return null;
  const parts = phrase.split(/\s*,\s*(?:or\s+)?|\s+or\s+/i).map(s => s.trim().toLowerCase().replace(/^(?:a|an|any)\s+/, '')).filter(Boolean);
  if (!parts.length) return null;
  const terms: RequiredWeaponTerm[] = [];
  for (const word of parts) {
    if (WEAPON_GROUPS.has(word)) terms.push({ kind: 'group', word });
    else if (NAMED.has(word)) terms.push({ kind: 'weapon', word });
    else if (word.endsWith('s') && WEAPON_GROUPS.has(word.slice(0, -1))) terms.push({ kind: 'group', word: word.slice(0, -1) });
    else if (word.endsWith('s') && NAMED.has(word.slice(0, -1))) terms.push({ kind: 'weapon', word: word.slice(0, -1) });
    else return null; // a word this file does not know as a weapon: the whole line is left alone
  }
  return { terms, phrase };
}

/** What one weapon is, for the requirement: its base name and its groups (null = not known, e.g. an imported row whose
 *  card has not been read). 0.8.369 (zscinBIK): and whether it is two-handed (null = not known), for a stand-in that
 *  names "a one-handed heavy blade". */
export interface RequirementWeaponView { name?: string | null; groups?: readonly string[] | null; twoHanded?: boolean | null }

/** 0.8.369 (zscinBIK): the character's weapon stand-ins (utils/weaponStandIns.ts — Versatile Duelist's "If a rogue power
 *  requires you to wield a light blade, you can use that power with a one-handed heavy blade …") and the power being
 *  worked out, whose class and attack kind say whether a stand-in covers it. Absent: the weapon's own name and groups
 *  decide, exactly as before. */
export interface RequirementStandIns { standIns: readonly WeaponStandIn[]; power?: StandInPowerView | null }

const bareName = (name: string | null | undefined): string => String(name ?? '').toLowerCase()
  .replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s*[+-]\d+\s*$/, '').replace(/^\+\d+\s+/, '').trim();

/** The weapon's own name and groups against the requirement. */
function meetsOwn(req: WeaponRequirement, w: RequirementWeaponView): boolean | null {
  const name = bareName(w.name);
  const groups = w.groups == null ? null : w.groups.map(g => String(g).trim().toLowerCase());
  let unknown = false;
  for (const t of req.terms) {
    // A weapon named as the term is it (a "Whip" row is a whip, whatever its card says of its group).
    if (name === t.word || name === `${t.word}s`) return true;
    if (t.kind === 'weapon') continue;
    if (groups == null) { unknown = true; continue; }
    if (groups.includes(t.word)) return true;
  }
  return unknown ? null : false;
}

/** 0.8.369 (zscinBIK): the feature that lets this weapon meet the requirement for this power — its name; null when it
 *  may (the weapon's groups or grip are not known); undefined when none does. */
export function standInMeeting(req: WeaponRequirement, w: RequirementWeaponView, ctx: RequirementStandIns | null | undefined): string | null | undefined {
  let unknown = false;
  for (const s of ctx?.standIns ?? []) {
    if (!req.terms.some(t => s.for.includes(t.word))) continue;
    if (!standInCoversPower(s, ctx?.power)) continue;
    const v = isStandInWeapon(s, w);
    if (v === true) return s.source;
    if (v === null) unknown = true;
  }
  return unknown ? null : undefined;
}

/** Does this weapon satisfy the requirement? null when a group term decides it and the weapon's groups are unknown.
 *  0.8.369 (zscinBIK): a stand-in the character has (`ctx`) satisfies it too. */
export function meetsWeaponRequirement(req: WeaponRequirement, w: RequirementWeaponView, ctx?: RequirementStandIns | null): boolean | null {
  const own = meetsOwn(req, w);
  if (own === true || !ctx?.standIns.length) return own;
  const via = standInMeeting(req, w, ctx);
  if (typeof via === 'string') return true;
  return own === null || via === null ? null : false;
}

export type RequiredWeaponPick<T> =
  /** A held weapon qualifies — the first that does (the main hand before the off hand). `via`: the feature it qualifies
   *  through (0.8.369, a stand-in), absent when it qualifies on its own. */
  | { use: 'held'; weapon: T; via?: string }
  /** Nothing held qualifies; this carried weapon does. */
  | { use: 'carried'; weapon: T; via?: string }
  /** Nothing the character carries qualifies. */
  | { use: 'none' }
  /** Not decidable (a weapon whose groups are unknown) — the caller keeps what it did before. */
  | { use: 'unknown' };

/** The weapon a power with this requirement is worked out with: `held` in hand order, then `carried`. 0.8.369
 *  (zscinBIK): a held weapon that qualifies through a stand-in (`ctx`) is still the held one — a rogue with Versatile
 *  Duelist swings the broadsword in hand, not the dagger in the pack. */
export function pickRequiredWeapon<T>(
  req: WeaponRequirement,
  held: readonly T[],
  carried: readonly T[],
  view: (w: T) => RequirementWeaponView,
  ctx?: RequirementStandIns | null,
): RequiredWeaponPick<T> {
  const judge = (w: T): { v: boolean | null; via?: string } => {
    const own = meetsOwn(req, view(w));
    if (own === true || !ctx?.standIns.length) return { v: own };
    const via = standInMeeting(req, view(w), ctx);
    if (typeof via === 'string') return { v: true, via };
    return { v: own === null || via === null ? null : false };
  };
  let unknown = false;
  for (const w of held) {
    const j = judge(w);
    if (j.v === true) return { use: 'held', weapon: w, ...(j.via ? { via: j.via } : {}) };
    if (j.v === null) unknown = true;
  }
  // A held weapon that may qualify is kept, as before — never swapped for a carried one on a guess.
  if (unknown) return { use: 'unknown' };
  for (const w of carried) {
    const j = judge(w);
    if (j.v === true) return { use: 'carried', weapon: w, ...(j.via ? { via: j.via } : {}) };
    if (j.v === null) unknown = true;
  }
  return unknown ? { use: 'unknown' } : { use: 'none' };
}

/** The inventory rows that are weapons carried but not in either hand: a weapon by its own columns (group, category)
 *  or by its name ("Shuriken" — an imported row carries neither column). */
export function carriedWeaponRows<T extends { name?: string | null; equippedSlot?: string | null; weaponGroup?: string | null; weaponCategory?: string | null }>(
  rows: readonly T[],
): T[] {
  return rows.filter(r => r.equippedSlot !== 'mainHand' && r.equippedSlot !== 'offHand'
    && (!!String(r.weaponGroup ?? '').trim() || !!String(r.weaponCategory ?? '').trim() || NAMED.has(bareName(r.name))));
}

/** The card's note when nothing carried qualifies. */
export function noRequiredWeaponNote(req: WeaponRequirement): string {
  return `Requires ${req.phrase} — none carried, so no attack or damage is worked out with the weapon in hand.`;
}
