/**
 * 0.8.349: the numbers the offline Character Builder prints inside each `<Power>`'s `<Weapon>` blocks — the attack
 * bonus, the damage, the attack ability and defense, and the terms behind them — taken from the sheet's OWN workup
 * (usePowerMath.workupFor), once per wielded weapon or implement the power is used with. Nothing is recomputed here;
 * a power the workup cannot read (no attack line, no weapon or implement in hand) gets no numbers, and its blocks go
 * out empty, as every block did before.
 *
 * The 0.8.314 export wrote these blocks empty ("the sheet model has no per-power workup"); the workup has existed on
 * the sheet's cards since, and the builder's saves carry the numbers (CB_Gold_L1_Human_Fighter.dnd4e: Sure Strike with
 * Unarmed, +8 vs AC, 1d4+0).
 */
import { dnd4eWeaponLine, type Dnd4eWeaponLine, type Dnd4eWeaponNumbers } from './exportDnd4eXml.js';
import { cbConditionLines, cbCritDamage, cbCritText, critRangeFromProperties, isUnknownBlockPower, type ConditionReminder } from './dnd4eWeaponExtras.js';

/** The workup context the sheet resolved for a wielded item (usePowerMath's WeaponContext, narrowed). */
export interface WeaponNumbersContext {
  name: string;
  baseName?: string;
  groups?: string[];
  properties?: string[];
  /** The empty hand (utils/unarmedAttack.ts) — no item at all. */
  unarmed?: boolean;
  /** The weapon die ("1d4" for the empty hand). */
  damageDice?: string;
}

type Workup = Parameters<typeof dnd4eWeaponLine>[1];

/** What this reads of usePowerMath (the same instance the sheet's cards use). */
export interface WeaponNumbersMath {
  weapon: { value: WeaponNumbersContext | null };
  implement: { value: WeaponNumbersContext | null };
  mbaVariants: { value: WeaponNumbersContext[] };
  rbaVariants: { value: WeaponNumbersContext[] };
  /** 0.8.351 (E-EXPORT2): a context for every weapon the character carries, held or not (usePowerMath.basicContextFor
   *  per row) — the builder lists them all on the powers they fit (Hunter_1.dnd4e: the Longsword it does not wield is on
   *  its Melee Basic Attack). Absent: the held weapons only. */
  carried?: { value: WeaponNumbersContext[] };
  /** 0.8.353 (E-EXPORT3): a context for every implement the character carries, in inventory order (usePowerMath
   *  .implementContextFor per row) — the builder lists each on an implement power (ShadarKai_Wizard6.dnd4e: the Wand
   *  Implement and the Guardian staff). Absent: the wielded implement only, as before. */
  carriedImplements?: { value: WeaponNumbersContext[] };
}

/** 0.8.353 (E-EXPORT3): what else a block carries, by the item it is made with (the caller reads the item's cards). */
export interface WeaponNumbersExtras {
  /** The character's level (the "Unknown" block's half-level attack bonus). */
  level?: number;
  /** The situational reminders for this power with this item (usePowerMath.remindersFor with the same overrides as
   *  the workup): `how` and `ctx` as the workup took them. */
  conditionsFor?: (power: WeaponNumbersPowerArg, how: 'weapon' | 'implement' | 'plain' | 'empty', ctx: WeaponNumbersContext | null) => ConditionReminder[];
  /** The item's Critical line and enhancement, and its Property lines (for an expanded crit range), by the block's
   *  item label; null for the empty hand or an item with no card. */
  critFor?: (label: string) => { critical: string | null; enhancement: number | null; properties?: Array<string | null | undefined> } | null;
}

/** The power as the workup takes it (usePowerMath.workupFor's first argument). */
export interface WeaponNumbersPowerArg {
  id?: string | null; name?: string | null; keywords?: string[] | null; attackType?: string | null;
  fields?: Record<string, string> | null; className?: string | null; usage?: string | null;
}

/** A sheet power, narrowed. */
export interface WeaponNumbersPower {
  id: string;
  name: string;
  usage?: string | null;
  attackType?: string | null;
  keywords?: string[] | null;
  className?: string | null;
}

const PROJECTILE = new Set(['bow', 'crossbow', 'sling', 'blowgun']);
const isProjectile = (c: WeaponNumbersContext) => (c.groups ?? []).some(g => PROJECTILE.has(g.toLowerCase()));
const isThrown = (c: WeaponNumbersContext) => (c.properties ?? []).some(p => /thrown/i.test(p));
/** 0.8.353 (E-EXPORT3): the bases two or more carried items share (kaeltor12.dnd4e: a Supreme Skirmisher's Bow +2 and a
 *  Duelist's Bow +1, both Greatbows). Such an item is labelled by its whole name, or the two shared one line — the same
 *  numbers and the same crit dice on both blocks. Set for the length of one buildDnd4eWeaponNumbers call. */
