<script setup lang="ts">
/**
 * Equipment step — slot-driven character outfitting tool.
 *
 * Three sections: Equipment Slots, Gear & Inventory, Magic Items.
 * No alphabetical item dump — browsing is always slot-scoped via ItemPickerDrawer.
 */
import { ref, computed, watch } from 'vue';
import { recoveryBaseName, canRecoverEquipmentBase, composeRecoveredEquipment, carryTemplateRowOntoBase, settleCarriedBase, isPlainBaseRow } from '../../../composables/equipmentBase.js';
import { restrictionFromSource, enchantmentCompatibility, baseFromSource, loadCompatibilitySources } from '../../../utils/enchantmentCompatibility.js';
import { homebrewEnhancement, homebrewItemDetail } from '../../../utils/homebrewWeapon.js';
import { useBuilderV3Store } from '../../../stores/builder-v3.js';
import { useEquipmentRecommendations } from '../../../composables/useEquipmentRecommendations.js';
import { useBreakpoints } from '../../../composables/useBreakpoints.js';
import { useEquipmentSlots } from '../../../composables/useEquipmentSlots.js';
import { enchantTemplateTypeFor, heldImplementHandNote, IMPLEMENT_TYPES } from '../../../composables/equipmentSlot.js';
import { useEquipmentProficiency } from '../../../composables/useEquipmentProficiency.js';
import { type EquipmentItem } from '../../../composables/useEquipmentFilters.js';
import { useToast } from '../../../composables/useToast.js';
import { baseEntryId } from '../../../utils/entryId.js';
import { resolveHomebrewBase as resolveHomebrewBaseUtil } from '../../../utils/homebrewItemBase.js';
import { composeItemDisplayName } from '../../../utils/itemName.js';
import { isImplementCapable, fetchFields } from '../../../composables/usePowerMath.js';
import { rowDamageTypeSwitches, type DamageTypeSwitchOption } from '../../../utils/damageTypeSwitch.js';
import { buildPropertyEffects } from '@heroic4e/shared/rules/itemProperties.js';
import { computeSpentGold } from '../../../composables/equipmentGold.js';
import { computePurse } from '../../../utils/coinLedger.js';
import { kiFocusProficiencyHint } from '../../../utils/kiFocusAttunement.js';
import { MASTERWORK_ARMOR_LADDERS, masterworkRungFor } from '@heroic4e/shared/rules/masterworkArmor.js';
import { getDmg1StartingBudget } from '@heroic4e/shared/rules/constants.js';
import { canEmbedWeapon, embeddedSlotCount, embeddedSlotIds, isEmbeddedSlot, isShuriken, SHURIKEN_MAX_PER_SLOT } from '@heroic4e/shared/rules/embedding.js';
import { canWieldAtSize, occupiesBothHands, versatileForcedTwoHanded } from '@heroic4e/shared/rules/smallWielder.js';
import GoldBudgetBar from '../equipment/GoldBudgetBar.vue';
import EquipmentSlotRow from '../equipment/EquipmentSlotRow.vue';
import ItemEffectChips from '../../cards/ItemEffectChips.vue';
import GearSection from '../equipment/GearSection.vue';
import MagicItemSection from '../equipment/MagicItemSection.vue';
import ItemPickerDrawer from '../equipment/ItemPickerDrawer.vue';

const toast = useToast();
const { isMobile } = useBreakpoints();
const emit = defineEmits<{
  next: [];
  preview: [entryId: string, entryName: string];
}>();
const store = useBuilderV3Store();

/** 0.8.351 (B-RULES2, decision 13): the attune box — refused without ki focus proficiency (the checkbox is put back). */
function onKiAttune(ev: Event): void {
  const box = ev.target as HTMLInputElement;
  if (!store.setKiFocusAttuned(box.checked)) box.checked = store.kiFocusAttuned;
}
const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

// ── Damage-type switch (0.8.362, 7FwMjqsL) ─────────
// A held weapon or implement whose own text lets it change its damage ("All damage dealt by this weapon is cold
// damage", Frost Weapon) gets a switch under its row; the choice is saved on the row and the power math treats that
// item's attacks as dealing the type (utils/damageTypeSwitch.ts, usePowerMath.retypeFor).
const damageSwitchOptions = ref<Record<string, DamageTypeSwitchOption[]>>({});
async function switchFieldsOf(entryId: string): Promise<Record<string, string>> {
  if (entryId.startsWith('homebrew:')) {
    const { getHomebrewEntryDetail } = await import('../../../utils/homebrewResolve.js');
    return ((await getHomebrewEntryDetail(entryId)).entry.fields ?? {}) as Record<string, string>;
  }
  return fetchFields(baseEntryId(entryId));
}
watch(() => store.selectedEquipmentList
  .filter(e => e.equippedSlot === 'mainHand' || e.equippedSlot === 'offHand' || e.equippedSlot === 'implement')
  .map(e => `${e.id}|${e.enchantment?.id ?? ''}`).join(','), async () => {
  const rows = store.selectedEquipmentList.filter(e =>
    e.equippedSlot === 'mainHand' || e.equippedSlot === 'offHand' || e.equippedSlot === 'implement');
  const next: Record<string, DamageTypeSwitchOption[]> = {};
  for (const row of rows) next[row.id] = await rowDamageTypeSwitches(row, switchFieldsOf);
  damageSwitchOptions.value = next;
}, { immediate: true });
function onDamageSwitch(item: any, ev: Event): void {
  const type = (ev.target as HTMLSelectElement).value;
  const choice = (damageSwitchOptions.value[item.id] ?? []).find(o => o.type === type) ?? null;
  store.setDamageTypeSwitch(item.id, choice);
}
const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const { slotRecommendations, gearRecommendations, magicItemBudget, budget } = useEquipmentRecommendations();
/** Two-tap arm for buying into negative gold (per-item, 6s window). */
const overspendArmed = ref<string | null>(null);

/** Remaining gold for the picker's "Within budget" filter — same math the
 *  GoldBudgetBar shows (persisted store state, not its local edit refs). */
const browseAvailableGold = computed(() => {
  const effective = store.startingGold != null ? store.startingGold
    : store.effectiveStartingGoldMode === 'dmg1' ? getDmg1StartingBudget(store.level).total
    : budget.value.standardGold;
  // Coins gained in play count too (the sheet's Coins control).
  return computePurse({
    startingGold: effective,
    spentGold: computeSpentGold(store.selectedEquipmentList),
    entries: store.coinLedger,
  }).totalGp;
});

/** Suggested-gear rows carry only a name — resolve it and open the same
 *  entry preview the pickers use (no way to see what a kit IS). */
async function previewRecommended(name: string): Promise<void> {
  try {
    const params = new URLSearchParams({ nameExact: name, level: String(store.level), limit: '1' });
    const url = BASE ? `${BASE}/api/builder/equipment?${params}` : `/api/builder/equipment?${params}`;
    const res = await fetch(url);
    if (!res.ok) return;
    const data = await res.json();
    const hit = (data.items || data)?.[0];
    if (hit?.id) emit('preview', hit.id, hit.name ?? name);
    else toast.info(`No compendium entry found for ${name}.`);
  } catch { /* offline — the Buy path still works */ }
}

const {
  inferSlot, isSelected, removeItem,
  swapAlternateSlot, canBeWeaponOrImplement, toggleEquipmentMode,
  isVersatileWeapon, toggleVersatileMode,
} = useEquipmentSlots();

const { isProficient, checkProficiency } = useEquipmentProficiency();

// ── Slot definitions (order matters for display) ────────────
// Two ring rows — AV: a character wears up to two rings, one per hand
// (the engine always modeled ring1/ring2; the UI only offered one row).
const BASE_SLOTS = ['armor', 'mainHand', 'offHand', 'shield', 'implement', 'neck', 'head', 'arms', 'hands', 'waist', 'feet', 'ring', 'ring2', 'tattoo'];
// Embedded-component slots (Warforged / anything granting the stat): the
// count is data-driven (shared/rules/embedding). Saved items in embedded
// slots keep their rows visible even if the grant goes away, so nothing
// strands invisibly.
const EQUIPMENT_SLOTS = computed(() => {
  const count = embeddedSlotCount(store.stats, store.grantedIds);
  const declared = embeddedSlotIds(count);
  const occupied = store.selectedEquipmentList
    .map(e => e.equippedSlot).filter((sl): sl is string => !!sl && isEmbeddedSlot(sl));
  const embedded = [...new Set([...declared, ...occupied])].sort();
  const out = [...BASE_SLOTS];
  out.splice(out.indexOf('shield') + 1, 0, ...embedded);
  return out;
});
const COMPACT_SLOTS = new Set(['arms', 'hands', 'waist', 'feet', 'ring', 'ring2']); // collapse when empty on mobile
const showAllSlots = ref(false);

/** Get the equipped item for a given slot */
function equippedInSlot(slot: string): any {
  return store.selectedEquipmentList.find(e => e.equippedSlot === slot);
}

// Old saves can contain a magic template without its base weapon/armor.
const baseTypeNames = ref<Record<string, string>>({});
const repairingBase = ref<string | null>(null);
function needsBaseType(item: any): boolean {
  return !!item && !!recoveryBaseName(item) && !item.enchantment && (
    (item.magicItemType === 'Weapon' && !item.weaponGroup)
    || (item.magicItemType === 'Armor' && !item.armorType));
}
async function repairBaseType(item: any) {
  if (repairingBase.value) return;
  repairingBase.value = item.id;
  try {
    const base = await resolveHomebrewBase((baseTypeNames.value[item.id] ?? '').trim());
    const kind = item.magicItemType === 'Weapon' ? 'weapon' : 'armor';
    if (!base || !canRecoverEquipmentBase(item, base.row) || base.row.category !== kind
      || !(kind === 'weapon' ? base.detail.weaponGroup : base.detail.armorType)) {
      toast.warn(`This recovery supports ${recoveryBaseName(item)} for ${item.name}.`);
      return;
    }
    const repaired = composeRecoveredEquipment(item, base.row, base.detail);
    store.setSelectedEquipment(store.selectedEquipmentList.map(e => e.id === item.id ? repaired : e));
  } catch {
    toast.warn('Could not restore the base item. Try again.');
  } finally {
    repairingBase.value = null;
  }
}

/** Attack-implement picker: only meaningful with TWO+ wielded implement-
 *  capable items — with one, the engine's pick can't be wrong (a user's
 *  staff+tome: attacks computed through the tome they never attack with). */
const wieldedImplementCount = computed(() =>
  store.selectedEquipmentList.filter(e =>
    (e.equippedSlot === 'implement' || e.equippedSlot === 'mainHand' || e.equippedSlot === 'offHand')
    && isImplementCapable(e)).length);
/**
 * A held implement with no hand left for it (PH p.55-56; tracker
 * JNagvOPMcyKNtbqFJJdR, a wand sat beside a two-handed weapon
 * without a word). Information only: nothing here refuses or unequips, it
 * just says what the table would say.
 */
const heldImplementWarning = computed<string | null>(() => {
  const main = equippedInSlot('mainHand');
  return heldImplementHandNote(equippedInSlot('implement'), {
    mainHand: main,
    offHand: equippedInSlot('offHand'),
    shield: equippedInSlot('shield'),
    mainTakesBothHands: !!main && (occupiesBothHands(store.size, main) || !!main.isDoubleWeapon),
  });
});

