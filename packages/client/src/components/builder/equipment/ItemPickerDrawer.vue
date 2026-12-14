<script setup lang="ts">
/**
 * Item picker drawer — filtered item browser for a specific slot.
 * Opens when user clicks Browse on a slot row.
 * Shows items filtered by: slot type, level range, proficiency, search.
 */
import { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } from 'vue';
import { enchantmentCompatibility, restrictionFromSource, baseFromSource, loadCompatibilitySources, isShieldEnchantmentRow, type EnchantmentRestriction, type EnchantmentBase } from '../../../utils/enchantmentCompatibility.js';
import { IMPLEMENT_TYPES } from '../../../composables/equipmentSlot.js';
import { isPlainBaseRow } from '../../../composables/equipmentBase.js';
import { useBuilderV3Store } from '../../../stores/builder-v3.js';
import { useItemBrowserSubject } from '../../../composables/itemBrowserCharacter.js';
import { canUseAsImplement, fetchGrantedImplementRows, fetchRowDeclarations, implementProficiencyTypes, type RowDeclaration } from '../../../utils/weaplimentRules.js';
import { useEquipmentFilters, type EquipmentItem } from '../../../composables/useEquipmentFilters.js';
import { useEquipmentProficiency } from '../../../composables/useEquipmentProficiency.js';
import { SLOT_LABELS } from '../../../composables/useEquipmentSlots.js';
import { usePins, hoistPinnedEntries } from '../../../composables/usePins.js';
import { useWishlist, canWishlist } from '../../../composables/useWishlist.js';
import { defaultTier, foldTiers, tierOf, type TierRow as ItemTierRow } from '../../../utils/itemTiers.js';
import { api } from '../../../api/client.js';
import { homebrewIsTemplate } from '../../../utils/homebrewWeapon.js';

const props = defineProps<{
  slotType: string;        // 'armor', 'mainHand', 'implement', 'neck', 'gear', etc.
  magicItemLevel?: number; // If browsing magic items at a specific level
  /** Enchant mode: picking a magic template to APPLY to an equipped base
   *  item instead of replacing the slot ("Longsword" + "Flaming Weapon +1").
   *  type filters to magic entries of that kind (Weapon/Armor/Implement). */
  enchantFor?: ({ name: string; type: string; id?: string } & EnchantmentBase) | null;
  /** The character's remaining gold — enables the "Within budget" filter
   *  (a level-1 buyer alphabetically drowning in 45k gp exotics). */
  availableGold?: number | null;
  /** Base mode: picking the plain weapon/implement/armor an unbased magic
   *  template goes on (a user's "Goblin Totem +1" with no weapon). Only
   *  mundane rows are offered; canSkip = the template is being bought and
   *  may still be added without a base. */
  baseFor?: { name: string; kind: string; canSkip: boolean; templateId: string } | null;
  /** 0.8.351 (H-GIFT2): the table's item browser — one button with this label instead of Take / Buy (nothing is
   *  bought there; the host decides what picking an item does). */
  pickLabel?: string | null;
}>();

const emit = defineEmits<{
  select: [item: EquipmentItem];
  take: [item: EquipmentItem];
  preview: [item: EquipmentItem];
  close: [];
  /** Base mode: add the template without a base after all. */
  skipBase: [];
}>();

const { isProficient } = useEquipmentProficiency();
const { isPinned } = usePins();
// 0.8.363 (KEHaSnwt): the wishlist button on each row, and wishlisted items float up with the pinned ones
// (the same hoist and its same off switch) — what a player wants is what they look for here.
const wishlist = useWishlist();
function wishable(item: EquipmentItem): boolean {
  return !props.enchantFor && !props.baseFor && !props.pickLabel && wishlist.signedIn.value
    && canWishlist(item.category ?? 'item') && !String(item.id).startsWith('homebrew:');
}
const pinnedOrWished = (id: string): boolean => isPinned(id) || wishlist.isWishlisted(id);
const {
  equipment, filteredEquipment, loadingEquipment, loadError, searchQuery,
  typeFilter, enchantMode, minLevelFilter, maxLevelFilter, loadingMore, hasMoreEquipment,
  onEquipmentScroll, formatGold, loadEquipment, loadMoreEquipment, proficientOnly,
  armorTypeExact, goldMaxFilter, fetchEquipmentVariant, showLargeWeapons, isLargeOrBigger, WEAPON_GROUPS,
} = useEquipmentFilters(isProficient, {
  // Late-bound: both read state declared below, and neither runs during setup.
  fetchExtra: () => implementCandidatePool(),
  keep: (item) => implementAdmits(item),
});

// "Within budget" — server-side gold cap at the character's remaining gold.
const affordableOnly = ref(false);
watch(affordableOnly, (on) => {
  goldMaxFilter.value = on && props.availableGold != null
    ? Math.max(0, Math.floor(props.availableGold)) : null;
});
const showAffordableFilter = computed(() =>
  !props.enchantFor && props.availableGold != null);

/** Row stat chip: weapon damage or armor bonus, straight off the statblock. */
function statChip(item: EquipmentItem): string | null {
  if (item.damage) return item.damage;
  if (item.armorBonus) return `+${item.armorBonus} AC`;
  return null;
}

/** Slots where proficiency actually varies — weapons, armor, implements,
 *  and the unscoped 'gear' browse (Buy Gear / Wondrous Items from the Gear
 *  & Inventory section), which can hold any of those via its own type
 *  filter — xbR914N06Fow0GSjHbim: the toggle the slot rows have was simply
 *  missing from this one. (Neck/rings/wondrous are always usable; the
 *  toggle would be noise there.) */
const PROF_FILTER_SLOTS = new Set(['armor', 'mainHand', 'offHand', 'shield', 'weapon', 'implement', 'gear']);
const showProfFilter = computed(() => !props.enchantFor && PROF_FILTER_SLOTS.has(props.slotType));

/** The Large-weapon toggle only makes sense where weapons are browsed, and
 *  only for a Small/Medium character — a Large-or-bigger character always
 *  sees Large gear (it's their normal size), no toggle needed. */
const WEAPON_SLOTS = new Set(['mainHand', 'offHand', 'weapon']);
const showLargeWeaponFilter = computed(() =>
  !props.enchantFor && WEAPON_SLOTS.has(props.slotType) && !isLargeOrBigger.value);

