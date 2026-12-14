/**
 * 0.8.353 (lane E-EXPORT3, OWED-0.8.351 E-EXPORT2 not-reached): the parts of a `<Power>`'s `<Weapon>` block the
 * 0.8.351 export left out, written the way the Character Builder's own saves write them (tests/parity/files):
 *
 *   - `<Conditions>`: the situational bonuses that apply to this power with this item, one per line —
 *     "+3 to damage rolls against a creature granting combat advantage to you - Light Blade Expertise.",
 *     "+1 Racial bonus to attack rolls against bloodied foes - Bloodhunt." (Fighter_Assassin_21, kaeltor12, Dwrf_Axe);
 *   - `<CritDamage>`: the damage at its top face as one number, then the item's critical dice as the builder prints
 *     them — "28+4d6" (Rhythm Blade +4: "+1d6 damage per plus"), "9+2d6" (Staff of Missile Mastery +2: "+2d6 damage"),
 *     and the line as printed when it says more than plain dice: "33+1d6 poison damage per plus" (Spiderkissed
 *     Weapon); "0" for a power that deals no damage;
 *   - `<CritComponents>`: "+4d6 weapon critical bonus." when the item adds dice;
 *   - `<CritRange>`: 20, or the item's own expanded range ("This weapon scores critical hits on a 19 or 20");
 *   - the "Unknown" block the builder writes on a power with the Healing keyword and no attack line (Healing Word,
 *     Battle Surge, Resurrection, Soul Harvest, Boundless Endurance, Invigorating Stride — every such power in the 13
 *     saves has one, and no other no-attack power does): Unarmed, the attack bonus = half your level, no damage,
 *     AttackStat and Defense "Unknown";
 *   - the block's name, the builder's composite item name ("Spiderkissed Short sword +5", "Rhythm Blade Parrying
 *     dagger +4", "Guardian staff of Missile Mastery +2"), not the sheet's ("Spiderkissed Short Sword +5" is ours too,
 *     but "Duelist's Greatbow +1" is ours where the builder says "Duelist's Bow Greatbow +1").
 *
 * All of these are numbers or words the sheet already has; nothing is recomputed here but the arithmetic of a
 * maximized damage roll.
 */

/** A conditional reminder as usePowerMath.remindersFor returns it. */
export interface ConditionReminder {
  source: string;
  condition: string;
  target: 'attack' | 'damage';
  value: number;
  type?: string;
}

/** The bonus type as the builder names it in a Conditions line ("+1 Racial bonus to attack rolls …"). */
const CB_CONDITION_TYPE: Record<string, string> = {
  feat: 'Feat', item: 'item', power: 'Power', racial: 'Racial', proficiency: 'proficiency', shield: 'shield',
  armor: 'armor', implement: 'implement', morale: 'morale', insight: 'insight', circumstance: 'circumstance',
  enhancement: 'enhancement',
};
/** Our kind tag on a bonus source ("Light Blade Expertise (Feat)") — the builder names the source alone. */
const SOURCE_KIND_TAG = /\s*\((?:Feat|Class Feature|Racial Trait|Race|Class|Power|Item|Magic Item|Paragon Path|Epic Destiny|Theme|Background|Feature|Trait|Weapon|Armor|Implement)\)\s*$/i;

/**
 * One reminder as a builder Conditions line: "<sign><n> [<Type> bonus ]to <attack|damage> rolls <condition> - <source>."
 * A prose reminder (value 0: a textstring rider the feat writes as a sentence) is its own sentence.
 */
export function cbConditionLine(r: ConditionReminder): string {
  // Our conditional text can open with the builder rule's own gate ("wearing:armor:chain; whenever you have temporary hit
  // points" — Battlerager Vigor): the gate is the rule's, not words the builder prints.
  const cond = r.condition.replace(/\s+/g, ' ').trim().replace(/^(?:(?:not-)?wearing|requires):[^;]*;\s*/i, '').replace(/[.]+$/, '');
  if (!r.value) return /[.!?]$/.test(cond) ? cond : `${cond}.`;
  const sign = r.value > 0 ? '+' : '';
  // A bonus type of the rule's own ("Battlerager Vigor" — Dwrf_Axe.dnd4e: "+2 Battlerager Vigor bonus to damage rolls …")
  // is printed as named.
  const kind = r.type && !/^(?:base|untyped)$/i.test(r.type) ? CB_CONDITION_TYPE[r.type.toLowerCase()] ?? r.type.replace(/\b[a-z]/g, c => c.toUpperCase()) : '';
  // "Battlerager Vigor (Battlerager Vigor)": a source that repeats itself in brackets is named once.
  const source = r.source.replace(SOURCE_KIND_TAG, '').trim().replace(/^(.+?)\s*\(\1\)$/, '$1');
  return `${sign}${r.value} ${kind ? `${kind} bonus ` : ''}to ${r.target === 'attack' ? 'attack' : 'damage'} rolls ${cond}${source ? ` - ${source}` : ''}.`;
}

/** The Conditions lines of one block: each once, in the order the reminders came. */
export function cbConditionLines(reminders: readonly ConditionReminder[] | null | undefined): string[] {
  const out: string[] = [];
  for (const r of reminders ?? []) {
    const line = cbConditionLine(r);
    if (line && !out.includes(line)) out.push(line);
  }
  return out;
}

/** A damage expression at its top face, as one number: "2d6+21" → 33, "1d4-1" → 3, "7" → 7, "" → 0. A term the
 *  arithmetic cannot read (an ability name left in the text) makes it null. */