// 0.8.348 (P-PRINT, 0.8.332): the star shows with ONE capable item too, lit, so a single held
// implement reads as the one your attacks use; it only becomes a choice with two or more.
function canPickAttackImplement(slot: string): boolean {
  if (!['implement', 'mainHand', 'offHand'].includes(slot)) return false;
  const item = equippedInSlot(slot);
  return !!item && isImplementCapable(item) && wieldedImplementCount.value >= 1;
}
/** This slot's item is the implement your implement attacks go through: the starred one, or the only one. */
function isAttackImplementSlot(slot: string): boolean {
  const item = equippedInSlot(slot);
  if (!item || !canPickAttackImplement(slot)) return false;
  return !!item.attackImplement || wieldedImplementCount.value === 1;
}
function toggleAttackImplement(item: any): void {
  if (wieldedImplementCount.value < 2) return; // the only one: nothing to choose between
  store.setAttackImplement(item.attackImplement ? null : item.id);
}

/** Property-effect view for a slot's item (chips), from the store. */
function effectsForSlot(slot: string): any[] {
  const item = equippedInSlot(slot);
  if (!item) return [];
  return store.equippedItemEffects.find(g => g.itemId === item.id)?.effects ?? [];
}
function onToggleEffect(item: any, fx: any) {
  store.setItemEffectEnabled(item.id, fx.id, !fx.effectiveEnabled);
}
function onRemoveEffect(item: any, fx: any) {
  store.removeItemEffect(item.id, fx.id);
}

// ── Manual bonus add (per item) ──────────────────────────────
const manualForItem = ref<string | null>(null);   // itemId with the add-form open
const manualStat = ref('AC');
const manualValue = ref(1);
const manualType = ref('item');
const MANUAL_STATS = [
  { key: 'AC', label: 'AC' }, { key: 'Fortitude Defense', label: 'Fortitude' },
  { key: 'Reflex Defense', label: 'Reflex' }, { key: 'Will Defense', label: 'Will' },
  { key: 'Initiative Misc', label: 'Initiative' }, { key: 'Speed', label: 'Speed' },
  { key: 'Athletics Misc', label: 'Athletics' }, { key: 'Stealth Misc', label: 'Stealth' },
  { key: 'Perception Misc', label: 'Perception' }, { key: 'Insight Misc', label: 'Insight' },
];
function openManual(itemId: string) {
  manualForItem.value = manualForItem.value === itemId ? null : itemId;
  manualStat.value = 'AC'; manualValue.value = 1; manualType.value = 'item';
}
/** Draw an embedded weapon into a free hand (minor action at the table). */
function drawEmbedded(item: any) {
  const target = !equippedInSlot('mainHand') ? 'mainHand' : !equippedInSlot('offHand') ? 'offHand' : null;
  if (!target) { toast.warn('Both hands are full — stow or remove a weapon first.'); return; }
  store.setSelectedEquipment(store.selectedEquipmentList.map(e =>
    e.id === item.id ? { ...e, equippedSlot: target } : e));
}

/** Stow a hand weapon into a free arm (legality via shared/rules/embedding). */
function stowToArm(item: any) {
  const verdict = canEmbedWeapon(item);
  if (!verdict.ok) { toast.warn(verdict.reason ?? 'This weapon cannot be embedded.'); return; }
  const free = embeddedSlotIds(embeddedSlotCount(store.stats, store.grantedIds))
    .find(sl => !equippedInSlot(sl));
  if (!free) { toast.warn('No free arm — draw or remove an embedded weapon first.'); return; }
  store.setSelectedEquipment(store.selectedEquipmentList.map(e =>
    e.id === item.id ? { ...e, equippedSlot: free } : e));
}

/** Can this equipped hand weapon be stowed right now? (button visibility) */
function canStowItem(item: any): boolean {
  if (embeddedSlotCount(store.stats, store.grantedIds) === 0) return false;
  if (!canEmbedWeapon(item).ok) return false;
  return embeddedSlotIds(embeddedSlotCount(store.stats, store.grantedIds)).some(sl => !equippedInSlot(sl));
}

function submitManual(itemId: string) {
  const label = MANUAL_STATS.find(s => s.key === manualStat.value)?.label ?? manualStat.value;
  store.addManualItemEffect(itemId, {
    stat: manualStat.value, value: Number(manualValue.value) || 0, type: manualType.value,
    label: `${manualValue.value >= 0 ? '+' : ''}${manualValue.value} ${label} (manual)`,
  });
  manualForItem.value = null;
}

/** Should this slot row be visible? */
function isSlotVisible(slot: string): boolean {
  if (!isMobile.value) return true;
  if (equippedInSlot(slot)) return true;
  if (slotRecommendations.value.has(slot)) return true;
  if (showAllSlots.value) return true;
  return !COMPACT_SLOTS.has(slot);
}

const hiddenEmptyCount = computed(() =>
  EQUIPMENT_SLOTS.value.filter(s => COMPACT_SLOTS.has(s) && !equippedInSlot(s) && !slotRecommendations.value.has(s)).length
);

// ── Browse drawer state ─────────────────────────────────────
const browseSlot = ref<string | null>(null);
const browseMagicLevel = ref<number | undefined>(undefined);
/** When set, the drawer is in enchant mode: the next pick APPLIES to this
 *  equipped base item instead of replacing its slot. */
const enchantTarget = ref<any | null>(null);

function openBrowse(slot: string, magicLevel?: number) {
  browseSlot.value = slot;
  browseMagicLevel.value = magicLevel;
}

/** The equipment slot a pick from the open drawer is aimed at, or null when the drawer is not a slot's
 *  (enchant, augment, the gear list, the wondrous list). 0.8.323 (a4iSZfBNmYqoxBfALS1M): the magic-item
 *  budget's "Lv9 Magic Weapon" button opens the drawer as 'weapon', a word no slot row renders — a Harmonic Songblade
 *  taken from it, with a longsword picked as its base, was saved in slot 'weapon': not in the main hand, not in the
 *  pack, yet counted as wielded by the rules ("Using … as your implement from its current hand"). 'weapon' is the
 *  main hand here, so every pick from that drawer lands where a row shows it. */
function browsedSlot(): string | null {
  const s = browseSlot.value;
  if (!s || ['enchant', 'augment', 'gear', 'wondrous'].includes(s)) return null;
  return s === 'weapon' ? 'mainHand' : s;
}

/** A slot a row renders — the only kind an item may be placed in by name. */
function isRenderableSlot(slot: string | null | undefined): slot is string {
  return !!slot && (BASE_SLOTS.includes(slot) || slot === 'ammo' || isEmbeddedSlot(slot));
}

const enchantFor = computed(() => {
  if (augmentTarget.value) {
    return { name: augmentTarget.value.name, type: 'Dragonshard Augment' };
  }
  // 0.8.304 (gg6tjZQYEbSr2qpieWKQ): a CARRIED item has no equipped slot, and the kind used to be
  // read from the slot alone — so every inventory armor piece asked for weapon enchantments and was offered none.
  return enchantTarget.value
    ? { ...enchantTarget.value, type: enchantTemplateTypeFor(enchantTarget.value) }
    : null;
});

function openEnchant(item: any) {
  enchantTarget.value = item;
  browseSlot.value = 'enchant';
  browseMagicLevel.value = undefined;
}

/** When set, the drawer is in augment mode: the next pick attaches a
 *  dragonshard augment to this equipped weapon/implement. Rides the same
 *  drawer machinery as enchant mode — 'Dragonshard Augment' is a plain
 *  magic-item type the picker API filters on. */
const augmentTarget = ref<any | null>(null);

function openAugment(item: any) {
  augmentTarget.value = item;
  browseSlot.value = 'augment';
  browseMagicLevel.value = undefined;
}

function closeBrowse() {
  browseSlot.value = null;
  browseMagicLevel.value = undefined;
  enchantTarget.value = null;
  augmentTarget.value = null;
  baseForTemplate.value = null;
}

// ── Item selection ──────────────────────────────────────────
/** Enchant mode: apply the picked magic template to the target base item.
 *  The composed item (base dice/groups/armor + template's enhancement,
 *  rules, and parsed property effects) is built each recompute. */
async function compatibilityBaseFor(target: any) {
  const id = String(target.internalId || target.id || '').split('#')[0];
  if (id) {
    const source = (await loadCompatibilitySources([id])).find(e => e.internalId === id || e.id === id);
    if (source?.specifics) return baseFromSource(source.specifics, source.name, source.internalId, source.id);
  }
  return undefined;
}

async function applyEnchant(item: EquipmentItem, free = false) {
  const target = enchantTarget.value;
  if (!target) return;
  try {
    const sourceId = item.internalId || item.id;
    const source = (await loadCompatibilitySources([sourceId])).find(e => e.internalId === sourceId || e.id === sourceId);
    if (!source?.specifics) { toast.warn('Compatibility could not be verified. No item or gold was changed.'); return; }
    const compatibility = restrictionFromSource(source.specifics);
    const baseEvidence = await compatibilityBaseFor(target);
    if (!baseEvidence) { toast.warn('Base item compatibility could not be verified. No item or gold was changed.'); return; }
    let detail: any = null;
    if (String(item.internalId ?? item.id).startsWith('homebrew:')) {
      // S11 (E2): a homebrew template ("Applies as an enchantment") — its
      // enhancement, property and power come from its editor fields, and the
      // composed item carries them exactly like an official template's.
      try {
        const { getHomebrewEntryDetail } = await import('../../../utils/homebrewResolve.js');
        const { entry } = await getHomebrewEntryDetail(item.internalId ?? item.id);
        const f = (entry as any).fields ?? {};
        // 0.8.349: a .part template's enhancement is CBLoader's prose `Enhancement` ("+2 attack rolls…").
        detail = {
          enhancement: homebrewEnhancement(f),
          goldCost: (entry as any).goldCost ?? undefined,
          property: f['Property'] || f['Properties'] || undefined,
        };
      } catch { /* unreadable pack — attach by name only */ }
    } else {
      try {
        const url = BASE ? `${BASE}/api/interpreter/equipment-details` : `/api/interpreter/equipment-details`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: [item.id] }),
        });
        if (res.ok) detail = (await res.json()).items?.[0];
      } catch { /* fall through with list-row fields only */ }
    }
    const fx = buildPropertyEffects(detail?.property, { rawRules: detail?.rawRules, enhancement: detail?.enhancement });
    const result = store.attachEnchantment(target.id, {
      compatibility,
      id: item.id,
      internalId: item.internalId,
      name: item.name,
      enhancement: detail?.enhancement ?? undefined,
      goldCost: item.goldCost ?? detail?.goldCost ?? undefined,
      acquiredFree: free || undefined,
      rawRules: detail?.rawRules ?? undefined,
      ...(fx.length ? { propertyEffects: fx } : {}),
    }, baseEvidence);
    if (result.status !== 'compatible') { toast.warn(result.reason); return; }
    // 0.8.362: a new enchantment brings its own switch (or none) — the old choice goes with the old one.
    if ((target as any).damageTypeSwitch) store.setDamageTypeSwitch(target.id, null);
    closeBrowse();
  } catch {
    toast.warn('Compatibility could not be verified. No item or gold was changed.');
    return;
  }
  if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
    emit('preview', item.id, item.name);
  }
  return true;
}

