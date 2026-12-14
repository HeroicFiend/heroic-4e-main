/**
 * 0.8.369 (zscinBIK — a rogue with Versatile Duelist, a broadsword in hand and a dagger carried: the rogue's powers
 * "flag an equipment error with the broadsword equipped and calculate attack and damage using the character's dagger
 * instead"): a feature that lets one weapon stand in for the weapon a power's Requirement (or Sneak Attack) names.
 *
 * 0.8.362 (C1KXpVa5) taught the cards to work a power out with a weapon that meets its Requirement — the held one when it
 * qualifies, otherwise a carried one (utils/requiredWeapon.ts). It judged a weapon by its own name and groups only, so a
 * feature that widens the requirement was never asked, and the held broadsword lost to the carried dagger.
 *
 * Read from the feature's own sentence into one small fact: which weapons stand in (groups, named weapons, "one-handed"),
 * what they stand in for (the requirement's words), whose powers (a class, its paragon path powers, melee/ranged only)
 * and whether Sneak Attack is dealt with them. The shapes (census of the compendium's feats and class features, Dec 14):
 *   "You can use a warhammer or a throwing hammer with Sneak Attack or any rogue power that normally requires a light
 *    blade."                                                         (Lethal Hammer Training; Treetop Sniper, Moonbow Stalker)
 *   "… and you can use those weapons with Sneak Attack or any rogue power or rogue paragon path power that normally requires
 *    a light blade."                                     ("those weapons" = what the sentence made you proficient with)
 *   "If a rogue power requires you to wield a light blade, you can use that power with a one-handed heavy blade and can
 *    also deal your Sneak Attack damage while using a one-handed heavy blade with that power."        (Versatile Duelist)
 *   "You can wield a longsword to deal Sneak Attack damage and to use rogue powers that require a light blade …"
 *   "You can use any rogue power that requires a light blade while wielding an axe, a hammer, or a pick with one hand."
 *   "… you can use the blowgun with the Sneak Attack class feature and any rogue ranged attack power that can be used
 *    with a crossbow or sling."                                                      (Blowgun Training; Garrote Training)
 *   "… you can use a quarterstaff with rogue powers that require a light blade and are not ranged or area powers."
 *   "You can gain the benefits of Sneak Attack … when you make a weapon attack with a quarterstaff …" / "You can deal your
 *    Sneak Attack damage with your monk unarmed strike."                                              (Sneak Attack only)
 *   "You reduce Sneak Attack damage by one die when wielding a mace."   (Street Thug, Tunnel Stalker, Longsword Finesse:
 *    Sneak Attack is dealt with those weapons, one die fewer)
 * A sentence that has the shape of a stand-in but that this reader cannot read is returned in `unread` (never dropped in
 * silence); a feature whose sentence needs a hand-written fact is in PATCHES below, with the reason.
 */
import { NAMED_WEAPONS } from '@heroic4e/shared/combat/vocabulary.js';

export type StandInAttackKind = 'melee' | 'ranged' | 'close' | 'area';

export interface WeaponStandIn {
  /** The feature it is read from ("Versatile Duelist"). */
  source: string;
  /** The weapons that stand in, lowercase: weapon groups ("heavy blade") and named weapons ("club"). */
  groups: string[];
  names: string[];
  /** "a one-handed heavy blade", "… with one hand": a two-handed weapon does not stand in. */
  oneHanded?: boolean;
  /** The requirement words they stand in for ("light blade"; "crossbow", "sling"). Empty: Sneak Attack only. */
  for: string[];
  /** Whose powers, lowercase ("rogue"). */
  powerClass?: string;
  /** "… or rogue paragon path power": a paragon path power counts too. */
  paragon?: boolean;
  /** The kinds of attack power it covers ("rogue melee attack power"; "are not ranged or area powers"). Absent: any. */
  attackKinds?: StandInAttackKind[];
  /** Sneak Attack with these weapons: with any attack, or only with the powers above ("… with that power"). */
  sneakAttack?: 'any' | 'powers';
  /** "You reduce Sneak Attack damage by one die when wielding …" */
  sneakDiceLess?: number;
}

