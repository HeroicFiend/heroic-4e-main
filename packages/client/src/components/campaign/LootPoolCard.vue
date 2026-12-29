<script setup lang="ts">
/**
 * 0.8.366 (AsHNh5sL — "Campaign loot pool"): the campaign's common pool of found loot, on the campaign page.
 *  - The DM team adds magic items and money as the party finds them (here by hand, or one press from a treasure parcel
 *    in the Library's planner), gives an item to a character (a gift the player accepts), puts a row back, removes it,
 *    and sells what is left: magic items at one fifth of their price (or by rarity, RC p.277), coin, gems, art and trade
 *    goods at full value, split equally in whole gold pieces among the party's characters' campaign treasury.
 *  - A player claims an item for one of their own characters (it lands in that character's inventory, carried), while
 *    the campaign's owner has claiming on.
 * Pure rules in utils/lootPool.ts; Firestore in firebaseLoot.ts; rules checked by scripts/check-loot-rules.mjs.
 *
 * 0.8.367 (lane L): money reaches the sheets. A sale's shares and a money row the DM gives become coin awards
 * (utils/coinAwards.ts) each owner accepts onto their character's coin purse — listed here as "waiting for <name>"
 * until they do; a character the DM runs is paid at once. A member claims a money row onto their own character's purse.
 *
 * 0.8.369 (op10g34g): magic items sell by rarity unless the owner chooses one fifth (utils/lootPool.ts SALE_SHARE). The
 * DM team sees each row's default price and may type another before "Sell what is left" (items, gems, art and goods;
 * coin is split at face value). Players see what they saw before.
 */
import { ref, computed, watch, onUnmounted } from 'vue';
import type { LootRow, SaleRule } from '../../utils/lootPool.js';
import type { AnyGift } from '../../utils/coinAwards.js';
import type { FirestoreHomebrewEntry, FirestoreHomebrewPack } from '@heroic4e/shared';
import { isCoinGift, coinsWorthGp } from '../../utils/coinAwards.js';
import { useGiftInbox } from '../../composables/useGiftInbox.js';
import {
  saleValue, salePriceFor, parseSalePrice, canSetSalePrice, planSale, claimable, isHomebrewLoot, gp, pieces, rowWorth, lootLabel,
  moneyRowCoins, planShare, type LootUnit,
} from '../../utils/lootPool.js';
import { confirmDialog } from '../../composables/useConfirmDialog.js';
import { useToast } from '../../composables/useToast.js';

const props = defineProps<{
  campaignId: string;
  /** DM or co-DM. */
  canDm: boolean;
  /** The campaign's owner (writes the campaign's settings). */
  isOwner: boolean;
  claimsOff: boolean;
  saleRule: SaleRule;
  myUid: string;
  myName: string;
  /** 0.8.367: the packs attached to the campaign (settings.allowedPackIds) — their items can go in the pool. */
  campaignPackIds?: readonly string[];
  /** The party's characters (not benched, not the DM's hidden ones). */
  characters: ReadonlyArray<{ charId: string; name: string; ownerUid: string; ownerUsername: string }>;
}>();

const toast = useToast();
const inbox = useGiftInbox();
const rows = ref<LootRow[]>([]);
const loaded = ref(false);
let unsub: (() => void) | null = null;
watch(() => props.campaignId, async (cid) => {
  unsub?.(); unsub = null; rows.value = []; loaded.value = false;
  if (!cid) return;
  const { watchLoot } = await import('../../firebaseLoot.js');
  unsub = watchLoot(cid, r => { rows.value = r; loaded.value = true; }, () => { loaded.value = true; });
}, { immediate: true });
onUnmounted(() => unsub?.());

// ── Coin awards (0.8.367): the DM team sees every award of the campaign; a player sees their own ─────────────────────
const campaignAwards = ref<AnyGift[]>([]);
let unsubAwards: (() => void) | null = null;
watch(() => [props.campaignId, props.canDm] as const, async ([cid, dm]) => {
  unsubAwards?.(); unsubAwards = null; campaignAwards.value = [];
  if (!dm || !cid) return;
  const { watchCampaignGifts } = await import('../../firebaseCampaigns.js');
  unsubAwards = watchCampaignGifts(cid, g => { campaignAwards.value = (g as AnyGift[]).filter(isCoinGift); }, () => { campaignAwards.value = []; });
}, { immediate: true });
onUnmounted(() => unsubAwards?.());
const secs = (g: AnyGift) => (g.createdAt as { seconds?: number } | null)?.seconds ?? Number.MAX_SAFE_INTEGER;
const awards = computed(() => {
  const all = props.canDm
    ? campaignAwards.value
    : (inbox.allGifts.value as AnyGift[]).filter(g => isCoinGift(g) && g.campaignId === props.campaignId);
  const open = all.filter(g => g.status === 'offered').sort((a, b) => secs(a) - secs(b));
  const done = all.filter(g => g.status === 'accepted').sort((a, b) => secs(b) - secs(a)).slice(0, 6);
  return { open, done };
});