// Map slot to the right type filter
const SLOT_TO_TYPE: Record<string, string> = {
  armor: 'Armor', mainHand: 'Weapon', offHand: 'Weapon', shield: 'Armor',
  implement: 'Implement', neck: 'Neck', head: 'Head', arms: 'Arms',
  hands: 'Hands', waist: 'Waist', feet: 'Feet', ring: 'Ring', ring2: 'Ring',
  tattoo: 'Tattoo', gear: '', weapon: 'Weapon', wondrous: 'Wondrous',
};

// Enchant mode: magic templates of the base item's kind only (the type
// filter alone also returns mundane bases — post-filter to magic entries).
// Implements: templates carry their SUBTYPE ("Holy Symbol", "Staff") as the
// type, so an equality check against 'Implement' matched nothing — superior
// implements were unenchantable.
// A thin slot list with the default level cap deserves an explanation —
// "almost no rings" (launch-day report) is 4e being 4e: rings are
// paragon-tier items, and the browse soft-caps at level + 4.
// 0.8.353 (B-HBW3): whoever the browse is for — the builder's character, or the one picked in the table's item browser.
const browseSubject = useItemBrowserSubject();
const softCapHint = computed(() =>
  !props.enchantFor && !maxLevelFilter.value && displayEquipment.value.length < 8
  // a table browser with nobody picked browses every level (itemBrowserCharacter NO_CHARACTER_LEVEL)
  && !(browseSubject.value.atTable && !browseSubject.value.name));

// ── The Implement browser ─────────────────────────────────────────────────
// It used to narrow to implement TYPES only in the enchant path, so browsing
// the implement slot itself offered armor, bracers, gloves and tattoos
// (ticket 8AFwGmCwcBk3f8bOc5nF: "Arcane Gelatinous Arm showing up there").
// It now asks the same question the sheet asks — can THIS character use this
// as an implement — through the same declaration service, so weapon-implements
// (songblades) and feature-granted ones (Totem Blade) are offered too, and a
// Fighter with no entitlement at all is offered none.
const implementStore = useBuilderV3Store();
const rowDeclarations = ref<Record<string, RowDeclaration>>({});

const browsingImplements = computed(() => !props.enchantFor && props.slotType === 'implement');
const implementTypes = computed(() => implementProficiencyTypes(implementStore.proficiencies));
const implementClassNames = computed(() => [
  implementStore.powerQueryClassName, implementStore.className,
  ...(implementStore.hybridClassNames ?? []),
].filter((c): c is string => !!c));

/**
 * Candidates the implement query cannot return.
 *
 * A weapon-implement is filed as a WEAPON (the Songblade's magicItemType is
 * "Weapon"), so `magicItemType=Implement` never asks for it; and a
 * feature-granted weapon is a specific row, named by the feature rather than
 * found by a filter. One extra page for the first, exact resolution for the
 * second. Failures are swallowed upstream: the browse degrades to the printed
 * implements it always offered.
 */
async function implementCandidatePool(): Promise<EquipmentItem[]> {
  // 0.8.304 (NS9wk21sBnRdVzBWfp3B): a staff is also a quarterstaff (RC p.274). The weapon groups
  // that are also implement types the character holds — Staff, for anyone with staff proficiency — are asked
  // for by group, since a mundane weapon is in neither the implement query nor the magic-weapon page above.
  // Only the primary rows: a double weapon's "- Secondary End" half is not a thing one buys.
  const groupsAsImplements = WEAPON_GROUPS.filter(g => implementTypes.value.has(g.toLowerCase()));
  // 0.8.311 (V1DQ8aOojYeRIu9MSQW9): the compendium files ki focuses under their OWN magic item type
  // ("Ki Focus"), not "Implement", so a monk's implement browse showed staves and never a ki focus. Asked for
  // by type when the character holds the proficiency; `canUseAsImplement` admits the rows by that type.
  const kiFocus = implementTypes.value.has('ki focus')
    ? fetchEquipmentVariant({ magicItemType: 'Ki Focus' }).catch(() => [] as EquipmentItem[])
    : Promise.resolve([] as EquipmentItem[]);
  const [magicWeapons, granted, kiFocuses, ...groupWeapons] = await Promise.all([
    fetchEquipmentVariant({ magicItemType: 'Weapon' }).catch(() => [] as EquipmentItem[]),
    fetchGrantedImplementRows(implementStore.implementGrantTargets, implementStore.level)
      .catch(() => [] as ReturnType<typeof Object>[] as EquipmentItem[]),
    kiFocus,
    ...groupsAsImplements.map(g => fetchEquipmentVariant({ magicItemType: 'Weapon', weaponGroup: g })
      .then(rows => rows.filter(r => !/ - Secondary End$/i.test(r.name)))
      .catch(() => [] as EquipmentItem[])),
  ]);
  return [...kiFocuses, ...magicWeapons, ...(granted as unknown as EquipmentItem[]), ...groupWeapons.flat()];
}

function implementAdmits(item: EquipmentItem): boolean {
  return canUseAsImplement(item, {
    implementTypes: implementTypes.value,
    classNames: implementClassNames.value,
    grantTargets: implementStore.implementGrantTargets,
    declaration: rowDeclarations.value[item.id] ?? null,
  });
}

// The rows' own fields settle most of the list; the weapon-implements need the
// service, which is asked once per page for the rows nothing else admitted.
// A failure leaves them out — this browser never invents an entitlement.
watch([browsingImplements, equipment], async ([browsing, rows]) => {
  if (!browsing || rows.length === 0) return;
  const ask = rows.filter(r => r.id && !(r.id in rowDeclarations.value) && !implementAdmits(r)).map(r => r.id);
  if (ask.length === 0) return;
  const got = await fetchRowDeclarations(ask);
  // Remember the misses too, so the same page is never asked about twice.
  rowDeclarations.value = { ...rowDeclarations.value, ...Object.fromEntries(ask.map(id => [id, got[id] ?? {}])) };
}, { immediate: true });

