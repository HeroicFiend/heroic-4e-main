/**
 * Which weapons the custom print sheet lists, and with what numbers (0.8.317). The WIELDED ones are exactly the
 * sheet's own weapon contexts — usePowerMath's main-hand context (a weapon, or the stand-in the sheet swings when
 * the hand holds none: an Iron Wand or Battle-Pact Rod as a mace, a staff as a quarterstaff, Feral Armor's claws,
 * a Boar Tusk Helm, a shield weapon) and its basic-attack variants (the off-hand weapon, a double weapon's other
 * end, the Monk Unarmed Strike) — so a row prints the numbers the sheet's Melee/Ranged Basic Attack cards print.
 * Weapons that are only carried follow, each priced as if drawn on its own. No Vue here:
 * tests/unit/custom-sheet-weapons.test.ts runs the sheet's own card code beside these rows and compares the numbers.
 */
import { implementTypeOf } from '../composables/equipmentSlot.js';
import { composeItemDisplayName } from './itemName.js';
import type { AttackNumbers, WeaponRow } from './customSheet.js';

/** What this module reads of a weapon context (the shared WeaponContext is a structural superset). */
export interface WeaponCtxLike {
  name: string;
  baseName?: string;
  groups: string[];
  weaponCategory?: string;
  properties?: string[];
  /** The weapon's damage dice ("1d8"); '' when the item gives none. */
  damageDice?: string;
  /** usePowerMath's mark on a context the item does not have of its own: it is swung AS a weapon (Feral Armor's
   *  claws, an Iron Wand as a mace, a staff as a quarterstaff) and stays armour or an implement. */
  standIn?: boolean;
  /** 0.8.318: the empty hand's unarmed attack (utils/unarmedAttack.ts) — no item, so no row; the page prints the
   *  Melee Basic Attack card's own unarmed line instead. */
  unarmed?: boolean;
}
/** What this module reads of a stored equipment row. */
export interface WeaponItemLike {
  id: string;
  name: string;
  equippedSlot?: string | null;
  weaponGroup?: string | null;
  weaponCategory?: string | null;
  magicItemType?: string | null;
  implementGroup?: string | null;
  enchantment?: { name: string } | null;
  augment?: { name: string } | null;
  isDoubleWeapon?: boolean;
  doubleSecondary?: { id: string; name: string } | null;
}
export interface WeaponSource<C extends WeaponCtxLike> {
  key: string;
  name: string;
  where: string | null;
  ctx: C;
  itemId: string | null;
  /** The stored row itself: two rows can share an id (an import files two different greatbows under the one
   *  Greatbow entry), so "already listed" goes by the row, not the id. */
  item?: WeaponItemLike | null;
}

const SLOT_WORDS: Record<string, string> = { mainHand: 'main hand', offHand: 'off hand', ring1: 'ring', ring2: 'ring' };
/** "mainHand" → "main hand", "armor" → "armor". */
export const slotWord = (slot: string | null | undefined): string | null =>
  (slot ? SLOT_WORDS[slot] ?? slot.replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase() : null);
const UNARMED_RE = /unarmed strike/i;
const itemDisplayName = (it: WeaponItemLike): string =>
  (it.enchantment ? composeItemDisplayName(it.name, it.enchantment.name) : it.augment ? `${it.name} [${it.augment.name}]` : it.name);

/** A context the sheet can swing: it rolls weapon dice. A wand, an orb or a holy symbol in the main hand (the
 *  builder lets an implement take it) gives none, and is no weapon — the sheet's card then attacks unarmed. */
export const swingsAsWeapon = (ctx: WeaponCtxLike | null | undefined): boolean => !!ctx && !!(ctx.damageDice ?? '').trim();

/** The weapons the sheet's basic-attack cards attack with, in the cards' order: the main hand (or its stand-in),
 *  then each variant once (a thrown off-hand weapon sits in both the melee and the ranged variant lists). A main
 *  context that rolls no weapon dice is no weapon and gets no row. */
