/**
 * 0.8.349 (NdH8swQOtLS0NNu8FLss — "gift players with an item they cannot see … GM gives item > they can now
 * see it in builder and on their sheet"): the signed-in player's gift inbox, and the homebrew visibility context.
 *
 * One singleton per page load, started from App.vue once auth is ready:
 *  - reads the viewer's campaigns (and, where they are not the owner, their member row for the co-DM role);
 *  - watches each campaign's gifts addressed to them (the query the recipient's read rule allows) — a new offer
 *    toasts, the campaign dashboard and the builder list the open ones;
 *  - fills homebrewVisibilityContext (composables/homebrewVisibilityState.ts) from the campaigns' roles and reveal
 *    settings and the gifts the viewer accepted, so the item browsers show what this viewer may see.
 *
 * Accepting is the recipient's own write to their own character (utils/campaignGifts.ts for the reducer): the
 * builder's store when it holds that character, else a field-level update of the character document. The gift's
 * status flips after the character write lands; a second accept of the same gift adds nothing (the row carries the
 * gift id).
 *
 * 0.8.367 (lane L): COIN AWARDS ride the same documents (`kind: 'coins'`, utils/coinAwards.ts) — a share of a loot
 * sale, a handed-out money row, parcel coin or treasury. Accepting one is the owner's own write of one entry in the
 * character's coin ledger (the sheet's purse) carrying the award's id, so a second accept adds nothing.
 */
import { ref, computed, watch } from 'vue';
import type { AcceptedGiftRecord, FirestoreCampaign, FirestoreCampaignGift } from '@heroic4e/shared';
import { useAuthStore } from '../stores/auth.js';
import { useToast } from './useToast.js';
import { visibilityContextFrom, type VisibilityCampaign } from '../utils/homebrewVisibility.js';
import { setHomebrewVisibilityContext, markHomebrewVisibilityReady } from './homebrewVisibilityState.js';
import { acceptGiftIntoPayload, acceptedGiftRecord, giftInventoryRow, giftsToReapply, firestoreSafe, isCompendiumGift } from '../utils/campaignGifts.js';
import { homebrewLoadVersion } from './useBuilderHomebrew.js';
import {
  isCoinGift, acceptCoinsIntoPayload, coinsToReapply, cleanCoins, awardNote,
  type AnyGift, type AcceptedCoinsRecord,
} from '../utils/coinAwards.js';
import type { CoinDelta } from '../utils/coinLedger.js';

const campaigns = ref<VisibilityCampaign[]>([]);
const campaignNames = ref<Map<string, string>>(new Map());
const giftsByCampaign = ref<Map<string, AnyGift[]>>(new Map());
/** 0.8.367 (lane L): homebrew items this viewer claimed from a loot pool — revealed like an accepted gift's. */
const claimedEntryIds = ref<Set<string>>(new Set());
let unsubs: Array<() => void> = [];
let startedFor: string | null = null;
let starting: Promise<void> | null = null;
/** Offers already toasted this page load (a watcher's first snapshot toasts once in total). */
const toasted = new Set<string>();
/** 0.8.351 (H-GIFT2): each gift's last seen status, to notice an offer accepted in ANOTHER tab. */
const lastStatus = new Map<string, string>();

const allGifts = computed(() => [...giftsByCampaign.value.values()].flat());
const openGifts = computed(() => allGifts.value.filter(g => g.status === 'offered')
  .sort((a, b) => ((b.createdAt as { seconds?: number } | null)?.seconds ?? 0) - ((a.createdAt as { seconds?: number } | null)?.seconds ?? 0)));

function openCampaign(campaignId: string) {
  return {
    label: 'Open',
    handler: () => { void import('../router/index.js').then(m => m.default.push(`/campaign/${campaignId}`)); },
  };
}

function rebuildContext(uid: string | null): void {
  const gifted = allGifts.value.filter(g => g.status === 'accepted' && !isCoinGift(g) && g.itemRef?.rootId).map(g => g.itemRef.rootId);
  setHomebrewVisibilityContext(visibilityContextFrom(uid, campaigns.value, [...gifted, ...claimedEntryIds.value]));
  // Pickers re-merge on this (they watch it alongside the homebrew toggle).
  homebrewLoadVersion.value++;
}

function stop(): void {
  for (const u of unsubs) { try { u(); } catch { /* already gone */ } }
  unsubs = [];
  campaigns.value = [];
  giftsByCampaign.value = new Map();
  claimedEntryIds.value = new Set();
  startedFor = null;
  starting = null;
  markHomebrewVisibilityReady(false);
}