const displayEquipment = computed(() => {
  const hoist = (list: typeof filteredEquipment.value) => hoistPinnedEntries(list, pinnedOrWished);
  if (!props.enchantFor) {
    // CB files shields under the Armor category — the armor slot browse
    // showed shields and vice versa. The shield slot narrows
    // server-side (armorTypeExact below); the armor slot just drops the
    // Shield-typed rows.
    if (props.slotType === 'armor') {
      return hoist(filteredEquipment.value.filter(i => (i as any).armorType !== 'Shield'
        && (!props.baseFor || isPlainBaseRow(i))));
    }
    // Base mode: plain items only — a magic row is an item of its own and
    // cannot sit under another template.
    const plain = (list: typeof filteredEquipment.value) =>
      props.baseFor ? list.filter(isPlainBaseRow) : list;
    if (browsingImplements.value) {
      return hoist(plain(filteredEquipment.value.filter(implementAdmits)));
    }
    return hoist(plain(filteredEquipment.value));
  }
  if (props.enchantFor.type === 'Implement') {
    return hoist(filteredEquipment.value.filter(i => IMPLEMENT_TYPES.has((i.magicItemType || '').toLowerCase())));
  }
  // 0.8.306 (qKv0ZDy4lywYqCLymIMx): enchanting a light shield listed Magic Armor +1 and the
  // rest of the armor templates, none of which a shield can take. A magic shield is an ARMS SLOT ITEM —
  // the query asks for the arms slot and this drops the bracers, vambraces and bracelets it shares it with.
  if (props.enchantFor.type === 'Shield') {
    return hoist(filteredEquipment.value.filter(i => isShieldEnchantmentRow(i as never)));
  }
  // S11 (E2): a homebrew item is offered as an enchantment only when it is a
  // template — a homebrew weapon built on a base is an item of its own.
  // 0.8.362 (rDFVv6dE): a .part magic weapon is a template too (utils/homebrewWeapon.ts homebrewIsTemplate).
  return hoist(filteredEquipment.value.filter(i => i.magicItemType === props.enchantFor!.type
    && (!String(i.internalId ?? '').startsWith('homebrew:') || homebrewIsTemplate(i as never))));
});


const checkingCompatibility = ref(false);
const checkedBase = ref<EnchantmentBase>();
const restrictions = ref<Record<string, EnchantmentRestriction>>({});
let restrictionRevision = 0;
function compatibility(item: EquipmentItem) {
  return props.enchantFor ? enchantmentCompatibility(checkedBase.value ?? props.enchantFor, restrictions.value[item.internalId || item.id]) : { status: 'compatible', reason: '' };
}
// 0.8.303 (ROHuM0AXGK6wStpebVQv): enchanting a longsword listed every weapon enchantment, most of
// them greyed out (axe-only, bow-only…). Eligible-only is on by default in enchant mode; rows stay visible while
// the compatibility check is still running so the list never flashes empty.
const eligibleOnly = ref(true);

// Base mode: the same compatibility question asked the other way round —
// which of these plain rows can the template go on (Goblin Totem +1 takes a
// club, not a longsword). Unresolved rows stay listed; the apply step is the
// real gate and refuses with a reason.
const baseChecks = ref<Record<string, { status: string; reason: string }>>({});
let baseCheckRevision = 0;
watch(() => [props.baseFor, displayEquipment.value] as const, async ([bf, items]) => {
  const revision = ++baseCheckRevision;
  if (!bf?.templateId || !items.length) return;
  const ids = items.map(i => i.internalId || i.id).filter(id => id && !(id in baseChecks.value));
  if (!ids.length) return;
  try {
    const entries = await loadCompatibilitySources([bf.templateId, ...ids]);
    if (revision !== baseCheckRevision) return;
    const tpl = entries.find(e => e.internalId === bf.templateId || e.id === bf.templateId);
    const restriction = tpl?.specifics ? restrictionFromSource(tpl.specifics) : undefined;
    const next = { ...baseChecks.value };
    for (const id of ids) {
      const e = entries.find(x => x.internalId === id || x.id === id);
      if (!e?.specifics) continue;
      const r = enchantmentCompatibility(baseFromSource(e.specifics, e.name, e.internalId, e.id), restriction);
      next[id] = { status: r.status, reason: r.reason };
    }
    baseChecks.value = next;
  } catch { /* unresolved rows stay listed */ }
}, { immediate: true });
function baseIncompatible(item: EquipmentItem): string | null {
  if (!props.baseFor) return null;
  const c = baseChecks.value[item.internalId || item.id];
  return c?.status === 'incompatible' ? (c.reason || `${props.baseFor.name} cannot go on this.`) : null;
}

const shownEquipment = computed(() => {
  if (props.baseFor && eligibleOnly.value) return displayEquipment.value.filter(i => !baseIncompatible(i));
  return props.enchantFor && eligibleOnly.value
    ? displayEquipment.value.filter(i => checkingCompatibility.value || compatibility(i).status === 'compatible')
    : displayEquipment.value;
});

// ── One row per item, its enhancement tiers in a picker (0.8.325, Discord) ─────────────────────────
// "Magic Weapon +1 … +6" and "Command Circlet (heroic / paragon tier)" fold into ONE row (utils/itemTiers); Take /
// Buy / the unfolded text act on the tier picked. Presentation only: the list, its paging, the filters and the pins
// still work on the rows themselves.
type TierRow = ItemTierRow<EquipmentItem>;
const tierRows = computed<TierRow[]>(() => foldTiers(shownEquipment.value, isPinned));
/** The tier each folded row shows, by row key (the player's pick; otherwise `defaultTier`). */
const pickedTier = ref<Record<string, string>>({});
// 0.8.353 (B-HBW3): the level of whoever the browse is for (browseSubject, declared above).
const characterLevel = computed(() => browseSubject.value.level);
function tierItem(row: TierRow): EquipmentItem {
  if (row.members.length === 1) return row.members[0];
  return row.members.find(m => m.id === pickedTier.value[row.key]) ?? defaultTier(row.members, characterLevel.value);
}
function tierLabel(item: EquipmentItem): string {
  const t = tierOf(item.name);
  const price = item.goldCost == null ? 'no price' : formatGold(item.goldCost, item.rarity);
  return `${t?.label ?? item.name}${item.level ? ` · L${item.level}` : ''} · ${price}`;
}
function pickTier(row: TierRow, id: string): void {
  const was = tierItem(row);
  pickedTier.value = { ...pickedTier.value, [row.key]: id };
  // An unfolded row follows its tier: the text shown is the tier picked.
  if (expandedId.value === was.id && was.id !== id) {
    const next = row.members.find(m => m.id === id);
    if (next) { expandedId.value = null; void toggleDetail(next); }
  }
}

