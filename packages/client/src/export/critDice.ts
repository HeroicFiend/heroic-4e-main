/**
 * 0.8.349: the extra dice a magic weapon or implement adds on a critical hit, for the exports (the Roll20 macro's
 * Crit row, the Foundry weapon's crit damage formula). Read the way the delve reads it (proving/heroSetup.ts
 * critFields): the item's own Critical line through the shared grammar (compileItemPower.critDieExprFrom — "+1d6
 * damage per plus" at +2 is 2d6, "+1d8 fire damage per plus", "+6d6", "None"), else the PHB's +1d6 per plus for a
 * magic item that prints no line, else nothing. Alternates ("+1d10 per plus against a bloodied target") and riders
 * ("and the target is dazed") are not dice the exports can roll unconditionally; only the base dice are given.
 */
import { critDieExprFrom } from '@heroic4e/shared/combat/compileItemPower.js';
import { critRangeFromProperties } from './dnd4eWeaponExtras.js';

export function itemCritDice(critical: string | null | undefined, enhancement: number | null | undefined): string | null {
  const plus = Math.max(0, Number(enhancement) || 0);
  if (critical != null && String(critical).trim()) {
    try { return critDieExprFrom(String(critical), plus).expr; } catch { return null; }
  }
  return plus > 0 ? `${plus}d6` : null;
}

/** An equipment row as the sheet lists it, narrowed to what finds its compendium cards. */
export interface CritItemRow {
  id?: string | null;
  internalId?: string | null;
  enhancement?: number | null;
  enchantment?: { id?: string | null } | null;
  enchantUuid?: string | null;
}

/**
 * The crit dice of one equipment row: its attached enchantment's Critical line first (a "Longsword + Flaming Weapon
 * +2" crits as the Flaming Weapon says), then the item's own. `fieldsOf` looks a card up by uuid or internal id (the
 * sheet cards' entryDetailMap answers both).
 */
export function critDiceForRow(row: CritItemRow, fieldsOf: (id: string) => Record<string, string> | null | undefined): string | null {
  const look = (...ids: Array<string | null | undefined>) => {
    for (const id of ids) {
      if (!id) continue;
      const f = fieldsOf(id) ?? fieldsOf(id.split('#')[0]);
      if (f) return f;
    }
    return null;
  };
  const ench = row.enchantment ? look(row.enchantUuid, row.enchantment.id) : null;
  const base = look(row.id, row.internalId);
  const critical = ench?.Critical ?? base?.Critical ?? null;
  return itemCritDice(critical, row.enhancement ?? null);
}

/** The Critical line of an equipment row: its attached enchantment's first, then the item's own (null = none printed). */
export function criticalLineOfRow(row: CritItemRow, fieldsOf: (id: string) => Record<string, string> | null | undefined): string | null {
  const look = (...ids: Array<string | null | undefined>) => {
    for (const id of ids) {
      if (!id) continue;
      const f = fieldsOf(id) ?? fieldsOf(id.split('#')[0]);
      if (f) return f;
    }
    return null;
  };
  const ench = row.enchantment ? look(row.enchantUuid, row.enchantment.id) : null;
  const base = look(row.id, row.internalId);
  return ench?.Critical ?? base?.Critical ?? null;
}

/** 0.8.351 (E-EXPORT2): everything an item's Critical line says, for the exports and the sheet's card. */
export interface ItemCrit {
  /** The base extra dice ("2d6"), multiplied by the enhancement; null = none to roll. */
  dice: string | null;
  /** The line is an explicit "None": no extra dice, and a Foundry weapon must say so (its default is (@enhance)d6). */
  none: boolean;
  /** "+1d10 per plus against a bloodied target": the dice that replace the base when the scope holds, with the scope as
   *  printed ("against a bloodied target"). */
  alternates: Array<{ dice: string; scope: string; type?: string[] }>;
  /** The line also does something besides dice ("and the target is dazed (save ends)", "The target is knocked prone"),
   *  or says something the grammar cannot read: the printed line is then carried as text. */
  riders: boolean;
  /** The printed Critical line, whitespace collapsed; null when the item prints none. */
  line: string | null;
  /** 0.8.353 (E-EXPORT3): the base dice's damage type when the line names one ("+1d6 poison damage per plus" → poison);
   *  absent = the attack's own type. */
  type?: string[];
  /** 0.8.353: the item's own expanded critical range (its Property: "scores critical hits on a 19 or 20"); absent = 20. */
  range?: number;
}

/** The scope of each alternate die, as printed: ", or +1d10 damage per plus against a bloodied target" → "against a
 *  bloodied target"; "(+1d10 per plus against a bloodied enemy)" → "against a bloodied enemy". */