async function start(uid: string): Promise<void> {
  if (startedFor === uid) return starting ?? undefined;
  stop();
  startedFor = uid;
  starting = (async () => {
    const toast = useToast();
    try {
      const { listMyCampaigns, getMyMember, watchGiftsForMe } = await import('../firebaseCampaigns.js');
      const mine: FirestoreCampaign[] = await listMyCampaigns(uid);
      if (startedFor !== uid) return;
      const rows = await Promise.all(mine.map(async c => {
        if (c.dmUid === uid) return { c, role: 'dm' };
        try { return { c, role: (await getMyMember(c.id, uid))?.role ?? 'player' }; } catch { return { c, role: 'player' }; }
      }));
      if (startedFor !== uid) return;
      campaigns.value = rows.map(({ c, role }) => ({ id: c.id, dmUid: c.dmUid, myRole: role, settings: c.settings }));
      campaignNames.value = new Map(mine.map(c => [c.id, c.name]));
      rebuildContext(uid);
      markHomebrewVisibilityReady(true);
      let firstRound = mine.length;
      let firstOffers = 0;
      let firstCoins = 0;
      // 0.8.367 (lane L): homebrew items this viewer claimed from a campaign's loot pool are revealed in the browsers
      // like an accepted gift's (one read per campaign at start; a claim made in this tab adds itself).
      void (async () => {
        try {
          const { listMyClaimedHomebrew } = await import('../firebaseLoot.js');
          const ids = (await Promise.all(mine.map(c => listMyClaimedHomebrew(c.id, uid).catch(() => [] as string[])))).flat();
          if (startedFor !== uid || !ids.length) return;
          claimedEntryIds.value = new Set([...claimedEntryIds.value, ...ids]);
          rebuildContext(uid);
        } catch { /* the browsers keep what the gifts reveal */ }
      })();
      for (const c of mine) {
        let first = true;
        unsubs.push(watchGiftsForMe(c.id, uid, gifts => {
          const next = new Map(giftsByCampaign.value);
          next.set(c.id, gifts);
          giftsByCampaign.value = next;
          const fresh = (gifts as AnyGift[]).filter(g => g.status === 'offered' && !toasted.has(g.id));
          for (const g of fresh) toasted.add(g.id);
          if (first) {
            first = false;
            firstOffers += fresh.filter(g => !isCoinGift(g)).length;
            firstCoins += fresh.filter(g => isCoinGift(g)).length;
            if (--firstRound === 0 && firstOffers + firstCoins > 0) {
              const where = openGifts.value[0]?.campaignId ?? c.id;
              toast.info(waitingLine(firstOffers, firstCoins), openCampaign(where), 8000);
            }
          } else {
            for (const g of fresh) {
              toast.info(isCoinGift(g)
                ? `${g.fromName} sent ${g.toCharName} ${g.itemName} (${c.name}). Accept it to put it in the coin purse.`
                : `${g.fromName} gave ${g.toCharName} ${g.itemName} (${c.name}).`, openCampaign(c.id), 8000);
            }
          }
          // 0.8.351 (H-GIFT2): an offer this page saw open is accepted now — maybe in another tab, whose write this
          // tab's builder (if it holds that character) would otherwise save over. The builder re-applies it.
          const acceptedNow = gifts.some(g => g.status === 'accepted' && lastStatus.get(g.id) === 'offered');
          for (const g of gifts) lastStatus.set(g.id, g.status);
          if (acceptedNow) void reconcileAcceptedGifts();
          rebuildContext(uid);
        }, () => { /* not a member any more, or offline — the inbox keeps what it had */ }));
      }
    } catch (e) {
      console.warn('[gifts] could not read your campaigns', e);
      // Judge with what there is rather than leave a deep link waiting.
      if (startedFor === uid) markHomebrewVisibilityReady(true);
    }
  })();
  return starting;
}

/** The first toast of a page load: what is waiting, items and coins counted apart. */
function waitingLine(items: number, coins: number): string {
  const parts: string[] = [];
  if (items) parts.push(items === 1 ? 'an item' : `${items} items`);
  if (coins) parts.push(coins === 1 ? 'coins' : `${coins} coin awards`);
  const what = parts.join(' and ');
  return `Your DM sent ${what} — waiting for you to accept on the campaign page.`;
}