const inPool = computed(() => rows.value.filter(r => r.status === 'pool'));
const handedOut = computed(() => rows.value.filter(r => r.status === 'claimed' || r.status === 'given'));
const sold = computed(() => rows.value.filter(r => r.status === 'sold'));

// ── 0.8.369 (op10g34g): the DM team's own sale price for a row, typed before the sale (kept while the page is open) ──
const prices = ref<Record<string, string>>({});
/** A row's price as typed: none (the default is used), a valid price, or one the sale refuses. */
function priceOf(r: LootRow): { own: number | null; bad: boolean } {
  const raw = prices.value[r.id];
  if (!canSetSalePrice(r) || raw == null || String(raw).trim() === '') return { own: null, bad: false };
  const own = parseSalePrice(raw);
  return { own, bad: own === null };
}
const anyBadPrice = computed(() => inPool.value.some(r => priceOf(r).bad));
function resetPrice(id: string): void {
  const next = { ...prices.value };
  delete next[id];
  prices.value = next;
}
const poolWorth = computed(() => (props.canDm
  ? planSale(rows.value, [], props.saleRule, prices.value).total
  : inPool.value.reduce((s, r) => s + saleValue(r, props.saleRule), 0)));
const myChars = computed(() => props.characters.filter(c => c.ownerUid === props.myUid));
const busy = ref<string | null>(null);

// ── Claim (a player, for their own character) ───────────────────────────────────────────────────────────────────────
const claimFor = ref<Record<string, string>>({});
function chosenChar(rowId: string) {
  const id = claimFor.value[rowId] || (myChars.value.length === 1 ? myChars.value[0].charId : '');
  return myChars.value.find(c => c.charId === id) ?? null;
}

/** What a money row pays (0.8.367): coins in their own coin, gems, art and goods at their worth. */
function coinsOf(row: LootRow) {
  return moneyRowCoins(row);
}
/** 0.8.367: what a row is called here ("3 gems worth 100 gp each", "300 sp"). */
const label = (r: LootRow) => (r.kind === 'money' ? lootLabel(r) : r.name);

/** The gift payload an item row lands with: a homebrew row's own (0.8.367), a compendium row's from its entry. */
async function giftOf(row: LootRow) {
  if (isHomebrewLoot(row)) {
    return { itemRef: row.itemRef!, itemName: row.name, itemFields: row.itemFields!, itemSnapshot: row.itemSnapshot! };
  }
  const { compendiumGiftItem } = await import('../../utils/giftOffer.js');
  return compendiumGiftItem({
    id: row.entryId!, internalId: row.internalId || row.entryId!, name: row.name, category: 'item',
    magicItemType: null, rarity: row.rarity ?? null, itemSlot: null, goldCost: row.value ?? null, level: row.level ?? null, shortDescription: null,
  });
}

async function land(row: LootRow, charId: string): Promise<boolean> {
  if (row.kind === 'money') {
    const [{ payOwnCharacter }, { markLootLanded }] = await Promise.all([
      import('../../composables/useGiftInbox.js'), import('../../firebaseLoot.js'),
    ]);
    const r = await payOwnCharacter(props.campaignId, charId, `loot-${props.campaignId}-${row.id}`, coinsOf(row), `${label(row)}, from the loot pool`);
    if (!r.ok) { toast.error(`Claimed, but not in the purse yet: ${r.error} Press “Put it on the sheet” to try again.`); return false; }
    await markLootLanded(props.campaignId, row.id).catch(() => { /* the purse has it; the flag is only a note */ });
    return true;
  }
  const [{ addFoundItem, revealClaimedEntry }, { markLootLanded }] = await Promise.all([
    import('../../composables/useGiftInbox.js'), import('../../firebaseLoot.js'),
  ]);
  const gift = await giftOf(row);
  const r = await addFoundItem(charId, gift, { key: `loot-${props.campaignId}-${row.id}`, note: 'From the campaign loot pool' });
  if (!r.ok) { toast.error(`Claimed, but not on the sheet yet: ${r.error} Press “Put it on the sheet” to try again.`); return false; }
  // 0.8.367: a homebrew item the claimer now owns shows in their item browsers, as an accepted gift's does.
  if (isHomebrewLoot(row)) revealClaimedEntry(row.itemRef!.rootId);
  await markLootLanded(props.campaignId, row.id).catch(() => { /* the sheet has it; the flag is only a note */ });
  return true;
}

/** 0.8.367: how many pieces of a counted money row to claim (default: all of them). */
const claimN = ref<Record<string, number | null>>({});
const wantN = (r: LootRow) => Math.max(1, Math.min(pieces(r), Math.trunc(Number(claimN.value[r.id] ?? pieces(r)) || pieces(r))));

