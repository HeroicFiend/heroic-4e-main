/**
 * The sheet's inventory: sections, containers, weight, order, and the items a
 * player writes in by hand (sSclOPFjd44LMUl2oEyb — "equipment
 * looks more like a list of items": custom items, filters and sorting,
 * sections, the order of items, containers, and what the coins weigh).
 *
 * Pure: the page hands in its rows and the saved layout, this returns what to
 * draw. The layout lives in its own payload field (store.inventoryLayout) —
 * the equipment rows every math, export and table path reads are never
 * touched by it, and a custom item is never an equipment row.
 */

export type InventorySection = 'weapons' | 'armor' | 'implements' | 'magic' | 'consumables' | 'gear' | 'custom';

export const SECTION_ORDER: InventorySection[] = ['weapons', 'armor', 'implements', 'magic', 'consumables', 'gear', 'custom'];

export const SECTION_LABELS: Record<InventorySection, string> = {
  weapons: 'Weapons',
  armor: 'Armor and shields',
  implements: 'Implements',
  magic: 'Magic items',
  consumables: 'Consumables',
  gear: 'Gear',
  custom: 'Your own items',
};

/** An item the player wrote in: loot for the story, a letter, a trophy. */
export interface CustomItem {
  id: string;
  name: string;
  quantity: number;
  /** Pounds for ONE of it; absent = not counted. */
  weight?: number;
  note?: string;
  /** Holds other items (a chest in the wagon, a sack of loot). */
  container?: boolean;
}

export interface InventoryLayout {
  custom: CustomItem[];
  /** Row id → the container row id it sits in. */
  placement: Record<string, string>;
  /** Row ids in the player's own order; rows not listed follow, as they come. */
  order: string[];
}

export const emptyLayout = (): InventoryLayout => ({ custom: [], placement: {}, order: [] });

/** A saved layout, read defensively: anything malformed is dropped, never thrown. */
export function normalizeLayout(raw: unknown): InventoryLayout {
  const out = emptyLayout();
  if (!raw || typeof raw !== 'object') return out;
  const r = raw as Record<string, unknown>;
  if (Array.isArray(r.custom)) {
    for (const c of r.custom) {
      if (!c || typeof c !== 'object') continue;
      const x = c as Record<string, unknown>;
      const id = typeof x.id === 'string' ? x.id : '';
      const name = typeof x.name === 'string' ? x.name.trim() : '';
      if (!id || !name) continue;
      const q = Math.trunc(Number(x.quantity));
      const w = Number(x.weight);
      out.custom.push({
        id, name,
        quantity: Number.isFinite(q) && q > 0 ? Math.min(q, 9999) : 1,
        ...(Number.isFinite(w) && w > 0 ? { weight: w } : {}),
        ...(typeof x.note === 'string' && x.note.trim() ? { note: x.note.trim() } : {}),
        ...(x.container === true ? { container: true } : {}),
      });
    }
  }
  if (r.placement && typeof r.placement === 'object') {
    for (const [k, v] of Object.entries(r.placement as Record<string, unknown>)) {
      if (typeof v === 'string' && v && k !== v) out.placement[k] = v;
    }
  }
  if (Array.isArray(r.order)) out.order = r.order.filter((x): x is string => typeof x === 'string');
  return out;
}

/** The layout as it is saved: no `undefined` anywhere (Firestore rejects it). */
export function serializeLayout(l: InventoryLayout): InventoryLayout {
  return normalizeLayout(JSON.parse(JSON.stringify(l)));
}

/** One row the inventory draws — an equipment row or a custom item. */
export interface InventoryRow {
  id: string;
  name: string;
  quantity: number;
  /** Pounds for one; null = unknown / not printed. */
  unitWeight: number | null;
  /** Gold for one (bought price); null = none. */
  unitValue: number | null;
  section: InventorySection;
  equipped: boolean;
  custom: boolean;
  container: boolean;
  /** A container whose contents weigh nothing (a bag of holding). */
  weightless: boolean;
}