export interface StandInReading {
  standIns: WeaponStandIn[];
  /** Sentences shaped like a stand-in that were not read (and have no patch) — said, not dropped. */
  unread: string[];
}

const WEAPON_GROUPS = new Set([
  'axe', 'bow', 'crossbow', 'flail', 'hammer', 'heavy blade', 'light blade', 'mace', 'pick', 'polearm', 'sling', 'spear',
  'staff', 'unarmed', 'whip', 'blowgun', 'garrote',
]);
const NAMED = new Set<string>(NAMED_WEAPONS);

/** Hand-written facts for a feature whose sentence the reader cannot read, keyed by the feature's lowercase name. Empty:
 *  every stand-in sentence in the compendium (Dec 14 census) is read. An entry here must say why its sentence is not. */
const PATCHES: Record<string, { reason: string; standIns: Array<Omit<WeaponStandIn, 'source'>> }> = {};

/** A sentence about using a weapon in place of another for a class's powers ("any rogue power that normally requires a
 *  light blade", "If a rogue power requires you to wield …") or for Sneak Attack ("use … with Sneak Attack", "deal your
 *  Sneak Attack damage with your …"). Not this shape: the Sneak Attack feature's own "When you make an attack with a light
 *  blade …", a weapon "you can Sneak Attack with" (Critical Ambush), "Sneak Attack damage to a target with a rogue daily
 *  attack power" (Bleeding Backstab), "a power that requires a shield" (Shield Defense: no class named). */
const SHAPE = /\b(?!(?:a|an|the|any|that|this)\b)[a-z]+ (?:(?:melee|ranged) )?(?:attack )?powers? (?:or [^.]*? )?(?:that (?:normally )?requires?|that can be used with)\b|\b(?!(?:a|an|the|any|that|this)\b)[a-z]+ powers? requires? you to wield\b|\b(?:use|wield)\b[^.]*\bwith (?:the )?sneak attack\b|\b(?:deal|gain)\b[^.]*\bsneak attack(?: damage)? with\s|\bsneak attack\b[^.]*\bweapon attack with\s/i;

/** "a warhammer or a throwing hammer", "an axe, a hammer, or a pick with one hand", "the club and the mace", "any bow",
 *  "a one-handed heavy blade", "your monk unarmed strike" — null when a word is not a weapon. */
export function weaponWordsOf(phrase: string): { groups: string[]; names: string[]; oneHanded: boolean } | null {
  let p = phrase.trim().toLowerCase().replace(/\s+/g, ' ');
  const oneHanded = /\bone-handed\b|\b(?:with|in) one hand\b/.test(p);
  p = p.replace(/\b(?:with|in) one hand\b/g, ' ').replace(/\bone-handed\b/g, ' ').replace(/\s+/g, ' ').trim();
  const parts = p.split(/\s*,\s*(?:and\s+|or\s+)?|\s+(?:and|or)\s+/).map(s => s.trim().replace(/^(?:a|an|the|any|your|all)\s+/, '').trim()).filter(Boolean);
  if (!parts.length) return null;
  const groups: string[] = [];
  const names: string[] = [];
  for (const w of parts) {
    // A named weapon first ("the mace" is the Mace, not every weapon of the mace group); then a group ("any bow").
    if (NAMED.has(w)) names.push(w);
    else if (WEAPON_GROUPS.has(w)) groups.push(w);
    else if (w.endsWith('s') && NAMED.has(w.slice(0, -1))) names.push(w.slice(0, -1));
    else if (w.endsWith('s') && WEAPON_GROUPS.has(w.slice(0, -1))) groups.push(w.slice(0, -1));
    else return null;
  }
  return { groups, names, oneHanded };
}