async function claim(row: LootRow) {
  const ch = chosenChar(row.id);
  if (!ch || busy.value) return;
  busy.value = row.id;
  try {
    const n = row.kind === 'money' ? wantN(row) : 1;
    const me = { uid: props.myUid, charId: ch.charId, charName: ch.name };
    let landRow: LootRow = row;
    if (row.kind === 'money' && n < pieces(row)) {
      // Part of the row: the rest stays in the pool; the part is a claimed row of its own.
      const { claimPart } = await import('../../firebaseLoot.js');
      const res = await claimPart(props.campaignId, row.id, n, me);
      if (!res.ok) { toast.error(res.error); return; }
      landRow = { ...row, id: res.id, count: n };
      claimN.value[row.id] = null;
    } else {
      const { claimLoot } = await import('../../firebaseLoot.js');
      const res = await claimLoot(props.campaignId, row.id, me);
      if (!res.ok) { toast.error(res.error); return; }
    }
    if (await land(landRow, ch.charId)) {
      toast.success(row.kind === 'money'
        ? `${label(landRow)} in ${ch.name}'s coin purse.`
        : `${row.name} is ${ch.name}'s — in the inventory, carried. Equip it from the sheet or the builder.`);
    }
  } finally { busy.value = null; }
}

async function retryLand(row: LootRow) {
  if (!row.claimedCharId || busy.value) return;
  busy.value = row.id;
  try {
    if (await land(row, row.claimedCharId)) toast.success(`${row.name} is on ${row.claimedCharName}'s sheet now.`);
  } finally { busy.value = null; }
}

// ── The DM team ─────────────────────────────────────────────────────────────────────────────────────────────────────
const giveTo = ref<Record<string, string>>({});
/** Awards this client wrote for characters the DM owns are accepted here at once (nobody else could). */
async function payOwn(written: Array<{ id: string; to: { ownerUid: string }; doc: Record<string, unknown> }>): Promise<string[]> {
  const mine = written.filter(w => w.to.ownerUid === props.myUid);
  if (!mine.length) return [];
  const { quietGifts } = await import('../../composables/useGiftInbox.js');
  quietGifts(mine.map(w => w.id));
  const failed: string[] = [];
  for (const w of mine) {
    const r = await inbox.acceptGift({ ...(w.doc as unknown as AnyGift), id: w.id, campaignId: props.campaignId, status: 'offered', createdAt: null });
    if (!r.ok) failed.push(String(w.doc.toCharName));
  }
  if (failed.length) toast.error(`Not in ${failed.join(', ')}'s purse yet — accept it from the list below.`);
  return mine.map(w => String(w.doc.toCharName));
}

async function giveMoney(row: LootRow) {
  const ch = props.characters.find(c => c.charId === giveTo.value[row.id]);
  if (!ch || busy.value) return;
  busy.value = row.id;
  try {
    const { giveMoneyRow } = await import('../../firebaseLoot.js');
    const written = await giveMoneyRow(props.campaignId, { uid: props.myUid, name: props.myName }, row.id,
      { to: ch, coins: coinsOf(row), note: `${label(row)}, from the loot pool` });
    const paid = await payOwn(written);
    toast.success(paid.length ? `${label(row)} in ${ch.name}'s coin purse.` : `${label(row)} sent to ${ch.name} — waiting for ${ch.ownerUsername || 'the player'} to accept it.`);
  } catch {
    toast.error("Couldn't give it — check your connection and that you still run this campaign.");
  } finally { busy.value = null; }
}

async function give(row: LootRow) {
  if (row.kind === 'money') return giveMoney(row);
  const ch = props.characters.find(c => c.charId === giveTo.value[row.id]);
  if (!ch || busy.value || !(row.entryId || isHomebrewLoot(row))) return;
  busy.value = row.id;
  try {
    const [{ offerGift }, { firestoreSafe }, { markLootGiven }] = await Promise.all([
      import('../../firebaseCampaigns.js'), import('../../utils/campaignGifts.js'), import('../../firebaseLoot.js'),
    ]);
    const gift = await giftOf(row);
    await offerGift(props.campaignId, firestoreSafe({
      ...gift, toUid: ch.ownerUid, toCharId: ch.charId, toCharName: ch.name,
      fromUid: props.myUid, fromName: props.myName, note: 'From the loot pool',
    }));
    await markLootGiven(props.campaignId, row.id, { uid: ch.ownerUid, charId: ch.charId, charName: ch.name });
    toast.success(`${row.name} offered to ${ch.name} — the player accepts it from the campaign page or the builder.`);
  } catch {
    toast.error("Couldn't give it — check your connection and that you still run this campaign.");
  } finally { busy.value = null; }
}