/** What an equipment row says about itself — enough to file it. */
export interface RowFacts {
  name: string;
  weaponGroup?: string | null;
  armorType?: string | null;
  armorBonus?: number | null;
  shieldBonus?: number | null;
  implementGroup?: string | null;
  magicItemType?: string | null;
  equippedSlot?: string | null;
  internalId?: string | null;
  enchanted?: boolean;
}

const CONSUMABLE_TYPES = /^(potion|elixir|alchemical|alchemical item|poison|reagent|ammunition|ammo|consumable|whetstone)$/i;
const CONSUMABLE_NAMES = /\b(ration|journeybread|arrows?|bolts?|bullets?|sling stones?|darts?|torch(?:es)?|sunrods?|candles?|oil|potion|elixir|antidote|tincture|salve|ritual components?|residuum|alchemical|trail rations?|flask)\b/i;
const IMPLEMENT_TYPES = /^(orb|rod|staff|tome|totem|wand|holy symbol|ki focus|instrument|implement)$/i;

export function sectionOf(r: RowFacts): InventorySection {
  const type = (r.magicItemType ?? '').trim();
  const slot = (r.equippedSlot ?? '').trim();
  if (CONSUMABLE_TYPES.test(type) || (!r.weaponGroup && !r.armorType && CONSUMABLE_NAMES.test(r.name))) return 'consumables';
  if (r.armorType || r.armorBonus || r.shieldBonus || slot === 'armor' || slot === 'shield' || /^(armor|shield)$/i.test(type)) return 'armor';
  if (r.implementGroup || IMPLEMENT_TYPES.test(type) || slot === 'implement' || /SUPERIOR_IMPLEMENT/.test(r.internalId ?? '')) return 'implements';
  if (r.weaponGroup || /^weapon$/i.test(type) || slot === 'mainHand' || slot === 'offHand') return 'weapons';
  if (type || r.enchanted) return 'magic';
  return 'gear';
}

const CONTAINER_NAME = /\b(backpack|pack|pouch|sack|bag|chest|haversack|quiver|case|satchel|trunk|box|scroll case|map case|coffer|purse|bandolier|saddlebags?)\b/i;
const EXTRADIMENSIONAL = /\b(of holding|haversack|portable hole|of accessibility|quiver of ehlonna|everfull)\b/i;

/** A row that holds things: a backpack, a belt pouch, a bag of holding. Kits
 *  are bundles of gear, not a container of their own. */
export function isContainerName(name: string): boolean {
  if (/\bkit\b/i.test(name)) return false;
  return CONTAINER_NAME.test(name) || EXTRADIMENSIONAL.test(name);
}

/** Its contents add nothing to what you carry (a bag of holding always weighs
 *  what it weighs, full or empty). */
export function isWeightlessContainer(name: string): boolean {
  return EXTRADIMENSIONAL.test(name);
}

/** "2 lb.", "1/2 lb", "0.5", "1-1/2 lb." → pounds; "—", "", "varies" → null. */
export function parseWeight(text: string | number | null | undefined): number | null {
  if (typeof text === 'number') return Number.isFinite(text) && text >= 0 ? text : null;
  const t = String(text ?? '').trim().toLowerCase();
  if (!t) return null;
  const mixed = /^(\d+)\s*[- ]\s*(\d+)\s*\/\s*(\d+)/.exec(t);
  if (mixed) return parseInt(mixed[1], 10) + parseInt(mixed[2], 10) / parseInt(mixed[3], 10);
  const frac = /^(\d+)\s*\/\s*(\d+)/.exec(t);
  if (frac) return parseInt(frac[1], 10) / parseInt(frac[2], 10);
  const num = /^(\d+(?:\.\d+)?)/.exec(t);
  return num ? parseFloat(num[1]) : null;
}

