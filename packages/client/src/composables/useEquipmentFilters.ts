import { inferEquipmentSlot } from './equipmentSlot.js';
import { ref, computed, watch, onMounted } from 'vue';
import { useItemBrowserSubject } from './itemBrowserCharacter.js';
import { useSourceFilter } from './useSourceFilter.js';
import { useBuilderSourceFilter } from './useBuilderSourceFilter.js';
import { usePreferencesStore } from '../stores/preferences.js';
import { useBuilderHomebrew } from './useBuilderHomebrew.js';
import { homebrewRowMatches } from '../utils/homebrewWeapon.js';

export interface EquipmentItem {
  id: string;
  internalId: string;
  name: string;
  sourceBook: string;
  magicItemType: string | null;
  rarity: string | null;
  itemSlot: string | null;
  goldCost: number | null;
  level: number | null;
  shortDescription: string | null;
  /** Top-level entry category — 'armor' | 'weapon' | 'item' | 'gear' | etc. */
  category?: string;
  /** Armor sub-type — 'Shield' for shields, 'Plate' / 'Leather' / 'Cloth' /
   *  'Hide' / 'Chain' / 'Scale' for armor. The shield discriminator: shields
   *  are stored with category='armor' AND (for magic shields) magicItemType
   *  ='Armor' AND magicItemType=null (for mundane shields), but armorType
   *  ='Shield' uniquely identifies them. Used by inferEquipmentSlot. */
  armorType?: string | null;
  /** The compendium's 'Armor Category' — "Chain", "Plate", or a Mordenkainen's armor's own name ("Banded
   *  Mail"). What an armor proficiency is named by; armorType above is only "Light" / "Heavy" for base rows. */
  armorCategory?: string | null;
  /** At-a-glance stat chips for browse rows: the statblock's
   *  armor bonus ("6") and weapon damage ("1d8"). */
  armorBonus?: string | null;
  damage?: string | null;
  /** Server: the row's fields say it goes on a shield (an Armor field naming shields, or a Special that says
   *  the item can be one) — read by the shield enchant list, whose rows carry no fields. */
  shieldItem?: boolean;
  /** Server: this item row is a poison's own printing, listed in place of the poison row (Heroes of Shadow's
   *  "Lich Dust (paragon tier)", Dragon 423's Umber Dust) — with no price it reads "no price listed". */
  poisonTwin?: boolean;
}

const PAGE_SIZE = 100;

/**
 * Extra candidates and a rescue predicate for the Implement slot.
 *
 * The implement browse asks the API for `magicItemType=Implement` and then
 * keeps only rows whose slot INFERS to 'implement' — and `inferEquipmentSlot`
 * sends anything weapon-typed to 'mainHand' before it reaches an implement
 * branch. Both are right for printed implements and both are wrong for a
 * weapon-implement: a Songblade was never fetched, and a Totem-Blade longsword
 * would have been dropped even if it had been. The drawer supplies these so
 * the rows a character's declarations and features name can get in.
 */
export interface ImplementPoolHooks {
  /** Candidate rows beyond the implement query, fetched once per load. */
  fetchExtra?: () => Promise<EquipmentItem[]>;
  /** Keep a row the slot inference would drop. */
  keep?: (item: EquipmentItem) => boolean;
}

/** The Armor / Weapon browse's client-side type test: a magic template of that type, or a plain row of that
 *  category. A mundane homebrew weapon is listed with category 'weapon' (0.8.349, utils/homebrewWeapon.ts), so it
 *  passes here AND the base picker's no-magic-type test (`isPlainBaseRow`). */
export function typeFilterAdmits(item: { magicItemType?: string | null; category?: string | null }, type: 'Armor' | 'Weapon'): boolean {
  return item.magicItemType === type || String(item.category ?? '') === type.toLowerCase();
}