// ── Inline details (0.8.304, KyHoaY8QzENJSQ3bBWih) ───────────────────────────────────────────
// Tapping a row used to send its text to the page's detail pane, which sits BEHIND the drawer's scrim: greyed,
// unscrollable, unselectable. The row now also unfolds the card's own lines right under it — flavor, then the
// printed fields in book order — fetched once per entry and kept for the drawer's life. The pane still updates.
type DetailBlock = { flavor: string | null; lines: Array<[string, string]> };
const expandedId = ref<string | null>(null);
const detailCache = ref<Record<string, DetailBlock | 'loading' | 'error'>>({});
const DETAIL_ORDER = ['Enhancement', 'Critical', 'Property', 'Properties', 'Power', 'Damage', 'Proficiency Bonus', 'Group', 'Range', 'Hands Required',
  'Armor Bonus', 'Check', 'Speed', 'Minimum Enhancement Bonus', 'Item Slot', 'Weapon', 'Armor', 'Implement', 'Rarity', 'Weight', 'Requirement', 'Special'];
// ID / Name / SourceBook / Cost: the bookkeeping fields of the compendium's DM-section rows (the poisons) — the
// row already shows the name and the price, and their text lives in the description instead.
const DETAIL_SKIP = new Set(['Gold', 'Level', 'Magic Item Type', 'Class', 'Display', 'Full Text', 'Category', '_Item Category', 'Tier',
  'ID', 'Name', 'SourceBook', 'Cost']);
/** A field's text with its printed line breaks kept (CR, CR+tab, LF) and spaces collapsed inside each line. The
 *  compendium writes the book's power diamond as "*" ("Utility Power * At-Will"). */
function keepBreaks(text: string): string {
  return text.split(/\r\n?|\n/).map(l => l.replace(/\s+/g, ' ').trim()).filter(Boolean).join('\n')
    .replace(/ \* /g, ' ✦ ');
}
/** One printed line split into its sub-lines, each with its leading label ("Effect", "Malfunction") apart. */
function detailSegments(v: string): Array<{ label: string | null; text: string }> {
  return v.split('\n').map(part => {
    const m = /^([A-Z][A-Za-z ()]{1,30}):\s+(.*)$/.exec(part);
    return m ? { label: m[1], text: m[2] } : { label: null, text: part };
  });
}
function detailFrom(entry: { flavor?: string | null; fields?: Record<string, string> | null; description?: string | null }): DetailBlock {
  const f = entry.fields ?? {};
  const seen = new Set<string>();
  const lines: Array<[string, string]> = [];
  const push = (k: string): void => {
    const v = f[k];
    if (v == null || !String(v).trim() || seen.has(k) || DETAIL_SKIP.has(k) || k.startsWith('_')) return;
    // Line breaks stay: an item power prints its header, then Effect, Trigger, Malfunction… each on its own line,
    // the way the full card shows them (Discord 2026-09-29: the Blue Communicator's power read as one
    // squashed paragraph). Spaces inside a line still collapse.
    seen.add(k); lines.push([k, keepBreaks(String(v))]);
  };
  for (const k of DETAIL_ORDER) push(k);
  for (const k of Object.keys(f)) push(k);
  // A description-only entry (a poison's is HTML with its title in an <h1>): one line per paragraph or break, as
  // text — the tags used to print as they were.
  if (!lines.length && entry.description) {
    for (const part of String(entry.description).replace(/<h1[^>]*>[\s\S]*?<\/h1>/i, '').split(/<\/p>|<\/h2>|<br\s*\/?>/i)) {
      const text = part.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
      if (text) lines.push(['', text]);
    }
  }
  return { flavor: entry.flavor?.trim() || null, lines };
}
// 0.8.325 (Discord): below the desktop breakpoint the page's preview is a full-screen card laid OVER this
// drawer, and a tap opened it — every item meant open, read, close, tap the next. A tap there now only unfolds the
// row; the unfolded text carries a "Full card" button for the page's card. Desktop keeps the side pane updating (it
// sits beside the drawer, not over it). 1023px is the page's own overlay breakpoint (BuilderPage.vue).
const narrow = ref(false);
let narrowQuery: MediaQueryList | null = null;
const syncNarrow = (): void => { narrow.value = !!narrowQuery?.matches; };
onMounted(() => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
  narrowQuery = window.matchMedia('(max-width: 1023px)');
  syncNarrow();
  narrowQuery.addEventListener?.('change', syncNarrow);
});
onBeforeUnmount(() => { narrowQuery?.removeEventListener?.('change', syncNarrow); });
function openFullCard(item: EquipmentItem): void { emit('preview', item); }
async function toggleDetail(item: EquipmentItem, ev?: Event): Promise<void> {
  if (!narrow.value) emit('preview', item);
  if (expandedId.value === item.id) { expandedId.value = null; return; }
  expandedId.value = item.id;
  // Folding the row above can pull the tapped one up out of view on a phone: keep it where the finger is.
  const row = ev?.currentTarget instanceof HTMLElement ? ev.currentTarget : null;
  if (row && narrow.value) void nextTick(() => row.scrollIntoView?.({ block: 'nearest' }));
  if (detailCache.value[item.id]) return;
  detailCache.value = { ...detailCache.value, [item.id]: 'loading' };
  try {
    const { entry } = await api.getEntry(item.internalId?.startsWith('homebrew:') ? item.internalId : item.id);
    detailCache.value = { ...detailCache.value, [item.id]: detailFrom(entry as never) };
  } catch {
    detailCache.value = { ...detailCache.value, [item.id]: 'error' };
  }
}
watch(() => [props.enchantFor, displayEquipment.value] as const, async ([target, items]) => {
  const revision = ++restrictionRevision;
  checkedBase.value = undefined;
  checkingCompatibility.value = false;
  if (!target) return;
  const baseId = (target.internalId || target.id)?.split('#')[0];
  const ids = items.map(i => i.internalId || i.id).filter(id => !restrictions.value[id]);
  if (baseId && !ids.includes(baseId)) ids.push(baseId);
  if (!ids.length) return;
  checkingCompatibility.value = true;
  try {
    const entries = await loadCompatibilitySources(ids);
    if (revision !== restrictionRevision) return;
    const base = baseId ? entries.find(e => e.internalId === baseId || e.id === baseId) : undefined;
    if (base?.specifics) checkedBase.value = baseFromSource(base.specifics, base.name, base.internalId, base.id);
    const next = { ...restrictions.value };
    for (const id of ids) { const entry = entries.find(e => e.internalId === id); if (entry?.specifics) next[id] = restrictionFromSource(entry.specifics); }
    restrictions.value = next;
  } catch { /* Keep explicit unresolved state; apply remains unavailable. */ }
  finally { if (revision === restrictionRevision) checkingCompatibility.value = false; }
}, { immediate: true });