/** An equipment row as the builder store keeps it — enough to file, weigh and price it. */
export interface StoredRowFacts {
  id: string;
  name: string;
  quantity?: number;
  goldCost?: number | null;
  enchantment?: { goldCost?: number | null } | null;
  augment?: { goldCost?: number | null } | null;
  weaponGroup?: string | null;
  armorType?: string | null;
  armorBonus?: number | null;
  shieldBonus?: number | null;
  implementGroup?: string | null;
  magicItemType?: string | null;
  equippedSlot?: string | null;
  internalId?: string | null;
}

/**
 * The rows the inventory draws: every equipment row, under the name the sheet
 * shows it by and weighed from its printed Weight, then the player's own items.
 * One builder for every layout that draws the inventory (Digital, Classic,
 * Dense, and the print sheet, 0.8.327).
 */
export function inventoryRows(
  equipment: readonly StoredRowFacts[],
  custom: readonly CustomItem[],
  look: { shownName?: (id: string) => string | undefined; weightOf: (id: string) => string | number | null | undefined },
): InventoryRow[] {
  const out: InventoryRow[] = [];
  for (const e of equipment) {
    const value = (e.goldCost ?? 0) + (e.enchantment?.goldCost ?? 0) + (e.augment?.goldCost ?? 0);
    out.push({
      id: e.id,
      name: look.shownName?.(e.id) ?? e.name,
      quantity: e.quantity ?? 1,
      unitWeight: parseWeight(look.weightOf(e.id)),
      unitValue: value || null,
      section: sectionOf({
        name: e.name, weaponGroup: e.weaponGroup, armorType: e.armorType, armorBonus: e.armorBonus,
        shieldBonus: e.shieldBonus, implementGroup: e.implementGroup, magicItemType: e.magicItemType,
        equippedSlot: e.equippedSlot, internalId: e.internalId, enchanted: !!e.enchantment,
      }),
      equipped: !!e.equippedSlot,
      custom: false,
      container: isContainerName(e.name),
      weightless: isWeightlessContainer(e.name),
    });
  }
  for (const c of custom) {
    out.push({
      id: c.id, name: c.name, quantity: c.quantity, unitWeight: c.weight ?? null, unitValue: null,
      section: 'custom', equipped: false, custom: true,
      container: !!c.container || isContainerName(c.name), weightless: isWeightlessContainer(c.name),
    });
  }
  return out;
}

/** The layout holds something of the player's own: an item written in, a
 *  container in use, or their order. */
export function hasOwnLayout(l: InventoryLayout): boolean {
  return l.custom.length > 0 || Object.keys(l.placement).length > 0 || l.order.length > 0;
}

/** Coins weigh fifty to the pound; "an astral diamond weighs one-tenth as much as a coin (500 astral diamonds to the
 *  pound)" (Rules Compendium p.263, "Coins and Other Currency" — read from the compendium 2026-11-03). 0.8.349: the
 *  diamonds used to weigh nothing. */
export function coinWeight(purse: { gp?: number; sp?: number; cp?: number; pp?: number; ad?: number }): number {
  const coins = Math.max(0, purse.gp ?? 0) + Math.max(0, purse.sp ?? 0) + Math.max(0, purse.cp ?? 0) + Math.max(0, purse.pp ?? 0);
  return coins / 50 + Math.max(0, purse.ad ?? 0) / 500;
}

/**
 * What the sheet's purse weighs: the coins CARRIED, at the book's rate — every coin (copper, silver, gold, platinum)
 * fifty to the pound, astral diamonds 500 to the pound (`coinWeight`).
 *
 * 0.8.351 (B-RULES2, decision 12 — RAW): 0.8.349 weighed the gold pool as if it were platinum in whole hundreds
 * (a user's "gold is insanely heavy"); that was a reading, not a rule, and is reverted. The relief is the STASH
 * instead: coins put in the stash (utils/coinLedger, `stash` entries) are not in the purse, so they weigh nothing
 * here. `purse` is `store.purse` — its gp/sp/cp/pp/ad are the carried coins only.
 */
