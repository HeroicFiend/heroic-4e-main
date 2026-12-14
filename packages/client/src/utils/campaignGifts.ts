/**
 * 0.8.349 (NdH8swQOtLS0NNu8FLss): campaign gifts — the DM hands one homebrew item to one player's character.
 *
 * The gift document (campaigns/{id}/gifts/{giftId}, `CampaignGift` in shared types) carries the item's display fields
 * and the converted entries the character's homebrew snapshot keeps for it, so the recipient never needs to read the
 * pack (a DM-only item, or a private pack). Accepting is the recipient's own write to their character: the item lands
 * in the inventory CARRIED (the player equips it from the Gear step like anything else they own) and its entries go
 * into `payload.homebrewSnapshot`, the 0.8.342 path the builder, the sheet, the table and the delve already read a
 * homebrew item from.
 *
 * Store-free: the accept reducer and the row builder are what the unit tests exercise; composables/useGiftInbox.ts
 * does the reads and writes.
 */
import type { AcceptedGiftRecord, CampaignGift } from '@heroic4e/shared';
import { buildPropertyEffects } from '@heroic4e/shared/rules/itemProperties.js';

/** The numbers a homebrew item's editor fields give the equipment math — the same reading as the Gear step's add. */
export function homebrewItemDetail(fields: Record<string, string> | null | undefined, goldCost: number | null | undefined) {
  const f = fields ?? {};
  const num = (v: unknown) => {
    const n = parseInt(String(v ?? ''), 10);
    return Number.isFinite(n) ? n : undefined;
  };
  return {
    enhancement: num(f['Enhancement Bonus']),
    armorBonus: num(f['Armor Bonus']),
    checkPenalty: num(f['Check']),
    speedPenalty: num(f['Speed']),
    weaponGroup: f['Weapon Group'] || undefined,
    handsRequired: f['Hands Required'] || undefined,
    goldCost: goldCost ?? undefined,
    property: f['Property'] || f['Properties'] || undefined,
  };
}

type Row = Record<string, unknown> & { id: string; internalId: string; name: string };

/** An id no row holds yet ("<id>#2" for a second copy). */
export function freeRowId(candidate: string, rows: ReadonlyArray<{ id?: unknown }>): string {
  const taken = new Set(rows.map(r => String(r.id ?? '')));
  if (!taken.has(candidate)) return candidate;
  const stem = candidate.split('#')[0];
  for (let n = 2; ; n++) if (!taken.has(`${stem}#${n}`)) return `${stem}#${n}`;
}

function stripUndefined<T extends Record<string, unknown>>(o: T): T {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;
}

/**
 * The inventory row an accepted gift adds: carried (no slot), taken free (outside the gold budget), stamped with the
 * gift's id so a second accept of the same gift adds nothing. An item printed on a compendium base (its "Weapon Base"
 * field) is that base with the gift as its enchantment, as the Gear step builds it, when the base resolved (`base`);
 * otherwise the homebrew item stands on its own.
 */
