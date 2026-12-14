/**
 * 0.8.367 (lane L): what a treasure parcel or a rolled treasure puts in a campaign's loot pool — ONE conversion for the
 * campaign Library's planner (components/campaign/TreasureParcels.vue) and the Encounter Builder's Loot Roller
 * (components/prep/LootRoller.vue), which before this kept its own gold piles and could not reach a pool at all.
 *
 * A printed form ("two 100 gp gems + 300 sp + one potion of healing", utils/parcelCoin.ts parseAlternative; the Rules
 * Compendium roll writes its lines the same way) becomes counted pool rows: each coin a row of that coin ("300 sp",
 * splittable coin by coin), gems and art objects a row of how many and what each is worth ("2 gems worth 100 gp each"),
 * and each potion its compendium item (found by `findPotion`; money at its parcel price when the lookup fails).
 */
import { parseAlternative, partValue, UNIT_GP, type ParcelPart, type PotionKind } from './parcelCoin.js';
import type { LootUnit } from './lootPool.js';

/** A pool row to add (firebaseLoot.ts NewLoot, without the import cycle). */
export interface PoolRow {
  kind: 'item' | 'money';
  name: string;
  value: number;
  count?: number | null;
  unit?: LootUnit | null;
  entryId?: string | null;
  internalId?: string | null;
  level?: number | null;
  rarity?: string | null;
  note?: string | null;
  wishOf?: string | null;
}

/** One coin, gem or art part as a counted money row (`value` is what ONE piece is worth). */
export function moneyRowOf(p: Exclude<ParcelPart, { kind: 'potion' }>): PoolRow {
  if (p.kind === 'coin') return { kind: 'money', name: p.unit, unit: p.unit, count: p.n, value: UNIT_GP[p.unit] };
  return { kind: 'money', name: p.kind === 'gem' ? 'gem' : 'art object', unit: p.kind, count: p.n, value: p.each };
}

/** The printed text of a parcel or a rolled line, without the planner's "Treasure 2: " and " (d20 14)". */
export function parcelText(label: string): string {
  return label.replace(/^Treasure \d+: /, '').replace(/ \(d20 \d+\)$/, '').trim();
}

/** The parts of a printed text, or null when it is not one of the printed shapes (then it goes in as one money row). */
export function partsOf(label: string): ParcelPart[] | null {
  return parseAlternative(parcelText(label));
}

/**
 * The pool rows for a parcel or a rolled line. `value` is the whole parcel's worth (used only when the text is not a
 * printed shape). `findPotion` looks a potion up in the compendium (null: it goes in as money at its parcel price).
 */
export async function poolRowsFor(
  label: string,
  value: number,
  findPotion: (kind: PotionKind) => Promise<PoolRow | null>,
): Promise<PoolRow[]> {
  const parts = partsOf(label);
  if (!parts) return [{ kind: 'money', name: parcelText(label).slice(0, 120) || 'Treasure', value: Math.max(0, value) }];
  const out: PoolRow[] = [];
  for (const p of parts) {
    if (p.kind !== 'potion') { out.push(moneyRowOf(p)); continue; }
    const potion = await findPotion(p.potion);
    for (let i = 0; i < p.n; i++) {
      out.push(potion ?? { kind: 'money', name: `potion of ${p.potion}`, value: partValue({ ...p, n: 1 }) });
    }
  }
  return out;
}

const potionCache = new Map<PotionKind, PoolRow | null>();
/** A parcel's potion as its compendium item ("Potion of Healing (heroic tier)"), looked up once; null when not found. */
export async function findPotionRow(kind: PotionKind): Promise<PoolRow | null> {
  if (potionCache.has(kind)) return potionCache.get(kind) ?? null;
  let row: PoolRow | null = null;
  try {
    const { api } = await import('../api/client.js');
    const name = `Potion of ${kind[0].toUpperCase()}${kind.slice(1)}`;
    const found = await api.search(name, { category: 'item', limit: 5 });
    const e = found.items.map(i => i.entry).find(x => x.name.startsWith(`${name} (`) || x.name === name);
    if (e) {
      row = { kind: 'item', name: e.name, entryId: e.id, internalId: e.internalId,
        level: e.level ?? null, rarity: e.rarity ?? null, value: Number(e.goldCost ?? 0) };
    }
  } catch { /* goes in as money at its parcel price */ }
  potionCache.set(kind, row);
  return row;
}