// ── 0.8.367: split a counted row; share one among the party ──────────────────────────────────────────────────────────
const splitN = ref<Record<string, number | null>>({});
async function split(row: LootRow) {
  const n = Math.trunc(Number(splitN.value[row.id]) || 0);
  if (busy.value || !(n >= 1 && n < pieces(row))) return;
  busy.value = row.id;
  try { const { splitLoot } = await import('../../firebaseLoot.js'); await splitLoot(props.campaignId, props.myUid, row, n); splitN.value[row.id] = null; }
  catch { toast.error("Couldn't split it — check your connection."); }
  finally { busy.value = null; }
}
async function share(row: LootRow) {
  const plan = planShare(row, props.characters.length);
  if (!plan || busy.value) return;
  const ok = await confirmDialog({
    title: 'Share it among the party?',
    message: `${lootLabel(row, plan.each)} to each of ${props.characters.map(c => c.name).join(', ')}, for their coin purses${row.unit === 'gem' || row.unit === 'art' ? ' (at their worth in gold)' : ''}.${plan.left ? ` ${lootLabel(row, plan.left)} stays in the pool.` : ''}`,
    confirmLabel: 'Share it',
  });
  if (!ok) return;
  busy.value = row.id;
  try {
    const { shareAmongParty } = await import('../../firebaseLoot.js');
    const written = await shareAmongParty(props.campaignId, { uid: props.myUid, name: props.myName }, row, props.characters, plan);
    await payOwn(written);
    toast.success(`Shared: ${lootLabel(row, plan.each)} each — waiting for each player to accept it.`);
  } catch { toast.error("Couldn't share it — nothing changed. Check your connection."); }
  finally { busy.value = null; }
}

async function putBack(row: LootRow) {
  busy.value = row.id;
  try { const { returnLoot } = await import('../../firebaseLoot.js'); await returnLoot(props.campaignId, row.id); }
  catch { toast.error("Couldn't put it back — check your connection."); }
  finally { busy.value = null; }
}

async function remove(row: LootRow) {
  if (!(await confirmDialog({ title: 'Remove from the loot pool?', message: `${label(row)} leaves the pool without being sold or given.`, confirmLabel: 'Remove' }))) return;
  busy.value = row.id;
  try { const { removeLoot } = await import('../../firebaseLoot.js'); await removeLoot(props.campaignId, row.id); }
  catch { toast.error("Couldn't remove it — check your connection."); }
  finally { busy.value = null; }
}

async function sellAll() {
  if (anyBadPrice.value) { toast.error('A sale price is not a number of gp (0 or more). Fix it, or press Default.'); return; }
  const plan = planSale(rows.value, props.characters, props.saleRule, prices.value);
  if (plan.sold.length === 0 || plan.characters.length === 0) return;
  const items = inPool.value.filter(r => r.kind === 'item').length;
  const own = plan.sold.filter(s => s.brought !== s.default).length;
  const ok = await confirmDialog({
    title: 'Sell what is left and split it?',
    message: `${plan.sold.length} row${plan.sold.length === 1 ? '' : 's'} (${items} magic item${items === 1 ? '' : 's'} at ${props.saleRule === 'rarity' ? 'their rarity’s share' : 'one fifth of their price'}; coin, gems, art and goods at full value${own ? `; ${own} at the price you set` : ''}) bring ${gp(plan.total)}: ${gp(plan.each)} each to ${plan.characters.map(c => c.name).join(', ')}, for their coin purses — each player accepts their share; a character you run is paid at once.${plan.left > 0 ? ` ${gp(plan.left)} does not split evenly and stays in the pool.` : ''}`,
    confirmLabel: 'Sell and split',
  });
  if (!ok) return;
  busy.value = 'sell';
  try {
    const { sellAndSplit } = await import('../../firebaseLoot.js');
    const written = await sellAndSplit(props.campaignId, { uid: props.myUid, name: props.myName }, plan, props.characters);
    prices.value = {};
    await payOwn(written);
    toast.success(`Sold for ${gp(plan.total)}: ${gp(plan.each)} to each character — waiting for each player to accept it.`);
  } catch {
    toast.error("Couldn't sell — nothing changed. Check your connection.");
  } finally { busy.value = null; }
}

// Add by hand.
const adding = ref<'item' | 'money' | null>(null);
const q = ref('');
type SearchHit = { id: string; internalId: string; name: string; level: number | null; goldCost: number | null; rarity: string | null;
  /** 0.8.367: a homebrew item — its pack and entry (the gift payload is built when it is added). */
  homebrew?: { pack: FirestoreHomebrewPack; entry: FirestoreHomebrewEntry; dmOnly: boolean } };
const results = ref<SearchHit[]>([]);
/**
 * 0.8.367 (lane L): the homebrew items the DM may put in the pool — the DM's own packs (DM-only items too, as "Give item"
 * offers them) and the packs attached to the campaign — read once when the item search opens.
 */