export function purseWeight(purse: { gp?: number; sp?: number; cp?: number; pp?: number; ad?: number }): number {
  return coinWeight(purse);
}

/** Player's Handbook, carrying capacity: normal load Str × 10, heavy load Str × 20, drag Str × 50. */
export function carryingCapacity(strength: number): { normal: number; heavy: number; drag: number } {
  const s = Math.max(0, Math.trunc(strength) || 0);
  return { normal: s * 10, heavy: s * 20, drag: s * 50 };
}

export type InventorySort = 'yours' | 'name' | 'weight' | 'value';

export interface InventoryEntry { row: InventoryRow; children: InventoryRow[] }
export interface InventoryGroup { section: InventorySection; label: string; entries: InventoryEntry[]; weight: number }

export interface InventoryView {
  groups: InventoryGroup[];
  /** Everything carried, in pounds: rows, contents of ordinary containers, coins. */
  carried: number;
  /** Rows in a container that holds its contents weightless. */
  weightlessHeld: number;
}

const rowWeight = (r: InventoryRow): number => (r.unitWeight ?? 0) * Math.max(1, r.quantity);

/**
 * File the rows into sections (or one list), put contents under their
 * container, apply the search and the section filter, and sort.
 *
 * A contained row shows under its container, never in its own section; a row
 * whose container is gone, or is itself contained, or is not a container, is
 * loose again. A search keeps a container that holds a match.
 */
export function buildInventory(
  rows: InventoryRow[],
  layout: InventoryLayout,
  opts: { sort?: InventorySort; search?: string; sections?: InventorySection[] | null; grouped?: boolean; coinPounds?: number } = {},
): InventoryView {
  const byId = new Map(rows.map(r => [r.id, r]));
  const parentOf = (id: string): string | null => {
    const p = layout.placement[id];
    if (!p || p === id) return null;
    const holder = byId.get(p);
    if (!holder || !holder.container) return null;
    if (layout.placement[p] && byId.get(layout.placement[p])?.container) return null; // one level of nesting
    return p;
  };
  const orderIdx = new Map(layout.order.map((id, i) => [id, i]));
  const cmp = (a: InventoryRow, b: InventoryRow): number => {
    switch (opts.sort ?? 'yours') {
      case 'name': return a.name.localeCompare(b.name);
      case 'weight': return rowWeight(b) - rowWeight(a) || a.name.localeCompare(b.name);
      case 'value': return ((b.unitValue ?? 0) * b.quantity) - ((a.unitValue ?? 0) * a.quantity) || a.name.localeCompare(b.name);
      default: {
        const ia = orderIdx.get(a.id) ?? Number.MAX_SAFE_INTEGER;
        const ib = orderIdx.get(b.id) ?? Number.MAX_SAFE_INTEGER;
        return ia - ib || rows.indexOf(a) - rows.indexOf(b);
      }
    }
  };

  const children = new Map<string, InventoryRow[]>();
  const loose: InventoryRow[] = [];
  for (const r of rows) {
    const p = parentOf(r.id);
    if (p) (children.get(p) ?? children.set(p, []).get(p)!).push(r);
    else loose.push(r);
  }

  // Weight: loose rows, plus the contents of every ordinary container.
  let carried = opts.coinPounds ?? 0;
  let weightlessHeld = 0;
  for (const r of loose) {
    carried += rowWeight(r);
    for (const c of children.get(r.id) ?? []) {
      if (r.weightless) weightlessHeld += rowWeight(c);
      else carried += rowWeight(c);
    }
  }

  const q = (opts.search ?? '').trim().toLowerCase();
  const hit = (r: InventoryRow): boolean => !q || r.name.toLowerCase().includes(q);
  const wanted = opts.sections && opts.sections.length ? new Set(opts.sections) : null;

  const entries: Array<InventoryEntry & { section: InventorySection }> = [];
  for (const r of loose) {
    const kids = (children.get(r.id) ?? []).slice().sort(cmp);
    const shownKids = q ? kids.filter(hit) : kids;
    if (!hit(r) && shownKids.length === 0) continue;
    if (wanted && !wanted.has(r.section) && !shownKids.some(k => wanted.has(k.section))) continue;
    entries.push({ row: r, children: hit(r) ? kids : shownKids, section: r.section });
  }
  entries.sort((a, b) => cmp(a.row, b.row));

  const weigh = (e: InventoryEntry): number => rowWeight(e.row) + (e.row.weightless ? 0 : e.children.reduce((s, c) => s + rowWeight(c), 0));
  if (opts.grouped === false) {
    return { groups: [{ section: 'gear', label: 'Everything', entries, weight: entries.reduce((s, e) => s + weigh(e), 0) }], carried, weightlessHeld };
  }
  const groups: InventoryGroup[] = [];
  for (const section of SECTION_ORDER) {
    const inSection = entries.filter(e => e.section === section);
    if (!inSection.length) continue;
    groups.push({ section, label: SECTION_LABELS[section], entries: inSection, weight: inSection.reduce((s, e) => s + weigh(e), 0) });
  }
  return { groups, carried, weightlessHeld };
}

