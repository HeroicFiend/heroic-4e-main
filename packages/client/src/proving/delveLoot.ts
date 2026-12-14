/**
 * 0.8.353 (lane T-LOOT; Nov 6 decision 2 — sMrkz4pD43ACU10q7P00: "How do I give my fighter the Belt of Vigor he
 * found in the strongbox?"). The delve's side of the run's loot list (the engine's is shared/combat/engine/loot.ts).
 *
 *  - What the party has found and the list does not hold yet (`pendingLootSources`): the objective's treasure once it is
 *    used, each cleared room's chest. The host lists each one (`AddLoot`, once per source key) — a record from before
 *    0.8.353 gets its finds listed the first time the host applies anything.
 *  - A find's name → the compendium item (`lootFindFrom`, the builder's own `nameExact` lookup injected), its slot read
 *    the way the Gear step reads it (`inferEquipmentSlot`).
 *  - The rows the room card draws and what each seat may press on them (`lootRows`), and the run's end lines
 *    (`lootSummaryLines`).
 *
 * Pure: no store, no fetch of its own, no import.meta (the unit tests run it bare).
 */
import type { CombatantId, EncounterState, LootFind, LootSource, LootView } from '@heroic4e/shared/combat/types.js';
import type { ProvingBlock } from '@heroic4e/shared/proving/runTypes.js';
import { WEARABLE_LOOT_SLOTS } from '@heroic4e/shared/combat/engine/loot.js';
import { displaySlotLabel, inferEquipmentSlot } from '../composables/equipmentSlot.js';

/** "720 gp in mixed coin" (the chest model's coin line). */
const COIN_LINE = /^(\d[\d,]*)\s*gp\b/i;
/** The potion rooms' line: those potions are already on every belt (GrantItem at the clear), not a find to hand out. */
const POTION_SHARE = /\(one each\)/i;

/** A find as the build lists it. 0.8.353: a build that already knows the compendium item (lane O-GEN2's objective
 *  treasure, a chest) may carry its ids — then no lookup by name is made. */
export interface RawFind {
  name: string; note?: string;
  entryId?: string | null; internalId?: string | null; level?: number | null; magicItemType?: string | null; itemSlot?: string | null;
}

/** What the compendium answers for a name (the builder's `/api/builder/equipment?nameExact=` row). */
export interface CompendiumItemRow {
  id: string; internalId: string; name: string; level?: number | null;
  magicItemType?: string | null; itemSlot?: string | null; category?: string | null;
}

/** The finds the run has made that the engine's list does not hold yet, in the order found. */
export function pendingLootSources(
  pb: Pick<ProvingBlock, 'objective' | 'rooms' | 'engineRooms'> | null | undefined,
  state: Pick<EncounterState, 'loot' | 'objects' | 'history'> | null | undefined,
  objectiveId: string,
): Array<{ source: LootSource; items: RawFind[] }> {
  if (!pb || !state) return [];
  const have = new Set((state.loot ?? []).map(l => l.source.key));
  const out: Array<{ source: LootSource; items: RawFind[] }> = [];
  const cleared = new Set(state.history?.thisEncounter?.roomsCleared ?? []);
  (pb.engineRooms ?? []).forEach((roomId, i) => {
    const rec = pb.rooms?.find(r => r.order === i + 1);
    const key = `room-${i + 1}`;
    if (!rec || !cleared.has(roomId) || have.has(key)) return;
    const items = (rec.loot ?? []).filter(l => !POTION_SHARE.test(l.name));
    if (items.length) out.push({ source: { kind: 'room', key, label: `Room ${i + 1}'s chest` }, items });
  });
  const obj = pb.objective;
  const used = state.objects?.[objectiveId]?.data?.used === true;
  if (obj?.usable && used && !have.has('objective') && obj.treasure?.length) {
    out.push({ source: { kind: 'objective', key: 'objective', label: obj.name }, items: obj.treasure });
  }
  return out;
}

/** One raw find as the engine lists it: coin as gold, an item with its compendium ids and the slot it is worn in. */
export function lootFindFrom(raw: RawFind, row: CompendiumItemRow | null): LootFind {
  const coin = COIN_LINE.exec(raw.name);
  if (coin) return { name: raw.name, gp: Number(coin[1].replace(/,/g, '')) };
  if (!row) return { name: raw.name, ...(raw.note ? { note: raw.note } : {}) };
  const slot = inferEquipmentSlot({ magicItemType: row.magicItemType ?? null, itemSlot: row.itemSlot ?? null, category: row.category ?? null }) ?? null;
  return {
    name: row.name,
    entryId: row.id, internalId: row.internalId,
    ...(row.level != null ? { level: row.level } : {}),
    ...(slot ? { slot } : {}),
    ...(row.magicItemType ? { itemType: row.magicItemType } : {}),
    ...(raw.note ? { note: raw.note } : {}),
  };
}