const homebrewItems = ref<NonNullable<SearchHit['homebrew']>[]>([]);
let homebrewLoaded = false;
async function loadHomebrew() {
  if (homebrewLoaded || !props.canDm) return;
  homebrewLoaded = true;
  try {
    const [{ listMyPacks, listHomebrewEntries, getHomebrewPack }, { entryIsDmOnly }] = await Promise.all([
      import('../../firebaseHomebrew.js'), import('../../utils/homebrewVisibility.js'),
    ]);
    const packs = await listMyPacks(props.myUid);
    for (const id of props.campaignPackIds ?? []) {
      if (packs.some(p => p.id === id)) continue;
      const p = await getHomebrewPack(id).catch(() => null);
      if (p) packs.push(p);
    }
    const out: typeof homebrewItems.value = [];
    for (const pack of packs) {
      try {
        for (const entry of await listHomebrewEntries(pack.id)) {
          if (entry.category === 'item') out.push({ pack, entry, dmOnly: entryIsDmOnly(entry, pack) });
        }
      } catch { /* one unreadable pack does not empty the list */ }
    }
    homebrewItems.value = out;
  } catch { /* the compendium search still works */ }
}
watch(adding, (a) => { if (a === 'item') void loadHomebrew(); });
let searchTimer: ReturnType<typeof setTimeout> | null = null;
watch(q, (text) => {
  if (searchTimer) clearTimeout(searchTimer);
  if (text.trim().length < 2) { results.value = []; return; }
  searchTimer = setTimeout(async () => {
    const needle = text.trim().toLowerCase();
    const brewed: SearchHit[] = homebrewItems.value
      .filter(h => h.entry.name.toLowerCase().includes(needle) || h.pack.name.toLowerCase().includes(needle))
      .slice(0, 6)
      .map(h => ({ id: `${h.pack.id}/${h.entry.id}`, internalId: '', name: h.entry.name, level: h.entry.level ?? null,
        goldCost: h.entry.goldCost ?? null, rarity: h.entry.rarity ?? null, homebrew: h }));
    try {
      const { api } = await import('../../api/client.js');
      const found = await api.search(text.trim(), { category: 'item', limit: 8 });
      results.value = [...brewed, ...found.items.map(i => ({ id: i.entry.id, internalId: i.entry.internalId, name: i.entry.name,
        level: i.entry.level, goldCost: i.entry.goldCost ?? null, rarity: i.entry.rarity ?? null }))];
    } catch { results.value = brewed; }
  }, 250);
});
const moneyName = ref('');
const moneyValue = ref<number | null>(null);
/** 0.8.367: what the money is — a coin, gems, art objects, or goods by name — and how many. */
const moneyUnit = ref<LootUnit | ''>('gp');
const moneyCount = ref<number | null>(null);
const UNIT_GP: Record<string, number> = { cp: 0.01, sp: 0.1, gp: 1, pp: 100, ad: 10000 };
const moneyIsCoin = computed(() => !!moneyUnit.value && moneyUnit.value in UNIT_GP);
const moneyReady = computed(() => {
  const n = Math.trunc(Number(moneyCount.value) || 0);
  if (moneyIsCoin.value) return n >= 1;
  return Number(moneyValue.value) > 0 && (moneyUnit.value ? n >= 1 : !!moneyName.value.trim());
});

async function addRows(newRows: Parameters<typeof import('../../firebaseLoot.js')['addLoot']>[2]) {
  busy.value = 'add';
  try {
    const { addLoot } = await import('../../firebaseLoot.js');
    await addLoot(props.campaignId, props.myUid, newRows);
    return true;
  } catch {
    toast.error("Couldn't add it — check your connection and that you run this campaign.");
    return false;
  } finally { busy.value = null; }
}
async function addItem(e: SearchHit) {
  let row: Parameters<typeof addRows>[0][number] = { kind: 'item', name: e.name, entryId: e.id, internalId: e.internalId, level: e.level, rarity: e.rarity, value: e.goldCost ?? 0 };
  if (e.homebrew) {
    // The gift payload, built as GiveItemModal builds it: the converted entries the character's snapshot keeps.
    try {
      const [{ makeHomebrewId, resolveHomebrewBundle }, { homebrewGiftItem }] = await Promise.all([
        import('../../utils/homebrewResolve.js'), import('../../utils/giftOffer.js'),
      ]);
      const rootId = makeHomebrewId(e.homebrew.pack.id, e.homebrew.entry.id);
      const bundle = await resolveHomebrewBundle(rootId);
      const g = homebrewGiftItem({ packId: e.homebrew.pack.id, entryId: e.homebrew.entry.id, rootId }, e.homebrew.entry, e.homebrew.pack.name, bundle);
      row = { kind: 'item', name: e.name, entryId: null, internalId: null, level: e.level, rarity: e.rarity, value: e.goldCost ?? 0,
        itemRef: g.itemRef, itemFields: g.itemFields, itemSnapshot: g.itemSnapshot,
        note: e.homebrew.dmOnly ? `homebrew (${e.homebrew.pack.name}, DM-only)` : `homebrew (${e.homebrew.pack.name})` };
    } catch {
      toast.error("Couldn't read that homebrew item — check your connection.");
      return;
    }
  }
  if (await addRows([row])) {
    q.value = ''; results.value = [];
  }
}
async function addMoney() {
  if (!moneyReady.value) return;
  const u = moneyUnit.value || null;
  const n = Math.max(1, Math.trunc(Number(moneyCount.value) || 1));
  const row = moneyIsCoin.value
    ? { kind: 'money' as const, name: u!, unit: u, count: n, value: UNIT_GP[u!] }
    : u
      ? { kind: 'money' as const, name: u === 'gem' ? 'gem' : 'art object', unit: u, count: n, value: Number(moneyValue.value) }
      : { kind: 'money' as const, name: moneyName.value.trim(), count: n > 1 ? n : null, value: Number(moneyValue.value) };
  if (await addRows([row])) { moneyName.value = ''; moneyValue.value = null; moneyCount.value = null; }
}