/** Augment mode: attach the picked dragonshard to the target item. The
 *  shard's raw rules carry its bonus — the engine's augment channel
 *  normalizes their bucket names; no property-effect parsing (the parser
 *  misreads augment texts). */
async function applyAugment(item: EquipmentItem, free = false) {
  const target = augmentTarget.value;
  if (!target) return;
  try {
    let detail: any = null;
    try {
      const url = BASE ? `${BASE}/api/interpreter/equipment-details` : `/api/interpreter/equipment-details`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [item.id] }),
      });
      if (res.ok) detail = (await res.json()).items?.[0];
    } catch { /* fall through with list-row fields only */ }
    store.attachAugment(target.id, {
      id: item.id,
      internalId: item.internalId,
      name: item.name,
      level: item.level ?? detail?.level ?? undefined,
      goldCost: item.goldCost ?? detail?.goldCost ?? undefined,
      acquiredFree: free || undefined,
      rawRules: detail?.rawRules ?? undefined,
    });
  } finally {
    closeBrowse();
  }
  if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
    emit('preview', item.id, item.name);
  }
}

// ── Template base-item prompt ───────────────────────────────
// Magic weapons/armor in 4e are TEMPLATES applied to a base item. Picking
// one from the general browser used to land an untyped standalone ("+2
// magic weapon" you can't use as a spear — Reddit launch
// thread). When the build has an eligible base, ask instead of guessing.
const pendingTemplate = ref<{
  item: EquipmentItem; free: boolean; fromSlot?: string;
  kind: TemplateKind; candidates: any[];
} | null>(null);

type TemplateKind = 'Weapon' | 'Armor' | 'Implement';

/** The nouns the prompt says this kind in: [plural template, singular base]. */
const TEMPLATE_WORDS: Record<TemplateKind, [string, string]> = {
  Weapon: ['weapons', 'weapon'],
  Armor: ['armor', 'suit of armor'],
  Implement: ['implements', 'implement'],
};

/**
 * Which kind of base a picked magic row is a TEMPLATE for, or null when it is
 * an item in its own right.
 *
 * Implements were missing (0.8.308, m6rai8zCpEpFujka8QYR). A magic
 * implement files its SUBTYPE — "Orb", "Wand", "Holy Symbol" — where a magic
 * weapon files the bare word "Weapon", so nothing here recognised "Orb of
 * Resilient Tenacity +1" as a template and it was bought as a second,
 * standalone orb that displaced the Accurate orb in the slot. The ticket's
 * words: "it appears here as only Accurate Orb or Orb of Resilient Tenacity".
 */
function templateKind(item: any): TemplateKind | null {
  const t = String(item?.magicItemType ?? '').toLowerCase();
  if (t === 'weapon') return 'Weapon';
  if (t === 'armor') return 'Armor';
  if (t && t !== 'implement' && IMPLEMENT_TYPES.has(t)) return 'Implement';
  return null;
}

/** Un-enchanted mundane items the template could apply to. Weapons: the
 *  hands first, then carried; armor: the worn suit; implements: the implement
 *  slot and the hands first, then carried. */
function baseCandidatesFor(kind: TemplateKind): any[] {
  const list = store.selectedEquipmentList.filter(e =>
    !e.enchantment && !(e as any).magicItemType);
  if (kind === 'Weapon') {
    const weapons = list.filter(e => !!(e as any).weaponGroup && enchantTemplateTypeFor(e) === 'Weapon');
    const inHand = weapons.filter(e => e.equippedSlot === 'mainHand' || e.equippedSlot === 'offHand');
    const carried = weapons.filter(e => !e.equippedSlot);
    return [...inHand, ...carried];
  }
  if (kind === 'Implement') {
    // A mundane implement to hang a template on: a superior implement filed
    // under an implement group ("Accurate orb"), or any owned row that reads
    // as an implement. The per-candidate compatibility check below is what
    // decides an Orb template can go on THIS one — this only gathers.
    const implements_ = list.filter(e => enchantTemplateTypeFor(e) === 'Implement');
    const wielded = implements_.filter(e => !!e.equippedSlot);
    const carried = implements_.filter(e => !e.equippedSlot);
    return [...wielded, ...carried];
  }
  return list.filter(e => e.equippedSlot === 'armor');
}

// ── Magic armor with no suit under it ───────────────────────
// "one does not buy masterwork armor and magic armor separately;
// buying magic armor at a level where masterwork is available should be
// automatic — you should buy the magic armor and then the builder should ask
// you what kind of masterwork it is that [is] legal at that level of
// enchantment." So: ask for the FAMILY, hand the suit over with the
// enchantment (PHB p.212 "Cost: Special" — the magic armor's price already
// includes it), and say which masterwork the bonus reaches. The AC itself is
// resolved by the ladder wherever armor is read (interpreter context +
// useSheetData); this is the buying flow that was missing.
const pendingArmorBase = ref<{
  item: EquipmentItem; free: boolean; fromSlot?: string;
  enhancement: number | null;
  options: Array<{ internalId: string; name: string; category: string; proficient: boolean; rung: string | null }>;
} | null>(null);

async function templateEnhancement(item: EquipmentItem): Promise<number | null> {
  try {
    const url = BASE ? `${BASE}/api/interpreter/equipment-details` : '/api/interpreter/equipment-details';
    const res = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: [item.id] }),
    });
    if (!res.ok) return null;
    const n = (await res.json()).items?.[0]?.enhancement;
    return typeof n === 'number' ? n : null;
  } catch { return null; }
}

/** The mundane row behind one armor family, looked up by its exact name. */
async function armorFamilyRow(name: string): Promise<EquipmentItem | undefined> {
  const params = new URLSearchParams({ nameExact: name, limit: '1' });
  const url = BASE ? `${BASE}/api/builder/equipment?${params}` : `/api/builder/equipment?${params}`;
  const res = await fetch(url);
  if (!res.ok) return undefined;
  return ((await res.json()).items ?? [])[0];
}

async function openArmorBasePrompt(item: EquipmentItem, free: boolean, fromSlot?: string) {
  const enhancement = await templateEnhancement(item);
  // Which families this template may legally go on — the same compatibility
  // question the owned-base path asks, asked of the family rows instead. A
  // Dwarven armor template that only takes chain and plate must not offer
  // cloth (0.8.314 review).
  let restriction: ReturnType<typeof restrictionFromSource> | undefined;
  try {
    const id = item.internalId || item.id;
    const source = (await loadCompatibilitySources([id])).find(e => e.internalId === id || e.id === id);
    if (source?.specifics) restriction = restrictionFromSource(source.specifics);
  } catch { /* unresolved — every family stays on offer, as before */ }

  const options: Array<{ internalId: string; name: string; category: string; proficient: boolean; rung: string | null }> = [];
  for (const l of MASTERWORK_ARMOR_LADDERS) {
    if (restriction) {
      let evidence;
      try { evidence = await compatibilityBaseFor({ internalId: l.baseInternalId }); } catch { /* unresolved */ }
      // Unresolvable evidence fails OPEN: the per-item check in applyEnchant
      // is the real gate and refuses with a reason there.
      if (evidence && enchantmentCompatibility(evidence, restriction).status !== 'compatible') continue;
    }
    const rung = masterworkRungFor(l.category, enhancement);
    options.push({
      internalId: l.baseInternalId,
      name: l.baseName,
      category: l.category,
      // Proficient families first — a user's chainmail feat is the whole reason
      // the question has an obvious answer for them.
      proficient: isProficient({ name: l.baseName, category: 'armor', armorCategory: l.category }),
      rung: rung ? rung.name : null,
    });
  }
  if (!options.length) {
    toast.warn(`${item.name} does not fit any of the armor kinds we can offer. No item or gold was changed.`);
    return;
  }
  options.sort((a, b) => Number(b.proficient) - Number(a.proficient));
  pendingArmorBase.value = { item, free, fromSlot, enhancement, options };
}

/** Buy the family's mundane suit (free — the template paid for it), equip it,
 *  and put the template on it. If the enchant refuses, the suit goes back:
 *  the player asked for magic armor, not for a bare suit of plate. */
async function applyArmorBase(option: { internalId: string; name: string; category: string }) {
  const p = pendingArmorBase.value;
  if (!p) return;
  let addedId: string | null = null;
  try {
    const base = await armorFamilyRow(option.name);
    if (!base) { toast.warn(`${option.name} could not be looked up. No item or gold was changed.`); return; }
    const before = new Set(store.selectedEquipmentList.map(e => e.id));
    // `free`: the masterwork suit rides the magic armor's price (PHB p.212
    // prints "Cost: Special"), and the template's own cost is charged by the
    // enchant below.
    await selectItem(base, true, 'armor', true);
    const added = store.selectedEquipmentList.find(e => !before.has(e.id) && e.equippedSlot === 'armor');
    if (!added) { toast.warn('The suit could not be equipped. No enchantment was applied.'); return; }
    addedId = added.id;
    enchantTarget.value = added;
    if (await applyEnchant(p.item, p.free)) {
      addedId = null;
      const rung = masterworkRungFor(option.category, p.enhancement);
      // Only say "included in the price" where a rung actually exists — at
      // +1..+3 the PHB ladder has nothing and the suit is plain.
      toast.info(rung
        ? `${p.item.name} on ${option.name} — at +${p.enhancement} the suit is ${rung.name} (masterwork), included in the price.`
        : `${p.item.name} applied to ${option.name}.`);
      pendingArmorBase.value = null;
    }
  } finally {
    enchantTarget.value = null;
    // The enchant refused (or threw): take the free suit back out so the
    // inventory does not quietly grow a suit of armor nobody bought.
    if (addedId) {
      store.setSelectedEquipment(store.selectedEquipmentList.filter(e => e.id !== addedId));
    }
  }
}

function addArmorTemplateUntyped() {
  const p = pendingArmorBase.value;
  if (!p) return;
  pendingArmorBase.value = null;
  void selectItem(p.item, p.free, p.fromSlot, true);
}

async function applyTemplateTo(candidate: any) {
  const p = pendingTemplate.value;
  if (!p) return;
  enchantTarget.value = candidate;
  if (await applyEnchant(p.item, p.free)) pendingTemplate.value = null;
}

// ── Base for a template that has none ───────────────────────
// (Discord): "Goblin Totem +1" bought with no weapon under it went
// straight into the main hand, and the only way to give it a weapon was to
// delete it and start again with the base. Both ends now ask for the base:
// buying a weapon or implement template with no owned base opens the base
// browser, and an owned unbased template gets a Base button in its row.
const baseForTemplate = ref<{
  template: EquipmentItem; free: boolean; slot: string | null;
  /** The owned template row being fixed; null = a template being bought. */
  rowId: string | null; kind: TemplateKind;
} | null>(null);

/** An owned magic weapon/implement/armor TEMPLATE with no base under it.
 *  Old saves with a known recovery base keep their own repair form. */
function needsBaseItem(item: any): boolean {
  if (!item || item.enchantment || needsBaseType(item)) return false;
  const kind = templateKind(item);
  if (!kind) return false;
  if (kind === 'Weapon' && item.weaponGroup) return false;
  if (kind === 'Armor' && item.armorType) return false;
  const hbFields = String(item.internalId ?? '').startsWith('homebrew:') ? (item.fields ?? {}) : null;
  if (hbFields && String(hbFields['Weapon Base'] ?? '').trim() && hbFields['Template'] !== 'true') return false;
  return true;
}