export function wieldedWeaponSources<C extends WeaponCtxLike>(main: C | null | undefined, variants: C[], items: WeaponItemLike[]): Array<WeaponSource<C>> {
  const out: Array<WeaponSource<C>> = [];
  const used = new Set<WeaponItemLike>();
  // The empty hand's unarmed attack rolls dice (1d4) but is no item: no row, and never the wand in the hand.
  const wielded = swingsAsWeapon(main) && !main!.unarmed ? main! : null;
  // The item the main context is: the one in the main hand, unless the context is a stand-in worn elsewhere
  // (Feral Armor's claws while the hand holds a wand) — then the item that bears its name.
  const base = wielded ? (wielded.baseName ?? wielded.name) : null;
  const inHand = items.find(i => i.equippedSlot === 'mainHand');
  const mainItem = wielded
    ? (inHand && inHand.name === base ? inHand : items.find(i => !!i.equippedSlot && i.name === base) ?? inHand)
    : undefined;
  if (wielded) {
    out.push({ key: mainItem?.id ?? 'main', name: wielded.name, where: mainItem ? slotWord(mainItem.equippedSlot) : 'main hand', ctx: wielded, itemId: mainItem?.id ?? null, item: mainItem ?? null });
    if (mainItem) used.add(mainItem);
  }
  const seen = new Set<C>();
  for (const v of variants) {
    if (seen.has(v)) continue;
    seen.add(v);
    const vBase = v.baseName ?? v.name;
    // A double weapon's other end is not an item of its own — the main-hand weapon carries it.
    if (mainItem?.isDoubleWeapon && mainItem.doubleSecondary && vBase === mainItem.doubleSecondary.name) {
      out.push({ key: `${mainItem.id}#secondary`, name: v.name, where: 'off hand', ctx: v, itemId: null });
      continue;
    }
    const item = items.find(i => !used.has(i) && i.name === vBase && (i.equippedSlot === 'offHand' || UNARMED_RE.test(i.name)))
      ?? items.find(i => !used.has(i) && i.name === vBase);
    if (item) used.add(item);
    out.push({ key: item?.id ?? `variant:${vBase}`, name: v.name, where: item ? slotWord(item.equippedSlot) : null, ctx: v, itemId: item?.id ?? null, item: item ?? null });
  }
  return out;
}

/** Could this stored row be a weapon when it is not the one in hand? Its own weapon group or category (or the Monk
 *  Unarmed Strike); the compendium's weapon dice (an imported row carries no group of its own); or an implement the
 *  rules also make a weapon — a staff is a quarterstaff ("A staff implement can also function as a magic
 *  quarterstaff", PHB), an Iron Wand says it is a mace (WeaponEquiv). usePowerMath.basicContextFor makes the call. */
export function mayBeCarriedWeapon(item: WeaponItemLike, fields?: Record<string, string> | null): boolean {
  if (item.weaponGroup || item.weaponCategory || UNARMED_RE.test(item.name)) return true;
  const f = fields ?? {};
  if ((f['Damage'] ?? '').trim()) return true;
  const type = implementTypeOf({
    name: item.name,
    magicItemType: item.magicItemType ?? f['Magic Item Type'],
    implementGroup: item.implementGroup ?? f['Implement'],
    weaponGroup: f['Group'],
  });
  return type === 'staff' || (!!type && !!(f['WeaponEquiv'] ?? '').trim());
}

/** The weapons carried but not in hand: every row the wielded list did not place that may be a weapon
 *  (`mayBeCarriedWeapon`; `fieldsOf` hands over the compendium fields the page has loaded). */