// ── Coin awards: accept (the recipient), take back (the DM team) ─────────────────────────────────────────────────────
async function acceptAward(g: AnyGift) {
  busy.value = g.id;
  try {
    const r = await inbox.acceptGift(g);
    if (r.ok) toast.success(`${g.itemName} added to ${g.toCharName}'s coin purse.`); else toast.error(r.error);
  } finally { busy.value = null; }
}
async function takeBack(g: AnyGift) {
  busy.value = g.id;
  try {
    const { takeBackCoinAward } = await import('../../firebaseLoot.js');
    await takeBackCoinAward(props.campaignId, props.myUid, { id: g.id, itemName: g.itemName, worthGp: coinsWorthGp(g.coins ?? {}), toCharName: g.toCharName });
  } catch { toast.error("Couldn't take it back — it may have been accepted just now."); }
  finally { busy.value = null; }
}

async function setClaims(on: boolean) {
  try { const { setLootSettings } = await import('../../firebaseLoot.js'); await setLootSettings(props.campaignId, { claimsOff: !on }); }
  catch { toast.error("Couldn't change it — only the campaign's owner can."); }
}
async function setRule(rule: SaleRule) {
  try { const { setLootSettings } = await import('../../firebaseLoot.js'); await setLootSettings(props.campaignId, { saleRule: rule }); }
  catch { toast.error("Couldn't change it — only the campaign's owner can."); }
}
</script>