/** Start (or restart for a new user) once auth is ready; App.vue calls this once. */
export function useGiftInboxAutostart(): void {
  const auth = useAuthStore();
  watch(() => [auth.isAuthReady, auth.currentUser?.uid] as const, ([ready, uid]) => {
    if (!ready) return;
    if (!uid) { stop(); setHomebrewVisibilityContext(visibilityContextFrom(null, [])); markHomebrewVisibilityReady(true); return; }
    void start(uid);
  }, { immediate: true });
}

/** A DM's change to a campaign's reveal setting reaches this viewer's browsers without a reload. */
export function refreshCampaignVisibility(campaign: { id: string; dmUid: string; settings?: VisibilityCampaign['settings'] }): void {
  const i = campaigns.value.findIndex(c => c.id === campaign.id);
  if (i < 0) return;
  const next = [...campaigns.value];
  next[i] = { ...next[i], dmUid: campaign.dmUid, settings: campaign.settings };
  campaigns.value = next;
  rebuildContext(startedFor);
}

/**
 * 0.8.351 (H-GIFT2): the character's derived stats after a gift lands, from the same headless derivation the delve
 * seat runs (utils/deriveCharacterSnapshot.ts) — so the table, the party panel and the sheet's numbers follow an accept
 * made outside the builder. null when the derivation does not resolve (the accept still lands; the next builder save
 * stamps the stats).
 */
async function refreshedCachedStats(payload: Record<string, unknown>): Promise<Record<string, unknown> | null> {
  try {
    const { deriveCharacterSnapshot } = await import('../utils/deriveCharacterSnapshot.js');
    // A plain copy: the gift came out of a reactive ref, and structuredClone (inside the derivation) refuses Vue's
    // proxies — the first browser run of check-gift-browser.mjs caught exactly that.
    const derived = await deriveCharacterSnapshot(firestoreSafe(payload), { timeoutMs: 20_000 });
    if (derived.status !== 'resolved' || !derived.stamp) {
      console.warn('[gifts] stats not refreshed — the derivation did not resolve:',
        derived.status === 'unresolved' ? JSON.stringify(derived.reasons).slice(0, 600) : 'no stamp');
      return null;
    }
    const { withoutUnsaveableStats } = await import('../utils/firestoreSafe.js');
    return firestoreSafe(withoutUnsaveableStats(derived.stamp as unknown as Record<string, unknown>).stats);
  } catch (e) {
    console.warn('[gifts] stats refresh after the accept failed', e);
    return null;
  }
}

/** The inventory row for a gift (a homebrew item printed on a compendium base becomes that base, enchanted). */
async function giftRowFor(
  gift: Pick<FirestoreCampaignGift, 'id' | 'itemRef' | 'itemName' | 'itemFields'>,
  rows: ReadonlyArray<{ id?: unknown }>,
): Promise<ReturnType<typeof giftInventoryRow>> {
  const API = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
  const baseName = isCompendiumGift(gift) ? '' : String(gift.itemFields.fields?.['Weapon Base'] ?? '').trim();
  let base: Awaited<ReturnType<typeof import('../utils/homebrewItemBase.js').resolveHomebrewBase>> = null;
  if (baseName) {
    const { resolveHomebrewBase } = await import('../utils/homebrewItemBase.js');
    base = await resolveHomebrewBase(baseName, API);
  }
  const row = giftInventoryRow(gift, rows, base);
  // 0.8.353 (T-LOOT): a find kept from a delve carries its note ("Found in Proving Grounds run …") on the row.
  const extra = (gift as { rowExtra?: Record<string, string> }).rowExtra;
  return extra ? { ...row, ...extra } as typeof row : row;
}

/** `rowExtra` (0.8.353, T-LOOT): fields the inventory row carries besides the item's own (the found note). */
type GiftLike = Pick<FirestoreCampaignGift, 'id' | 'itemRef' | 'itemName' | 'itemFields' | 'itemSnapshot'> & { rowExtra?: Record<string, string> };
type LandResult = { ok: true; statsRefreshed: boolean } | { ok: false; error: string };

/**
 * Put an item on one of the signed-in player's characters: the builder's store when it holds that character (its save
 * stamps fresh cachedStats), else a field-level update of the character document with stats from the headless
 * derivation. `record` (an accepted gift) also goes into the document's `acceptedGifts`, the gift's version stamp.
 */