function baseBrowseSlot(kind: TemplateKind, slot: string | null): string {
  if (kind === 'Armor') return 'armor';
  if (kind === 'Implement') return 'implement';
  return slot === 'offHand' || (slot && isEmbeddedSlot(slot)) ? slot : 'mainHand';
}

function openBaseForTemplate(template: EquipmentItem, free: boolean, slot: string | null, rowId: string | null) {
  const kind = templateKind(template);
  if (!kind) return;
  enchantTarget.value = null;
  augmentTarget.value = null;
  browseSlot.value = baseBrowseSlot(kind, slot);
  browseMagicLevel.value = undefined;
  // 0.8.323: the slot the base will be placed in is the one the base browser was opened as — a slot a
  // row renders — never the raw word the drawer was opened with ('weapon' landed an invisible row).
  baseForTemplate.value = { template, free, slot: slot ? baseBrowseSlot(kind, slot) : null, rowId, kind };
}

/** Slot-row Base button: the owned template row, as the picker row it was
 *  bought from (instance suffix stripped — details fetch by entry id). */
function chooseBaseFor(item: any) {
  openBaseForTemplate({
    ...item,
    id: baseEntryId(item.id),
  } as EquipmentItem, !!item.acquiredFree, item.equippedSlot ?? null, item.id);
}

/** Buy (or take) the picked base into the template's slot and put the
 *  template on it. Anything refused puts the inventory back as it was. */
async function applyBaseForTemplate(base: EquipmentItem, free = false) {
  const p = baseForTemplate.value;
  if (!p) return;
  if (!isPlainBaseRow(base as any)) {
    toast.warn(`${base.name} is a magic item of its own. Pick a plain ${TEMPLATE_WORDS[p.kind][1]} for ${p.template.name}.`);
    return;
  }
  // Same deliberate-second-press debt guard as a plain Buy, asked here
  // while the base browser is still open so the second press lands. A
  // template being bought in this same flow is not paid for yet — the two
  // prices are one purchase (an owned template's price is already spent).
  const cost = (free ? 0 : (base.goldCost ?? 0))
    + (p.rowId || p.free ? 0 : (p.template.goldCost ?? 0));
  if (cost > 0 && cost > browseAvailableGold.value && overspendArmed.value !== base.id) {
    overspendArmed.value = base.id;
    setTimeout(() => { if (overspendArmed.value === base.id) overspendArmed.value = null; }, 6000);
    toast.warn(`${base.name} with ${p.template.name} costs ${cost} gp but you have ${Math.max(0, browseAvailableGold.value)} gp left. `
      + 'Press Buy again to go into debt on purpose, or use Take for found or gifted gear.');
    return;
  }
  const snapshot = store.selectedEquipmentList.slice();
  const templateRow = p.rowId ? snapshot.find(e => e.id === p.rowId) ?? null : null;
  // The Gear section's Base… on a template in the PACK: the base is bought
  // into the pack with it ('gear' = no slot), and nothing equipped moves.
  const carriedRow = !!templateRow && !templateRow.equippedSlot;
  closeBrowse();
  // The template row leaves first so the base lands in the slot it held.
  if (p.rowId) store.setSelectedEquipment(snapshot.filter(e => e.id !== p.rowId));
  const before = new Set(store.selectedEquipmentList.map(e => e.id));
  let ok = false;
  try {
    await selectItem(base, free, carriedRow ? 'gear' : (p.slot ?? undefined), true);
    let added = store.selectedEquipmentList.find(e => !before.has(e.id));
    if (!added) { toast.warn(`${base.name} could not be added. No item or gold was changed.`); return; }
    // Keep the item where the template was: an already-owned base comes
    // back from selectItem as a CARRIED spare, which left the hand empty.
    // And carry the row's own state across — its dragonshard, stack size,
    // attack-implement mark, manual bonuses (dropping the shard refunded
    // its gold without a word).
    // 0.8.323: only a slot a row renders is written by name; anything else keeps the slot
    // selectItem decided (the hand it found free, or carried).
    const moved = templateRow
      ? carryTemplateRowOntoBase(added, templateRow)
      : { ...added, ...(isRenderableSlot(p.slot) ? { equippedSlot: p.slot } : {}) };
    if (carriedRow) {
      // selectItem's hand rules still ran for the base (a two-handed one
      // clears the off hand) — put every other row back where it was.
      const addedId = added.id;
      store.setSelectedEquipment(settleCarriedBase(store.selectedEquipmentList, snapshot, addedId, moved));
      added = store.selectedEquipmentList.find(e => e.id === addedId) ?? added;
    } else {
      const slotNow = moved.equippedSlot;
      store.setSelectedEquipment(store.selectedEquipmentList.map(e => {
        if (e.id === added!.id) return moved;
        return slotNow && e.equippedSlot === slotNow ? { ...e, equippedSlot: undefined } : e;
      }));
      added = moved;
    }
    enchantTarget.value = added;
    ok = !!(await applyEnchant(p.template, p.free));
  } catch {
    toast.warn('The base could not be set. No item or gold was changed.');
  } finally {
    enchantTarget.value = null;
    if (!ok) store.setSelectedEquipment(snapshot);
  }
  if (ok) toast.info(`${p.template.name} is now on ${base.name}.`);
}

/** Base browser escape hatch for a template being BOUGHT: add it untyped,
 *  the old behaviour (a table that hands out a bare "+1 weapon"). */
function addBaseTemplateUntyped() {
  const p = baseForTemplate.value;
  if (!p || p.rowId) return;
  closeBrowse();
  void selectItem(p.template, p.free, p.slot ?? undefined, true);
}

function addTemplateUntyped() {
  const p = pendingTemplate.value;
  if (!p) return;
  pendingTemplate.value = null;
  void selectItem(p.item, p.free, p.fromSlot, true);
}