<template>
  <div v-if="canDm || rows.length" class="info-card loot-card" data-testid="loot-pool">
    <div class="loot-head">
      <div class="card-label"><UiGlyph name="package" /> Loot pool</div>
      <span v-if="inPool.length" class="card-hint loot-worth">{{ inPool.length }} in the pool · sells for {{ gp(poolWorth) }}</span>
    </div>

    <p v-if="loaded && !rows.length" class="card-hint">
      Put what the party finds here — magic items, coin, gems, art, goods. Players claim items for their characters;
      what nobody wants is sold and split. Add by hand below, or from a treasure parcel in the Library.
    </p>
    <p v-else-if="!canDm && claimsOff && inPool.length" class="card-hint">The DM hands out the items here.</p>

    <ul v-if="inPool.length" class="loot-list">
      <li v-for="r in inPool" :key="r.id" class="loot-row" data-testid="loot-row">
        <span class="loot-name">
          <router-link v-if="r.entryId" :to="`/entry/${r.entryId}`" class="loot-link">{{ r.name }}</router-link>
          <template v-else>{{ label(r) }}</template>
          <span class="card-hint loot-meta">
            <template v-if="r.kind === 'item'">{{ r.level ? `level ${r.level} · ` : '' }}{{ gp(r.value) }}<template v-if="!canDm">, sells for {{ gp(saleValue(r, saleRule)) }}</template></template>
            <template v-else>worth {{ gp(rowWorth(r)) }}</template>
            <template v-if="r.wishOf"> · on {{ r.wishOf }}'s wishlist</template>
          </span>
          <!-- 0.8.369 (op10g34g): the DM team sees the default sale price and may type another before the sale -->
          <span v-if="canDm && canSetSalePrice(r)" class="loot-price" data-testid="loot-price">
            <label class="loot-price-label">Sells for
              <input v-model="prices[r.id]" class="loot-input loot-input--gp" type="text" inputmode="decimal" autocomplete="off"
                :placeholder="String(salePriceFor(r, saleRule))" :aria-invalid="priceOf(r).bad"
                :aria-label="`Sale price of ${label(r)} in gp`" data-testid="loot-price-input" /> gp
            </label>
            <span class="card-hint">default {{ gp(salePriceFor(r, saleRule)) }}</span>
            <button v-if="priceOf(r).own !== null || priceOf(r).bad" type="button" class="link-btn loot-price-reset"
              data-testid="loot-price-reset" @click="resetPrice(r.id)"><UiGlyph name="rotate-ccw" /> Default</button>
            <span v-if="priceOf(r).bad" class="loot-bad" role="alert">Type a number of gp, 0 or more (for example 250 or 12.5).</span>
          </span>
        </span>
        <span class="loot-actions">
          <template v-if="claimable(r, claimsOff) && myChars.length">
            <input v-if="r.kind === 'money' && pieces(r) > 1" v-model.number="claimN[r.id]" class="loot-input loot-input--n" type="number" min="1" :max="pieces(r)" step="1"
              :placeholder="String(pieces(r))" aria-label="How many to claim" data-testid="loot-claim-n" />
            <select v-if="myChars.length > 1" v-model="claimFor[r.id]" class="loot-select" aria-label="Claim for which character">
              <option value="">Claim for…</option>
              <option v-for="c in myChars" :key="c.charId" :value="c.charId">{{ c.name }}</option>
            </select>
            <button class="small-btn" :disabled="busy === r.id || !chosenChar(r.id)" data-testid="loot-claim" @click="claim(r)">
              {{ busy === r.id ? 'Claiming…' : myChars.length === 1 ? `Claim for ${myChars[0].name}` : 'Claim' }}</button>
          </template>
          <template v-if="canDm">
            <template v-if="(r.kind === 'money' || r.entryId || isHomebrewLoot(r)) && characters.length">
              <select v-model="giveTo[r.id]" class="loot-select" aria-label="Give to which character">
                <option value="" disabled selected>Give to…</option>
                <option v-for="c in characters" :key="c.charId" :value="c.charId">{{ c.name }}</option>
              </select>
              <button class="small-btn" :disabled="busy === r.id || !giveTo[r.id]" @click="give(r)">Give</button>
            </template>
            <template v-if="r.kind === 'money' && pieces(r) > 1">
              <button class="small-btn" :disabled="busy === r.id || !planShare(r, characters.length)" data-testid="loot-share"
                :title="planShare(r, characters.length) ? 'The same number to each character; the rest stays here' : 'Fewer than one each — give it to one, or sell it'"
                @click="share(r)">Share</button>
              <input v-model.number="splitN[r.id]" class="loot-input loot-input--n" type="number" min="1" :max="pieces(r) - 1" step="1" placeholder="n" aria-label="How many to split off" />
              <button class="link-btn" :disabled="busy === r.id || !(Number(splitN[r.id]) >= 1 && Number(splitN[r.id]) < pieces(r))" data-testid="loot-split" @click="split(r)">Split off</button>
            </template>
            <button class="link-btn" :disabled="busy === r.id" @click="remove(r)">Remove</button>
          </template>
        </span>
      </li>
    </ul>

    <ul v-if="handedOut.length" class="loot-list loot-list--out">
      <li v-for="r in handedOut" :key="r.id" class="loot-row" data-testid="loot-out">
        <span class="loot-name">{{ label(r) }} <span class="card-hint">→ {{ r.claimedCharName }} ({{ r.status === 'given' ? 'given by the DM' : 'claimed' }}{{ r.status === 'claimed' && !r.landed ? ', not on the sheet yet' : '' }})</span></span>
        <span class="loot-actions">
          <button v-if="r.status === 'claimed' && !r.landed && r.claimedBy === myUid" class="small-btn" :disabled="busy === r.id" @click="retryLand(r)">Put it on the sheet</button>
          <button v-if="canDm" class="link-btn" :disabled="busy === r.id" @click="putBack(r)">Put back</button>
        </span>
      </li>
    </ul>

    <div v-if="awards.open.length || awards.done.length" class="loot-awards" data-testid="loot-awards">
      <div class="card-hint">Coins handed out — each goes into the character's coin purse once its player accepts it</div>
      <ul class="loot-list">
        <li v-for="g in awards.open" :key="g.id" class="loot-row" data-testid="loot-award-open">
          <span class="loot-name">{{ g.itemName }} → {{ g.toCharName }} <span class="card-hint">· {{ g.toUid === myUid ? 'waiting for you' : `waiting for ${g.toCharName}` }}{{ g.note ? ` · ${g.note}` : '' }}</span></span>
          <span class="loot-actions">
            <button v-if="g.toUid === myUid" class="small-btn" :disabled="busy === g.id" data-testid="loot-award-accept" @click="acceptAward(g)">{{ busy === g.id ? 'Adding…' : 'Accept' }}</button>
            <button v-if="canDm" class="link-btn" :disabled="busy === g.id" @click="takeBack(g)">Take back</button>
          </span>
        </li>
        <li v-for="g in awards.done" :key="g.id" class="loot-row card-hint" data-testid="loot-award-done">{{ g.itemName }} → {{ g.toCharName }} · in the purse</li>
      </ul>
    </div>

    <template v-if="canDm">
      <div class="loot-tools">
        <button class="small-btn" :disabled="!inPool.length || !characters.length || busy === 'sell' || anyBadPrice" data-testid="loot-sell"
          :title="anyBadPrice ? 'A sale price above is not a number of gp' : undefined" @click="sellAll">
          <UiGlyph name="coins" /> Sell what is left and split</button>
        <button class="small-btn" :class="{ on: adding === 'item' }" @click="adding = adding === 'item' ? null : 'item'"><UiGlyph name="plus" /> Item</button>
        <button class="small-btn" :class="{ on: adding === 'money' }" @click="adding = adding === 'money' ? null : 'money'"><UiGlyph name="plus" /> Money or goods</button>
      </div>
      <div v-if="adding === 'item'" class="loot-add">
        <input v-model="q" class="loot-input" type="search" placeholder="Find a magic item or your homebrew…" aria-label="Find a magic item" data-testid="loot-search" />
        <ul v-if="results.length" class="loot-results">
          <li v-for="e in results" :key="e.id"><button class="link-btn" :disabled="busy === 'add'" :data-testid="e.homebrew ? 'loot-result-homebrew' : 'loot-result'" @click="addItem(e)">{{ e.name }}<span class="card-hint"> {{ e.homebrew ? `homebrew · ${e.homebrew.pack.name}${e.homebrew.dmOnly ? ' · DM-only' : ''} · ` : '' }}{{ e.level ? `level ${e.level}` : '' }}{{ e.goldCost ? ` · ${gp(e.goldCost)}` : '' }}</span></button></li>
        </ul>
      </div>
      <div v-if="adding === 'money'" class="loot-add">
        <input v-model.number="moneyCount" class="loot-input loot-input--n" type="number" min="1" step="1" placeholder="how many" aria-label="How many" data-testid="loot-money-count" />
        <select v-model="moneyUnit" class="loot-select" aria-label="What it is" data-testid="loot-money-unit">
          <option value="gp">gp</option><option value="sp">sp</option><option value="cp">cp</option><option value="pp">pp</option><option value="ad">astral diamonds</option>
          <option value="gem">gems</option><option value="art">art objects</option><option value="">goods (name them)</option>
        </select>
        <input v-if="!moneyUnit" v-model="moneyName" class="loot-input" type="text" maxlength="120" placeholder="a silver idol" aria-label="What it is" data-testid="loot-money-name" />
        <input v-if="!moneyIsCoin" v-model.number="moneyValue" class="loot-input loot-input--gp" type="number" min="0" step="any" placeholder="gp each" aria-label="Worth of one (gp)" data-testid="loot-money-value" />
        <button class="small-btn" :disabled="busy === 'add' || !moneyReady" data-testid="loot-money-add" @click="addMoney">Add</button>
      </div>
      <div v-if="isOwner" class="loot-settings">
        <label><input type="checkbox" :checked="!claimsOff" data-testid="loot-claims-toggle" @change="setClaims(($event.target as HTMLInputElement).checked)" /> Players may claim items</label>
        <label>Magic items sell for
          <select class="loot-select" :value="saleRule" @change="setRule(($event.target as HTMLSelectElement).value as SaleRule)">
            <option value="rarity">their rarity's share (RC p.277)</option>
            <option value="fifth">one fifth of their price</option>
          </select>
        </label>
      </div>
    </template>

    <details v-if="sold.length" class="loot-sold">
      <summary class="card-hint">Sold: {{ sold.length }} row{{ sold.length === 1 ? '' : 's' }} for {{ gp(sold.reduce((s, r) => s + (r.soldFor ?? 0), 0)) }}</summary>
      <ul class="loot-list"><li v-for="r in sold" :key="r.id" class="card-hint" data-testid="loot-sold-row">{{ label(r) }} — {{ gp(r.soldFor ?? 0) }}</li></ul>
    </details>
  </div>