// Auto-set filters based on slot and optional magic item level
onMounted(() => {
  if (props.enchantFor) {
    enchantMode.value = true;
    // A shield's enchantments live in the arms slot, not under a magic item type of their own.
    typeFilter.value = props.enchantFor.type === 'Shield' ? 'Arms' : props.enchantFor.type;
    return;
  }
  if (props.magicItemLevel) {
    // Starting magic-item budget pick: the DMG rule is three items of
    // levels N+1 / N / N−1 with NO category restriction — the level is a
    // CAP, not an exact match. Locking the row to a slot type blocked
    // "use the Lv5 pick on a Bag of Holding" and hid implements behind
    // the "Weapon" row (Discord feedback). No type lock; search away.
    typeFilter.value = null;
    minLevelFilter.value = 1;
    maxLevelFilter.value = props.magicItemLevel;
    return;
  }
  const mapped = SLOT_TO_TYPE[props.slotType] ?? (props.slotType.startsWith('embedded') ? 'Weapon' : undefined);
  if (mapped !== undefined) {
    typeFilter.value = mapped || null;
  }
  // Shield slot: exact server-side narrowing to the Shield-typed armor rows
  // (the type filter alone returns the whole armor category).
  if (props.slotType === 'shield') armorTypeExact.value = 'Shield';
});

// The enchant kind was read ONCE, on mount. It survived only because every kind but Implement asked the
// same query; now that a shield asks the arms slot and armor asks the armor templates, a drawer that
// stays mounted while the target changes would keep the previous target's list (an armor target after a
// shield one came up empty). Re-arm the filter whenever the kind actually changes.
watch(() => props.enchantFor?.type, (kind) => {
  if (!kind) return;
  enchantMode.value = true;
  typeFilter.value = kind === 'Shield' ? 'Arms' : kind;
});

// Tall viewports broke pagination: the first page's client-filtered rows
// (~13 armors of 200 mixed items) neither overflowed the 80vh list nor sat
// below the auto-load threshold, so no scrollbar ever appeared and the
// scroll-triggered loader never fired — the alphabet ended at B
// (a user at 2560×1307, tracker M8LJ9IRF). Keep loading pages until
// the list actually overflows or the server runs dry; the watcher refires
// as pages append, so this converges without an explicit loop.
const listEl = ref<HTMLElement | null>(null);
/** 0.8.323 (Discord — Weapon of Speed): the rows the drawer SHOWS decide whether another page is wanted. In
 *  base mode the eligibility check hides most of a page after it lands ("Any ranged" keeps two of the first hundred
 *  weapons by name: Blowgun and Bola), and a two-row list neither overflows nor scrolls, so no further page was ever
 *  asked for and the browser read as "only blowgun and bola". Fewer than this many shown rows keeps paging while the
 *  server has more, and the check's own results refire it. */
const MIN_SHOWN = 10;
async function fillViewport() {
  await nextTick();
  const el = listEl.value;
  if (!el) return;
  // 0.8.325: counted in ROWS as drawn — a page of "+1 … +6" rows folds into a sixth of the rows (tierRows).
  const starved = tierRows.value.length < MIN_SHOWN;
  if ((el.scrollHeight <= el.clientHeight + 4 || starved)
    && hasMoreEquipment.value && !loadingMore.value && !loadingEquipment.value) {
    loadMoreEquipment();
  }
}
watch([displayEquipment, shownEquipment, tierRows, baseChecks, loadingMore], fillViewport, { immediate: true });

const title = computed(() => {
  if (props.enchantFor?.type === 'Dragonshard Augment') return `Attach shard to ${props.enchantFor.name}`;
  if (props.enchantFor) return `Enchant ${props.enchantFor.name}`;
  if (props.baseFor) return `Pick the ${props.baseFor.kind} for ${props.baseFor.name}`;
  if (props.magicItemLevel) return `Browse magic items (up to Lv${props.magicItemLevel})`;
  return `Browse ${SLOT_LABELS[props.slotType] || 'Equipment'}`;
});

// Slot-type filter for the unlocked browse modes (magic-item budget picks
// and general gear) — the slot rows lock the type themselves, but "search
// everything" had no way to narrow to, say, feet items.
// Poison: the DM-section poisons (DMG, Heroes of Shadow) the gear list now carries — the server maps the type to
// that category.
const TYPE_OPTIONS = ['Weapon', 'Armor', 'Implement', 'Neck', 'Head', 'Arms', 'Hands', 'Waist', 'Feet', 'Ring', 'Tattoo', 'Wondrous', 'Poison'];
// 0.8.363 (0xsHj4Ov): the mundane kinds — the server lists each by the row's printed Category
// (services/builder.ts MUNDANE_GEAR_GROUPS / ITEM_TYPE_GROUPS; these names are its keys).
const MUNDANE_TYPE_OPTIONS = ['Adventuring Gear', 'Ammunition', 'Mounts and Vehicles', 'Food, Drink and Lodging', 'Musical Instruments', 'Buildings', 'Alchemical Items', 'Consumables'];
const showTypeFilter = computed(() =>
  !props.enchantFor && (props.magicItemLevel != null || props.slotType === 'gear'));
/** The mundane kinds belong to the general gear browse; a magic-item budget pick is capped by item level, which
 *  mundane gear does not have. */
const showMundaneTypes = computed(() => props.slotType === 'gear' && props.magicItemLevel == null);

// Enchantment browsing keeps the base type locked but still permits a level band.
const showLevelFilter = computed(() => showTypeFilter.value || !!props.enchantFor);
function clampLevel(raw: string): number | null {
  const n = parseInt(raw, 10);
  if (Number.isNaN(n) || n < 1) return null;
  return Math.min(30, n);
}
</script>