/** Add an item to the build. `free` = taken (found/gift) — no gold deducted. */
async function selectItem(item: EquipmentItem, free = false, fromSlot?: string, skipTemplatePrompt = false) {
  if (baseForTemplate.value) return applyBaseForTemplate(item, free);
  if (augmentTarget.value) return applyAugment(item, free);
  // `free` forwards so "Take" on a template doesn't charge gold (was
  // silently dropped here — an enchant taken free still cost its price).
  if (enchantTarget.value) return applyEnchant(item, free);
  // Overspend guard (launch-day report: a mis-tap on Buy for a too-
  // expensive item drove gold deep negative with no obvious undo). Going
  // into debt stays POSSIBLE — some tables play it that way — but it
  // takes a deliberate second Buy inside the arm window, and the toast
  // points at Take for found gear.
  if (!free && (item.goldCost ?? 0) > 0 && (item.goldCost ?? 0) > browseAvailableGold.value) {
    if (overspendArmed.value !== item.id) {
      overspendArmed.value = item.id;
      setTimeout(() => { if (overspendArmed.value === item.id) overspendArmed.value = null; }, 6000);
      toast.warn(`${item.name} costs ${item.goldCost} gp but you have ${Math.max(0, browseAvailableGold.value)} gp left. `
        + 'Press Buy again to go into debt on purpose, or use Take for found or gifted gear.');
      return;
    }
    overspendArmed.value = null;
  }
  // S11 (E2): a homebrew weapon/armor built on its own compendium base is an
  // item, not a template — no "apply to which base?" prompt; the base comes
  // from its Weapon Base field. A homebrew template (Template flag) is asked
  // like an official one.
  const hbFields = String(item.internalId ?? '').startsWith('homebrew:') ? ((item as any).fields ?? {}) : null;
  const hbHasOwnBase = !!hbFields && !!String(hbFields['Weapon Base'] ?? '').trim() && hbFields['Template'] !== 'true';
  if (!skipTemplatePrompt && !hbHasOwnBase) {
    const kind = templateKind(item);
    if (kind) {
      const bases = baseCandidatesFor(kind);
      if (bases.length > 0) {
        let restriction: ReturnType<typeof restrictionFromSource> | undefined;
        try {
          const id = item.internalId || item.id;
          const source = (await loadCompatibilitySources([id])).find(e => e.internalId === id || e.id === id);
          if (source?.specifics) restriction = restrictionFromSource(source.specifics);
        } catch { /* Explicit unresolved below; no acquisition yet. */ }
        const candidates = [];
        for (const base of bases) {
          let evidence;
          try { evidence = await compatibilityBaseFor(base); } catch { /* Remains unresolved. */ }
          if (evidence && enchantmentCompatibility(evidence, restriction).status === 'compatible') candidates.push(base);
        }
        if (!candidates.length) {
          toast.warn(restriction ? 'No compatible base item is available. No item or gold was changed.' : 'Compatibility could not be verified. No item or gold was changed.');
          return;
        }
        pendingTemplate.value = { item, free, fromSlot, kind, candidates };
        return;
      }
      // (0.8.314): "I'm proficient with Chainmail due to feat, how do I
      // set what kind of armor Magic Armor +2 is?" — with no mundane suit in
      // the inventory the prompt never opened and the template landed as an
      // untyped standalone. The armor families themselves are the answer:
      // pick the kind, and the suit comes with the magic armor (PHB p.212
      // prints "Cost: Special" on every masterwork row — you never buy the
      // two separately).
      if (kind === 'Armor') {
        await openArmorBasePrompt(item, free, fromSlot);
        return;
      }
      // Weapons and implements the same way: no owned base, so
      // the browser turns into the base browser for this template.
      const browsedFrom = fromSlot ?? browsedSlot();
      openBaseForTemplate(item, free, browsedFrom, null);
      return;
    }
  }
  // Which slot did the user browse FROM? Choosing a weapon from the
  // OFF-HAND row must land it in the off hand — inferSlot() always said
  // mainHand, silently replacing an enchanted main weapon (a user's
  // two-blade ranger lost its bastard sword setup). fromSlot covers the
  // recommendation quick-buy, which never sets browseSlot.
  const browsed = fromSlot ?? browsedSlot();

  // Second copy of a hand weapon (twin bastard swords): allowed when the
  // owned copy sits in a DIFFERENT hand than the one being filled. The
  // copy gets an instance-suffixed id ("<uuid>#2") — baseEntryId() strips
  // it wherever the entry uuid is needed for detail fetches.
  let instanceId = item.id;
  let forceCarried = false;
  if (isSelected(item)) {
    const existing = store.selectedEquipmentList.find(e => e.id === item.id);
    const stackSlot = inferSlot(item);
    const secondHand = browsed
      && (['mainHand', 'offHand'].includes(browsed) || isEmbeddedSlot(browsed))
      && existing?.equippedSlot && existing.equippedSlot !== browsed;
    if (secondHand) {
      const copies = store.selectedEquipmentList.filter(e => baseEntryId(e.id) === item.id).length;
      instanceId = `${item.id}#${copies + 1}`;
    } else {
      // Consumables stack: buying an already-owned unslotted item (potion,
      // alchemical) bumps its quantity instead of being refused. Magic ammo
      // stacks too even though it holds the ammo slot.
      if (existing && (!stackSlot || stackSlot === 'ammo')
        && (!existing.equippedSlot || existing.equippedSlot === 'ammo')
        && !!existing.acquiredFree === free) {
        store.setSelectedEquipment(store.selectedEquipmentList.map(e =>
          e.id === item.id ? { ...e, quantity: (e.quantity ?? 1) + 1 } : e));
        return;
      }
      // Slotted weapon already owned — equipped OR carried: buying again yields a CARRIED spare instead of
      // silently refusing. A user had to unequip their dagger just to purchase a second one; another
      // (1QeKNPQGDjVljFY7NwWJ, 0.8.303) pressed Buy on a second throwing hammer with the first one carried and
      // nothing happened — the carried case fell into the silent branch below.
      if (existing && stackSlot) {
        const copies = store.selectedEquipmentList.filter(e => baseEntryId(e.id) === item.id).length;
        instanceId = `${item.id}#${copies + 1}`;
        forceCarried = true;
      } else {
        toast.info(`You already own ${item.name}`);
        return;
      }
    }
  }

  // Embedded-component slots: legality gate + shuriken stacking (up to 5
  // in one arm) — shared/rules/embedding is the single authority.
  if (browsed && isEmbeddedSlot(browsed)) {
    const existingInArm = store.selectedEquipmentList.find(e => e.equippedSlot === browsed);
    if (existingInArm && isShuriken(existingInArm.name) && isShuriken(item.name)) {
      if ((existingInArm.quantity ?? 1) >= SHURIKEN_MAX_PER_SLOT) {
        toast.warn(`That arm already holds ${SHURIKEN_MAX_PER_SLOT} shurikens (the maximum).`);
        return;
      }
      store.setSelectedEquipment(store.selectedEquipmentList.map(e =>
        e.id === existingInArm.id ? { ...e, quantity: (e.quantity ?? 1) + 1 } : e));
      return;
    }
    // Validate against full details (list rows can lack properties/hands).
    try {
      const url = BASE ? `${BASE}/api/interpreter/equipment-details` : `/api/interpreter/equipment-details`;
      const res = await fetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [baseEntryId(item.id)] }),
      });
      const d = res.ok ? (await res.json()).items?.[0] : null;
      const verdict = canEmbedWeapon({
        name: item.name,
        weaponGroup: d?.weaponGroup ?? (item as any).weaponGroup,
        handsRequired: d?.handsRequired,
        weaponProperties: d?.weaponProperties,
      });
      if (!verdict.ok) { toast.warn(verdict.reason ?? 'This weapon cannot be embedded.'); return; }
    } catch { /* offline — allow, free-edit philosophy */ }
  }

  let slot = forceCarried ? undefined : (browsed ?? inferSlot(item));
  // The browsed-from row must never overrule the item's KIND (launch-day
  // reports: "Poisoned Weapon +1" bought from the armor row equipped to
  // armor; a magic-item-budget pick landed in a slot no row renders — an
  // invisible item that still charged gold). Typed items keep to their
  // slot family; anything aimed at an unknown slot becomes carried, which
  // is always visible and removable.
  {
    const KIND_SLOTS: Record<string, string[]> = {
      Weapon: ['mainHand', 'offHand', 'ammo'],
      Armor: ['armor', 'shield'],
      Implement: ['implement', 'offHand', 'mainHand'],
      Ring: ['ring', 'ring2'],
      Neck: ['neck'], Head: ['head'], Arms: ['arms'],
      Hands: ['hands'], Waist: ['waist'], Feet: ['feet'],
      Ammunition: ['ammo'], Tattoo: ['tattoo'],
    };
    const kindKey = String(item.magicItemType || '').replace(/\s+slot item$/i, '');
    const family = KIND_SLOTS[kindKey];
    if (slot && family && !family.includes(slot) && !isEmbeddedSlot(slot)) {
      slot = inferSlot(item);
    }
    if (slot && !BASE_SLOTS.includes(slot) && slot !== 'ammo' && !isEmbeddedSlot(slot)) {
      slot = undefined;
    }
  }
  // A second implement goes to the off hand instead of silently replacing the
  // main implement (Dual Implement Spellcaster wields one in each hand).
  if (!browsed && slot === 'implement'
    && store.selectedEquipmentList.some(e => e.equippedSlot === 'implement')
    && !store.selectedEquipmentList.some(e => e.equippedSlot === 'offHand' || e.equippedSlot === 'shield')) {
    slot = 'offHand';
  }
  // A second ring takes the second ring slot instead of displacing the first.
  if (!browsed && slot === 'ring'
    && store.selectedEquipmentList.some(e => e.equippedSlot === 'ring')
    && !store.selectedEquipmentList.some(e => e.equippedSlot === 'ring2')) {
    slot = 'ring2';
  }
  // Buying a weapon auto-infers mainHand (inferSlot always says mainHand —
  // it has no way to know a hand is already full). If that hand is already
  // occupied by something else, don't silently evict it (
  // 1QeKNPQGDjVljFY7NwWJ: buying a throwing hammer bumped the equipped axe).
  // Two-handedness isn't known until the equipment-details fetch below, so
  // defer the real slot decision to there and land unslotted for now.
  let pendingHandInfer = false;
  if (!browsed && slot === 'mainHand'
    && store.selectedEquipmentList.some(e => e.equippedSlot === 'mainHand')) {
    pendingHandInfer = true;
    slot = undefined;
  }
  // Displaced occupants step back to inventory (carried), never out of
  // existence and never into a random slot - a user's tracker report:
  // adding a second weapon silently ATE the first.
  const filtered = slot
    ? store.selectedEquipmentList.map(e => e.equippedSlot === slot ? { ...e, equippedSlot: undefined } : e)
    : [...store.selectedEquipmentList];

  try {
    let detail: any = null;
    // S11 (E2): the row's identity — the picked item, or for a homebrew item
    // built on a compendium base (its "Weapon Base" field) the BASE, with the
    // homebrew card attached as its enchantment. The base + template compose
    // is the same one an official "Longsword + Flaming Weapon" uses, so
    // proficiency, dice, weapon group and armor bonus come from the base and
    // the homebrew's enhancement, property and power ride on top — in the
    // builder, on the sheet and in the delve alike (Liv0ilqu).
    let rowIdentity: { internalId: string; name: string; magicItemType?: string | null } = { internalId: item.internalId, name: item.name, magicItemType: item.magicItemType };
    let hbEnchant: NonNullable<Parameters<typeof store.attachEnchantment>[1]> | null = null;
    if (String(item.internalId ?? item.id).startsWith('homebrew:')) {
      // Homebrew item: details come from its editor fields, not the server.
      // Enhancement/armor numbers feed the same equipment-bonus math
      // official items use (AC from armor, defenses from neck, attack from
      // weapon) — applied automatically when equipped.
      const { getHomebrewEntryDetail } = await import('../../../utils/homebrewResolve.js');
      const { entry } = await getHomebrewEntryDetail(item.internalId ?? item.id);
      const f = (entry as any).fields ?? {};
      // Homebrew Property text runs through the same effect parser. 0.8.349 (p3tmNC7vh9SnjbH2VKCO): both
      // spellings of the group and the enhancement (CBLoader's `Group` / prose `Enhancement`, the editor's
      // `Weapon Group` / `Enhancement Bonus`), and a mundane .part weapon's category, weapon properties
      // ("Load Free, Small") and proficiency bonus, as the equipment-details row of an official weapon carries them.
      detail = homebrewItemDetail(entry as any);
      const baseName = String(f['Weapon Base'] ?? '').trim();
      if (baseName) {
        const base = await resolveHomebrewBase(baseName);
        if (base) {
          const fx = buildPropertyEffects(detail.property, { enhancement: detail.enhancement });
          hbEnchant = {
            id: item.id, internalId: item.internalId, name: item.name,
            enhancement: detail.enhancement,
            goldCost: item.goldCost ?? detail.goldCost ?? undefined,
            acquiredFree: free || undefined,
            ...(fx.length ? { propertyEffects: fx } : {}),
          };
          rowIdentity = { internalId: base.row.internalId, name: base.row.name, magicItemType: base.row.magicItemType ?? null };
          // The base's own detail row (dice, group, hands, armor bonus, rules) is the row's; the
          // homebrew's numbers live on the enchantment.
          detail = { ...base.detail, enhancement: undefined, property: undefined };
        } else {
          toast.warn(`${item.name}: its base "${baseName}" is not in the compendium — equipped without a base`);
        }
      }
    } else {
      const url = BASE
        ? `${BASE}/api/interpreter/equipment-details`
        : `/api/interpreter/equipment-details`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [item.id] }),
      });
      if (!res.ok) throw new Error(`equipment-details ${res.status}`);
      const data = await res.json();
      detail = data.items?.[0];
    }
    {
      let finalList = filtered;
      const isTwoHanded = detail?.handsRequired?.toLowerCase() === 'two-handed' || !!detail?.isDoubleWeapon;

      // Resolve the deferred mainHand-collision decision (see pendingHandInfer
      // above) now that two-handedness is known: take the off hand only when
      // it's free and the weapon doesn't need both hands; otherwise the item
      // lands unequipped rather than displacing the current mainHand weapon.
      if (pendingHandInfer) {
        // 0.8.302 (1QeKNPQGDjVljFY7NwWJ reopened): a free off-hand SLOT is not a free hand when the
        // main-hand weapon takes both — an execution axe in hand, a throwing hammer bought from the gear list
        // aimed at the off hand and was refused ("Cannot equip a shield…"); it is carried instead.
        const main = finalList.find(e => e.equippedSlot === 'mainHand');
        const offHandFree = !finalList.some(e => e.equippedSlot === 'offHand')
          && !occupiesBothHands(store.size, main) && !(main as any)?.isDoubleWeapon;
        slot = (!isTwoHanded && offHandFree) ? 'offHand' : undefined;
      }
      // A two-handed weapon can never sit in the off hand — an explicit
      // browsed pick from the off-hand row still redirects to main hand,
      // displacing whatever's there instead (1QeKNPQGDjVljFY7NwWJ).
      if (isTwoHanded && slot === 'offHand') {
        finalList = finalList.map(e => e.equippedSlot === 'mainHand' ? { ...e, equippedSlot: undefined } : e);
        slot = 'mainHand';
      }

      // Small wielders (PH p.215; tracker D6ey6ecW — a halfling
      // paladin held a longsword one-handed beside a heavy shield): a
      // two-handed weapon without the Small property can't be wielded, so
      // it is bought carried; a versatile weapon is held two-handed, so it
      // fills both hands and is stored in the 2H grip.
      const sizeWeapon = { name: rowIdentity.name, handsRequired: detail?.handsRequired, weaponProperties: detail?.weaponProperties };
      let forcedTwoHanded = false;
      if ((slot === 'mainHand' || slot === 'offHand') && detail?.handsRequired) {
        const wield = canWieldAtSize(store.size, sizeWeapon);
        if (!wield.ok) {
          toast.warn(`${wield.reason} It goes to your inventory instead.`);
          slot = undefined;
        } else if (slot === 'mainHand' && versatileForcedTwoHanded(store.size, sizeWeapon)) {
          forcedTwoHanded = true;
        }
      }

      if (isTwoHanded || forcedTwoHanded) {
        finalList = finalList.map(e =>
          e.equippedSlot === 'offHand' || e.equippedSlot === 'shield' ? { ...e, equippedSlot: undefined } : e);
      }
      if (slot === 'shield' || slot === 'offHand') {
        const main = finalList.find(e => e.equippedSlot === 'mainHand');
        // A shield bought from its own row while both hands are taken is refused (nothing sensible to do with it);
        // an off-hand weapon or implement is bought CARRIED instead, ready to equip once a hand is free.
        const bothHands = main?.handsRequired?.toLowerCase() === 'two-handed' ? 'a two-handed weapon'
          : main && (main as any).isDoubleWeapon ? 'a double weapon'
          : main && versatileForcedTwoHanded(store.size, main) ? `${main.name} in a Small character's two hands (PH p.215)`
          : null;
        if (bothHands) {
          // 0.8.303 (a user's follow-up): a shield is bought carried too — the note only when it was picked
          // from the shield row (from the gear list, carried is what was asked for).
          if (browsed || slot === 'offHand') toast.info(`${rowIdentity.name} goes to your inventory — your main hand holds ${bothHands}`);
          slot = undefined;
        }
      }
      if ((slot === 'mainHand' || !slot) && detail?.isDoubleWeapon) {
        finalList = finalList.map(e =>
          e.equippedSlot === 'offHand' || e.equippedSlot === 'shield' ? { ...e, equippedSlot: undefined } : e);
      }

      store.setSelectedEquipment([...finalList, {
        id: instanceId, internalId: rowIdentity.internalId, name: rowIdentity.name,
        compatibilityBase: await compatibilityBaseFor(rowIdentity).catch(() => undefined),
        equippedSlot: slot || undefined,
        magicItemType: rowIdentity.magicItemType || undefined,
        // Keep the slot hint when carried, so Wondrous Item tattoos can be re-equipped.
        ...(item.itemSlot ? { itemSlot: item.itemSlot } : {}),
        ...(hbEnchant ? { enchantment: hbEnchant } : {}),
        weaponCategory: detail?.weaponCategory,
        ...(detail?.countsAsWeapon ? { countsAsWeapon: detail.countsAsWeapon } : {}),
        weaponGroup: detail?.weaponGroup,
        weaponProperties: detail?.weaponProperties,
        handsRequired: detail?.handsRequired,
        armorType: detail?.armorType,
        armorCategory: detail?.armorCategory,
        armorBonus: detail?.armorBonus,
        shieldBonus: detail?.shieldBonus,
        checkPenalty: detail?.checkPenalty ?? undefined,
        speedPenalty: detail?.speedPenalty ?? undefined,
        enhancement: detail?.enhancement,
        implementGroup: detail?.implementGroup,
        implementEquiv: detail?.implementEquiv ?? undefined,
        goldCost: item.goldCost ?? detail?.goldCost ?? undefined,
        acquiredFree: free || undefined,
        alternateSlot: detail?.alternateSlot ?? undefined,
        rawRules: detail?.rawRules ?? undefined,
        isDoubleWeapon: detail?.isDoubleWeapon ?? undefined,
        doubleSecondary: detail?.doubleSecondary ?? undefined,
        ...(forcedTwoHanded ? { versatileMode: '2h' as const } : {}),
        propertyEffects: (() => {
          const fx = buildPropertyEffects(detail?.property, { rawRules: detail?.rawRules, enhancement: detail?.enhancement });
          return fx.length ? fx : undefined;
        })(),
      }]);
    }
  } catch {
    store.setSelectedEquipment([...filtered, {
      id: instanceId, internalId: item.internalId, name: item.name,
      equippedSlot: slot || undefined,
      magicItemType: item.magicItemType || undefined,
      goldCost: item.goldCost ?? undefined,
      acquiredFree: free || undefined,
    }]);
    toast.warn(`Added ${item.name} without full details`);
  }

  closeBrowse();
  if (typeof window !== 'undefined' && window.innerWidth >= 1024) {
    emit('preview', item.id, item.name);
  }
}