</template>

<style scoped>
.info-card { padding: 14px; background: var(--bg-secondary); border: 1px solid var(--border-primary); border-radius: var(--border-radius-md); margin-top: var(--space-4, 16px); }
.loot-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.card-label { font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase; color: var(--text-muted); margin-bottom: 6px; display: flex; align-items: center; gap: 4px; }
.card-hint { font-size: var(--text-2xs); color: var(--text-muted); margin: 0; }
.loot-list { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
.loot-list--out { opacity: 0.85; }
.loot-row { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; font-size: var(--text-base); }
.loot-name { flex: 1; min-width: 12rem; }
.loot-meta { display: block; }
.loot-link { color: var(--accent-gold, #c9a227); text-decoration: none; }
.loot-link:hover { text-decoration: underline; }
.loot-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.loot-tools, .loot-add, .loot-settings { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-top: 10px; font-size: var(--text-sm); color: var(--text-secondary); }
.loot-settings label { display: flex; align-items: center; gap: 6px; }
.loot-select, .loot-input {
  background: var(--bg-primary); color: var(--text-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); padding: 3px 6px; font-size: var(--text-xs);
}
.loot-input { min-width: 14rem; }
.loot-input--gp { min-width: 0; width: 6rem; }
.loot-input--n { min-width: 0; width: calc(4.5rem + var(--ns-width)); }
.loot-results { list-style: none; margin: 0; padding: 0; flex-basis: 100%; display: flex; flex-direction: column; gap: 2px; }
.small-btn { display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px; border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm); background: none; color: var(--text-muted); font-size: var(--text-xs); cursor: pointer; }
.small-btn:hover, .small-btn.on { background: var(--bg-hover); color: var(--text-primary); }
.small-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.link-btn { background: none; border: none; padding: 0; color: var(--accent-light, #9e7fcb); cursor: pointer; font-size: var(--text-sm); text-align: left; }
.link-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.loot-sold { margin-top: 10px; }
.loot-price { display: flex; align-items: center; gap: 4px 8px; flex-wrap: wrap; margin-top: 4px; font-size: var(--text-xs); color: var(--text-secondary); }
.loot-price-label { display: inline-flex; align-items: center; gap: 4px; }
.loot-price-reset { display: inline-flex; align-items: center; gap: 3px; font-size: var(--text-xs); }
.loot-input[aria-invalid="true"] { border-color: var(--accent-red); }
.loot-bad { font-size: var(--text-xs); color: var(--accent-red); }
.loot-awards { margin-top: 10px; }
</style>