/** The requirement words a "that requires …" phrase names ("a light blade", "a crossbow or sling"). */
function forWordsOf(phrase: string): string[] | null {
  const w = weaponWordsOf(phrase);
  return w && !w.oneHanded ? [...w.groups, ...w.names] : null;
}

const sentencesOf = (text: string): string[] =>
  text.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().replace(/\.\s+(?=[A-Z])/g, '.\u0000').split('\u0000').map(s => s.trim()).filter(Boolean);

/** The power half of a sentence: whose powers, which kinds, and the requirement words. */
function powersOf(s: string): { cls: string; paragon: boolean; kinds?: StandInAttackKind[]; forWords: string[] } | null {
  const req = /\b(?:that\s+(?:normally\s+)?requires?|requires?\s+you\s+to\s+wield|that\s+can\s+be\s+used\s+with)\s+(.+?)(?=\s+and\s+(?:are|is)\b|\s+(?:while|with)\b|\s*\(|,|[.;]|$)/i.exec(s);
  if (!req) return null;
  const forWords = forWordsOf(req[1]);
  if (!forWords?.length) return null;
  const cls = /\b(?:any\s+|a\s+|an\s+)?([a-z]+)\s+(?:(melee|ranged)\s+)?(?:attack\s+)?powers?\b/i.exec(s);
  if (!cls || /^(?:that|this|any|the|attack|paragon|path|your)$/i.test(cls[1])) return null;
  const paragon = new RegExp(`\\b${cls[1]}\\s+paragon\\s+path\\s+powers?\\b`, 'i').test(s);
  let kinds: StandInAttackKind[] | undefined;
  if (cls[2]) kinds = [cls[2].toLowerCase() as StandInAttackKind];
  // "… and are not ranged or area powers" — melee and close.
  if (/\bare\s+not\s+ranged\s+or\s+area\s+powers\b/i.test(s)) kinds = ['melee', 'close'];
  return { cls: cls[1].toLowerCase(), paragon, ...(kinds ? { kinds } : {}), forWords };
}

/** The weapons a sentence lets stand in. */
function standingWeaponsOf(s: string): ReturnType<typeof weaponWordsOf> {
  // "… while wielding an axe, a hammer, or a pick with one hand." (Tunnel Stalker)
  const whileW = /\bwhile\s+(?:wielding|using)\s+(.+?)(?:\s+with\s+(?:that|this|those|these)\s+powers?)?(?=[.;]|$)/i.exec(s);
  // "… you can use that power with a one-handed heavy blade and …" (Versatile Duelist)
  const thatPower = /\buse\s+(?:that|this|the)\s+power\s+with\s+(.+?)(?=\s+and\b|[.,;]|$)/i.exec(s);
  // "you can use a warhammer or a throwing hammer with …", "you can wield a longsword to deal …"
  const useW = /\b(?:use|wield)\s+(?!any\s+[a-z]+\s+(?:(?:melee|ranged)\s+)?(?:attack\s+)?powers?\b)(.+?)\s+(?:with|to\s+(?:deal|use))\b/i.exec(s);
  const phrase = thatPower?.[1] ?? (useW ? useW[1] : whileW?.[1]);
  if (!phrase) return null;
  // "those weapons" / "these weapons": what the same sentence made the character proficient with (Ruthless Ruffian).
  if (/^(?:those|these|them|both)(?:\s+weapons)?$/i.test(phrase.trim())) {
    const prof = /\bproficient\s+with\s+(.+?)(?=,|\s+and\s+(?:you|can)\b|[.;]|$)/i.exec(s);
    return prof ? weaponWordsOf(prof[1]) : null;
  }
  return weaponWordsOf(phrase);
}

/** Read one feature's text into the weapons it lets stand in. */
export function weaponStandInsOf(feature: { name: string; text?: string | null }): StandInReading {
  const source = feature.name.trim();
  const patch = PATCHES[source.toLowerCase()];
  if (patch) return { standIns: patch.standIns.map(x => ({ source, ...x })), unread: [] };
  const out: WeaponStandIn[] = [];
  const unread: string[] = [];
  for (const s of sentencesOf(feature.text ?? '')) {
    const lower = s.toLowerCase();
    // "You reduce Sneak Attack damage by one die when wielding a mace." — Sneak Attack is dealt with them, one die fewer.
    const fewer = /\breduce\s+(?:your\s+)?sneak\s+attack\s+damage\s+by\s+(one|two|\d+)\s+dic?e\s+when\s+(?:wielding|using)\s+(.+?)(?=[.;]|$)/i.exec(s);
    if (fewer) {
      const n = /^\d+$/.test(fewer[1]) ? parseInt(fewer[1], 10) : fewer[1].toLowerCase() === 'two' ? 2 : 1;
      const w = /\b(?:one\s+of\s+)?(?:these|those)\b/i.test(fewer[2]) ? null : weaponWordsOf(fewer[2]);
      // "one of these other weapons" names the sentence before; a named weapon names the stand-in that has it.
      const target = w
        ? out.find(x => x.names.some(nm => w.names.includes(nm)) || x.groups.some(g => w.groups.includes(g)))
        : out[out.length - 1];
      if (!target) { unread.push(s); continue; }
      target.sneakAttack ??= 'any';
      target.sneakDiceLess = n;
      continue;
    }
    if (!SHAPE.test(s)) continue;
    const powers = powersOf(s);
    const weapons = standingWeaponsOf(s);
    const sneak = /\bsneak attack\b/.test(lower);
    if (powers && weapons) {
      out.push({
        source, groups: weapons.groups, names: weapons.names, ...(weapons.oneHanded ? { oneHanded: true } : {}),
        for: powers.forWords, powerClass: powers.cls, ...(powers.paragon ? { paragon: true } : {}),
        ...(powers.kinds ? { attackKinds: powers.kinds } : {}),
        ...(sneak ? { sneakAttack: /\bwith\s+(?:that|this|those|these)\s+powers?\b/i.test(s) ? 'powers' as const : 'any' as const } : {}),
      });
      continue;
    }
    // Sneak Attack alone: "… the benefits of Sneak Attack … when you make a weapon attack with a quarterstaff",
    // "You can deal your Sneak Attack damage with your monk unarmed strike."
    if (sneak && !powers) {
      const m = /\bsneak\s+attack\b.*?\bwith\s+(.+?)(?=,\s*and\b|[.;]|$)/i.exec(s);
      const w = m ? weaponWordsOf(m[1]) : null;
      if (w) { out.push({ source, groups: w.groups, names: w.names, ...(w.oneHanded ? { oneHanded: true } : {}), for: [], sneakAttack: 'any' }); continue; }
    }
    unread.push(s);
  }
  // Two sentences of one feature naming the same weapons (Sneaky Staff: Sneak Attack in the first, the powers in the
  // second) are one stand-in.
  const merged: WeaponStandIn[] = [];
  for (const x of out) {
    const same = merged.find(y => y.names.join() === x.names.join() && y.groups.join() === x.groups.join() && !!y.oneHanded === !!x.oneHanded
      && (!y.for.length || !x.for.length));
    if (!same) { merged.push(x); continue; }
    if (!same.for.length && x.for.length) {
      same.for = x.for;
      if (x.powerClass) same.powerClass = x.powerClass;
      if (x.paragon) same.paragon = true;
      if (x.attackKinds) same.attackKinds = x.attackKinds;
    }
    if (x.sneakAttack === 'any' || (x.sneakAttack && !same.sneakAttack)) same.sneakAttack = x.sneakAttack;
    if (x.sneakDiceLess) same.sneakDiceLess = x.sneakDiceLess;
  }
  return { standIns: merged, unread };
}

/** Every stand-in the character's features give, and the stand-in sentences none of them could read. */
export function weaponStandInsFrom(features: ReadonlyArray<{ name: string; text?: string | null }>): StandInReading {
  const standIns: WeaponStandIn[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  for (const f of features) {
    // A hybrid's copy ("Ruthless Ruffian (Hybrid)") prints the same sentence; one reading is enough.
    const key = `${f.name.replace(/\s*\(hybrid\)\s*$/i, '').trim().toLowerCase()}|${(f.text ?? '').trim()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const r = weaponStandInsOf(f);
    standIns.push(...r.standIns);
    unread.push(...r.unread.map(s => `${f.name}: ${s}`));
  }
  return { standIns, unread };
}

// ── what a power is, for a stand-in's scope ───────────────────────────────────────────────────────────────────────────

export interface StandInPowerView {
  /** The power's class by name ("Rogue") or by id ("ID_FMP_CLASS_6", "ID_FMP_PARAGON_PATH_36"). */
  className?: string | null;
  /** The card's display line ("Rogue Attack 1", "Cat Burglar Attack 11"). */
  display?: string | null;
  /** "Melee weapon", "Ranged 10", "Close burst 1", "Melee or Ranged weapon". */
  attackType?: string | null;
}

/** The power's class word(s), lowercase, and whether it is a paragon path power. */
function powerClassOf(p: StandInPowerView): { classes: string[]; paragon: boolean } {
  const classes: string[] = [];
  const cn = (p.className ?? '').trim();
  if (cn && !/^id_/i.test(cn)) classes.push(cn.toLowerCase().replace(/\s*\(hybrid\)\s*$/, ''));
  const d = /^\s*(.+?)\s+(?:attack|utility|feature)\b/i.exec(p.display ?? '');
  if (d) classes.push(d[1].toLowerCase().replace(/^hybrid\s+/, ''));
  return { classes, paragon: /paragon_path/i.test(cn) || /\bparagon\b/i.test(p.display ?? '') };
}

function attackKindsOf(attackType: string | null | undefined): StandInAttackKind[] {
  const t = (attackType ?? '').toLowerCase();
  return (['melee', 'ranged', 'close', 'area'] as const).filter(k => new RegExp(`\\b${k}\\b`).test(t));
}

/** Does this stand-in cover this power? Sneak-only stand-ins cover no power. */
export function standInCoversPower(s: WeaponStandIn, power: StandInPowerView | null | undefined): boolean {
  if (!s.for.length || !s.powerClass || !power) return false;
  const { classes, paragon } = powerClassOf(power);
  // A paragon path power is told by its id or its display line; the path's own name is not the class word, so "rogue
  // paragon path power" is read as any paragon path power of the character who has the feature (a rogue's path).
  const classOk = classes.includes(s.powerClass) || (!!s.paragon && paragon);
  if (!classOk) return false;
  if (s.attackKinds?.length) {
    const kinds = attackKindsOf(power.attackType);
    // "Melee or Ranged weapon": the melee half is a melee power.
    if (kinds.length && !kinds.some(k => s.attackKinds!.includes(k))) return false;
  }
  return true;
}

/** What one weapon is, for a stand-in: its base name, its groups (null = unknown) and whether it is two-handed. */
export interface StandInWeaponView { name?: string | null; groups?: readonly string[] | null; twoHanded?: boolean | null }

const bareName = (name: string | null | undefined): string => String(name ?? '').toLowerCase()
  .replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s*[+-]\d+\s*$/, '').replace(/^\+\d+\s+/, '').trim();

/** Is this weapon one of the stand-in's? null when its groups (or its grip) decide it and are not known. */
export function isStandInWeapon(s: WeaponStandIn, w: StandInWeaponView): boolean | null {
  const name = bareName(w.name);
  let hit: boolean | null = s.names.some(n => name === n || name === `${n}s`);
  if (!hit && s.groups.length) {
    if (w.groups == null) hit = null;
    else hit = w.groups.some(g => s.groups.includes(String(g).trim().toLowerCase()));
  }
  if (hit !== true) return hit;
  if (s.oneHanded) return w.twoHanded == null ? null : !w.twoHanded;
  return true;
}