/** S11 (E2): the compendium BASE a homebrew weapon/armor names — utils/homebrewItemBase.ts (0.8.349: shared with
 *  the campaign gift's accept). */
function resolveHomebrewBase(baseName: string): Promise<{ row: any; detail: any } | null> {
  return resolveHomebrewBaseUtil(baseName, BASE);
}

/** Equip an item the character already owns — inventory row → its slot,
 *  no re-buy through Browse (a user's Helm of Heroes). Imported rows may
 *  lack detail fields, so enrich from the API first and infer the slot from
 *  the merged shape; the displaced occupant returns to inventory. */
const equippingOwned = ref<string | null>(null);
async function equipOwned(row: any) {
  if (equippingOwned.value) return;
  equippingOwned.value = row.id;
  try {
    let detail: any = null;
    const bare = !row.rawRules && row.armorBonus === undefined && !row.weaponGroup && !row.armorType;
    if (bare && !String(row.internalId ?? row.id).startsWith('homebrew:')) {
      try {
        const url = BASE ? `${BASE}/api/interpreter/equipment-details` : '/api/interpreter/equipment-details';
        const res = await fetch(url, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: [row.id] }),
        });
        if (res.ok) detail = (await res.json()).items?.[0] ?? null;
      } catch { /* equip with what the row already has */ }
    }
    const probe = { ...row, ...(detail ?? {}) };
    // Dragonshard augments don't occupy a slot — they attach to an equipped
    // implement or weapon. Route the inventory "Equip" there instead of the
    // dead-end warning (Siberys Shard of the Mage "doesn't go in
    // an equipment slot" left its +damage unapplied).
    if ((probe.magicItemType ?? '').toLowerCase() === 'dragonshard augment') {
      const host = equippedInSlot('implement') ?? equippedInSlot('mainHand') ?? equippedInSlot('offHand');
      if (!host) { toast.warn(`Equip a weapon or implement first — ${row.name} attaches to one`); return; }
      store.attachAugment(host.id, {
        id: row.id,
        internalId: row.internalId,
        name: row.name,
        level: probe.level ?? undefined,
        goldCost: probe.goldCost ?? undefined,
        acquiredFree: row.acquiredFree || undefined,
        rawRules: probe.rawRules ?? undefined,
      });
      // The shard now lives ON the host item — drop the loose inventory row
      // so it isn't owned twice (and can't be charged twice).
      store.setSelectedEquipment(store.selectedEquipmentList.filter(e => e.id !== row.id));
      toast.info(`${row.name} attached to ${host.name}`);
      return;
    }
    let slot = inferSlot(probe);
    if (!slot) { toast.warn(`${row.name} doesn't go in an equipment slot`); return; }
    // A second ring takes the free Ring 2 slot instead of evicting the first
    // (jjIe4yyTe1rZL4Frjsds: three rings owned, Equip on each kept
    // landing in Ring 1 and bumping the one already worn — Ring 2 was
    // reachable only through its own Browse button). Same rule the buy
    // path applies above.
    if (slot === 'ring' && equippedInSlot('ring') && !equippedInSlot('ring2')) slot = 'ring2';
    // A two-handed weapon always goes to mainHand, never offHand — checking
    // this BEFORE the mainHand-full redirect below is what fixes it
    // (1QeKNPQGDjVljFY7NwWJ: re-equipping a two-handed
    // execution axe was landing in the off hand instead of taking the main
    // hand back from whatever else was equipped there).
    const isTwoHanded = probe.handsRequired?.toLowerCase() === 'two-handed' || !!probe.isDoubleWeapon;
    if (slot === 'mainHand' && !isTwoHanded && equippedInSlot('mainHand') && !equippedInSlot('offHand')) slot = 'offHand';
    if (slot === 'shield' && equippedInSlot('mainHand')?.handsRequired?.toLowerCase() === 'two-handed') {
      toast.warn('Cannot equip a shield while wielding a two-handed weapon');
      return;
    }
    // Small wielders (PH p.215): no two-handed weapon without the Small
    // property; a versatile weapon takes both hands.
    let forcedTwoHanded = false;
    if (slot === 'mainHand' || slot === 'offHand') {
      const wield = canWieldAtSize(store.size, probe);
      if (!wield.ok) { toast.warn(wield.reason ?? 'Small characters can\'t use two-handed weapons'); return; }
      if (slot === 'mainHand') forcedTwoHanded = versatileForcedTwoHanded(store.size, probe);
    }
    if ((slot === 'shield' || slot === 'offHand') && occupiesBothHands(store.size, equippedInSlot('mainHand'))
      && equippedInSlot('mainHand')?.handsRequired?.toLowerCase() !== 'two-handed') {
      toast.warn(`${equippedInSlot('mainHand').name} takes both hands — no ${slot === 'shield' ? 'shield' : 'off-hand item'} beside it`);
      return;
    }
    store.setSelectedEquipment(store.selectedEquipmentList.map(e => {
      if (e.id === row.id) {
        const merged: any = { ...e, equippedSlot: slot, ...(forcedTwoHanded ? { versatileMode: '2h' } : {}) };
        if (detail) {
          Object.assign(merged, {
            weaponGroup: detail.weaponGroup, weaponProperties: detail.weaponProperties,
            handsRequired: detail.handsRequired, armorType: detail.armorType,
            armorCategory: detail.armorCategory, armorBonus: detail.armorBonus,
            shieldBonus: detail.shieldBonus,
            checkPenalty: detail.checkPenalty ?? undefined,
            speedPenalty: detail.speedPenalty ?? undefined,
            enhancement: detail.enhancement, implementGroup: detail.implementGroup,
            implementEquiv: detail.implementEquiv ?? undefined,
            alternateSlot: detail.alternateSlot ?? undefined,
            rawRules: detail.rawRules ?? undefined,
            isDoubleWeapon: detail.isDoubleWeapon ?? undefined,
            doubleSecondary: detail.doubleSecondary ?? undefined,
          });
          if (!merged.propertyEffects) {
            const fx = buildPropertyEffects(detail.property, { rawRules: detail.rawRules, enhancement: detail.enhancement });
            if (fx.length) merged.propertyEffects = fx;
          }
        }
        return merged;
      }
      // The previous occupant steps back to inventory, not out of existence.
      if (e.equippedSlot === slot) return { ...e, equippedSlot: undefined };
      // A two-handed weapon taking the main hand needs the off hand and
      // shield free too — both step back to inventory the same way.
      if (isTwoHanded && slot === 'mainHand'
        && (e.equippedSlot === 'offHand' || e.equippedSlot === 'shield')) {
        return { ...e, equippedSlot: undefined };
      }
      // A Small wielder's versatile weapon fills both hands: the shield and
      // off-hand item step back to inventory the same way.
      if (forcedTwoHanded && (e.equippedSlot === 'offHand' || e.equippedSlot === 'shield')) return { ...e, equippedSlot: undefined };
      return e;
    }));
  } finally { equippingOwned.value = null; }
}

/** Slot -> carried: the item stays owned (and paid for), contributes no
 *  bonuses, and can be re-equipped from the inventory list (a user's
 *  tracker report asked for exactly this instead of slot-shunting). */
function unequipItem(item: any) {
  store.setSelectedEquipment(store.selectedEquipmentList.map(e =>
    e.id === item.id ? { ...e, equippedSlot: undefined } : e));
}

/** Buy one more of an owned stackable gear item (ritual components, ammo).
 *  Gold tracking follows quantity automatically. */
function addOneGear(item: { id: string }) {
  store.setSelectedEquipment(store.selectedEquipmentList.map(e =>
    e.id === item.id ? { ...e, quantity: (e.quantity ?? 1) + 1 } : e));
}