export function carriedWeaponItems<I extends WeaponItemLike>(
  items: I[],
  wielded: Array<{ itemId: string | null; item?: WeaponItemLike | null }>,
  fieldsOf?: (itemId: string) => Record<string, string> | null | undefined,
): I[] {
  const usedRows = new Set(wielded.map(w => w.item).filter((x): x is WeaponItemLike => !!x));
  const usedIds = new Set(wielded.filter(w => !w.item).map(w => w.itemId).filter((x): x is string => !!x));
  return items.filter(i => !usedRows.has(i) && !usedIds.has(i.id) && mayBeCarriedWeapon(i, fieldsOf?.(i.id)));
}

export function carriedWeaponSources<C extends WeaponCtxLike>(entries: Array<{ item: WeaponItemLike; ctx: C | null }>): Array<WeaponSource<C>> {
  return entries
    .filter((e): e is { item: WeaponItemLike; ctx: C } => swingsAsWeapon(e.ctx))
    .map(e => ({
      key: e.item.id,
      // A stand-in names the weapon it is swung as, the way the wielded one does: "Staff of Ruin +1 (as Quarterstaff)".
      name: e.ctx.standIn ? e.ctx.name : itemDisplayName(e.item),
      where: null,
      ctx: e.ctx,
      itemId: e.item.id,
      item: e.item,
    }));
}

/** The stored item a row prints AS A WEAPON — it lists under Weapons and nowhere else — or null for a stand-in
 *  (Feral Armor's claws, an Iron Wand as a mace, a staff as a quarterstaff), which is still armour or an implement and
 *  keeps its line in the worn and carried lists too. The page's equipment lists read this one test, so an item with a
 *  weapon row never prints a second time as gear. */
export function weaponItemOf(row: Pick<WeaponRow, 'itemId' | 'standIn'>): string | null {
  return row.standIn ? null : row.itemId ?? null;
}

/** A workup's numbers as the one-line basic attack prints them. */
export function numbersFromWorkup(wu: { attack?: { total: number; defense: string } | null; damage?: { expression: string } | null }): AttackNumbers | null {
  if (!wu.attack) return null;
  return { attack: wu.attack.total, defense: wu.attack.defense, damage: wu.damage?.expression ?? null };
}

/** One row per source: a melee basic attack unless the weapon shoots, a ranged one where it shoots or is thrown.
 *  Keys stay unique — the print toggles and the page's blocks key on them — when two rows share a stored id: the
 *  second is "<id>~2", in list order. */
export function weaponRowsFrom<C extends WeaponCtxLike>(sources: Array<WeaponSource<C>>, deps: {
  numbers: (kind: 'melee' | 'ranged', ctx: C) => AttackNumbers | null;
  isProjectile: (ctx: C) => boolean;
  canRangedBasic: (ctx: C) => boolean;
  range: (itemId: string | null) => string | null;
  /** 0.8.351 (O-TRAITS): the melee reach a feature gives the weapon (utils/weaponReach.ts); the weapon's own Reach
   *  property counts without it. */
  reach?: (ctx: C) => number | null;
}): WeaponRow[] {
  const keyCount = new Map<string, number>();
  return sources.map(s => {
    const notes = [s.ctx.weaponCategory ?? '', s.ctx.groups.join('/'), (s.ctx.properties ?? []).join(', ')]
      .map(x => x.trim()).filter(Boolean).join(' · ');
    const n = (keyCount.get(s.key) ?? 0) + 1;
    keyCount.set(s.key, n);
    return {
      key: n > 1 ? `${s.key}~${n}` : s.key,
      itemId: s.itemId,
      standIn: !!s.ctx.standIn,
      name: s.name,
      where: s.where,
      melee: deps.isProjectile(s.ctx) ? null : deps.numbers('melee', s.ctx),
      ranged: deps.canRangedBasic(s.ctx) ? deps.numbers('ranged', s.ctx) : null,
      range: deps.range(s.itemId),
      reach: deps.isProjectile(s.ctx) ? null : (deps.reach?.(s.ctx) ?? ((s.ctx.properties ?? []).some(p => p.trim().toLowerCase() === 'reach') ? 2 : null)),
      notes: notes || null,
    };
  });
}
