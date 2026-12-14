import { dropGripWhenHandFilled } from '@heroic4e/shared/rules/versatileGrip.js';
import { enchantmentCompatibility, baseFromSource, type EnchantmentBase, type EnchantmentRestriction } from '../utils/enchantmentCompatibility.js';
/**
 * Builder V3 Store — data-driven character builder powered by the RuleNode interpreter.
 *
 * Instead of calling legacy API endpoints that regex-parse text fields,
 * this store:
 * 1. Loads scaffolding data (Level entries, Internal flags) once on init
 * 2. Loads entry bundles (race, class) on selection
 * 3. Runs the interpreter to build a CharacterEvalContext
 * 4. Exposes computed properties derived from the context
 *
 * All game rules come from the XML rule nodes. Zero hard-coded rules.
 * Homebrew entries with RuleNode[] work through the same pipeline.
 */

import { defineStore } from 'pinia';
import { ref, computed, shallowRef, watch, triggerRef } from 'vue';
import {
  createContext,
  evaluateEntry,
  getStat,
  getStackedStat,
  getPowerSelectionsFromContext,
  getFeatSlotCountFromContext,
  getFeatSlotsFromContext,
  getPowerReplacementsFromContext,
  applyAbilityBonuses,
  applyEquipmentBonuses,
  resolveWeapliments,
  revalidateWearingConditions,
  resolveDeferredStatRefs,
  refreshAbilityModBonuses,
  restackSkillMisc,
  restackResistances,
  isNarrativeConditional,
  computeDefenses,
  computeActiveItemSets,
  applyActiveItemSets,
  evaluateAllEquippedItems,
  synthesizeDoubleWeaponGrants,
  seedEquipmentCategoryGrants,
  pushTypedStatBonus,
  getSkillAbilityMod,
  backgroundBenefitRules,
  BACKGROUND_BENEFIT_KEY,
  BACKGROUND_BENEFIT_CATEGORY,
  ownBenefitOption,
  gateItemRulesByProperty,
  checkRequires,
  type CharacterEvalContext,
  type ComputedDefenses,
  type EntryWithRules,
  type EntryResolver,
  type PendingSelection,
  type ItemSetsData,
  type ActiveItemSet,
} from '@heroic4e/shared/interpreter';
import type { RuleNode } from '@heroic4e/shared';
import type { AbilityScores, BonusType } from '@heroic4e/shared/rules/types.js';
import { ALL_SKILLS, SKILL_ABILITY_MAP, SKILL_TRAINING_BONUS } from '@heroic4e/shared/rules/constants.js';
import { isAlwaysActiveItemKind } from '@heroic4e/shared/rules/alwaysActiveItems.js';
import { selectScopedPowerUsages, selectScopedAbilityAlternatives } from '@heroic4e/shared/rules/selectPowerUsage.js';
import { directPowerUsages } from '../utils/directPowerUsage.js';
import { restrictedFeatSlots } from '../utils/restrictedFeatSlots.js';
import { swapQuotaByUsage, multiclassPicksByUsage, type SwapReplacement } from '../utils/multiclassSwapQuota.js';
import { readGrantedPowerSwaps, serializeGrantedPowerSwaps, judgeGrantedSwaps, grantedSwapSelections, swapExemptSlot, type GrantedPowerSwap } from '../utils/grantedPowerSwap.js';
import { emptySaveRefusal } from '../utils/builderSaveGuard.js';
import { normalizeWorlds, readSavedWorlds, toggleWorld } from '../utils/campaignWorlds.js';
import { normalizeBiography, emptyBiography, clampBiographyField, type Biography, type BiographyKey } from '../utils/biography.js';
import { normalizeSourceExceptions, setException, emptySourceExceptions, type SourceExceptions, type SourceExceptionKind, type EntryRef } from '../utils/sourceExceptions.js';
import type { LinkedCampaignRules } from '../utils/campaignSourceRules.js';
import { hasSpellbookFeature, spellbookPairsOf, stampSpellbookPairs } from '@heroic4e/shared/rules/spellbookPairs.js';
import { applyHybridArmorIntersection } from '@heroic4e/shared/rules/hybrid.js';
import { droppedElementIds } from '@heroic4e/shared/rules/elementDrops.js';
import { effectiveSlotLevelsFromSchedule } from '@heroic4e/shared/rules/slots.js';
import { inherentBonusesAt } from '@heroic4e/shared/rules/inherentBonuses.js';
import { isEmbeddedSlot } from '@heroic4e/shared/rules/embedding.js';
import { skillTakesArmorPenalty, totalArmorCheckPenalty, armorFinesseTypes, totalArmorSpeedPenalty, armorSpeedPenaltyWithOverride } from '@heroic4e/shared/rules/skills.js';
import { exportAttackRiders, implementTypeFromName, type RiderWield } from '@heroic4e/shared/rules/attackRiders.js';
import { orphanedSkillTrainingKeys, withoutChoiceKeys } from '../utils/orphanedChoices.js';
import { hybridHalfOf } from '../utils/hybridPowerPairing.js';
import { exportPowerRules } from '@heroic4e/shared/rules/powerRules.js';
import { usageRulesStamp } from '../utils/tablePowerUses.js';
import { conditionalDefensesStamp } from '@heroic4e/shared/rules/conditionalDefenses.js';
import { getStartingGoldBudget, getDmg1StartingBudget } from '@heroic4e/shared/rules/constants.js';
import { computeSpentGold, resolveStartingGoldMode, loadStartingGoldMode } from '../composables/equipmentGold.js';
import { computePurse, normalizeLedger, type CoinDelta, type CoinTxn } from '../utils/coinLedger.js';
import { emptyLayout, normalizeLayout, serializeLayout, moveInOrder, type InventoryLayout, type CustomItem } from '../utils/inventory.js';
import { CAMPAIGN_SETTINGS, type CampaignSetting } from '@heroic4e/shared/rules/campaignSetting.js';
import {
  buildPropertyEffects, isNumericEffectStat, isTypedEffectStat, isCardFoldStat, effectStatLabel,
  canonicalizeCustomBonusStat,
  type StoredPropertyEffect,
} from '@heroic4e/shared/rules/itemProperties.js';
import { collectPowerTextAdditions } from '@heroic4e/shared/rules/powerTextAdditions.js';
import { homebrewModifyReminders } from '../utils/homebrewModifyReminders.js';
import {
  initInterpreterData as defaultInitInterpreterData,
  loadEntryBundle as defaultLoadEntryBundle,
  loadCategoryOptions,
  evictHomebrewBundles,
  loadEntryBundles as defaultLoadEntryBundles,
  buildEntryResolver,
  fetchItemSets as defaultFetchItemSets,
} from '../api/interpreter.js';
import { inferEquipmentSlot } from '../composables/equipmentSlot.js';
import {
  bonusFeatPicks, bonusSkillPicks, featureBoundFeatNames, isBonusFeatSelect, isBonusPickRecord, isBonusSkillSelect,
  selectKeys, withBonusRecords,
} from '../utils/raceBonusPicks.js';
import type { BuilderSnapshotRuntime } from '../api/characterSnapshotData.js';
import type { SelectedCompanionProvider } from '../utils/companionProviders.js';
import { COMPANION_ABILITY_INCREASE_LEVELS } from '../utils/companionProviders.js';
import { migratePayload, PAYLOAD_REV } from '../utils/payloadMigrations.js';
import {
  isHomebrewId,
  parseHomebrewId,
  getCachedHomebrewEntries,
  homebrewSnapshotEntries,
  payloadIdTokens,
  seedHomebrewCache,
  evictHomebrewPack,
  findUpdatedPacks,
  resolveHomebrewBundle,
  getOverlaysForId,
  HOMEBREW_MARKER,
  stalePathCopies,
} from '../utils/homebrewResolve.js';
import { rulesWithoutAbsorbedGrants } from '../utils/hybridTalentOptions.js';
import { grantTypesById } from '../utils/grantKinds.js';
import {
  saveCharacter as firestoreSave,
  loadCharacter as firestoreLoad,
  logAnalyticsEvent,
} from '../firebase.js';
import { useAuthStore } from './auth.js';
import { baseEntryId } from '../utils/entryId.js';
import { summarizeProficiencies, type ProficiencyEntry, type ProficiencySummary } from '../utils/proficiencySummary.js';
import { isUnearnedSlotKey } from '../utils/normalizeBuild.js';
import { relocateUnearnedSlotPicks } from '../utils/slotKeys.js';
import { healScopedSlotPicks, rehomeMovedSlotPicks } from '../utils/slotRehome.js';
import { describeDrift, stampDrift } from '../utils/statStaleness.js';
import { stampIsOutdated, stampVersionField } from '../utils/stampVersion.js';
import { foreignStampAdvisory } from '../utils/stampAdvisory.js';
import {
  bloodiedCaption as bloodiedCaptionFor, healingSurgeParts, hitPointParts,
  sumParts, surgeValueCaption as surgeValueCaptionFor, type StatPart,
} from '../utils/statParts.js';
import {
  canAttachBase, composeItemOnBase, compoundBaseKind, compoundBaseNames,
} from '../composables/equipmentBase.js';
import { composeItemDisplayName } from '../utils/itemName.js';
import { fetchWithBackoff } from '../utils/fetchBackoff.js';
import { UNARMED_DIE, unarmedDie } from '../utils/unarmedAttack.js';
import { sheetInitiative } from '../utils/sheetInitiative.js';
import { kiFocusAttuned as kiFocusAttunedRule, kiFocusProficient } from '../utils/kiFocusAttunement.js';
import { weaponGroupList } from '../utils/weaponGroups.js';

// ── Types ─────────────────────────────────────────────────────

export interface BuilderState {
  ready: boolean;
  loading: boolean;
  error: string | null;
}

/**
 * What the equipment-details service emits into an item's `rawRules`.
 *
 * A save freezes each item's rules at equip time, so a node the service only
 * started deriving LATER never reaches an existing character. Bump this when
 * the service begins emitting a node saved rows cannot already have, and every
 * save behind it refreshes its equipped rows' rules once on load.
 *
 *   1 — the weapliment marker (`_ImplementForPower` derived from the row's own
 *       Property / description sentence), 0.8.266.
 */
export const ITEM_RULES_REV = 1;

/** A fresh local id for a character that has never been saved (the store's `draftId`). */
function newDraftId(): string {
  try {
    const c = globalThis.crypto;
    if (c && typeof c.randomUUID === 'function') return `d-${c.randomUUID()}`;
  } catch { /* an insecure origin has no randomUUID */ }
  return `d-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}


// ── Store ─────────────────────────────────────────────────────

export function createBuilderV3State(runtime?: BuilderSnapshotRuntime) {
  const initInterpreterData = runtime?.initInterpreterData ?? defaultInitInterpreterData;
  const loadEntryBundle = runtime?.loadEntryBundle ?? defaultLoadEntryBundle;
  const loadEntryBundles = runtime?.loadEntryBundles ?? defaultLoadEntryBundles;
  const fetchItemSets = runtime?.fetchItemSets ?? defaultFetchItemSets;
  const fetch = runtime?.fetch ?? globalThis.fetch.bind(globalThis);
  function background(stage: string, work: Promise<unknown>) {
    if (EQUIPMENT_HYDRATION_STAGES.has(stage)) trackEquipmentHydration(work);
    if (runtime) void runtime.track(stage, work).catch(() => {});
  }

  // ── Equipment hydration in flight ─────────────────────────
  // The reads that bring an equipped row's rules, base fields, Property
  // effects and set membership up to date run in the background after a load
  // or an import. Until they land, the sheet's numbers are missing whatever
  // they carry — a .dnd4e exported in that window (the API rate-limiting the
  // reads) went out with Dwrf_Axe's armor missing, AC 15 where CB says 23
  // (0.8.317). `equipmentHydrating` says whether any is still out;
  // `equipmentHydrated(ms)` waits for them (and for any they start in turn).
  const EQUIPMENT_HYDRATION_STAGES = new Set(['equipment healing', 'equipment rules', 'equipment properties', 'item sets']);
  const equipmentHydrationsInFlight = ref(0);
  const pendingEquipmentHydrations = new Set<Promise<void>>();
  function trackEquipmentHydration(work: Promise<unknown>): void {
    equipmentHydrationsInFlight.value++;
    const settled: Promise<void> = work.then(() => {}, () => {}).finally(() => {
      pendingEquipmentHydrations.delete(settled);
      equipmentHydrationsInFlight.value--;
    });
    pendingEquipmentHydrations.add(settled);
  }
  const equipmentHydrating = computed(() => equipmentHydrationsInFlight.value > 0);
  /** Resolves true once no equipment hydration is in flight, false when
   *  `timeoutMs` passes first (the reads keep going; nothing is cancelled). */
  async function equipmentHydrated(timeoutMs: number): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (pendingEquipmentHydrations.size > 0) {
      const left = deadline - Date.now();
      if (left <= 0) return false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.all([...pendingEquipmentHydrations]),
        new Promise<void>(r => { timer = setTimeout(r, left); }),
      ]);
      clearTimeout(timer);
    }
    return true;
  }


  // ── Initialization State ──────────────────────────────────
  const ready = ref(false);
  const loading = ref(false);
  const error = ref<string | null>(null);

  // ── Scaffolding Data (loaded once) ────────────────────────
  const scaffolding = shallowRef<EntryWithRules[]>([]);
  const nameMap = shallowRef<Record<string, string>>({});

  // ── Character Persistence ──────────────────────────────────
  const charId = ref<string | null>(null); // Firestore doc ID (null = unsaved)
  /** A local id for this character while it has no cloud id (0.8.317). Per-browser extras keyed on the character —
   *  the custom print sheet's layout — follow THIS draft, not every unsaved character that shares its name. It rides
   *  in the autosave (a reload keeps it) and outlives the first save (the sheet then moves what it filed under it to
   *  the cloud id); a new draft — a reset, an import, another character loaded — gets a new one. Never written to
   *  the cloud or to an export. */
  const draftId = ref<string>(newDraftId());
  const saving = ref(false);
  /** Why the last save() did not save (refused or failed), or null. Never the page-level `error`, which BuilderPage
   *  draws instead of the builder (jSwkUxBA — see utils/builderSaveGuard.ts). */
  const saveError = ref<string | null>(null);
  const lastSaved = ref<Date | null>(null);

  // ── Character Identity ────────────────────────────────────
  const characterName = ref('');
  const level = ref(1);
  const raceInternalId = ref<string | null>(null);
  const classInternalId = ref<string | null>(null);
  const paragonPathInternalId = ref<string | null>(null);
  const epicDestinyInternalId = ref<string | null>(null);
  const classBaseKeyAbilities = ref<string>(''); // From class API response
  const buildKeyAbilities = ref<string>('');    // From selected Build suggestion (overrides class)
  const classKeyAbilities = computed(() => buildKeyAbilities.value || classBaseKeyAbilities.value);
  const baseAbilities = ref<AbilityScores>({
    Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10,
  });

  // ── Trained Skills (user selections) ──────────────────────
  const trainedSkillNames = ref<string[]>([]);

  // ── Read-only viewing (DM opening a player's sheet) ───────
  /** True while the loaded character belongs to SOMEONE ELSE (campaign
   *  page "View sheet"). Loaded without charId so every doc-writing path
   *  is already inert; this flag additionally silences autosave — the
   *  viewer's own builder draft must never be replaced by a character
   *  they were only looking at. */
  const viewingReadOnly = ref(false);
  /** 0.8.353 (B-RULES4): a read-only view of someone else's character whose saved stamp an older version derived —
   *  the line the sheet shows (utils/stampAdvisory). The sheet itself shows this store's own recompute. */
  const foreignStampNote = ref<string | null>(null);
  /** 0.8.365: the Firestore id of the read-only character on view (charId stays null for it). */
  const readOnlyCharId = ref<string | null>(null);

  // ── Selected Powers ───────────────────────────────────────
  // Map of "usage:slotIndex" → power entry ID (entries table UUID)
  // e.g., { "At-Will:0": "abc-123", "Encounter:0": "def-456" }
  const selectedPowerMap = ref<Record<string, { id: string; internalId: string; name: string; className?: string }>>({});

  // ── Selected Feats ────────────────────────────────────────
  const selectedFeatList = ref<Array<{ id: string; internalId: string; name: string }>>([]);

  // ── Selected Equipment ──────────────────────────────────
  // Stored with enough detail to build EquipmentState for the interpreter
  interface StoredEquipItem {
    id: string;
    internalId: string;
    name: string;
    /** Where the user placed this item: 'armor', 'shield', 'mainHand', 'offHand', 'implement', 'neck', etc. */
    equippedSlot?: string;
    compatibilityBase?: EnchantmentBase;
    weaponCategory?: string;
    /** 0.8.351 (B-HBW2): a custom weapon's official weapon (utils/homebrewWeaponTie.ts), for "Weapon Proficiency (X)". */
    countsAsWeapon?: string;
    // Equipment detail fields (loaded from API)
    weaponGroup?: string;
    weaponProperties?: string;
    handsRequired?: string;
    armorType?: string;
    armorCategory?: string;
    armorBonus?: number;
    shieldBonus?: number;
    /** Armor/shield check penalty (negative, e.g. plate −2). Applies to
     *  Str/Dex/Con-based skill checks. Absent on pre-v0.6.039 saves. */
    checkPenalty?: number;
    /** Armor speed penalty (negative, e.g. plate −1). */
    speedPenalty?: number;
    enhancement?: number;
    implementGroup?: string;
    /** _ImplementEquiv specific ("Instrument", "Rod, Staff, Wand") — a
     *  weapliment declaration with no rules node (Shrieking Songbow family).
     *  Absent on saves from before v0.8.150; hydratePropertyEffects
     *  backfills it on load. */
    implementEquiv?: string;
    magicItemType?: string;
    goldCost?: number;
    /** True when the item was taken (found/gifted) rather than bought —
     *  excluded from the gold budget. Absent on older saves = bought. */
    acquiredFree?: boolean;
    /** 0.8.349: the campaign gift this row came from (utils/campaignGifts.ts) — a second accept adds nothing. */
    giftId?: string;
    /** 0.8.353 (T-LOOT): where a kept find came from ("Found in Proving Grounds run … on …"), shown under the row. */
    foundNote?: string;
    /** Stack size for consumables (potions, ammo, alchemical). Absent = 1.
     *  Buying the same unequippable item again increments this instead of
     *  adding a duplicate row. */
    quantity?: number;
    /** Alternate slot from _AlternateSlot modify rule (e.g., Dantrag's Bracers: "Feet").
     *  When set, the user can swap the item between its primary slot and this alternate. */
    alternateSlot?: string;
    /** Versatile mode for versatile weapons: '1h' or '2h'. Null means default 1h. */
    versatileMode?: '1h' | '2h';
    /** Equipment mode for items that can serve as weapon or implement (e.g., Quarterstaff).
     *  'weapon' → mainHand slot, 'implement' → implement slot. */
    equipmentMode?: 'weapon' | 'implement';
    /** RAW lets the wielder choose which wielded implement delivers each
     *  attack; the engine needs ONE for the computed math. True marks this
     *  item as the attacking implement (a user's staff+tome build: the
     *  superior-implement tiebreak silently made the tome the attacker). */
    attackImplement?: boolean;
    /** 0.8.362 (7FwMjqsL): the damage type this weapon or implement is switched to, when its own text lets it
     *  change ("All damage dealt by this weapon is cold damage" — utils/damageTypeSwitch.ts). Absent = normal damage. */
    damageTypeSwitch?: { type: string; untypedOnly?: true };
    /** Raw rule nodes from raw_elements — used by the interpreter to fire
     *  grant/textstring nodes on equipped items (e.g., Dagger granting
     *  WearingOffHandLightBlade so Light Blade Expertise's attack bonus fires). */
    rawRules?: RuleNode[];
    /** True if this is a double weapon primary. Server detects via Full Text
     *  or _IsDoubleWeapon modify marker. */
    isDoubleWeapon?: boolean;
    /** For double weapons: the companion secondary-end entry. Auto-equipped
     *  in the off-hand slot when the primary is in main-hand. */
    doubleSecondary?: {
      id: string;
      internalId: string;
      name: string;
      weaponGroup?: string | null;
      weaponProperties?: string | null;
      rawRules?: RuleNode[];
    } | null;
    /** Parsed / manual stat bonuses from the item's Property text, each with
     *  its own toggle. Populated from the parser at equip time (or manually).
     *  Applied in recompute() when enabled + (equipCondition satisfied). */
    propertyEffects?: StoredPropertyEffect[];
    /** Attached enchantment — a magic weapon/armor/shield template applied
     *  to this BASE item (CB's composite loot model: "Longsword" + "Flaming
     *  Weapon +1"). The base keeps its identity (dice, groups, proficiency,
     *  armor bonus); the enchantment contributes the enhancement bonus, its
     *  rule nodes, parsed property effects, and its gold cost. */
    enchantment?: {
      compatibility?: EnchantmentRestriction;
      id: string;
      internalId: string;
      name: string;
      enhancement?: number;
      goldCost?: number;
      /** Enchantment taken free (found/DM reward) — its cost is excluded
       *  from the gold budget even when the base item was bought. */
      acquiredFree?: boolean;
      rawRules?: RuleNode[];
      propertyEffects?: StoredPropertyEffect[];
    } | null;
    /** Attached dragonshard augment (Eberron: one shard affixed to a
     *  weapon/implement). Bonuses come from its RAW RULES via the engine's
     *  dedicated augment channel — deliberately no propertyEffects (the
     *  property parser misreads augment texts). */
    augment?: {
      id: string;
      internalId: string;
      name: string;
      level?: number;
      goldCost?: number;
      /** Shard taken free (found/DM reward) — excluded from the budget. */
      acquiredFree?: boolean;
      rawRules?: RuleNode[];
    } | null;
  }
  const selectedEquipmentList = ref<StoredEquipItem[]>([]);

  /** Every internal id an equipment row brings to an item set: the row's own
   *  and its attached enchantment's. A set weapon is almost always composed —
   *  "Longsword" + "Weapon of Arcane Bonds +3" — and the row's own id is
   *  the LONGSWORD's, so Marjam's Dream counted 4 of 5 pieces with the whole
   *  set worn (GecrteCqCy5ZrWZ6pyZH). */
  function setPieceIds(list: StoredEquipItem[]): string[] {
    const ids: string[] = [];
    for (const e of list) {
      if (e.internalId) ids.push(e.internalId);
      if (e.enchantment?.internalId) ids.push(e.enchantment.internalId);
    }
    return ids;
  }

  /** What an equipment add had to give up, in the player's words. An add that
   *  is forced to replace a held item (a two-handed implement with no hand
   *  free for a second one, a shield already filling the off hand) records
   *  the reason here instead of dropping the item in silence — the Orb Wizard
   *  lost a Staff of Ruin +2 this way with nothing on the sheet to say so.
   *  Session-only: never serialized, cleared on load/reset. */
  const equipmentWarnings = ref<string[]>([]);
  function clearEquipmentWarnings() { equipmentWarnings.value = []; }

  /** The cachedStats the loaded character doc carried — the numbers the
   *  sheet, the VTT and the party panel have been showing since it was last
   *  saved. Compared against a fresh derivation so a player is told which of
   *  them a re-save will change; 31.6% of community saves differ on at least
   *  one. Session-only, never serialized. */
  const loadedStamp = ref<Record<string, unknown> | null>(null);

  /** What the save recorded of the equipment-details service's rule output.
   *  A save behind `ITEM_RULES_REV` has its equipped rows' `rawRules` brought
   *  forward once on load (`refreshItemRawRules`) and records the new rev on
   *  its next save; 0 means "written before the stamp existed". A character
   *  built in this session equipped every row through the current service, so
   *  it starts current and only a RESTORE can move it back. */
  const itemRulesRev = ref(ITEM_RULES_REV);

  /** Bumped when a LOAD-TIME heal changed the serialized payload with no user
   *  action behind it — the item-rules refresh below is one.
   *
   *  The builder page tracks unsaved changes by hashing `serializePayload()`
   *  against the hash it took when the character loaded, and quietly
   *  cloud-saves a few seconds after that hash moves. A heal moves it, so
   *  without this signal merely OPENING a legacy character wrote the whole
   *  document back to Firestore with nobody having touched it. The page
   *  re-baselines on this counter instead: the refreshed rules ride along on
   *  the player's next deliberate save, and if they never make one the
   *  refresh simply runs again next load. */
  const payloadHealedAt = ref(0);

  /** The serialized payload as it stood the instant BEFORE that heal.
   *
   *  The page re-baselines only when this matches the baseline it took at
   *  load. If it does not, the player already had an edit pending when the
   *  heal landed, and clearing the dirty flag would take that edit out of the
   *  protection of the autosave timer AND both navigation guards — which read
   *  `hasUnsavedChanges` and nothing else — so a close or a route change would
   *  lose it silently. In that case the heal keeps the document dirty and
   *  persists with the edit's own save. */
  const payloadHashBeforeHeal = ref('');

  /** 0.8.331 (utils/orphanedChoices.ts): the entry ids of every bundle the last recompute evaluated from — a
   *  choice whose source is not among them was asked by an entry the build no longer has. */
  let liveChoiceSources: Set<string> | null = null;
  /** False while a restore's source bundles (feats, bonus entries, paths) are still loading: until they land a
   *  live feat's Skill Training pick would look orphaned, so nothing is stripped. */
  let choiceSourcesSettled = true;
  let choiceRestoreGen = 0;

  // Session-only overrides for item Property-effect toggles, keyed
  // `${itemId}:${effectId}`. Bridged from liveState in session mode so
  // situational bonuses flip mid-combat WITHOUT mutating the saved
  // character. Never serialized by save(); cleared on load/reset.
  const sessionEffectOverrides = ref<Record<string, boolean>>({});

  // ── Item Set Data (fetched when equipment changes) ──────────
  // Holds membership + benefit entries for currently-equipped items.
  // Populated asynchronously after setSelectedEquipment / restore.
  const itemSetsData = shallowRef<ItemSetsData>({ membership: {}, sets: [] });

  // ── Custom Bonuses (for feats/features with empty rules) ──
  // Users can manually add stat bonuses that the interpreter can't derive.
  // Format: { stat, value, source, conditional? }
  interface CustomBonus { stat: string; value: number; source: string; conditional?: string; type?: BonusType }
  const customBonuses = ref<CustomBonus[]>([]);

  // Acquired rituals / alchemical formulas / martial practices (data-only — no
  // interpreter effect; displayed on the sheet's ritual book). Absent on older
  // saves → []. `type` distinguishes the three kinds for badging.
  interface AcquiredRitual {
    id: string; internalId: string; name: string;
    level: number | null; type?: string;
    keySkill?: string; componentCost?: string;
    /** Where it lives: ritual book (default) or a consumable scroll —
     *  a user's ritual-economy asks (trackers F5ctjpWI/mElvfIeB). */
    storage?: 'book' | 'scroll';
    /** Market price was deducted from gold when acquired. */
    paid?: boolean;
  }
  const acquiredRituals = ref<AcquiredRitual[]>([]);

  /** 0.8.318: the power swaps a .dnd4e import carried (utils/importDnd4e.ts PowerSwapRecord): the power a level-13+
   *  swap took and the power it replaced, which this builder — one power per slot — keeps nowhere else. Read only by
   *  the .dnd4e export (it writes the replaced power back at its level and the swap's `replaces`); a record whose new
   *  power the character no longer holds is ignored there. */
  const powerSwapHistory = ref<Array<{ level: number; internalId: string; name: string; replacedInternalId: string; replacedName: string; replacedLevel: number }>>([]);

  /** 0.8.362 (8eih2tH0): multiclass power swaps of a power the class GRANTS (a vampire's Feral Assault traded
   *  for a fighter's Rain of Blows through Novice Power) - utils/grantedPowerSwap.ts. Saved as `grantedPowerSwaps`,
   *  written only when there is one. */
  const grantedPowerSwaps = ref<GrantedPowerSwap[]>([]);

  function addRitual(r: AcquiredRitual) {
    if (acquiredRituals.value.some(x => x.internalId === r.internalId)) return;
    acquiredRituals.value = [...acquiredRituals.value, r];
    autosave();
    logAnalyticsEvent('ritual_added', { ritual_type: r.type ?? 'Ritual', ritual_level: r.level ?? 0 });
  }
  function setRitualStorage(internalId: string, storage: 'book' | 'scroll') {
    acquiredRituals.value = acquiredRituals.value.map(r =>
      r.internalId === internalId ? { ...r, storage } : r);
    autosave();
  }
  function removeRitual(internalId: string) {
    acquiredRituals.value = acquiredRituals.value.filter(x => x.internalId !== internalId);
    autosave();
  }

  // ── Overrides (DM rewards, manual adjustments, edge-case fixes) ──
  interface BonusEntry { id: string; internalId: string; name: string; category: string }
  const bonusEntries = ref<BonusEntry[]>([]);
  const abilityOverrides = ref<Record<string, number | null>>({});
  const goldOverride = ref<number | null>(null);
  const startingGold = ref<number | null>(null); // null = use a formula (see startingGoldMode)
  /** 'dmg1' = DMG p.143 higher-level package (level-tracking); 'standard' =
   *  the site-standard curve; null = AUTO (new characters: DMG above level
   *  1 — resolveStartingGoldMode). Only meaningful while startingGold is
   *  null — a concrete startingGold number (custom) always wins. */
  const startingGoldMode = ref<'dmg1' | 'standard' | null>(null);
  const effectiveStartingGoldMode = computed(() => resolveStartingGoldMode(startingGoldMode.value, level.value));
  /** Coins gained or spent in PLAY — loot, a tavern bill, a bribe. Kept apart
   *  from startingGold on purpose: a user (jGBVebglwiJNd88tKH9h) had to
   *  edit the starting budget to record a treasure haul, which then fought
   *  the computed "spent on gear" figure. The purse is
   *  starting − spent + this (utils/coinLedger). */
  const coinLedger = ref<CoinTxn[]>([]);

  /** Add one coin movement. Amounts are whole coins of any of the five
   *  denominations (0.8.325: pp and ad beside gp/sp/cp); a withdrawal is
   *  negative. An empty note, a zero pp or ad are omitted, never `undefined`
   *  (Firestore). */
  function addCoinTxn(delta: Partial<CoinDelta>, note?: string, opts: { stash?: boolean; ref?: string } = {}): boolean {
    // 0.8.367 (lane L): a coin award's entry carries its ref; one already in the ledger is not added again.
    if (opts.ref && coinLedger.value.some(e => e.ref === opts.ref)) return false;
    const pp = Math.trunc(Number(delta.pp) || 0);
    const ad = Math.trunc(Number(delta.ad) || 0);
    const entry: CoinTxn = {
      ts: Date.now(),
      delta: {
        gp: Math.trunc(Number(delta.gp) || 0),
        sp: Math.trunc(Number(delta.sp) || 0),
        cp: Math.trunc(Number(delta.cp) || 0),
        ...(pp ? { pp } : {}),
        ...(ad ? { ad } : {}),
      },
      ...(note && note.trim() ? { note: note.trim() } : {}),
      // 0.8.351 (B-RULES2): a stash movement (positive = put away, negative = taken back) — wealth unchanged.
      ...(opts.stash ? { stash: true as const } : {}),
      ...(opts.ref ? { ref: opts.ref } : {}),
    };
    if (entry.delta.gp === 0 && entry.delta.sp === 0 && entry.delta.cp === 0 && !pp && !ad) return false;
    coinLedger.value = [...coinLedger.value, entry];
    // Coins are entered on the SHEET, where nothing else writes — without
    // this the entry lived only in memory and F5 ate it.
    autosave();
    return true;
  }

  /** Remove one entry by its position in the ledger. Position, not `ts`:
   *  two entries added inside the same millisecond share a timestamp, and
   *  removing "the one with that ts" took both. */
  function removeCoinTxn(index: number) {
    if (!Number.isInteger(index) || index < 0 || index >= coinLedger.value.length) return;
    coinLedger.value = coinLedger.value.filter((_, i) => i !== index);
    autosave();
  }

  /** What the character carries now, in gp/sp/cp. */
  const purse = computed(() => computePurse({
    startingGold: startingGold.value
      ?? (effectiveStartingGoldMode.value === 'dmg1'
        ? getDmg1StartingBudget(level.value).total
        : getStartingGoldBudget(level.value)),
    spentGold: computeSpentGold(selectedEquipmentList.value),
    entries: coinLedger.value,
  }));

  // ── Inventory layout (0.8.326, sSclOPFjd44LMUl2oEyb) ──
  /** The sheet inventory's own state: items written in by hand, which
   *  container holds what, and the player's order. Kept apart from
   *  selectedEquipmentList on purpose — every math, export and table path
   *  reads those rows, and none of them should meet a hand-written letter. */
  const inventoryLayout = ref<InventoryLayout>(emptyLayout());
  function commitLayout(next: InventoryLayout) {
    inventoryLayout.value = next;
    autosave();
  }
  function addCustomItem(item: { name: string; quantity?: number; weight?: number | null; note?: string; container?: boolean }) {
    const name = item.name.trim();
    if (!name) return;
    const q = Math.trunc(Number(item.quantity) || 1);
    const w = Number(item.weight);
    const row: CustomItem = {
      id: `custom:${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
      name,
      quantity: Math.min(Math.max(q, 1), 9999),
      ...(Number.isFinite(w) && w > 0 ? { weight: w } : {}),
      ...(item.note?.trim() ? { note: item.note.trim() } : {}),
      ...(item.container ? { container: true } : {}),
    };
    commitLayout({ ...inventoryLayout.value, custom: [...inventoryLayout.value.custom, row] });
  }
  function updateCustomItem(id: string, patch: Partial<Omit<CustomItem, 'id'>>) {
    commitLayout(normalizeLayout({
      ...inventoryLayout.value,
      custom: inventoryLayout.value.custom.map(c => (c.id === id ? { ...c, ...patch } : c)),
    }));
  }
  function removeCustomItem(id: string) {
    const placement = Object.fromEntries(Object.entries(inventoryLayout.value.placement)
      .filter(([k, v]) => k !== id && v !== id));
    commitLayout({
      custom: inventoryLayout.value.custom.filter(c => c.id !== id),
      placement,
      order: inventoryLayout.value.order.filter(x => x !== id),
    });
  }
  /** Put a row (equipment or custom) in a container; null takes it out. */
  function placeInventoryItem(rowId: string, containerId: string | null) {
    const placement = { ...inventoryLayout.value.placement };
    if (containerId && containerId !== rowId) placement[rowId] = containerId;
    else delete placement[rowId];
    commitLayout({ ...inventoryLayout.value, placement });
  }
  /** Move a row one place in the player's own order, among the rows as drawn. */
  function moveInventoryItem(rowId: string, dir: -1 | 1, visibleIds: string[]) {
    commitLayout({ ...inventoryLayout.value, order: moveInOrder(inventoryLayout.value.order, visibleIds, rowId, dir) });
  }
  /** How many of an item the character has (DPmiPArptqCjRY7UO1xg:
   *  "+" was the only way to change a count, and removing took the whole
   *  stack). An equipment row's count is a purchase — the gold follows it —
   *  so it never drops below 1 here; the row's × removes it. */
  function setItemQuantity(rowId: string, n: number) {
    const q = Math.min(Math.max(Math.trunc(Number(n) || 1), 1), 9999);
    if (rowId.startsWith('custom:')) {
      updateCustomItem(rowId, { quantity: q });
      return;
    }
    const row = selectedEquipmentList.value.find(e => e.id === rowId);
    if (!row || (row.quantity ?? 1) === q) return;
    setSelectedEquipment(selectedEquipmentList.value.map(e => (e.id === rowId ? { ...e, quantity: q } : e)));
  }

  /** The world the character is played in (cBOm1MGLDPOHpLsToO6l):
   *  the Details step narrows its themes and backgrounds to it plus the
   *  general ones, with a "show all". null = any setting, nothing narrowed. */
  /** Every world the character is played in (2026-11: more than one may be ticked);
   *  `campaignSetting` is the first, for readers that know one. See utils/campaignWorlds.ts. */
  const campaignWorlds = ref<CampaignSetting[]>([]);
  const settingWorldIds = CAMPAIGN_SETTINGS.map(c => c.id as string);
  const campaignSetting = computed<CampaignSetting | null>({
    get: () => campaignWorlds.value[0] ?? null,
    set: (s) => { campaignWorlds.value = normalizeWorlds(s ? [s] : [], settingWorldIds) as CampaignSetting[]; },
  });
  function setCampaignSetting(s: CampaignSetting | null) {
    campaignSetting.value = s;
    autosave();
  }
  function toggleCampaignWorld(s: CampaignSetting) {
    campaignWorlds.value = toggleWorld(campaignWorlds.value, s, settingWorldIds) as CampaignSetting[];
    autosave();
  }
  /** "Only show material for my setting(s)": off by default; while on (and a world is chosen) every builder list
   *  leaves out the other worlds' books (shared settingExcludedBooks, via useBuilderSourceFilter). */
  const settingFilter = ref(false);
  function setSettingFilter(on: boolean) {
    settingFilter.value = on === true;
    autosave();
  }
  /** 0.8.363 (t408qZfh): this character's per-entry source exceptions — entries allowed though their book
   *  is off, or banned though it is on (utils/sourceExceptions.ts; applied by useBuilderSourceFilter). */
  const sourceExceptions = ref<SourceExceptions>(emptySourceExceptions());
  /** 0.8.363 (qfGa8GHw): age, gender, height, weight, traits, appearance, companions, backstory (utils/biography.ts). */
  const biography = ref<Biography>(emptyBiography());
  function setBiographyField(key: BiographyKey, value: string) {
    // Spaces kept as typed (a keystroke); the saved payload and the sheets trim (serializePayload, useSheetData).
    biography.value = { ...biography.value, [key]: clampBiographyField(key, value, { editing: true }) };
    autosave();
  }
  function setSourceException(entry: EntryRef, kind: SourceExceptionKind | null) {
    sourceExceptions.value = setException(sourceExceptions.value, entry, kind);
    autosave();
  }
  /** 0.8.365: the source rules of the campaigns this character is linked to (utils/campaignSourceRules.ts), read from
   *  Firestore by composables/useCampaignSourceRules.ts. Never saved with the character: the DM's document is the truth. */
  const campaignSourceRules = ref<LinkedCampaignRules | null>(null);

  const characterNotes = ref('');
  const inherentBonuses = ref(false); // Campaign option: inherent enhancement bonuses
  /** House rule (Customize panel): extra power slots beyond the class's
   *  normal allotment, keyed by usage name ('Encounter' → 1 = one bonus
   *  encounter pick). A user (RPG.net): "giving everyone an extra
   *  encounter power at first level". Synthetic slots append AFTER the
   *  class slots so existing usage:index picks never shift. */
  const bonusPowerSlots = ref<Record<string, number>>({});
  /** House rule: extra general feat slots ("everyone gets Improved Defenses
   *  free" tables — Reddit). Appended after real slots at
   *  slotLevel 1 so prereq checks stay per-slot honest. */
  const bonusFeatSlots = ref(0);
  /** Ki focus attunement (PHB3 p.206): when a ki focus is wielded, its
   *  enhancement bonus can be used IN PLACE of the weapon's for weapon
   *  attacks. 0.8.349 (D-TELE): `kiFocusAttunement` = turned ON, `kiFocusDetuned` = turned OFF; neither = the default,
   *  attuned when the character is proficient with ki focuses (`kiFocusAttuned`, utils/kiFocusAttunement.ts — the delve
   *  reads the same rule). */
  const kiFocusAttunement = ref(false);
  const kiFocusDetuned = ref(false);
  /** Optional rules layer: the Ghost character template (Dragon 420 p.30).
   *  null = off (the default) — with no template active every computation
   *  below is byte-identical to before this field existed. */
  const characterTemplate = ref<{ id: 'ghost'; causeOfDeath?: string } | null>(null);
  /** House rule: Tasha's-style floating racial ability bonuses — the race's
   *  own ability bonuses (fixed AND its "+2 X or Y" choices) are replaced by
   *  two +2s assigned to any two DIFFERENT abilities (full stat names).
   *  null = off (the default): every computation is byte-identical.
   *  Requested independently by two users (one for 5e-convert tables, one for a
   *  table variant), Discord 2026-07-29. */
  const floatingRacialBonuses = ref<{ first: string; second: string } | null>(null);
  /** Manual proficiency overrides (Customize panel) — free-edit escape
   *  hatch for text-only grants the engine can't execute (a user's
   *  background weapon proficiency). Stored in the same shapes granted
   *  proficiencies use ("Weapon Proficiency (Bastard sword)", "Armor
   *  Proficiency (Chainmail)", or a bare category like "Military Melee")
   *  so every consumer — equipment filter, feat prereqs, power math —
   *  picks them up through the one proficiencies computed. */
  const customProficiencies = ref<string[]>([]);
  const isGhost = computed(() => characterTemplate.value?.id === 'ghost');
  const powerTextOverrides = ref<Record<string, string>>({}); // Power name → custom effect text
  /** 0.8.314: the player's own edits to the MM3 stat block — lines switched off, lines the MM3 filter
   *  dropped and the player put back, and reworded text. Keyed by utils/mm3Block.ts's `traitKey`/`powerKey`. */
  const statBlockOverrides = ref<{ hidden: string[]; shown: string[]; text: Record<string, string> }>({ hidden: [], shown: [], text: {} });
  const skillTrainingOverride = ref(false); // Train any skill, ignore class list + count limits
  const featPrereqOverride = ref(false); // Take any feat, ignore prerequisites
  const hybridPairingOverride = ref(false); // Allow same-class hybrid power picks (PHB3 p.135 pairing off)
  // Locked ability picks for choose-at-creation powers (Razor Storm's
  // Str/Con/Dex). powerId → short ability key ('str'). Empty map =
  // best-of everywhere, exactly as before.
  const abilityPicks = ref<Record<string, string>>({});
  function setAbilityPick(powerId: string, ability: string | null): void {
    if (!ability) { const { [powerId]: _drop, ...rest } = abilityPicks.value; abilityPicks.value = rest; }
    else abilityPicks.value = { ...abilityPicks.value, [powerId]: ability };
  }

  // ── Character Details ───────────────────────────────────
  const alignment = ref('Unaligned');
  const backgroundName = ref('');
  const deityName = ref('');
  // Bug 3 MVP: additional deities the character worships. The primary
  // deityName drives bundle loading + domain/channel-divinity grants
  // (unchanged behaviour); these are for "Worshipper of X" feat
  // prereqs and roleplay flavour only.
  const additionalDeityIds = ref<string[]>([]);
  /** Extra backgrounds beyond the primary (CB parity: stack backgrounds for
   *  story; the ONE benefit still comes from the primary — 
   *  tracker SHbCMy63). Flavor list: names render on Details + sheet, no
   *  bundle evaluation, so they can't double-grant benefits. */
  const additionalBackgroundNames = ref<string[]>([]);
  const themeName = ref('');

  // ── Loaded Entry Bundles ──────────────────────────────────
  const raceBundle = shallowRef<EntryWithRules[]>([]);
  const classBundle = shallowRef<EntryWithRules[]>([]);
  const paragonPathBundle = shallowRef<EntryWithRules[]>([]);
  const epicDestinyBundle = shallowRef<EntryWithRules[]>([]);
  /** Ids granted BY the paragon path / epic destiny chains specifically —
   *  captured as a grantedIds diff during recompute. Feeds the sheet's
   *  path/destiny sections (which rendered as bare headers). */
  const paragonPathGrantedIds = ref<Set<string>>(new Set());
  const epicDestinyGrantedIds = ref<Set<string>>(new Set());
  const themeBundle = shallowRef<EntryWithRules[]>([]);
  const backgroundBundle = shallowRef<EntryWithRules[]>([]);
  const deityBundle = shallowRef<EntryWithRules[]>([]);

  // Feat rule bundles — loaded when feats are selected so the interpreter can
  // evaluate their <select> / <grant> / <statadd> rules. Without this,
  // selected feats are inert: a feat like Linguist that expects the user to
  // pick 3 languages never prompts. (Bug #7.)
  const featBundles = shallowRef<EntryWithRules[]>([]);

  // Bonus-entry rule bundles (Customize panel). The panel has promised
  // since it shipped that an added power/feat/feature joins the character,
  // but the entries were only ever saved and listed — never evaluated, so
  // a bonus feat changed nothing on the sheet (Discord). These
  // bundles feed recompute() the same way featBundles does.
  const bonusEntryBundles = shallowRef<EntryWithRules[]>([]);

  /** A feat's printed "Associated Powers" (its bundle's specifics), by the
   *  feat's internal id. The sheet's math matches "<feat id>
   *  association:damage" buckets against it — Power of Poison's +2 reaches
   *  its four powers (0.8.326). */
  const featAssociations = computed(() => {
    const map = new Map<string, string[]>();
    for (const b of [...featBundles.value, ...bonusEntryBundles.value]) {
      const raw = b.specifics?.['Associated Powers'];
      if (!raw) continue;
      map.set(b.internalId, raw.split(/\s*,\s*/).map(s => s.trim()).filter(Boolean));
    }
    return map;
  });

  // ── Race languages ────────────────────────────────────────
  // The race's fixed languages ("Common, Dwarven") live in the compendium
  // entry's fields, which entry bundles don't carry — fetched from
  // /api/builder/race-info on race change (covers setRace AND payload
  // restore via the watcher). Sheet showed only chosen bonus
  // languages, never Common.
  const raceLanguagesText = ref('');
  /** Movement prose the data never encodes ("swamp walk", pixie flight). */
  const raceSpeedNote = ref('');

  // ── Resolved Choices ──────────────────────────────────────
  // Maps a selection key to the chosen option's internal ID.
  // Key format: "selectionType:sourceEntryId" or "selectionType:category"
  const resolvedChoices = ref<Record<string, string>>({});
  /** 0.8.345 (fC0MPI4bb98VNHx0rOoJ): choice keys whose option list came back empty in the picker
   *  (InlineChoices) — nothing to answer, so the pending count leaves them out (usePendingSelections). Session-local,
   *  never saved; a key is set and unset by the picker that renders it. */
  const unanswerableChoiceKeys = ref<Set<string>>(new Set());
  function setChoiceUnanswerable(key: string, flag: boolean): void {
    if (unanswerableChoiceKeys.value.has(key) === flag) return;
    const next = new Set(unanswerableChoiceKeys.value);
    if (flag) next.add(key); else next.delete(key);
    unanswerableChoiceKeys.value = next;
  }
  /** The answer to a "choose a power you know" select (Rattling Exploit,
   *  Arcane Admixture, Quickened Spellcasting), by the entry that asks. ONE
   *  key — "Power:<source>" — for the Feats step's inline pick, the Powers
   *  step's "Choices on Powers You Know", the keyword addition and the
   *  pending count. The Powers step used to save "Existing Power:<source>",
   *  which nothing else read: the sidebar kept Rattling Exploit "remaining"
   *  and the power never gained Rattling (0.8.326). Saves made that way are
   *  still read. */
  function existingPowerChoice(sourceEntryId: string): string | undefined {
    return resolvedChoices.value[`Power:${sourceEntryId}`]
      ?? resolvedChoices.value[`Existing Power:${sourceEntryId}`];
  }
  // Additional bundles loaded for resolved choices
  const choiceBundles = shallowRef<EntryWithRules[]>([]);

  // Selected combat powers normally do not participate in builder evaluation.
  // The Hybrid Poison Use placeholders are pure recipe-selection providers.
  // Inspect root metadata, but never execute arbitrary selected-power rules.
  const recipeProviderCache = new Map<string, EntryWithRules | null>();
  const observedSelectedPowerIds = new Set<string>();
  const selectedRecipeProviders = shallowRef<EntryWithRules[]>([]);
  // Full-discipline and similar selected powers can grant a separate Power
  // card. Retain only that source edge; selected powers otherwise remain
  // metadata and must not execute arbitrary interpreter rules.
  const selectedPowerGrantCache = new Map<string, EntryWithRules[]>();
  const selectedPowerGrantRoots = shallowRef<EntryWithRules[]>([]);
  const selectedPowerGrantEntries = shallowRef<EntryWithRules[]>([]);
  let recipeProviderRevision = 0;

  function isRecipeProvider(entry: EntryWithRules): boolean {
    return entry.elementType === 'Power' && entry.rules.length > 0
      && entry.rules.every(rule => rule.tag === 'select'
        && rule.attrs.type === 'Class Feature'
        && /^Assassin Poison,(1|15|25)$/.test(rule.attrs.Category ?? ''));
  }

  function projectSelectedPowerGrants(rootId: string, entries: EntryWithRules[]): EntryWithRules[] {
    const byId = new Map(entries.map(entry => [entry.internalId, entry]));
    const projected: EntryWithRules[] = [];
    const seen = new Set<string>();
    const queue = [rootId];
    while (queue.length > 0) {
      const id = queue.shift()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const entry = byId.get(id);
      if (!entry) continue;
      const powerGrants = entry.rules.filter(rule =>
        rule.tag === 'grant'
        && rule.attrs?.type === 'Power'
        && typeof rule.attrs?.name === 'string'
        && rule.attrs.name.length > 0);
      if (powerGrants.length === 0) continue;
      projected.push({ ...entry, rules: powerGrants });
      for (const grant of powerGrants) queue.push(String(grant.attrs.name));
    }
    return projected;
  }

  function recipeChoiceSource(key: string): string | null {
    if (!key.startsWith('Class Feature:')) return null;
    const tail = key.slice('Class Feature:'.length);
    // InlineChoices uses type:source, optionally followed by an index or
    // category. Match complete known IDs first (homebrew IDs contain colons).
    const knownIds = [...recipeProviderCache.keys(),
      ...Object.values(selectedPowerMap.value).map(p => p.internalId || p.id)];
    const known = knownIds.sort((a, b) => b.length - a.length)
      .find(id => tail === id || tail.startsWith(`${id}:`));
    if (known) return known;
    // Persisted orphan sources have no selected/cache entry yet. The standard
    // homebrew source is homebrew:pack:entry, including optional #trait suffix.
    return tail.match(/^(homebrew:[^:]+:[^:]+|ID_[^:]+)(?=:|$)/)?.[1] ?? null;
  }

  function isRecipeSourceCandidate(id: string): boolean {
    return /^ID_.*_POWER_/.test(id) || isHomebrewId(id);
  }

  function inactiveRecipeChoice(key: string): boolean {
    const sourceId = recipeChoiceSource(key);
    if (!sourceId || !isRecipeSourceCandidate(sourceId)) return false;
    if (Object.values(selectedPowerMap.value).some(p => (p.internalId || p.id) === sourceId)) return false;
    if (recipeProviderCache.has(sourceId)) return !!recipeProviderCache.get(sourceId);
    // Metadata failure cannot keep an unselected power's saved recipe active.
    // Retain the saved data until classification succeeds, but exclude it from
    // both prerequisite seeding and evaluation. Already loaded non-provider
    // features (including homebrew class features) keep ordinary semantics.
    const known = [scaffolding.value, raceBundle.value, classBundle.value,
      choiceBundles.value, paragonPathBundle.value, epicDestinyBundle.value,
      themeBundle.value, backgroundBundle.value, deityBundle.value,
      featBundles.value, bonusEntryBundles.value]
      .flat().find(entry => entry.internalId === sourceId);
    return known ? isRecipeProvider(known)
      : /^ID_.*_POWER_/.test(sourceId) || observedSelectedPowerIds.has(sourceId);
  }

  function syncRecipeProviders() {
    const selectedIds = new Set(Object.values(selectedPowerMap.value).map(p => p.internalId || p.id));
    for (const id of selectedIds) observedSelectedPowerIds.add(id);
    selectedRecipeProviders.value = [...selectedIds]
      .map(id => recipeProviderCache.get(id))
      .filter((entry): entry is EntryWithRules => !!entry);
    selectedPowerGrantRoots.value = [...selectedIds]
      .map(id => selectedPowerGrantCache.get(id)?.find(entry => entry.internalId === id))
      .filter((entry): entry is EntryWithRules => !!entry);
    selectedPowerGrantEntries.value = [...new Map(
      [...selectedIds].flatMap(id => selectedPowerGrantCache.get(id) ?? [])
        .map(entry => [entry.internalId, entry]),
    ).values()];
    // A recipe belongs to its provider source, not to a slot. Duplicate picks
    // keep one choice until the final instance is removed. Other providers'
    // recipe selections remain intact, even when they choose the same recipe.
    const next = { ...resolvedChoices.value };
    for (const key of Object.keys(next)) {
      const sourceId = recipeChoiceSource(key);
      if (sourceId && recipeProviderCache.get(sourceId) && !selectedIds.has(sourceId)) delete next[key];
    }
    resolvedChoices.value = next;
  }

  async function loadRecipeProviders() {
    const revision = ++recipeProviderRevision;
    const ids = new Set(Object.values(selectedPowerMap.value).map(p => p.internalId || p.id));
    for (const id of ids) observedSelectedPowerIds.add(id);
    // Retry saved sources on every selection change, including removal after
    // a restore whose optional metadata request failed.
    for (const key of Object.keys(resolvedChoices.value)) {
      const sourceId = recipeChoiceSource(key);
      if (sourceId && isRecipeSourceCandidate(sourceId)) ids.add(sourceId);
    }
    const missing = [...ids].filter(id => id
      && (!recipeProviderCache.has(id) || !selectedPowerGrantCache.has(id)));
    if (missing.length) {
      let entries: EntryWithRules[];
      try {
        entries = await loadEntryBundles(missing);
      } catch (e) {
        if (revision !== recipeProviderRevision) return false;
        throw e;
      }
      if (revision !== recipeProviderRevision) return false;
      for (const id of missing) {
        const root = entries.find(entry => entry.internalId === id);
        // Missing transport results may be retried; successfully inspected
        // ordinary powers are cached without retaining their grant bundles.
        if (root) {
          recipeProviderCache.set(id, isRecipeProvider(root) ? root : null);
          selectedPowerGrantCache.set(id, projectSelectedPowerGrants(id, entries));
        }
      }
    }
    if (revision !== recipeProviderRevision) return false;
    syncRecipeProviders();
    recompute();
    return true;
  }


  // ── The Interpreter Context (recomputed on any change) ────
  const context = shallowRef<CharacterEvalContext>(createContext(1));
  type BeastDefenseOrigin = { itemId: string; disposition: 'shield' | 'held' | 'retained' };
  let beastDefenseOrigins = new WeakMap<object, BeastDefenseOrigin>();

  const bonusObjects = (ctx: CharacterEvalContext): Set<object> => new Set(
    [...ctx.statBonuses.values()].flat() as object[],
  );

  const tagAddedBonuses = (
    ctx: CharacterEvalContext,
    before: Set<object>,
    origin: BeastDefenseOrigin,
  ): void => {
    for (const bonuses of ctx.statBonuses.values()) {
      for (const bonus of bonuses) if (!before.has(bonus)) beastDefenseOrigins.set(bonus, origin);
    }
  };

  const equipmentDisposition = (slot: keyof CharacterEvalContext['equipment']): BeastDefenseOrigin['disposition'] => {
    if (slot === 'shield') return 'shield';
    if (slot === 'mainHand' || slot === 'offHand') return 'held';
    return 'retained';
  };

  const beastFormDefenseProfile = (ctx: CharacterEvalContext): ComputedDefenses => {
    const statBonuses = new Map([...ctx.statBonuses].map(([stat, bonuses]) => [
      stat,
      bonuses.filter(bonus => {
        const origin = beastDefenseOrigins.get(bonus);
        return !origin || origin.disposition === 'retained';
      }),
    ]));
    const equipment = {
      ...ctx.equipment,
      shield: undefined,
      mainHand: undefined,
      offHand: undefined,
      // The separately resolved implement channel remains available even
      // when its physical item was held in a hand before Wild Shape.
      implement: ctx.equipment.implement,
    };
    return computeDefenses({ ...ctx, statBonuses, equipment });
  };

  // ── Initialization ────────────────────────────────────────

  async function init() {
    if (ready.value) return;
    loading.value = true;
    error.value = null;
    try {
      const data = await initInterpreterData();
      scaffolding.value = data.scaffolding;
      nameMap.value = data.nameMap;
      ready.value = true;
    } catch (e: any) {
      error.value = e.message || 'Failed to load interpreter data';
    } finally {
      loading.value = false;
    }
  }

  // ── Selection Actions ─────────────────────────────────────

  async function setRace(internalId: string | null) {
    if (internalId === raceInternalId.value) return;
    const previousRace = raceInternalId.value;
    // Cascade FIRST, while the race-tree keys still exist to walk through:
    // the prefix wipe below misses selects race entries emit under
    // PRESERVED prefixes — Drow's Lolthtouched trait emits a Power select,
    // so 'Power:ID_FMP_RACIAL_TRAIT_565' survived every race change and
    // kept granting Cloud of Darkness/Darkfire forever. Walking
    // the old race's tree also reaches subrace grandchildren before the
    // wipe severs the middle links.
    if (previousRace) await pruneChoicesDescendedFrom([previousRace]);
    raceInternalId.value = internalId;
    // Clear race-specific choices but preserve class choices (Hybrid Class,
    // Class Feature, Build, etc.) so switching race doesn't reset class setup.
    const classChoicePrefixes = ['Hybrid Class:', 'Class Feature:', 'Build:', 'Power:', 'Skill Training:'];
    const preserved: Record<string, string> = {};
    for (const [key, val] of Object.entries(resolvedChoices.value)) {
      if (classChoicePrefixes.some(prefix => key.startsWith(prefix))) {
        preserved[key] = val;
      }
    }
    resolvedChoices.value = preserved;

    if (internalId) {
      raceBundle.value = await loadEntryBundle(internalId);
    } else {
      raceBundle.value = [];
    }

    // Rebuild choiceBundles from preserved choices so their entry data
    // is available for recompute(). Without this, the Hybrid Class entries
    // (and other class choices) would be missing from allAvailable.
    const preservedIds = Object.values(preserved).filter(
      id => id && !id.startsWith('Str') && !id.startsWith('Con') && !id.startsWith('Dex')
        && !id.startsWith('Int') && !id.startsWith('Wis') && !id.startsWith('Cha')
        && id !== 'bonus' && id !== 'class',
    );
    if (preservedIds.length > 0) {
      choiceBundles.value = await loadEntryBundles(preservedIds);
    } else {
      choiceBundles.value = [];
    }

    recompute();
    if (internalId) {
      logAnalyticsEvent('builder_race_selected', { race_name: raceName.value ?? internalId });
    }
  }

  async function setClass(internalId: string | null) {
    if (internalId === classInternalId.value) return;
    classInternalId.value = internalId;
    // Clear class-dependent selections, but preserve race choices
    const raceChoiceKeys = ['Racial Trait:', 'Race Ability Bonus:', 'Dragonborn Subrace:'];
    const preserved: Record<string, string> = {};
    for (const [key, val] of Object.entries(resolvedChoices.value)) {
      if (raceChoiceKeys.some(prefix => key.startsWith(prefix))) {
        preserved[key] = val;
      }
    }
    resolvedChoices.value = preserved;
    // Don't clear choiceBundles entirely — race bundles may still be needed
    // They'll be rebuilt on recompute()
    classBaseKeyAbilities.value = '';
    buildKeyAbilities.value = '';
    selectedPowerMap.value = {};
    ++recipeProviderRevision;
    selectedRecipeProviders.value = [];
    recipeProviderCache.clear();
    selectedPowerGrantRoots.value = [];
    selectedPowerGrantEntries.value = [];
    selectedPowerGrantCache.clear();
    observedSelectedPowerIds.clear();
    selectedFeatList.value = [];
    featBundles.value = [];
    trainedSkillNames.value = [];
    if (internalId) {
      classBundle.value = await loadEntryBundle(internalId);
    } else {
      classBundle.value = [];
    }
    recompute();
    if (internalId) {
      logAnalyticsEvent('builder_class_selected', { class_name: className.value ?? internalId, level: level.value });
    }
  }

  /** Paragon-path / epic-destiny bundle loads still in flight. `powerSlots`
   *  reads those two bundles, so the level-11/20/26/30 slots do not exist
   *  until they land — and a Save issued in that window (the setters are
   *  async; nothing makes a caller await them) would stamp an
   *  `earnedPowerSlots` schedule missing them, after which the reader would
   *  drop an already-selected, perfectly legal paragon power until the next
   *  save. While one is pending the schedule is not claimed at all, and
   *  `save()` waits for it first. */
  const pendingPathBundles = ref(0);
  let pathBundleWork: Promise<unknown> = Promise.resolve();
  async function trackPathBundle<T>(work: Promise<T>): Promise<T> {
    pendingPathBundles.value++;
    pathBundleWork = pathBundleWork.then(() => work, () => work).catch(() => {});
    try { return await work; } finally { pendingPathBundles.value--; }
  }
  /** Wait for any in-flight path/destiny bundle before reading the schedule. */
  async function settlePathBundles(): Promise<void> {
    while (pendingPathBundles.value > 0) await pathBundleWork.catch(() => {});
  }

  async function setParagonPath(internalId: string | null) {
    if (internalId === paragonPathInternalId.value) return;
    const previousPath = paragonPathInternalId.value;
    // Same leak as the Drow race change: PP feature/power choices were
    // never cleared on a path switch.
    if (previousPath) await pruneChoicesDescendedFrom([previousPath]);
    paragonPathInternalId.value = internalId;
    if (internalId) {
      paragonPathBundle.value = await trackPathBundle(loadEntryBundle(internalId));
    } else {
      paragonPathBundle.value = [];
    }
    recompute();
  }

  async function setEpicDestiny(internalId: string | null) {
    if (internalId === epicDestinyInternalId.value) return;
    const previousDestiny = epicDestinyInternalId.value;
    if (previousDestiny) await pruneChoicesDescendedFrom([previousDestiny]);
    epicDestinyInternalId.value = internalId;
    if (internalId) {
      epicDestinyBundle.value = await trackPathBundle(loadEntryBundle(internalId));
    } else {
      epicDestinyBundle.value = [];
    }
    recompute();
  }

  // 0.8.351 (B-RULES3, B-HBW2's leftover): a homebrew path/destiny copy that was stale (the compendium unreachable when
  // its saved snapshot was read) and is healed mid-session leaves `stalePathCopies`; the interpreter has dropped its old
  // array of the bundle by then (api/interpreter onPathCopyHealed), so re-read it here and recompute — no reload.
  watch(stalePathCopies, (now, before) => {
    const healed = Object.keys(before ?? {}).filter(id => !(id in (now ?? {})));
    if (!healed.length) return;
    void (async () => {
      let changed = false;
      if (paragonPathInternalId.value && healed.includes(paragonPathInternalId.value)) {
        const id = paragonPathInternalId.value;
        const fresh = await trackPathBundle(loadEntryBundle(id));
        if (paragonPathInternalId.value === id) { paragonPathBundle.value = fresh; changed = true; }
      }
      if (epicDestinyInternalId.value && healed.includes(epicDestinyInternalId.value)) {
        const id = epicDestinyInternalId.value;
        const fresh = await trackPathBundle(loadEntryBundle(id));
        if (epicDestinyInternalId.value === id) { epicDestinyBundle.value = fresh; changed = true; }
      }
      if (changed) recompute();
    })().catch((e) => { console.warn('[homebrew] could not re-read a healed path copy — it is picked up on the next load:', e); });
  });

  async function setTheme(internalId: string | null) {
    const previousTheme = themeName.value;
    themeName.value = internalId || '';
    if (internalId) {
      themeBundle.value = await loadEntryBundle(internalId);
    } else {
      themeBundle.value = [];
    }
    recompute();
    // Changing/clearing a theme drops the choices it produced (
    // theme suboptions survived a theme change).
    if (previousTheme && previousTheme !== (internalId || '')) {
      void pruneChoicesDescendedFrom([previousTheme]);
    }
  }

  async function setBackground(internalId: string | null) {
    const previousBackground = backgroundName.value;
    backgroundName.value = internalId || '';
    if (internalId) {
      backgroundBundle.value = await loadEntryBundle(internalId);
    } else {
      backgroundBundle.value = [];
    }
    // Changing/clearing a background drops its benefit picks — the
    // "Background Skill:<name>" keys are keyed by SKILL name, so the
    // tree-walk can't see them (cycling backgrounds stacked +2s
    // across the whole skill list).
    if (previousBackground && previousBackground !== (internalId || '')) {
      const next: Record<string, string> = {};
      let changed = false;
      // The printed benefit's own picks (Gritty Sergeant's weapon, Noble Scion's knowledge skill) hang off the
      // benefit ELEMENT, which the walk from the background does not reach.
      const previousBenefit = resolvedChoices.value[BACKGROUND_BENEFIT_KEY];
      for (const [key, val] of Object.entries(resolvedChoices.value)) {
        if (key.startsWith('Background Skill:') || key.startsWith('Background Choice:')
          || key === 'Language (Background)') {
          changed = true; continue;
        }
        next[key] = val;
      }
      if (changed) resolvedChoices.value = next;
      void pruneChoicesDescendedFrom([previousBackground, ...(previousBenefit ? [previousBenefit] : [])]);
    }
    recompute();
    await attachBackgroundBenefit();
  }

  /**
   * 0.8.358 — a background's PRINTED benefit, from the element the Character Builder keeps it on.
   *
   * A user (7hTjsLRhOf0zEe8O6MVZ) asked about Adventurer's Scion and whether other backgrounds behave alike.
   * The survey: 89 backgrounds have a "<background> Benefit" element. Eight also have associated skills, and
   * the Details step offers the element beside them (setBackgroundBenefit 'own'). The other 81 have nothing
   * else to pick, so the benefit IS the background's one benefit — and for 27 of them the background element
   * we evaluate carried less than the printed benefit, or none of it: Durpar's +2 Perception, the Dalelands'
   * and Vilhon Wilds' +1 initiative, Akanûl's and Calimshan's resistances, Gritty Sergeant's weapon
   * proficiency, Noble Scion's knowledge skill, Impiltur's and Thay's starting hit points, a fourth failed
   * death save for a Former Gladiator. Migration 050 had synthesized skills and languages from the printed
   * words; the element carries the rest as rules.
   *
   * So for a background with no picks of its own, the element is recorded as the pick — the same key a
   * Character Builder save uses, so everything that already reads such a save (the choice loop, which drops
   * what the background element already gives; the seat's snapshot; the .dnd4e export) reads this one. The
   * element joins the background's bundle, where the Details step looks for picks to render.
   *
   * Never in the headless seat derivation (it makes no request it did not plan, and changes nothing it
   * reads): a character gets the pick the next time it is opened in the builder or on its sheet, and keeps
   * it once saved. Official backgrounds only — a homebrew background of the same name is its own.
   *
   * `asHeal`: called by a LOAD, not by the player choosing a background. The pick then changes the
   * serialized character with nobody having touched it, so the page is told (payloadHealedAt) and does not
   * write the document back for having been opened; the pick rides on the player's next save.
   *
   * What the element carries and nothing reads yet: "Death Saves Count" (a Former Gladiator's and a
   * Wandering Mercenary's fourth failed death save) — the stat is set, the death-save track still counts
   * three. Airspur's element has one malformed node (a stat named "bonus to Acrobatics and Diplomacy");
   * the background element already gives both skills, and the stray stat is read by nothing.
   */
  async function attachBackgroundBenefit(asHeal = false): Promise<void> {
    if (runtime) return;
    const id = backgroundName.value;
    if (!id || !id.startsWith('ID_')) return;
    const bg = backgroundBundle.value.find(e => e.internalId === id);
    if (!bg?.name) return;
    try {
      const own = ownBenefitOption(bg.name, await loadCategoryOptions(BACKGROUND_BENEFIT_CATEGORY));
      if (!own || backgroundName.value !== id) return;
      const element = await defaultLoadEntryBundle(own.internalId);
      if (backgroundName.value !== id) return;
      const held = new Set(backgroundBundle.value.map(e => e.internalId));
      const added = element.filter(e => !held.has(e.internalId));
      if (added.length) backgroundBundle.value = [...backgroundBundle.value, ...added];
      const hasPicks = (bg.rules ?? []).some(n => n.tag === 'grant'
        && String(n.attrs?.name ?? '').startsWith('ID_INTERNAL_BACKGROUND_ASSOCIATION_'));
      const picked = resolvedChoices.value[BACKGROUND_BENEFIT_KEY] !== undefined
        || Object.keys(resolvedChoices.value).some(k => k.startsWith('Background Skill:') || k === 'Language (Background)');
      if (!hasPicks && !picked) {
        if (asHeal) payloadHashBeforeHeal.value = JSON.stringify(serializePayload());
        await resolveChoice(BACKGROUND_BENEFIT_KEY, own.internalId);
        if (asHeal) payloadHealedAt.value++;
      } else if (added.length) recompute();
    } catch (e) {
      console.warn('[background] the printed benefit could not be read — the background applies as before:', e);
    }
  }

  /** The primary deity's bundle and each also-worshipped deity's, as one list (0.8.361, 0ArVfL6O). */
  async function loadDeityBundles(): Promise<void> {
    const ids = [deityName.value, ...additionalDeityIds.value].filter(Boolean);
    const loaded = await Promise.all(ids.map(id => loadEntryBundle(id).catch(() => [] as EntryWithRules[])));
    const seen = new Set<string>();
    deityBundle.value = loaded.flat().filter(e => (seen.has(e.internalId) ? false : (seen.add(e.internalId), true)));
  }

  async function setDeity(internalId: string | null) {
    deityName.value = internalId || '';
    if (internalId) {
      // Setting a new primary clears it from the additional list if present —
      // a deity can't be both primary and "also worships."
      if (additionalDeityIds.value.includes(internalId)) {
        additionalDeityIds.value = additionalDeityIds.value.filter(id => id !== internalId);
      }
    }
    await loadDeityBundles();
    recompute();
  }

  /**
   * A background taken beside the primary one (a name only).
   */
  function toggleAdditionalBackground(name: string) {
    const idx = additionalBackgroundNames.value.indexOf(name);
    if (idx >= 0) additionalBackgroundNames.value = additionalBackgroundNames.value.filter(n => n !== name);
    else additionalBackgroundNames.value = [...additionalBackgroundNames.value, name];
    autosave();
  }

  /** Toggle a deity worshipped beside the primary: "Worshipper of X" prerequisites read its name, and from 0.8.361
   *  its domains are granted as the primary's are (`loadDeityBundles`). It grants nothing else. */
  function toggleAdditionalDeity(internalId: string) {
    if (!internalId || internalId === deityName.value) return;
    const idx = additionalDeityIds.value.indexOf(internalId);
    if (idx >= 0) {
      additionalDeityIds.value = additionalDeityIds.value.filter(id => id !== internalId);
    } else {
      additionalDeityIds.value = [...additionalDeityIds.value, internalId];
    }
    recompute();
    // The domains arrive with the element: recompute again once it is loaded (0.8.361, 0ArVfL6O).
    void loadDeityBundles().then(() => recompute());
  }

  /**
   * Resolve a pending selection — user picks an option.
   * Loads the chosen option's entry bundle and recomputes the context.
   *
   * @param selectionKey - Unique key for this selection (e.g., "Class Feature:ID_FMP_CLASS_FEATURE_777")
   * @param chosenId - The internal ID of the chosen option
   */
  async function resolveChoice(selectionKey: string, chosenId: string) {
    // Cascading cleanup on quick-swap: switching Dragonborn Subrace from
    // Standard → Bozak must clear Dragon Breath's Ability/Element keys that
    // only existed under Standard. The old sweep treated EVERY loaded
    // choice bundle as the previous choice's tree — quick-swapping one
    // option wiped unrelated deep picks on other tabs ("the quick
    // swap code might de-select things I didn't want to go away"). Now it
    // uses the same precise tree walk as manual de-select: only choices
    // descended from the REPLACED option go.
    const previousId = resolvedChoices.value[selectionKey];
    resolvedChoices.value = { ...resolvedChoices.value, [selectionKey]: chosenId };
    if (previousId && previousId !== chosenId
      && (previousId.startsWith('ID_') || isHomebrewId(previousId))) {
      await pruneChoicesDescendedFrom([previousId]);
    }

    // Race Ability Bonus choices use ability names (e.g., "Strength"), not entry IDs.
    // Skip entry bundle loading — recompute() maps these to scaffolding entries.
    if (selectionKey.startsWith('Race Ability Bonus:')) {
      recompute();
      return;
    }

    // Level-up ability increase choices use ability names — skip bundle loading.
    // recompute() applies +1 via ctx.stats.set().
    if (selectionKey.startsWith('Ability Increase')) {
      recompute();
      return;
    }

    // Background skill benefit choices store "bonus" or "class", not entry IDs.
    // recompute() applies the +2 bonus via ctx.stats.set().
    if (selectionKey.startsWith('Background Skill:')) {
      recompute();
      return;
    }

    // Load the chosen option's entry bundle. Tolerate unresolvable ids
    // (some data pipes carry display names) — the choice stays recorded and
    // the UI keeps working instead of throwing to telemetry.
    let bundle: EntryWithRules[] = [];
    try {
      bundle = await loadEntryBundle(chosenId);
    } catch (err) {
      console.warn(`Choice "${selectionKey}" → "${chosenId}" has no entry bundle:`, err);
    }

    // Merge into choiceBundles (deduplicate by internalId)
    const existing = new Map<string, EntryWithRules>();
    for (const e of choiceBundles.value) existing.set(e.internalId, e);
    for (const e of bundle) existing.set(e.internalId, e);
    choiceBundles.value = [...existing.values()];

    // If this is a Build entry, update build-specific key abilities.
    // Falls back to class-level when build has no Key Abilities.
    const chosenEntry = bundle.find(e => e.internalId === chosenId);
    if (chosenEntry?.specifics) {
      buildKeyAbilities.value = chosenEntry.specifics['Key Abilities'] || '';
    }

    recompute();
  }

  /**
   * Clear a resolved choice, cascading through its descendants.
   */
  function clearChoice(selectionKey: string) {
    const previousId = resolvedChoices.value[selectionKey];
    const { [selectionKey]: _, ...rest } = resolvedChoices.value;
    resolvedChoices.value = rest;
    recompute();
    // De-selecting a parent must also drop everything its suboptions
    // granted (Fighter → Arena Training → Bastard Sword proficiency
    // survived deselecting Arena Training; Dwarf subrace traits stacked
    // across deselect cycles). The old value's bundle is cached from when
    // it was chosen, so this resolves without a network wait.
    if (typeof previousId === 'string' && (previousId.startsWith('ID_') || isHomebrewId(previousId))) {
      void pruneChoicesDescendedFrom([previousId]);
    }
  }

  /**
   * Remove resolved choices whose SOURCE lies inside the grant/choice trees
   * rooted at `rootIds` — the shared scrubber for every "parent went away"
   * path (manual deselect, feat removal, background/theme change). Walks
   * transitively: a pruned key's chosen entry roots a deeper tree (Fighter
   * Talent → Arena Training → weapon pick). Errs toward clearing too much —
   * the user can re-pick; a stale grant silently corrupts the math.
   */
  async function pruneChoicesDescendedFrom(rootIds: string[]) {
    const doomed = new Set<string>();
    const queue = rootIds.filter(id => typeof id === 'string'
      && (id.startsWith('ID_') || isHomebrewId(id)));
    const walked = new Set<string>();
    while (queue.length > 0) {
      const rootId = queue.pop() as string;
      if (walked.has(rootId)) continue;
      walked.add(rootId);
      doomed.add(rootId);
      try {
        for (const e of await loadEntryBundle(rootId)) doomed.add(e.internalId);
      } catch { /* ability names / unresolvable ids have no bundle */ }
      // Keys sourced inside this tree: their chosen values root deeper trees.
      // Not a race bonus-pick record: the feat it names stays taken (the feat
      // list owns it), so its own sub-choices must survive a race change.
      const takenFeatIds = new Set(selectedFeatList.value.map(f => f.internalId).filter(Boolean));
      for (const [key, val] of Object.entries(resolvedChoices.value)) {
        const src = key.split(':')[1] ?? '';
        if (doomed.has(src) && typeof val === 'string'
          && (val.startsWith('ID_') || isHomebrewId(val)) && !walked.has(val)
          && !isBonusPickRecord(key, val, takenFeatIds)) {
          queue.push(val);
        }
      }
    }
    const next: Record<string, string> = {};
    let changed = false;
    for (const [key, val] of Object.entries(resolvedChoices.value)) {
      const src = key.split(':')[1] ?? '';
      if (doomed.has(src)) { changed = true; continue; }
      next[key] = val;
    }
    if (changed) {
      resolvedChoices.value = next;
      recompute();
    }
  }

  /**
   * Set the background's ONE benefit (PHB: "select one of the following
   * background benefits") — a user's tracker trio: the old per-skill radio
   * grid handed out every benefit at once with no de-select, and treated
   * associated LANGUAGES as skills. One write, exclusive by construction:
   * every previous benefit key is dropped, then at most one is written.
   *   kind 'bonus'|'class' + skill  → "Background Skill:{skill}" (legacy
   *     shape — the choice loop and SkillsStep already evaluate it)
   *   kind 'lang' + association id  → "Language (Background)" (the sheet's
   *     languages computed resolves any 'Language*' key via the name map)
   *   kind 'own' + element id       → the Background Benefit select's own key
   *     (BACKGROUND_BENEFIT_KEY): the background's PRINTED benefit, taken in
   *     place of a skill or a language (0.8.358 — Adventurer's Scion's
   *     reroll could not be chosen). The choice loop evaluates the element.
   *   kind null → clear (the explicit de-select RAW never had a UI for)
   * Old saves with several picks keep evaluating until the user touches
   * the section — advisory, not a block, per the free-edit philosophy.
   *
   * The select's key is dropped by every write: a Character Builder save
   * carries its pick there ("+2 to Arcana", or the printed benefit), and
   * picking a skill here on top of it gave two benefits.
   */
  async function setBackgroundBenefit(kind: 'bonus' | 'class' | 'lang' | 'own' | null, target?: string) {
    const next: Record<string, string> = {};
    const previousElement = resolvedChoices.value[BACKGROUND_BENEFIT_KEY];
    for (const [k, v] of Object.entries(resolvedChoices.value)) {
      if (k.startsWith('Background Skill:') || k === 'Language (Background)' || k === BACKGROUND_BENEFIT_KEY) continue;
      next[k] = v;
    }
    if (kind === 'lang' && target) next['Language (Background)'] = target;
    else if (kind && kind !== 'own' && target) next[`Background Skill:${target}`] = kind;
    resolvedChoices.value = next;
    if (previousElement && previousElement !== target && previousElement.startsWith('ID_')) {
      await pruneChoicesDescendedFrom([previousElement]);
    }
    // resolveChoice loads the element's rules and recomputes.
    if (kind === 'own' && target) await resolveChoice(BACKGROUND_BENEFIT_KEY, target);
    else recompute();
  }

  function setLevel(newLevel: number) {
    const slotsBefore = powerSlots.value.map(x => ({ ...x }));
    level.value = Math.max(1, Math.min(30, newLevel));
    recompute();
    rehomePowerPicks(slotsBefore);
    logAnalyticsEvent('builder_level_changed', {
      level: level.value,
      tier: level.value >= 21 ? 'epic' : level.value >= 11 ? 'paragon' : 'heroic',
    });
  }

  /**
   * 0.8.366 (Mz5dNTdx — Initiate of the Old Faith's druid pick turned up in the new class slot at every
   * level-up, and the slot left to fill was the feat's beast-form one): picks are saved by position, and a level or a
   * feat changes the positions, so each pick follows ITS slot (utils/slotRehome), and a class-scoped feat slot left
   * empty takes back the one pick of its class sitting in an ordinary slot of its usage.
   */
  function rehomePowerPicks(slotsBefore: Parameters<typeof rehomeMovedSlotPicks>[1]): void {
    const moved = rehomeMovedSlotPicks(selectedPowerMap.value, slotsBefore, powerSlots.value);
    const healed = healScopedSlotPicks(moved, powerSlots.value, id => nameMap.value[id] ?? null, multiclassSwapUsages.value);
    if (healed !== selectedPowerMap.value) { selectedPowerMap.value = healed; recompute(); }
  }

  function setAbilities(scores: AbilityScores) {
    baseAbilities.value = { ...scores };
    recompute();
  }

  function setTrainedSkills(skills: string[]) {
    trainedSkillNames.value = [...skills];
    // Trained flags now feed the interpreter (Skill Versatility's
    // untrained-only gates re-evaluate against them) — the old
    // autosave-only shortcut would leave a stale +1 on a freshly
    // trained skill until an unrelated recompute.
    recompute();
    syncRaceBonusRecords();
    autosave();
  }

  async function setSelectedFeats(feats: Array<{ id: string; internalId: string; name: string }>) {
    const removedIds = selectedFeatList.value
      .map(f => f.internalId)
      .filter(id => id && !feats.some(f => f.internalId === id));
    selectedFeatList.value = [...feats];
    const slotsBefore = powerSlots.value.map(x => ({ ...x }));
    // Bug #7: load each selected feat's rule bundle so the interpreter can
    // evaluate its select/grant rules. Bundle is union of all feats' grant
    // chains; loadEntryBundles handles dedup.
    const ids = feats.map(f => f.internalId).filter(Boolean);
    if (ids.length > 0) {
      featBundles.value = await loadEntryBundles(ids);
    } else {
      featBundles.value = [];
    }
    recompute();
    rehomePowerPicks(slotsBefore);
    syncRaceBonusRecords();
    // Deleting a feat drops the choices it produced (Versatile
    // Expertise's weapon picks survived deleting the feat).
    if (removedIds.length > 0) {
      void pruneChoicesDescendedFrom(removedIds);
    }
  }

  // ── Race bonus picks (utils/raceBonusPicks.ts) ─────────────
  // Which feat fills a Human's Bonus Feat and which skill its Bonus Skill,
  // recorded under the select's own key. Written when the player changes
  // feats or skills (never on load: a save without the record reads as the
  // default, which is what the .dnd4e export always guessed).
  function isRacialTraitId(id: string): boolean {
    const e = raceBundle.value.find(x => x.internalId === id)
      ?? choiceBundles.value.find(x => x.internalId === id);
    return e ? e.elementType === 'Racial Trait' : /RACIAL_TRAIT/.test(id);
  }

  /** The class skill list the Skills step loaded (its isClassSkill set), for the Bonus Skill default's
   *  class-list preference ($$CLASS). Null until the step has loaded one — the default then has no preference. */
  const bonusSkillClassList = ref<string[] | null>(null);
  function setBonusSkillClassList(list: readonly string[] | null): void {
    const next = list?.length ? [...list] : null;
    if (JSON.stringify(next) !== JSON.stringify(bonusSkillClassList.value)) bonusSkillClassList.value = next;
  }

  function raceBonusState() {
    const pending = context.value.pendingSelections ?? [];
    const featSelects = pending.filter(s => isBonusFeatSelect(s, isRacialTraitId));
    const skillSelects = pending.filter(s => isBonusSkillSelect(s, isRacialTraitId));
    const featKeys = featSelects.flatMap(s => selectKeys(s));
    const skillKeys = skillSelects.flatMap(s => selectKeys(s));
    const featIds = selectedFeatList.value.map(f => f.internalId).filter(Boolean);
    const auto = new Set<string>();
    for (const id of context.value.grantedIds ?? []) {
      if (id.startsWith('ID_INTERNAL_SKILL_TRAINING_')) { const n = nameMap.value[id]; if (n) auto.add(n); }
    }
    const picks = trainedSkillNames.value.filter(n => (ALL_SKILLS as readonly string[]).includes(n) && !auto.has(n));
    // The class's own Skill Training selects take the first picks (the export lays the class out first):
    // every Skill Training select that is neither a race bonus nor a feat's.
    const featSources = new Set(featIds);
    const classQuota = pending
      .filter(s => s.selectionType === 'Skill Training' && !skillSelects.includes(s)
        && !featSources.has(s.sourceEntryId) && !/_FEAT_/.test(s.sourceEntryId))
      .reduce((sum, s) => sum + (s.count || 1), 0);
    const rc = resolvedChoices.value;
    // Feats a feature-bound select fills (Ritual Casting → Ritual Caster) are never the bonus feat.
    const featureBound = featureBoundFeatNames([
      ...classBundle.value, ...raceBundle.value, ...themeBundle.value, ...backgroundBundle.value,
      ...paragonPathBundle.value, ...epicDestinyBundle.value, ...choiceBundles.value, ...featBundles.value,
    ]);
    return {
      featSelects, skillSelects, featKeys, skillKeys,
      feats: bonusFeatPicks(featKeys, selectedFeatList.value, rc, featureBound),
      skills: bonusSkillPicks(skillKeys, picks, rc, classQuota, bonusSkillClassList.value),
      skillPicks: picks,
    };
  }

  /** The current answer (record or default) per bonus key, with the select's source name — the Feats and
   *  Skills steps show and change it. */
  const raceBonusPicks = computed(() => {
    void resolvedChoices.value; void selectedFeatList.value; void trainedSkillNames.value; void bonusSkillClassList.value;
    const s = raceBonusState();
    const label = (key: string) => nameMap.value[key.split(':')[1] ?? ''] ?? 'Bonus';
    return {
      feats: s.featKeys.map(key => ({ key, label: label(key), value: s.feats[key] ?? null })),
      skills: s.skillKeys.map(key => ({ key, label: label(key), value: s.skills[key] ?? null })),
    };
  });

  function syncRaceBonusRecords(): void {
    const s = raceBonusState();
    const next = withBonusRecords(resolvedChoices.value, [...s.featKeys, ...s.skillKeys], { ...s.feats, ...s.skills });
    if (next) resolvedChoices.value = next;
  }

  /** The player names which feat / skill fills a bonus select. Only a feat or skill the character has. */
  function setRaceBonusPick(key: string, value: string): void {
    const s = raceBonusState();
    const ok = s.featKeys.includes(key)
      ? selectedFeatList.value.some(f => f.internalId === value)
      : s.skillKeys.includes(key) && s.skillPicks.includes(value);
    if (!ok) return;
    // Whoever held it gives it up and takes the default again.
    const cleared: Record<string, string> = {};
    for (const [k, v] of Object.entries(resolvedChoices.value)) {
      if (v === value && k !== key && (s.featKeys.includes(k) || s.skillKeys.includes(k))) continue;
      cleared[k] = v;
    }
    resolvedChoices.value = { ...cleared, [key]: value };
    syncRaceBonusRecords();
    autosave();
  }

  /** Load rule bundles for the Customize panel's bonus entries, then
   *  recompute so they actually apply. `condition:` pseudo-entries are
   *  eligibility flags with no entry behind them — skipped. Call after any
   *  add/remove; also safe to call with an empty list. */
  async function refreshBonusEntryBundles() {
    const ids = bonusEntries.value
      .filter(e => !e.id.startsWith('condition:'))
      .map(e => e.internalId || e.id)
      .filter(Boolean);
    if (ids.length === 0) {
      bonusEntryBundles.value = [];
      recompute();
      return;
    }
    try {
      bonusEntryBundles.value = await loadEntryBundles(ids);
    } catch (err) {
      console.warn('Failed to load bonus-entry bundles:', err);
    }
    recompute();
  }

  /** 0.8.323 (a4iSZfBNmYqoxBfALS1M): a saved row whose slot no row renders. The magic-item budget's
   *  weapon browse wrote 'weapon' (the picker's word, not a slot) onto a Harmonic Songblade's longsword, and the row
   *  sat invisible — not in the main hand, not in the pack — while the rules counted it as wielded. Such a row goes to
   *  the main hand when nothing holds it, else to the pack; any other unknown slot goes to the pack. Rows in the
   *  slots the Gear step draws (and the embedded-component slots) are left exactly as saved. */
  function normalizeLegacySlots(items: StoredEquipItem[]): StoredEquipItem[] {
    const KNOWN = new Set(['armor', 'mainHand', 'offHand', 'shield', 'implement', 'neck', 'head', 'arms', 'hands', 'waist', 'feet', 'ring', 'ring2', 'tattoo', 'ammo']);
    const known = (s: string | undefined): boolean => !!s && (KNOWN.has(s) || isEmbeddedSlot(s));
    if (!items.some(e => e?.equippedSlot && !known(e.equippedSlot))) return items;
    const taken = new Set(items.map(e => e?.equippedSlot).filter(known));
    return items.map(e => {
      const s = e?.equippedSlot;
      if (!s || known(s)) return e;
      const { equippedSlot: _legacy, ...rest } = e;
      if (s === 'weapon' && !taken.has('mainHand')) { taken.add('mainHand'); return { ...rest, equippedSlot: 'mainHand' }; }
      return rest;
    });
  }

  /** The race's size for the grip rule; read lazily (`size` is declared further down this setup function). */
  function wielderSize(): string | null {
    try { return size.value; } catch { return null; }
  }

  function setSelectedEquipment(items: StoredEquipItem[]) {
    // 0.8.348 (D-WEAPONS): a versatile weapon's two-hand grip drops when the off hand or the shield slot is filled.
    selectedEquipmentList.value = [...dropGripWhenHandFilled(items, wielderSize())];
    // Warm the homebrew cache so save() can snapshot homebrew items.
    for (const it of items) {
      const hbId = it.internalId || it.id;
      if (isHomebrewId(hbId)) void loadEntryBundle(hbId).catch(() => {});
    }
    // Kick off item-set membership fetch in the background. recompute() below
    // uses whatever data is currently cached; when the fetch resolves it
    // calls recompute() again so active set benefits land in the context.
    background('item sets', refreshItemSets());
    recompute();
  }

  // ── Item Property-effect toggles ──────────────────────────
  /** Builder toggle: flip a stored item effect's enabled flag (persisted).
   *  Looks in the base item's effects first, then its attached
   *  enchantment's (effect ids are parser-stable and distinct). */
  function setItemEffectEnabled(itemId: string, effectId: string, enabled: boolean) {
    selectedEquipmentList.value = selectedEquipmentList.value.map(it => {
      if (it.id !== itemId) return it;
      if ((it.propertyEffects ?? []).some(fx => fx.id === effectId)) {
        return {
          ...it,
          propertyEffects: (it.propertyEffects ?? []).map(fx =>
            fx.id === effectId ? { ...fx, enabled } : fx),
        };
      }
      if (it.enchantment?.propertyEffects?.some(fx => fx.id === effectId)) {
        return {
          ...it,
          enchantment: {
            ...it.enchantment,
            propertyEffects: it.enchantment.propertyEffects.map(fx =>
              fx.id === effectId ? { ...fx, enabled } : fx),
          },
        };
      }
      return it;
    });
    recompute();
  }

  /** Add a hand-entered stat bonus to an item (delivers the manual Custom
   *  Bonus form, scoped to items, as a typed effect). */
  function addManualItemEffect(
    itemId: string,
    fx: { stat: string; value: number; type: string; label?: string },
  ) {
    const id = `manual:${fx.stat}:${fx.value}:${fx.type}`;
    const effect: StoredPropertyEffect = {
      id, stat: fx.stat, value: fx.value, type: fx.type as any,
      label: fx.label ?? `${fx.value >= 0 ? '+' : ''}${fx.value} ${fx.stat}`,
      condition: null, enabled: true, origin: 'manual',
    };
    selectedEquipmentList.value = selectedEquipmentList.value.map(it =>
      it.id !== itemId ? it : {
        ...it,
        propertyEffects: [...(it.propertyEffects ?? []).filter(e => e.id !== id), effect],
      });
    recompute();
  }

  /** Remove a manual (or parsed) effect entirely. */
  function removeItemEffect(itemId: string, effectId: string) {
    selectedEquipmentList.value = selectedEquipmentList.value.map(it =>
      it.id !== itemId ? it : {
        ...it,
        propertyEffects: (it.propertyEffects ?? []).filter(fx => fx.id !== effectId),
      });
    recompute();
  }

  /** Attach a magic enchantment template to an equipped base item (or null
   *  to strip it). CB's composite model: "Longsword" + "Flaming Weapon +1".
   *  The composed item (base identity + enchantment's enhancement/rules/
   *  effects) is built in buildEquipmentState each recompute. */
  function attachEnchantment(
    itemId: string,
    ench: NonNullable<StoredEquipItem['enchantment']> | null,
    baseEvidence?: EnchantmentBase,
  ) {
    const target = selectedEquipmentList.value.find(it => it.id === itemId);
    if (!target) return { status: 'unresolved' as const, reason: 'The base item is no longer available.' };
    if (ench) {
      if (baseEvidence && (target.internalId ? baseEvidence.internalId !== target.internalId.split('#')[0] : baseEvidence.sourceEntryId !== target.id.split('#')[0])) return {status:'unresolved' as const,reason:'The base item changed. Please retry.'};
      const check = enchantmentCompatibility(baseEvidence ?? target.compatibilityBase ?? target, ench.compatibility);
      if (check.status !== 'compatible') return check;
    }
    // Firestore rejects `undefined` field values anywhere in the document.
    // The enchant flow builds its record with `?? undefined` fallbacks
    // (enhancement/goldCost/rawRules missing on plain "+1 Magic" templates),
    // and the save path's top-level filter never reaches NESTED objects —
    // so applying such an enchant made the character UNSAVABLE
    // ("Unsupported field value: undefined"). Strip them
    // at the source.
    const clean = ench
      ? (Object.fromEntries(
          Object.entries(ench).filter(([, v]) => v !== undefined),
        ) as NonNullable<StoredEquipItem['enchantment']>)
      : null;
    selectedEquipmentList.value = selectedEquipmentList.value.map(it =>
      it.id !== itemId ? it : { ...it, enchantment: clean });
    recompute();
    if (clean) logAnalyticsEvent('enchant_applied', { template_name: clean.name });
    return { status: 'compatible' as const, reason: '' };
  }

  /** Attach a dragonshard augment to an equipped weapon/implement (or null
   *  to remove it). One shard per item, per the book. Same undefined-strip
   *  as attachEnchantment — Firestore rejects nested undefined values. */
  function attachAugment(
    itemId: string,
    aug: NonNullable<StoredEquipItem['augment']> | null,
  ) {
    const clean = aug
      ? (Object.fromEntries(
          Object.entries(aug).filter(([, v]) => v !== undefined),
        ) as NonNullable<StoredEquipItem['augment']>)
      : null;
    selectedEquipmentList.value = selectedEquipmentList.value.map(it =>
      it.id !== itemId ? it : { ...it, augment: clean });
    recompute();
    if (clean) logAnalyticsEvent('augment_applied', { shard_name: clean.name });
  }

  /** Mark ONE wielded item as the attacking implement (null clears back to
   *  the automatic pick). Exclusive: RAW lets the wielder choose per
   *  attack, but the computed math needs a single answer (a user's
   *  staff+tome build attacked through the wrong implement). */
  function setAttackImplement(itemId: string | null) {
    selectedEquipmentList.value = selectedEquipmentList.value.map(it => {
      const on = itemId !== null && it.id === itemId;
      if (!!it.attackImplement === on) return it;
      const { attackImplement: _drop, ...rest } = it;
      return on ? { ...rest, attackImplement: true } : rest;
    });
    recompute();
  }

  /** 0.8.362 (7FwMjqsL): switch one item's damage to a type its text offers (null = back to normal). The key
   *  is dropped, never written undefined, when switched off. */
  function setDamageTypeSwitch(itemId: string, choice: { type: string; untypedOnly?: true } | null) {
    selectedEquipmentList.value = selectedEquipmentList.value.map(it => {
      if (it.id !== itemId) return it;
      const { damageTypeSwitch: _drop, ...rest } = it;
      return choice?.type ? { ...rest, damageTypeSwitch: choice.untypedOnly ? { type: choice.type, untypedOnly: true } : { type: choice.type } } : rest;
    });
    recompute();
  }

  /** Session bridge: replace the whole override map (from liveState) and
   *  recompute. Does not touch the saved character. */
  function setSessionEffectOverrides(map: Record<string, boolean>) {
    sessionEffectOverrides.value = { ...map };
    recompute();
  }

  /**
   * Bug #11: add an equipment entry to the character by its UUID. Used by the
   * compendium → builder bridge: from a compendium entry detail page, the user
   * clicks "Add to Character", we route to /builder?addEquip=<id>, and the
   * builder mount handler calls this to push the item into the equipment list.
   *
   * Performs the same equipment-details fetch + slot-conflict resolution as
   * the EquipmentStep picker, but without UI interaction. Returns a status
   * the caller can surface as a toast.
   *
   * Identity is the inventory ROW, not the catalogue entry: a second copy of
   * an owned item takes an instance-suffixed id ("<entry-uuid>#2", the
   * convention baseEntryId() already strips) so a two-weapon build can carry
   * two short swords. Only the same ROW twice is refused.
   */
  /** 0.8.339 (jpQeTzTO — "can't find a way to add my pact weapon"): the ids the class hands out for free
   *  (`FREEBEE:<id>` statadds) that are gear. A Magic Item row whose `Weapon` field names a weapon ("Fey Pact Weapon")
   *  is added as THAT weapon under the item's own name (Blade of Winter's Mourning); a weapon or armor entry is added
   *  as itself. Each id is handled once per character (`grantedEquipmentSeen`, saved), so a row the player removed
   *  stays removed. The engine's own pact-weapon math — the implement's enhancement on the blade — is not this. */
  const grantedEquipmentSeen = ref<string[]>([]);
  const grantedEquipmentTried = new Set<string>();
  /** 0.8.351 (H-GIFT2): the campaign gifts this payload has applied (saved as `giftsApplied`). The character document
   *  keeps every accepted gift in `acceptedGifts`, a field no builder save touches; a gift there that this list lacks
   *  was accepted while another tab held an older payload (whose save dropped the row), and the builder re-applies it
   *  (utils/campaignGifts.ts giftsToReapply). A gift listed here whose row is gone was removed on purpose. */
  const appliedGiftIds = ref<string[]>([]);
  function markGiftsApplied(ids: readonly string[]): void {
    const next = [...new Set([...appliedGiftIds.value, ...ids.filter(x => typeof x === 'string' && x)])];
    if (next.length !== appliedGiftIds.value.length) appliedGiftIds.value = next;
  }
  async function ensureGrantedEquipment(ids: string[]): Promise<void> {
    // The builder's alone: the headless seat derivation (the delve) counts every request it makes and refuses the
    // snapshot on one it did not expect, and it never changes the character it reads.
    if (runtime?.headless) return;
    const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
    for (const id of ids) {
      // Only ids that name gear — the pact weapons (…_WEAPON_…); rituals, the ritual book (GEAR), associates and the
      // rest of the FREEBEE idiom are not looked up, so a character with a ritual book costs no request here.
      if (!/WEAPON|ARMOR/i.test(id) || id.includes('_RITUAL_') || grantedEquipmentSeen.value.includes(id) || grantedEquipmentTried.has(id)) continue;
      if (selectedEquipmentList.value.some(e => e.internalId === id || (e as { grantedBy?: string }).grantedBy === id)) continue;
      grantedEquipmentTried.add(id);
      try {
        const res = await fetch(BASE ? `${BASE}/api/builder/entry-details` : '/api/builder/entry-details', {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [id] }),
        });
        if (!res.ok) continue;
        const entry = ((await res.json()).entries ?? [])[0] as { id?: string; category?: string; name?: string; internalId?: string; fields?: Record<string, string> } | undefined;
        if (!entry) continue;
        // The row is added by the entry's UUID, as the pickers do: equipment-details (the weapon's group, hands and
        // proficiency) answers to UUIDs only, and the healing pass keys rows the same way.
        let addId: string | null = null;
        let addInternalId: string | null = null;
        if (entry.category === 'weapon' || entry.category === 'armor') { addId = entry.id ?? id; addInternalId = id; }
        else if (entry.category === 'item' && entry.fields?.['Weapon']) {
          const wanted = String(entry.fields['Weapon']).trim().toLowerCase();
          const sr = await fetch(`${BASE}/api/search?q=${encodeURIComponent(entry.fields['Weapon'])}&mode=typeahead&limit=8`);
          if (sr.ok) {
            const hits = (((await sr.json()).items ?? []) as Array<{ entry?: Record<string, unknown> } & Record<string, unknown>>).map(x => (x.entry ?? x) as { id?: string; category?: string; name?: string; internalId?: string });
            const hit = hits.find(h => h.category === 'weapon' && String(h.name ?? '').trim().toLowerCase() === wanted);
            if (hit) { addId = hit.id ?? hit.internalId ?? null; addInternalId = hit.internalId ?? null; }
          }
        }
        if (!addId) continue;
        const added = await addEquipmentByEntryId(addId);
        if (!added.ok) continue;
        selectedEquipmentList.value = selectedEquipmentList.value.map(e =>
          baseEntryId(e.id) === addId || (!!addInternalId && e.internalId === addInternalId)
            ? { ...e, ...(entry.category === 'item' ? { name: entry.name ?? e.name } : {}), acquiredFree: true, grantedBy: id } as StoredEquipItem
            : e);
        grantedEquipmentSeen.value = [...grantedEquipmentSeen.value, id];
        autosave();
      } catch { /* the next evaluation retries nothing; the next session may */ }
    }
  }

  async function addEquipmentByEntryId(entryId: string):
    Promise<{ ok: true; name: string; replaced?: string; warning?: string } | { ok: false; error: string }>
  {
    const requestedId = String(entryId ?? '');
    const catalogueId = baseEntryId(requestedId);
    const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
    // 0.8.362 (aS91guVB): a homebrew id lives in the player's pack, never on the server — it was
    // asked of the server below and came back "Item not found". Read from the pack, built as the Gear step's Buy builds it.
    if (catalogueId.startsWith('homebrew:')) return addHomebrewEquipmentById(requestedId, catalogueId, BASE);

    // Fetch the basic entry first
    const detailsUrl = BASE
      ? `${BASE}/api/builder/entry-details`
      : `/api/builder/entry-details`;
    let entry: any = null;
    try {
      const res = await fetch(detailsUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [catalogueId] }),
      });
      if (!res.ok) return { ok: false, error: 'Could not load that item.' };
      const data = await res.json();
      entry = data.entries?.[0];
    } catch {
      return { ok: false, error: 'Network error loading item.' };
    }
    if (!entry) return { ok: false, error: 'Item not found.' };

    const equippableCats = new Set(['weapon', 'armor', 'gear', 'item', 'magic-item']);
    if (!equippableCats.has(entry.category)) {
      return { ok: false, error: `${entry.category} entries can't be added as equipment.` };
    }

    // GAP-14: the refusal used to fire on the catalogue entry, so "short
    // sword and short sword" — the archetypal Two-Blade Ranger loadout — was
    // unreachable. Only a genuinely duplicate ROW (the caller naming an
    // instance that is already on the character) is refused now.
    if (requestedId !== catalogueId && selectedEquipmentList.value.some(e => e.id === requestedId)) {
      return { ok: false, error: `${entry.name} is already on this character.` };
    }
    // How many copies of THIS catalogue entry the character already holds.
    // How many copies of this entry the character already holds, by ROW id.
    // A compound row's own id is its BASE's (a Longsword row carrying "Aegis
    // Blade +3"), so this count is refined once the base is known — see
    // compoundCopies below. Here it only has to mint an unused instance id.
    let ownedCopies = selectedEquipmentList.value.filter(e =>
      baseEntryId(e.id) === catalogueId).length;

    // Fetch interpreter equipment-details for slot inference / hands etc.
    let detail: any = null;
    try {
      const eqUrl = BASE
        ? `${BASE}/api/interpreter/equipment-details`
        : `/api/interpreter/equipment-details`;
      const res = await fetch(eqUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [catalogueId] }),
      });
      if (res.ok) {
        const data = await res.json();
        detail = data.items?.[0];
      }
    } catch { /* fall through with detail=null */ }

    // Delegate to the shared inferEquipmentSlot. detail (from
    // equipment-details) carries armorType, which is the shield
    // discriminator the entry payload alone might not have.
    const magicItemType = entry.magicItemType ?? detail?.magicItemType ?? entry.fields?.['Magic Item Type'];
    const slot = inferEquipmentSlot({
      magicItemType,
      itemSlot: entry.itemSlot || detail?.itemSlot,
      category: entry.category,
      armorType: detail?.armorType,
    });

    // Second and later copies carry the picker's instance-suffixed id.
    const instanceId = freeEquipmentRowId(
      requestedId !== catalogueId ? requestedId
        : ownedCopies === 0 ? catalogueId : `${catalogueId}#${ownedCopies + 1}`);

    let newItem: StoredEquipItem = { ...storedRowFrom(entry, detail, magicItemType), id: instanceId };

    // A compound magic item (a magic weapon / magic armour whose printed
    // Weapon: / Armor: field names what it is BUILT ON) equips as nothing at
    // all on its own — no group, no proficiency, no armour type, and never
    // the implement. Resolve the base it names and compose the two the way
    // the Equipment step's enchant flow does.
    let placementDetail: { handsRequired?: string | null; isDoubleWeapon?: boolean; itemSlot?: string | null } | null = detail;
    const baseKind = compoundBaseKind({ magicItemType, fields: entry.fields }, detail);
    if (baseKind) {
      const resolved = await resolveCompoundBase(BASE, { ...newItem, fields: entry.fields }, baseKind);
      if (!resolved) {
        return {
          ok: false,
          error: `${entry.name} is an enchantment, not a whole ${baseKind}. Add the ${baseKind} it is printed on first, then attach ${entry.name} to it.`,
        };
      }
      // A copy of a COMPOUND item is a row that shares both halves: the same
      // base AND the same magic template. Matching the template alone counted
      // a Longsword and a Battleaxe both wearing "Flaming Weapon +1" as two
      // copies of a third one, which then mis-slotted or sat carried for no
      // reason a player could see.
      const composedBase = baseEntryId(resolved.entry.id);
      ownedCopies = selectedEquipmentList.value.filter(e =>
        baseEntryId(e.id) === composedBase
        && !!e.enchantment
        && (baseEntryId(e.enchantment.id) === catalogueId
          || e.enchantment.internalId === entry.internalId)).length;
      const baseRow = storedRowFrom(resolved.entry, resolved.detail, resolved.entry.magicItemType);
      newItem = composeItemOnBase(newItem, resolved.entry, baseRow) as StoredEquipItem;
      // The row IS the base now, so it takes the base's own entry id while
      // that is free: every card lookup downstream (the sheet, Hero Setup's
      // armour category, the compendium preview) reads a plain entry uuid and
      // a '#'-suffixed instance resolves to no card at all.
      newItem.id = freeEquipmentRowId(resolved.entry.id ?? newItem.id);
      placementDetail = resolved.detail;
    }

    const placement = placeAddedEquipment(slot, placementDetail, entry.name, ownedCopies > 0);
    if (placement.refusal) return { ok: false, error: placement.refusal };
    newItem = { ...newItem, equippedSlot: placement.slot };

    setSelectedEquipment([...placement.list, newItem]);
    // Same sentence, same guard as healEquipmentRows: swapping one implement
    // in and out over another repeats the identical line, and the summary
    // renders the list as it stands.
    if (placement.warning && !equipmentWarnings.value.includes(placement.warning)) {
      equipmentWarnings.value = [...equipmentWarnings.value, placement.warning];
    }
    return {
      ok: true, name: entry.name,
      ...(placement.replaced ? { replaced: placement.replaced } : {}),
      ...(placement.warning ? { warning: placement.warning } : {}),
    };
  }

  /** addEquipmentByEntryId for a homebrew item ("homebrew:<pack>:<entry>"): the row utils/homebrewInventoryRow.ts builds
   *  (an item on a compendium Weapon Base is that base with the item as its enchantment), placed like any other add. */
  async function addHomebrewEquipmentById(requestedId: string, catalogueId: string, BASE: string):
    Promise<{ ok: true; name: string; replaced?: string; warning?: string } | { ok: false; error: string }>
  {
    let entry: any = null;
    try {
      const { getHomebrewEntryDetail } = await import('../utils/homebrewResolve.js');
      entry = (await getHomebrewEntryDetail(catalogueId)).entry;
    } catch {
      return { ok: false, error: 'Could not load that homebrew item.' };
    }
    if (!entry?.name) return { ok: false, error: 'Item not found.' };
    if (entry.category !== 'item') return { ok: false, error: `${entry.category} entries can't be added as equipment.` };
    if (requestedId !== catalogueId && selectedEquipmentList.value.some(e => e.id === requestedId)) {
      return { ok: false, error: `${entry.name} is already on this character.` };
    }
    const { homebrewInventoryRow, homebrewOwnBaseName, homebrewSlotHint } = await import('../utils/homebrewInventoryRow.js');
    const baseName = homebrewOwnBaseName(entry.fields);
    let base: { row: any; detail: any } | null = null;
    let baseWarning: string | undefined;
    if (baseName) {
      const { resolveHomebrewBase } = await import('../utils/homebrewItemBase.js');
      base = await resolveHomebrewBase(baseName, BASE);
      if (!base) baseWarning = `${entry.name}: its base "${baseName}" is not in the compendium — added without a base.`;
    }
    const row = homebrewInventoryRow(entry, base);
    const ownedCopies = selectedEquipmentList.value.filter(e => baseEntryId(e.id) === baseEntryId(row.id)).length;
    const placement = placeAddedEquipment(
      inferEquipmentSlot(homebrewSlotHint(entry, base)),
      { handsRequired: (row.handsRequired as string | undefined) ?? null, isDoubleWeapon: !!row.isDoubleWeapon, itemSlot: entry.itemSlot ?? null },
      entry.name, ownedCopies > 0);
    if (placement.refusal) return { ok: false, error: placement.refusal };
    const newItem = { ...row, id: freeEquipmentRowId(row.id), equippedSlot: placement.slot } as StoredEquipItem;
    setSelectedEquipment([...placement.list, newItem]);
    const warning = placement.warning ?? baseWarning;
    if (warning && !equipmentWarnings.value.includes(warning)) equipmentWarnings.value = [...equipmentWarnings.value, warning];
    return {
      ok: true, name: entry.name,
      ...(placement.replaced ? { replaced: placement.replaced } : {}),
      ...(warning ? { warning } : {}),
    };
  }

  /** The stored inventory row for one catalogue entry + its equipment detail.
   *  Shared by the plain add and by the base half of a compound compose, so
   *  both routes produce the identical shape (a raw detail payload skips
   *  deriveArmorCategory and loses light-armour ability mods). */
  function storedRowFrom(entry: any, detail: any, magicItemType: any): StoredEquipItem {
    return {
      id: entry.id,
      internalId: entry.internalId,
      name: entry.name,
      compatibilityBase: entry.fields ? baseFromSource(entry.fields, entry.name, entry.internalId) : undefined,
      weaponCategory: detail?.weaponCategory ?? entry.fields?.['Weapon Category'],
      equippedSlot: undefined,
      magicItemType: magicItemType ?? undefined,
      weaponGroup: detail?.weaponGroup,
      weaponProperties: detail?.weaponProperties,
      handsRequired: detail?.handsRequired,
      armorType: detail?.armorType,
      armorCategory: detail?.armorCategory ?? deriveArmorCategory(detail?.armorWorn),
      armorBonus: detail?.armorBonus,
      shieldBonus: detail?.shieldBonus,
      checkPenalty: detail?.checkPenalty ?? undefined,
      speedPenalty: detail?.speedPenalty ?? undefined,
      enhancement: detail?.enhancement,
      implementGroup: detail?.implementGroup,
      implementEquiv: detail?.implementEquiv ?? undefined,
      goldCost: entry.goldCost ?? detail?.goldCost ?? undefined,
      alternateSlot: detail?.alternateSlot ?? undefined,
      rawRules: detail?.rawRules ?? undefined,
      isDoubleWeapon: detail?.isDoubleWeapon ?? undefined,
      doubleSecondary: detail?.doubleSecondary ?? undefined,
      propertyEffects: propertyEffectsFrom(detail?.property, detail?.rawRules, undefined, detail?.enhancement),
    };
  }

  /** An instance id no row holds yet — rows get removed, so "<uuid>#3" can
   *  already be taken while only two copies are owned. */
  function freeEquipmentRowId(candidate: string): string {
    if (!selectedEquipmentList.value.some(e => e.id === candidate)) return candidate;
    const stem = candidate.split('#')[0];
    for (let n = 2; ; n++) {
      const id = `${stem}#${n}`;
      if (!selectedEquipmentList.value.some(e => e.id === id)) return id;
    }
  }

  /** Resolve the mundane base a compound magic item is printed on, by name,
   *  from the retained data. Returns null when nothing unambiguous answers —
   *  the add is then refused rather than seating a half item. */
  async function resolveCompoundBase(
    BASE: string, item: any, kind: 'weapon' | 'armor',
  ): Promise<{ entry: any; detail: any } | null> {
    for (const name of compoundBaseNames(item, kind)) {
      try {
        const res = await fetch(`${BASE}/api/builder/equipment?nameExact=${encodeURIComponent(name)}&limit=3&level=30`);
        if (!res.ok) continue;
        const rows: any[] = (await res.json()).items ?? [];
        const row = rows.find(r => canAttachBase(item, r, kind));
        if (!row) continue;
        const dRes = await fetch(`${BASE}/api/interpreter/equipment-details`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: [row.id] }),
        });
        const detail: any = dRes.ok ? ((await dRes.json()).items?.[0] ?? null) : null;
        // A base that carries no group / armour bonus of its own would leave
        // the character exactly where it started, so it does not qualify.
        if (kind === 'weapon' ? !detail?.weaponGroup : !(detail?.armorBonus || detail?.shieldBonus)) continue;
        const eRes = await fetch(`${BASE}/api/builder/entry-details`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: [row.id] }),
        });
        const entry: any = eRes.ok ? ((await eRes.json()).entries ?? [])[0] : null;
        return { entry: entry ?? row, detail };
      } catch { /* try the next candidate name */ }
    }
    return null;
  }

  /** Where a newly added item lands, and what it displaces. The compendium
   *  bridge had drifted from the Equipment step's picker, which it is meant
   *  to mirror:
   *    - a second implement takes the OFF HAND rather than replacing the main
   *      one (GAP-9: Dual Implement Spellcaster wants one in each hand, and
   *      the Staff of Ruin used to vanish when the orb went in);
   *    - a second COPY of an owned item takes a free hand, else is carried —
   *      it never evicts its twin (GAP-14);
   *    - a displaced occupant steps back to inventory as CARRIED instead of
   *      being deleted from the character;
   *    - a forced replacement is stated in `warning`, never silent. */
  function placeAddedEquipment(
    slot: string | undefined,
    detail: { handsRequired?: string | null; isDoubleWeapon?: boolean; itemSlot?: string | null } | null,
    name: string,
    isSecondCopy: boolean,
  ): { slot: string | undefined; list: StoredEquipItem[]; replaced?: string; warning?: string; refusal?: string } {
    let list = [...selectedEquipmentList.value];
    const at = (s: string) => list.find(e => e.equippedSlot === s);
    const twoHanded = (e?: StoredEquipItem) =>
      !!e && ((e.handsRequired ?? '').toLowerCase() === 'two-handed' || e.versatileMode === '2h' || !!e.isDoubleWeapon);
    const incomingTwoHanded =
      (detail?.handsRequired ?? '').toLowerCase() === 'two-handed' || !!detail?.isDoubleWeapon;

    if (!slot) return { slot: undefined, list };

    if (slot === 'shield' && twoHanded(at('mainHand'))) {
      return { slot, list, refusal: `${at('mainHand')!.name} needs both hands — unequip it before taking a shield.` };
    }
    if (slot === 'offHand' && at('mainHand')?.isDoubleWeapon) {
      return { slot, list, refusal: `${at('mainHand')!.name} occupies both hands.` };
    }

    let target: string | undefined = slot;
    let warning: string | undefined;

    if (slot === 'implement' && at('implement')) {
      const held = at('implement')!;
      const blocker = at('offHand') ?? at('shield');
      if (incomingTwoHanded) {
        warning = `${name} needs both hands, so it replaced ${held.name} in the implement slot.`;
      } else if (twoHanded(held)) {
        warning = `${held.name} is two-handed and leaves no hand free, so ${name} replaced it.`;
      } else if (blocker) {
        warning = `${blocker.name} already fills the off hand, so ${name} replaced ${held.name} in the implement slot.`;
      } else {
        target = 'offHand';
      }
    }

    if (slot === 'mainHand' && isSecondCopy && at('mainHand')) {
      target = (!incomingTwoHanded && !at('offHand') && !at('shield') && !twoHanded(at('mainHand')))
        ? 'offHand' : undefined;
    }

    // A second ring takes the free Ring 2 slot rather than evicting the first
    // (AV: a character wears up to two rings; jjIe4yyTe1rZL4Frjsds).
    // Mirrors the Equipment step's picker and its inventory Equip button.
    if (slot === 'ring' && at('ring') && !at('ring2')) target = 'ring2';

    // An off-hand weapon (its printed slot is "Off-hand": a dagger, a short sword, a gauntlet axe) added while the
    // main hand holds a one-handed weapon takes the free off hand, as the Equipment step's own picker places it —
    // it never evicted a Longsword to make itself the main weapon there (0.8.318 review: the compendium's "Add to
    // Character" sent the Longsword to inventory). A main-hand weapon still competes for the main hand.
    if (slot === 'mainHand' && !isSecondCopy && at('mainHand') && /^off-?hand$/i.test((detail?.itemSlot ?? '').trim())
      && !incomingTwoHanded && !at('offHand') && !at('shield') && !twoHanded(at('mainHand'))) {
      target = 'offHand';
    }

    // A spare copy is carried rather than evicting the copy already worn.
    if (isSecondCopy && target && at(target)) { target = undefined; warning = undefined; }

    // A two-handed arrival frees the off hand and the shield.
    if (incomingTwoHanded && (target === 'mainHand' || target === 'implement')) {
      list = list.map(e => (e.equippedSlot === 'offHand' || e.equippedSlot === 'shield')
        ? { ...e, equippedSlot: undefined } : e);
    }

    let replaced: string | undefined;
    if (target) {
      const occupant = list.find(e => e.equippedSlot === target);
      if (occupant) {
        replaced = occupant.name;
        list = list.map(e => (e.equippedSlot === target ? { ...e, equippedSlot: undefined } : e));
      }
    }
    return { slot: target, list, replaced, warning };
  }

  /**
   * Fetch item-set membership + benefit entries for the currently equipped items,
   * then recompute so any active set benefits are applied to the character context.
   * Safe to call repeatedly — the API client caches identical item ID lists.
   */
  async function refreshItemSets() {
    const ids = setPieceIds(selectedEquipmentList.value);
    if (ids.length === 0) {
      itemSetsData.value = { membership: {}, sets: [] };
      return;
    }
    try {
      const data = await fetchItemSets(ids);
      itemSetsData.value = data;
      // Re-run recompute so the newly-loaded benefits are applied.
      recompute();
    } catch (e) {
      console.warn('Failed to fetch item sets:', e);
    }
  }

  async function setSelectedPower(slotKey: string, power: { id: string; internalId: string; name: string; className?: string } | null) {
    if (power) {
      selectedPowerMap.value = { ...selectedPowerMap.value, [slotKey]: power };
      // Preserve save()'s homebrew snapshot cache warming independently of
      // whether this power qualifies as a recipe provider.
      const hbId = power.internalId || power.id;
      if (isHomebrewId(hbId)) void loadEntryBundle(hbId).catch(() => {});
    } else {
      const { [slotKey]: _, ...rest } = selectedPowerMap.value;
      selectedPowerMap.value = rest;
    }
    // Remove stale benefits immediately, before any asynchronous bundle read.
    syncRecipeProviders();
    recompute();
    try {
      await loadRecipeProviders();
    } catch (e) {
      // Selection/save still succeeds when metadata is temporarily unavailable.
      console.warn('Failed to load selected recipe providers:', e);
    }
  }

  // ── Core: Recompute the interpreter context ───────────────

  function recompute() {
    runtime?.assertActive();
    beastDefenseOrigins = new WeakMap<object, BeastDefenseOrigin>();
    const ctx = createContext(level.value, baseAbilities.value);

    // Seed the player's resolved choice ids/names BEFORE any evaluation, so
    // `requires` conditions keyed on a chosen feature fire regardless of
    // evaluation order (Elementalist: Escalating Elements grants Elemental
    // Escalation `requires` the chosen element specialty, but the class
    // chain evaluates before the choice loop — the condition used to be
    // skipped forever and the power silently never appeared).
    ctx.resolvedChoiceIds = new Set();
    ctx.resolvedChoiceNames = new Set();
    // 0.8.322 (8zVoEiFapiFeUcCvJvof — Rod Expertise's +1 AC/Reflex): the equipped items' CATEGORY grants
    // (`WearingRod`, `WearingOffHandLightBlade`…) are what feats' `requires` read, and the items are evaluated
    // only after every entry — so the flags did not exist at the feat's turn and its statadds were skipped for
    // good. Seed them first; the item pass below re-adds the same names harmlessly.
    seedEquipmentCategoryGrants(ctx, selectedEquipmentList.value);
    // A race bonus-pick record (utils/raceBonusPicks.ts) only says WHICH taken
    // feat / trained skill fills the Human's bonus select — the feat pass and
    // the skill list apply them. Evaluating the feat here as a "choice" would
    // have taken it out of the feat pass (and off grantedIds).
    const selectedFeatIds = new Set(selectedFeatList.value.map(f => f.internalId).filter(Boolean));
    const activeChoiceEntries = Object.entries(resolvedChoices.value)
      .filter(([key]) => !inactiveRecipeChoice(key))
      .filter(([key, val]) => !isBonusPickRecord(key, val, selectedFeatIds));
    for (const [, chosen] of activeChoiceEntries) {
      if (typeof chosen !== 'string' || !chosen.startsWith('ID_')) continue;
      ctx.resolvedChoiceIds.add(chosen);
      const chosenName = nameMap.value[chosen];
      if (chosenName) ctx.resolvedChoiceNames.add(chosenName);
    }
    // 0.8.342 (a user's Hexblade): the TAKEN feats count as present before any entry is evaluated, like the choices
    // above. The class's features evaluate before the feat pass (step 8), so a feature gated on a feat was skipped for
    // good — the pact weapon's "+2 feat bonus … requires Rod Expertise & WearingRod & WearingPactBlade", its
    // Implement Focus and Superior Implement Training lines. Only feats whose entry is loaded: the ones step 8
    // evaluates and grants.
    for (const feat of selectedFeatList.value) {
      if (!feat.internalId || !featBundles.value.some(e => e.internalId === feat.internalId)) continue;
      ctx.resolvedChoiceIds.add(feat.internalId);
      if (feat.name) ctx.resolvedChoiceNames.add(feat.name);
    }
    // 0.8.351 (B-RULES3, 2rUtimNyqVmzBRgUIc8G): what a taken feat drops by name is gone before anything is
    // evaluated — Templar's Domain "You lose Healer's Lore", Born of Shadow's Immortal/Fey Origin. The drop used to be
    // recorded (context.droppedIds) and nothing removed the feature, so the sheet, the stamp and the seat kept it.
    // The dropped element never evaluates (its +Wis healing, its grants) and leaves grantedIds/grantedNames below.
    const featDrops = droppedElementIds(featBundles.value, selectedFeatList.value.map(f => f.internalId).filter(Boolean));
    for (const id of featDrops) {
      ctx.resolvedChoiceIds.delete(id);
      const nm = nameMap.value[id];
      if (nm) ctx.resolvedChoiceNames.delete(nm);
    }

    // Seed trained-skill flags BEFORE evaluation — same order-proofing as
    // the choice ids above. Skill Versatility's untrained-only gates read
    // "<Skill> Trained", and both training sources landed too late: the
    // user's skill picks never entered the interpreter at all, and a
    // class's own auto-training grant can evaluate after the feature that
    // checks it (a user's Bard: the +1 hit every skill). The granted
    // training entries re-add +5 on top of the seed — harmless, every
    // consumer treats the stat as a >0 flag.
    for (const s of trainedSkillNames.value) ctx.stats.set(`${s} Trained`, 5);
    for (const bundle of [classBundle.value, choiceBundles.value]) {
      for (const e of bundle) {
        for (const r of e.rules ?? []) {
          const gid = r.tag === 'grant' ? String(r.attrs?.name ?? '') : '';
          if (gid.startsWith('ID_INTERNAL_SKILL_TRAINING_')) {
            const nm = nameMap.value[gid];
            if (nm) ctx.stats.set(`${nm} Trained`, 5);
          }
        }
      }
    }

    // Build the entry resolver for grant name lookups
    const resolver: EntryResolver = buildEntryResolver(
      scaffolding.value,
      raceBundle.value,
      classBundle.value,
      choiceBundles.value,
      selectedRecipeProviders.value,
      selectedPowerGrantEntries.value,
      paragonPathBundle.value,
      epicDestinyBundle.value,
      themeBundle.value,
      backgroundBundle.value,
      deityBundle.value,
    );

    // Also populate grantedNames from the name map for all granted IDs
    const nameResolver = (id: string) => {
      // First try the entry resolver (has full entry data)
      const entry = resolver(id);
      if (entry) return entry;
      // Fall back to name map (just name, no rules)
      const name = nameMap.value[id];
      if (name) return { internalId: id, name, rules: [] };
      return null;
    };

    // Global set tracking ALL entries evaluated in this recompute() call.
    // Prevents re-evaluating entries when multiple bundles share scaffolding entries.
    const globalEvaluated = new Set<string>(featDrops);

    // All available entries across all loaded bundles (for grant chain resolution)
    const allAvailable = [
      ...scaffolding.value,
      ...raceBundle.value,
      ...classBundle.value,
      ...choiceBundles.value,
      ...selectedRecipeProviders.value,
      ...selectedPowerGrantEntries.value,
      ...paragonPathBundle.value,
      ...epicDestinyBundle.value,
      ...themeBundle.value,
      ...backgroundBundle.value,
      ...deityBundle.value,
      ...featBundles.value,
      ...bonusEntryBundles.value,
    ];
    liveChoiceSources = new Set(allAvailable.map(e => e.internalId));

    // 1. Evaluate the race entry + its grant chain
    if (raceBundle.value.length > 0) {
      const raceEntry = raceBundle.value.find(e => e.internalId === raceInternalId.value);
      if (raceEntry) {
        ctx.raceName = raceEntry.name;
        // Add the race's own ID to grantedIds so `requires="ID_FMP_RACE_X"` checks pass
        ctx.grantedIds.add(raceEntry.internalId);
        globalEvaluated.add(raceEntry.internalId);
        // Floating racial bonuses (house rule): measure the six ability
        // stats around the race evaluation and remove exactly what it
        // added — fixed racial bonuses vary by race (some grant chains
        // carry them), so measuring beats hardcoding. The race's OTHER
        // grants (skills, powers, traits) are untouched.
        const ABILITY_STAT_KEYS = ['Strength', 'Constitution', 'Dexterity', 'Intelligence', 'Wisdom', 'Charisma'];
        const beforeRace = floatingRacialBonuses.value
          ? ABILITY_STAT_KEYS.map(a => ctx.stats.get(a) ?? 0)
          : null;
        evaluateEntry(raceEntry, ctx, nameResolver);
        evaluateGrantChain(ctx, allAvailable, raceEntry.internalId, nameResolver, globalEvaluated);
        if (beforeRace) {
          ABILITY_STAT_KEYS.forEach((a, i) => {
            const delta = (ctx.stats.get(a) ?? 0) - beforeRace[i];
            if (delta !== 0) ctx.stats.set(a, (ctx.stats.get(a) ?? 0) - delta);
          });
        }
      }
    }

    // 2. Evaluate the class entry + its grant chain
    if (classBundle.value.length > 0) {
      const classEntry = classBundle.value.find(e => e.internalId === classInternalId.value);
      if (classEntry) {
        ctx.className = classEntry.name;
        // Add the class's own ID to grantedIds so `requires="ID_FMP_CLASS_X"` checks pass
        // (e.g., Channel Divinity's select rules require the class ID)
        ctx.grantedIds.add(classEntry.internalId);
        globalEvaluated.add(classEntry.internalId);
        evaluateEntry(classEntry, ctx, nameResolver);
        evaluateGrantChain(ctx, allAvailable, classEntry.internalId, nameResolver, globalEvaluated);
      }
    }


    // 2a-hybrid. Evaluate the two Hybrid Class halves, then apply the PHB3
    // p.135 armor-proficiency INTERSECTION (weapons stay combined) — BEFORE
    // the rest of the resolved choices. A Hybrid Talent selection that
    // legitimately re-grants armor (Barbarian Armored Agility → hide +
    // leather) evaluates in the choice loop below; when the intersection ran
    // after that loop it silently deleted those grants, so hide armor's
    // non-proficiency penalties (-2 attack rolls / Reflex) hit a proficient
    // character (tracker kae4rC3u8OToV7yqBeiK, 2026-08-03).
    if (classInternalId.value === 'ID_INTERNAL_CLASS_HYBRID') {
      const hybridIds: string[] = [];
      for (const [key, chosenId] of Object.entries(resolvedChoices.value)) {
        if (!key.startsWith('Hybrid Class:')) continue;
        if (typeof chosenId !== 'string' || !chosenId.startsWith('ID_')) continue;
        hybridIds.push(chosenId);
        if (globalEvaluated.has(chosenId)) continue;
        const entry = allAvailable.find(e => e.internalId === chosenId);
        if (!entry) continue;
        globalEvaluated.add(entry.internalId);
        evaluateEntry(entry, ctx, nameResolver);
        evaluateGrantChain(ctx, allAvailable, entry.internalId, nameResolver, globalEvaluated);
      }
      applyHybridArmorIntersection(
        ctx,
        hybridIds,
        (id) => allAvailable.find(e => e.internalId === id),
        (id) => nameResolver(id)?.name,
      );
    }

    // Pure selected recipe providers supply their source-bound choice before
    // chosen recipes run through the existing feature/grant-chain path.
    for (const provider of selectedRecipeProviders.value) {
      if (globalEvaluated.has(provider.internalId)) continue;
      globalEvaluated.add(provider.internalId);
      evaluateEntry(provider, ctx, nameResolver);
    }

    // Evaluate only the projected Power-grant edges from selected cards.
    // A separate visited set lets a legitimate recipe provider also carry a
    // child Power without allowing either path to run the other's rule set.
    const selectedPowerGrantEvaluated = new Set<string>();
    for (const root of selectedPowerGrantRoots.value) {
      if (selectedPowerGrantEvaluated.has(root.internalId)) continue;
      evaluateEntry(root, ctx, nameResolver);
      evaluateGrantChain(
        ctx,
        selectedPowerGrantEntries.value,
        root.internalId,
        nameResolver,
        selectedPowerGrantEvaluated,
      );
    }

    // 2b. Evaluate resolved choices (subclass features, pacts, domains, etc.)
    // Ability-affecting choices (racial +2, level-up increases) evaluate
    // FIRST, then ability bonuses fold into the scores, then everything
    // else — a choice entry's eager ABILITYMOD read (Dragon Magic's
    // Str-to-AC) otherwise snapshots pre-racial scores and runs low forever
    // (tracker kae4rC3u8OToV7yqBeiK). The marker entry applies the fold
    // between the two phases; applyAbilityBonuses is idempotent and runs
    // again later in the normal spots.
    const APPLY_ABILITIES_MARKER = '__apply_ability_bonuses__';
    const choiceEntryList = activeChoiceEntries;
    const isAbilityChoice = (k: string) =>
      k.startsWith('Race Ability Bonus:') || k.startsWith('Ability Increase');
    const orderedChoiceEntries: Array<[string, string]> = [
      ...choiceEntryList.filter(([k]) => isAbilityChoice(k)),
      [APPLY_ABILITIES_MARKER, ''],
      ...choiceEntryList.filter(([k]) => !isAbilityChoice(k)),
    ];
    for (const [key, chosenId] of orderedChoiceEntries) {
      if (key === APPLY_ABILITIES_MARKER) { applyAbilityBonuses(ctx); continue; }
      // Race Ability Bonus choices store ability names (e.g., "Strength"), not entry IDs.
      // Map to the scaffolding entry (ID_INTERNAL_RACE_ABILITY_BONUS_STRENGTH) for evaluation.
      if (key.startsWith('Race Ability Bonus:')) {
        // Floating racial bonuses replace the race's own "+2 X or Y"
        // choices — a resolved pick stays saved but contributes nothing
        // while the house rule is on.
        if (floatingRacialBonuses.value) continue;
        const entryId = `ID_INTERNAL_RACE_ABILITY_BONUS_${chosenId.toUpperCase()}`;
        if (!globalEvaluated.has(entryId)) {
          const entry = allAvailable.find(e => e.internalId === entryId);
          if (entry) {
            globalEvaluated.add(entryId);
            evaluateEntry(entry, ctx, nameResolver);
          }
        }
        continue;
      }

      // Level-up ability increase choices (levels 4/8/14/18/24/28) store ability keys.
      // chosenId is the short key (e.g., "Str") — map to full stat name ("Strength")
      // because applyAbilityBonuses reads stats by full name.
      if (key.startsWith('Ability Increase')) {
        // The grant level rides in the key ("Ability Increase (Level 8):…").
        // Lowering the character below it keeps the stored choice but stops
        // applying the +1 — the picker hid but the bonus stuck, so
        // level could never be moved down without corrupting the math.
        const grantLevel = parseInt(key.match(/\(Level (\d+)\)/)?.[1] ?? '0', 10);
        if (grantLevel > level.value) continue;
        const SHORT_TO_FULL: Record<string, string> = {
          Str: 'Strength', Con: 'Constitution', Dex: 'Dexterity',
          Int: 'Intelligence', Wis: 'Wisdom', Cha: 'Charisma',
        };
        const statName = SHORT_TO_FULL[chosenId] || chosenId;
        const current = ctx.stats.get(statName) || 0;
        ctx.stats.set(statName, current + 1);
        continue;
      }

      // Background skill benefit choices: "bonus" (+2) or "class" (add to class skills)
      if (key.startsWith('Background Skill:')) {
        // Orphaned pick (background since cleared/changed): contributes
        // nothing. setBackground prunes these; this guards saves written
        // before the prune existed (a user's stacked +2s).
        if (!backgroundName.value) continue;
        const skillName = key.replace('Background Skill:', '');
        if (chosenId === 'bonus') {
          // +2 bonus to skill checks
          const statKey = `${skillName} Misc`;
          const current = ctx.stats.get(statKey) || 0;
          ctx.stats.set(statKey, current + 2);
          // 0.8.340 (j6fIa9c3v0QoJYuyPOEa): the +2 is an UNTYPED bonus the book stacks with a racial one (a
          // Dragonborn's Intimidate). It sat in the raw stat alone, and `restackSkillMisc` — which rebuilds every skill's
          // Misc from the typed bonuses — wrote the racial +2 back over it. The typed list carries it now.
          const list = ctx.statBonuses.get(statKey) ?? [];
          list.push({ value: 2, type: 'untyped', source: `Background: ${backgroundName.value}`, conditional: null });
          ctx.statBonuses.set(statKey, list);
        }
        // "class" choice: handled by SkillsStep (adds to class skill list via grantedIds)
        continue;
      }

      // Orphaned Power picks: the select's SOURCE entry is in no live bundle
      // (race/path changed before the 0.8.151 cascade existed). The chosen
      // power's own bundle still loads at restore time (choice VALUES are
      // fetched), so without this check the pick evaluates and the granted
      // power haunts the sheet forever (a user's Drow: Cloud of Darkness
      // survived every race change). Live sources are always in a bundle —
      // selects only exist on evaluated entries.
      // 0.8.331: a Skill Training pick is the same — the feat (or class) that asked for it is gone, so the
      // skill it named is not trained by it (utils/orphanedChoices.ts; stripped on load and on save).
      if (key.startsWith('Power:') || key.startsWith('Skill Training:')) {
        const srcId = key.split(':')[1] ?? '';
        if (srcId.startsWith('ID_') && !allAvailable.some(e => e.internalId === srcId)) continue;
      }
      // 0.8.342 (jRJcBTQw0OEuql4HiEsh): a companion or familiar pick whose SOURCE feature is granted only
      // under a `requires` that no longer holds. The Sentinel's Animal Companion grants the Wolf Companion feature
      // "requires Druid of Spring" and the Bear "requires Druid of Summer"; each offers a one-creature pick. A player
      // who read Spring and Summer before choosing Druid of the Wastes kept both picks, and both creatures (with their
      // Animal Attack at-wills) joined the Living Zephyr — the features sit in the class bundle, so the
      // "source in no live bundle" test above cannot see it. The pick stays saved (choosing Spring again brings the
      // wolf back) but counts only while a grant of its source can apply: an ungated grant, or one whose requires
      // holds. A source nothing grants (a chosen feature, a feat, a theme's own select) is unaffected.
      if (key.startsWith('Companion:') || key.startsWith('Familiar:')) {
        const srcId = key.split(':')[1] ?? '';
        if (srcId.startsWith('ID_') && companionSourceGatedOff(srcId, allAvailable, ctx)) continue;
      }

      if (globalEvaluated.has(chosenId)) continue;
      const chosenEntry = allAvailable.find(e => e.internalId === chosenId);
      if (chosenEntry) {
        globalEvaluated.add(chosenEntry.internalId);
        // These hybrid benefits retain the printed virtue/vice benefit, not
        // the ordinary subclass's associated at-will. The source bundles
        // incorrectly copy that grant (tOrmVKyVWJ4x6JM2yfjk). Filter only the
        // offending node: another legitimate acquisition must remain intact.
        const hybridBenefitPower = classInternalId.value === 'ID_INTERNAL_CLASS_HYBRID'
          ? ({
              ID_CDJ_HYBRID_CAVALIER_VALOR: 'ID_FMP_POWER_13580',
              ID_CDJ_HYBRID_CAVALIER_SACRIFICE: 'ID_FMP_POWER_13575',
              ID_CDJ_TRAIT_PACKAGE_HYBRID_FURY: 'ID_FMP_POWER_13843',
              ID_CDJ_TRAIT_PACKAGE_HYBRID_DOMINATION: 'ID_FMP_POWER_13837',
            } as Record<string, string>)[chosenEntry.internalId]
          : undefined;
        // A background's benefit pick (a Character Builder save's "Silent
        // Hunter Benefit") adds only what the background element does not
        // already carry — see backgroundBenefitRules.
        const benefitOf = key.startsWith('Background Choice:')
          ? backgroundBundle.value.find(e => e.internalId === backgroundName.value) : undefined;
        const pickRules = benefitOf ? backgroundBenefitRules(chosenEntry.rules, benefitOf.rules) : chosenEntry.rules;
        evaluateEntry(hybridBenefitPower || pickRules !== chosenEntry.rules ? {
          ...chosenEntry,
          rules: pickRules.filter(node =>
            !(hybridBenefitPower && node.tag === 'grant' && node.attrs?.name === hybridBenefitPower)),
        } : chosenEntry, ctx, nameResolver);
        evaluateGrantChain(ctx, allAvailable, chosenEntry.internalId, nameResolver, globalEvaluated);
        // Familiar/Companion picks ARE the acquisition — register the chosen
        // creature itself as granted so the sheet has a display surface.
        // (Other choice types surface through their own steps/sections;
        // adding them here would double-display.)
        // Power selects resolved as inline choices (Dilettante's $$NOT_CLASS
        // pick, pact/bespoke picks) are the same shape: no slot carries them,
        // so granting the picked power is the only way it reaches the sheet
        // (Dilettante pick vanished after choosing).
        // CountsAsRace picks (Revenant's past life, Mul heritage): the
        // chosen ID_INTERNAL_COUNTSASRACE_* entry carries NO rules, so
        // evaluating it records nothing — the pick was saved but invisible
        // to feat eligibility (tracker ghE3kByV). Register it like
        // grant nodes do so grantedIds/names carry the counted-as race.
        if (key.startsWith('Familiar:') || key.startsWith('Companion:')
            || key.startsWith('CountsAsRace:')
            // Subrace sub-choice traits (Bozak's Dragonborn Fury/Arcane
            // Blood, Wood Elf's Sense Threat/Reactive Stealth): the pick
            // EVALUATED — the statadds landed — but the entry id never
            // registered, so the sheet's Racial Traits panel (grantedIds-
            // driven) omitted every chosen sub-trait (a user's list,
            // tracker f6abWNo3; probe-confirmed via hasGrant()=false with
            // rule data present).
            || (key.startsWith('Racial Trait:') && chosenEntry.internalId.includes('RACIAL_TRAIT'))
            // 0.8.358: a proficiency "of your choice" (Gritty Sergeant's and Noble Bred for War's weapon, Battle
            // Cleric Armaments, a path's Weapon Training). The chosen "Weapon Proficiency (Longsword)" element
            // has no rules — being held IS the proficiency, and the proficiency list is read off the held ids.
            // The pick was saved and gave nothing.
            || (key.startsWith('Proficiency:') && chosenEntry.internalId.includes('PROFICIENCY'))
            // 0.8.363 (H7cvmyZ4): a skill training "of your choice" answered where its entry is taken
            // (Binding Initiate's binder skill on the Feats step). The pick evaluated — "Religion Trained" landed and
            // the stamp read it — but every other reader of "which skills is this character trained in" (the sheet,
            // the Powers step's gates, the eligibility params, retrain, the summary, the export) reads the held
            // ID_INTERNAL_SKILL_TRAINING_* ids plus the Skills step's picks, so Religion stayed +4 on the sheet.
            || (key.startsWith('Skill Training:') && chosenEntry.internalId.startsWith('ID_INTERNAL_SKILL_TRAINING_'))
            || (key.startsWith('Power:') && chosenEntry.internalId.includes('_POWER_'))) {
          ctx.grantedIds.add(chosenEntry.internalId);
          ctx.grantedNames.add(chosenEntry.name);
        }
      }
    }

    // (Hybrid armor-proficiency intersection moved to 2a-hybrid, before the
    // resolved-choice loop — see the tracker note there.)

    // Apply racial/choice ability bonuses BEFORE level entries so that
    // defense ABILITYMOD() calls in Level 1 see correct ability scores.
    applyAbilityBonuses(ctx);

    // 3. Evaluate level entries (progression: feat slots, power slots, ability boosts)
    const levelEntries = scaffolding.value
      .filter(e => e.elementType === 'Level')
      .sort((a, b) => {
        const aNum = parseInt(a.name, 10);
        const bNum = parseInt(b.name, 10);
        return aNum - bNum;
      });

    for (const levelEntry of levelEntries) {
      const lvlNum = parseInt(levelEntry.name, 10);
      if (isNaN(lvlNum) || lvlNum > level.value) continue;
      // NOTE: Do NOT set ctx.level = lvlNum. Level entries use requires/Level attrs
      // to gate individual rules. ctx.level must stay at the character's actual level
      // so that +HALF-LEVEL and +LEVEL resolve correctly in the defense formula.
      globalEvaluated.add(levelEntry.internalId);
      evaluateEntry(levelEntry, ctx, nameResolver);
      evaluateGrantChain(ctx, allAvailable, levelEntry.internalId, nameResolver, globalEvaluated);
    }

    // 4. Evaluate theme (grants features + powers at levels 1/5/10)
    if (themeBundle.value.length > 0) {
      const themeEntry = themeBundle.value.find(e => e.internalId === themeName.value);
      if (themeEntry && !globalEvaluated.has(themeEntry.internalId)) {
        globalEvaluated.add(themeEntry.internalId);
        evaluateEntry(themeEntry, ctx, nameResolver);
        evaluateGrantChain(ctx, allAvailable, themeEntry.internalId, nameResolver, globalEvaluated);
      }
    }

    // 5. Evaluate background (grants associated skill entries)
    if (backgroundBundle.value.length > 0) {
      const bgEntry = backgroundBundle.value.find(e => e.internalId === backgroundName.value);
      if (bgEntry && !globalEvaluated.has(bgEntry.internalId)) {
        globalEvaluated.add(bgEntry.internalId);
        evaluateEntry(bgEntry, ctx, nameResolver);
        evaluateGrantChain(ctx, allAvailable, bgEntry.internalId, nameResolver, globalEvaluated);
      }
    }

    // Akanûl (Forgotten Realms Player's Guide) is another official
    // background whose CB raw element has no rule nodes. Its Benefit field
    // grants additive resistance to cold, fire, and thunder: 2/3/5 by tier,
    // explicitly increasing an existing resistance by the same amount. Keep
    // this source-specific compatibility beside background evaluation so a
    // normal choice background still runs only through its own bundle and
    // resolved benefit. A new context on every recompute prevents duplicates.
    // 0.8.358: the benefit lives on the background's "Akanûl Benefit" element, which is the recorded pick once
    // the character has been opened in the builder (attachBackgroundBenefit) — then the element's own rules
    // give the resistance and this stands aside. It stays for a save that does not carry the pick yet (the
    // headless seat derivation reads such a save as it is).
    const benefitElementApplied = !!resolvedChoices.value[BACKGROUND_BENEFIT_KEY]
      && allAvailable.some(e => e.internalId === resolvedChoices.value[BACKGROUND_BENEFIT_KEY]);
    if (backgroundName.value === 'ID_FMP_BACKGROUND_3' && !benefitElementApplied) {
      const amount = level.value >= 21 ? 5 : level.value >= 11 ? 3 : 2;
      for (const damageType of ['cold', 'fire', 'thunder']) {
        pushTypedStatBonus(ctx, `resist:${damageType}`, {
          value: amount,
          type: 'untyped',
          source: 'Akanûl',
        });
      }
    }

    // 5b. Evaluate deity (grants domains, channel divinity powers, etc.)
    if (deityBundle.value.length > 0) {
      // 0.8.361 (0ArVfL6O): the deities also worshipped are evaluated as the primary is. A deity element
      // grants its domains and nothing else, and a domain is what "must worship a deity of the X domain" and the
      // domain feats read — before, a second deity was a name only and its domains never reached the character.
      for (const id of [deityName.value, ...additionalDeityIds.value]) {
        const deityEntry = deityBundle.value.find(e => e.internalId === id);
        if (deityEntry && !globalEvaluated.has(deityEntry.internalId)) {
          globalEvaluated.add(deityEntry.internalId);
          evaluateEntry(deityEntry, ctx, nameResolver);
          evaluateGrantChain(ctx, allAvailable, deityEntry.internalId, nameResolver, globalEvaluated);
        }
      }
    }

    // 6. Evaluate paragon path (level 11+). The grantedIds DIFF around the
    // chain is the only reliable "what did the PATH give me" attribution —
    // the sheet's Paragon Path section reads it (payload restores assign
    // one shared bundle array to every bundle ref, so bundle membership
    // can't attribute; a user's bare-header report).
    paragonPathGrantedIds.value = new Set();
    if (paragonPathBundle.value.length > 0 && level.value >= 11) {
      const ppEntry = paragonPathBundle.value.find(e => e.internalId === paragonPathInternalId.value);
      if (ppEntry && !globalEvaluated.has(ppEntry.internalId)) {
        globalEvaluated.add(ppEntry.internalId);
        const before = new Set(ctx.grantedIds);
        evaluateEntry(ppEntry, ctx, nameResolver);
        evaluateGrantChain(ctx, allAvailable, ppEntry.internalId, nameResolver, globalEvaluated);
        paragonPathGrantedIds.value = new Set([...ctx.grantedIds].filter(id => !before.has(id)));
      }
    }

    // 7. Evaluate epic destiny (level 21+) — same attribution diff.
    epicDestinyGrantedIds.value = new Set();
    if (epicDestinyBundle.value.length > 0 && level.value >= 21) {
      const edEntry = epicDestinyBundle.value.find(e => e.internalId === epicDestinyInternalId.value);
      if (edEntry && !globalEvaluated.has(edEntry.internalId)) {
        globalEvaluated.add(edEntry.internalId);
        const before = new Set(ctx.grantedIds);
        evaluateEntry(edEntry, ctx, nameResolver);
        evaluateGrantChain(ctx, allAvailable, edEntry.internalId, nameResolver, globalEvaluated);
        epicDestinyGrantedIds.value = new Set([...ctx.grantedIds].filter(id => !before.has(id)));
      }
    }

    // 8. Evaluate selected feats. Their <select> rules emit pending selections
    // so the FeatsStep UI can render inline pickers (Bug #7); their grant /
    // statadd rules apply bonuses. Resolved choices for feat selections feed
    // back through the resolvedChoices loop above on subsequent recomputes.
    for (const feat of selectedFeatList.value) {
      if (!feat.internalId || globalEvaluated.has(feat.internalId)) continue;
      const featEntry = featBundles.value.find(e => e.internalId === feat.internalId);
      if (!featEntry) continue;
      ctx.grantedIds.add(feat.internalId);
      globalEvaluated.add(feat.internalId);
      // A feat whose pick is COMPUTED (Hybrid Talent's `$$HYBRID` Class
      // Feature select) absorbs the Class-Feature grants a homebrew overlay
      // appended to it: the picker offers them, so granting them here too
      // would hand the feature over whether or not it was chosen — and hide
      // the option behind the already-granted filter (Reddit).
      // Every other rule on the feat, and every other feat, is untouched.
      const featRules = rulesWithoutAbsorbedGrants(featEntry.rules, getOverlaysForId(feat.internalId));
      evaluateEntry(featRules === featEntry.rules ? featEntry : { ...featEntry, rules: featRules }, ctx, nameResolver);
      evaluateGrantChain(ctx, allAvailable, feat.internalId, nameResolver, globalEvaluated);
    }

    // 9. Evaluate Bonus Entries (Customize panel — "add any power, feat,
    // item, or feature, bypassing slot limits and prerequisites"). Granting
    // the id routes each entry through the SAME display path as
    // class-granted bonuses — the "(bonus)" chips, sheet power cards,
    // feature lists — and evaluating applies its grant/statadd rules. Until
    // v0.8.031 these were saved but never evaluated, so a bonus feat
    // changed nothing (Discord). `condition:` pseudo-entries are
    // handled by useEligibilityParams, not here.
    for (const be of bonusEntries.value) {
      if (be.id.startsWith('condition:')) continue;
      const beId = be.internalId || be.id;
      if (!beId || globalEvaluated.has(beId)) continue;
      ctx.grantedIds.add(beId);
      if (be.name && !be.name.startsWith('ID_')) ctx.grantedNames.add(be.name);
      globalEvaluated.add(beId);
      const beEntry = bonusEntryBundles.value.find(e => e.internalId === beId)
        ?? allAvailable.find(e => e.internalId === beId);
      if (!beEntry) continue; // bundle still loading — recompute re-runs on arrival
      evaluateEntry(beEntry, ctx, nameResolver);
      evaluateGrantChain(ctx, allAvailable, beId, nameResolver, globalEvaluated);
    }

    // 0.8.351 (B-RULES3): a taken feat's drop leaves the granted lists (a grant node may still have added the id — the
    // race's Fey Origin — though the element itself never evaluated). Its name goes only when no other granted element
    // carries the same name.
    for (const id of featDrops) {
      ctx.grantedIds.delete(id);
      ctx.droppedIds.add(id);
      const nm = nameMap.value[id] ?? nameResolver(id)?.name;
      if (nm && ![...ctx.grantedIds].some(g => g !== id && (nameMap.value[g] ?? '') === nm)) ctx.grantedNames.delete(nm);
    }

    // 0.8.351 (B-RULES2): the racial-trait stand-in dedupe (utils/racialTraitDedupe, g0PQWhLloDvEwLpOgKiU) is
    // gone. Its only possible target was ID_INTERNAL_RACIAL_TRAIT_ELADRIN_EDUCATION — the one stand-in whose rules are
    // nothing but selects and whose name another trait carries — and migration 075 (0.8.306) removed the grant: no
    // element in the compendium (local, table-wide) or the prod Eladrin bundle grants or offers it, so the pass
    // dropped nothing for anyone.

    // Apply custom bonuses from the Customize panel (DM rewards, boons, house
    // rules, missing effects). Route each through the SAME typed engine the
    // item-property effects use so it actually lands in the total:
    //  • defenses  → the typed statBonuses pool (correct same-type stacking)
    //  • attack/damage → the powerMath :attack / :damage conditional buckets
    //    (folds into every per-power card)
    //  • skills / init / speed / HP / surges / resist → the raw stats sum
    // The friendly picker label ('Fortitude', 'AC', 'Athletics', 'Attack') is
    // canonicalized to the real bucket first. Legacy saved bonuses that used
    // raw labels (which silently did nothing) start working via the same map.
    // Ghost template (Dragon 420 p.32, opt-in): its numeric bonuses ride the
    // SAME canonicalized route as manual custom bonuses so stacking rules
    // hold. Everything else (insubstantial, phasing, rejuvenation…) is rules
    // text on the sheet's Ghost card. Empty list when the template is off.
    const ghostBonuses: CustomBonus[] = characterTemplate.value?.id === 'ghost'
      ? [
          { stat: 'Stealth', value: 4, source: 'Ghostly Presence', type: 'racial' as BonusType },
          ...(characterTemplate.value.causeOfDeath === 'draining-touch'
            ? [{ stat: 'Resist necrotic', value: 10, source: 'Draining Touch' }]
            : []),
        ]
      : [];

    for (const cb of [...customBonuses.value, ...ghostBonuses]) {
      const stat = canonicalizeCustomBonusStat(cb.stat) ?? cb.stat;
      const type = (cb.type ?? 'untyped') as BonusType;
      if (isTypedEffectStat(stat)) {
        pushTypedStatBonus(ctx, stat, { value: cb.value, type, source: cb.source || 'Custom' });
      } else if (isCardFoldStat(stat)) {
        const target = stat === 'attack rolls' ? 'attack' : 'damage';
        const bucketKey = `:${target}`; // no scope → applies to all attacks/damage
        const arr = ctx.statBonuses.get(bucketKey) || [];
        arr.push({ value: cb.value, type, source: cb.source || 'Custom', conditional: null });
        ctx.statBonuses.set(bucketKey, arr);
      } else {
        ctx.stats.set(stat, (ctx.stats.get(stat) ?? 0) + cb.value);
      }
    }

    // Floating racial bonuses (house rule): the two +2s land here, after
    // the race's own ability contributions were removed at evaluation.
    // Same-ability twice is blocked in the UI; guarded here too.
    if (floatingRacialBonuses.value) {
      const { first, second } = floatingRacialBonuses.value;
      for (const a of first === second ? [first] : [first, second]) {
        if (a) ctx.stats.set(a, (ctx.stats.get(a) ?? 0) + 2);
      }
    }

    // Apply inherent bonuses (campaign option — DMG2 p.138 / Dark Sun).
    // Enhancement-TYPED so they take-the-higher against magic gear instead
    // of stacking, on the book's two tracks: attack/damage +1 at
    // 2/7/12/17/22/27, defenses +1 at 4/9/14/19/24/29. The old block wrote
    // raw stats under 'Fortitude'/'Reflex'/'Will' — names nothing reads
    // (defenses stack under '<Name> Defense') — and power cards never read
    // 'attack rolls' at all, so the checkbox visibly did nothing
    // (Reddit launch thread). The attack/damage
    // side reaches power cards via inherentWeaponEnhancement below.
    if (inherentBonuses.value) {
      const { attack: atk, defense: def } = inherentBonusesAt(level.value);
      // 0.8.345 (IZdJpQNqP3IjXe9gHflw): the worn suit's masterwork rung follows the defense track under
      // this option (rules/inherentBonuses.ts) — read by applyEquipmentBonuses below.
      ctx.inherentArmorEnhancement = def;
      if (atk > 0) {
        pushTypedStatBonus(ctx, 'attack rolls', { value: atk, type: 'enhancement', source: 'Inherent bonus' });
        pushTypedStatBonus(ctx, 'damage rolls', { value: atk, type: 'enhancement', source: 'Inherent bonus' });
      }
      if (def > 0) {
        for (const stat of ['AC', 'Fortitude Defense', 'Reflex Defense', 'Will Defense']) {
          pushTypedStatBonus(ctx, stat, { value: def, type: 'enhancement', source: 'Inherent bonus' });
        }
      }
    }

    // Build equipment state from selected items so wearing/not-wearing checks work.
    // Double weapons auto-populate the off-hand slot with their companion secondary-end
    // entry — no separate handling needed downstream.
    buildEquipmentState(ctx, selectedEquipmentList.value);
    // 0.8.349: the proficiencies added by hand count for the non-proficiency rules (armor -2, shield bonus, Defensive).
    ctx.extraProficiencyNames = customProficiencies.value.filter(Boolean);

    // Apply equipment-derived stat bonuses (armor AC, neck save bonuses, enhancement bonuses).
    // Uses XML-derived fields stored on the equipped items.
    applyEquipmentBonuses(ctx, (bonus, item, slot) => {
      beastDefenseOrigins.set(bonus, { itemId: item.internalId, disposition: equipmentDisposition(slot) });
    });

    // Evaluate the safe subset (grant + textstring) of each equipped item's rule
    // nodes. This fires category grants like WearingOffHandLightBlade that
    // feats' `requires` checks read — without this, Light Blade Expertise's
    // off-hand attack bonus and Off-Hand Axe's damage bonus silently fail.
    // Runs AFTER buildEquipmentState so double-weapon secondary-ends are in place.
    let itemBonusSnapshot = new Set<object>();
    evaluateAllEquippedItems(ctx, {
      before: () => { itemBonusSnapshot = bonusObjects(ctx); },
      after: (item, slot) => {
        tagAddedBonuses(ctx, itemBonusSnapshot, { itemId: item.internalId, disposition: equipmentDisposition(slot) });
      },
    });

    // Fallback synthesis for double weapons: FMP's Double Flail and Double Scimitar
    // have no grant rules in the source XML (data bug), and homebrew doubles may
    // skip them entirely. synthesizeDoubleWeaponGrants adds `WearingOffHand<Group>`
    // grants based on the primary's weapon groups so feats that check for an off-hand
    // of a given group still fire.
    if (ctx.equipment.mainHand?.isDoubleWeapon) {
      synthesizeDoubleWeaponGrants(ctx, ctx.equipment.mainHand);
    }

    // Resolve weapliments: mark weapons that double as implements based on
    // _ImplementEquiv, _ImplementAsClass, etc. modify nodes accumulated above.
    resolveWeapliments(ctx);

    // Apply active item set benefits. Benefits whose piece-count threshold is
    // met run through the standard evaluator, so their statadd rules land in
    // the same bonus pool as everything else. Data comes from
    // itemSetsData (fetched asynchronously when equipment changes).
    const equippedIds = setPieceIds(selectedEquipmentList.value);
    const activeSets = computeActiveItemSets(equippedIds, itemSetsData.value);
    applyActiveItemSets(ctx, activeSets);

    // Item Property effects: always-on / equip-conditional / manual stat
    // bonuses parsed from an item's Property text (or hand-added), each
    // gated by its own toggle. Session mode can override a toggle live via
    // sessionEffectOverrides (bridged from liveState) without touching the
    // saved character. Numeric effects only; note-only stats (attack/damage/
    // saves) surface as reminders in useSheetData, not here.
    for (const item of selectedEquipmentList.value) {
      // 0.8.341: a boon or wondrous item is on while carried (isAlwaysActiveItemKind); every other unslotted row is inert.
      if (!item.equippedSlot && !isAlwaysActiveItemKind(item.magicItemType)) continue;
      // Base item effects + attached-enchantment effects run through the
      // same toggle/condition machinery (keys stay distinct: ench effects
      // key on the enchantment's id).
      const effectSets = [
        ...(item.propertyEffects ? [{ ownerId: item.id, ownerName: item.name, fx: item.propertyEffects }] : []),
        ...(item.enchantment?.propertyEffects
          ? [{ ownerId: item.enchantment.id, ownerName: composeItemDisplayName(item.name, item.enchantment.name), fx: item.enchantment.propertyEffects }]
          : []),
      ];
      for (const set of effectSets) for (const fx of set.fx) {
        const key = `${set.ownerId}:${fx.id}`;
        const enabled = sessionEffectOverrides.value[key] ?? fx.enabled;
        if (!enabled) continue;
        if (fx.equipCondition && !equipConditionMet(fx.equipCondition, item, ctx)) continue;
        if (isNumericEffectStat(fx.stat)) {
          // Defenses (typed) / skills / init / speed / resist (raw stats sum).
          if (isTypedEffectStat(fx.stat)) {
            const before = bonusObjects(ctx);
            pushTypedStatBonus(ctx, fx.stat, { value: fx.value, type: fx.type as any, source: set.ownerName });
            tagAddedBonuses(ctx, before, {
              itemId: set.ownerId,
              disposition: ctx.equipment.shield?.internalId === item.internalId
                ? 'shield'
                : /^(?:mainhand|main hand|offhand|off hand|weapon)$/i.test(item.equippedSlot ?? '')
                  ? 'held'
                  : 'retained',
            });
          } else {
            ctx.stats.set(fx.stat, (ctx.stats.get(fx.stat) ?? 0) + fx.value);
          }
        } else if (isCardFoldStat(fx.stat)) {
          // Attack/damage: fold into the powerMath conditional buckets so
          // the per-power computed cards include them. Conditional chips
          // ("with arcane charm or sleep attack powers") default OFF — but
          // once the player flips the toggle, that IS the statement that
          // the condition holds right now, so the fold happens. The old
          // reminder-only skip made the Staff of Sleep and Charm toggle a
          // no-op (round 4).
          const target = fx.stat === 'attack rolls' ? 'attack' : 'damage';
          // Weapon-group qualifiers ride the bucket key so powerMath gates
          // per power: Bracers of Archery's +2 lands on bow ranged attacks
          // and nowhere else. Groups are OR alternatives → one bucket per
          // group (comma tokens are AND); the same-source dedup in
          // collectConditionalBonuses keeps a two-group weapon from
          // double-dipping.
          const scopeTok = fx.scope ? `${fx.scope},` : '';
          const keys = fx.groups?.length
            ? fx.groups.map(g => `${scopeTok}${g} group:${target}`)
            : [`${fx.scope ?? ''}:${target}`];
          for (const bucketKey of keys) {
            const arr = ctx.statBonuses.get(bucketKey) || [];
            arr.push({ value: fx.value, type: fx.type as any, source: set.ownerName, conditional: null });
            ctx.statBonuses.set(bucketKey, arr);
          }
        }
        // else: saving throws / opportunity attacks / surge value — no number
        // to fold into; surfaced as reminder chips on the sheet.
      }
    }

    // Re-check wearing/not-wearing conditions on stat bonuses that were
    // accumulated during the first pass (before equipment was set up).
    // Removes bonuses whose wearing conditions no longer pass — e.g.,
    // Swordmage Warding AC bonus when no blade is equipped.
    revalidateWearingConditions(ctx);

    // Fold ability statadds gathered SINCE the early apply (racial-choice
    // +2s, item ability bonuses) into ctx.abilities and refresh the
    // "<Ability> modifier" stats BEFORE deferred refs re-read them —
    // Elemental Empowerment's "+Strength modifier" on a user's Genasi
    // resolved against pre-choice Str 24 (+7) instead of 26 (+8).
    // Idempotent: resets from the base snapshot taken at the first call.
    applyAbilityBonuses(ctx);

    // Re-resolve stat-ref-valued bonuses whose eager snapshot went stale
    // (tier-scaling defense feats: Great Fortitude/Iron Will/Lightning
    // Reflexes put their Paragon/Epic +1s AFTER the defense reference).
    resolveDeferredStatRefs(ctx);

    // Re-stack skill Misc raw slots from the typed pool so same-type skill
    // bonuses take-highest instead of summing (two "+N item to skill" items).
    restackSkillMisc(ctx);

    // 0.8.360: resistances to one damage type do not add — the highest source, plus the rows printed as an
    // increase (interpreter/resistStacking.ts).
    restackResistances(ctx);

    // Apply all accumulated ability score modifiers.
    applyAbilityBonuses(ctx);

    // Rewrite defense/Initiative ability components from FINAL scores —
    // the Level-1 eager ABILITYMOD reads miss the 11/21 +1-alls and every
    // later ability source (tracker m0E7kju47FFxet8uZkc6). Must follow the
    // final applyAbilityBonuses above.
    refreshAbilityModBonuses(ctx);

    // FREEBEE:<id> statadds are CB's "you start owning this" idiom — the
    // class grant packs use it for starting rituals (the Artificer's four,
    // Druid's Animal Messenger, Invoker's Hand of Fate) and the ritual book.
    // Surface them as granted ids so the sheet and Rituals step list them
    // instead of silently eating them (tracker 8QgS5o51).
    const freebieIds: string[] = [];
    for (const [stat, v] of ctx.stats) {
      if (typeof v === 'number' && v > 0 && stat.startsWith('FREEBEE:ID_')) {
        ctx.grantedIds.add(stat.slice('FREEBEE:'.length));
        freebieIds.push(stat.slice('FREEBEE:'.length));
      }
    }

    context.value = ctx;
    triggerRef(context);
    // 0.8.339 (jpQeTzTO): a FREEBEE that is a WEAPON — the Hexblade's pact weapon (the class's Pact Weapon
    // feature says FREEBEE:ID_WOG_HEXBLADE_TRAIT_WEAPON_1_ITEM) — joins the inventory once, as the item names it.
    void ensureGrantedEquipment(freebieIds);

    // Autosave to localStorage for crash recovery
    autosave();
  }

  // ── Autosave (crash recovery) ──────────────────────────
  const AUTOSAVE_KEY = 'heroic4e_v3_autosave';
  let autosaveTimer: ReturnType<typeof setTimeout> | null = null;

  function autosave() {
    if (runtime?.headless) return;
    // Read-only viewing (someone else's character): never let it become
    // this browser's draft — it would replace the viewer's own work.
    if (viewingReadOnly.value) return;
    // Debounce: don't save on every keystroke
    if (autosaveTimer) clearTimeout(autosaveTimer);
    autosaveTimer = setTimeout(() => {
      try {
        const payload = serializePayload();
        payload.characterName = characterName.value;
        // The cloud doc this draft belongs to. serializePayload deliberately
        // has no id (file exports must stay portable), but the AUTOSAVE is
        // this browser's crash copy of a specific character — without the
        // id, restoring a draft and hitting Save CREATED a new character
        // every session ("each time I save a character, it
        // creates a duplicate in my characters tab").
        (payload as Record<string, unknown>)._charId = charId.value;
        // The draft's local id, so a restored draft finds what was filed under it (see draftId).
        (payload as Record<string, unknown>)._draftId = draftId.value;
        localStorage.setItem(AUTOSAVE_KEY, JSON.stringify(payload));
      } catch { /* localStorage full or unavailable */ }
    }, 1000);
  }

  function clearAutosave() {
    localStorage.removeItem(AUTOSAVE_KEY);
  }

  function getAutosave(): Record<string, any> | null {
    try {
      const raw = localStorage.getItem(AUTOSAVE_KEY);
      if (!raw) return null;
      const data = JSON.parse(raw);
      // Only restore if it has meaningful data (a class or race selected)
      if (data.version === 3 && (data.raceInternalId || data.classInternalId)) return data;
      return null;
    } catch { return null; }
  }

  // ── Computed Properties (derived from context) ────────────

  /** Hit Points at level 1 base (from class statadd _LEVEL-ONE-HPS). */
  const hpBase = computed(() => getStat(context.value, '_LEVEL-ONE-HPS'));

  /** HP gained per level (from class statadd _PER-LEVEL-HPS). */
  const hpPerLevel = computed(() => getStat(context.value, '_PER-LEVEL-HPS'));

  /** Auspicious Birth (Dragon 366 / Scales of War) and Born Under a Bad
   *  Sign (same AP, ID 71): starting HP uses your HIGHEST ability score
   *  instead of Constitution. The CB data for BOTH backgrounds carries NO
   *  rules — the old builder special-cased them in code, so we must too
   *  (Discord; Reddit). Surges stay Con-based. */
  const hasAuspiciousBirth = computed(() =>
    backgroundName.value === 'ID_FMP_BACKGROUND_54'
    || backgroundName.value === 'ID_FMP_BACKGROUND_71');

  /** 0.8.358 — the ability scores a background's printed benefit lets the starting hit points count in place
   *  of Constitution, read from the benefit element that is the character's recorded pick: the Character
   *  Builder writes them as "Hit Points" bonuses of type "Level 1", beside the Level-1 rule's own
   *  "+Constitution" — one type, so the highest counts. Impiltur names Wisdom, Thay Intelligence (neither was
   *  applied before), Auspicious Birth and Born Under a Bad Sign the other five. Read from the RULE and not
   *  from the bonus the evaluation leaves behind: that one holds the score as it stood when the pick was
   *  evaluated, before the level's ability increases. */
  const startingHpAbilities = computed((): string[] => {
    const id = resolvedChoices.value[BACKGROUND_BENEFIT_KEY];
    if (!id) return [];
    const element = backgroundBundle.value.find(e => e.internalId === id) ?? choiceBundles.value.find(e => e.internalId === id);
    const KEYS: Record<string, string> = { strength: 'Str', constitution: 'Con', dexterity: 'Dex', intelligence: 'Int', wisdom: 'Wis', charisma: 'Cha' };
    return (element?.rules ?? [])
      .filter(n => n.tag === 'statadd' && n.attrs?.name === 'Hit Points' && String(n.attrs?.type ?? '').trim().toLowerCase() === 'level 1')
      .map(n => KEYS[String(n.attrs?.value ?? '').replace(/^\+/, '').trim().toLowerCase()])
      .filter((k): k is string => !!k);
  });

  /** Max HP, as NAMED PARTS. The breakdown lane's grammar (BonusTerm in
   *  shared/rules/statBreakdown.ts) is satisfied structurally; nothing is
   *  imported across the lane boundary. `hp` below is the SUM of this list,
   *  so a hover can never disagree with the number it explains.
   *
   *  The addends are the ones this store has always used: class base at 1st,
   *  the Constitution score (or the highest score, for the two backgrounds
   *  that say so), the per-level share, every non-scaffolding pool entry on
   *  'Hit Points' (Toughness and kin — they land ONLY in the interpreter's
   *  pool, and this formula re-derives the scaffolding parts against the
   *  FINAL Con, which is why it cannot just read the eagerly-summed stat;
   *  scaffolding entries come from Level entries whose source is the entry
   *  NAME — "1", "12", "1 (Level 1)" — so everything non-numeric is a real
   *  extra), the additive 'Hit Points Misc' bucket, and last the Ghost
   *  template's halving (Dragon 420 p.32, opt-in). */
  const hpParts = computed((): StatPart[] => {
    const abilities = context.value.abilities;
    // The score the starting hit points count: Constitution, or the best of the scores a background's printed
    // benefit names in its place (startingHpAbilities), or — for a save that does not carry that pick yet — the
    // highest score for the two backgrounds that say so.
    const allowed = hasAuspiciousBirth.value ? Object.keys(abilities) : ['Con', ...startingHpAbilities.value];
    const best = (Object.entries(abilities) as Array<[string, number]>)
      .filter(([k]) => allowed.includes(k))
      .reduce((top, pair) => (pair[1] > top[1] ? pair : top), ['Con', abilities.Con] as [string, number]);
    return hitPointParts({
      className: classDisplayName.value,
      base: hpBase.value,
      perLevel: hpPerLevel.value,
      level: level.value,
      conScore: best[1],
      highestInsteadOfCon: best[0] !== 'Con'
        ? { ability: best[0], background: nameMap.value[backgroundName.value] ?? 'your background' } : null,
      misc: getStat(context.value, 'Hit Points Misc'),
      // A "(Level 1)" entry is one of those named scores, written beside the scaffolding's own Constitution one:
      // it is the score counted above, never something more on top of it.
      extras: (context.value.statBonuses.get('Hit Points') ?? [])
        .filter(b => !/^\d+( \(.*\))?$/.test(b.source) && !/\(Level 1\)$/.test(b.source) && !isNarrativeConditional(b.conditional))
        .map(b => ({ value: b.value, type: b.type, source: b.source })),
      ghost: isGhost.value,
    });
  });

  /** Total HP at current level. Uses context abilities (includes racial bonuses). */
  const hp = computed(() => sumParts(hpParts.value));

  /** Healing surge base count (from class statadd Healing Surges). */
  const surgeBase = computed(() => getStat(context.value, 'Healing Surges'));

  /** Total healing surges. The Con modifier comes from the DATA — CB's
   *  Level-1 scaffolding writes "Healing Surges +ABILITYMOD(Constitution)"
   *  (a deferred ability-mod statadd that finalize resolves against the
   *  FINAL Con). The old manual `+ conMod` here double-counted Con on the
   *  live path, where context abilities already carry the final score by
   *  compute time: Balin (Cleric 8, Con 13, Durable) showed 11 for a
   *  CB-true 10; a hybrid F|C Con 16 showed 14 for a CB-true 11. Harness
   *  and replay paths were always single-counted (their context Con is
   *  still base at this point), which is why golden and parity never
   *  caught it (persona audit, 2026-08-08). */
  const surgeParts = computed((): StatPart[] => healingSurgeParts({
    className: classDisplayName.value,
    surgeBase: surgeBase.value,
    // The scaffolding writes Con as a deferred ability-mod statadd resolved
    // against the FINAL score, so when the pool agrees with the stat it
    // already names the class share and the Constitution share apart. When it
    // does not, one term carries the whole number rather than a split that
    // could drift from it.
    pool: (context.value.statBonuses.get('Healing Surges') ?? [])
      .filter(b => !isNarrativeConditional(b.conditional))
      .map(b => ({ value: b.value, type: b.type, source: b.source })),
    // Ghost template (Dragon 420 p.32): "Your number of healing surges
    // becomes 2." Fixed, not a modifier.
    ghost: isGhost.value,
  }));

  const surges = computed(() => sumParts(surgeParts.value));

  /** Surge value (quarter of max HP). */
  // Base surge value plus 'Healing Surge Value' bonuses — Dwarven
  // Durability's +Con mod and 49 other rules wrote a stat NOTHING read
  // (quality-sweep 2026-08-02). Typed stacking; prose-conditional entries
  // (stance-gated) stay out of the fold like everywhere else.
  const surgeValue = computed(() =>
    Math.floor(hp.value / 4) + getStackedStat(context.value, 'Healing Surge Value'));

  /** "half your maximum hit points (29)" — the whole of the bloodied rule. */
  const bloodiedCaption = computed(() => bloodiedCaptionFor(hp.value));

  /** "a quarter of your maximum hit points (29), +2 from Dwarven Durability". */
  const surgeValueCaption = computed(() => {
    const extra = getStackedStat(context.value, 'Healing Surge Value');
    const sources = (context.value.statBonuses.get('Healing Surge Value') ?? []).map(b => b.source);
    return surgeValueCaptionFor(hp.value, extra, sources);
  });

  /** Speed (from race statadd Speed). */
  const speed = computed(() => getStat(context.value, 'Speed'));

  /** Computed defenses with proper typed bonus stacking (ability takes higher). */
  const defenses = computed(() => computeDefenses(context.value));

  /** Size (from race textstring Size). */
  const size = computed(() => context.value.textProperties.get('Size') || 'Medium');

  /** 0.8.318: the die an empty hand rolls — 1d4, 1d6 for a Large character, or the die a feature sets for "Unarmed
   *  attack" (Bladed Fists, the Elemental Initiate). Stamped for the readers that run no interpreter (the delve seat,
   *  the table's power bar); utils/unarmedAttack.ts. */
  const unarmedAttackDie = computed(() => unarmedDie(context.value.modifications, size.value));

  /** Known languages: race-granted ("Common, Dwarven") + resolved Language
   *  picks (race bonus choice, Linguist, backgrounds/themes). Choice
   *  phrases in the race text ("choice of one other") are dropped — the
   *  resolved pick supplies the actual language. */
  const languages = computed(() => {
    const out: string[] = [];
    const addFromText = (text: string) => {
      for (const tok of text.split(/,\s*/)) {
        const t = tok.trim();
        // "either Dwarven or Giant" is a CHOICE phrase, not a language —
        // Goliath's sheet listed it verbatim next to the real pick
        // (tracker XLTFalF9).
        if (!t || /choice|choose|plus|one other|any\b|either|\bor\b/i.test(t)) continue;
        if (!out.includes(t)) out.push(t);
      }
    };
    addFromText(raceLanguagesText.value);
    // Homebrew races have no compendium race-info row (hydrateRaceInfo bails
    // on homebrew ids), so their Languages field reaches the character only
    // as the synthesized `textstring Languages` node. Nothing read it and
    // every homebrew race's sheet showed no languages at all — including
    // ones the compendium has never heard of ("Quillfolk"), which is exactly
    // what the field is for. (A user's races pack.)
    addFromText(context.value.textProperties?.get('Languages') ?? '');
    // Fixed language grants are already evaluated by the interpreter;
    // they do not create a Language choice (for example Earthforger).
    for (const entry of context.value.appliedEntries) {
      for (const effect of entry.effects) {
        if (effect.type !== 'grant' || effect.targetType !== 'Language') continue;
        const name = nameMap.value[effect.targetId];
        if (name && !out.includes(name)) out.push(name);
      }
    }
    for (const [key, chosen] of Object.entries(resolvedChoices.value)) {
      if (!key.startsWith('Language')) continue;
      const name = nameMap.value[chosen] ?? null;
      if (name && !out.includes(name)) out.push(name);
    }
    return out;
  });

  async function hydrateRaceInfo(id: string | null) {
    if (!id || isHomebrewId(id)) { raceLanguagesText.value = ''; raceSpeedNote.value = ''; return; }
    try {
      const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
      const res = await fetch(`${BASE}/api/builder/race-info/${id}`);
      const info = res.ok ? await res.json() : null;
      raceLanguagesText.value = info?.languages ?? '';
      // Some Speed fields self-parenthesize ("(swamp walk)") — strip the
      // outer pair; the display adds its own ("6 ((swamp walk))" gate nit).
      raceSpeedNote.value = (info?.speedNote ?? '').replace(/^\((.*)\)$/, '$1');
    } catch { raceLanguagesText.value = ''; raceSpeedNote.value = ''; }
  }
  watch(raceInternalId, id => background('race information', hydrateRaceInfo(id)), { immediate: true });

  /** Power selections (from Level entry select Power nodes), plus any
   *  house-ruled bonus slots from the Customize panel. */
  const powerSlots = computed(() => {
    const slots = getPowerSelectionsFromContext(context.value);
    for (const [usage, n] of Object.entries(bonusPowerSlots.value)) {
      for (let i = 0; i < (n || 0); i++) {
        slots.push({ usage, slotLevel: 1, source: 'House Rule' });
      }
    }
    return slots;
  });

  /** selectedPowerMap restricted to slots that EXIST at the current
   *  level/class. De-leveling can strand picks in slots that are gone
   *  (`Encounter:2` on a level-5 character); they stay in the raw map so
   *  re-leveling restores them, but the sheet, share card, and exports must
   *  only see live slots — otherwise a level-5 character shows/export a
   *  level-7 power. */
  const activePowerSelections = computed<Record<string, { id: string; internalId: string; name: string; className?: string }>>(() => {
    const counts: Record<string, number> = {};
    for (const s of powerSlots.value) counts[s.usage] = (counts[s.usage] ?? 0) + 1;
    const out: Record<string, { id: string; internalId: string; name: string; className?: string }> = {};
    for (const [k, v] of Object.entries(selectedPowerMap.value)) {
      const i = k.lastIndexOf(':');
      const idx = Number(k.slice(i + 1));
      // Keep EVERY finite-indexed pick — overflow beyond the live slot
      // count renders as an extra (visible-but-flagged beats invisible;
      // the old drop made orphaned picks disappear from every surface
      // while still blocking the picker).
      if (Number.isFinite(idx)) out[k] = v;
    }
    void counts;
    // 0.8.362 (8eih2tH0): a multiclass power taken in place of a granted power is one of the character's picks
    // ("Encounter:swap-<replaced id>"); the granted power it replaced leaves `grantedIds`.
    Object.assign(out, grantedSwapSelections(appliedGrantedPowerSwaps.value));
    return out;
  });

  /** Feat slot count (from Level entry select Feat nodes). */
  const featSlotCount = computed(() => {
    // Arcane multiclass feats grant Ritual Caster as a BONUS feat (PHB
    // multiclass text); our data grants the Ritual Casting FEATURE
    // instead, so a manually-taken Ritual Caster consumed a real slot
    // and a CB-legal build flashed red 8/7. When the
    // feature is granted, a selected Ritual Caster feat rides free.
    const rcFree = context.value.grantedIds?.has('ID_FMP_CLASS_FEATURE_683')
      && selectedFeatList.value.some(f => f.name === 'Ritual Caster') ? 1 : 0;
    return getFeatSlotCountFromContext(context.value) + (bonusFeatSlots.value || 0) + rcFree + restrictedFeatSlotList.value.length;
  });

  /** 0.8.362 (OK0qE0hH): extra feats of a restricted kind — Traveler's Harlequin's Master of Many Paths
   *  ("one additional feat, which must be a class-specific multiclass feat"), Multiclass Mastery, the Radiant Fist's
   *  divinity feat (utils/restrictedFeatSlots). */
  const restrictedFeatSlotList = computed(() => restrictedFeatSlots(context.value.pendingSelections, level.value));

  /** Individual feat slots with the level they were granted at. */
  const featSlots = computed(() => {
    const slots: Array<{ slotLevel: number; sourceEntryId: string; sourceEntryName: string; restriction?: string }> = getFeatSlotsFromContext(context.value);
    for (const r of restrictedFeatSlotList.value) slots.push(r);
    for (let i = 0; i < (bonusFeatSlots.value || 0); i++) {
      // 0.8.337 (PdIDfjiejft1GZiwPwKU): a bonus slot the house rule grants is granted NOW — judged at the character's
      // level, not level 1 (Arcane Admixture's "11th level" refused a level-14 mage). Regular slots keep the level they came at.
      slots.push({ slotLevel: level.value, sourceEntryId: 'HOUSE_RULE', sourceEntryName: 'House Rule' });
    }
    return slots;
  });

  /** Active item sets computed from equipped items + loaded set data.
   *  Drives the "Item Sets" UI panel and feeds applyActiveItemSets in recompute(). */
  const activeItemSets = computed<ActiveItemSet[]>(() => {
    const ids = setPieceIds(selectedEquipmentList.value);
    return computeActiveItemSets(ids, itemSetsData.value);
  });

  /** Display/toggle view of every equipped item's Property effects, with
   *  effective state resolved (session override ?? builder toggle) and the
   *  equipCondition evaluated. Shared by the builder chips + the sheet. */
  const equippedItemEffects = computed(() => {
    const overrides = sessionEffectOverrides.value;
    const list = selectedEquipmentList.value;
    const hasShield = list.some(e => e.equippedSlot === 'shield');
    const hasDual = list.some(e => e.equippedSlot === 'mainHand') && list.some(e => e.equippedSlot === 'offHand');
    return list
      .filter(e => (e.equippedSlot || isAlwaysActiveItemKind(e.magicItemType))
        && ((e.propertyEffects && e.propertyEffects.length > 0)
          || (e.enchantment?.propertyEffects && e.enchantment.propertyEffects.length > 0)))
      .map(item => ({
        itemId: item.id,
        itemName: composeItemDisplayName(item.name, item.enchantment?.name),
        // Base effects key on the item id, enchantment effects on the
        // enchantment id — matching recompute's session-override keys.
        effects: [
          ...(item.propertyEffects ?? []).map(fx => ({ fx, ownerId: item.id })),
          ...(item.enchantment?.propertyEffects ?? []).map(fx => ({ fx, ownerId: item.enchantment!.id })),
        ].map(({ fx, ownerId }) => {
          const key = `${ownerId}:${fx.id}`;
          const effectiveEnabled = overrides[key] ?? fx.enabled;
          const condMet = !fx.equipCondition
            || (fx.equipCondition === 'offHand' ? item.equippedSlot === 'offHand'
              : fx.equipCondition === 'mainHand' ? item.equippedSlot === 'mainHand'
              : fx.equipCondition === 'shield' ? hasShield
              : fx.equipCondition === 'dual-wielding' ? hasDual : false);
          const active = effectiveEnabled && condMet;
          // "applied" = folded into a computed number (a sheet stat, or a
          // per-power card for attack/damage) whenever the toggle is on —
          // enabling a conditional chip IS asserting its condition holds.
          // "reminder" = active but nothing to fold into (saves, opportunity).
          const applied = active && (isNumericEffectStat(fx.stat) || isCardFoldStat(fx.stat));
          return {
            ...fx, key, effectiveEnabled,
            active,
            conditionMet: condMet,
            applied,
            reminder: active && !applied,
            numeric: isNumericEffectStat(fx.stat),
            chip: `${fx.value >= 0 ? '+' : ''}${fx.value} ${effectStatLabel(fx.stat)}`,
          };
        }),
      }));
  });

  /** Self-heal: equipment rows saved WITHOUT an id (pre-v0.6.127 .dnd4e
   *  imports stored name-only gear) re-resolve from the API in the
   *  background, so owned items become equippable and enchantment-aware
   *  without the user re-importing (data fixes reach saves on their own).
   *  Tier-suffix fallback matches the importer's. Persists on next save. */
  /** Re-run stored parsed property chips through the CURRENT parser. Saves
   *  persist propertyEffects at equip time, so parser fixes never reached
   *  old characters — a user's Ioun Stone of Intellect kept its pre-fix
   *  "+5 attack" chip (and folded the +5 into the wrong roll) long after
   *  the head-noun fix shipped. Each chip's label is the sentence it was
   *  parsed from; identity and the user's toggle survive the reparse. */
  function reparseStoredPropertyEffects(): void {
    let changed = false;
    /** Heal a whole effect LIST: re-parse each distinct sentence label and
     *  reconcile against the stored chips — update matches in place (id +
     *  toggle survive), APPEND effects the old parser missed ("your
     *  Fortitude" was dropped from Defensive Staff, so saved staves had
     *  only Ref/Will chips — round 4), and drop parsed chips whose
     *  stat no longer parses at all (the old parse was wrong). Manual
     *  chips are never touched. */
    const healList = (list: StoredPropertyEffect[], rawRules: unknown, enhancement?: number | null): StoredPropertyEffect[] => {
      const out: StoredPropertyEffect[] = [];
      const handledLabels = new Set<string>();
      for (const fx of list) {
        if (fx.origin !== 'parsed' || !fx.label) { out.push(fx); continue; }
        if (handledLabels.has(fx.label)) continue; // whole group handled on first sight
        handledLabels.add(fx.label);
        const group = list.filter(g => g.origin === 'parsed' && g.label === fx.label);
        const reparsed = buildPropertyEffects(fx.label, { rawRules, enhancement });
        if (reparsed.length === 0) { out.push(...group); continue; } // parser regressed — keep as-is
        const usedOld = new Set<StoredPropertyEffect>();
        for (const re of reparsed) {
          const match = group.find(g => !usedOld.has(g) && g.stat === re.stat)
            ?? group.find(g => !usedOld.has(g));
          if (match) {
            usedOld.add(match);
            if (re.stat === match.stat && re.value === match.value
              && (re.condition ?? null) === (match.condition ?? null)) {
              out.push(match);
            } else {
              changed = true;
              // A chip that BECAME situational under the current parser was
              // mis-defaulted always-on, not user-chosen — take the new
              // default (off) instead of the stale toggle (Staff of Sleep
              // and Charm folded +1 into every attack until toggled).
              // Mirror case: a chip that BECAME AUTOMATIC (its condition
              // resolved to structured qualifiers — Bracers of Archery)
              // was mis-defaulted off, so the stale off toggle isn't a
              // user choice either — take the new default (on).
              const becameSituational = (match.condition ?? null) === null && re.condition != null;
              const becameAutomatic = (match.condition ?? null) != null && (re.condition ?? null) === null;
              out.push({ ...re, id: match.id, enabled: becameSituational || becameAutomatic ? re.enabled : match.enabled, origin: 'parsed' });
            }
          } else {
            changed = true;
            out.push({ ...re, origin: 'parsed' } as StoredPropertyEffect);
          }
        }
        const dropped = group.filter(g => !usedOld.has(g));
        if (dropped.length > 0) changed = true; // stat vanished from the reparse
      }
      return out;
    };
    selectedEquipmentList.value = selectedEquipmentList.value.map(it => {
      const own = it.propertyEffects ? healList(it.propertyEffects, it.rawRules, it.enchantment?.enhancement ?? it.enhancement) : undefined;
      const ench = it.enchantment?.propertyEffects
        ? healList(it.enchantment.propertyEffects, it.enchantment?.rawRules, it.enchantment?.enhancement) : undefined;
      if (!changed) return it;
      return {
        ...it,
        ...(own ? { propertyEffects: own } : {}),
        ...(it.enchantment && ench ? { enchantment: { ...it.enchantment, propertyEffects: ench } } : {}),
      };
    });
    if (changed) recompute();
  }

  /** Collect and validate every chunk before either hydration pass mutates rows. */
  async function fetchHydrationEquipmentDetails(ids: string[]): Promise<Array<{ id: string; rawRules: RuleNode[]; [key: string]: any }>> {
    const unique = [...new Set(ids.map(baseEntryId))];
    const items: Array<{ id: string; rawRules: RuleNode[]; [key: string]: any }> = [];
    const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
    for (let i = 0; i < unique.length; i += 30) {
      const chunk = unique.slice(i, i + 30);
      // A rate-limited (429) or briefly failing (5xx) read is retried with a backoff: an import resolves many
      // elements at once, and one refused equipment read left an imported Hunter's armor without its rules —
      // AC 15 instead of 17 until the next load (0.8.317). See fetchWithBackoff.
      const res: Response | null = await fetchWithBackoff(`${BASE}/api/interpreter/equipment-details`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: chunk }),
      }, { fetchImpl: fetch, beforeRetry: () => runtime?.assertActive() });
      if (!res || !res.ok) throw new Error(`Equipment hydration HTTP ${res?.status ?? 'no response'}`);
      const data = await res.json();
      runtime?.assertActive();
      if (!Array.isArray(data?.items) || data.items.some((item: { rawRules?: unknown }) => !Array.isArray(item.rawRules))
        || chunk.some(id => !data.items.some((item: { id?: string }) => item.id === id))) throw new Error('Missing equipment hydration details');
      items.push(...data.items);
    }
    return items;
  }

  /** Saves snapshot each item's rawRules at equip time, so items whose rules
   *  were EMPTY then never pick up later data patches (Quickhit Braces got
   *  card reminders in migration 032; a user's saved pair stayed blank).
   *  Refetch details for equipped compendium items with no stored rules —
   *  cheap (one batch call), and items that truly have no rules just stay
   *  empty.
   *
   *  The same freeze hid a whole DECLARATION, not just a patch: the
   *  equipment-details service derives a weapliment's `_ImplementForPower`
   *  marker into `rawRules`, and a save written before it kept the rules it
   *  had at equip time — so a bard's songblade, saved last month, was still
   *  not the implement. `itemRulesRev` is what the save recorded of the
   *  service's output; a save behind the current rev has its equipped rows'
   *  rules (and their enchantments') brought forward ONCE, and the next save
   *  records the rev so it never runs again.
   *
   *  Bounded on purpose: only equipped, non-homebrew rows, only rows whose
   *  entry actually resolves in the response, and only `rawRules` — the
   *  slot, the quantity, the toggles and the enchantment the player chose
   *  are never touched. */
  /** 0.8.351 (E-EXPORT2, owed list item 37): read the equipped rows' rules and base fields again — the .dnd4e export
   *  calls it when a worn or held item's base never landed (a failed read settles as quietly as one that worked), and
   *  says it is retrying, before it warns. The same bounded heal as on load (refreshItemRawRules); tracked like it. */
  async function retryEquipmentRules(): Promise<void> {
    const work = refreshItemRawRules();
    trackEquipmentHydration(work);
    await work;
  }

  async function refreshItemRawRules(): Promise<void> {
    const equipped = selectedEquipmentList.value.filter(e =>
      e.equippedSlot && e.id && !String(e.internalId ?? '').startsWith('homebrew:'));
    // The broad, rev-gated pass is the BUILDER'S. A headless derivation — the
    // delve seat's `deriveCharacterSnapshot` — must not run it: every request
    // that runtime makes is wrapped in `track`, so a rejection lands in
    // `runtime.failures` NO MATTER what this function catches; that makes the
    // derivation `unresolved`, and `loadHeroSetup` throws on unresolved. This
    // pass touches every equipped row of every behind-rev character, so one
    // transient API hiccup would have taken the seat away from nearly
    // everyone. The seat resolves the same declaration itself — bounded, and
    // degrading to the saved rules with a warning — in `loadHeroSources`.
    //
    // The empty-rules pass below still runs everywhere, exactly as it did
    // before this change.
    const behind = !runtime && itemRulesRev.value < ITEM_RULES_REV;
    // 0.8.286 (tracker 4cIRJi3QOP74x7xwqBvo, re-tested after 0.8.266): a row saved before the base
    // fields existed carries no weaponGroup / armorBonus / armorType at all — the reporter's Leather Armor and Longsword
    // had rules and enchantments but no base, so the Leather 2 never entered AC and Swordmage Warding could
    // not see a one-handed heavy blade (AC 28 where the book says 34). A BARE equipped row — none of the four
    // kind markers — is healed from the same details the add path reads.
    // 0.8.318: the headless derivation (the delve seat's deriveCharacterSnapshot) heals them too. It used to leave
    // them bare, so an imported character's armour stayed out of the seat's AC until the builder was opened and
    // the character saved (Dwrf_Axe: 15 where the Character Builder says 23). The read is safe there now: a failed
    // equipment-details read is an enrichment WARNING in that runtime (characterSnapshotData.ts ENRICHMENT_STAGE),
    // never a refused seat; the rows keep what they were saved with. The rev-gated pass above stays the builder's.
    const bare = equipped.filter(e =>
      e.weaponGroup == null && e.armorBonus == null && e.shieldBonus == null && e.implementGroup == null);
    // 0.8.362 (C1KXpVa5): a magic implement or ki focus saved without its enhancement — the .dnd4e import writes
    // the row's id and name only, and the base heal below never carried `enhancement` — lent its +N to no attack: the reporter's
    // Soul Siphon Ki Focus (+3) gave neither their implement powers nor (attuned) their weapon powers anything.
    const noEnhancement = equipped.filter(e => e.enhancement == null && !e.enchantment
      && /\b(?:ki focus|orb|rod|staff|wand|tome|totem|holy symbol)\b/i.test(String(e.magicItemType ?? '')));
    const noEnhancementIds = new Set(noEnhancement.map(e => e.id));
    const stale = behind ? equipped : [...new Set([...equipped.filter(e => !e.rawRules || e.rawRules.length === 0), ...bare, ...noEnhancement])];
    // Nothing to refresh: the rev is NOT stamped. Stamping here would move the
    // serialized payload — and so the page's unsaved-changes hash — on a
    // character that has no equipment at all, for no gain. The (free) empty
    // pass just runs again next load.
    if (stale.length === 0) return;
    const staleIds = new Set(stale.map(e => e.id));
    // By ROW ID, never by object: the property pass (hydratePropertyEffects) replaces every equipped row object
    // while this read is out, so an identity test found no bare row once it landed first and the armor's base
    // was never healed — an imported Dwrf_Axe sat at AC 15 where CB says 23, and exported that way (0.8.318).
    const bareIds = new Set(bare.map(e => e.id));
    try {
      // An attached enchantment carries its own rules — and for a weapliment
      // composed through the enchant flow ("Longsword" + "Harsh Songblade
      // +2") the declaration is on the ENCHANTMENT, not the base row.
      const enchIds = behind
        ? stale.map(e => e.enchantment?.id).filter((id): id is string => !!id && !isHomebrewId(id))
        : [];
      const items = await fetchHydrationEquipmentDetails([...stale.map(e => e.id), ...enchIds]);
      const byId = new Map(items.map(i => [i.id, i]));
      let changed = false;
      // Captured BEFORE anything moves, so the page can tell a heal apart from
      // a heal landing on top of an edit the player already made.
      payloadHashBeforeHeal.value = JSON.stringify(serializePayload());
      selectedEquipmentList.value = selectedEquipmentList.value.map(e => {
        if (!staleIds.has(e.id)) return e;
        const d = byId.get(baseEntryId(e.id));
        // Entry did not resolve — leave the row exactly as the player saved it.
        if (!d?.rawRules) return e;
        const next = { ...e };
        let moved = false;
        if (JSON.stringify(d.rawRules) !== JSON.stringify(e.rawRules ?? [])) {
          next.rawRules = d.rawRules; moved = true;
        }
        const ed = e.enchantment?.id ? byId.get(baseEntryId(e.enchantment.id)) : undefined;
        if (e.enchantment && ed?.rawRules
          && JSON.stringify(ed.rawRules) !== JSON.stringify(e.enchantment.rawRules ?? [])) {
          next.enchantment = { ...e.enchantment, rawRules: ed.rawRules }; moved = true;
        }
        // The bare row's base (0.8.286): only fields the row does not carry, only from its own entry.
        if (bareIds.has(e.id)) {
          const BASE_FIELDS = ['weaponGroup', 'weaponCategory', 'weaponProperties', 'handsRequired', 'armorType',
            'armorCategory', 'armorBonus', 'shieldBonus', 'checkPenalty', 'speedPenalty', 'implementGroup',
            'implementEquiv', 'isDoubleWeapon', 'doubleSecondary', 'alternateSlot'] as const;
          const row = next as unknown as Record<string, unknown>;
          for (const k of BASE_FIELDS) {
            if (row[k] == null && d[k] != null) { row[k] = d[k]; moved = true; }
          }
          if (row.armorCategory == null && d.armorWorn != null) { row.armorCategory = deriveArmorCategory(d.armorWorn); moved = true; }
        }
        if (noEnhancementIds.has(e.id) && next.enhancement == null && typeof d.enhancement === 'number') {
          next.enhancement = d.enhancement; moved = true;
        }
        changed ||= moved;
        return moved ? next : e;
      });
      // Only on a SUCCESSFUL read: a throw leaves the rev behind so the next
      // load tries again rather than recording a refresh that never happened.
      if (behind) itemRulesRev.value = ITEM_RULES_REV;
      // Nobody asked for this — tell the page so it re-baselines instead of
      // treating the heal as an unsaved edit and quietly cloud-saving it.
      if (changed || behind) payloadHealedAt.value++;
      if (changed) recompute();
    } catch (error) {
      // An item-rules refresh is an ENRICHMENT, never a requirement: the rows
      // the player saved are still usable, and the declaration they are
      // missing is the one they have been missing all along.
      //
      // Failing here sank the whole character. `runtime.fail` puts a line in
      // `runtime.failures`; `deriveCharacterSnapshot` returns `unresolved` when
      // that list is non-empty; `loadHeroSetup` THROWS on unresolved. Before
      // this pass the fetch only ran for rows with no rules at all, so almost
      // nobody hit it — now it runs for every equipped row of every
      // behind-rev character, which is to say nearly all of them. One
      // transient API hiccup would have taken the delve seat away from them.
      //
      // So: degrade to the saved rules with a warning the builder already
      // renders (builderNotices reads equipmentWarnings), and leave the rev
      // BEHIND so the next load tries again.
      const note = `Could not re-read this character's equipment rules (${error instanceof Error ? error.message : String(error)}) — the items keep the rules they were saved with.`;
      if (!equipmentWarnings.value.includes(note)) equipmentWarnings.value = [...equipmentWarnings.value, note];
    }
  }

  async function healEquipmentRows(): Promise<void> {
    reparseStoredPropertyEffects();
    if (!runtime) background('equipment rules', refreshItemRawRules());
    const bare = selectedEquipmentList.value.filter(e => !e.id && e.name);
    if (bare.length === 0) {
      if (runtime) await runtime.track('equipment rules', refreshItemRawRules());
      return;
    }
    const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
    let healed = 0;
    for (const row of bare) {
      for (const candidate of [row.name, `${row.name} (heroic tier)`]) {
        try {
          const res = await fetch(`${BASE}/api/builder/equipment?nameExact=${encodeURIComponent(candidate)}&limit=1&level=30`);
          if (!res.ok) continue;
          const item = (await res.json()).items?.[0];
          if (!item) continue;
          selectedEquipmentList.value = selectedEquipmentList.value.map(e =>
            e === row ? {
              ...e,
              id: item.id, internalId: item.internalId, name: item.name,
              magicItemType: item.magicItemType || undefined,
              goldCost: item.goldCost ?? e.goldCost,
              acquiredFree: e.acquiredFree ?? true,
            } : e);
          healed++;
          break;
        } catch { /* offline — heal on a later load */ }
      }
    }
    if (runtime) await runtime.track('equipment rules', refreshItemRawRules());
    // A pre-v0.6.127 row the compendium cannot match by name used to FAIL the
    // whole snapshot, so one unrecognised item name refused the entire delve
    // while the builder opened the character fine. The row is kept (nothing a
    // player saved is discarded) and named instead: with no entry id it
    // carries no rules, no bonus and no card, so everything else seats.
    for (const row of selectedEquipmentList.value) {
      if (row.id || !row.name) continue;
      const note = `${row.name}: no compendium item of that name — the row is kept in your inventory, but it contributes nothing to the character or to a delve.`;
      if (!equipmentWarnings.value.includes(note)) equipmentWarnings.value = [...equipmentWarnings.value, note];
    }
    if (healed > 0) recompute();
  }

  /** Inherent enhancement to attack/damage (campaign option) — the power
   *  cards max() this against the wielded item's own enhancement.
   *  DMG2 track: +1 at 2nd, +2 at 7th, ... +6 at 27th. */
  const inherentWeaponEnhancement = computed(() =>
    inherentBonuses.value && level.value >= 2
      ? Math.min(6, Math.floor((level.value - 2) / 5) + 1)
      : 0);

  /** Power replacement schedule (from Level entry replace nodes). */
  const powerReplacements = computed(() => getPowerReplacementsFromContext(context.value));
  /** 0.8.361: the `power-replace` rows of the feats held — the offers of a feat's own power to a slot, read by
   *  utils/slotSwapFeats.ts for the Powers step (JRrLkXkz). */
  const slotSwapReplacements = computed(() =>
    (context.value?.replacements ?? []).filter(r => !!r.powerReplace).map(r => ({ powerReplace: r.powerReplace, sourceEntryId: r.sourceEntryId })));

  /** Update 1 S11 (E5): every slot's effective pick level, by usage, from the
   *  CLASS'S OWN replace nodes (the psionic "Power At-Will 7/13/17/23/27"
   *  swaps included) — the static Encounter/Daily table is the fallback for
   *  a usage the data says nothing about. Index-aligned with the usage's
   *  slots in `powerSlots` order. Paragon-path and epic-destiny slots are
   *  never swapped (their powers are fixed picks at 11/12/20/26), so they
   *  keep their earned level and sit out the schedule. */
  const powerSlotEffectiveLevels = computed((): Record<string, number[]> => {
    const fixedSources = new Set<string>();
    const pathName = paragonPathBundle.value.find(e => e.internalId === paragonPathInternalId.value)?.name;
    const destinyName = epicDestinyBundle.value.find(e => e.internalId === epicDestinyInternalId.value)?.name;
    if (pathName) fixedSources.add(pathName);
    if (destinyName) fixedSources.add(destinyName);
    const byUsage: Record<string, Array<{ slotLevel: number; fixed: boolean }>> = {};
    for (const s of powerSlots.value) {
      (byUsage[s.usage] ??= []).push({ slotLevel: s.slotLevel, fixed: fixedSources.has(s.source) });
    }
    const out: Record<string, number[]> = {};
    for (const [usage, slots] of Object.entries(byUsage)) {
      const swappable = slots.map((s, i) => ({ ...s, i })).filter(s => !s.fixed);
      const levels = effectiveSlotLevelsFromSchedule(usage, swappable.map(s => s.slotLevel), powerReplacements.value, level.value);
      const result = slots.map(s => s.slotLevel);
      swappable.forEach((s, k) => { result[s.i] = levels[k]; });
      out[usage] = result;
    }
    return out;
  });

  /** The effective pick level of one slot (`idx` within its usage). */
  function slotEffectiveLevel(usage: string, idx: number): number {
    const levels = powerSlotEffectiveLevels.value[usage];
    const fallback = powerSlots.value.filter(s => s.usage === usage)[idx]?.slotLevel ?? 1;
    return levels?.[idx] ?? fallback;
  }

  /** Usages a multiclass power-swap feat opens up (Acolyte Power → utility,
   *  Novice → encounter, Adept → daily). The replace nodes carried a
   *  `multiclass` attr nothing consumed — the swap never surfaced anywhere
   *  (Discord 2026-07-30). Lowercased usage names. */
  const multiclassSwapUsages = computed(() => new Set(
    context.value.replacements
      .filter(r => r.multiclass && !r.retrain)
      .map(r => String(r.multiclass).toLowerCase()),
  ));

  /** The class this character multiclasses into, as a display name for
   *  power queries. Derived ONLY from CountsAsClass grants inside SELECTED
   *  FEAT bundles — Essentials subclasses grant the same ids from class
   *  features without multiclassing (a Protector counts as a Druid but is
   *  not multiclassed into one). Null when not multiclassed. */
  const multiclassClassName = computed((): string | null => {
    for (const fb of featBundles.value) {
      for (const node of fb.rules ?? []) {
        if (node.tag === 'grant' && node.attrs?.type === 'CountsAsClass') {
          const nm = nameMap.value[node.attrs.name as string];
          if (nm) return nm;
        }
      }
    }
    return null;
  });

  /** Every class this character multiclasses into (CountsAsClass grants inside SELECTED FEAT bundles), in feat order -
   *  a bard with Multiclass Versatility or a Traveler's Harlequin may hold more than one. */
  const multiclassClassNames = computed((): string[] => {
    const out: string[] = [];
    for (const fb of featBundles.value) {
      for (const node of fb.rules ?? []) {
        if (node.tag === 'grant' && node.attrs?.type === 'CountsAsClass') {
          const nm = nameMap.value[node.attrs.name as string];
          if (nm && !out.includes(nm)) out.push(nm);
        }
      }
    }
    return out;
  });

  /** Slots whose multiclass pick is not a swap-feat trade (a feature's cross-class pick, a Paragon Multiclassing pick). */
  const swapExemptSlotKeys = computed(() => {
    const exempt = new Set<string>();
    const seen: Record<string, number> = {};
    for (const s of powerSlots.value) {
      const i = seen[s.usage] ?? 0;
      seen[s.usage] = i + 1;
      if (swapExemptSlot(s)) exempt.add(`${s.usage}:${i}`);
    }
    return exempt;
  });

  /** 0.8.362 (zkYg1hhH): the class Paragon Multiclassing's picks ("$$MULTICLASS,...") come from - the class the
   *  character multiclasses into; with more than one, the class its swap feats traded powers for (the most swapped-in
   *  powers held), else the first. */
  const paragonMulticlassClassName = computed((): string | null => {
    const names = multiclassClassNames.value;
    if (names.length <= 1) return names[0] ?? null;
    const picks = multiclassPicksByUsage(selectedPowerMap.value, names, swapExemptSlotKeys.value);
    const counts = new Map<string, number>();
    const bump = (cls: string | undefined) => { if (cls) counts.set(cls.toLowerCase(), (counts.get(cls.toLowerCase()) ?? 0) + 1); };
    for (const held of picks.values()) for (const h of held) bump(selectedPowerMap.value[h.key]?.className);
    for (const r of grantedPowerSwaps.value) bump(r.powerClass);
    let best = names[0];
    for (const n of names) if ((counts.get(n.toLowerCase()) ?? 0) > (counts.get(best.toLowerCase()) ?? 0)) best = n;
    return best;
  });

  /** 0.8.362 (8eih2tH0): which saved granted-power swaps count now (utils/grantedPowerSwap.judgeGrantedSwaps) -
   *  the feat's one trade, not already spent by a slot holding a multiclass power, of a power the class still grants. */
  const grantedSwapVerdicts = computed(() => {
    const quota = swapQuotaByUsage((context.value.replacements ?? []) as SwapReplacement[]);
    const picks = multiclassPicksByUsage(selectedPowerMap.value, multiclassClassName.value ? [multiclassClassName.value] : [], swapExemptSlotKeys.value);
    const slotPicks = new Map([...picks].map(([u, held]) => [u, held.length] as const));
    return judgeGrantedSwaps(grantedPowerSwaps.value, { quota, slotPicks, heldIds: context.value.grantedIds ?? new Set<string>() });
  });
  const appliedGrantedPowerSwaps = computed(() => grantedSwapVerdicts.value.applied);

  /** Take (or change) a granted-power swap: one record per usage's trade and per replaced power. */
  function setGrantedPowerSwap(swap: GrantedPowerSwap) {
    grantedPowerSwaps.value = [...grantedPowerSwaps.value.filter(r => r.replacedId !== swap.replacedId && r.usage !== swap.usage), { ...swap }];
    recompute();
  }
  /** Undo a granted-power swap: the granted power is back. */
  function removeGrantedPowerSwap(replacedId: string) {
    grantedPowerSwaps.value = grantedPowerSwaps.value.filter(r => r.replacedId !== replacedId);
    recompute();
  }

  /** 0.8.349 (qewUw6Zj0nWbsbU5zYrm): the usage the build gives a power chosen through a named select — the
   *  half-elf's Dilettante pick is an ENCOUNTER power (at-will again with Versatile Master). Keyed by the chosen power's
   *  internal id AND its name, lowercase (rules/selectPowerUsage — the delve seat reads the same). */
  const selectChoiceEntries = computed(() => [raceBundle.value, classBundle.value, choiceBundles.value, paragonPathBundle.value,
    epicDestinyBundle.value, themeBundle.value, backgroundBundle.value, featBundles.value, bonusEntryBundles.value].flat());
  const powerUsageOverrides = computed(() => {
    // 0.8.362 (H7cvmyZ4): a modify that names a granted power and re-states its usage — Binding
    // Initiate's pact powers "as encounter powers", Initiate of the Faith's daily Healing Word (utils/directPowerUsage).
    // A select-scoped usage below (the Dilettante pick) still has the last word for the power it names.
    const out = directPowerUsages(context.value.modifications, id => nameMap.value[id]);
    for (const [id, u] of selectScopedPowerUsages(selectChoiceEntries.value, resolvedChoices.value)) {
      out.set(id.toLowerCase(), u.usage);
      const name = nameMap.value[id];
      if (name) out.set(name.toLowerCase(), u.usage);
    }
    return out;
  });
  /** 0.8.349 (qewUw6Zj0nWbsbU5zYrm): Adept Dilettante's Con/Wis/Cha on the Dilettante pick's attack AND damage
   *  (rules/selectPowerUsage.selectScopedAbilityAlternatives), keyed like powerUsageOverrides. */
  const powerAbilityAlternatives = computed(() => {
    const out = new Map<string, string[]>();
    for (const [id, a] of selectScopedAbilityAlternatives(selectChoiceEntries.value, resolvedChoices.value)) {
      out.set(id.toLowerCase(), a.abilities);
      const name = nameMap.value[id];
      if (name) out.set(name.toLowerCase(), a.abilities);
    }
    return out;
  });

  /** Power modifications from feats/items (keyword changes, damage type swaps) */
  const powerModifications = computed(() => {
    const mods = new Map<string, Array<{ field: string; value: string; source: string; usageOverride?: boolean; abilityAlternatives?: string[] }>>();
    for (const mod of context.value.modifications) {
      if (mod.targetType === 'Power' && mod.targetName) {
        const key = mod.targetName.toLowerCase();
        if (!mods.has(key)) mods.set(key, []);
        mods.get(key)!.push({
          field: mod.field,
          value: mod.value,
          source: mod.sourceEntryId,
        });
      }
    }
    for (const [key, usage] of powerUsageOverrides.value) {
      if (!mods.has(key)) mods.set(key, []);
      mods.get(key)!.push({ field: 'Power Usage', value: usage, source: 'select', usageOverride: true });
    }
    for (const [key, abilities] of powerAbilityAlternatives.value) {
      if (!mods.has(key)) mods.set(key, []);
      mods.get(key)!.push({ field: 'Ability', value: '', source: 'select', abilityAlternatives: abilities });
    }
    return mods;
  });

  /** "Add text to power" rules on the character's own entries — one extra
   *  reminder line per power, labelled with the entry that adds it.
   *
   *  These are `modify` nodes with Field="Added Text" (the visual rules
   *  editor's third row kind, and what a CBLoader `<modify>` writes). They are
   *  read straight off the loaded bundles rather than from
   *  `context.modifications`, because the label is the SOURCE ENTRY'S NAME and
   *  the evaluated effect keeps only the source's id. */
  const powerTextAdditions = computed(() => collectPowerTextAdditions(
    [scaffolding.value, raceBundle.value, classBundle.value,
      choiceBundles.value, paragonPathBundle.value, epicDestinyBundle.value,
      themeBundle.value, backgroundBundle.value, deityBundle.value,
      featBundles.value, bonusEntryBundles.value]
      .flat()
      .map(e => ({ name: e.name, rules: e.rules ?? [] })),
  ));

  /** 0.8.349: homebrew `modify` rules the builder does not apply (utils/homebrewModifyReminders) — the sheet prints
   *  them as lines to apply by hand. Only rules the character has (the evaluated modifications), from homebrew
   *  entries (a homebrew id, or a .part sibling carrying the pack marker). */
  const homebrewModifyNotes = computed(() => {
    const homebrew = new Map<string, string>();
    for (const e of [raceBundle.value, classBundle.value, choiceBundles.value, paragonPathBundle.value,
      epicDestinyBundle.value, themeBundle.value, backgroundBundle.value, featBundles.value, bonusEntryBundles.value].flat()) {
      if (String(e.internalId).startsWith('homebrew:') || e.specifics?.[HOMEBREW_MARKER]) homebrew.set(e.internalId, e.name);
    }
    if (homebrew.size === 0) return [];
    return homebrewModifyReminders(context.value.modifications ?? [], id => homebrew.has(id),
      id => homebrew.get(id) ?? nameMap.value[id] ?? null);
  });

  /** Skills made CLASS SKILLS by modify rules (Field=UniversalClassSkill):
   *  additive racial traits like Kenku's Sly Words (Bluff) and
   *  Under-dweller (Dungeoneering). Backgrounds route through the
   *  Background Skill choice convention and class-level entries are baked
   *  into the Class Skills field — this catches the per-race/feature adds
   *  that were silently dead (quality-sweep W5, 2026-08-04). */
  const universalClassSkills = computed<Set<string>>(() => {
    const out = new Set<string>();
    for (const mod of context.value.modifications ?? []) {
      if (mod.field === 'UniversalClassSkill' && String(mod.value).toLowerCase() === 'true' && mod.targetName) {
        out.add(mod.targetName);
      }
    }
    return out;
  });

  /** All pending selections (for the UI to render choice pickers). */
  const pendingSelections = computed(() => context.value.pendingSelections);

  /** Keywords ADDED to specific powers by modify rules with a select
   *  target — Arcane Admixture's whole mechanic ("add Thunder to one
   *  arcane power you know"). Map: power internalId → added keywords.
   *  Card pipelines merge these so keyword-scoped bonuses (Elemental
   *  Empowerment, Resounding Thunder, the Primordial Adept buckets…)
   *  reach the admixed power (a user's thunder-stacked Winged Horde). */
  const powerKeywordAdditions = computed<Record<string, string[]>>(() => {
    const map: Record<string, string[]> = {};
    // Two shapes pair a keyword addition with its pick: `select="<name>"`
    // on the modify (Arcane Admixture), or NOTHING on it — an unnamed modify
    // beside an existing-power select in the same entry (Rattling Exploit:
    // `select type="Power" existing="true"` + `modify Field="Keywords"
    // list-addition="Rattling"`). The second shape never paired, so the
    // chosen power never read Rattling (0.8.326).
    const mods = (context.value.modifications ?? []).filter(m =>
      m.field === 'Keywords' && m.listAddition && (m.selectTarget || (!m.targetName && m.sourceEntryId)));
    for (const mod of mods) {
      const sel = context.value.pendingSelections.find(s =>
        s.selectionType === 'Power' && (mod.selectTarget
          ? s.name === mod.selectTarget
          : !!s.existing && s.sourceEntryId === mod.sourceEntryId));
      if (!sel) continue;
      const powerId = sel.existing
        ? existingPowerChoice(sel.sourceEntryId)
        : resolvedChoices.value[`${sel.selectionType}:${sel.sourceEntryId}`];
      if (typeof powerId !== 'string' || !powerId) continue;
      (map[powerId] ??= []).push(mod.listAddition!);
      // Consumers hold either the internal id or the picker uuid — key both.
      const picked = Object.values(selectedPowerMap.value).find(p => p?.internalId === powerId);
      if (picked?.id) (map[picked.id] ??= []).push(mod.listAddition!);
    }
    return map;
  });

  /** All granted IDs (for checking what the character has). 0.8.362 (8eih2tH0): a granted power traded away by
   *  a multiclass power swap is not the character's any more (utils/grantedPowerSwap.ts) - every reader of the
   *  character's powers (sheet, builder summary, the save's stamp, the table, the delve seat, the .dnd4e export) reads
   *  this set; the interpreter's own set (context.grantedIds) keeps it. */
  const grantedIds = computed(() => {
    const raw = context.value.grantedIds;
    const applied = appliedGrantedPowerSwaps.value;
    if (!applied.length) return raw;
    const out = new Set(raw);
    for (const r of applied) out.delete(r.replacedId);
    return out;
  });

  /** All granted names (for display). */
  const grantedNames = computed(() => context.value.grantedNames);

  /** All text properties (Size, Vision, Power Name, etc.). */
  const textProperties = computed(() => context.value.textProperties);

  /** Total abilities (base + racial bonuses, from the interpreter context). */
  const totalAbilities = computed(() => context.value.abilities);

  /** All accumulated stats (for debugging/display). */
  const stats = computed(() => context.value.stats);

  /** 0.8.363 (H7cvmyZ4): the one answer to "which skills is this character trained in" — every skill
   *  the interpreter trained ("<Skill> Trained" > 0: the Skills step's picks are seeded before evaluation, and class,
   *  race, background, feat and chosen trainings add theirs). The save's stamp (trainedSkills, skillMods) — what the
   *  table, the drawer and party readiness read — is the same test. */
  const trainedSkillSet = computed((): Set<string> =>
    new Set(ALL_SKILLS.filter(s => (stats.value.get(`${s} Trained`) ?? 0) > 0)));
  /** The trained skills the Skills step's picks did not spend a slot on: a held ID_INTERNAL_SKILL_TRAINING_* (granted
   *  or chosen with its feat or trait), or any other training the interpreter applied. */
  const autoTrainedSkillNames = computed((): Set<string> => {
    const out = new Set<string>();
    for (const id of grantedIds.value) {
      if (!id.startsWith('ID_INTERNAL_SKILL_TRAINING_')) continue;
      const n = nameMap.value[id];
      if (n) out.add(n);
    }
    const picks = new Set(trainedSkillNames.value);
    for (const s of trainedSkillSet.value) if (!picks.has(s)) out.add(s);
    return out;
  });

  /** Proficiency grants (filtered from grantedIds). */
  /**
   * What the character's own FEATURES name as usable implements.
   *
   * The entitlement can live on the character rather than the item: a Shaman's
   * Totem Blade, an Artificer's Bow Caster, a Wizard's Eladrin Sword Wizardry.
   * Each writes `modify <weapon> _ImplementForPower` — the target is a weapon
   * NAME ("Longbow") on the 15 feature and feat rows, and a weapon INTERNAL ID
   * on the Internal element Totem Blade grants. Lowercased, both forms
   * together, so a browser can ask "would this row count for me?" without a
   * second list of its own.
   */
  const implementGrantTargets = computed(() => {
    const targets = new Set<string>();
    for (const mod of context.value.modifications ?? []) {
      if (mod.field !== '_ImplementForPower' && mod.field !== '_ImplementForClass') continue;
      const target = (mod.targetName ?? '').trim();
      if (!target || target === 'this') continue;
      targets.add(target.toLowerCase());
    }
    return targets;
  });

  /**
   * The held implement, but ONLY when one of this character's own features or
   * feats names that very weapon.
   *
   * This is an ENTITLEMENT, not an observation. `equipment.implement` is
   * whatever the interpreter seated — and a staff, rod, wand, orb, tome or
   * totem is an implement item in itself, so it seats for whoever carries it,
   * proficient or not. Only the feature-named case belongs in the stamp: it is
   * the one thing a reader of the saved character cannot work out for itself,
   * because it lives in the grant graph rather than on the item.
   *
   * Matched the two ways the corpus writes those markers — by weapon INTERNAL
   * ID (Totem Blade's 34) and by weapon NAME (Bow Caster and the feats), the
   * latter contained, since the held row is usually the enchanted composite.
   */
  const featureGrantedImplementId = computed((): string | null => {
    const item = context.value.equipment?.implement;
    const internalId = item?.internalId;
    if (!item || !internalId) return null;
    const targets = implementGrantTargets.value;
    if (targets.size === 0) return null;
    if (targets.has(internalId.toLowerCase())) return internalId;
    const name = (item.name ?? '').toLowerCase();
    if (name && [...targets].some(t => !t.startsWith('id_') && name.includes(t))) return internalId;
    return null;
  });

  const proficiencies = computed(() => {
    const profs: string[] = [];
    for (const id of context.value.grantedIds) {
      if (id.includes('PROFICIENCY')) {
        // Extract human-readable name from the name map
        const name = nameMap.value[id];
        if (name) profs.push(name);
      }
    }
    for (const p of customProficiencies.value) {
      if (p && !profs.includes(p)) profs.push(p);
    }
    return profs;
  });

  /** 0.8.349 (D-TELE): is the character attuned to the ki focus in its slot — the toggle's state as the sheet and the delve
   *  read it (on by default with ki focus proficiency; off once turned off). */
  const kiFocusAttuned = computed(() => kiFocusAttunedRule(
    { kiFocusAttunement: kiFocusAttunement.value, kiFocusDetuned: kiFocusDetuned.value },
    kiFocusProficient(proficiencies.value),
  ));
  /** The Equipment step's toggle: on = attuned, off = turned off (remembered, so the default no longer applies).
   *  0.8.351 (B-RULES2, decision 13): turning it ON without ki focus proficiency is refused (returns false; the step
   *  shows `kiFocusProficiencyHint`). */
  function setKiFocusAttuned(on: boolean): boolean {
    if (on && !kiFocusProficient(proficiencies.value)) return false;
    kiFocusAttunement.value = on;
    kiFocusDetuned.value = !on;
    return true;
  }
  /** 0.8.351: does the character have ki focus proficiency (the attune box's precondition)? */
  const kiFocusProficiency = computed(() => kiFocusProficient(proficiencies.value));

  /** The same grants with their ids kept — the summary needs the ids to know
   *  which grant covers which (names alone cannot tell). */
  const proficiencyEntries = computed((): ProficiencyEntry[] => {
    const out: ProficiencyEntry[] = [];
    for (const id of context.value.grantedIds) {
      if (!id.includes('PROFICIENCY')) continue;
      const name = nameMap.value[id];
      if (name) out.push({ id, name });
    }
    for (const p of customProficiencies.value) if (p) out.push({ id: null, name: p });
    return out;
  });

  /** Proficiency id → the proficiency ids that entry itself grants, read from
   *  the loaded rules (Simple Ranged → hand crossbow, sling, crossbow,
   *  repeating crossbow, dejada). Lets the printed list collapse a category
   *  into one word instead of naming all 30 of its weapons. */
  const proficiencyUmbrellas = computed((): Map<string, string[]> => {
    const map = new Map<string, string[]>();
    const pools = [scaffolding.value, raceBundle.value, classBundle.value, choiceBundles.value,
      paragonPathBundle.value, epicDestinyBundle.value, themeBundle.value, backgroundBundle.value,
      deityBundle.value, featBundles.value, bonusEntryBundles.value];
    for (const pool of pools) {
      for (const entry of pool) {
        if (!entry?.internalId?.includes('PROFICIENCY')) continue;
        if (map.has(entry.internalId)) continue;
        const kids = (entry.rules ?? [])
          .filter(r => r.tag === 'grant' && String(r.attrs?.name ?? '').includes('PROFICIENCY'))
          .map(r => String(r.attrs!.name));
        if (kids.length > 0) map.set(entry.internalId, kids);
      }
    }
    return map;
  });

  /** What the sheet and the builder summary PRINT: categories absorb the
   *  individual weapons they already cover, everything else survives.
   *  `.raw` keeps the uncollapsed names for anything that needs them. */
  const proficiencySummary = computed((): ProficiencySummary =>
    summarizeProficiencies(proficiencyEntries.value, proficiencyUmbrellas.value));

  /** Check if a specific internal ID has been granted. */
  function hasGrant(internalId: string): boolean {
    return context.value.grantedIds.has(internalId);
  }

  /** Check if an Essentials class flag is set. */
  const isEssentials = computed(() =>
    context.value.grantedIds.has('ID_INTERNAL_INTERNAL_ESSENTIALS_CLASS'),
  );

  /** Check if psionic augmentation is active. */
  const isPsionic = computed(() =>
    context.value.grantedIds.has('ID_INTERNAL_INTERNAL_AUGMENT_POWERS'),
  );

  /** Power points (for psionic classes). */
  const powerPoints = computed(() => getStat(context.value, 'Power Points'));

  /** Skill training selections. */
  const skillSelections = computed(() =>
    context.value.pendingSelections.filter(s => s.selectionType === 'Skill Training'),
  );

  /** Race ability bonus selections. */
  const abilityBonusSelections = computed(() =>
    context.value.pendingSelections.filter(s => s.selectionType === 'Race Ability Bonus'),
  );

  /** Build option selections. */
  const buildSelections = computed(() =>
    context.value.pendingSelections.filter(s => s.selectionType === 'Build'),
  );

  /** Class name from textstring. */
  const className = computed(() => {
    const classEntry = classBundle.value.find(e => e.internalId === classInternalId.value);
    return classEntry?.name || null;
  });

  /** Class name for power queries — uses _ParentClass for variant/Essentials classes.
   *  e.g., Protector → "Druid", Hunter → "Ranger". Data-driven from XML.
   *  _ParentClass contains an internal ID (e.g., ID_FMP_CLASS_126), so we resolve it to the name. */
  /** 0.8.339 (l5KIqZfT — Armor Finesse): the armor types whose check penalty a feat zeroes, read off the
   *  context's `Armor Penalty` bonuses (the feat's statadds: type Hide/Chain/Scale/Plate, value 0). */
  const armorFinesseTypesOf = computed(() => armorFinesseTypes(context.value.statBonuses.get('Armor Penalty')));

  const powerQueryClassName = computed(() => {
    const classEntry = classBundle.value.find(e => e.internalId === classInternalId.value);
    const parentId = classEntry?.specifics?.['_ParentClass'];
    if (parentId) {
      // Look up the parent class entry in the bundle (loaded as part of grant chain)
      const parentEntry = classBundle.value.find(e => e.internalId === parentId);
      if (parentEntry?.name) return parentEntry.name;
      // Fall back to nameMap
      const parentName = nameMap.value[parentId];
      if (parentName) return parentName;
    }
    return classEntry?.name || null;
  });

  /** Internal-ID counterpart of powerQueryClassName — the parent class ID for
   *  subclass variants (Skald → ID_FMP_CLASS_104/Bard), else the class's own
   *  ID. Used to substitute the `$$Class` macro in select categories. */
  const powerQueryClassId = computed(() => {
    const classEntry = classBundle.value.find(e => e.internalId === classInternalId.value);
    return classEntry?.specifics?.['_ParentClass'] || classInternalId.value;
  });

  /** For hybrid classes: the two component class names (e.g., ["Fighter", "Wizard"]).
   *  Derived from resolved Hybrid Class selections. Returns null for non-hybrid classes. */
  const hybridClassNames = computed((): [string, string] | null => {
    if (className.value !== 'Hybrid') return null;
    const keys = Object.keys(resolvedChoices.value).filter(k => k.startsWith('Hybrid Class:'));
    if (keys.length < 2) return null;
    const names = keys.map(k => {
      const id = resolvedChoices.value[k];
      const entry = choiceBundles.value.find(e => e.internalId === id);
      // "Hybrid Fighter" → "Fighter"
      return entry?.name?.replace('Hybrid ', '') || null;
    }).filter(Boolean) as string[];
    return names.length >= 2 ? [names[0], names[1]] : null;
  });

  /** Hybrid halves mapped for POWER QUERIES. Essentials hybrid halves
   *  (Hybrid Sentinel/Cavalier/Blackguard/Executioner/Binder) carry
   *  _ParentClass — their powers live under the PARENT class name in the
   *  data ("Druid", never "Sentinel"), so querying the raw half name
   *  matched zero rows and those slots rendered empty pickers (wave-2
   *  H1/H3). Same _ParentClass resolution as powerQueryClassName; the
   *  server's compound-family widening already applies on hybrid queries
   *  because ctxClassName is 'Hybrid'. Halves sharing a parent collapse
   *  to one query. */
  const hybridQueryClassNames = computed((): string[] | null => {
    if (className.value !== 'Hybrid') return null;
    const keys = Object.keys(resolvedChoices.value).filter(k => k.startsWith('Hybrid Class:'));
    if (keys.length < 2) return null;
    const names = keys.map(k => {
      const id = resolvedChoices.value[k];
      const entry = choiceBundles.value.find(e => e.internalId === id);
      if (!entry?.name) return null;
      const parentId = entry.specifics?.['_ParentClass'];
      if (parentId) {
        const parentName = choiceBundles.value.find(e => e.internalId === parentId)?.name
          || nameMap.value[parentId];
        if (parentName) return parentName;
      }
      return entry.name.replace('Hybrid ', '');
    }).filter(Boolean) as string[];
    if (names.length < 2) return null;
    return [...new Set(names)];
  });

  /** Extra classes whose UTILITY lists this character may pick from, via
   *  "PowersAsClass" textstrings (Order Adept's level-5 feature: a
   *  spellbook-less character "can choose wizard utility powers ... when
   *  you gain or retrain utility powers of that level"). The rule value is
   *  a class internal id; requires-gating (e.g. !spellbook) is already
   *  enforced by the interpreter before the textstring lands in
   *  textProperties. Scoped to utility slots — that is the only verified
   *  consumer (wave-2 H11); broaden only with a book in hand. */
  const POWERS_AS_CLASS_ALIASES: Record<string, string> = {
    // Community-data shim: "Order Adept Pseudoclass" exists in CB data only
    // as a MassAppend clone of every wizard utility. We never materialized
    // the clones (they would duplicate 100+ rows), so point it at Wizard.
    ID_FMP_CLASS_ORDER_ADEPT: 'ID_FMP_CLASS_9',
  };
  const powersAsClassNames = computed((): string[] => {
    const raw = context.value.textProperties.get('PowersAsClass');
    if (!raw) return [];
    return raw.split(/[,|\n]/)
      .map(s => s.trim())
      .filter(s => s.startsWith('ID_'))
      .map(id => nameMap.value[POWERS_AS_CLASS_ALIASES[id] ?? id])
      .filter((n): n is string => !!n && n !== className.value);
  });

  /** Persistent build advisories (free-edit philosophy: shown, never
   *  blocking). Lives in the STORE so both builder surfaces (/builder and
   *  the retired /builder-test preview) rendered the same list — toasts alone proved missable
   *  (a user built three same-class encounters without noticing). */
  /** How many slots of each usage this build actually earns at its level —
   *  class, race, paragon path, epic destiny and house-rule bonus slots all
   *  included, because `powerSlots` already is all of those. Empty while the
   *  bundles are still loading, which is why every consumer treats an absent
   *  schedule as "exclude nothing". */
  const earnedPowerSlotCounts = computed((): Record<string, number> => {
    const counts: Record<string, number> = {};
    for (const slot of powerSlots.value) counts[slot.usage] = (counts[slot.usage] ?? 0) + 1;
    // A usage with NO slots is only claimed as a zero once every power choice
    // is answered. Half-answered builds earn their slots through the choices
    // still open — a Warlock's at-wills come from the pact, so before it is
    // chosen the schedule has no At-Will key at all and a pick parked under
    // one must not be called illegal. Silence is the safe answer; an explicit
    // zero is a claim, and it is only made about a finished build.
    const powerChoiceOpen = pendingSelections.value
      .some(p => !p.optional && /power/i.test(p.selectionType ?? ''));
    if (!powerChoiceOpen) {
      for (const usage of ['At-Will', 'Encounter', 'Daily', 'Utility']) counts[usage] ??= 0;
    }
    return counts;
  });

  /** Is the earned-slot schedule safe to claim? A class must be chosen, the
   *  slots must have resolved, and no paragon-path / epic-destiny bundle may
   *  still be in flight — each of those would under-count, and an under-count
   *  reads downstream as "this legal pick is illegal". */
  const powerSlotScheduleKnown = computed(() =>
    !!classInternalId.value && powerSlots.value.length > 0 && pendingPathBundles.value === 0);

  /** Power picks and feats the build has not earned. They stay in the payload
   *  — nothing a player saved is discarded — but they are illegal, the
   *  builder says so, and the seat leaves them out. */
  const unearnedSelections = computed((): {
    powers: Array<{ slotKey: string; name: string }>; feats: Array<{ id: string; name: string }>;
  } => {
    const empty = { powers: [] as Array<{ slotKey: string; name: string }>, feats: [] as Array<{ id: string; name: string }> };
    // Nothing is judged until the schedule is real: a half-loaded build would
    // otherwise flag every pick it owns.
    if (!powerSlotScheduleKnown.value) return empty;
    const earned = earnedPowerSlotCounts.value;
    const powers = Object.entries(selectedPowerMap.value)
      .filter(([key]) => isUnearnedSlotKey(key, earned))
      .map(([slotKey, pick]) => ({ slotKey, name: pick?.name ?? 'Unknown power' }));
    const slots = featSlotCount.value;
    const feats = slots > 0
      ? selectedFeatList.value.slice(slots).map(f => ({ id: f.internalId || f.id, name: f.name }))
      : [];
    return { powers, feats };
  });

  /** Which saved numbers a re-save would change. Empty until a character is
   *  loaded from the cloud (a fresh build has nothing to be stale against)
   *  and empty while the build is still resolving. */
  const savedStampDrift = computed(() => {
    if (!loadedStamp.value || !ready.value || !classInternalId.value) return [];
    try { return stampDrift(loadedStamp.value, cachedStatsSnapshot()); }
    catch { return []; }
  });

  const buildAdvisories = computed((): Array<{ id: string; message: string }> => {
    const out: Array<{ id: string; message: string }> = [];

    // The saved stamp is what the sheet, the VTT and the party panel read; a
    // rule fix landed since the last save leaves it stale, and the delve has
    // been rolling the fresh numbers while the sheet showed the old ones.
    // Name them instead of leaving the player to find the mismatch.
    if (savedStampDrift.value.length > 0) {
      out.push({
        id: 'saved-stamp-drift',
        message: `Saving this character will update the numbers your sheet and the VTT show: ${describeDrift(savedStampDrift.value)}. The delve already uses the new ones.`,
      });
    }

    // Picks and feats beyond what the build earns. 60 of 940 community saves
    // hold a power in a slot the build never had (a level-1 Sorcerer with a
    // Utility pick) and 30 hold more feats than feat slots; all of them
    // restored, serialised and SEATED with nothing shown to the player.
    for (const p of unearnedSelections.value.powers) {
      out.push({
        id: `unearned-power-${p.slotKey}`,
        message: `${p.name} sits in ${p.slotKey}, a slot this build does not earn at level ${level.value}. It is kept in your character but left out of the sheet and any delve until the slot exists.`,
      });
    }
    for (const f of unearnedSelections.value.feats) {
      out.push({
        id: `unearned-feat-${f.id}`,
        message: `${f.name} is beyond your ${featSlotCount.value} feat slot${featSlotCount.value === 1 ? '' : 's'}. It is kept in your character but left out of the sheet and any delve until a slot is free.`,
      });
    }

    const parents = hybridClassNames.value?.map(c => c.toLowerCase());
    if (!parents || parents.length !== 2) return out;
    const title = (s: string) => s.replace(/\b\w/g, c => c.toUpperCase());
    const halfOfPick = (cls: string | null | undefined): string | undefined =>
      hybridHalfOf(cls, hybridClassNames.value, hybridQueryClassNames.value) ?? undefined;

    // Group slots by usage, mirroring the Powers step.
    const byUsage: Record<string, Array<{ slotLevel: number }>> = {};
    for (const slot of powerSlots.value) {
      (byUsage[slot.usage] ??= []).push(slot);
    }

    // PHB3 p.135 starting at-wills: one from each class, bound to the two
    // LEVEL-1 slots (psionic-augmentation at-wills at 3/7 choose freely).
    const awSlots = byUsage['At-Will'] ?? [];
    const l1Classes: string[] = [];
    let l1Empty = 0;
    awSlots.forEach((slot, i) => {
      if ((slot.slotLevel ?? 1) > 1) return;
      const sel = selectedPowerMap.value[`At-Will:${i}`];
      if (!sel) { l1Empty++; return; }
      // 0.8.351 (B-HYB2): an Essentials half's powers are filed under its parent class (Dread Smite is "Paladin" for a
      // hybrid blackguard) — read the half the power satisfies, as the Powers step and Retrain do.
      const cn = halfOfPick(sel.className);
      if (cn && parents.includes(cn)) l1Classes.push(cn);
    });
    if (l1Empty === 0 && l1Classes.length >= 2 && new Set(l1Classes).size === 1) {
      out.push({
        id: 'hybrid-atwill-pairing',
        message: `Hybrid rule (PHB3 p.135): your starting at-wills should include one from each class — both are ${title(l1Classes[0])}.`,
      });
    }

    // Category pairing for the other usages: with 2+ class powers in a
    // category, at least one must come from each class. Skill/racial
    // utilities are neutral.
    for (const usage of ['Encounter', 'Daily', 'Utility']) {
      const slots = byUsage[usage] ?? [];
      if (slots.length < 2) continue;
      const classes: string[] = [];
      let empty = 0;
      slots.forEach((_, i) => {
        const sel = selectedPowerMap.value[`${usage}:${i}`];
        if (!sel) { empty++; return; }
        const cn = halfOfPick(sel.className);
        if (cn && parents.includes(cn)) classes.push(cn);
      });
      if (empty === 0 && classes.length >= 2 && new Set(classes).size === 1) {
        out.push({
          id: `hybrid-${usage.toLowerCase()}-pairing`,
          message: `Hybrid rule (PHB3 p.135): with two or more ${usage.toLowerCase()} powers, at least one should come from each class — these are all ${title(classes[0])}.`,
        });
      }
    }
    return out;
  });

  /**
   * The discretionary ability increases a companion has earned and the
   * builder never offered.
   *
   * Martial Power p.39: a beast companion raises two ability scores by 1 at
   * 4th, 8th, 14th, 18th, 24th and 28th level. `companionProviders.ts` reads
   * those picks from the character's own
   * `Companion Ability Increase (Level N):<companion source id>:<i>` choices —
   * but nothing in the builder ever wrote such a key, and the Abilities step's
   * filter (`selectionType.startsWith('Ability Increase')`) excludes them by
   * name, so a level-14 Ranger's wolf never got its earned +1s.
   *
   * One row per earned level per live companion, shaped exactly like the
   * ability-increase selections the Abilities step already renders, so the
   * same slot-index picker drives both.
   */
  const companionAbilityIncreaseSelections = computed((): Array<{
    selectionType: string; sourceEntryId: string; count: number;
    level: number; companionId: string; companionName: string;
  }> => {
    const out: Array<{
      selectionType: string; sourceEntryId: string; count: number;
      level: number; companionId: string; companionName: string;
    }> = [];
    const earned = COMPANION_ABILITY_INCREASE_LEVELS.filter(l => l <= level.value);
    if (earned.length === 0) return out;
    for (const [selectionKey, companionId] of Object.entries(resolvedChoices.value)) {
      if (!selectionKey.startsWith('Companion:')) continue;
      const sourceEntryId = selectionKey.split(':')[1] ?? '';
      if (!sourceEntryId) continue;
      // Only a LIVE provider earns increases — an orphaned saved choice from a
      // class the character no longer has is not a companion (the same guard
      // companionProviderSnapshot applies before it stamps one).
      if (!context.value.pendingSelections.some(sel =>
        sel.selectionType === 'Companion' && sel.sourceEntryId === sourceEntryId)) continue;
      const companionName = nameMap.value[companionId] ?? 'your companion';
      for (const lvl of earned) {
        out.push({
          selectionType: `Companion Ability Increase (Level ${lvl})`,
          sourceEntryId, count: 2, level: lvl, companionId, companionName,
        });
      }
    }
    return out;
  });

  /** Earned companion increases with a slot still unanswered. */
  const companionAbilityIncreasesPending = computed(() =>
    companionAbilityIncreaseSelections.value.filter(sel => {
      for (let i = 0; i < sel.count; i++) {
        if (!resolvedChoices.value[`${sel.selectionType}:${sel.sourceEntryId}:${i}`]) return true;
      }
      return false;
    }));

  /** Everything the builder has to SAY about this character, in one list the
   *  summary renders: the standing rules advisories plus what an equipment add
   *  had to give up. `equipmentWarnings` had no reader at all — the forced
   *  implement replacement and the dropped name-only row were recorded and
   *  then shown to nobody. */
  const builderNotices = computed((): Array<{ id: string; message: string }> => [
    ...buildAdvisories.value,
    ...equipmentWarnings.value.map((message, i) => ({ id: `equipment-warning-${i}`, message })),
  ]);

  /** Display name with parent class for Essentials variants: "Protector (Druid)"
   *  For hybrids: "Hybrid Fighter / Wizard" */
  const classDisplayName = computed(() => {
    // Hybrid: show both component classes
    if (className.value === 'Hybrid' && hybridClassNames.value) {
      return `Hybrid ${hybridClassNames.value[0]} / ${hybridClassNames.value[1]}`;
    }
    const parent = powerQueryClassName.value;
    const name = className.value;
    return parent && parent !== name ? `${name} (${parent})` : name;
  });

  /** Deity display name (resolved from the internal ID stored in deityName). */
  const deityDisplayName = computed(() => {
    if (!deityName.value) return null;
    // deityName stores the internalId (e.g., ID_FMP_DEITY_5) since v0.3.003.
    // Resolve to the actual name via deityBundle or nameMap.
    const entry = deityBundle.value.find(e => e.internalId === deityName.value);
    if (entry?.name) return entry.name;
    return nameMap.value[deityName.value] || null;
  });

  /** Bug 3 MVP: display names for the additional deities (prereq-only). */
  const additionalDeityNames = computed(() => {
    return additionalDeityIds.value
      .map(id => nameMap.value[id] || null)
      .filter((n): n is string => !!n);
  });

  /** Race name. */
  const raceName = computed(() => {
    const raceEntry = raceBundle.value.find(e => e.internalId === raceInternalId.value);
    return raceEntry?.name || null;
  });

  /** 0.8.349 (mbumQVDrRrw3bh70cchN): the chosen path's / destiny's own name, read off its loaded bundle as
   *  the race and class are — the official name map does not know a homebrew id, and the sheet printed its category
   *  label ("Paragon Path: Paragon Path"). The name map is the fallback while the bundle is still loading. */
  const paragonPathName = computed(() => {
    const id = paragonPathInternalId.value;
    if (!id) return null;
    return paragonPathBundle.value.find(e => e.internalId === id)?.name || nameMap.value[id] || null;
  });
  const epicDestinyName = computed(() => {
    const id = epicDestinyInternalId.value;
    if (!id) return null;
    return epicDestinyBundle.value.find(e => e.internalId === id)?.name || nameMap.value[id] || null;
  });

  // ── Save / Load ──────────────────────────────────────────

  /**
   * Serialize the current character's CHOICES to a payload.
   * No derived values — those are recomputed by the interpreter on load.
   */
  /**
   * Migrate a V1/V2 character payload to V3 format.
   * Resolves entry IDs → internal IDs via API, maps selections.
   */
  async function migrateV1Payload(v1: Record<string, any>): Promise<Record<string, any> | null> {
    try {
      // Collect all entry IDs that need resolving
      const allIds: string[] = [
        v1.raceId, v1.classId, v1.hybridClassId,
        v1.paragonPathId, v1.epicDestinyId,
        ...(v1.selectedPowerIds ?? []),
        ...(v1.selectedFeatIds ?? []),
        ...(v1.selectedEquipmentIds ?? []),
      ].filter(Boolean);

      // Batch resolve to internal IDs
      let idMap = new Map<string, { internalId: string; name: string; category: string }>();
      if (allIds.length > 0) {
        const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
        const url = BASE ? `${BASE}/api/builder/resolve-ids` : '/api/builder/resolve-ids';
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: allIds }),
        });
        if (res.ok) {
          const data = await res.json();
          for (const e of data.entries) {
            idMap.set(e.id, { internalId: e.internalId, name: e.name, category: e.category });
          }
        }
      }

      const resolve = (entryId: string | null) => entryId ? idMap.get(entryId)?.internalId ?? null : null;

      // Map powers: V1 has flat arrays, V3 has slotted map
      const powerIds: string[] = v1.selectedPowerIds ?? [];
      const powerNames: string[] = v1.selectedPowerNames ?? [];
      const selectedPowers: Record<string, { id: string; internalId: string; name: string }> = {};
      // Group by usage — we don't know usage from V1, so just assign sequentially
      let atWillIdx = 0, encIdx = 0, dailyIdx = 0, utilIdx = 0;
      for (let i = 0; i < powerIds.length; i++) {
        const pid = powerIds[i];
        const resolved = idMap.get(pid);
        if (!resolved) continue;
        // Guess slot from category or just assign sequentially
        const name = resolved.name || powerNames[i] || 'Unknown';
        const key = `power:${i}`;
        selectedPowers[key] = { id: pid, internalId: resolved.internalId, name };
      }

      // Map feats
      const featIds: string[] = v1.selectedFeatIds ?? [];
      const featNames: string[] = v1.selectedFeatNames ?? [];
      const selectedFeats = featIds.map((fid, i) => {
        const resolved = idMap.get(fid);
        return {
          id: fid,
          internalId: resolved?.internalId ?? fid,
          name: resolved?.name ?? featNames[i] ?? 'Unknown',
        };
      });

      // Map equipment
      const equipIds: string[] = v1.selectedEquipmentIds ?? [];
      const equipNames: string[] = v1.selectedEquipmentNames ?? [];
      const selectedEquipment = equipIds.map((eid, i) => {
        const resolved = idMap.get(eid);
        return {
          id: eid,
          internalId: resolved?.internalId ?? eid,
          name: resolved?.name ?? equipNames[i] ?? 'Unknown',
          equippedSlot: eid === v1.equippedArmorId ? 'armor'
            : eid === v1.equippedWeaponId ? 'mainHand'
            : eid === v1.equippedOffhandId ? 'offHand'
            : undefined,
        };
      });

      return {
        version: 3,
        level: v1.level ?? 1,
        raceInternalId: resolve(v1.raceId),
        classInternalId: resolve(v1.classId),
        paragonPathInternalId: resolve(v1.paragonPathId),
        epicDestinyInternalId: resolve(v1.epicDestinyId),
        baseAbilities: v1.baseScores ?? { Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10 },
        resolvedChoices: {},
        trainedSkills: v1.trainedSkills ?? [],
        selectedPowers: selectedPowers,
        selectedFeats: selectedFeats,
        selectedEquipment: selectedEquipment,
        customBonuses: [],
        bonusEntries: [],
        abilityOverrides: {},
        goldOverride: null,
        characterNotes: v1.version === 1 ? 'Migrated from V1 builder' : 'Migrated from V2 builder',
        alignment: v1.alignment ?? 'Unaligned',
        backgroundName: v1.backgroundName ?? '',
        deityName: v1.deityName ?? '',
        classBaseKeyAbilities: '',
        buildKeyAbilities: '',
      };
    } catch (e) {
      console.error('V1 migration failed:', e);
      return null;
    }
  }

  /** Packs edited since this character's homebrew snapshot was taken. */
  const homebrewUpdatesAvailable = ref<Array<{ id: string; name: string }>>([]);

  /**
   * Pull fresh homebrew content for this character: evict caches, re-resolve
   * every referenced entry live, then rebuild the character from its own
   * payload (which re-snapshots from the now-fresh cache). Explicit user
   * action only — never automatic.
   */
  async function refreshHomebrewContent(): Promise<void> {
    const updated = homebrewUpdatesAvailable.value;
    if (updated.length === 0) return;
    for (const p of updated) evictHomebrewPack(p.id);
    evictHomebrewBundles();
    const ids = collectHomebrewIds();
    await Promise.all(ids.map(id => resolveHomebrewBundle(id).catch(() => [])));
    homebrewUpdatesAvailable.value = [];
    await restoreFromPayload(serializePayload(), characterName.value, charId.value);
  }

  /** Every homebrew id the current character references. */
  function collectHomebrewIds(): string[] {
    const ids = [
      raceInternalId.value,
      classInternalId.value,
      paragonPathInternalId.value,
      epicDestinyInternalId.value,
      ...Object.values(selectedPowerMap.value).map(p => p.internalId || p.id),
      ...selectedFeatList.value.map(f => f.internalId || f.id),
      ...selectedEquipmentList.value.map(e => e.internalId || e.id),
      // S11 (E2): a homebrew enchantment attached to an official base is a
      // homebrew element of the character too — the snapshot, the pack badge
      // and the clone's usedHomebrewPacks must carry it.
      ...selectedEquipmentList.value.map(e => e.enchantment?.internalId || e.enchantment?.id || ''),
      ...Object.values(resolvedChoices.value),
      // 0.8.342: a homebrew theme, background or deity, and whatever homebrew entry the build was GRANTED
      // (a theme's own power), are homebrew elements of the character too. Without them the save carried no copy, so
      // another seat at the table (or this one, once the pack went private) lost the theme and its power.
      themeName.value,
      backgroundName.value,
      deityName.value,
      ...[...grantedIds.value],
    ];
    return [...new Set(ids.filter((id): id is string => isHomebrewId(id)))];
  }

  /**
   * Snapshot of used homebrew entries, embedded in the payload so the
   * character keeps working if the pack is later deleted, made private,
   * or viewed by someone without access (DM, public page, VTT).
   */
  function buildHomebrewSnapshot(payload?: Record<string, unknown>): { entries: unknown[]; packs: Array<{ id: string; name: string }>; snapshotAt: number } | undefined {
    const ids = collectHomebrewIds();
    if (ids.length === 0) return undefined;
    // 0.8.342: a part-imported entry's bundle carries its whole pack; the save keeps the elements this character uses
    // (what is granted, and the picks the payload names). Without a payload (the pack list only), everything cached.
    const entries = payload ? homebrewSnapshotEntries(ids, payloadIdTokens(payload)) : getCachedHomebrewEntries(ids);
    const packs = new Map<string, string>();
    for (const id of ids) {
      const parsed = parseHomebrewId(id);
      if (!parsed) continue;
      const entry = entries.find(e => e.internalId.startsWith(id));
      const name = entry?.specifics?.[HOMEBREW_MARKER];
      // Never let an unresolved entry's fallback clobber a real pack name.
      if (name && name !== 'Homebrew') packs.set(parsed.packId, name);
      else if (!packs.has(parsed.packId)) packs.set(parsed.packId, 'Homebrew');
    }
    return {
      entries,
      packs: [...packs.entries()].map(([id, name]) => ({ id, name })),
      // Lets the builder detect "pack changed since this character was saved"
      snapshotAt: Date.now(),
    };
  }

  function serializePayload(): Record<string, unknown> {
    const payload: Record<string, unknown> = {
      version: 3,
      payloadRev: PAYLOAD_REV,
      // What the equipment-details service was emitting into these rows'
      // rawRules. Marks the refresh so it happens once: a save carrying the
      // current rev is not re-fetched on its next load.
      itemRulesRev: itemRulesRev.value,
      level: level.value,
      raceInternalId: raceInternalId.value,
      classInternalId: classInternalId.value,
      paragonPathInternalId: paragonPathInternalId.value,
      epicDestinyInternalId: epicDestinyInternalId.value,
      baseAbilities: { ...baseAbilities.value },
      // 0.8.331: a Skill Training pick whose source entry left the build is not written back
      // (utils/orphanedChoices.ts) — only once the build's bundles have loaded, so a live one is never dropped.
      resolvedChoices: choiceSourcesSettled && liveChoiceSources
        ? withoutChoiceKeys(resolvedChoices.value, orphanedSkillTrainingKeys(resolvedChoices.value, liveChoiceSources))
        : { ...resolvedChoices.value },
      trainedSkills: [...trainedSkillNames.value],
      selectedPowers: { ...selectedPowerMap.value },
      selectedFeats: [...selectedFeatList.value],
      // The slot schedule this build earns, so every consumer of the saved
      // payload (sheet, delve seat, VTT, exports) can tell a pick the build
      // owns from one it never earned. Written only when the schedule is
      // real; an absent field means "exclude nothing", which is what every
      // save made before this field has always got.
      ...(powerSlotScheduleKnown.value
        ? { earnedPowerSlots: { ...earnedPowerSlotCounts.value } } : {}),
      ...(powerSlotScheduleKnown.value && featSlotCount.value > 0
        ? { earnedFeatSlots: featSlotCount.value } : {}),
      selectedEquipment: selectedEquipmentList.value.map(e => {
        // Strip undefined at the top level AND inside the nested enchantment
        // record — Firestore rejects undefined anywhere, and pre-fix saves
        // may still carry one from the enchant flow.
        const { enchantment, augment, ...rest } = e;
        const top: Record<string, unknown> = Object.fromEntries(
          Object.entries(rest).filter(([, v]) => v !== undefined));
        if (enchantment && typeof enchantment === 'object') {
          top.enchantment = Object.fromEntries(
            Object.entries(enchantment).filter(([, v]) => v !== undefined));
        }
        if (augment && typeof augment === 'object') {
          top.augment = Object.fromEntries(
            Object.entries(augment).filter(([, v]) => v !== undefined));
        }
        return top;
      }),
      classBaseKeyAbilities: classBaseKeyAbilities.value,
      buildKeyAbilities: buildKeyAbilities.value,
      customBonuses: [...customBonuses.value],
      acquiredRituals: [...acquiredRituals.value],
      ...(grantedEquipmentSeen.value.length ? { grantedEquipmentSeen: [...grantedEquipmentSeen.value] } : {}),
      ...(appliedGiftIds.value.length ? { giftsApplied: [...appliedGiftIds.value] } : {}),
      ...(powerSwapHistory.value.length ? { powerSwapHistory: powerSwapHistory.value.map(s => ({ ...s })) } : {}),
      ...(grantedPowerSwaps.value.length ? { grantedPowerSwaps: serializeGrantedPowerSwaps(grantedPowerSwaps.value) } : {}),
      bonusEntries: [...bonusEntries.value],
      abilityOverrides: { ...abilityOverrides.value },
      goldOverride: goldOverride.value,
      startingGold: startingGold.value,
      // ALWAYS written, both of them — never spread-omitted. saveCharacter
      // merges into the cloud doc, so a key left out of the payload keeps
      // whatever the doc already holds: dropping the last coin entry (or
      // switching off the DMG1 budget) saved a payload with no such key and
      // the old value came back on the next load. `null` and `[]` are
      // concrete "there is none" values Firestore accepts; `undefined` is
      // the one thing it rejects, and neither of these is ever that.
      // The RESOLVED preset, never null: an unsaved character's default
      // (DMG above level 1) is decided by the level it is saved at, and
      // from then on a level change never moves the budget (a new level-1
      // character must not gain ~1,740 gp on its first level-up). null is
      // what pre-0.8.317 saves hold, and they load as the site standard.
      startingGoldMode: effectiveStartingGoldMode.value,
      coinLedger: coinLedger.value.map(e => ({ ...e, delta: { ...e.delta } })),
      // Always written (the merge-save rule above): an emptied inventory must
      // not bring back the old layout on the next load.
      inventoryLayout: serializeLayout(inventoryLayout.value),
      campaignSetting: campaignSetting.value ?? null,
      campaignWorlds: [...campaignWorlds.value],
      settingFilter: settingFilter.value,
      sourceExceptions: { allow: [...sourceExceptions.value.allow], ban: [...sourceExceptions.value.ban] },
      biography: normalizeBiography(biography.value),
      characterNotes: characterNotes.value,
      skillTrainingOverride: skillTrainingOverride.value,
      featPrereqOverride: featPrereqOverride.value,
      hybridPairingOverride: hybridPairingOverride.value,
      // Spread-omit, never `undefined`: Firestore setDoc rejects undefined
      // field values — `abilityPicks: undefined` broke every cloud save
      // for characters without a pick (Discord, within hours of
      // 0.8.192).
      ...(Object.keys(abilityPicks.value).length ? { abilityPicks: { ...abilityPicks.value } } : {}),
      inherentBonuses: inherentBonuses.value,
      // 0.8.341 (FiGQMtGgG7X6uovjrrjO — "Can't remove bonus feat slots"): ALWAYS written, zero included. These two
      // were spread-omitted at zero, and a field left out of the payload is a field the cloud document KEEPS — so a house-rule
      // slot taken back to 0 came back as 1 on every reload. 0 and {} are legal values; only `undefined` is refused.
      bonusPowerSlots: { ...bonusPowerSlots.value },
      bonusFeatSlots: bonusFeatSlots.value,
      kiFocusAttunement: kiFocusAttunement.value,
      // Always written (false included): a field left out of the payload is one the cloud document keeps.
      kiFocusDetuned: kiFocusDetuned.value,
      ...(characterTemplate.value ? { characterTemplate: { ...characterTemplate.value } } : {}),
      ...(floatingRacialBonuses.value ? { floatingRacialBonuses: { ...floatingRacialBonuses.value } } : {}),
      ...(customProficiencies.value.length > 0 ? { customProficiencies: [...customProficiencies.value] } : {}),
      powerTextOverrides: { ...powerTextOverrides.value },
      // ALWAYS written, even empty. A field left out of the payload is a field the cloud document KEEPS, so
      // spread-omitting it meant the stat block's Reset could never clear an edit that had already saved
      // (caught in the browser: the hidden trait came back after every reload). Empty arrays and an empty map
      // are legal Firestore values — only `undefined` is not.
      statBlockOverrides: {
        hidden: [...statBlockOverrides.value.hidden],
        shown: [...statBlockOverrides.value.shown],
        text: { ...statBlockOverrides.value.text },
      },
      alignment: alignment.value,
      backgroundName: backgroundName.value,
      deityName: deityName.value,
      additionalDeityIds: [...additionalDeityIds.value],
      ...(additionalBackgroundNames.value.length ? { additionalBackgroundNames: [...additionalBackgroundNames.value] } : {}),
      themeName: themeName.value,
    };
    const homebrewSnapshot = runtime?.headless ? null : buildHomebrewSnapshot(payload);
    return homebrewSnapshot ? { ...payload, homebrewSnapshot } : payload;
  }

  /**
   * Save the character to Firestore.
   * Creates a new document if charId is null, updates if existing.
   */
  async function save(): Promise<string | null> {
    const auth = useAuthStore();
    saveError.value = null;
    if (!auth.isSignedIn || !auth.currentUser?.uid) {
      saveError.value = 'Sign in to save characters';
      return null;
    }

    // Integrity guard: a payload with selections but no core race/class ids
    // loads as a blank sheet ("save needs repair"). Never overwrite a cloud
    // doc with such a payload — this is how the corrupt saves got written.
    // A truly fresh character (nothing picked yet) has nothing to save either.
    // The refusal is saveError, not the page's `error` (that replaced the whole builder and outlived New).
    const refusal = emptySaveRefusal({ raceInternalId: raceInternalId.value, classInternalId: classInternalId.value });
    if (refusal) {
      saveError.value = refusal;
      return null;
    }

    saving.value = true;
    // Pin the starting-gold default at the level it is saved at (the
    // payload writes the same resolved value) — see serializePayload.
    if (startingGoldMode.value == null) startingGoldMode.value = effectiveStartingGoldMode.value;

    // A path/destiny bundle chosen a moment ago may still be landing; its
    // slots belong in this save's schedule.
    await settlePathBundles();

    // Derived-stats snapshot: the VTT, DM party panel, and share cards read
    // these without re-running the interpreter. This save path (the builder's
    // own Save button — the PRIMARY path) historically never wrote them, so
    // most saved characters fell back to defaults everywhere downstream.
    // Guarded per-field; failures log instead of silently dropping the block.
    let cachedStats;
    try {
      cachedStats = cachedStatsSnapshot();
    } catch (e) {
      console.warn('[save] cachedStats snapshot failed — saving without it:', e);
    }
    if (cachedStats) { const pu = await poisonUseSnapshot(); if (pu) (cachedStats as { poisonUse?: unknown }).poisonUse = pu; }

    try {
      const id = await firestoreSave(auth.currentUser.uid, charId.value, {
        name: characterName.value || 'Unnamed Character',
        level: level.value,
        raceName: raceName.value,
        // Hybrids display as 'Hybrid Shaman / Warlord', not just 'Hybrid' —
        // this name shows on character lists, party panels, and share cards.
        className: classDisplayName.value || className.value,
        payload: serializePayload(),
        cachedStats,
        // Always written (possibly []) so removing homebrew clears the badge.
        usedHomebrewPacks: buildHomebrewSnapshot()?.packs ?? [],
      });
      charId.value = id;
      lastSaved.value = new Date();
      clearAutosave(); // Saved to cloud — clear crash recovery
      try { localStorage.setItem('heroic4e_last_char_id', id); } catch { /* fine */ }
      logAnalyticsEvent('character_save', {
        level: level.value,
        class_name: className.value ?? 'none',
        race_name: raceName.value ?? 'none',
      });
      return id;
    } catch (e: any) {
      saveError.value = e.message || 'Failed to save character';
      return null;
    } finally {
      saving.value = false;
    }
  }

  /**
   * Load a character from Firestore by ID.
   * Restores all choices and recomputes the interpreter context.
   */
  /**
   * Restore character state from a serialized V3 payload.
   * Used by load() (Firestore), public character page, and autosave restore.
   */
  async function restoreFromPayload(
    payload: Record<string, any>,
    name: string,
    id: string | null = null,
  ): Promise<boolean> {
    if (!payload) {
      error.value = 'No character data';
      return false;
    }
    ++recipeProviderRevision;
    selectedRecipeProviders.value = [];
    recipeProviderCache.clear();
    selectedPowerGrantRoots.value = [];
    selectedPowerGrantEntries.value = [];
    selectedPowerGrantCache.clear();
    observedSelectedPowerIds.clear();
    // Any direct restore is the viewer's OWN context (drafts, imports,
    // own loads) — load() re-flags foreign characters after this returns.
    viewingReadOnly.value = false;
    foreignStampNote.value = null;
    readOnlyCharId.value = null;

    // Heal-on-load: numbered payload migrations upgrade older saves to the
    // current shape (utils/payloadMigrations.ts). Never asks the user.
    payload = migratePayload(payload).payload;

    // Seed the homebrew cache from the saved snapshot BEFORE any bundle
    // loads — this is what lets a character open when its pack is private,
    // deleted, or the viewer isn't subscribed.
    if (!runtime?.headless && Array.isArray(payload.homebrewSnapshot?.entries)) {
      try { seedHomebrewCache(payload.homebrewSnapshot.entries); } catch { /* corrupt snapshot — live fetch will try */ }
      // Background: flag packs updated since this character was saved, so
      // the builder can offer a one-click refresh (never silent — mid-
      // campaign edits shouldn't change characters without the player).
      homebrewUpdatesAvailable.value = [];
      void findUpdatedPacks(payload.homebrewSnapshot.packs ?? [], payload.homebrewSnapshot.snapshotAt)
        .then(u => { homebrewUpdatesAvailable.value = u; })
        .catch(() => {});
    } else {
      homebrewUpdatesAvailable.value = [];
    }

    // Migrate V1/V2 payloads to V3 format
    if (payload.version !== 3) {
      const migrated = await migrateV1Payload(payload);
      if (!migrated) {
        error.value = 'Could not migrate old character format';
        return false;
      }
      Object.assign(payload, migrated);
    }

    // Restore identity
    charId.value = id;
    // The autosave carries its draft's local id; a cloud load or an import is a new draft.
    draftId.value = typeof payload._draftId === 'string' && payload._draftId ? payload._draftId : newDraftId();
    characterName.value = name || '';
    level.value = payload.level || 1;
    baseAbilities.value = payload.baseAbilities || { Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10 };
    resolvedChoices.value = payload.resolvedChoices || {};
    choiceSourcesSettled = false;
    const restoreGen = ++choiceRestoreGen;
    const sourceLoads: Array<Promise<boolean>> = [];
    trainedSkillNames.value = payload.trainedSkills || [];
    // Every pick comes back in the slot it was saved in. 0.8.349 (q3x1XcOywpW4uTX0gTuE): the load used
    // to renumber each usage's picks 0, 1, 2… to heal picks saved past today's slot layout (Sariel's Frigid Blade at
    // At-Will:2 with two live slots) — and so moved a level-7 pick into an empty level-3 slot. That
    // heal now runs once the slot schedule is known and moves ONLY a pick past the earned slots, into an empty one
    // (stripOrphanedChoicesAfterLoad → utils/slotKeys.ts).
    const rawPowers: Record<string, { id: string; internalId: string; name: string; className?: string }> =
      payload.selectedPowers || {};
    selectedPowerMap.value = { ...rawPowers };
    selectedFeatList.value = payload.selectedFeats || [];
    // Bug #7: load rule bundles for restored feats so their selects/grants
    // re-evaluate when the context recomputes. Fire-and-forget — recompute
    // re-runs once the bundles arrive.
    {
      const featIds = (payload.selectedFeats || [])
        .map((f: { internalId?: string }) => f.internalId)
        .filter(Boolean) as string[];
      if (featIds.length > 0) {
        const featsLoad = loadEntryBundles(featIds)
          .then(bundle => { runtime?.assertActive(); featBundles.value = bundle; recompute(); return true; })
          .catch(() => { featBundles.value = []; return false; });
        sourceLoads.push(featsLoad);
        background('feats', featsLoad);
      } else {
        featBundles.value = [];
      }
    }
    selectedEquipmentList.value = normalizeLegacySlots(payload.selectedEquipment || []);
    equipmentWarnings.value = [];
    // What the equipment-details service was emitting when this save was
    // written. Absent on every save made before the stamp existed, which is
    // exactly the set whose item rules need bringing forward once.
    itemRulesRev.value = Number.isInteger(payload.itemRulesRev) ? payload.itemRulesRev : 0;
    loadedStamp.value = null;
    // Self-heal name-only rows in the background (pre-v0.6.127 imports) —
    // never ask users to re-import or rebuild to pick up data fixes.
    if (runtime) await runtime.track('equipment healing', healEquipmentRows());
    else background('equipment healing', healEquipmentRows());
    // A background whose printed benefit this save does not carry yet (0.8.358): the builder's alone.
    if (!runtime) void attachBackgroundBenefit(true);
    sessionEffectOverrides.value = {}; // session state never persists into a load
    classBaseKeyAbilities.value = payload.classBaseKeyAbilities || '';
    buildKeyAbilities.value = payload.buildKeyAbilities || '';
    customBonuses.value = payload.customBonuses || [];
    acquiredRituals.value = payload.acquiredRituals || [];
    grantedEquipmentSeen.value = Array.isArray(payload.grantedEquipmentSeen) ? payload.grantedEquipmentSeen.filter((x: unknown): x is string => typeof x === 'string') : [];
    appliedGiftIds.value = Array.isArray(payload.giftsApplied) ? payload.giftsApplied.filter((x: unknown): x is string => typeof x === 'string') : [];
    powerSwapHistory.value = (Array.isArray(payload.powerSwapHistory) ? payload.powerSwapHistory : [])
      .filter((s: Record<string, unknown>) => s && typeof s.internalId === 'string' && typeof s.replacedInternalId === 'string'
        && Number.isInteger(s.level) && Number.isInteger(s.replacedLevel))
      .map((s: Record<string, unknown>) => ({
        level: s.level as number, internalId: s.internalId as string, name: String(s.name ?? ''),
        replacedInternalId: s.replacedInternalId as string, replacedName: String(s.replacedName ?? ''), replacedLevel: s.replacedLevel as number,
      }));
    grantedPowerSwaps.value = readGrantedPowerSwaps(payload.grantedPowerSwaps);
    // Normalize bonus entries: legacy (v1/v2-era) saves can carry entries
    // without a category, which crashed the Customize panel's render
    // (categoryLabel → undefined.includes). Default missing fields and drop
    // entries with no usable id.
    bonusEntries.value = (payload.bonusEntries || [])
      .map((e: any) => ({
        id: String(e?.id ?? e?.internalId ?? ''),
        internalId: String(e?.internalId ?? e?.id ?? ''),
        name: String(e?.name ?? 'Unknown entry'),
        category: String(e?.category ?? ''),
      }))
      .filter((e: { id: string }) => e.id !== '');
    // Load rule bundles for restored bonus entries so they re-apply on this
    // device too. Fire-and-forget — recompute re-runs when they arrive.
    {
      const beIds = bonusEntries.value
        .filter(e => !e.id.startsWith('condition:'))
        .map(e => e.internalId || e.id)
        .filter(Boolean);
      if (beIds.length > 0) {
        const bonusLoad = loadEntryBundles(beIds)
          .then(bundle => { runtime?.assertActive(); bonusEntryBundles.value = bundle; recompute(); return true; })
          .catch(() => { bonusEntryBundles.value = []; return false; });
        sourceLoads.push(bonusLoad);
        background('bonus entries', bonusLoad);
      } else {
        bonusEntryBundles.value = [];
      }
    }
    abilityOverrides.value = payload.abilityOverrides || {};
    goldOverride.value = payload.goldOverride ?? null;
    startingGold.value = payload.startingGold ?? null;
    startingGoldMode.value = loadStartingGoldMode((payload as { startingGoldMode?: unknown }).startingGoldMode);
    coinLedger.value = normalizeLedger((payload as { coinLedger?: unknown }).coinLedger);
    inventoryLayout.value = normalizeLayout((payload as { inventoryLayout?: unknown }).inventoryLayout);
    campaignWorlds.value = readSavedWorlds(payload as { campaignWorlds?: unknown; campaignSetting?: unknown }, settingWorldIds) as CampaignSetting[];
    settingFilter.value = (payload as { settingFilter?: unknown }).settingFilter === true;
    sourceExceptions.value = normalizeSourceExceptions((payload as { sourceExceptions?: unknown }).sourceExceptions);
    biography.value = normalizeBiography((payload as { biography?: unknown }).biography);
    characterNotes.value = payload.characterNotes || '';
    skillTrainingOverride.value = payload.skillTrainingOverride === true;
    featPrereqOverride.value = payload.featPrereqOverride === true;
    hybridPairingOverride.value = (payload as { hybridPairingOverride?: boolean }).hybridPairingOverride === true;
    const rawPicks = (payload as { abilityPicks?: Record<string, string> }).abilityPicks;
    abilityPicks.value = rawPicks && typeof rawPicks === 'object' ? { ...rawPicks } : {};
    inherentBonuses.value = payload.inherentBonuses || false;
    bonusPowerSlots.value = { ...((payload as { bonusPowerSlots?: Record<string, number> }).bonusPowerSlots ?? {}) };
    bonusFeatSlots.value = (payload as { bonusFeatSlots?: number }).bonusFeatSlots ?? 0;
    kiFocusAttunement.value = (payload as { kiFocusAttunement?: boolean }).kiFocusAttunement ?? false;
    kiFocusDetuned.value = (payload as { kiFocusDetuned?: boolean }).kiFocusDetuned === true;
    characterTemplate.value = (payload as { characterTemplate?: { id: 'ghost'; causeOfDeath?: string } }).characterTemplate ?? null;
    floatingRacialBonuses.value = (payload as { floatingRacialBonuses?: { first: string; second: string } }).floatingRacialBonuses ?? null;
    customProficiencies.value = (payload as { customProficiencies?: string[] }).customProficiencies ?? [];
    powerTextOverrides.value = payload.powerTextOverrides || {};
    {
      const sbo = (payload as { statBlockOverrides?: { hidden?: string[]; shown?: string[]; text?: Record<string, string> } }).statBlockOverrides;
      statBlockOverrides.value = { hidden: [...(sbo?.hidden ?? [])], shown: [...(sbo?.shown ?? [])], text: { ...(sbo?.text ?? {}) } };
    }
    alignment.value = payload.alignment || 'Unaligned';
    backgroundName.value = payload.backgroundName || '';
    deityName.value = payload.deityName || '';
    additionalDeityIds.value = Array.isArray((payload as any).additionalDeityIds)
      ? [...((payload as any).additionalDeityIds as string[])]
      : [];
    additionalBackgroundNames.value = Array.isArray((payload as any).additionalBackgroundNames)
      ? [...((payload as any).additionalBackgroundNames as string[])]
      : [];
    themeName.value = payload.themeName || '';

    // Load entry bundles for race/class/path/destiny/theme/background/deity.
    // themeName / backgroundName / deityName hold an internal id on saves that
    // picked one from the compendium and a DISPLAY STRING on saves that typed
    // one ("Elf - Urban Elf"). The string used to join the id list unfiltered,
    // one line above the filter resolvedChoices already gets: the source was
    // asked for a root by that name, answered with nothing, and
    // createCharacterSnapshotData threw "Missing rule bundle root" — so a save
    // that opens perfectly in the builder could not be seated at all. Same
    // id-shape filter for all three.
    const bundleRoot = (v: unknown): string | null =>
      typeof v === 'string' && (v.startsWith('ID_') || isHomebrewId(v)) ? v : null;
    const themeRoot = bundleRoot(payload.themeName);
    const backgroundRoot = bundleRoot(payload.backgroundName);
    const deityRoot = bundleRoot(payload.deityName);
    const bundleIds = [
      payload.raceInternalId,
      payload.classInternalId,
      payload.paragonPathInternalId,
      payload.epicDestinyInternalId,
      themeRoot,
      backgroundRoot,
      deityRoot,
      // 0.8.361 (0ArVfL6O): a deity also worshipped brings its domains, so its element is loaded too.
      ...additionalDeityIds.value.map(bundleRoot),
    ].filter(Boolean) as string[];

    // Also load bundles for resolved choice entries. Choice values are a
    // mixed bag — entry ids alongside plain strings ("Wis", "Heal",
    // "class") — and only entry-shaped ids have bundles to fetch.
    // A race bonus-pick record (`Feat:<trait>` → a TAKEN feat's id) is
    // bookkeeping, not a choice tree (utils/raceBonusPicks.ts): the feat loads
    // with the feat list. Loading it here as well put the feat's chain into the
    // race / class / choice bundles below (one shared list), so its picks
    // showed on the Race and Class steps (0.8.330, 
    // ITbF1hcMmEYDz40rT8CF — the mirror of the Feats-step leak).
    const restoredFeatIds = new Set(((payload.selectedFeats || []) as Array<{ internalId?: string }>)
      .map(f => f.internalId).filter((id): id is string => !!id));
    const choiceIds = (Object.entries(payload.resolvedChoices || {}) as Array<[string, unknown]>)
      .filter(([key, v]) => typeof v === 'string' && (v.startsWith('ID_') || isHomebrewId(v))
        && !isBonusPickRecord(key, v, restoredFeatIds))
      .map(([, v]) => v as string);
    const allIds = [...bundleIds, ...choiceIds];

    // Identity ids restore synchronously, BEFORE any network. Bundle fetches
    // used to run first, so a failed fetch left race/class null with every
    // other field populated — the "characters becoming unloadable" state.
    if (payload.raceInternalId) raceInternalId.value = payload.raceInternalId;
    if (payload.classInternalId) classInternalId.value = payload.classInternalId;
    // 0.8.361 (qjhGigYV5ossSKS1D8Iw): a character with NO paragon path or epic destiny clears the store's.
    // These two were only ever assigned when the save carried one, so a heroic-tier character opened after an epic
    // one kept that one's path and destiny in memory — unseen below level 11, then granted, shown and SAVED as its own
    // once it was levelled up (a warlock found itself a Pathfinder and a Primal Avatar, a ranger|barbarian's).
    paragonPathInternalId.value = payload.paragonPathInternalId || null;
    epicDestinyInternalId.value = payload.epicDestinyInternalId || null;
    if (!payload.paragonPathInternalId) paragonPathBundle.value = [];
    if (!payload.epicDestinyInternalId) epicDestinyBundle.value = [];

    if (allIds.length > 0) {
      const allEntries = await loadEntryBundles(allIds);

      if (payload.raceInternalId) {
        raceBundle.value = allEntries;
      }
      if (payload.classInternalId) {
        classBundle.value = allEntries;
      }
      // 0.8.363 (Eo3NlqEuhZNEwEHFtmeh): the path, the destiny, the theme and the background each hold their OWN
      // chain, as they do when picked (setParagonPath & co. load one root). They were handed the whole restore list, so
      // after a reload the Paragon step's choice panel (InlineChoices source-bundle="paragon") listed every race and
      // class pick — a genasi battlemind's Morninglord showed Elemental Manifestation, Build and Psionic Study under
      // the path — and so did the Epic step and the Details step's theme and background panels; the path switch
      // warning counted those picks as the path's, and the pending badges sent them to the wrong step. The batch has
      // just cached every root's own chain (api/interpreter splitBundleByRoot), so these reads cost nothing. The race,
      // class and choice bundles keep the whole list: the race and class steps scope their panels themselves, and
      // the union of the bundles is what evaluation reads.
      const ownChain = async (root: string): Promise<EntryWithRules[]> => {
        try {
          const chain = await loadEntryBundle(root);
          return chain.some(e => e.internalId === root) ? chain : allEntries;
        } catch { return allEntries; }
      };
      if (payload.paragonPathInternalId) {
        paragonPathBundle.value = await ownChain(payload.paragonPathInternalId);
      }
      if (payload.epicDestinyInternalId) {
        epicDestinyBundle.value = await ownChain(payload.epicDestinyInternalId);
      }
      if (choiceIds.length > 0) {
        choiceBundles.value = allEntries;
      }
      if (themeRoot) {
        themeBundle.value = await ownChain(themeRoot);
      }
      if (backgroundRoot) {
        // With the benefit the player chose (the background's own "<Name> Benefit" element, which a fresh pick attaches
        // — attachBackgroundBenefit — and the sheet reads by name).
        const own = await ownChain(backgroundRoot);
        const benefitId = (payload.resolvedChoices ?? {})[BACKGROUND_BENEFIT_KEY];
        const benefit = typeof benefitId === 'string' && benefitId.startsWith('ID_') && own !== allEntries
          ? await ownChain(benefitId) : [];
        const held = new Set(own.map(e => e.internalId));
        backgroundBundle.value = benefit === allEntries ? own : [...own, ...benefit.filter(e => !held.has(e.internalId))];
      }
      if (deityRoot) {
        deityBundle.value = allEntries;
      }
    }

    try {
      if (!await loadRecipeProviders()) return false;
    } catch (e) {
      // Optional power metadata must not make an otherwise usable save fail.
      // Keep unresolved saved choices for retry; only confirmed removed recipe
      // providers are eligible for cleanup.
      runtime?.fail('recipe providers', e);
      console.warn('Failed to restore selected recipe providers:', e);
      recompute();
    }
    // Kick off item-set fetch after restore — when it resolves, recompute runs
    // again and active set benefits land in the context.
    background('item sets', refreshItemSets());
    // Backfill Property effects for items saved before this feature existed
    // (async; recomputes when it patches anything).
    background('equipment properties', hydratePropertyEffects());
    // 0.8.331: once every source bundle has landed, strip the Skill Training picks no live entry asks for.
    background('orphaned picks', stripOrphanedChoicesAfterLoad(restoreGen, sourceLoads));
    return true;
  }

  /** The load half of utils/orphanedChoices.ts. Runs after the restore's feat and bonus-entry bundles (and any
   *  path bundle) have landed; a failed load leaves everything as saved — a missing bundle is not a missing feat.
   *  A load-time heal, so it tells the page (payloadHealedAt) rather than reading as an unsaved edit. */
  async function stripOrphanedChoicesAfterLoad(gen: number, loads: Array<Promise<boolean>>): Promise<void> {
    const ok = (await Promise.all(loads)).every(Boolean);
    await settlePathBundles();
    if (gen !== choiceRestoreGen) return;
    if (!ok) return;
    recompute();
    const orphans = liveChoiceSources ? orphanedSkillTrainingKeys(resolvedChoices.value, liveChoiceSources) : [];
    const grantedPicks = grantedSlotPickKeys();
    // 0.8.349: picks saved past the slots this build earns move into an empty earned slot — and nothing else moves
    // (utils/slotKeys.ts). Judged only once the schedule is real, as the unearned-slot advisory is.
    const withoutGranted: typeof selectedPowerMap.value = {};
    for (const [k, v] of Object.entries(selectedPowerMap.value)) if (!grantedPicks.includes(k)) withoutGranted[k] = v;
    const relocated = powerSlotScheduleKnown.value
      ? relocateUnearnedSlotPicks(withoutGranted, earnedPowerSlotCounts.value)
      : withoutGranted;
    // 0.8.366 (Mz5dNTdx): a build saved after a level-up shifted its class-scoped feat pick into a class slot.
    const healedScoped = powerSlotScheduleKnown.value
      ? healScopedSlotPicks(relocated, powerSlots.value, id => nameMap.value[id] ?? null, multiclassSwapUsages.value)
      : relocated;
    const slotsMoved = healedScoped !== withoutGranted;
    if (!orphans.length && !grantedPicks.length && !slotsMoved) { choiceSourcesSettled = true; return; }
    // Captured while still unsettled — the payload as loaded, which is what the page baselined.
    payloadHashBeforeHeal.value = JSON.stringify(serializePayload());
    choiceSourcesSettled = true;
    if (orphans.length) resolvedChoices.value = withoutChoiceKeys(resolvedChoices.value, orphans);
    // A granted pick leaves its slot EMPTY (the others keep theirs) — 0.8.332 renumbered them.
    if (grantedPicks.length || slotsMoved) selectedPowerMap.value = healedScoped;
    payloadHealedAt.value++;
    recompute();
  }

  /**
   * 0.8.332 (DZbvEU9eyNlES8zhtsmD — a sorcerer's two at-will slots held Prestidigitation and "Familiar:
   * Dragonling"): a numbered class slot holding a power the build GRANTS elsewhere is a slot spent on nothing. A
   * familiar's card (never a pick: the Arcane Familiar choice puts it on the sheet) and a power a feat's own choice
   * grants (Fey Cantrip: "choose one wizard cantrip") both arrived in slots through a .dnd4e import that tallied them
   * as powers. The slot pick goes — the power stays on the sheet through its grant — and the slot opens.
   *
   * NOT healed: a pick a "choose a power you KNOW" select names (Arcane Admixture, Quickened Spellcasting, Rattling
   * Exploit — `existing` selects): that power IS the slot's pick and the grant registration only mirrors it.
   */
  function grantedSlotPickKeys(): string[] {
    const pending = context.value.pendingSelections ?? [];
    const newPowerSources = new Set(pending.filter(s => s.selectionType === 'Power' && !s.existing).map(s => s.sourceEntryId));
    const grantedByChoice = new Set<string>();
    for (const [key, value] of Object.entries(resolvedChoices.value)) {
      if (!key.startsWith('Power:')) continue;
      const src = key.slice('Power:'.length);
      if (newPowerSources.has(src) && typeof value === 'string' && value.startsWith('ID_')) grantedByChoice.add(value);
    }
    const out: string[] = [];
    for (const [key, p] of Object.entries(selectedPowerMap.value)) {
      const usage = key.slice(0, key.lastIndexOf(':'));
      if (!['At-Will', 'Encounter', 'Daily', 'Utility'].includes(usage)) continue;
      const id = p.internalId ?? '';
      const familiar = id.startsWith('ID_TIV_FAMILIAR') || /^familiar:/i.test(p.name ?? '');
      if (familiar || grantedByChoice.has(id)) out.push(key);
    }
    return out;
  }

  // Items whose Property we've already tried to backfill this session
  // (guards against refetching items that parse to zero effects).
  const propertyBackfillTried = new Set<string>();

  /** For equipped OFFICIAL items: (re)parse Property text into effects on
   *  load. Originally only backfilled items with NO captured effects; now
   *  re-parses stored parsed effects too, because saves freeze the parse
   *  from equip time — parser fixes (Ioun Stone of Intellect's +5 filed
   *  under attack instead of damage) never reached existing
   *  characters otherwise. `previous` keeps user toggles + manual effects. */
  async function hydratePropertyEffects(): Promise<void> {
    const targets = selectedEquipmentList.value.filter(e =>
      e.equippedSlot
      && e.id && !isHomebrewId(e.internalId || e.id)
      && !propertyBackfillTried.has(e.id));
    if (targets.length === 0) return;
    for (const t of targets) propertyBackfillTried.add(t.id);
    try {
      // Attached enchantments' effects freeze at attach time the same way —
      // fetch their details in the same batch so parser fixes reach them too.
      const enchIds = targets
        .map(t => t.enchantment?.id)
        .filter((id): id is string => !!id && !isHomebrewId(id));
      const items = await fetchHydrationEquipmentDetails([...targets.map(t => t.id), ...enchIds]);
      const byId = new Map(items.map(it => [it.id, it]));
      let changed = false;
      const next = selectedEquipmentList.value.map(e => {
        if (!targets.some(t => t.id === e.id)) return e;
        const detail = byId.get(baseEntryId(e.id));
        const fx = buildPropertyEffects(detail?.property, {
          rawRules: detail?.rawRules ?? e.rawRules,
          previous: e.propertyEffects,
          enhancement: detail?.enhancement ?? e.enhancement,
        });
        changed = true;
        const enchDetail = e.enchantment?.id ? byId.get(baseEntryId(e.enchantment.id)) : null;
        const ench = e.enchantment && enchDetail
          ? {
              ...e.enchantment,
              propertyEffects: buildPropertyEffects(enchDetail.property, {
                rawRules: enchDetail.rawRules ?? e.enchantment.rawRules,
                previous: e.enchantment.propertyEffects,
                enhancement: enchDetail.enhancement ?? e.enchantment.enhancement,
              }),
            }
          : e.enchantment;
        return {
          ...e, propertyEffects: fx,
          // Older saves omitted source penalties; recover only absent metadata.
          ...(e.checkPenalty == null && typeof detail?.checkPenalty === 'number' ? { checkPenalty: detail.checkPenalty } : {}),
          ...(e.speedPenalty == null && typeof detail?.speedPenalty === 'number' ? { speedPenalty: detail.speedPenalty } : {}),
          // Backfill fields added after the save was written (same reason
          // as the property re-parse): implementEquiv landed in v0.8.150.
          ...(detail?.magicItemType && !e.magicItemType ? { magicItemType: detail.magicItemType } : {}),
          ...(detail?.implementEquiv && !e.implementEquiv ? { implementEquiv: detail.implementEquiv } : {}),
          ...(ench !== e.enchantment ? { enchantment: ench } : {}),
        };
      });
      if (changed) {
        selectedEquipmentList.value = next;
        recompute();
      }
    } catch (error) {
      for (const target of targets) propertyBackfillTried.delete(target.id);
      // Re-PARSING an item's printed Property is an enrichment, exactly like
      // the rules refresh above: the effects the player saved are still there
      // and still applied, and a parser fix simply does not reach them this
      // time. Failing sank the whole character — `runtime.fail` makes
      // `deriveCharacterSnapshot` return `unresolved` and `loadHeroSetup`
      // throws on that, so an equipment-details outage took the delve seat
      // away from every character with an equipped official item. The
      // `propertyBackfillTried` entries are already cleared above, so the
      // next load tries again.
      const note = `Could not re-read this character's equipment properties (${error instanceof Error ? error.message : String(error)}) — the items keep the effects they were saved with.`;
      if (!equipmentWarnings.value.includes(note)) equipmentWarnings.value = [...equipmentWarnings.value, note];
    }
  }

  async function load(id: string): Promise<boolean> {
    loading.value = true;
    error.value = null;
    try {
      await init();

      const character = await firestoreLoad(id);
      if (!character) {
        error.value = 'Character not found';
        return false;
      }

      const payload = character.payload as Record<string, any>;
      // Someone else's character (rules allow campaign co-members to read
      // linked characters): restore WITHOUT attaching charId — the sheet's
      // existing no-charId guards make portraits/notes/layout inert — and
      // flag read-only so autosave and refresh-recovery stay out of it.
      const { getAuth } = await import('firebase/auth');
      const viewerUid = getAuth().currentUser?.uid ?? null;
      const foreign = !!character.ownerUid && character.ownerUid !== viewerUid;
      const ok = await restoreFromPayload(payload, character.name, foreign ? null : id);
      // After restore: restoreFromPayload clears it as part of the reset.
      // cachedStats is written by save() but not declared on FirestoreCharacter.
      const savedStamp = (character as unknown as { cachedStats?: unknown }).cachedStats;
      // 0.8.351 (B-RULES3): someone else's character with an outdated stamp — the sheet already shows this store's own
      // recompute (today's numbers); the "saving will update…" advisory is the owner's, and this viewer cannot save.
      if (ok && savedStamp && typeof savedStamp === 'object' && !(foreign && stampIsOutdated(savedStamp))) {
        loadedStamp.value = savedStamp as Record<string, unknown>;
      }
      if (ok && foreign) viewingReadOnly.value = true;
      // 0.8.365: the id of someone else's character on view, so its campaigns' source rules can still be read.
      if (ok && foreign) readOnlyCharId.value = id;
      // 0.8.353 (B-RULES4): say why this sheet's numbers can differ from what was saved.
      if (ok && foreign) foreignStampNote.value = foreignStampAdvisory(savedStamp, character.ownerUid, viewerUid, true);
      if (ok && !foreign) {
        lastSaved.value = new Date();
        // Sheet refresh recovery: /sheet auto-reloads this character.
        try { localStorage.setItem('heroic4e_last_char_id', id); } catch { /* fine */ }
        // 0.8.351 (B-RULES2): a stamp derived by an older version is re-derived now and written back (the stamp only).
        if (stampIsOutdated(savedStamp)) void refreshOutdatedStamp(id);
      }
      return ok;
    } catch (e: any) {
      error.value = e.message || 'Failed to load character';
      return false;
    } finally {
      loading.value = false;
    }
  }

  /**
   * 0.8.351 (B-RULES2, owed 27): the owner opened a character whose saved stamp predates this version (utils/
   * stampVersion). The store has just restored and recomputed it, so the fresh numbers are the sheet's own; write the
   * stamp back (only `cachedStats` — the build, the name and `updatedAt` are not touched) so the campaign table, the
   * DM's party panel and the share cards stop reading the old numbers. Best effort: a failure leaves the old stamp and
   * the "Saving this character will update…" advisory, as before.
   */
  async function refreshOutdatedStamp(
    id: string,
    /** Test seam: where the fresh stamp goes (default: the character doc's `cachedStats`). */
    write?: (charId: string, stamp: Record<string, unknown>) => Promise<void>,
  ): Promise<boolean> {
    try {
      await settlePathBundles();
      // The equipped rows' rules and base fields land in the background after a load; a stamp taken before them would
      // be WORSE than the saved one (no armor). If they don't settle, leave the old stamp alone.
      if (!await equipmentHydrated(20_000)) return false;
      recompute();
      if (charId.value !== id || !ready.value || !classInternalId.value) return false;
      if (equipmentWarnings.value.length) return false;
      const fresh = cachedStatsSnapshot();
      // 0.8.353 (B-HYB3): the stamp is replaced whole — the poison stamp rides along so a refresh does not drop it.
      { const pu = await poisonUseSnapshot(); if (pu) (fresh as { poisonUse?: unknown }).poisonUse = pu; }
      if (write) await write(id, fresh as unknown as Record<string, unknown>);
      else {
        const { refreshCharacterStamp } = await import('../firebase.js');
        await refreshCharacterStamp(id, fresh as unknown as import('../firebase.js').CachedCharacterStats);
      }
      if (charId.value === id) loadedStamp.value = JSON.parse(JSON.stringify(fresh)) as Record<string, unknown>;
      return true;
    } catch (e) {
      console.warn('[load] could not refresh the saved stamp — it keeps its older numbers until the next save:', e);
      return false;
    }
  }

  // ── Reset ─────────────────────────────────────────────────

  /** THE cachedStats snapshot — the single derived-stat contract the VTT
   *  reads (defenses, saves, resistances) without an engine context. Every
   *  save path MUST use this: a second hand-rolled copy in useCloudSave
   *  drifted (no savingThrowBonus/resistances), so sheet-saved characters
   *  silently lost VTT save bonuses and resist math (N3 net catch,
   *  2026-08-04). */
  function companionProviderSnapshot(): SelectedCompanionProvider[] | undefined {
    const out: SelectedCompanionProvider[] = [];
    const applied = context.value.appliedEntries;
    for (const [selectionKey, companionId] of Object.entries(resolvedChoices.value)) {
      if (!selectionKey.startsWith('Companion:')) continue;
      const sourceId = selectionKey.split(':')[1];
      // Orphaned saved choices are not acquisitions from a live provider.
      if (!context.value.pendingSelections.some(sel =>
        sel.selectionType === 'Companion' && sel.sourceEntryId === sourceId)) continue;
      if (!context.value.grantedIds.has(companionId)) return undefined;
      if (sourceId === 'ID_FMP_CLASS_FEATURE_1030') {
        out.push({ selectionKey, companionId, family: 'ranger-beast',
          providerFeatureId: applied.some(e => e.entryId === 'ID_FMP_CLASS_FEATURE_2448')
            ? 'ID_FMP_CLASS_FEATURE_2448' : sourceId });
      } else if (sourceId === 'ID_WOG_SENTINEL_CLASS_FEATURE_2A'
        || sourceId === 'ID_WOG_SENTINEL_CLASS_FEATURE_2B') {
        const providerFeatureId = 'ID_WOG_SENTINEL_CLASS_FEATURE_2';
        const provider = applied.find(e => e.entryId === providerFeatureId);
        if (!provider) return undefined;
        // Printed Sentinel HP is the owner's final bloodied value. The source
        // Pet Hit Points ladder, Pet Toughness, and Epic Resilience +10 mirror
        // pieces of that result for Character Builder compatibility; summing
        // them separately rounds odd base HP before owner bonuses and can also
        // double count owner HP bonuses. Snapshot the final value once.
        const value = Math.floor(hp.value / 2);
        out.push({ selectionKey, companionId, family: 'sentinel-animal', providerFeatureId,
          ...(Number.isSafeInteger(value) && value > 0
            ? { hpDependency: { sourceId: providerFeatureId, stat: 'Pet Hit Points' as const, value } } : {}) });
      } else {
        // Missing is unresolved; [] specifically means no live selections.
        return undefined;
      }
      // abilityIncreases is deliberately absent until gains can be attributed
      // to this provider. This stamp does not certify higher-level companions.
    }
    return out;
  }

  /** 0.8.353 (B-HYB3): the assassin poisons this build knows, for readers without rule bundles (the campaign table's
   *  vials, the delve lobby's prompt) — saved beside the cached stats as `poisonUse`. Null when it knows none; never
   *  throws (a read that fails leaves the stamp off, and the table simply shows no vials). */
  async function poisonUseSnapshot(): Promise<import('../utils/poisonUseStamp.js').PoisonUseStamp | null> {
    try {
      const { poisonUseStamp } = await import('../utils/poisonUseStamp.js');
      const selected = new Set(Object.values(activePowerSelections.value).map(p => p.internalId || p.id).filter(id => /^ID_/.test(id)));
      return await poisonUseStamp({ bundle: [...choiceBundles.value, ...classBundle.value], resolvedChoices: resolvedChoices.value, selectedPowerIds: selected, heldIds: grantedIds.value, level: level.value });
    } catch (e) {
      console.warn('[save] poison stamp skipped:', e);
      return null;
    }
  }

  function cachedStatsSnapshot() {
    let spellbookPairsStamp: ReturnType<typeof stampSpellbookPairs> = [];
    try {
      spellbookPairsStamp = stampSpellbookPairs(spellbookPairsOf(powerSlots.value, activePowerSelections.value, hasSpellbookFeature(grantedNames.value)));
    } catch { /* a pair that cannot be read leaves both spells as they were */ }
    const d = defenses.value ?? { ac: 10, fortitude: 10, reflex: 10, will: 10 };
    // 0.8.345: the basic attacks' key-ability channels for the table and the delve (see the stamp field below).
    const WIELD_SLOTS = new Set(['mainHand', 'offHand', 'implement']);
    const keyAbilityChannelStamp = (context.value?.keyAbilityChannels ?? []).map(ch => {
      let wieldedItemName: string | null = null;
      if (/magic item|weapon|item/i.test(ch.sourceType)) {
        const item = selectedEquipmentList.value.find(e => e.name === ch.sourceName);
        if (item?.equippedSlot && WIELD_SLOTS.has(item.equippedSlot)) wieldedItemName = item.name;
      }
      return { key: ch.key, value: ch.value, sourceName: ch.sourceName, ...(wieldedItemName ? { wieldedItemName } : {}) };
    });
    const beast = grantedIds.value.has('ID_FMP_POWER_5032')
      ? beastFormDefenseProfile(context.value)
      : null;
    // Resistances/vulnerabilities and the saving-throw bonus ride along so
    // the VTT can apply them without a full engine context. Older saves
    // simply lack the fields.
    const resistances: Array<{ type: string; value: number; kind: 'resist' | 'vulnerable' }> = [];
    for (const [key, value] of stats.value) {
      const m = key.match(/^(resist|vuln(?:erable)?):(.+)$/i);
      if (m && value > 0) {
        resistances.push({
          type: m[2].toLowerCase(), value,
          kind: m[1].toLowerCase() === 'resist' ? 'resist' : 'vulnerable',
        });
      }
    }
    // Party role from the class entry's Role specific ("Defender. You are…"
    // — first word is the role; the interpreter bundle ships it for Class
    // entries since 0.8.6). Hybrids/older bundles save no role; readers
    // fall back to the static class map or show none.
    const roleField = classBundle.value.find(e => e.internalId === classInternalId.value)
      ?.specifics?.['Role'];
    const roleWord = typeof roleField === 'string' ? /^(\w+)/.exec(roleField)?.[1] : undefined;
    const role = roleWord && ['Defender', 'Leader', 'Striker', 'Controller'].includes(roleWord)
      ? roleWord : undefined;
    // Every trained skill regardless of source — the payload's trainedSkills
    // only holds the user's picks, so class auto-training (Rogue's Stealth/
    // Thievery), Skill Training feats, backgrounds etc. were invisible to
    // readers that can't run the engine (party readiness, VTT skill rolls).
    const trainedSkills = ALL_SKILLS.filter(s => trainedSkillSet.value.has(s));
    // Feature/trait-granted powers (racial powers, cantrips, Call Spirit
    // Companion…) never pass through the user's power picks — the VTT
    // powers tab needs them stamped. Sheet's grantedIds filter, minus the
    // universal scaffolding grants (basic attacks, Second Wind): those are
    // synthetic ids with no compendium entry behind them, so the VTT could
    // only render junk name-only cards for them.
    // 0.8.342: a homebrew power a grant node types (Power) — a homebrew theme's own power — joins them,
    // named by its pack.
    const grantTypes = grantTypesById(context.value?.appliedEntries);
    const homebrewName = (id: string) => getCachedHomebrewEntries([id]).find(e => e.internalId === id)?.name ?? null;
    const grantedPowers = [...grantedIds.value]
      .filter(id => isHomebrewId(id)
        ? grantTypes.get(id)?.has('power') === true
        : (id.includes('_POWER_') || id.includes('POWER_'))
          && !id.includes('POWER_SOURCE')
          && !id.startsWith('ID_INTERNAL_') && !id.startsWith('ID_KDM_'))
      .map(id => ({ id, name: nameMap.value[id] || (isHomebrewId(id) ? homebrewName(id) : null) || id }))
      .filter(t => t.name !== t.id);
    // 0.8.362 (8eih2tH0): a multiclass power taken in place of a granted power - the table and the delve seat
    // read the picks from `selectedPowers` and the rest from here (the replaced power left `grantedIds` above).
    for (const r of appliedGrantedPowerSwaps.value) {
      if (!grantedPowers.some(g => g.id === r.powerId)) grantedPowers.push({ id: r.powerId, name: r.powerName });
    }
    // Attack/damage riders (Wave 5 ENG-1): conditional buckets resolved
    // against the equipped wields at save time, leaving power-shaped
    // conditions for engine-less readers (delve quick math, VTT cards).
    // Guarded per-field like the rest of the stamp — a rider failure must
    // never cost the save its defenses.
    let attackRiders: ReturnType<typeof exportAttackRiders> | undefined;
    try {
      const eq = context.value.equipment;
      const toWield = (it: typeof eq.mainHand, isImplement: boolean): RiderWield | null => {
        if (!it) return null;
        return {
          groups: (it.weaponGroups ?? []).map(g => g.toLowerCase()),
          name: (it.name ?? '').toLowerCase() || null,
          // Hands tokens only mean something for real weapons — implements
          // and slot items must not pass 'one-hand' by default.
          handsRequired: it.weaponGroups?.length
            ? (it.isTwoHanded ? 'Two-handed' : 'One-handed') : null,
          properties: (it.weaponProperties ?? []).map(p => p.toLowerCase()),
          implementTypes: (it.implementTypes ?? (it.implementType ? [it.implementType] : []))
            .map(t => t.toLowerCase()).filter(t => t !== 'weapon-as-implement'),
          isImplement,
          // Weapon category isn't stored on items — category tokens fail
          // closed at stamp time (sheet-only until the data grows it).
          weaponCategory: null,
          // 0.8.342: the row's own ids — the Hexblade's pact-weapon buckets name the pact weapon's base row.
          ids: [it.internalId, it.enchantmentInternalId].filter((id): id is string => !!id),
        };
      };
      const PROJECTILE = new Set(['bow', 'crossbow', 'sling', 'superior crossbow']);
      const wpn = toWield(eq.mainHand, false);
      const off = eq.offHand;
      const offGroups = (off?.weaponGroups ?? []).map(g => g.toLowerCase());
      if (wpn && wpn.groups.length > 0 && !wpn.groups.some(g => PROJECTILE.has(g))
        && offGroups.length > 0 && !offGroups.some(g => PROJECTILE.has(g))) {
        wpn.dualWieldingMelee = true;
        wpn.offHandGroups = offGroups;
      }
      const impl = toWield(eq.implement, true);
      // 0.8.306 (Shocking Flame): the genasi's elemental manifestations, so the stamp can settle
      // a "when manifesting firesoul" condition that the character — not play — decides. The printed
      // manifestations are exactly the "-soul" racial traits (firesoul, watersoul, stormsoul, windsoul, …).
      const manifestations = [...grantedIds.value]
        .map(id => nameMap.value[id] ?? '')
        .filter(n => /^[a-z]+soul$/i.test(n.trim()))
        .map(n => n.trim().toLowerCase());
      const riders = exportAttackRiders(
        context.value.statBonuses, wpn, impl,
        (id: string) => nameMap.value[id] ?? null,
        { manifestations: [...new Set(manifestations)] },
      );
      // Always stamp the list, even empty: a stamp with NO key predates
      // rider stamping (0.8.233) and the delve's Start can say so.
      attackRiders = riders;
    } catch (e) {
      console.warn('[save] attack-rider stamp failed — saving without it:', e);
    }
    // 0.8.327: the size and damage-retype buckets, for the delve's seat — Marjam's Dream (5) grows an aegis burst,
    // Power of Poison and the Widow of Arach-Tinilith let a card deal poison damage. The sheet read them live;
    // the delve had only the printed card (utils: @heroic4e/shared/rules/powerRules).
    let powerRules: ReturnType<typeof exportPowerRules>;
    try {
      powerRules = exportPowerRules(context.value.statBonuses,
        (id: string) => nameMap.value[id] ?? null,
        (id: string) => featAssociations.value.get(id) ?? null);
    } catch (e) {
      console.warn('[save] power-rules stamp failed — saving without it:', e);
    }
    // Per-skill TOTAL bonuses so engine-less skill rolls stop dropping
    // item/feat Misc bonuses, ability substitutions, and armor penalties
    // (delve skill checks, VTT drawer). Same formula as the sheet's skill
    // rows; legacy armor items missing checkPenalty contribute 0 here
    // (the sheet backfills those async — divergence is at most the ACP
    // until the item is re-added).
    let skillMods: Record<string, number> | undefined;
    try {
      const acp = totalArmorCheckPenalty(selectedEquipmentList.value, armorFinesseTypesOf.value);
      const halfLevel = Math.floor(level.value / 2);
      const mods: Record<string, number> = {};
      for (const name of ALL_SKILLS) {
        const ability = SKILL_ABILITY_MAP[name] as keyof AbilityScores;
        const am = getSkillAbilityMod(context.value, name, ability);
        const trainedBonus = trainedSkillSet.value.has(name) ? SKILL_TRAINING_BONUS : 0;
        const misc = stats.value.get(`${name} Misc`) ?? 0;
        const pen = skillTakesArmorPenalty(name) ? acp : 0;
        mods[name] = am + halfLevel + trainedBonus + misc + pen;
      }
      skillMods = mods;
    } catch (e) {
      console.warn('[save] skillMods stamp failed — saving without it:', e);
    }
    return {
      // 0.8.351 (B-RULES2): the app version that derived this stamp — an older one is re-derived on the owner's load.
      ...stampVersionField(),
      size: size.value,
      maxHp: hp.value ?? 0,
      surgesPerDay: surges.value ?? 0,
      surgeValue: surgeValue.value ?? 0,
      // Preserve source-derived capacity, including a hybrid's explicit zero.
      powerPoints: powerPoints.value,
      // Match the sheet's equipment-aware movement, without changing the
      // base Speed exposed to the sheet (which already applies this penalty).
      speed: (speed.value ?? 6) + (grantedNames.value.has('Encumbered Speed') ? 0
        : armorSpeedPenaltyWithOverride(totalArmorSpeedPenalty(selectedEquipmentList.value), context.value.statBonuses.get('Speed'))),
      abilities: { ...totalAbilities.value },
      defenses: {
        ac: d.ac ?? 10,
        fortitude: d.fortitude ?? 10,
        reflex: d.reflex ?? 10,
        will: d.will ?? 10,
      },
      ...(beast ? { beastFormDefenses: {
        ac: beast.ac ?? 10,
        fortitude: beast.fortitude ?? 10,
        reflex: beast.reflex ?? 10,
        will: beast.will ?? 10,
      } } : {}),
      savingThrowBonus: stats.value.get('Saving Throws') ?? 0,
      // 0.8.359: "It takes four failed death saves to kill you" (Former Gladiator, Wandering Mercenary) — the stat the
      // benefit raises was read by nothing. Stamped only when it is not the usual three; the delve's seat reads it.
      ...((stats.value.get('Death Saves Count') ?? 3) > 3 ? { deathSavesToDie: stats.value.get('Death Saves Count') } : {}),
      // 0.8.348 D-RUNS: the sheet's own total — the 'Initiative' stat holds a stale snapshot of Initiative Misc
      // (a hybrid warlord's Improved Initiative + Combat Commander rolled +11 in the delve against +18 on the sheet).
      // The Misc rows ride along: the delve seat shares the Combat Leader row with allies and must not count it twice.
      ...(() => {
        const init = sheetInitiative({ dexScore: context.value.abilities?.Dex ?? 10, level: level.value, initiativeMisc: stats.value.get('Initiative Misc') ?? 0,
          statBonuses: context.value.statBonuses as Map<string, Array<{ value: number; type: string | null; source: string }>> | undefined });
        return { initiative: init.total, ...(init.miscRows.length ? { initiativeMisc: init.miscRows } : {}) };
      })(),
      resistances,
      trainedSkills,
      // Resolved equipment entitlements for saved-character combat consumers.
      proficiencies: [...proficiencies.value],
      // An implement this character is ENTITLED to because one of its own
      // features or feats names that weapon — a Shaman's Totem Blade, an
      // Artificer's Bow Caster, a Wizard's Eladrin Sword Wizardry. Those live
      // on the CHARACTER, reachable only by walking the whole grant graph,
      // which the builder does and the sheet, the VTT and the delve seat do
      // not; so the builder states the conclusion here, beside
      // `proficiencies`, for the same readers.
      //
      // NOT `equipment.implement`, which is the item being HELD. A staff, rod,
      // wand, orb, tome or totem is an implement item in itself, so the
      // interpreter seats it for whoever is carrying it — proficient or not.
      // Stamping that made a non-proficient Warlock's Magic Staff +3 declare
      // itself on the sheet, worth its full enhancement and crit dice
      // (pass49-equipment "nonproficient Warlock receives no staff
      // enhancement", 17 → 20). A heavy blade never showed it, because a
      // heavy blade is not itself an implement.
      //
      // Everything else a reader needs it can already decide for itself: the
      // item's own declaration is in its `rawRules`, and proficiency-by-type
      // is `proficiencies` plus the row's own fields.
      ...(featureGrantedImplementId.value ? { implementInternalId: featureGrantedImplementId.value } : {}),
      selectedCompanionProviders: companionProviderSnapshot(),
      grantedPowers,
      ...(role ? { role } : {}),
      ...(attackRiders ? { attackRiders } : {}),
      ...(powerRules ? { powerRules } : {}),
      // 0.8.349: a usage the build decided for one pick (the half-elf's Dilettante power: Encounter) — the campaign
      // table has no rule bundles and reads it from here (VttPage playerPowerModifications).
      ...(powerUsageOverrides.value.size ? { powerUsages: Object.fromEntries(powerUsageOverrides.value) } : {}),
      // 0.8.354 (uUt8YDIx — "The wizard gets two daily powers"): a spellbook's pairs — the two spells known for
      // one slot, of which one is the day's (shared rules/spellbookPairs). The table and the delve hold each pair to one
      // prepared spell; neither has the slot list, so the pairs ride the stamp.
      ...(spellbookPairsStamp.length ? { spellbookPairs: spellbookPairsStamp } : {}),
      ...(powerAbilityAlternatives.value.size ? { powerAbilities: Object.fromEntries(powerAbilityAlternatives.value) } : {}),
      // 0.8.351 (V-CTABLE): the rules that change a card's uses per encounter (Improved Pact Weapon, Fight On, Improved
      // Power Strike) — the campaign table's power bar counts down with them (utils/tablePowerUses).
      ...(() => { try { const u = usageRulesStamp(powerModifications.value); return u.length ? { usageRules: u } : {}; } catch { return {}; } })(),
      // Update 2 (W1-PENALTY): the defense bonuses that hold only under a condition the sheet cannot judge (Defensive
      // Advantage: +2 AC "when you have combat advantage") — kept out of the defenses above, carried here with their
      // printed condition so the campaign table can count the ones it can see (shared rules/conditionalDefenses).
      ...(() => { try { const c = conditionalDefensesStamp(context.value.statBonuses); return c.length ? { conditionalDefenses: c } : {}; } catch { return {}; } })(),
      ...(skillMods ? { skillMods } : {}),
      // Inherent-bonus campaign option: readers max() this against the
      // wielded item's own enhancement, never add both (ENG-4).
      ...(inherentWeaponEnhancement.value > 0
        ? { inherentEnhancement: inherentWeaponEnhancement.value } : {}),
      // 0.8.318: an empty hand's die when it is not the plain 1d4 (readers default to 1d4).
      ...(unarmedAttackDie.value !== UNARMED_DIE ? { unarmedDie: unarmedAttackDie.value } : {}),
      // 0.8.345 (c46vHUEhASEjzQIHBCAe — "Executioners and scouts use STR for MBA instead of DEX" in the
      // VTT): the ":key ability" channels the sheet's math reads (Attack Finesse's "melee basic:key ability =
      // Strength,Dexterity", Melee Training, a Striking Staff), stamped raw so the table's and the delve's basic attack
      // cards (usePowerUsage) roll the ability the sheet rolls. Same wielded-item scoping as usePowerMath.
      ...(keyAbilityChannelStamp.length ? { keyAbilityChannels: keyAbilityChannelStamp } : {}),
    };
  }

  function reset() {
    clearAutosave();
    // A message left by the last character (a refused save, a failed load) is not the new one's (jSwkUxBA).
    error.value = null;
    saveError.value = null;
    choiceSourcesSettled = true;
    choiceRestoreGen++;
    viewingReadOnly.value = false;
    foreignStampNote.value = null;
    readOnlyCharId.value = null;
    charId.value = null;
    draftId.value = newDraftId();
    lastSaved.value = null;
    characterName.value = '';
    level.value = 1;
    classBaseKeyAbilities.value = '';
    buildKeyAbilities.value = '';
    raceInternalId.value = null;
    classInternalId.value = null;
    paragonPathInternalId.value = null;
    epicDestinyInternalId.value = null;
    baseAbilities.value = { Str: 10, Con: 10, Dex: 10, Int: 10, Wis: 10, Cha: 10 };
    trainedSkillNames.value = [];
    selectedPowerMap.value = {};
    ++recipeProviderRevision;
    selectedRecipeProviders.value = [];
    recipeProviderCache.clear();
    selectedPowerGrantRoots.value = [];
    selectedPowerGrantEntries.value = [];
    selectedPowerGrantCache.clear();
    observedSelectedPowerIds.clear();
    selectedFeatList.value = [];
    selectedEquipmentList.value = [];
    equipmentWarnings.value = [];
    itemRulesRev.value = ITEM_RULES_REV;
    loadedStamp.value = null;
    sessionEffectOverrides.value = {};
    customBonuses.value = [];
    acquiredRituals.value = [];
    grantedEquipmentSeen.value = [];
    grantedEquipmentTried.clear();
    appliedGiftIds.value = [];
    powerSwapHistory.value = [];
    grantedPowerSwaps.value = [];
    bonusEntries.value = [];
    abilityOverrides.value = {};
    goldOverride.value = null;
    startingGold.value = null;
    startingGoldMode.value = null;
    coinLedger.value = [];
    inventoryLayout.value = emptyLayout();
    campaignWorlds.value = [];
    settingFilter.value = false;
    sourceExceptions.value = emptySourceExceptions();
    biography.value = emptyBiography();
    skillTrainingOverride.value = false;
    featPrereqOverride.value = false;
    hybridPairingOverride.value = false;
    abilityPicks.value = {};
    characterNotes.value = '';
    inherentBonuses.value = false;
    bonusPowerSlots.value = {};
    bonusFeatSlots.value = 0;
    kiFocusAttunement.value = false;
    kiFocusDetuned.value = false;
    characterTemplate.value = null;
    floatingRacialBonuses.value = null;
    customProficiencies.value = [];
    powerTextOverrides.value = {};
    statBlockOverrides.value = { hidden: [], shown: [], text: {} };
    alignment.value = 'Unaligned';
    backgroundName.value = '';
    deityName.value = '';
    additionalDeityIds.value = [];
    additionalBackgroundNames.value = [];
    themeName.value = '';
    raceBundle.value = [];
    classBundle.value = [];
    featBundles.value = [];
    bonusEntryBundles.value = [];
    paragonPathBundle.value = [];
    epicDestinyBundle.value = [];
    themeBundle.value = [];
    backgroundBundle.value = [];
    deityBundle.value = [];
    resolvedChoices.value = {};
    choiceBundles.value = [];
    context.value = createContext(1);
  }

  return {
    // State
    ready, loading, error, saving, saveError, lastSaved, charId, draftId, viewingReadOnly, foreignStampNote,
    characterName, level, raceInternalId, classInternalId,
    paragonPathInternalId, epicDestinyInternalId,
    baseAbilities,

    // Actions
    init, setRace, setClass, setParagonPath, setEpicDestiny, setTheme, setBackground, setBackgroundBenefit, setDeity, toggleAdditionalDeity,
    setLevel, setAbilities, setTrainedSkills, setSelectedPower, setSelectedFeats,
    setSelectedEquipment, addEquipmentByEntryId, appliedGiftIds, markGiftsApplied, refreshItemSets, refreshBonusEntryBundles, reset, hasGrant, recompute, cachedStatsSnapshot, poisonUseSnapshot, refreshOutdatedStamp,
    setItemEffectEnabled, addManualItemEffect, removeItemEffect, attachEnchantment, attachAugment, setAttackImplement, setDamageTypeSwitch, setSessionEffectOverrides, sessionEffectOverrides,
    resolveChoice, clearChoice, resolvedChoices, unanswerableChoiceKeys, setChoiceUnanswerable, additionalBackgroundNames, toggleAdditionalBackground, setRitualStorage,
    raceBonusPicks, setRaceBonusPick, bonusSkillClassList, setBonusSkillClassList,
    save, load, restoreFromPayload, serializePayload, getAutosave, clearAutosave,

    // Computed (derived from interpreter context)
    hp, hpBase, hpPerLevel, hpParts, surges, surgeBase, surgeParts, surgeValue,
    bloodiedCaption, surgeValueCaption,
    speed, size, defenses, powerSlots, featSlotCount, featSlots, activeItemSets, equippedItemEffects, powerReplacements, slotSwapReplacements, powerSlotEffectiveLevels, slotEffectiveLevel, powerModifications, powerUsageOverrides, powerTextAdditions, homebrewModifyNotes, universalClassSkills,
    multiclassSwapUsages, multiclassClassName, multiclassClassNames, paragonMulticlassClassName,
    grantedPowerSwaps, grantedSwapVerdicts, appliedGrantedPowerSwaps, setGrantedPowerSwap, removeGrantedPowerSwap,
    buildAdvisories, builderNotices, earnedPowerSlotCounts, powerSlotScheduleKnown, unearnedSelections, savedStampDrift,
    companionAbilityIncreaseSelections, companionAbilityIncreasesPending,
    settlePathBundles,
    pendingSelections, grantedIds, grantedNames, textProperties,
    stats, proficiencies, proficiencySummary, implementGrantTargets, featureGrantedImplementId, isEssentials, isPsionic, powerPoints, raceSpeedNote,
    skillSelections, abilityBonusSelections, buildSelections,
    className, classDisplayName, powerQueryClassName, powerQueryClassId, hybridClassNames, hybridQueryClassNames, powersAsClassNames, raceName, paragonPathName, epicDestinyName, deityDisplayName, classKeyAbilities, classBaseKeyAbilities, buildKeyAbilities,
    context, nameMap, classBundle, choiceBundles, raceBundle, themeBundle, backgroundBundle, featBundles, totalAbilities, languages,
    paragonPathBundle, epicDestinyBundle, paragonPathGrantedIds, epicDestinyGrantedIds, powerKeywordAdditions, featAssociations, existingPowerChoice,
    trainedSkillNames, trainedSkillSet, autoTrainedSkillNames, selectedPowerMap, activePowerSelections, selectedFeatList,
    selectedEquipmentList, equipmentWarnings, clearEquipmentWarnings, payloadHealedAt, payloadHashBeforeHeal, customBonuses,
    equipmentHydrating, equipmentHydrated, retryEquipmentRules,
    acquiredRituals, addRitual, removeRitual, powerSwapHistory, armorFinesseTypesOf,
    bonusEntries, abilityOverrides, goldOverride, startingGold, startingGoldMode, effectiveStartingGoldMode, coinLedger, addCoinTxn, removeCoinTxn, purse, inventoryLayout, campaignSetting, setCampaignSetting, campaignWorlds, toggleCampaignWorld, settingFilter, setSettingFilter, sourceExceptions, setSourceException, campaignSourceRules, readOnlyCharId, biography, setBiographyField,addCustomItem, updateCustomItem, removeCustomItem, placeInventoryItem, moveInventoryItem, setItemQuantity, characterNotes, inherentBonuses, bonusPowerSlots, bonusFeatSlots, inherentWeaponEnhancement, powerTextOverrides, statBlockOverrides,
    characterTemplate, isGhost, kiFocusAttunement, kiFocusDetuned, kiFocusAttuned, setKiFocusAttuned, kiFocusProficiency, floatingRacialBonuses, customProficiencies,
    skillTrainingOverride, featPrereqOverride, hybridPairingOverride,
    abilityPicks, setAbilityPick,
    alignment, backgroundName, deityName, additionalDeityIds, additionalDeityNames, themeName,
    homebrewUpdatesAvailable, refreshHomebrewContent,
  };
}

export const useBuilderV3Store = defineStore('builder-v3', () => createBuilderV3State());

// ── Grant Chain Walker ──────────────────────────────────────

/**
 * Walk a grant chain: for each grant effect already applied,
 * find the granted entry in the available bundles and evaluate it.
 * Continues recursively until no new grants are found.
 *
 * @param globalEvaluated - Set of entry IDs already evaluated across
 *   the entire recompute() call. Prevents re-evaluating entries that
 *   were handled by a previous bundle's grant chain.
 */
/**
 * Build the interpreter's equipment state from the store's selected equipment list.
 * Maps stored equipment items to the EquipmentState slots so wearing/not-wearing
 * conditions can be evaluated correctly.
 */
/**
 * Derive a light/heavy armor category for magic armor entries that carry
 * only an Armor field ("Any", "Cloth, Leather", "Chain, scale or plate")
 * instead of Armor Type/Category. All-light lists → 'leather' (light);
 * all-heavy → 'chain' (heavy); "Any"/mixed → 'leather', matching the
 * interpreter's untyped-armor-is-light fallback — losing the light-armor
 * ability mod silently was tracker bug DAhf2IHpD3bGvgHLrIu6.
 */
function deriveArmorCategory(armorWorn: string | null | undefined): string | undefined {
  if (!armorWorn) return undefined;
  const kinds = armorWorn.toLowerCase().split(/[,]|\bor\b/).map(s => s.trim()).filter(Boolean);
  if (kinds.length === 0) return undefined;
  const heavy = new Set(['chain', 'chainmail', 'scale', 'plate']);
  const light = new Set(['cloth', 'leather', 'hide']);
  if (kinds.every(k => heavy.has(k))) return 'chain';
  if (kinds.every(k => light.has(k))) return 'leather';
  return 'leather'; // "any" / mixed — light keeps ability-mod-to-AC classes whole
}

/** Is an item Property effect's equipment condition currently satisfied? */
function equipConditionMet(
  cond: 'offHand' | 'mainHand' | 'dual-wielding' | 'shield',
  item: { equippedSlot?: string },
  ctx: CharacterEvalContext,
): boolean {
  switch (cond) {
    case 'offHand': return item.equippedSlot === 'offHand';
    case 'mainHand': return item.equippedSlot === 'mainHand';
    case 'shield': return !!ctx.equipment.shield;
    case 'dual-wielding': return !!ctx.equipment.mainHand && !!ctx.equipment.offHand;
    default: return false;
  }
}

/** Parse an item's Property text into stored toggle-bearing effects.
 *  Returns undefined when nothing parses (keeps the save payload lean).
 *  `previous` preserves user toggle state on re-capture. */
function propertyEffectsFrom(
  property: string | null | undefined,
  rawRules: unknown,
  previous?: StoredPropertyEffect[],
  enhancement?: number | null,
): StoredPropertyEffect[] | undefined {
  const effects = buildPropertyEffects(property, { rawRules, previous, enhancement });
  return effects.length > 0 ? effects : undefined;
}

function buildEquipmentState(
  ctx: CharacterEvalContext,
  items: Array<{
    name: string; internalId: string; equippedSlot?: string;
    weaponGroup?: string; weaponProperties?: string; handsRequired?: string;
    weaponCategory?: string;
    armorType?: string; armorCategory?: string; armorBonus?: number;
    shieldBonus?: number; enhancement?: number; implementGroup?: string;
    implementEquiv?: string;
    magicItemType?: string;
    alternateSlot?: string;
    versatileMode?: '1h' | '2h';
    rawRules?: RuleNode[];
    isDoubleWeapon?: boolean;
    doubleSecondary?: {
      id: string;
      internalId: string;
      name: string;
      weaponGroup?: string | null;
      weaponProperties?: string | null;
      rawRules?: RuleNode[];
    } | null;
    enchantment?: {
      id: string; internalId: string; name: string;
      enhancement?: number; goldCost?: number; rawRules?: RuleNode[];
      propertyEffects?: StoredPropertyEffect[];
    } | null;
    augment?: {
      id: string; internalId: string; name: string; rawRules?: RuleNode[];
    } | null;
    propertyEffects?: StoredPropertyEffect[];
  }>,
) {
  for (const item of items) {
    // Missing slot means owned but unequipped, including after JSON omits
    // undefined. V1/V2 migration assigns their explicit equipped item IDs.
    // Do not infer worn/wielded state from retained inventory metadata.
    // 0.8.341 (owed since 0.8.336): except a boon, a wondrous item, grandmaster training or a psionic talent — kinds that
    // have no slot and are on while carried (isAlwaysActiveItemKind); they go to `equipment.alwaysOn` below.
    const alwaysOn = !item.equippedSlot && isAlwaysActiveItemKind(item.magicItemType);
    if (!item.equippedSlot && !alwaysOn) continue;

    // Versatile weapons in 2h mode are treated as two-handed
    const isVersatileTwoHanded = item.versatileMode === '2h';
    // Attached enchantment: base + magic overlay compose into ONE equipped
    // item — base identity (dice/groups/armor bonus), enchantment's
    // enhancement + rules. Same composition the parity harness applies to
    // CB's composite loot ("Short sword + Spiderkissed Weapon +5").
    const ench = item.enchantment ?? null;
    // A rule restating its item's printed wield condition ("While you wield
    // this weapon in your off hand…", Rhythm Blade) carries that condition —
    // see gateItemRulesByProperty. Base rules gate by the base's sentence, the
    // enchantment's by its own.
    const ownRules = gateItemRulesByProperty(item.rawRules, item.propertyEffects, item.internalId);
    const enchRules = ench ? gateItemRulesByProperty(ench.rawRules, ench.propertyEffects, ench.internalId) : undefined;
    const enhancementFromName = (n: string | undefined): number | undefined => { const m = /\+(\d)\b/.exec(n ?? ''); return m ? Number(m[1]) : undefined; };
    const equipped: import('@heroic4e/shared/interpreter').EquippedItem = {
      internalId: item.internalId,
      name: composeItemDisplayName(item.name, ench?.name),
      itemSlot: item.equippedSlot || item.magicItemType || 'Unknown',
      // SB2 (4cIRJi3Q): a neck item added bare — "Vistani Eye Amulet +3" — carried no enhancement of its
      // own, and its +3 to Fortitude, Reflex and Will never landed (the rule nodes that say so are left to this
      // path on purpose). The "+N" in the item's name is the enhancement when nothing else says.
      enhancementBonus: ench?.enhancement ?? item.enhancement ?? enhancementFromName(item.name),
      armorType: (item.armorCategory || item.armorType || '').toLowerCase() || undefined,
      armorBonus: item.armorBonus,
      shieldBonus: item.shieldBonus,
      // 0.8.359: `weaponGroupList` — a whip saved with group "Whip" is a flail (Flail Expertise, group-keyed feats).
      weaponGroups: item.weaponGroup ? weaponGroupList(item.weaponGroup) : undefined,
      weaponProperties: item.weaponProperties ? item.weaponProperties.split(',').map(s => s.trim().toLowerCase()) : undefined,
      implementType: item.implementGroup?.toLowerCase()
        // _ImplementEquiv specific ("Instrument", "Rod, Staff, Wand",
        // "Holy Symbol(Avandra)"): a weapliment with no rules node at all
        // (Shrieking Songbow family). Deity scoping in parens is dropped —
        // typed checks match the base implement type.
        || (item.implementEquiv
          ? item.implementEquiv.split(',')[0]?.trim().replace(/\(.+\)$/, '').trim().toLowerCase()
          : undefined)
        // A ki focus row carries its type in the weapon-group column ("Ki Focus") and nothing in
        // implementGroup, so the stamp's implement wield had NO type: "Implement Expertise (Ki Focuses)"
        // ("ki focuses implement,implement:attack") failed its wield check and stamped nothing, and the
        // monk's sheet and seat both attacked two short at paragon (84Qdc78xWhxzCF49WJdK).
        || (item.magicItemType?.toLowerCase() === 'ki focus' || /(?:^|,)\s*ki focus\s*(?:,|$)/i.test(item.weaponGroup ?? '') ? 'ki focus' : undefined)
        // Last: the row's own NAME. The PHB's mundane implements are bare
        // rows — "Holy Symbol" (ID_FMP_GEAR_27), "Totem", "Ki Focus" — with
        // implementGroup, implementEquiv and magicItemType all null, so a
        // held holy symbol reached the stamp with no type and Versatile
        // Expertise's implement half matched nothing (
        // yoIqs4YskfjEoQUlpLrn). Only consulted when the columns say
        // nothing, and the reading is an exact one — the whole name has to
        // BE an implement type.
        || implementTypeFromName(item.name) || undefined,
      implementTypes: item.implementEquiv
        ? item.implementEquiv.split(',').map(s => s.trim().replace(/\(.+\)$/, '').trim().toLowerCase()).filter(Boolean)
        : undefined,
      isTwoHanded: item.handsRequired?.toLowerCase() === 'two-handed' || isVersatileTwoHanded,
      alternateSlot: item.alternateSlot,
      rawRules: enchRules?.length
        ? [...(ownRules ?? []), ...enchRules]
        : ownRules,
      ...(ench?.internalId ? { enchantmentInternalId: ench.internalId } : {}),
      ...(ench?.name ? { enchantmentName: ench.name } : {}),
      // 0.8.349: what a weapon proficiency names — the base row's own name and Weapon Category (the Defensive property
      // needs proficiency with the weapon; rules/equipmentProficiency).
      baseName: item.name,
      ...(item.weaponCategory ? { weaponCategory: item.weaponCategory } : {}),
      isDoubleWeapon: item.isDoubleWeapon,
      // Attached shard: evaluated by the engine's dedicated augment channel
      // (NOT merged into rawRules — item rules go through the safe-tag
      // filter, which would drop the augment's bucket statadds).
      ...(item.augment ? {
        augment: {
          internalId: item.augment.internalId,
          name: item.augment.name,
          rawRules: item.augment.rawRules,
        },
      } : {}),
    };

    const slot = (item.equippedSlot || '').toLowerCase();
    const itemArmorType = (item.armorType || '').toLowerCase();
    const itemArmorCategory = (item.armorCategory || '').toLowerCase();
    // SHIELD FIRST — magic shields carry magicItemType='Armor' (so the
    // armor branch would claim them) and mundane shields carry
    // category='armor' with magicItemType=null (so the slot fallback
    // alone wouldn't catch them if equippedSlot got lost). armorType
    // ='shield' / armorCategory containing 'shield' are authoritative.
    if (alwaysOn) (ctx.equipment.alwaysOn ??= []).push(equipped);
    else if (slot === 'shield' || itemArmorType === 'shield' || itemArmorCategory.includes('shield')) ctx.equipment.shield = equipped;
    else if (slot === 'armor' || item.magicItemType === 'Armor') ctx.equipment.armor = equipped;
    // 0.8.342: the FIRST main-hand row is the one in hand — the sheet's cards (usePowerMath.mainHand) and
    // the delve (usePowerUsage.weaponItem) already read it so. A second row filed under the main hand (the reporter's rod,
    // saved there beside the granted pact weapon) used to displace it here, so the save stamp's weapon was the rod
    // and the pact weapon's bonuses were resolved against the wrong hand. The later row stays owned; its Category
    // grants are seeded like every equipped row's (seedEquipmentCategoryGrants).
    else if ((slot === 'mainhand' || slot === 'main hand') && ctx.equipment.mainHand) {
      // kept by the first row; nothing to place
    }
    else if (slot === 'mainhand' || slot === 'main hand') {
      ctx.equipment.mainHand = equipped;
      // Double weapon: auto-equip the companion secondary-end entry in the off-hand.
      // The secondary mirrors the primary's enhancement bonus and inherits its
      // own group/properties from the server (or falls back to the primary's groups
      // when no companion entry exists — FMP Double Flail/Scimitar + homebrew).
      if (item.isDoubleWeapon) {
        const sec = item.doubleSecondary;
        const secondaryEquipped: import('@heroic4e/shared/interpreter').EquippedItem = {
          internalId: sec?.internalId || `${item.internalId}_SECONDARY`,
          name: sec?.name || `${item.name} (secondary)`,
          itemSlot: 'Off-hand',
          enhancementBonus: item.enhancement,
          weaponGroups: sec?.weaponGroup
            ? weaponGroupList(sec.weaponGroup)
            : equipped.weaponGroups,
          weaponProperties: sec?.weaponProperties
            ? sec.weaponProperties.split(',').map(s => s.trim().toLowerCase())
            : ['off-hand'],
          isOffHand: true,
          isTwoHanded: false,
          rawRules: sec?.rawRules,
        };
        ctx.equipment.offHand = secondaryEquipped;
      }
    }
    else if (slot === 'offhand' || slot === 'off hand') { equipped.isOffHand = true; ctx.equipment.offHand = equipped; }
    else if (slot === 'implement') ctx.equipment.implement = equipped;
    else if (slot === 'neck') ctx.equipment.neck = equipped;
    else if (slot === 'head') ctx.equipment.head = equipped;
    else if (slot === 'arms') ctx.equipment.arms = equipped;
    else if (slot === 'hands') ctx.equipment.hands = equipped;
    else if (slot === 'waist') ctx.equipment.waist = equipped;
    else if (slot === 'feet') ctx.equipment.feet = equipped;
    else if (slot === 'ring' || slot === 'ring2') {
      if (!ctx.equipment.ring1) ctx.equipment.ring1 = equipped;
      else ctx.equipment.ring2 = equipped;
    }
    // Ki Focus: acts as both weapon and implement for Monks/Assassins
    else if (slot === 'ki focus' || item.magicItemType === 'Ki Focus') {
      equipped.implementType = 'ki focus';
      equipped.weaponGroups = ['ki focus'];
      // Ki Focus can serve as implement if no other implement is equipped
      if (!ctx.equipment.implement) ctx.equipment.implement = equipped;
    }
    // Auto-detect slot from item properties if not explicitly assigned
    else if (item.armorBonus != null && !ctx.equipment.armor) ctx.equipment.armor = equipped;
    else if (item.shieldBonus != null && !ctx.equipment.shield) ctx.equipment.shield = equipped;
    // Embedded components (Warforged): STORED in a forearm, not wielded —
    // routed before the weapon fallback, which would otherwise grab an
    // embedded dagger into the empty main hand. Inert by design: no wield
    // math, no enhancement while stored (shared/rules/embedding).
    else if (slot.startsWith('embedded')) { (ctx.equipment.embedded ??= []).push(equipped); }
    else if (item.weaponGroup && !ctx.equipment.mainHand) ctx.equipment.mainHand = equipped;
    else if (item.implementGroup && !ctx.equipment.implement) ctx.equipment.implement = equipped;

    // Apply basic enhancement bonuses from equipped items.
    const enh = item.enhancement;
    if (enh && enh > 0) {
      if (slot === 'armor' || item.armorBonus != null) {
        const current = ctx.stats.get('Armor Enhancement Bonus') ?? 0;
        ctx.stats.set('Armor Enhancement Bonus', Math.max(current, enh));
      }
      if (slot === 'shield' || item.shieldBonus != null) {
        const current = ctx.stats.get('Shield Bonus') ?? 0;
        ctx.stats.set('Shield Bonus', Math.max(current, enh));
      }
      // Ki Focus: enhancement applies to ALL attacks (weapon + implement)
      // when the character has the KI_FOCUS_USER flag
      if (item.magicItemType === 'Ki Focus' || slot === 'ki focus') {
        const current = ctx.stats.get('Ki Focus Enhancement') ?? 0;
        ctx.stats.set('Ki Focus Enhancement', Math.max(current, enh));
      }
    }
  }
}

/**
 * 0.8.342: is a companion/familiar pick's SOURCE feature out of this build? True when something in the loaded entries
 * grants it and every such grant carries a `requires` that fails now (the Sentinel's Wolf Companion feature for a
 * Druid of the Wastes). A source already granted or chosen, or one no grant node names, is never gated off.
 */
function companionSourceGatedOff(srcId: string, entries: EntryWithRules[], ctx: CharacterEvalContext): boolean {
  if (ctx.grantedIds.has(srcId) || ctx.resolvedChoiceIds?.has(srcId)) return false;
  let grants = 0;
  for (const e of entries) {
    for (const n of e.rules ?? []) {
      if (n.tag !== 'grant' || n.attrs?.name !== srcId) continue;
      grants++;
      const req = n.attrs.requires;
      if (!req || checkRequires(req, ctx)) return false;
    }
  }
  return grants > 0;
}

function evaluateGrantChain(
  ctx: CharacterEvalContext,
  availableEntries: EntryWithRules[],
  rootId: string,
  resolver: EntryResolver,
  globalEvaluated: Set<string>,
) {
  globalEvaluated.add(rootId);
  let changed = true;

  while (changed) {
    changed = false;
    for (const id of [...ctx.grantedIds]) {
      if (globalEvaluated.has(id)) continue;
      globalEvaluated.add(id);

      const entry = availableEntries.find(e => e.internalId === id);
      if (entry) {
        evaluateEntry(entry, ctx, resolver);
        changed = true;
      }
    }
  }
}