export function giftInventoryRow(
  gift: Pick<CampaignGift, 'itemRef' | 'itemName' | 'itemFields'> & { id: string },
  rows: ReadonlyArray<{ id?: unknown }>,
  base?: { row: { id?: string; internalId: string; name: string; magicItemType?: string | null }; detail: Record<string, unknown> } | null,
): Row {
  const f = gift.itemFields;
  const detail = homebrewItemDetail(f.fields, f.goldCost);
  const rootId = gift.itemRef.rootId;
  if (base) {
    const fx = buildPropertyEffects(detail.property, { enhancement: detail.enhancement });
    const d = base.detail as Record<string, any>;
    const baseFx = buildPropertyEffects(d.property, { rawRules: d.rawRules, enhancement: d.enhancement });
    return stripUndefined({
      id: freeRowId(String(base.row.id ?? base.row.internalId), rows),
      internalId: base.row.internalId,
      name: base.row.name,
      magicItemType: base.row.magicItemType || undefined,
      weaponCategory: d.weaponCategory, weaponGroup: d.weaponGroup, weaponProperties: d.weaponProperties,
      handsRequired: d.handsRequired, armorType: d.armorType, armorCategory: d.armorCategory,
      armorBonus: d.armorBonus, shieldBonus: d.shieldBonus,
      checkPenalty: d.checkPenalty ?? undefined, speedPenalty: d.speedPenalty ?? undefined,
      implementGroup: d.implementGroup, rawRules: d.rawRules ?? undefined,
      isDoubleWeapon: d.isDoubleWeapon ?? undefined,
      acquiredFree: true,
      giftId: gift.id,
      ...(baseFx.length ? { propertyEffects: baseFx } : {}),
      enchantment: stripUndefined({
        id: rootId, internalId: rootId, name: gift.itemName,
        enhancement: detail.enhancement,
        goldCost: f.goldCost ?? undefined,
        acquiredFree: true,
        ...(fx.length ? { propertyEffects: fx } : {}),
      }),
    }) as Row;
  }
  const fx = buildPropertyEffects(detail.property, { enhancement: detail.enhancement });
  // 0.8.351 (H-GIFT2): a compendium item (given from the table's item browser) is a plain compendium row — the
  // builder's equipment healing fills in its details from the compendium on the next load.
  if (isCompendiumGift(gift)) {
    // The row is keyed by the entry's UUID (itemRef.entryId), as the Gear step's pickers key theirs — the equipment
    // details service answers to UUIDs — with the ID_… internal id beside it.
    return stripUndefined({
      id: freeRowId(gift.itemRef.entryId || rootId, rows),
      internalId: rootId,
      name: gift.itemName,
      magicItemType: f.magicItemType || undefined,
      ...(f.itemSlot ? { itemSlot: f.itemSlot } : {}),
      goldCost: f.goldCost ?? undefined,
      acquiredFree: true,
      giftId: gift.id,
    }) as Row;
  }
  return stripUndefined({
    id: freeRowId(rootId, rows),
    internalId: rootId,
    name: gift.itemName,
    magicItemType: f.magicItemType || undefined,
    ...(f.itemSlot ? { itemSlot: f.itemSlot } : {}),
    weaponGroup: detail.weaponGroup,
    handsRequired: detail.handsRequired,
    armorBonus: detail.armorBonus,
    checkPenalty: detail.checkPenalty,
    speedPenalty: detail.speedPenalty,
    enhancement: detail.enhancement,
    goldCost: f.goldCost ?? undefined,
    acquiredFree: true,
    giftId: gift.id,
    ...(fx.length ? { propertyEffects: fx } : {}),
  }) as Row;
}

/** 0.8.351 (H-GIFT2): a gift of a compendium item (no pack; the compendium serves its rules). */
export function isCompendiumGift(gift: Pick<CampaignGift, 'itemRef'>): boolean {
  return !gift.itemRef.packId;
}

/** True when the payload already carries this gift's row (the accept is idempotent). */
export function payloadHoldsGift(payload: Record<string, unknown>, giftId: string): boolean {
  const rows = Array.isArray(payload.selectedEquipment) ? payload.selectedEquipment as Array<Record<string, unknown>> : [];
  return rows.some(r => r && r.giftId === giftId);
}

/**
 * The accept reducer: the character's payload with the gift's row in the inventory and the gift's entries in the
 * homebrew snapshot (deduplicated by internal id — a copy the save already holds stands, so an item the character
 * also uses from the live pack keeps its fresher body). Returns the payload unchanged when it already holds the gift.
 */