<template>
  <div class="item-picker">
    <div class="picker-header">
      <h4 class="picker-title">{{ title }}</h4>
      <button class="picker-close" @click="emit('close')" aria-label="Close">&times;</button>
    </div>

    <div class="picker-search">
      <input
        v-model="searchQuery"
        type="text"
        placeholder="Search items..."
        class="search-input"
        aria-label="Search items"
      />
      <label v-if="enchantFor || baseFor" class="prof-toggle" :title="baseFor ? 'Hide items this enchantment cannot go on' : 'Hide enchantments this item cannot take'">
        <input type="checkbox" v-model="eligibleOnly" />
        <span>Eligible only</span>
      </label>
      <label v-if="showProfFilter" class="prof-toggle" :title="'Hide items your class isn\'t proficient with'">
        <input type="checkbox" v-model="proficientOnly" />
        <span>Proficient only</span>
      </label>
      <label
        v-if="showLargeWeaponFilter"
        class="prof-toggle"
        :title="'A Medium creature wields a Large one-handed weapon two-handed, and cannot wield a Large two-handed weapon at all. Off by default.'"
      >
        <input type="checkbox" v-model="showLargeWeapons" />
        <span>Show Large weapons</span>
      </label>
      <label v-if="showAffordableFilter" class="prof-toggle" :title="'Only items you can pay for right now'">
        <input type="checkbox" v-model="affordableOnly" />
        <span>Within budget ({{ formatGold(Math.max(0, Math.floor(availableGold ?? 0)), null) }})</span>
      </label>
      <select
        v-if="showTypeFilter"
        v-model="typeFilter"
        class="type-select"
        aria-label="Filter by item type"
      >
        <option :value="null">All types</option>
        <optgroup v-if="showMundaneTypes" label="Gear and supplies">
          <option v-for="t in MUNDANE_TYPE_OPTIONS" :key="t" :value="t">{{ t }}</option>
        </optgroup>
        <optgroup label="Equipment and magic items">
          <option v-for="t in TYPE_OPTIONS" :key="t" :value="t">{{ t }}</option>
        </optgroup>
      </select>
      <!-- Level band (an L5 creation browse lists everything L1-6;
           a user wants "levels 4-6"). Server-side min/max already existed —
           this just exposes them. -->
      <span v-if="showLevelFilter" class="level-band" title="Show items in this level range">
        <span class="level-band-label">Lv</span>
        <input class="level-input" type="number" min="1" max="30" :value="minLevelFilter ?? ''"
          placeholder="1" aria-label="Minimum item level"
          @change="minLevelFilter = clampLevel(($event.target as HTMLInputElement).value)" />
        <span class="level-band-dash">–</span>
        <input class="level-input" type="number" min="1" max="30" :value="maxLevelFilter ?? ''"
          placeholder="30" aria-label="Maximum item level"
          @change="maxLevelFilter = clampLevel(($event.target as HTMLInputElement).value)" />
      </span>
    </div>

    <div v-if="baseFor" class="picker-base-note">
      <span>{{ baseFor.name }} is an enchantment: it goes on a plain {{ baseFor.kind }}. Buy or take one below and the enchantment is applied to it.</span>
      <button v-if="baseFor.canSkip" type="button" class="picker-base-skip" @click="emit('skipBase')">Add without a base</button>
    </div>

    <div ref="listEl" class="picker-list" @scroll="onEquipmentScroll">
      <div v-if="loadingEquipment" class="picker-loading">
        <div class="loading-spinner" />
      </div>
      <div v-else-if="loadError" class="picker-error" role="alert">
        <div class="picker-error-title">Couldn't load items</div>
        <div class="picker-error-msg">{{ loadError }}</div>
        <button class="picker-error-retry" @click="loadEquipment()">Retry</button>
      </div>
      <template v-else>
        <!-- Use a div with role=button (not <button>) so we can nest the info
             <button> inside without violating the HTML spec / Vue's
             "<button> cannot be child of <button>" warning. -->
        <template v-for="row in tierRows" :key="row.key">
        <template v-for="item in [tierItem(row)]" :key="item.id">
        <div
          class="picker-item"
          :class="{ expanded: expandedId === item.id }"
          role="button"
          tabindex="0"
          :aria-expanded="expandedId === item.id"
          @click="toggleDetail(item, $event)"
          @keydown.enter.prevent="toggleDetail(item, $event)"
          @keydown.space.prevent="toggleDetail(item, $event)"
        >
          <div class="picker-item-info">
            <span class="picker-item-name" :title="item.name">{{ row.members.length > 1 ? row.base : item.name }}</span>
            <!-- 0.8.325: the item's enhancement tiers, one row. -->
            <select
              v-if="row.members.length > 1"
              class="picker-tier-select"
              :value="item.id"
              :aria-label="`Tier of ${row.base}`"
              @click.stop
              @keydown.stop
              @change="pickTier(row, ($event.target as HTMLSelectElement).value)"
            >
              <option v-for="m in row.members" :key="m.id" :value="m.id">{{ tierLabel(m) }}</option>
            </select>
            <span v-if="enchantFor && compatibility(item).status !== 'compatible'" class="picker-item-desc">{{ checkingCompatibility ? 'Checking compatibility…' : compatibility(item).status === 'unresolved' ? 'Compatibility unavailable' : compatibility(item).reason }}</span>
            <span v-if="baseIncompatible(item)" class="picker-item-desc">{{ baseIncompatible(item) }}</span>
            <span v-if="item.shortDescription" class="picker-item-desc">{{ item.shortDescription }}</span>
          </div>
          <span v-if="statChip(item)" class="picker-item-stat">{{ statChip(item) }}</span>
          <span v-if="item.level" class="picker-item-level">L{{ item.level }}</span>
          <!-- A poison whose Cost prints no number (every assassin poison — made with Poison Use, not bought) has no
               price, not a price of 0; it can still be taken. The same for the item row a poison is listed as
               (Heroes of Shadow's "Lich Dust (paragon tier)"). -->
          <span class="picker-item-cost">{{ item.goldCost == null && (item.magicItemType === 'Poison' || item.poisonTwin) ? 'no price listed' : formatGold(item.goldCost, item.rarity) }}</span>
          <button
            v-if="wishable(item)"
            type="button"
            class="picker-wish-btn"
            :class="{ 'picker-wish-btn--on': wishlist.isWishlisted(item.id) }"
            :aria-pressed="wishlist.isWishlisted(item.id)"
            :aria-label="wishlist.isWishlisted(item.id) ? `Take ${item.name} off your wishlist` : `Add ${item.name} to your wishlist`"
            :title="wishlist.isWishlisted(item.id) ? 'On your wishlist (your DM sees the party\'s lists). Click to take it off' : 'Add to your wishlist: your DM sees the party\'s lists when planning treasure'"
            @click.stop="wishlist.toggle({ id: item.id, internalId: item.internalId, name: item.name, category: item.category ?? 'item', level: item.level, goldCost: item.goldCost })"
          ><UiGlyph name="gift" /></button>
          <button
            v-if="!pickLabel"
            type="button"
            class="picker-take-btn"
            :disabled="compatibility(item).status !== 'compatible'"
            @click.stop="emit('take', item)"
            :aria-label="enchantFor ? `Apply ${item.name} without paying` : `Take ${item.name} without paying (found or gifted gear)`"
            title="Add without paying — found or gifted gear"
          >Take</button>
          <button
            type="button"
            class="picker-add-btn"
            :disabled="compatibility(item).status !== 'compatible'"
            @click.stop="emit('select', item)"
            :aria-label="pickLabel ? `${pickLabel} ${item.name}` : enchantFor ? `Apply ${item.name}` : `Buy ${item.name}`"
          >{{ pickLabel || (enchantFor ? 'Apply' : 'Buy') }}</button>
        </div>
        <div v-if="expandedId === item.id" class="picker-item-detail" @click.stop>
          <template v-if="detailCache[item.id] === 'loading' || !detailCache[item.id]"><span class="picker-detail-muted"><UiLoading /></span></template>
          <template v-else-if="detailCache[item.id] === 'error'"><span class="picker-detail-muted">Details unavailable.</span></template>
          <template v-else>
            <p v-if="(detailCache[item.id] as any).flavor" class="picker-detail-flavor">{{ (detailCache[item.id] as any).flavor }}</p>
            <p v-for="[k, v] in (detailCache[item.id] as any).lines" :key="k + v" class="picker-detail-line"><strong v-if="k">{{ k }}:</strong> <template v-for="(seg, si) in detailSegments(v)" :key="si"><br v-if="si > 0" /><strong v-if="seg.label">{{ seg.label }}:</strong> {{ seg.text }}</template></p>
            <p v-if="!(detailCache[item.id] as any).lines.length && !(detailCache[item.id] as any).flavor" class="picker-detail-muted">No printed text on this entry.</p>
          </template>
          <button v-if="narrow" type="button" class="picker-detail-full" @click.stop="openFullCard(item)" :aria-label="`Open the full card for ${item.name}`">Full card</button>
        </div>
        </template>
        </template>
        <div v-if="shownEquipment.length === 0" class="picker-empty">
          No items found for this slot
        </div>
        <div v-if="softCapHint" class="picker-hint">
          Showing items up to {{ browseSubject.name ? `${browseSubject.name}'s` : 'your' }} level + 4.
          {{ slotType.startsWith('ring')
            ? 'Most rings are paragon-tier (level 14+) — raise the max level filter to browse them.'
            : 'Raise the max level filter to browse higher-level gear.' }}
        </div>
        <div v-if="loadingMore" class="picker-loading-more">Loading more...</div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.item-picker {
  display: flex;
  flex-direction: column;
  /* Flex child of .picker-container (max-height:80vh). min-height:0 lets it
   * shrink below its content height so .picker-list becomes the scroll
   * surface — without it the list grows past the container cap and the
   * bottom is clipped ("can't scroll the equipment menu" bug). */
  flex: 1 1 auto;
  min-height: 0;
  background: var(--bg-secondary);
}

.prof-toggle {
  display: flex; align-items: center; gap: 6px; margin-top: 6px;
  font-size: var(--text-xs); color: var(--text-muted);
  cursor: pointer; user-select: none;
}
.prof-toggle input { accent-color: var(--accent-gold); }

.type-select {
  margin-top: 6px; width: 100%; min-height: 40px; padding: 6px 10px;
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); color: var(--text-primary);
  font-size: var(--text-sm);
}
.type-select:focus { border-color: var(--accent-gold); outline: none; }