// ── Recommendation buy ──────────────────────────────────────
const addingRec = ref<string | null>(null);

async function buyRecommended(name: string, fromSlot?: string) {
  addingRec.value = name;
  try {
    const params = new URLSearchParams({ nameExact: name, level: String(store.level), limit: '1' });
    const url = BASE ? `${BASE}/api/builder/equipment?${params}` : `/api/builder/equipment?${params}`;
    const res = await fetch(url);
    if (res.ok) {
      const data = await res.json();
      const items: EquipmentItem[] = data.items || data;
      if (items.length > 0) {
        // No already-owned guard: selectItem stacks unslotted consumables
        // (ritual components could only ever be bought once and one unit —
        // Discord 2026-07-25).
        // The originating slot rides along — the off-hand row's suggested
        // dagger equipped to MAIN HAND and displaced the broadsword
        // (tracker): inferSlot has no idea which
        // row the button lived in.
        await selectItem(items[0], false, fromSlot);
      } else {
        toast.warn(`Could not find "${name}" in the equipment database`);
      }
    }
  } catch {
    toast.error(`Failed to add ${name}`);
  }
  finally { addingRec.value = null; }
}

// Composite rows have two DIRECT targets: the item name previews the BASE,
// the enchant/augment chip previews the TEMPLATE. (v0.7.001's alternation
// on a single shared target read as "reversed" — whichever half you
// clicked, parity could hand you the other one. Same day.)
function previewEquipped(item: any, part?: 'base' | 'attached' | 'enchant' | 'augment') {
  // Each chip names its own template — with BOTH an enchantment and a
  // dragonshard attached, the old shared 'attached' resolver always
  // picked the enchantment, so clicking the shard chip showed the
  // enchantment's description (2026-08-09).
  const attached = part === 'augment'
    ? (item.augment?.id ? item.augment : null)
    : part === 'enchant'
      ? (item.enchantment?.id ? item.enchantment : null)
      : item.enchantment?.id ? item.enchantment : item.augment?.id ? item.augment : null;
  if (!attached) return emit('preview', baseEntryId(item.id), item.name);
  const composite = part === 'augment' || (!item.enchantment && item.augment)
    ? `${item.name} [${attached.name}]`
    : composeItemDisplayName(item.name, attached.name);
  if (part === 'attached' || part === 'enchant' || part === 'augment') return emit('preview', attached.id, composite);
  emit('preview', baseEntryId(item.id), composite);
}
</script>

<template>
  <div class="equipment-step">
    <!-- Sticky gold bar -->
    <GoldBudgetBar />

    <!-- Equipment Slots -->
    <div class="slots-section">
      <h4 class="section-title">Equipment Slots</h4>
      <div class="slots-list">
        <template v-for="slot in EQUIPMENT_SLOTS" :key="slot">
          <div v-if="isSlotVisible(slot)" class="slot-cell">
            <EquipmentSlotRow
              :slot="slot"
              :item="equippedInSlot(slot)"
              :recommendation="slotRecommendations.get(slot)"
              :adding="addingRec === slotRecommendations.get(slot)?.name"
              :is-proficient="equippedInSlot(slot) ? isProficient(equippedInSlot(slot)) : undefined"
              :proficiency-note="equippedInSlot(slot) ? checkProficiency(equippedInSlot(slot)!).note : undefined"
              :can-toggle-mode="equippedInSlot(slot) ? canBeWeaponOrImplement(equippedInSlot(slot)) : false"
              :is-versatile="equippedInSlot(slot) ? isVersatileWeapon(equippedInSlot(slot)) : false"
              :has-alternate-slot="equippedInSlot(slot) ? !!(equippedInSlot(slot) as any).alternateSlot : false"
              :enchantable="['mainHand', 'offHand', 'armor', 'shield', 'implement'].includes(slot)"
              :augmentable="['mainHand', 'offHand', 'implement'].includes(slot)"
              :can-draw="slot.startsWith('embedded') && !!equippedInSlot(slot)"
              :can-stow="['mainHand', 'offHand'].includes(slot) && !!equippedInSlot(slot) && canStowItem(equippedInSlot(slot))"
              :can-attack-implement="canPickAttackImplement(slot)"
              :is-attack-implement="isAttackImplementSlot(slot)"
              :attack-implement-only="wieldedImplementCount === 1"
              @attack-implement="toggleAttackImplement"
              @draw="drawEmbedded"
              @stow="stowToArm"
              @unequip="unequipItem"
              @browse="openBrowse"
              @buy-recommended="buyRecommended"
              @remove="removeItem"
              @preview="previewEquipped"
              @toggle-mode="toggleEquipmentMode"
              @toggle-versatile="toggleVersatileMode"
              @swap-slot="swapAlternateSlot"
              :needs-base="needsBaseItem(equippedInSlot(slot))"
              @choose-base="chooseBaseFor"
              @enchant="openEnchant"
              @remove-enchant="(it) => { store.attachEnchantment(it.id, null); store.setDamageTypeSwitch(it.id, null) }"
              @augment="openAugment"
              @remove-augment="(it) => store.attachAugment(it.id, null)"
            />
            <form v-if="needsBaseType(equippedInSlot(slot))" class="slot-effects"
              @submit.prevent="repairBaseType(equippedInSlot(slot))">
              <label>Missing base type
                <input v-model="baseTypeNames[equippedInSlot(slot).id]"
                  :placeholder="slot === 'armor' ? 'e.g. Leather Armor' : 'e.g. Longsword'" required />
              </label>
              <button type="submit" :disabled="!!repairingBase">Set base type</button>
              <small>Restores this owned item's weapon or armor type without buying another item.</small>
            </form>
            <p v-if="isAttackImplementSlot(slot)" class="slot-effects slot-impl-line">
              ★ Your implement attacks use {{ equippedInSlot(slot)?.name }}<template v-if="wieldedImplementCount === 1"> (your only implement in hand)</template><template v-else> (starred)</template>.
            </p>
            <p v-if="slot === 'implement' && !equippedInSlot(slot) && store.context?.equipment?.implement" class="slot-effects">
              Using {{ store.context.equipment.implement.name }} as your implement from its current hand.
            </p>
            <!-- A held implement (wand, orb, rod, staff, tome, totem) beside
                 full hands — PH p.55-56. Said, never refused. -->
            <p v-if="slot === 'implement' && heldImplementWarning" class="slot-effects slot-note">
              {{ heldImplementWarning }}
            </p>
            <!-- 0.8.362 (7FwMjqsL): the item's own damage-type switch (Frost Weapon's at-will power). -->
            <label
              v-if="['mainHand', 'offHand', 'implement'].includes(slot) && equippedInSlot(slot) && damageSwitchOptions[equippedInSlot(slot).id]?.length"
              class="ki-attune-row" data-test="damage-switch"
              title="This item's own power changes the damage it deals. Switch it on and its attacks count as that damage type for your feats, shards and items."
            >
              <span>Damage dealt by {{ equippedInSlot(slot).enchantment?.name ?? equippedInSlot(slot).name }}:</span>
              <select :value="equippedInSlot(slot).damageTypeSwitch?.type ?? ''" :aria-label="`Damage type of ${equippedInSlot(slot).name}`" @change="onDamageSwitch(equippedInSlot(slot), $event)">
                <option value="">Normal</option>
                <option v-for="o in damageSwitchOptions[equippedInSlot(slot).id]" :key="o.type" :value="o.type">{{ capitalize(o.type) }}{{ o.untypedOnly ? ' (untyped damage only)' : '' }}</option>
              </select>
            </label>
            <!-- Ki focus attunement (PHB3 p.206): use the ki focus's
                 enhancement bonus in place of the weapon's. Shown only when
                 a ki focus sits in the implement slot. -->
            <label
              v-if="['implement', 'mainHand', 'offHand'].includes(slot) && equippedInSlot(slot) && /ki focus/i.test(`${equippedInSlot(slot).magicItemType ?? ''} ${equippedInSlot(slot).name}`)"
              class="ki-attune-row"
              title="PHB3 p.206: while wielding an attuned ki focus, you can use its enhancement bonus instead of your weapon's when attacking with that weapon"
            >
              <!-- 0.8.349 (D-TELE): on by default with ki focus proficiency (the delve reads the same rule); unticking it is
                   remembered and honoured in the delve too. 0.8.351 (B-RULES2, decision 13): without ki focus
                   proficiency the box is refused (RAW) and the hint names where the proficiency comes from. -->
              <input type="checkbox" data-test="ki-attune" :checked="store.kiFocusAttuned" :disabled="!store.kiFocusProficiency && !store.kiFocusAttuned" @change="onKiAttune($event)" />
              <span>Attune: use this ki focus's enhancement bonus for weapon attacks</span>
            </label>
            <p
              v-if="['implement', 'mainHand', 'offHand'].includes(slot) && equippedInSlot(slot) && /ki focus/i.test(`${equippedInSlot(slot).magicItemType ?? ''} ${equippedInSlot(slot).name}`) && !store.kiFocusProficiency"
              class="slot-effects slot-note" data-test="ki-attune-hint"
            >{{ kiFocusProficiencyHint() }}</p>
            <!-- Property-effect chips + manual bonus, under a filled slot -->
            <div v-if="equippedInSlot(slot)" class="slot-effects">
              <ItemEffectChips
                v-if="effectsForSlot(slot).length"
                :effects="effectsForSlot(slot)"
                mode="builder"
                @toggle="fx => onToggleEffect(equippedInSlot(slot), fx)"
                @remove="fx => onRemoveEffect(equippedInSlot(slot), fx)"
              />
              <button class="add-bonus-btn" @click="openManual(equippedInSlot(slot).id)"
                title="Add a custom stat bonus to this item (free edit)">
                {{ manualForItem === equippedInSlot(slot).id ? '− Cancel' : '+ Custom bonus' }}
              </button>
              <div v-if="manualForItem === equippedInSlot(slot).id" class="manual-form">
                <select v-model="manualStat" class="manual-field">
                  <option v-for="s in MANUAL_STATS" :key="s.key" :value="s.key">{{ s.label }}</option>
                </select>
                <input v-model.number="manualValue" type="number" class="manual-field manual-num" />
                <select v-model="manualType" class="manual-field">
                  <option value="item">item</option>
                  <option value="untyped">untyped</option>
                  <option value="power">power</option>
                  <option value="feat">feat</option>
                </select>
                <button class="manual-add" @click="submitManual(equippedInSlot(slot).id)">Add</button>
              </div>
            </div>
          </div>
        </template>
        <!-- Show/hide compact slots toggle on mobile -->
        <button
          v-if="isMobile && hiddenEmptyCount > 0 && !showAllSlots"
          class="show-more-slots"
          @click="showAllSlots = true"
        >
          Show {{ hiddenEmptyCount }} more slots...
        </button>
      </div>
    </div>

    <!-- Gear & Inventory -->
    <GearSection
      :recommendations="gearRecommendations"
      :adding-rec="addingRec"
      :needs-base="needsBaseItem"
      @preview-rec="previewRecommended"
      @buy-recommended="buyRecommended"
      @remove="removeItem"
      @add-one="addOneGear"
      @equip="equipOwned"
      @preview="previewEquipped"
      @enchant="openEnchant"
      @remove-enchant="(it) => store.attachEnchantment(it.id, null)"
      @choose-base="chooseBaseFor"
      @browse="(slot) => openBrowse(slot || 'gear')"
    />

    <!-- Magic Items (level 2+) -->
    <MagicItemSection
      v-if="magicItemBudget.length > 0"
      :magic-item-budget="magicItemBudget"
      @browse="openBrowse"
    />

    <!-- Inherent bonuses: THE low-magic campaign option, so it belongs where
         people shop for magic — it used to live only behind ⚙ Customize and
         two Reddit-wave users couldn't find it. -->
    <label class="inherent-row">
      <input
        type="checkbox"
        :checked="store.inherentBonuses"
        @change="store.inherentBonuses = ($event.target as HTMLInputElement).checked; store.recompute()"
      />
      <span class="inherent-label">Inherent bonuses</span>
      <span class="inherent-hint">
        Low-magic campaign option (DMG2): enhancement bonuses to attack, damage, and defenses
        come from level instead of gear. Never stacks with magic items — you get the higher.
      </span>
    </label>

    <!-- Rituals moved to their own conditional step (RitualsStep) -->

    <!-- Template base-item prompt: "+2 Magic Weapon" → which weapon? -->
    <Teleport to="body">
      <div v-if="pendingTemplate" class="tpl-overlay" @click.self="pendingTemplate = null">
        <div class="tpl-modal">
          <div class="tpl-title">{{ pendingTemplate.item.name }}</div>
          <p class="tpl-hint">
            Magic {{ TEMPLATE_WORDS[pendingTemplate.kind][0] }} are templates applied
            to a base {{ TEMPLATE_WORDS[pendingTemplate.kind][1] }}.
            Apply this one to:
          </p>
          <div class="tpl-list">
            <button
              v-for="c in pendingTemplate.candidates"
              :key="c.id"
              type="button"
              class="tpl-row"
              @click="applyTemplateTo(c)"
            >
              <span class="tpl-row-name">{{ c.name }}</span>
              <span v-if="c.equippedSlot" class="tpl-row-slot">{{ c.equippedSlot === 'mainHand' ? 'main hand' : c.equippedSlot === 'offHand' ? 'off hand' : c.equippedSlot }}</span>
            </button>
          </div>
          <div class="tpl-actions">
            <button type="button" class="tpl-untyped" @click="addTemplateUntyped()">Add without a base item</button>
            <button type="button" class="tpl-cancel" @click="pendingTemplate = null">Cancel</button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Magic armor with no suit under it: which kind of armor is it?
         (0.8.314.) Proficient families first, and the masterwork the
         bonus reaches is named rather than asked about — the PHB ladder puts
         at most one rung within reach of any bonus. -->
    <Teleport to="body">
      <div v-if="pendingArmorBase" class="tpl-overlay" @click.self="pendingArmorBase = null">
        <div class="tpl-modal">
          <div class="tpl-title">{{ pendingArmorBase.item.name }}</div>
          <p class="tpl-hint">
            Magic armor is a template applied to a suit of armor — you don't buy the suit separately
            (PHB p.212: masterwork armor costs “Special”, and the magic armor's price covers it).
            What kind of armor is this?
          </p>
          <div class="tpl-list">
            <button
              v-for="o in pendingArmorBase.options"
              :key="o.internalId"
              type="button"
              class="tpl-row"
              @click="applyArmorBase(o)"
            >
              <span class="tpl-row-name">{{ o.name }}</span>
              <span v-if="o.proficient" class="tpl-row-slot">proficient</span>
              <span v-if="o.rung" class="tpl-row-slot">
                +{{ pendingArmorBase.enhancement }} → {{ o.rung }} (masterwork)
              </span>
            </button>
          </div>
          <div class="tpl-actions">
            <button type="button" class="tpl-untyped" @click="addArmorTemplateUntyped()">Add without a suit</button>
            <button type="button" class="tpl-cancel" @click="pendingArmorBase = null">Cancel</button>
          </div>
        </div>
      </div>
    </Teleport>

    <!-- Item Picker Drawer (opens when Browse clicked) -->
    <Teleport to="body">
      <div v-if="browseSlot" class="picker-overlay" @click.self="closeBrowse">
        <div class="picker-container">
          <ItemPickerDrawer
            :key="baseForTemplate ? `base:${baseForTemplate.template.id}` : 'browse'"
            :slot-type="browseSlot"
            :magic-item-level="browseMagicLevel"
            :enchant-for="enchantFor"
            :base-for="baseForTemplate ? { name: baseForTemplate.template.name, kind: TEMPLATE_WORDS[baseForTemplate.kind][1], canSkip: !baseForTemplate.rowId, templateId: baseForTemplate.template.internalId || baseForTemplate.template.id } : null"
            :available-gold="browseAvailableGold"
            @select="selectItem"
            @take="(item) => selectItem(item, true)"
            @preview="(item) => emit('preview', item.id, item.name)"
            @close="closeBrowse"
            @skip-base="addBaseTemplateUntyped"
          />
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
/* No height/overflow here — the parent .step-content (BuilderPageV3.vue) provides the
 * scroll container. Setting height:100% + overflow-y:auto here created two competing
 * scroll containers (Bug B) so neither could scroll reliably on some viewports.
 * GoldBudgetBar's position:sticky now anchors to .step-content, which is what we want. */
.equipment-step {
  display: flex;
  flex-direction: column;
  /* Roomier section rhythm — the old space-3 stack read as cramped once
   * slots + gear + magic items all rendered. */
  gap: var(--space-5);
  padding-bottom: var(--space-4);
}

/* ── Inherent bonuses row ──────────────────────────────────── */
.inherent-row {
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-surface); cursor: pointer;
}
.inherent-row input { accent-color: var(--accent-gold); cursor: pointer; }
.inherent-label { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
.inherent-hint { width: 100%; font-size: var(--text-xs); color: var(--text-muted); line-height: 1.4; }

/* ── Template base-item prompt ─────────────────────────────── */
.tpl-overlay {
  position: fixed; inset: 0; z-index: 2100;
  background: rgba(0,0,0,0.6);
  display: flex; align-items: center; justify-content: center;
  padding: var(--space-4);
}
.tpl-modal {
  width: 100%; max-width: 420px; max-height: 80vh; overflow-y: auto;
  background: var(--bg-secondary); border: 1px solid var(--accent-gold);
  border-radius: var(--border-radius-md); padding: var(--space-4);
  display: flex; flex-direction: column; gap: var(--space-3);
}
.tpl-title { font-size: var(--text-base); font-weight: 700; color: var(--accent-gold); }
.tpl-hint { margin: 0; font-size: var(--text-sm); color: var(--text-secondary); line-height: 1.4; }
.tpl-list {
  display: flex; flex-direction: column;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius); overflow: hidden;
}
.tpl-row {
  display: flex; align-items: center; justify-content: space-between; gap: var(--space-2);
  padding: 10px 12px; min-height: 44px; background: var(--bg-surface); border: none;
  border-bottom: 1px solid var(--border-subtle); cursor: pointer; text-align: left;
}
.tpl-row:last-child { border-bottom: none; }
.tpl-row:hover { background: var(--bg-hover); }
.tpl-row-name { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
.tpl-row-slot { font-size: var(--text-xs); color: var(--text-muted); white-space: nowrap; }
.tpl-actions { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.tpl-untyped {
  background: none; border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
  padding: 6px 12px; min-height: 36px; color: var(--text-secondary); font-size: var(--text-xs); cursor: pointer;
}
.tpl-untyped:hover { color: var(--text-primary); border-color: var(--text-muted); }
.tpl-cancel { background: none; border: none; color: var(--text-muted); font-size: var(--text-sm); cursor: pointer; min-height: 36px; }
.tpl-cancel:hover { color: var(--text-primary); }

/* ── Slots section ─────────────────────────────────────────── */
.slots-section {
  display: flex;
  flex-direction: column;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  overflow: hidden;
}

.section-title {
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: var(--text-muted);
  padding: var(--space-2) var(--space-3);
  background: var(--bg-secondary);
  margin: 0;
}

/* Roomy single-column slot list (the maintainer preferred list over the 2-up
 * grid) — each slot is a distinct card row with breathing room. */
.slots-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.slot-cell {
  background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm);
  overflow: hidden;
}

.show-more-slots {
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  border: none;
  color: var(--text-muted);
  font-size: var(--text-xs);
  cursor: pointer;
  transition: all 0.15s ease;
  text-align: center;
}
.show-more-slots:hover { color: var(--accent-gold); background: var(--bg-hover); }

/* ── Picker overlay ────────────────────────────────────────── */
.picker-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0,0,0,0.5);
  z-index: 100;
  display: flex;
  align-items: center;
  justify-content: center;
}