export function maxDamageNumber(expr: string | null | undefined): number | null {
  const s = String(expr ?? '').replace(/\s+/g, '');
  if (!s) return 0;
  let total = 0;
  for (const m of s.matchAll(/([+-]?)([^+-]+)/g)) {
    const sign = m[1] === '-' ? -1 : 1;
    const term = m[2];
    const dice = /^(\d*)d(\d+)$/i.exec(term);
    if (dice) total += sign * (parseInt(dice[1] || '1', 10) * parseInt(dice[2], 10));
    else if (/^\d+$/.test(term)) total += sign * parseInt(term, 10);
    else return null;
  }
  return total;
}

/**
 * The item's critical dice as the builder prints them in CritDamage / CritComponents: a plain "+NdX damage" line is
 * worked out ("+1d6 damage per plus" at +4 → "4d6"; "+2d6 damage" → "2d6"); a line that says more (a damage type, a
 * rider, an alternate) is printed as written without its leading "+" (Fighter_Assassin_21.dnd4e: "+1d6 poison damage
 * per plus" → "1d6 poison damage per plus"); a magic item with no line takes the PHB's +1d6 per plus; "None" and a
 * mundane item, nothing.
 */
export function cbCritText(critical: string | null | undefined, enhancement: number | null | undefined): string | null {
  const plus = Math.max(0, Number(enhancement) || 0);
  const line = critical != null ? String(critical).replace(/\s+/g, ' ').trim() : '';
  if (!line) return plus > 0 ? `${plus}d6` : null;
  if (/^(?:none|n\/a|-|—)\.?$/i.test(line)) return null;
  const plain = /^\+?\s*(\d+)\s*d(\d+)\s*(?:damage)?\s*(per plus)?\.?$/i.exec(line);
  if (plain) return `${parseInt(plain[1], 10) * (plain[3] ? Math.max(1, plus) : 1)}d${plain[2]}`;
  return line.replace(/^\+\s*/, '').replace(/\.$/, '');
}

/** The CritDamage / CritComponents pair of one block (null damage = the block has no numbers). */
export function cbCritDamage(damage: string | null | undefined, critText: string | null): { critDamage: string | null; critComponents: string[] } {
  const max = maxDamageNumber(damage);
  if (max == null) return { critDamage: null, critComponents: [] };
  return {
    critDamage: critText ? `${max}+${critText}` : String(max),
    critComponents: critText ? [`+${critText} weapon critical bonus.`] : [],
  };
}

/** An item's own expanded critical range, read off its Property lines the way the delve reads them
 *  (shared compileItemPower: "This weapon scores critical hits on a 19 or 20", Battle Staff's "you can score a critical
 *  hit on a roll of 19–20", Rod of the Star Spawn's "Attacks with this rod score critical hits on a natural roll of 19 or
 *  20"). 20 when nothing says otherwise. */
export function critRangeFromProperties(...properties: Array<string | null | undefined>): number {
  let range = 20;
  for (const p of properties) {
    for (const m of String(p ?? '').matchAll(/(?:scores?|score a) critical hits? on a (?:natural )?(?:roll of )?(1[5-9])(?: or |\s*[-–]\s*| to )20/gi)) {
      range = Math.min(range, Number(m[1]));
    }
  }
  return range;
}

/** The words an implement's base names it by ("Guardian staff" → staff), for the builder's composite name. */
const IMPLEMENT_NOUNS = ['staff', 'orb', 'rod', 'wand', 'tome', 'totem', 'symbol', 'focus', 'dagger', 'sword'];

/**
 * The builder's name for a base item with a magic item on it (tests/parity/files, every two-element Weapon block):
 *   - the magic item's own type word replaced by the base: "Spiderkissed Weapon +5" on a Short sword → "Spiderkissed
 *     Short sword +5"; "Staff of Missile Mastery +2" on a Guardian staff → "Guardian staff of Missile Mastery +2";
 *   - else the base before the plus: "Rhythm Blade +4" on a Parrying dagger → "Rhythm Blade Parrying dagger +4",
 *     "Duelist's Bow +1" on a Greatbow → "Duelist's Bow Greatbow +1";
 *   - else (no plus: a Hexblade's Blade of Annihilation) the magic item's name.
 */
export function cbWeaponBlockName(baseName: string, magicName?: string | null): string {
  const base = String(baseName ?? '').trim();
  const magic = String(magicName ?? '').trim();
  if (!magic || magic.toLowerCase() === base.toLowerCase()) return base || magic;
  if (!base) return magic;
  if (/\bWeapon\b/.test(magic)) return magic.replace(/\bWeapon\b/, base);
  const noun = IMPLEMENT_NOUNS.find(n => new RegExp(`\\b${n}\\b`, 'i').test(base) && new RegExp(`^${n}\\b`, 'i').test(magic));
  if (noun) return magic.replace(new RegExp(`^${noun}\\b`, 'i'), base);
  const plus = /\s*\+\d+\s*$/.exec(magic);
  if (plus) return `${magic.slice(0, plus.index)} ${base}${plus[0].replace(/^\s*/, ' ')}`;
  return magic;
}

/** A power the builder gives the "Unknown" block: the Healing keyword and no attack line. Second Wind is not one — the
 *  builder's own Second Wind (ID_KDM_POWER_SECOND_WIND in CBLoader's merged rules) carries no keywords, and none of the
 *  seven golden saves gives it a block; ours carries Healing. */
export function isUnknownBlockPower(keywords: readonly string[] | null | undefined, hasAttack: boolean, name?: string | null): boolean {
  if (hasAttack || /^second wind$/i.test(String(name ?? '').trim())) return false;
  return (keywords ?? []).some(k => String(k).trim().toLowerCase() === 'healing');
}