.level-band {
  margin-top: 6px; display: inline-flex; align-items: center; gap: 4px;
  color: var(--text-secondary); font-size: var(--text-sm);
}
.level-band-label { opacity: 0.8; }
.level-band-dash { opacity: 0.6; }
.level-input {
  width: 52px; min-height: 40px; padding: 6px 8px;
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); color: var(--text-primary);
  font-size: var(--text-sm);
}
.level-input:focus { border-color: var(--accent-gold); outline: none; }

.picker-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--border-primary);
  flex-shrink: 0;
}

.picker-title {
  font-size: var(--text-base);
  font-weight: 600;
  color: var(--text-primary);
  margin: 0;
}

.picker-close {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: var(--text-xl);
  cursor: pointer;
  border-radius: var(--border-radius-sm);
}
.picker-close:hover { color: var(--text-primary); background: var(--bg-hover); }

.picker-search {
  padding: var(--space-2) var(--space-3);
  border-bottom: 1px solid var(--border-subtle);
  flex-shrink: 0;
}

.search-input {
  width: 100%;
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  font-size: var(--text-sm);
  min-height: 40px;
}
.search-input:focus { border-color: var(--accent-gold); outline: none; }
.search-input::placeholder { color: var(--text-muted); }

.picker-list {
  flex: 1 1 auto;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 1px;
  background: var(--border-subtle);
}

.picker-item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: none;
  border-left: 3px solid transparent;
  cursor: pointer;
  text-align: left;
  min-height: 44px;
  transition: background 0.15s ease, border-color 0.15s ease;
  width: 100%;
  /* 0.8.362 (rDFVv6dE — "several result rows overlapped"): the list is a scrolling flex column, and a row
   * taller than 44px (a tier picker, a "Requires …" line) shrank back to min-height once the list overflowed, its
   * lower lines drawn under the next row. The phone rule below already had this; every width needs it. */
  flex-shrink: 0;
}
.picker-item:hover {
  background: var(--bg-hover);
  border-left-color: rgba(196,163,90,0.25);
}