export function acceptGiftIntoPayload(
  payload: Record<string, unknown>,
  gift: Pick<CampaignGift, 'itemRef' | 'itemName' | 'itemFields' | 'itemSnapshot'> & { id: string },
  row: Row,
  now: number = Date.now(),
): Record<string, unknown> {
  const ledger = Array.isArray(payload.giftsApplied) ? (payload.giftsApplied as unknown[]).filter((x): x is string => typeof x === 'string') : [];
  if (payloadHoldsGift(payload, gift.id)) {
    // The row is there; make sure the ledger says so too (a row added before 0.8.351 carried no ledger).
    return ledger.includes(gift.id) ? payload : { ...payload, giftsApplied: [...ledger, gift.id] };
  }
  const rows = Array.isArray(payload.selectedEquipment) ? payload.selectedEquipment as unknown[] : [];
  const giftsApplied = ledger.includes(gift.id) ? ledger : [...ledger, gift.id];
  if (isCompendiumGift(gift)) return { ...payload, selectedEquipment: [...rows, row], giftsApplied };
  const snap = (payload.homebrewSnapshot && typeof payload.homebrewSnapshot === 'object'
    ? payload.homebrewSnapshot : {}) as { entries?: unknown[]; packs?: Array<{ id: string; name: string }>; snapshotAt?: number };
  const entries = Array.isArray(snap.entries) ? [...snap.entries] : [];
  const have = new Set(entries.map(e => (e as { internalId?: unknown })?.internalId).filter((x): x is string => typeof x === 'string'));
  for (const e of gift.itemSnapshot.entries ?? []) {
    const id = (e as { internalId?: unknown })?.internalId;
    if (typeof id !== 'string' || have.has(id)) continue;
    have.add(id);
    entries.push(e);
  }
  const packs = Array.isArray(snap.packs) ? [...snap.packs] : [];
  if (!packs.some(p => p.id === gift.itemRef.packId)) {
    packs.push({ id: gift.itemRef.packId, name: gift.itemSnapshot.packName || 'Homebrew' });
  }
  return {
    ...payload,
    selectedEquipment: [...rows, row],
    giftsApplied,
    homebrewSnapshot: {
      ...snap,
      entries,
      packs,
      // A save made before the gift keeps its own stamp (the "pack updated since" check compares against it).
      snapshotAt: typeof snap.snapshotAt === 'number' ? snap.snapshotAt : now,
    },
  };
}

/** A gift's entries carry no `undefined` (Firestore refuses it anywhere in a document). */
export function firestoreSafe<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

/** 0.8.351 (H-GIFT2): the copy of a gift the character document keeps once it is accepted (`acceptedGifts[giftId]`). */
export function acceptedGiftRecord(
  gift: Pick<CampaignGift, 'itemRef' | 'itemName' | 'itemFields' | 'itemSnapshot'> & { campaignId: string },
  now: number = Date.now(),
): AcceptedGiftRecord {
  return {
    campaignId: gift.campaignId,
    itemRef: gift.itemRef,
    itemName: gift.itemName,
    itemFields: gift.itemFields,
    itemSnapshot: gift.itemSnapshot,
    acceptedAt: now,
  };
}

/**
 * 0.8.351 (H-GIFT2): which accepted gifts a payload has not seen. `reapply`: in the character's `acceptedGifts` but
 * neither in the payload's `giftsApplied` ledger nor in its rows — another open tab saved an older payload over the
 * accept, so the builder adds the item again. `ledgerOnly`: the row is there but the ledger lacks it (written before
 * the ledger existed) — only the ledger needs the id. A gift in the ledger whose row is gone was removed by the player
 * and stays removed.
 */
export function giftsToReapply(
  acceptedGifts: Record<string, AcceptedGiftRecord> | null | undefined,
  payload: Record<string, unknown>,
): { reapply: Array<{ id: string; record: AcceptedGiftRecord }>; ledgerOnly: string[] } {
  const out = { reapply: [] as Array<{ id: string; record: AcceptedGiftRecord }>, ledgerOnly: [] as string[] };
  if (!acceptedGifts || typeof acceptedGifts !== 'object') return out;
  const ledger = new Set(Array.isArray(payload.giftsApplied) ? (payload.giftsApplied as unknown[]).filter((x): x is string => typeof x === 'string') : []);
  const ids = Object.keys(acceptedGifts).sort((a, b) => (acceptedGifts[a]?.acceptedAt ?? 0) - (acceptedGifts[b]?.acceptedAt ?? 0));
  for (const id of ids) {
    const record = acceptedGifts[id];
    if (!record || ledger.has(id)) continue;
    if (payloadHoldsGift(payload, id)) out.ledgerOnly.push(id);
    else out.reapply.push({ id, record });
  }
  return out;
}