.picker-container {
  width: 90vw;
  max-width: 520px;
  max-height: 80vh;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  box-shadow: 0 8px 32px rgba(0,0,0,0.4);
}

@media (max-width: 767px) {
  .picker-overlay {
    align-items: flex-end;
  }
  .picker-container {
    width: 100vw;
    max-width: none;
    max-height: 85vh;
    border-radius: var(--border-radius) var(--border-radius) 0 0;
    border-bottom: none;
  }
}

@media (min-width: 1024px) {
  /* On laptop/desktop, the picker could open in the detail panel instead.
     For now, keep as modal — Phase 5 can move it inline. */
}

/* Property-effect chips + manual bonus row under a filled slot */
.ki-attune-row {
  display: flex; gap: var(--space-2); align-items: baseline;
  padding: 2px var(--space-3) var(--space-1);
  font-size: var(--text-xs); color: var(--text-secondary);
  background: var(--bg-surface);
  cursor: pointer;
}
.ki-attune-row input { cursor: pointer; }

.slot-effects {
  display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-2);
  padding: 2px var(--space-3) var(--space-2) calc(70px + var(--space-3) + var(--space-2));
  background: var(--bg-surface);
}
/* Informational slot note (held implement with no free hand) — the same
   under-slot band as the effect chips, in the muted hint voice. */
.slot-note {
  display: block;
  font-size: var(--text-xs); line-height: 1.4;
  color: var(--text-secondary);
}
/* Custom-bonus affordance — was a 10px micro-link that read as debris. */
.add-bonus-btn {
  display: inline-flex; align-items: center;
  min-height: 24px;
  font-size: var(--text-2xs); font-weight: 600; padding: 2px 8px; border-radius: var(--border-radius-lg);
  border: 1px dashed var(--border-primary); background: transparent;
  color: var(--text-muted); cursor: pointer;
  transition: all 0.15s ease;
}
.add-bonus-btn:hover { border-color: var(--accent-gold); color: var(--accent-gold); }
@media (pointer: coarse) { .add-bonus-btn { min-height: 32px; } }
.manual-form { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.manual-field {
  font-size: var(--text-xs); padding: 4px 6px; border-radius: var(--border-radius-sm); min-height: 28px;
  border: 1px solid var(--border-primary); background: var(--bg-primary); color: var(--text-primary);
}
.manual-num { width: 44px; }
.manual-add {
  font-size: var(--text-2xs); font-weight: 600; padding: 2px 8px; border-radius: var(--border-radius-sm);
  border: 1px solid rgba(196,163,90,0.4); background: rgba(196,163,90,0.12);
  color: var(--accent-gold); cursor: pointer;
}
@media (max-width: 767px) {
  .slot-effects { padding-left: var(--space-3); }
}
</style>