.picker-item-info {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.picker-item-name {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

/* Phones: the name gets its own full-width line and the level, price and
 * buttons wrap under it — "Eberron Shard of A…" / "Eberron Shard of R…"
 * could not be told apart. */
@media (max-width: 640px) {
  /* flex-shrink 0: the list is a scrolling flex column, and a wrapped row
   * shrank back to min-height with its second line under the next row. */
  .picker-item { flex-wrap: wrap; justify-content: flex-end; row-gap: 4px; flex-shrink: 0; }
  .picker-item-info { flex: 1 1 100%; }
  .picker-item-name { white-space: normal; overflow: visible; text-overflow: clip; overflow-wrap: anywhere; }
  .picker-item-desc { white-space: normal; }
}

.picker-base-note {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-xs);
  color: var(--text-secondary);
  background: rgba(196, 163, 90, 0.08);
  border-bottom: 1px solid var(--border-subtle);
}
.picker-base-note span { flex: 1 1 200px; }
.picker-base-skip {
  font-size: var(--text-xs);
  padding: 2px 10px;
  min-height: 28px;
  color: var(--text-muted);
  background: transparent;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  cursor: pointer;
}

.picker-item.expanded { background: var(--bg-secondary); }
.picker-item-detail {
  padding: var(--space-2) var(--space-3) var(--space-3) calc(var(--space-3) + 3px);
  background: var(--bg-secondary);
  border-left: 3px solid var(--accent-gold);
  font-size: var(--text-sm);
  line-height: 1.45;
  color: var(--text-secondary);
  user-select: text;
  cursor: text;
  flex-shrink: 0;
}
.picker-detail-flavor { margin: 0 0 var(--space-2); font-style: italic; color: var(--text-muted); }
.picker-detail-line { margin: 0 0 4px; white-space: normal; }
.picker-detail-line strong { color: var(--text-primary); font-weight: 600; }
.picker-detail-muted { font-size: var(--text-xs); color: var(--text-muted); }
/* 0.8.325: the tier picker of a folded row (Magic Weapon +1 … +6 as one row). */
.picker-tier-select {
  align-self: flex-start; margin-top: 2px; max-width: 100%; min-height: 28px; padding: 2px 6px;
  background: var(--bg-surface); border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  color: var(--text-secondary); font-size: var(--text-xs);
}
.picker-tier-select:focus { border-color: var(--accent-gold); outline: none; }
/* 0.8.325: the page's full card, one tap away, below the unfolded text (narrow screens only). */
.picker-detail-full {
  display: inline-flex; align-items: center; justify-content: center;
  margin-top: var(--space-2); min-height: 40px; padding: 0 var(--space-3);
  background: transparent; border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  color: var(--text-secondary); font-size: var(--text-sm); cursor: pointer;
}
.picker-detail-full:hover, .picker-detail-full:focus-visible { border-color: var(--accent-gold); color: var(--text-primary); }
.picker-item-desc {
  font-size: var(--text-xs);
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.picker-item-level {
  font-size: var(--text-xs);
  color: var(--text-muted);
  white-space: nowrap;
  flex-shrink: 0;
}

.picker-item-stat {
  font-size: var(--text-xs);
  color: var(--text-secondary);
  background: var(--bg-hover);
  border-radius: var(--border-radius-sm);
  padding: 1px 6px;
  white-space: nowrap;
  flex-shrink: 0;
}

.picker-item-cost {
  font-size: var(--text-xs);
  color: var(--accent-gold);
  font-weight: 600;
  white-space: nowrap;
  flex-shrink: 0;
}

.picker-add-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  align-self: center;     /* keep inside the row's content area */
  min-width: 56px;
  min-height: 28px;
  padding: 2px 12px;
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--accent-gold);
  background: rgba(196, 163, 90, 0.12);
  border: 1px solid rgba(196, 163, 90, 0.35);
  border-radius: var(--border-radius-sm);
  cursor: pointer;
  flex-shrink: 0;
  transition: all 0.15s ease;
}
.picker-add-btn:hover,
.picker-add-btn:focus-visible {
  background: rgba(196, 163, 90, 0.24);
  border-color: var(--accent-gold);
  color: var(--text-primary);
  outline: none;
}

.picker-wish-btn {
  display: inline-flex; align-items: center; justify-content: center; align-self: center;
  min-width: 28px; min-height: 28px; padding: 0;
  color: var(--text-muted); background: transparent; border: 1px solid transparent;
  border-radius: var(--border-radius-sm); cursor: pointer; flex-shrink: 0;
}
.picker-wish-btn:hover { border-color: var(--border-primary); color: var(--accent-blue); }
.picker-wish-btn--on { color: var(--accent-blue); }
@media (pointer: coarse) { .picker-wish-btn { min-width: 40px; min-height: 40px; } }
.picker-take-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  align-self: center;
  min-width: 48px;
  min-height: 28px;
  padding: 2px 10px;
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-muted);
  background: transparent;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  cursor: pointer;
  flex-shrink: 0;
  transition: all 0.15s ease;
}
.picker-take-btn:hover,
.picker-take-btn:focus-visible {
  border-color: var(--text-secondary);
  color: var(--text-primary);
  background: var(--bg-hover);
  outline: none;
}
.picker-item:focus-visible {
  outline: 2px solid var(--accent-gold);
  outline-offset: -2px;
}

.picker-empty {
  padding: var(--space-6) var(--space-4);
  text-align: center;
  color: var(--text-muted);
  font-size: var(--text-sm);
  background: var(--bg-surface);
}
.picker-hint {
  padding: var(--space-3) var(--space-4);
  color: var(--text-muted);
  font-size: var(--text-xs);
  font-style: italic;
  background: var(--bg-surface);
  border-top: 1px solid var(--border-subtle, #242424);
}

.picker-error {
  padding: var(--space-5) var(--space-4);
  text-align: center;
  background: var(--bg-surface);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  align-items: center;
}
.picker-error-title {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-primary);
}
.picker-error-msg {
  font-size: var(--text-xs);
  color: var(--text-muted);
  word-break: break-word;
  max-width: 100%;
}
.picker-error-retry {
  margin-top: var(--space-2);
  padding: var(--space-2) var(--space-4);
  background: var(--bg-hover);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
  cursor: pointer;
  min-height: 36px;
}
.picker-error-retry:hover { border-color: var(--accent-gold); }

.picker-loading {
  display: flex;
  justify-content: center;
  padding: var(--space-6);
  background: var(--bg-surface);
}

.picker-loading-more {
  padding: var(--space-3);
  text-align: center;
  color: var(--text-muted);
  font-size: var(--text-xs);
  background: var(--bg-surface);
}

.loading-spinner {
  width: 24px;
  height: 24px;
  border: 2px solid var(--border-primary);
  border-top-color: var(--accent-gold);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}
@keyframes spin { to { transform: rotate(360deg); } }
button:disabled { opacity: .45; cursor: not-allowed; }
</style>