let sharedBases = new Set<string>();
const label = (c: WeaponNumbersContext) => {
  const base = c.baseName ?? c.name;
  return c.baseName && sharedBases.has(base.trim().toLowerCase()) ? c.name : base;
};

/** One context per item, first wins (the main hand before its variants). */
function distinct(list: Array<WeaponNumbersContext | null | undefined>): WeaponNumbersContext[] {
  const seen = new Set<string>();
  const out: WeaponNumbersContext[] = [];
  for (const c of list) {
    if (!c) continue;
    const k = label(c).trim().toLowerCase();
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(c);
  }
  return out;
}

/** The basic attacks' Hit lines as the compendium prints them, the level-21 step included (the workup bakes it in at
 *  21: Fighter_Assassin_21.dnd4e's Melee Basic Attack is 2d6, and ours wrote 1d6 before 0.8.351). */
const MBA_HIT = '1[W] + Strength modifier damage. Level 21: 2[W] + Strength modifier damage.';
const RBA_HIT = '1[W] + Dexterity modifier damage. Level 21: 2[W] + Dexterity modifier damage.';

/** Run the sheet's workup for one power: `weapon` undefined = the sheet's own held weapon, a context = that weapon,
 *  null = nothing in hand; `implement` the same for the implement (usePowerMath.workupFor's overrides). */
export type WorkupWith = (power: WeaponNumbersPowerArg, weapon?: WeaponNumbersContext | null, implement?: WeaponNumbersContext | null) => Workup;

/**
 * The Weapon-block numbers for the basic attacks, Bull Rush and Grab, and every sheet power with an attack line.
 * `details` is the sheet cards' power-detail cache (useSheetPowerCards.powerDetailMap), keyed by the power's id.
 *
 * 0.8.351 (E-EXPORT2): each power's lines are the items the builder lists for it, then "Unarmed" (dnd4eWeaponRows in
 * exportDnd4eXml.ts writes the blocks from these names): a melee weapon power's melee weapons, a ranged one's ranged and
 * thrown weapons ("Melee or Ranged": both), an implement power's implement; the Unarmed line is the empty hand for a
 * weapon power, the attack with no implement for an implement power, and the plain attack for a power with neither
 * keyword (Bull Rush, Grab, Iron Wolf Charge) — those three had no numbers at all before.
 */