async function landItem(uid: string, charId: string, item: GiftLike, record: AcceptedGiftRecord | null): Promise<LandResult> {
  const { useBuilderV3Store } = await import('../stores/builder-v3.js');
  const { doc, updateDoc, serverTimestamp, arrayUnion } = await import('firebase/firestore');
  const { getDb } = await import('../firebase.js');
  const store = useBuilderV3Store();
  const stamp = record ? { [`acceptedGifts.${item.id}`]: firestoreSafe(record) } : {};
  if (store.charId === charId && !store.viewingReadOnly) {
    await applyGiftToStore(store, item);
    const saved = await store.save();
    if (!saved) return { ok: false, error: store.saveError ?? 'The character could not be saved.' };
    if (record) await updateDoc(doc(getDb(), 'characters', charId), stamp);
    return { ok: true, statsRefreshed: true };
  }
  const { loadCharacter } = await import('../firebase.js');
  const ch = await loadCharacter(charId);
  if (!ch) return { ok: false, error: 'That character no longer exists.' };
  if (ch.ownerUid !== uid) return { ok: false, error: 'That character is not yours to change.' };
  const payload = (ch.payload ?? {}) as Record<string, unknown>;
  const rows = Array.isArray(payload.selectedEquipment) ? payload.selectedEquipment as Array<{ id?: unknown }> : [];
  const next = acceptGiftIntoPayload(payload, item, await giftRowFor(item, rows));
  const stats = next !== payload ? await refreshedCachedStats(next) : null;
  await updateDoc(doc(getDb(), 'characters', charId), {
    ...(next !== payload ? {
      'payload.selectedEquipment': firestoreSafe(next.selectedEquipment),
      'payload.giftsApplied': firestoreSafe(next.giftsApplied ?? [item.id]),
      ...(next.homebrewSnapshot !== undefined ? { 'payload.homebrewSnapshot': firestoreSafe(next.homebrewSnapshot) } : {}),
      ...(isCompendiumGift(item) ? {} : { usedHomebrewPacks: arrayUnion({ id: item.itemRef.packId, name: item.itemSnapshot.packName || 'Homebrew' }) }),
      ...(stats ? { cachedStats: stats } : {}),
    } : {}),
    ...stamp,
    updatedAt: serverTimestamp(),
  });
  return { ok: true, statsRefreshed: !!stats };
}

type CoinResult = { ok: true; added: boolean } | { ok: false; error: string };

/**
 * 0.8.367 (lane L): put coins on one of the signed-in user's characters — one coin-ledger entry carrying `ref`, the
 * builder's store when it holds that character, else a field-level update of the character document. The character
 * document's `acceptedCoins[ref]` keeps the award (another open tab's save cannot drop it: reconcileAcceptedGifts puts
 * it back). A ledger that already holds `ref` gets nothing (`added: false`).
 */
async function landCoins(
  uid: string, charId: string, ref: string, coins: Partial<CoinDelta>, note: string, campaignId: string,
): Promise<CoinResult> {
  const { useBuilderV3Store } = await import('../stores/builder-v3.js');
  const { doc, updateDoc, serverTimestamp } = await import('firebase/firestore');
  const { getDb } = await import('../firebase.js');
  const store = useBuilderV3Store();
  const record: AcceptedCoinsRecord = { campaignId, coins: cleanCoins(coins), note, acceptedAt: Date.now() };
  const stamp = { [`acceptedCoins.${ref}`]: firestoreSafe(record) };
  if (store.charId === charId && !store.viewingReadOnly) {
    const added = store.addCoinTxn(record.coins, note, { ref });
    store.markGiftsApplied([ref]);
    const saved = await store.save();
    if (!saved) return { ok: false, error: store.saveError ?? 'The character could not be saved.' };
    await updateDoc(doc(getDb(), 'characters', charId), stamp);
    return { ok: true, added };
  }
  const { loadCharacter } = await import('../firebase.js');
  const ch = await loadCharacter(charId);
  if (!ch) return { ok: false, error: 'That character no longer exists.' };
  if (ch.ownerUid !== uid) return { ok: false, error: 'That character is not yours to change.' };
  const payload = (ch.payload ?? {}) as Record<string, unknown>;
  const next = acceptCoinsIntoPayload(payload, ref, record.coins, note);
  const added = next.coinLedger !== payload.coinLedger;
  await updateDoc(doc(getDb(), 'characters', charId), {
    ...(next !== payload ? {
      'payload.coinLedger': firestoreSafe(next.coinLedger ?? []),
      'payload.giftsApplied': firestoreSafe(next.giftsApplied ?? []),
    } : {}),
    ...(added ? stamp : {}),
    updatedAt: serverTimestamp(),
  });
  return { ok: true, added };
}