/** The player's order after moving `id` one place up (-1) or down (+1) among `visibleIds` (the list as drawn). */
export function moveInOrder(order: string[], visibleIds: string[], id: string, dir: -1 | 1): string[] {
  const seq = [...visibleIds];
  const i = seq.indexOf(id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= seq.length) return order;
  [seq[i], seq[j]] = [seq[j], seq[i]];
  // The moved rows lead; everything else keeps its saved place behind them.
  const rest = order.filter(x => !seq.includes(x));
  return [...seq, ...rest];
}

/** Pounds as the sheet prints them: "12 lb", "0.5 lb", "1.25 lb". */
export function formatPounds(n: number): string {
  const r = Math.round(n * 100) / 100;
  return `${Number.isInteger(r) ? r : r.toString()} lb`;
}

// ── The inventory's view prefs (0.8.348, P-PRINT) ─────────────────────────────
// The Sections toggle and the sort on the Digital / Classic / Dense inventory were
// component state, so a reload (and the print page, which never sees the controls)
// always came back sectioned in the player's order. They are a per-browser view
// preference like the MM3 block's layout (heroic4e_mm3_layout) — not character
// data — so they live in localStorage and the print sheet reads the same key.

export const INVENTORY_PREFS_KEY = 'heroic4e_inventory_view';

export interface InventoryPrefs { grouped: boolean; sort: InventorySort }

const SORT_IDS: InventorySort[] = ['yours', 'name', 'weight', 'value'];

type PrefStore = Pick<Storage, 'getItem' | 'setItem'>;
const defaultStore = (): PrefStore | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};

/** The saved prefs; anything missing or malformed falls back to sectioned, the player's order. */
export function readInventoryPrefs(storage: PrefStore | null = defaultStore()): InventoryPrefs {
  const out: InventoryPrefs = { grouped: true, sort: 'yours' };
  try {
    const raw = storage?.getItem(INVENTORY_PREFS_KEY);
    if (!raw) return out;
    const saved = JSON.parse(raw) as Partial<InventoryPrefs> | null;
    if (saved && typeof saved.grouped === 'boolean') out.grouped = saved.grouped;
    if (saved && SORT_IDS.includes(saved.sort as InventorySort)) out.sort = saved.sort as InventorySort;
  } catch { /* private mode / bad JSON: defaults */ }
  return out;
}

export function writeInventoryPrefs(prefs: InventoryPrefs, storage: PrefStore | null = defaultStore()): void {
  try { storage?.setItem(INVENTORY_PREFS_KEY, JSON.stringify({ grouped: prefs.grouped, sort: prefs.sort })); } catch { /* ignore */ }
}