function alternateScopes(line: string): string[] {
  const out: string[] = [];
  const re = /(?:,\s*or\s+|\(\s*(?:or\s+)?)\+?\s*\d+\s*d\d+[^,.()]*?(?:per plus)?\s+((?:against|vs\.?|versus|if|when|while|on|with)\s[^,.()]*)/gi;
  for (const m of line.matchAll(re)) out.push(m[1].trim());
  return out;
}

/** 0.8.351 (E-EXPORT2): an item's Critical line read whole — base dice, alternates with their scope, riders — through
 *  the shared grammar (compileItemPower.critDieExprFrom); with no line, a magic item's +1d6 per plus. The 0.8.349
 *  exports took the base dice alone (itemCritDice). */
export function itemCrit(critical: string | null | undefined, enhancement: number | null | undefined): ItemCrit {
  const plus = Math.max(0, Number(enhancement) || 0);
  const line = critical != null && String(critical).trim() ? String(critical).replace(/\s+/g, ' ').trim() : null;
  if (!line) return { dice: plus > 0 ? `${plus}d6` : null, none: false, alternates: [], riders: false, line: null };
  const none = /^(?:none|n\/a|-|—)\.?$/i.test(line);
  let parsed: ReturnType<typeof critDieExprFrom>;
  try { parsed = critDieExprFrom(line, plus); } catch { return { dice: null, none, alternates: [], riders: !none, line }; }
  const scopes = alternateScopes(line);
  const alternates = (parsed.alternates ?? []).map((a, i) => ({ dice: a.expr ?? '', scope: scopes[i] ?? 'on some critical hits',
    ...(a.type?.length ? { type: a.type } : {}) }))
    .filter(a => a.dice);
  // Prose the grammar did not read as dice counts as a rider too (fail loud: the line goes out as text).
  const riders = (parsed.riders?.length ?? 0) > 0 || (!none && !!parsed.note);
  return { dice: parsed.expr, none, alternates, riders, line, ...(parsed.type?.length ? { type: parsed.type } : {}) };
}

/** 0.8.353 (E-EXPORT3): "2d6 poison" — crit dice with the damage type the line names, for a card or a macro label. */
export function typedDice(dice: string | null | undefined, type?: readonly string[] | null): string {
  const d = String(dice ?? '').trim();
  return d && type?.length ? `${d} ${type.join(' and ')}` : d;
}

/** A critical hit's damage before the extra dice: every die at its top face, the flat terms as printed ("2d8+5" →
 *  "16+5"); the Roll20 macro's own rule (exportRoll20Macros.maximizeDamageExpression). */
export function maximizeDamage(expr: string): string {
  return expr.replace(/(\d+)d(\d+)/gi, (_m, n: string, d: string) => String(parseInt(n, 10) * parseInt(d, 10)));
}

/** An equipment row as the sheet lists it, narrowed to what finds the item an attack is made with. */
export interface CritSourceRow extends CritItemRow {
  name: string;
  baseName?: string | null;
  slot?: string | null;
  equippedAsWeapon?: boolean;
}

/**
 * 0.8.351 (E-EXPORT2): the equipment row whose Critical line a power's critical hit uses — the implement the sheet
 * resolved for an implement power (else the implement slot's), the weapon the attack is made with for a weapon power
 * (`weaponName`: a ranged basic attack's bow; else the main hand). None for a power with neither keyword. The Roll20
 * macro's Crit row (useExport) and the sheet card's Critical line read the same row.
 */
export function critRowFor<R extends CritSourceRow>(
  power: { keywords?: readonly string[] | null; attackType?: string | null },
  rows: readonly R[],
  held: { implementName?: string | null; weaponName?: string | null },
): R | null {
  const kw = (power.keywords ?? []).map(k => String(k).toLowerCase());
  const named = (n: string | null | undefined) => (n ? rows.find(e => e.baseName === n || e.name === n) : undefined);
  if (kw.includes('implement')) return named(held.implementName) ?? rows.find(e => e.slot === 'implement') ?? null;
  if (kw.includes('weapon') || /\bweapon\b/i.test(power.attackType ?? '')) return named(held.weaponName) ?? rows.find(e => e.equippedAsWeapon) ?? null;
  return null;
}

/** One equipment row's whole Critical line (see itemCrit). */
export function itemCritForRow(row: CritItemRow, fieldsOf: (id: string) => Record<string, string> | null | undefined): ItemCrit {
  const c = itemCrit(criticalLineOfRow(row, fieldsOf), row.enhancement ?? null);
  // 0.8.353 (E-EXPORT3): the item's own expanded range, from its (and its magic item's) Property lines.
  const look = (id: string | null | undefined) => (id ? fieldsOf(id) ?? fieldsOf(id.split('#')[0]) : null);
  const base = look(row.id) ?? look(row.internalId);
  const ench = row.enchantment ? look(row.enchantUuid) ?? look(row.enchantment.id) : null;
  const range = critRangeFromProperties(base?.Property, ench?.Property);
  return range < 20 ? { ...c, range } : c;
}

/** Does this crit say anything beyond maximized damage? (The sheet's card shows a Critical line only then.) */
export function critSaysSomething(c: ItemCrit | null | undefined): boolean {
  return !!c && (!!c.dice || c.alternates.length > 0 || c.riders);
}

/**
 * 0.8.351 (E-EXPORT2): the card's Critical line — the maximized damage plus the item's dice, each alternate with its
 * scope, and the printed line when it does more than dice: "16+5 + 2d6 damage; against a bloodied target: 16+5 + 2d10;
 * as printed: +1d6 damage per plus, and the target is dazed (save ends)". `maxDamage`: the maximized damage expression.
 */
export function critCardLine(maxDamage: string | null, c: ItemCrit): string | null {
  if (!critSaysSomething(c)) return null;
  const join = (dice: string | null) => [maxDamage ?? '', dice ?? ''].filter(Boolean).join(' + ');
  const parts: string[] = [];
  // 0.8.353 (E-EXPORT3): a typed die says its type, and then the weapon's own part says "damage" on its own: "16+5
  // damage + 2d6 poison damage" (the extra dice are poison, the maximized roll keeps the attack's type).
  if (c.type?.length && c.dice) parts.push(maxDamage ? `${maxDamage} damage + ${typedDice(c.dice, c.type)} damage` : `${typedDice(c.dice, c.type)} damage`);
  else if (maxDamage || c.dice) parts.push(`${join(c.dice)} damage`);
  for (const a of c.alternates) parts.push(`${a.scope}: ${a.type?.length ? `${maxDamage ? `${maxDamage} + ` : ''}${typedDice(a.dice, a.type)}` : join(a.dice)}`);
  if (c.riders && c.line) parts.push(`as printed: ${c.line}`);
  return parts.join('; ') || null;
}