/**
 * 0.8.367 (lane L): pay one of the signed-in user's own characters at once — a DM-run hero's share of a sale or a
 * handed-out treasury, or a money row its owner claimed from the pool. `ref` makes it idempotent.
 */
export async function payOwnCharacter(
  campaignId: string, charId: string, ref: string, coins: Partial<CoinDelta>, note: string,
): Promise<CoinResult> {
  const uid = useAuthStore().currentUser?.uid;
  if (!uid) return { ok: false, error: 'Sign in to change your character.' };
  try {
    return await landCoins(uid, charId, ref, coins, awardNote(note, campaignNames.value.get(campaignId)), campaignId);
  } catch (e) {
    console.warn('[coins] pay failed', e);
    return { ok: false, error: 'Could not add the coins — check your connection and try again.' };
  }
}

async function acceptCoinGift(gift: AnyGift, uid: string): Promise<LandResult & { added?: boolean }> {
  try {
    const note = awardNote(gift.note || `From ${gift.fromName}`, campaignNames.value.get(gift.campaignId));
    const landed = await landCoins(uid, gift.toCharId, gift.id, gift.coins ?? {}, note, gift.campaignId);
    if (!landed.ok) return landed;
    const { respondToGift } = await import('../firebaseCampaigns.js');
    try {
      await respondToGift(gift.campaignId, gift.id, 'accepted');
    } catch (e) {
      // Answered already (another tab, or a second press): the ledger held it, nothing was added — not an error.
      if (landed.added) throw e;
    }
    return { ok: true, statsRefreshed: true, added: landed.added };
  } catch (e) {
    console.warn('[coins] accept failed', e);
    return { ok: false, error: 'Could not add the coins — check your connection and try again.' };
  }
}

/** What the player reads once a gift is accepted. */
export function acceptedLine(g: AnyGift): string {
  return isCoinGift(g)
    ? `${g.itemName} added to ${g.toCharName}'s coin purse.`
    : `${g.itemName} is in ${g.toCharName}'s inventory, carried. Equip it from the builder's Gear step.`;
}

async function acceptGift(gift: FirestoreCampaignGift): Promise<LandResult & { added?: boolean }> {
  const auth = useAuthStore();
  const uid = auth.currentUser?.uid;
  if (!uid || gift.toUid !== uid) return { ok: false, error: 'This gift is addressed to someone else.' };
  if (isCoinGift(gift as AnyGift)) return acceptCoinGift(gift as AnyGift, uid);
  try {
    const landed = await landItem(uid, gift.toCharId, gift, acceptedGiftRecord(gift));
    if (!landed.ok) return landed;
    const { respondToGift } = await import('../firebaseCampaigns.js');
    await respondToGift(gift.campaignId, gift.id, 'accepted');
    return landed;
  } catch (e) {
    console.warn('[gifts] accept failed', e);
    return { ok: false, error: 'Could not add the item — check your connection and try again.' };
  }
}

/**
 * 0.8.351 (H-GIFT2): a player adds an item they found mid-session (the table's item browser) to one of their own
 * characters — carried and free, the same landing as a gift, with no gift document and no DM in the loop.
 */
export async function addFoundItem(
  charId: string,
  item: Omit<GiftLike, 'id'>,
  /** 0.8.353 (T-LOOT, Keep on sheet from a delve): `key` makes the add idempotent (the row's `giftId`: a second press adds
   *  nothing), `note` rides the row ("Found in Proving Grounds run … on …"). */
  opts: { key?: string; note?: string } = {},
): Promise<LandResult> {
  const uid = useAuthStore().currentUser?.uid;
  if (!uid) return { ok: false, error: 'Sign in to change your character.' };
  try {
    return await landItem(uid, charId, { ...item, id: opts.key ?? `found-${Date.now().toString(36)}`, ...(opts.note ? { rowExtra: { foundNote: opts.note } } : {}) }, null);
  } catch (e) {
    console.warn('[items] add found item failed', e);
    return { ok: false, error: 'Could not add the item — check your connection and try again.' };
  }
}

type BuilderStore = ReturnType<typeof import('../stores/builder-v3.js').useBuilderV3Store>;