export function buildDnd4eWeaponNumbers(
  powers: readonly WeaponNumbersPower[],
  details: ReadonlyMap<string, { fields?: Record<string, string> | null; keywords?: string[] | null; powerUsage?: string | null }>,
  math: WeaponNumbersMath,
  workupWith: WorkupWith,
  /** 0.8.351: the empty hand's weapon (utils/unarmedAttack.ts unarmedWeaponContext with the character's size and
   *  any feature's die), for the Unarmed block of a weapon power. Absent: weapon powers get no Unarmed numbers. */
  opts: { unarmed?: WeaponNumbersContext | null } & WeaponNumbersExtras = {},
): Dnd4eWeaponNumbers {
  const out: Dnd4eWeaponNumbers = new Map();
  {
    // One context per item (by its whole name), then the bases more than one of them has.
    const all = [math.weapon.value, ...math.mbaVariants.value, ...math.rbaVariants.value, ...(math.carried?.value ?? []),
      math.implement.value, ...(math.carriedImplements?.value ?? [])].filter((c): c is WeaponNumbersContext => !!c && !!c.baseName);
    const byName = new Map(all.map(c => [c.name.trim().toLowerCase(), c]));
    const count = new Map<string, number>();
    for (const c of byName.values()) { const k = String(c.baseName).trim().toLowerCase(); count.set(k, (count.get(k) ?? 0) + 1); }
    sharedBases = new Set([...count].filter(([, n]) => n > 1).map(([k]) => k));
  }
  /** 0.8.353 (E-EXPORT3): the block's Conditions and crit elements (dnd4eWeaponExtras.ts), when the caller can say them. */
  const extras = (line: Dnd4eWeaponLine, power: WeaponNumbersPowerArg, ctx: WeaponNumbersContext | null, how: 'weapon' | 'implement' | 'plain' | 'empty', label: string): Dnd4eWeaponLine => {
    let conditions: string[] = [];
    try { conditions = opts.conditionsFor ? cbConditionLines(opts.conditionsFor(power, how, ctx)) : []; } catch { conditions = []; }
    if (!opts.critFor) return conditions.length ? { ...line, conditions } : line;
    let crit: ReturnType<NonNullable<WeaponNumbersExtras['critFor']>> = null;
    try { crit = how === 'empty' || how === 'plain' || label === 'Unarmed' ? null : opts.critFor(label); } catch { crit = null; }
    const { critDamage, critComponents } = cbCritDamage(line.damage, crit ? cbCritText(crit.critical, crit.enhancement) : null);
    return {
      ...line,
      ...(conditions.length ? { conditions } : {}),
      critDamage,
      ...(critComponents.length ? { critComponents } : {}),
      critRange: critRangeFromProperties(...(crit?.properties ?? [])),
    };
  };
  /** One line per context; `how` says what the context stands in for. */
  const run = (power: WeaponNumbersPowerArg, ctx: WeaponNumbersContext | null, how: 'weapon' | 'implement' | 'plain' | 'empty', label: string): Dnd4eWeaponLine | null => {
    let wu: Workup;
    try {
      // 'empty': the Unarmed block — the empty hand as the weapon (null: none) and no implement, whatever the power's
      // keywords (a Hexblade's Soul Eater is Weapon AND Implement, and its Unarmed line took the pact blade).
      wu = how === 'weapon' ? workupWith(power, ctx ?? undefined)
        : how === 'implement' ? workupWith(power, undefined, ctx)
          : how === 'empty' ? workupWith(power, ctx, null)
            : workupWith(power, null, null);
    } catch { return null; }
    return wu?.attack ? extras(dnd4eWeaponLine(label, wu), power, ctx, how, label) : null;
  };
  const isUnarmed = (c: WeaponNumbersContext) => !!c.unarmed || /^unarmed attack$/i.test(label(c));
  const held = (list: Array<WeaponNumbersContext | null | undefined>) => distinct(list).filter(c => !isUnarmed(c));
  const carried = math.carried?.value ?? [];
  const meleeWeapons = held([math.weapon.value, ...math.mbaVariants.value, ...carried]).filter(c => !isProjectile(c));
  const rangedWeapons = held([math.weapon.value, ...math.rbaVariants.value, ...carried]).filter(c => isProjectile(c) || isThrown(c));
  // The empty hand: the sheet's own when nothing is held, else the one the caller built.
  const unarmed = [math.weapon.value, opts.unarmed].find((c): c is WeaponNumbersContext => !!c && isUnarmed(c)) ?? opts.unarmed ?? null;

  /** The lines of one power: its items in the builder's order, then Unarmed (dnd4eWeaponRows lists the blocks from
   *  these names). */
  const linesFor = (power: WeaponNumbersPowerArg, kind: 'weapon' | 'implement' | 'plain', ranged: boolean, melee: boolean): Dnd4eWeaponLine[] => {
    const res: Dnd4eWeaponLine[] = [];
    const push = (l: Dnd4eWeaponLine | null) => { if (l) res.push(l); };
    if (kind === 'implement') {
      // The implement the sheet chose (the workup reads it itself), then no implement at all — the builder's Unarmed
      // block on an implement power is the attack with nothing in hand (CB_Gold_L25_Witch.dnd4e: Unraveling Dart).
      // 0.8.353 (E-EXPORT3): every implement carried, in inventory order (the builder's), the wielded one's own context
      // standing in for its row (it carries the Dual Implement Spellcaster bonus the per-row context does not).
      const wielded = math.implement.value;
      const carriedImpl = math.carriedImplements?.value ?? [];
      const sameItem = (a: WeaponNumbersContext, b: WeaponNumbersContext) => label(a).trim().toLowerCase() === label(b).trim().toLowerCase();
      const list = carriedImpl.length
        ? distinct([...carriedImpl.map(c => (wielded && sameItem(c, wielded) ? wielded : c)), ...(wielded && !carriedImpl.some(c => sameItem(c, wielded)) ? [wielded] : [])])
        : (wielded ? [wielded] : []);
      for (const c of list) push(run(power, c, 'implement', label(c)));
      push(run(power, unarmed, 'empty', 'Unarmed'));
    } else if (kind === 'weapon') {
      const list = [...(ranged ? rangedWeapons : []), ...(melee ? meleeWeapons : [])];
      for (const c of distinct(list)) push(run(power, c, 'weapon', label(c)));
      if (unarmed) push(run(power, unarmed, 'empty', 'Unarmed'));
    } else {
      // Neither the Weapon nor the Implement keyword (Bull Rush, Grab, a close burst with an attack line): the plain
      // attack, nothing in hand counted — the builder's lone Unarmed block.
      push(run(power, null, 'plain', 'Unarmed'));
    }
    return res;
  };

  // The basic attacks, with the book's own lines (the export writes their <Power> blocks itself).
  const mba = linesFor({ id: 'ID_INTERNAL_POWER_MELEE_BASIC_ATTACK', name: 'Melee Basic Attack', keywords: ['weapon'], attackType: 'Melee weapon',
    fields: { Attack: 'Strength vs. AC', Hit: MBA_HIT } }, 'weapon', false, true);
  if (mba.length) out.set('Melee Basic Attack', mba);
  const rba = linesFor({ id: 'ID_INTERNAL_POWER_RANGED_BASIC_ATTACK', name: 'Ranged Basic Attack', keywords: ['weapon'], attackType: 'Ranged weapon',
    fields: { Attack: 'Dexterity vs. AC', Hit: RBA_HIT } }, 'weapon', true, false);
  // The empty hand has no ranged basic attack of its own in the sheet's workup (no projectile, no thrown mode), but the
  // builder prints one: Dexterity vs. AC, the unarmed die plus Dexterity (CB_Gold_L11_Warpriest.dnd4e: +5, 1d4). Worked
  // out as a plain attack under another name, so the workup does not take it for the basic attack it refuses.
  // 0.8.351: worked out as a ranged weapon attack with the empty hand (so the build's weapon bonuses count — Hunter_1's
  // Weapon Talent, CB_Gold_L25_Witch's Master at Arms), under another name so the workup does not refuse it.
  if (unarmed && !rba.some(l => l.weapon === 'Unarmed')) {
    const thrown = run({ name: 'Ranged attack (empty hand)', keywords: ['weapon'], attackType: 'Ranged weapon',
      fields: { Attack: 'Dexterity vs. AC', Hit: RBA_HIT } }, unarmed, 'empty', 'Unarmed');
    if (thrown) rba.push(thrown);
  }
  if (rba.length) out.set('Ranged Basic Attack', rba);
  // 0.8.351: Bull Rush and Grab, which the builder prints for every character (Strength vs. Fortitude / Reflex, no
  // damage) — the export writes their <Power> blocks after the basic attacks.
  for (const [name, def] of [['Bull Rush Attack', 'Fortitude'], ['Grab Attack', 'Reflex']] as const) {
    const g = linesFor({ id: `ID_INTERNAL_POWER_${name.toUpperCase().replace(/\s+/g, '_')}`, name, keywords: [], attackType: 'Melee 1',
      fields: { Attack: `Strength vs. ${def}` } }, 'plain', false, true);
    if (g.length) out.set(name, g);
  }

  for (const p of powers) {
    const d = details.get(p.id);
    const fields = d?.fields ?? null;
    if (!fields || !(fields.Attack ?? fields['Primary Attack'])) {
      // 0.8.353 (E-EXPORT3): a Healing power with no attack line gets the builder's "Unknown" block (Healing Word:
      // Unarmed, +half your level, no damage, AttackStat and Defense "Unknown" — CB_Gold_L11_Warpriest.dnd4e).
      const kws = (p.keywords?.length ? p.keywords : (d?.keywords ?? [])).map(k => String(k));
      if (opts.level != null && isUnknownBlockPower(kws, false, p.name)) {
        const half = Math.floor(Math.max(1, opts.level) / 2);
        const arg = { id: p.id, name: p.name, keywords: kws, attackType: p.attackType ?? fields?.['Attack Type'] ?? null, fields: fields ?? {}, className: p.className ?? null, usage: p.usage ?? d?.powerUsage ?? null };
        const line: Dnd4eWeaponLine = { weapon: 'Unarmed', attackBonus: half, damage: null, attackStat: 'Unknown', defense: 'Unknown',
          hitComponents: [`+${half} half your level.`], damageComponents: [] };
        out.set(p.id, [extras(line, arg, null, 'plain', 'Unarmed')]);
      }
      continue;
    }
    const keywords = (p.keywords?.length ? p.keywords : (d?.keywords ?? [])).map(k => String(k));
    const kw = keywords.map(k => k.toLowerCase());
    const attackType = p.attackType ?? fields['Attack Type'] ?? null;
    const arg = { id: p.id, name: p.name, keywords, attackType, fields, className: p.className ?? null, usage: p.usage ?? d?.powerUsage ?? null };
    const at = String(attackType ?? '');
    // A power with both keywords (a Hexblade's Soul Eater) is worked out as a weapon power — the workup's own order —
    // with the weapons in hand.
    const kind = (kw.includes('weapon') || /\bweapon\b/i.test(at)) ? 'weapon' : kw.includes('implement') ? 'implement' : 'plain';
    // "Melee or Ranged weapon" (Twin Strike): both lists, the ranged weapons first as the builder's saves have them.
    const ranged = /\branged\b/i.test(at);
    const melee = /\bmelee\b/i.test(at) || !ranged;
    const res = linesFor(arg, kind, ranged, melee);
    if (res.length) out.set(p.id, res);
  }
  return out;
}