/** Resolve a raw list (coin needs no lookup; a name that finds nothing stays a name). */
export async function lootFindsFrom(items: RawFind[], lookup: (name: string) => Promise<CompendiumItemRow | null>): Promise<LootFind[]> {
  const out: LootFind[] = [];
  for (const raw of items) {
    if (COIN_LINE.test(raw.name)) { out.push(lootFindFrom(raw, null)); continue; }
    let row: CompendiumItemRow | null = raw.entryId && raw.internalId
      ? { id: raw.entryId, internalId: raw.internalId, name: raw.name, level: raw.level ?? null, magicItemType: raw.magicItemType ?? null, itemSlot: raw.itemSlot ?? null }
      : null;
    if (!row) { try { row = await lookup(raw.name); } catch { row = null; } }
    out.push(lootFindFrom(raw, row));
  }
  return out;
}

/** The slot a found item goes in on this hero, when it is free (a ring takes either ring slot); null = it is not
 *  something the delve puts on, or the slot is taken. `occupied` = the hero's slots in use (its own gear and its worn finds). */
export function freeSlotFor(slot: string | null | undefined, occupied: ReadonlySet<string>): string | null {
  if (!slot || !WEARABLE_LOOT_SLOTS.includes(slot)) return null;
  if (slot === 'ring' || slot === 'ring2') return !occupied.has('ring') ? 'ring' : !occupied.has('ring2') ? 'ring2' : null;
  return occupied.has(slot) ? null : slot;
}

/** Can the delve put this find on at all (a worn slot)? A weapon, an implement, armour or a shield is carried. */
export function isWearableFind(item: Pick<LootView, 'slot' | 'gp'>): boolean {
  return !item.gp && !!item.slot && WEARABLE_LOOT_SLOTS.includes(item.slot);
}

export interface LootHero { id: CombatantId; name: string; mine: boolean }

/** One row of the room card's Loot list, with the buttons this seat may press. */
export interface LootRow {
  id: string;
  name: string;
  /** "Waist · level 2 · the strongbox" */
  detail: string;
  /** "Worn by Core Shield Fighter" / "Carried by …" / "On the list" / "The party's coin" */
  state: string;
  coin: boolean;
  /** Give to: every hero but the holder (any seat of the party may hand a find out). */
  giveTo: LootHero[];
  /** The holder is one of mine and it is carried: Equip (it replaces what the hero wears there when the slot is taken). */
  canEquip: boolean;
  /** The holder is one of mine and it is worn. */
  canTakeOff: boolean;
  /** The holder is one of mine, I own the character, it is a compendium item and not kept yet. */
  canKeep: boolean;
  kept: boolean;
  /** Why Keep on sheet is not offered, when the holder is mine (a name with no compendium entry). */
  keepHint?: string;
  notes?: string[];
}

export function lootRows(
  loot: readonly LootView[] | null | undefined,
  heroes: readonly LootHero[],
  opts: { exploring: boolean; ended: boolean },
): LootRow[] {
  const name = (id: CombatantId | null) => heroes.find(h => h.id === id)?.name ?? 'a hero';
  return (loot ?? []).map(l => {
    const coin = !!l.gp;
    const holder = l.heldBy ? heroes.find(h => h.id === l.heldBy) ?? null : null;
    const mine = !!holder?.mine;
    const kept = !!l.heldBy && l.keptBy.includes(l.heldBy);
    const slotWord = l.equippedSlot ?? l.slot;
    const detail = [slotWord ? displaySlotLabel(slotWord) : l.itemType ?? null, l.level != null ? `level ${l.level}` : null, l.source.label]
      .filter(Boolean).join(' · ');
    const state = coin ? 'The party\'s coin'
      : l.heldBy ? `${l.equipped ? 'Worn' : 'Carried'} by ${name(l.heldBy)}${kept ? ' · kept on the sheet' : ''}`
      : 'On the list — nobody has it yet';
    return {
      id: l.id, name: l.name, detail, state, coin,
      giveTo: !coin && opts.exploring ? heroes.filter(h => h.id !== l.heldBy) : [],
      canEquip: mine && opts.exploring && !l.equipped && isWearableFind(l),
      canTakeOff: mine && opts.exploring && l.equipped,
      canKeep: mine && !coin && !kept && !!l.entryId,
      kept,
      ...(mine && !coin && !l.entryId ? { keepHint: 'Not a compendium item — write it on your sheet by hand.' } : {}),
      ...(l.notes?.length ? { notes: l.notes } : {}),
    };
  });
}

/** The run's end: what was found and what was kept (the summary lists both). */
export function lootSummaryLines(loot: readonly LootView[] | null | undefined, nameOf: (id: CombatantId) => string): string[] {
  const list = loot ?? [];
  if (!list.length) return [];
  const found = list.map(l => l.name);
  const kept = list.filter(l => l.heldBy && l.keptBy.includes(l.heldBy)).map(l => `${l.name} (${nameOf(l.heldBy!)})`);
  return [
    `Found: ${found.join(', ')}.`,
    kept.length ? `Kept on a sheet: ${kept.join(', ')}.` : 'Kept on a sheet: nothing yet — a hero holding an item can still press Keep on sheet.',
  ];
}

/** The note the kept item carries on the character ("Found in Proving Grounds run kQl3… on 6 Nov 2026"). */
export function foundNoteFor(runId: string, when: Date): string {
  const d = when.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
  return `Found in Proving Grounds run ${runId.slice(0, 8)} on ${d}`;
}

/** The key that makes a keep idempotent on the character (a second press adds nothing). */
export function foundKeyFor(runId: string, lootId: string, heroId: string): string {
  return `proving:${runId}:${lootId}:${heroId}`;
}