/** Put one gift's row (and its homebrew entries) into the builder's store, once; the ledger records it. */
async function applyGiftToStore(
  store: BuilderStore,
  gift: Pick<FirestoreCampaignGift, 'id' | 'itemRef' | 'itemName' | 'itemFields' | 'itemSnapshot'>,
): Promise<boolean> {
  if (!isCompendiumGift(gift)) {
    const { seedHomebrewCache } = await import('../utils/homebrewResolve.js');
    seedHomebrewCache(gift.itemSnapshot.entries as Parameters<typeof seedHomebrewCache>[0]);
  }
  let added = false;
  if (!store.selectedEquipmentList.some((r: { giftId?: string }) => r.giftId === gift.id)) {
    const row = await giftRowFor(gift, store.selectedEquipmentList);
    store.setSelectedEquipment([...store.selectedEquipmentList, row as unknown as typeof store.selectedEquipmentList[number]]);
    added = true;
  }
  store.markGiftsApplied([gift.id]);
  return added;
}

/**
 * 0.8.351 (H-GIFT2): the builder re-applies an accepted gift its payload has not seen — the character document's
 * `acceptedGifts` (no builder save writes it) names a gift the payload's `giftsApplied` ledger lacks, because another
 * open tab saved an older payload over the accept. Called by the builder once a character has loaded, and by the
 * inbox when a gift for the loaded character flips to accepted elsewhere. Saves when it added anything. Returns the
 * names it put back.
 */
export async function reconcileAcceptedGifts(
  acceptedGifts?: Record<string, AcceptedGiftRecord> | null,
): Promise<string[]> {
  try {
    const { useBuilderV3Store } = await import('../stores/builder-v3.js');
    const store = useBuilderV3Store();
    const charId = store.charId;
    if (!charId || store.viewingReadOnly) return [];
    let accepted = acceptedGifts ?? null;
    let acceptedCoins: Record<string, AcceptedCoinsRecord> | null = null;
    if (!accepted) {
      const { loadCharacter } = await import('../firebase.js');
      const ch = await loadCharacter(charId);
      if (!ch || ch.ownerUid !== useAuthStore().currentUser?.uid) return [];
      accepted = ch.acceptedGifts ?? null;
      acceptedCoins = (ch as { acceptedCoins?: Record<string, AcceptedCoinsRecord> }).acceptedCoins ?? null;
    }
    if (store.charId !== charId) return [];
    const payload = { selectedEquipment: store.selectedEquipmentList, giftsApplied: store.appliedGiftIds };
    const { reapply, ledgerOnly } = giftsToReapply(accepted, payload as unknown as Record<string, unknown>);
    if (ledgerOnly.length) store.markGiftsApplied(ledgerOnly);
    const names: string[] = [];
    for (const { id, record } of reapply) {
      if (await applyGiftToStore(store, { id, ...record })) names.push(record.itemName);
    }
    // 0.8.367 (lane L): accepted coin awards the payload lost the same way.
    for (const { ref, record } of coinsToReapply(acceptedCoins, { coinLedger: store.coinLedger, giftsApplied: store.appliedGiftIds })) {
      if (store.addCoinTxn(record.coins, record.note, { ref })) names.push(record.note || 'coins');
      store.markGiftsApplied([ref]);
    }
    if (names.length) {
      await store.save();
      useToast().info(`Put back ${names.join(', ')} — a gift you accepted while this character was open somewhere else.`, undefined, 8000);
    }
    return names;
  } catch (e) {
    console.warn('[gifts] reconcile failed', e);
    return [];
  }
}

async function declineGift(gift: FirestoreCampaignGift): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { respondToGift } = await import('../firebaseCampaigns.js');
    await respondToGift(gift.campaignId, gift.id, 'declined');
    return { ok: true };
  } catch (e) {
    console.warn('[gifts] decline failed', e);
    return { ok: false, error: 'Could not decline — check your connection and try again.' };
  }
}

/** 0.8.367 (lane L): awards this tab wrote for the user's own characters and accepts itself — no "waiting" toast. */
export function quietGifts(ids: readonly string[]): void {
  for (const id of ids) toasted.add(id);
}

/** 0.8.367 (lane L): a homebrew item claimed from a loot pool in this tab is revealed at once (the start read covers reloads). */
export function revealClaimedEntry(rootId: string): void {
  if (!rootId || claimedEntryIds.value.has(rootId)) return;
  claimedEntryIds.value = new Set([...claimedEntryIds.value, rootId]);
  rebuildContext(startedFor);
}

export function useGiftInbox() {
  return { openGifts, allGifts, campaignNames, acceptGift, declineGift };
}