export function useEquipmentFilters(
  isProficient: (item: EquipmentItem) => boolean,
  implementPool?: ImplementPoolHooks,
) {
  // 0.8.353 (B-HBW3): who the browse is for — the builder's character, or the one picked in the table's item browser.
  const subject = useItemBrowserSubject();
  // The builder's character's "only my setting(s)" applies in the builder, not to the table's item browser.
  const plainSources = useSourceFilter();
  const builderSources = useBuilderSourceFilter();
  const excludeSourcesParam = computed(() => (subject.value.atTable
    ? plainSources.excludeSourcesParam.value
    : builderSources.excludeSourcesParam.value));
  const prefs = usePreferencesStore();
  const { mergeHomebrew } = useBuilderHomebrew();
  const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

  // ── State ──────────────────────────────────────────────────
  const equipment = ref<EquipmentItem[]>([]);
  const loadingEquipment = ref(false);
  const loadError = ref<string | null>(null);         // Non-null when the most recent load failed; surfaced in the drawer UI.
  const searchQuery = ref('');
  const typeFilter = ref<string | null>(null);
  /** Enchant/attach mode (ItemPickerDrawer with an enchantFor target):
   *  'Armor'/'Weapon' must query MAGIC TEMPLATES (magicItemType filter),
   *  not the base-item browse. The base-type special case below starved
   *  enchant mode down to whatever survived the alphabetical first page —
   *  a user's Bonemail offered exactly two (Cursed) armors. */
  const enchantMode = ref(false);
  const minLevelFilter = ref<number | null>(null);
  const maxLevelFilter = ref<number | null>(null);    // For level-range browsing (magic items)
  const baseGroupFilter = ref<string | null>(null);   // For weapons: e.g., "Heavy Blade"
  const baseArmorFilter = ref<string | null>(null);   // For armor: e.g., "Plate"
  const proficientOnly = ref(false);
  /** "Within budget" (a level-1 buyer drowning in 45k gp exotic
   *  armors) — server-side gold_cost cap, usually the character's remaining
   *  gold. null = off. */
  const goldMaxFilter = ref<number | null>(null);
  const equipmentTotal = ref(0);
  const loadingMore = ref(false);
  /** Exact base 'Armor Type' server filter ("Shield") — the shield slot's
   *  browse showed the entire armor category because CB files shields under
   *  Armor (tracker M8LJ9IRF). */
  const armorTypeExact = ref<string | null>(null);
  /** Off by default: hide "(Large)" weapon variants for Small/Medium
   *  characters. 4e rule — a Medium creature wields a Large one-handed
   *  weapon two-handed and cannot wield a Large two-handed weapon at all —
   *  so the shop showing them as plainly available by default was a trap
   *  for a normal-size buyer (69tnSgV3Aqo7oI6cDxrF). */
  const showLargeWeapons = ref(false);

  // Monotonic request token so out-of-order fetch resolutions can't overwrite
  // newer state. Every loadEquipment call captures `++activeRequestId`; any
  // resolution whose captured id no longer matches is dropped.
  let activeRequestId = 0;

  // ── Constants ──────────────────────────────────────────────
  const itemTypes = ['Armor', 'Weapon', 'Implement', 'Ki Focus', 'Neck', 'Head', 'Arms', 'Hands', 'Waist', 'Feet', 'Ring', 'Tattoo', 'Wondrous'];

  const WEAPON_GROUPS = [
    'Heavy Blade', 'Light Blade', 'Axe', 'Hammer', 'Mace', 'Pick', 'Flail',
    'Spear', 'Polearm', 'Staff', 'Bow', 'Crossbow', 'Sling', 'Unarmed',
  ];

  const ARMOR_TYPES = ['Cloth', 'Leather', 'Hide', 'Chain', 'Scale', 'Plate'];

  /** A character this size (or bigger) wields Large gear normally — the
   *  hide-by-default toggle only protects Small/Medium buyers. */
  const LARGE_OR_BIGGER = new Set(['large', 'huge', 'gargantuan', 'colossal']);
  const isLargeOrBigger = computed(() => LARGE_OR_BIGGER.has(String(subject.value.size).toLowerCase()));

  // ── API helpers ────────────────────────────────────────────
  // Slot-item categories: the data stores magic_item_type = '<Slot> Slot Item'
  // (e.g. "Neck Slot Item"), NOT the bare slot name the picker offers — so
  // filtering magicItemType='Neck' returned 0 rows and neck/head/etc. items
  // never appeared (tracker vkMdRqXQn5Uv6BsUWRkB). Filter these by item_slot
  // instead (exact match server-side; also catches Artifacts in the slot).
  // 'Wondrous' maps to its real magicItemType ("Wondrous Item" — no slot).
  const SLOT_ITEM_TYPES = new Set(['Neck', 'Head', 'Arms', 'Hands', 'Waist', 'Feet', 'Ring', 'Tattoo']);

  function buildEquipmentParams(): URLSearchParams {
    const isBaseType = (typeFilter.value === 'Armor' || typeFilter.value === 'Weapon') && !enchantMode.value;
    const params = new URLSearchParams({
      level: String(subject.value.level),
      limit: String(PAGE_SIZE),
    });
    if (typeFilter.value && !isBaseType) {
      if (SLOT_ITEM_TYPES.has(typeFilter.value)) {
        params.set('itemSlot', typeFilter.value);
      } else if (typeFilter.value === 'Wondrous') {
        params.set('magicItemType', 'Wondrous Item');
      } else {
        params.set('magicItemType', typeFilter.value);
      }
    }
    if (armorTypeExact.value) params.set('armorType', armorTypeExact.value);
    if (enchantMode.value) params.set('templatesOnly', 'true');
    // Enchant mode on the arms slot is a SHIELD's enchant list (ItemPickerDrawer maps a Shield target to 'Arms'):
    // the server adds the armor-typed rows whose Armor field names shields (Shield of Turathi Defiance).
    if (enchantMode.value && typeFilter.value === 'Arms') params.set('shieldEnchantments', 'true');
    if (searchQuery.value.trim()) params.set('search', searchQuery.value.trim());
    if (minLevelFilter.value && minLevelFilter.value > 0) params.set('minLevel', String(minLevelFilter.value));
    if (maxLevelFilter.value && maxLevelFilter.value > 0) params.set('maxLevel', String(maxLevelFilter.value));
    if (goldMaxFilter.value != null && goldMaxFilter.value >= 0) params.set('goldMax', String(Math.floor(goldMaxFilter.value)));

    // Drill-down filters: only send when the matching type is active
    // (Fixed: was previously inverted — sent weapon group when type was NOT Weapon)
    if (baseGroupFilter.value && typeFilter.value === 'Weapon') params.set('baseWeaponGroup', baseGroupFilter.value);
    if (baseArmorFilter.value && typeFilter.value === 'Armor') params.set('baseArmorType', baseArmorFilter.value);

    if (subject.value.raceName) params.set('raceName', subject.value.raceName);
    if (excludeSourcesParam.value) params.set('excludeSources', excludeSourcesParam.value);
    if (prefs.showHomebrew) params.set('includeHomebrew', 'true');

    // Deduped: different grant ids can share a display name, and these
    // lists ride the request wholesale.
    const armorProfs = [...new Set(subject.value.proficiencies.filter(p => p.toLowerCase().includes('armor')))];
    const weaponProfs = [...new Set(subject.value.proficiencies.filter(p =>
      p.toLowerCase().includes('weapon') || p.toLowerCase().includes('proficiency')
    ).filter(p => !p.toLowerCase().includes('armor') && !p.toLowerCase().includes('implement')))];
    if (armorProfs.length > 0) params.set('classArmorProf', armorProfs.join(','));
    if (weaponProfs.length > 0) params.set('classWeaponProf', weaponProfs.join(','));
    return params;
  }

  async function fetchEquipmentPage(offset: number): Promise<{ items: EquipmentItem[]; total: number }> {
    const params = buildEquipmentParams();
    params.set('offset', String(offset));
    // POST, not GET: proficiency lists + a big source-exclusion list once
    // pushed the query string past the URL/header caps — tables behind a
    // restricted source filter got hard 414/431s on every Browse
    // (Throrïn's session-0 party). The POST twin route has existed
    // server-side since the endpoint was built; the body has no such limit.
    const url = BASE ? `${BASE}/api/builder/equipment` : '/api/builder/equipment';
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(params)),
    });
    if (!res.ok) throw new Error(`Equipment fetch failed: ${res.status}`);
    const data = await res.json();
    const items: EquipmentItem[] = data.items || data;
    return { items: mergeHomebrew(items, 'equipment').filter(homebrewInQuery), total: data.total ?? items.length };
  }

  /** The same query with a few parameters overridden — the implement pool
   *  uses it to ask for weapon rows alongside the implement ones, with this
   *  browse's level band, sources and homebrew setting all still applied. */
  async function fetchEquipmentVariant(overrides: Record<string, string>): Promise<EquipmentItem[]> {
    const params = buildEquipmentParams();
    for (const [k, v] of Object.entries(overrides)) params.set(k, v);
    params.set('offset', '0');
    const url = BASE ? `${BASE}/api/builder/equipment` : '/api/builder/equipment';
    const res = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(params)),
    });
    if (!res.ok) throw new Error(`Equipment fetch failed: ${res.status}`);
    const data = await res.json();
    return mergeHomebrew((data.items || data) as EquipmentItem[], 'equipment').filter(homebrewInQuery);
  }

  /** 0.8.362 (rDFVv6dE): the search and level band the server applied to the official rows, applied to the
   *  homebrew rows merged into every page (utils/homebrewWeapon.ts homebrewRowMatches). */
  function homebrewInQuery(row: EquipmentItem): boolean {
    return homebrewRowMatches(row as never, { search: searchQuery.value, minLevel: minLevelFilter.value, maxLevel: maxLevelFilter.value });
  }

  // ── Load / pagination ──────────────────────────────────────
  async function loadEquipment() {
    const myId = ++activeRequestId;
    loadingEquipment.value = true;
    loadError.value = null;
    try {
      const { items, total } = await fetchEquipmentPage(0);
      if (myId !== activeRequestId) return; // a newer request has started — drop stale result
      equipment.value = items;
      equipmentTotal.value = total;
      // Implement slot: the rows a weapon-implement or a feature-granted
      // weapon lives in are not in the implement query at all. They join the
      // pool here; `keep` and the drawer's own filter decide what survives.
      if (typeFilter.value === 'Implement' && !enchantMode.value && implementPool?.fetchExtra) {
        try {
          const extra = await implementPool.fetchExtra();
          if (myId !== activeRequestId) return;
          const seen = new Set(equipment.value.map(i => i.id));
          const added = extra.filter(i => i.id && !seen.has(i.id));
          if (added.length) equipment.value = [...equipment.value, ...added];
        } catch { /* the implement browse degrades to the printed implements */ }
      }
    } catch (e) {
      if (myId !== activeRequestId) return; // a newer request has started — don't surface stale error
      console.error('Failed to load equipment:', e);
      loadError.value = e instanceof Error ? e.message : 'Failed to load equipment';
      // Reset list so a previous successful load can't mislead the user about what's currently shown.
      equipment.value = [];
      equipmentTotal.value = 0;
    } finally {
      if (myId === activeRequestId) loadingEquipment.value = false;
    }
  }

  const hasMoreEquipment = computed(() => equipment.value.length < equipmentTotal.value);

  async function loadMoreEquipment() {
    if (loadingMore.value || !hasMoreEquipment.value) return;
    loadingMore.value = true;
    try {
      const { items, total } = await fetchEquipmentPage(equipment.value.length);
      equipmentTotal.value = total;
      // Deduplicate: only add items we don't already have
      const existingIds = new Set(equipment.value.map(e => e.id));
      const newItems = items.filter(i => !existingIds.has(i.id));
      if (newItems.length === 0) {
        // Server returned no new items — we've exhausted all data
        equipmentTotal.value = equipment.value.length;
        return;
      }
      equipment.value = [...equipment.value, ...newItems];
    } catch (e) {
      console.error('Failed to load more equipment:', e);
    } finally {
      loadingMore.value = false;
    }
  }

  function onEquipmentScroll(e: Event) {
    const el = e.target as HTMLElement;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 200) {
      loadMoreEquipment();
    }
  }

  // ── Client-side filtering ─────────────────────────────────
  const filteredEquipment = computed(() => {
    let list = equipment.value;

    // Client-side type filter for Armor/Weapon (server doesn't filter these to avoid
    // excluding base items that have category='armor'/'weapon' but no magic_item_type)
    if (typeFilter.value === 'Armor') {
      list = list.filter(i => typeFilterAdmits(i, 'Armor'));
      // Client-side armor sub-filter (Leather, Cloth, Hide, Chain, Scale, Plate)
      if (baseArmorFilter.value) {
        const sub = baseArmorFilter.value.toLowerCase();
        list = list.filter(i => {
          const name = i.name.toLowerCase();
          if (name.includes(sub)) return true;
          return false;
        });
      }
    } else if (typeFilter.value === 'Weapon') {
      list = list.filter(i => typeFilterAdmits(i, 'Weapon'));
    }

    if (typeFilter.value === 'Implement') {
      // …or a row the character's own declarations and features admit: a
      // weapon-implement infers to 'mainHand', which is exactly right for
      // wielding it and exactly wrong for offering it here.
      list = list.filter(i => inferEquipmentSlot(i) === 'implement' || (implementPool?.keep?.(i) ?? false));
    }

    // Enchant mode lists magic TEMPLATES — they carry no armor/weapon
    // identity, so the proficiency filter (added for the owned-gear browse)
    // starved the list down to the odd cursed row, with the
    // prof toggle hidden to boot (a user's "only 2 curses" report).
    // Proficiency was already settled by the BASE item being enchanted.
    // Hide "(Large)" weapon variants by default for a Small/Medium
    // character — see showLargeWeapons above.
    if (!showLargeWeapons.value && !isLargeOrBigger.value) {
      list = list.filter(i => !/\(large\)/i.test(i.name));
    }

    if (!proficientOnly.value || enchantMode.value) return list;
    return list.filter(isProficient);
  });

  // ── Utility ────────────────────────────────────────────────
  function formatGold(cost: number | null, rarity?: string | null): string {
    if (cost == null) {
      if (rarity === 'Rare') return 'Artifact';
      return '--';
    }
    if (cost >= 1000) return `${(cost / 1000).toFixed(cost % 1000 === 0 ? 0 : 1)}k gp`;
    return `${cost} gp`;
  }

  // ── Watchers ───────────────────────────────────────────────

  // Reload when any server-relevant filter changes
  watch([typeFilter, excludeSourcesParam, () => prefs.showHomebrew, minLevelFilter, maxLevelFilter, goldMaxFilter, baseGroupFilter, baseArmorFilter, armorTypeExact], loadEquipment);

  // Reset drill-down filters when type changes (Weapon -> Armor shouldn't keep weapon group filter)
  watch(typeFilter, (newType) => {
    if (newType !== 'Weapon') baseGroupFilter.value = null;
    if (newType !== 'Armor') baseArmorFilter.value = null;
  });

  // Auto-load more pages when client-side filtering reduces the visible list below a
  // useful threshold but more data is available on the server.
  const MIN_VISIBLE = 10;
  watch(filteredEquipment, (list) => {
    if (list.length < MIN_VISIBLE && hasMoreEquipment.value && !loadingMore.value && !loadingEquipment.value) {
      loadMoreEquipment();
    }
  });

  // Debounce search input
  let searchTimeout: ReturnType<typeof setTimeout>;
  watch(searchQuery, () => {
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(loadEquipment, 300);
  });

  // Initial load
  onMounted(loadEquipment);

  // ── Public API ─────────────────────────────────────────────
  return {
    // State
    equipment,
    loadingEquipment,
    loadError,
    searchQuery,
    typeFilter,
    enchantMode,
    minLevelFilter,
    maxLevelFilter,
    baseGroupFilter,
    baseArmorFilter,
    armorTypeExact,
    proficientOnly,
    showLargeWeapons,
    isLargeOrBigger,
    goldMaxFilter,
    equipmentTotal,
    loadingMore,
    hasMoreEquipment,
    fetchEquipmentVariant,
    // Computed
    filteredEquipment,
    // Functions
    loadEquipment,
    loadMoreEquipment,
    onEquipmentScroll,
    formatGold,
    // Constants
    itemTypes,
    WEAPON_GROUPS,
    ARMOR_TYPES,
  };
}
