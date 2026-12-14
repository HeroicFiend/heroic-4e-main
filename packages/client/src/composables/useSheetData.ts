/**
 * Sheet view model — transforms V3 builder store state into
 * display-ready character sheet data.
 *
 * This layer exists so that:
 * 1. Multiple sheet layouts can consume the same data
 * 2. Display logic is not embedded in template code
 * 3. Sheet modes (dense, classic, responsive, print) share one model
 *
 * Reads from useBuilderV3Store — the data-driven interpreter-based builder.
 */

import { computed, ref, watch } from 'vue';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { getCachedHomebrewEntries, stalePathCopies } from '../utils/homebrewResolve.js';
import { ALL_SKILLS, SKILL_ABILITY_MAP, SKILL_TRAINING_BONUS } from '@heroic4e/shared/rules/constants.js';
import { skillTakesArmorPenalty, totalArmorCheckPenalty, totalArmorSpeedPenalty, armorSpeedPenaltyWithOverride } from '@heroic4e/shared/rules/skills.js';
import { BACKGROUND_BENEFIT_KEY, resistanceBreakdown } from '@heroic4e/shared/interpreter';
import { skillAbilityUsed } from '../utils/skillAbilityUsed.js';
import { loadBackgroundBenefitText, printedBenefitShown } from '../utils/backgroundBenefitText.js';
import { normalizeBiography, type Biography } from '../utils/biography.js';
import { effectStatLabel } from '@heroic4e/shared/rules/itemProperties.js';
import { resolveMasterworkArmor } from '@heroic4e/shared/rules/masterworkArmor.js';
import { inherentBonusesAt } from '@heroic4e/shared/rules/inherentBonuses.js';
import { baseEntryId } from '../utils/entryId.js';
import { composeItemDisplayName } from '../utils/itemName.js';
import { grantedNotAlsoSelected } from '../utils/sheetPowerDedupe.js';
import { sheetInitiative } from '../utils/sheetInitiative.js';
import { grantTypesById, isGrantedFeatId, isGrantedPowerId } from '../utils/grantKinds.js';
import { itemPowerBlocks, parseItemPowerBlock } from '@heroic4e/shared/combat/compileItemPower.js';
import { itemPowerUseKey, tableCardFor } from '../utils/itemPowerCards.js';
import { poisonRecipePicks, type PoisonRecipePick } from '../utils/assassinPoisons.js';
import { poisonDailyCard } from '../utils/poisonSheetCards.js';
import type { AbilityKey, AbilityScores } from '@heroic4e/shared/rules/types.js';

// ── Exported Interfaces (consumed by sheet pages, export functions) ──

export interface SheetAbility {
  key: AbilityKey;
  name: string;
  base: number;
  racial: number;
  boost: number;
  total: number;
  mod: number;
  modStr: string;
}

export interface SheetSkill {
  name: string;
  ability: string;
  trained: boolean;
  autoTrained: boolean;
  bgTrained: boolean;
  total: number;
  totalStr: string;
  abilityMod: number;
  /** 0.8.366 (75i0U1VC): the ability the modifier is from when a "use X instead" swap gives more than the
   *  governing one (Cincture of the Dragon Spirit: Str for Intimidate), and what allows it. Absent: the governing one. */
  abilityUsed?: string;
  abilitySource?: string | null;
  trainedBonus: number;
  racialBonus: number;
  bgBonus: number;
  halfLevel: number;
  /** Armor/shield check penalty applied to this skill (≤ 0). */
  armorPenalty: number;
}

export interface SheetPower {
  id: string;
  /** CB internal id (ID_FMP_POWER_*) when known — the .dnd4e export wrote our uuid here and the offline
   *  Character Builder could not resolve it (2YWfZzjscCgagEcKuMTU). */
  internalId?: string | null;
  name: string;
  usage: string | null;
  /** 0.8.353 (P-PRINT3): a granted power's own printed usage ("Encounter") in the Feature group, whose `usage` is the
   *  group word "Feature" (the .dnd4e export reads the grouping, so `usage` stays). The print sheet shows this one. */
  printedUsage?: string | null;
  type: string | null;
  level: number | null;
  attackType: string | null;
  keywords: string[];
  displayText: string | null;
  className: string | null;
  /** The class the POWER belongs to per the compendium ("Fighter" for a hybrid's Cleave), where
   *  `className` is the character's class. Only the .dnd4e export's hybrid layout reads it. */
  powerClass?: string | null;
  /** The level of the slot the power was taken in (a level-2 utility picked in the level-6 slot: 6). The
   *  .dnd4e export files a pick under that <Level>; a power the compendium gives no level must not fall to 1. */
  slotLevel?: number | null;
  /** Granted by a class feature, race, feat or path rather than picked in a slot. */
  granted?: boolean;
  /** S11 (E1): an item-granted power carries its own card fields (parsed
   *  from the item's Power line) — there is no compendium power entry to
   *  fetch for it. The card builders read these instead of power-details. */
  fields?: Record<string, string>;
  /** The equipped item the power came from (item-granted powers only). */
  itemName?: string;
}

export interface SheetSection {
  label: string;
  /** `id` is whatever the store holds (a compendium uuid for a selected feat, an internal id for a granted
   *  one); `internalId` is the CB-style ID_FMP_* when we know it. The .dnd4e export needs the second. */
  items: Array<{ name: string; id?: string; internalId?: string; detail?: string; category?: string }>;
}

// ── Helpers ──────────────────────────────────────────────────

function fmtMod(v: number): string { return v >= 0 ? `+${v}` : `${v}`; }
function abilityMod(score: number): number { return Math.floor((score - 10) / 2); }

// ── Power meta enrichment ────────────────────────────────────
// The saved payload stores only power stubs ({id, name}), so SheetPower's
// attackType/keywords start null — which silently degraded every consumer
// that doesn't hydrate its own details: the print sheet's attack-type line
// never rendered, and the Roll20/.dnd4e/Foundry exports omitted range data
// (same family as the "cards lose ranged value" tracker report). This
// module-level cache fetches the meta once per power id and the computeds
// merge it in, upgrading all consumers without per-surface plumbing.
// Deliberately EXCLUDES usage/level — regrouping is per-surface behavior
// (see SheetResponsivePage's Feature-group remap).
const API_BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
interface PowerMeta {
  /** The CB-style internal id for this power, when the compendium knows one (the .dnd4e export writes it). */
  internalId: string | null;
  attackType: string | null;
  keywords: string[];
  level: number | null;
  displayText: string | null;
  powerType: string | null;
  /** Power Usage ("Encounter", "Daily (Special)", …) — granted powers'
   *  real usage for the sheet's inventory tallies. */
  usage: string | null;
  /** The class the power belongs to ("Fighter"), for a hybrid half's at-will slot in the .dnd4e export. */
  className: string | null;
}
const powerMetaCache = ref(new Map<string, PowerMeta>());
const powerMetaInFlight = new Set<string>();

async function fetchPowerMeta(ids: string[]): Promise<void> {
  const wanted = ids.filter(id =>
    id && !id.startsWith('homebrew:') && !powerMetaCache.value.has(id) && !powerMetaInFlight.has(id));
  if (wanted.length === 0) return;
  for (const id of wanted) powerMetaInFlight.add(id);
  try {
    const res = await fetch(`${API_BASE}/api/builder/power-details`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: wanted }),
    });
    if (!res.ok) return;
    const data = await res.json();
    const next = new Map(powerMetaCache.value);
    for (const p of data.powers ?? []) {
      const meta: PowerMeta = {
        internalId: p.internalId ?? null,
        // Full range string preferred; bare base type is better than nothing.
        attackType: p.attackTypeDetail ?? p.attackType ?? null,
        keywords: p.keywords ?? [],
        level: p.level ?? null,
        displayText: p.displayText ?? null,
        powerType: p.powerType ?? null,
        usage: p.powerUsage ?? null,
        className: p.className ?? null,
      };
      next.set(p.id, meta);
      if (p.internalId) next.set(p.internalId, meta);
    }
    powerMetaCache.value = next;
  } catch { /* offline/API hiccup — nulls stay, surfaces degrade gracefully */ }
  finally {
    for (const id of wanted) powerMetaInFlight.delete(id);
  }
}

function powerMeta(id: string): PowerMeta | undefined {
  return powerMetaCache.value.get(id);
}

/** Ids the sheet can name but the meta cache cannot: a compendium uuid whose power-details fetch has not
 *  landed (or failed — a transient 429/offline leaves the cache empty and the watch never re-asks). The
 *  .dnd4e export needs the CB internal id for every one of these: a name-only power in one of the offline
 *  Character Builder's positional slots shifts every later pick and the builder drops the whole level-1
 *  build (0.8.315, the first real character through it). */
function powerIdsMissingMeta(list: Array<{ id: string; internalId?: string | null }>): string[] {
  return list
    .filter(p => !p.internalId && p.id && !p.id.startsWith('homebrew:') && !/^ID_/.test(p.id) && !powerMetaCache.value.has(p.id))
    .map(p => p.id);
}

// Equipment penalty backfill: items equipped before v0.6.039 were saved
// without Check/Speed fields (captured at equip time now). For equipped
// armor/shields missing them, fetch once and merge at read time — the save
// itself stays untouched.
interface EquipMeta { checkPenalty: number | null; speedPenalty: number | null }
const equipMetaCache = ref(new Map<string, EquipMeta>());
const equipMetaInFlight = new Set<string>();

async function fetchEquipMeta(ids: string[]): Promise<void> {
  const wanted = [...new Set(ids.map(id => baseEntryId(id)))].filter(id =>
    id && !id.startsWith('homebrew:') && !equipMetaCache.value.has(id) && !equipMetaInFlight.has(id));
  if (wanted.length === 0) return;
  for (const id of wanted) equipMetaInFlight.add(id);
  try {
    const res = await fetch(`${API_BASE}/api/interpreter/equipment-details`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ids: wanted }),
    });
    if (!res.ok) return;
    const data = await res.json();
    const next = new Map(equipMetaCache.value);
    for (const it of data.items ?? []) {
      next.set(it.id, { checkPenalty: it.checkPenalty ?? null, speedPenalty: it.speedPenalty ?? null });
    }
    // Items the API didn't return (or pre-deploy API without the fields)
    // cache as no-penalty so we don't refetch forever.
    for (const id of wanted) if (!next.has(id)) next.set(id, { checkPenalty: null, speedPenalty: null });
    equipMetaCache.value = next;
  } catch { /* offline — penalties stay unapplied for legacy items */ }
  finally {
    for (const id of wanted) equipMetaInFlight.delete(id);
  }
}

/** Equipped armor/shield items with penalty fields backfilled from the cache
 *  when the stored item predates them. */
function withPenaltyBackfill(
  items: Array<{ id: string; equippedSlot?: string; checkPenalty?: number; speedPenalty?: number }>,
): Array<{ equippedSlot?: string; checkPenalty?: number; speedPenalty?: number }> {
  const needsFetch: string[] = [];
  const out = items.map(it => {
    if ((it.equippedSlot === 'armor' || it.equippedSlot === 'shield')
      && it.checkPenalty === undefined && it.speedPenalty === undefined) {
      const meta = equipMetaCache.value.get(baseEntryId(it.id));
      if (meta) {
        return { ...it, checkPenalty: meta.checkPenalty ?? undefined, speedPenalty: meta.speedPenalty ?? undefined };
      }
      needsFetch.push(it.id);
    }
    return it;
  });
  if (needsFetch.length > 0) void fetchEquipMeta(needsFetch);
  return out;
}

const ABILITY_FULL_NAMES: Record<AbilityKey, string> = {
  Str: 'Strength', Con: 'Constitution', Dex: 'Dexterity',
  Int: 'Intelligence', Wis: 'Wisdom', Cha: 'Charisma',
};

// ── Composable ───────────────────────────────────────────────

export function useSheetData() {
  const store = useBuilderV3Store();

  // ── Identity ──────────────────────────────────────────────
  // Theme/background/deity are stored as internal ids — resolve display
  // names (they rendered as raw "ID_FMP_…" on every sheet layout) and carry
  // the background benefit / theme description from the loaded bundles
  // (these were hardcoded null, leaving their sheet sections dead).
  // 0.8.358: the background's printed benefit, in its own words (utils/backgroundBenefitText.ts) - read once the
  // background is known, shown when the benefit is this character's.
  const bgBenefitText = ref<string | null>(null);
  watch(() => store.backgroundName as string, async (id) => {
    bgBenefitText.value = null;
    if (!id || !id.startsWith('ID_')) return;
    try { const text = await loadBackgroundBenefitText(id); if (store.backgroundName === id) bgBenefitText.value = text; } catch { /* offline: the line is left out */ }
  }, { immediate: true });
  const identity = computed(() => {
    const bgEntry = store.backgroundName
      ? store.backgroundBundle.find(e => e.internalId === store.backgroundName) : undefined;
    const themeEntry = store.themeName
      ? store.themeBundle.find(e => e.internalId === store.themeName) : undefined;
    // 0.8.342: a homebrew theme or background is named by its own loaded entry — the official name map
    // does not know it, and the header printed its raw "homebrew:…" id.
    const resolveName = (id: string | null | undefined): string | null => {
      if (!id) return null;
      const own = id === store.themeName ? themeEntry : id === store.backgroundName ? bgEntry : undefined;
      return store.nameMap[id] ?? own?.name ?? (id.startsWith('homebrew:') ? homebrewGrantName(id) : null) ?? id;
    };
    return {
    name: store.characterName || 'Unnamed Character',
    level: store.level,
    tier: store.level >= 21 ? 'epic' : store.level >= 11 ? 'paragon' : 'heroic',
    race: store.raceName,
    class: store.className,
    theme: resolveName(store.themeName),
    themeDesc: themeEntry?.specifics?.['Short Description'] ?? null,
    background: resolveName(store.backgroundName),
    backgroundBenefit: printedBenefitShown({
      text: bgBenefitText.value ?? bgEntry?.specifics?.['Benefit'] ?? null,
      hasPicks: [...store.grantedIds].some((id: string) => id.startsWith('ID_INTERNAL_BACKGROUND_ASSOCIATION_')),
      ownElementId: bgEntry?.name ? (store.backgroundBundle.find(e => e.name === `${bgEntry.name} Benefit`)?.internalId ?? null) : null,
      pickedElementId: store.resolvedChoices[BACKGROUND_BENEFIT_KEY],
    }),
    // 0.8.361 (0ArVfL6O): the deities also worshipped are printed after the primary — every sheet layout
    // prints this one string, and before they were shown nowhere but the builder's Details step.
    deity: [store.deityDisplayName, ...(store.deityDisplayName ? store.additionalDeityNames ?? [] : [])].filter(Boolean).join(', ') || null,
    deityInternalId: store.deityName || null,
    alignment: store.alignment || null,
    // Race-granted + chosen languages — the store computes the merged list
    // (the old textProperties path was dead: race Languages live in entry
    // FIELDS, not rules, so Common never showed).
    languages: store.languages ?? [],
    // Level-gate the labels: the stored path/destiny ids survive a de-level
    // (so re-leveling restores them) but a level-5 sheet must not claim a
    // paragon path. Features are already level-gated by the interpreter.
    // 0.8.349: a homebrew path/destiny is named by its own loaded entry (store.paragonPathName), as the
    // homebrew theme and background are above.
    paragonPath: store.level >= 11 && store.paragonPathInternalId
      ? (store.paragonPathName ?? homebrewGrantName(store.paragonPathInternalId)) : null,
    epicDestiny: store.level >= 21 && store.epicDestinyInternalId
      ? (store.epicDestinyName ?? homebrewGrantName(store.epicDestinyInternalId)) : null,
    size: store.size,
    speed: store.speed,
    supportLevel: store.isEssentials ? 'essentials' : store.isPsionic ? 'psionic' : 'full',
    supportNote: '',
    // Internal ids for .dnd4e export — CB files carry internal-id on
    // Race/Class/etc.; name-only elements don't survive re-import.
    raceInternalId: store.raceInternalId ?? null,
    classInternalId: store.classInternalId ?? null,
    backgroundInternalId: store.backgroundName ?? null,
    themeInternalId: store.themeName ?? null,
    paragonPathInternalId: store.level >= 11 ? (store.paragonPathInternalId ?? null) : null,
    epicDestinyInternalId: store.level >= 21 ? (store.epicDestinyInternalId ?? null) : null,
    };
  });

  // ── Biography ─────────────────────────────────────────────
  // 0.8.363 (qfGa8GHw): what the printed sheet's biography block holds, plus the race's size and the
  // character's chosen background elements ("a list of chosen Background items"). components/sheet/SheetBiography.
  const biography = computed((): Biography & { size: string | null; backgroundElements: Array<{ label: string; value: string }> } => {
    const id = identity.value;
    const elements: Array<{ label: string; value: string }> = [];
    if (id.background) elements.push({ label: 'Background', value: id.background });
    for (const n of store.additionalBackgroundNames ?? []) if (n) elements.push({ label: 'Background', value: n });
    if (id.backgroundBenefit) elements.push({ label: 'Benefit', value: id.backgroundBenefit });
    if (id.theme) elements.push({ label: 'Theme', value: id.theme });
    return { ...normalizeBiography(store.biography), size: store.size ?? null, backgroundElements: elements };
  });

  // ── Abilities ─────────────────────────────────────────────
  const abilities = computed((): SheetAbility[] => {
    const keys: AbilityKey[] = ['Str', 'Con', 'Dex', 'Int', 'Wis', 'Cha'];
    return keys.map(k => {
      const base = store.baseAbilities[k];
      const total = store.totalAbilities[k];
      const bonus = total - base;
      const m = abilityMod(total);
      return {
        key: k, name: ABILITY_FULL_NAMES[k],
        // `racial` is the WHOLE gap between the base score and the final one — the racial +2, every
        // level-up increase and the tier bumps at 11 and 21, all in one number. The name is a lie the
        // sheet UI has always lived with; nothing but this file computes it. Do NOT read it as "the
        // racial bonus": the .dnd4e export did, and wrote a Race Ability Bonus element for all six
        // abilities of a paragon character. The real picks are `raceAbilityBonuses` and
        // `abilityIncreases` below.
        base, racial: bonus, boost: 0, total, mod: m, modStr: fmtMod(m),
      };
    });
  });

  // ── Combat stats ──────────────────────────────────────────
  const combat = computed(() => {
    const def = store.defenses;
    const statBonuses = store.context?.statBonuses as Map<string, { value: number; type: string | null; source: string }[]> | undefined;
    // Ability-substitution feats (Battle Intuition's "use Wis instead of Dex")
    // write an Ability-typed bonus into the "Initiative" stat bucket alongside
    // the scaffolding's Dex entry — ability-type stacking takes the highest,
    // which IS the substitution rule. (The bucket's untyped entries are the
    // scaffolding's own half-level and a stale eval-order snapshot of
    // "Initiative Misc" — recomputed live here instead.) 0.8.348: shared with
    // the save-time stamp (utils/sheetInitiative.ts), which had read the stale stat.
    const init = sheetInitiative({ dexScore: store.totalAbilities.Dex, level: store.level, initiativeMisc: store.stats.get('Initiative Misc') ?? 0, statBonuses });
    const initMisc = init.misc;
    const halfLevel = init.halfLevel;
    const bestAbility = init.ability;
    const initiative = init.total;
    const armorItem = store.selectedEquipmentList.find(e => e.equippedSlot === 'armor');
    // Same enhancement precedence buildEquipmentState uses for the
    // interpreter's EquippedItem — attached enchantment, then the item's own
    // field, then the "+N" in its name — so the sheet cannot disagree with
    // the AC the interpreter derived.
    // 0.8.345: under the inherent-bonus option the defense track counts as the suit's enhancement for
    // the masterwork ladder (rules/inherentBonuses.ts) — the same max the interpreter takes.
    const armorMasterwork = resolveMasterworkArmor({
      internalId: armorItem?.internalId,
      category: armorItem?.armorCategory ?? armorItem?.armorType,
      armorBonus: armorItem?.armorBonus,
      enhancement: Math.max(
        armorItem?.enchantment?.enhancement
          ?? armorItem?.enhancement
          ?? Number(/\+(\d)\b/.exec(armorItem?.name ?? '')?.[1] ?? 0),
        store.inherentBonuses ? inherentBonusesAt(store.level).defense : 0,
      ),
    });

    // Tap-workup breakdown, mirroring the attack-line treatment
    const initiativeParts: Array<{ label: string; value: number }> = [];
    initiativeParts.push({
      label: bestAbility.source === 'Dex modifier'
        ? 'Dex modifier'
        : `${bestAbility.source.replace(/\s*\(Ability\)\s*$/i, '')} (replaces Dex)`,
      value: bestAbility.value,
    });
    initiativeParts.push({ label: '(½ level)', value: halfLevel });
    const miscBonuses = statBonuses?.get('Initiative Misc') ?? [];
    let attributed = 0;
    for (const b of miscBonuses) {
      initiativeParts.push({ label: b.source.replace(/\s*\((Power|Feat|Item|Untyped)\)\s*$/i, ` (${b.type ?? 'misc'})`), value: b.value });
      attributed += b.value;
    }
    if (initMisc !== attributed) {
      initiativeParts.push({ label: 'Misc', value: initMisc - attributed });
    }

    // Armor speed penalty (plate/scale −1) — the interpreter's Speed stat
    // doesn't include equipment fields, so it's applied at the display model.
    // Dwarves ignore it entirely (Encumbered Speed racial trait) — caught by
    // the .dnd4e parity corpus (Dwrf_Axe in chainmail keeps speed 5).
    const ignoresArmorSpeed = store.grantedNames?.has?.('Encumbered Speed') ?? false;
    // Heavy Armor Agility-style feats appear as an Armor-typed Speed bonus
    // of 0 that supersedes the armor's own penalty (CB slot semantics).
    const speedPenalty = ignoresArmorSpeed
      ? 0
      : armorSpeedPenaltyWithOverride(
        totalArmorSpeedPenalty(withPenaltyBackfill(store.selectedEquipmentList)),
        store.context?.statBonuses?.get('Speed') as Array<{ type?: string | null; value: number }> | undefined,
      );

    return {
      hp: store.hp,
      bloodied: Math.floor(store.hp / 2),
      surges: store.surges,
      surgeValue: store.surgeValue,
      // Psionic augmentation pool — the builder sidebar showed it, the
      // sheet never did.
      // Gate on the pool, not isPsionic — that flag only sees FULL
      // augmentation (AUGMENT_POWERS), so hybrid psionic characters
      // (PSIONIC_AUGMENTATION_(HYBRID) path) had PP computed but hidden.
      powerPoints: (store.powerPoints || hybridPowerPoints.value) > 0
        ? (store.powerPoints || hybridPowerPoints.value)
        : null,
      // Book movement prose with no rules element ("swamp walk", pixie
      // flight) — text or nothing (trackers VgPGQLrq/f6abWNo3).
      speedNote: store.raceSpeedNote || null,
      speed: (typeof store.speed === 'number' ? store.speed + speedPenalty : store.speed),
      armorSpeedPenalty: speedPenalty,
      initiative,
      initiativeStr: fmtMod(initiative),
      initiativeParts,
      ac: def.ac,
      fort: def.fortitude,
      ref: def.reflex,
      will: def.will,
      // Masterwork (PHB p.212): the interpreter already derived AC off the
      // upgraded armor bonus, so the sheet's armour line and the Roll20
      // ac-armor attribute have to name and count the same suit — otherwise
      // the displayed parts no longer add up to the displayed AC.
      armorName: armorMasterwork
        ? `${armorItem?.name ?? 'Armor'} (${armorMasterwork.name})`
        : (armorItem?.name ?? 'None'),
      armorBonus: armorMasterwork?.armorBonus ?? armorItem?.armorBonus ?? 0,
      isHeavyArmor: ['chain', 'scale', 'plate'].includes(armorItem?.armorType?.toLowerCase() ?? ''),
    };
  });

  // ── Skills ────────────────────────────────────────────────
  const skills = computed((): SheetSkill[] => {
    const halfLevel = Math.floor(store.level / 2);

    // 0.8.363 (H7cvmyZ4): the store's one answer — the skills the interpreter trained, the same test
    // the stamp (and so the table) uses. This read `held training ids ∪ Skills-step picks`, and a training chosen with
    // its feat (Binding Initiate's Religion) was in neither: +4 on the sheet against +9 in the builder.
    const autoSkills = store.autoTrainedSkillNames as Set<string>;
    const trainedSet = store.trainedSkillSet as Set<string>;

    // Armor/shield check penalty hits Str/Dex/Con-based checks (PHB 212).
    const acp = totalArmorCheckPenalty(withPenaltyBackfill(store.selectedEquipmentList), store.armorFinesseTypesOf);

    return ALL_SKILLS.map(name => {
      const ability = SKILL_ABILITY_MAP[name] as AbilityKey;
      const autoTrained = autoSkills.has(name);
      const trained = trainedSet.has(name);
      // Ability-substitution feats (Strong-Arm Tactics: "+Strength modifier"
      // Ability-typed on the Intimidate bucket) — same-type-takes-highest
      // against the governing mod, mirroring the Initiative treatment above.
      const used = skillAbilityUsed(store.context, name, ability);
      const am = used.mod;
      const trainedBonus = trained ? SKILL_TRAINING_BONUS : 0;
      const racialBonus = store.stats.get(`${name} Misc`) ?? 0;
      const armorPenalty = skillTakesArmorPenalty(name) ? acp : 0;
      const total = am + halfLevel + trainedBonus + racialBonus + armorPenalty;

      return {
        name, ability, trained, autoTrained, bgTrained: false,
        total, totalStr: fmtMod(total),
        abilityMod: am, trainedBonus, racialBonus, bgBonus: 0, halfLevel, armorPenalty,
        ...(used.ability !== ability ? { abilityUsed: used.ability, abilitySource: used.source } : {}),
      };
    });
  });

  const passivePerception = computed(() => {
    const perc = skills.value.find(s => s.name === 'Perception');
    return perc ? 10 + perc.total : 10;
  });

  const passiveInsight = computed(() => {
    const ins = skills.value.find(s => s.name === 'Insight');
    return ins ? 10 + ins.total : 10;
  });

  // ── Powers ────────────────────────────────────────────────
  // Powers GRANTED by features/traits (Call Spirit Companion, Inspiring
  // Word, racial powers, …) — they never pass through selectedPowerMap, so
  // without this they were missing from the sheet entirely.
  // B4rmS8ppOOlYPmbL0QlL: a grant that ALSO sits in a slot (imports before 0.8.278 slotted
  // class-feature, path and past-life racial powers) shows one card — the pick's — not two.
  const grantTypes = computed(() => grantTypesById(store.context?.appliedEntries));
  // House-rule powers (the Powers step's "House-rule powers", the Customize panel's bonus entries): a power
  // added by hand is on the sheet whatever its id looks like — a homebrew power's id carries no POWER_, and
  // its name lives on the bonus entry (SDIhG4MSGhdsmaJo3AfW, 0.8.326).
  const bonusPowerNames = computed(() => new Map(
    (store.bonusEntries ?? []).filter(e => e.category === 'power').map(e => [e.internalId || e.id, e.name])));
  const grantedPowerItems = computed((): SheetPower[] => grantedNotAlsoSelected(
    [...new Set([...store.grantedIds, ...bonusPowerNames.value.keys()])]
      // What the grant node typed `(Power)` (the Fey Beast Tamer's "Trained Displacer Beast" card,
      // ID_TIV_FEY_BEAST_COMPANION-1), else the old POWER_ id test; never power-source scaffolding.
      .filter(id => bonusPowerNames.value.has(id) || isGrantedPowerId(id, grantTypes.value))
      // A homebrew power a homebrew theme/feature grants (0.8.342) has no official name — its pack names it.
      .map(id => ({ id, name: store.nameMap[id] || bonusPowerNames.value.get(id) || (id.startsWith('homebrew:') ? homebrewGrantName(id) : null) || id }))
      .filter(t => t.name !== t.id)
      .map(t => ({
        id: t.id, name: t.name,
        // A grant, not a pick. The .dnd4e export must not list it at Level level: the offline builder
        // regenerates grants under the feature that gives them, and a second copy at the root made it
        // drop the whole class (the first real character through it, 0.8.315).
        granted: true,
        usage: null,
        type: powerMeta(t.id)?.powerType ?? null,
        level: powerMeta(t.id)?.level ?? null,
        attackType: powerMeta(t.id)?.attackType ?? null,
        keywords: powerMeta(t.id)?.keywords ?? [],
        displayText: powerMeta(t.id)?.displayText ?? null,
        className: store.className,
      })),
    Object.values(store.activePowerSelections),
  ));

  // ── S11 (E1, lIaMPYTE — the Bracers of Archery daily): item-granted powers ──
  // Every EQUIPPED item's card (and its attached enchantment's) is read once —
  // official items through entry-details, pack items from the homebrew cache
  // — and each "Power (Daily ✦ …)" block becomes a card under Powers, parsed
  // by the same shared reader the delve's bar used since S4. One rule for the
  // shape of an item power, never an item by name or slot.
  const itemCardCache = ref(new Map<string, Record<string, string>>());
  const itemCardInFlight = new Set<string>();
  async function fetchItemCards(ids: string[]): Promise<void> {
    const wanted = [...new Set(ids)].filter(id => id && !itemCardCache.value.has(id) && !itemCardInFlight.has(id));
    if (wanted.length === 0) return;
    for (const id of wanted) itemCardInFlight.add(id);
    const next = new Map(itemCardCache.value);
    try {
      const homebrew = wanted.filter(id => id.startsWith('homebrew:'));
      if (homebrew.length) {
        const { getCachedHomebrewEntries, resolveHomebrewBundle, HOMEBREW_MARKER } = await import('../utils/homebrewResolve.js');
        for (const id of homebrew) {
          let root = getCachedHomebrewEntries([id]).find(e => e.internalId === id);
          if (!root) { try { root = (await resolveHomebrewBundle(id)).find(e => e.internalId === id); } catch { /* unreadable pack */ } }
          const fields: Record<string, string> = {};
          for (const [k, v] of Object.entries(root?.specifics ?? {})) if (k !== HOMEBREW_MARKER && typeof v === 'string') fields[k] = v;
          next.set(id, fields);
        }
      }
      const official = wanted.filter(id => !id.startsWith('homebrew:'));
      if (official.length) {
        const res = await fetch(`${API_BASE}/api/builder/entry-details`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ids: official }),
        });
        if (res.ok) {
          const data = await res.json() as { entries?: Array<{ id: string; internalId?: string; fields?: Record<string, string> }> };
          for (const e of data.entries ?? []) {
            for (const key of [e.id, e.internalId]) if (key && official.includes(key)) next.set(key, e.fields ?? {});
          }
        }
        // Ids the API did not return cache as empty so we never refetch forever.
        for (const id of official) if (!next.has(id)) next.set(id, {});
      }
      itemCardCache.value = next;
    } catch { /* offline — the item powers appear on a later load */ }
    finally { for (const id of wanted) itemCardInFlight.delete(id); }
  }

  /** The equipped rows whose cards can carry a power: the item, and its attached enchantment. */
  const equippedCardIds = computed(() => {
    const out: Array<{ rowId: string; cardId: string; itemName: string; cardName: string; enchantment?: boolean }> = [];
    for (const e of store.selectedEquipmentList) {
      if (!e.equippedSlot) continue;
      const rowId = e.id || e.internalId;
      const own = baseEntryId(e.internalId?.startsWith('homebrew:') ? e.internalId : (e.id || e.internalId));
      if (own) out.push({ rowId, cardId: own, itemName: e.name, cardName: e.name });
      const ench = e.enchantment;
      if (ench?.id || ench?.internalId) {
        const eid = ench.internalId?.startsWith('homebrew:') ? ench.internalId : (ench.id || ench.internalId);
        out.push({ rowId, cardId: eid, itemName: e.name, cardName: ench.name, enchantment: true });
      }
    }
    return out;
  });
  watch(equippedCardIds, (list) => { void fetchItemCards(list.map(c => c.cardId)); }, { immediate: true });

  const itemPowerItems = computed((): SheetPower[] => {
    const out: SheetPower[] = [];
    // 0.8.351 (O-ITEMS — lIaMPYTE): the card the campaign table reads for each row, so the sheet marks its powers used
    // under the table's key (utils/itemPowerCards `itemPowerUseKey`).
    const tableCards = new Map<string, string | null>();
    for (const rowId of new Set(equippedCardIds.value.map(c => c.rowId))) {
      tableCards.set(rowId, tableCardFor(equippedCardIds.value.filter(c => c.rowId === rowId).map(c => {
        const card = itemCardCache.value.get(c.cardId);
        return { cardId: c.cardId, enchantment: !!c.enchantment, hasPowers: !!card && itemPowerBlocks(card).length > 0 };
      })));
    }
    for (const c of equippedCardIds.value) {
      const card = itemCardCache.value.get(c.cardId);
      if (!card) continue;
      itemPowerBlocks(card).forEach((block, i) => {
        const { input, usageRaw } = parseItemPowerBlock(block.text, c.cardName, block.keyUsage);
        const usageWord = (usageRaw.split(/[✦•]/)[0] ?? '').trim();
        const usage = /daily/i.test(usageWord) ? 'Daily' : /encounter/i.test(usageWord) ? 'Encounter' : /at.?will/i.test(usageWord) ? 'At-Will' : (usageWord || 'Item');
        const fields: Record<string, string> = { 'Power Usage': usageRaw || usage, 'Action Type': input.actionType ?? 'Standard Action' };
        if (input.keywords.length) fields['Keywords'] = input.keywords.join(', ');
        if (input.rangeLine) fields['Attack Type'] = input.rangeLine;
        if (input.triggerLine) fields['Trigger'] = input.triggerLine;
        if (input.target) fields['Target'] = input.target;
        if (input.attackLine) fields['Attack'] = input.attackLine;
        if (input.hitLine) fields['Hit'] = input.hitLine;
        if (input.missLine) fields['Miss'] = input.missLine;
        if (input.effectLine) fields['Effect'] = input.effectLine;
        // A power block with none of the card's lines is not a power (a fragment).
        if (!input.effectLine && !input.attackLine && !input.hitLine && !input.triggerLine) return;
        out.push({
          id: itemPowerUseKey(c.rowId, c.cardId, i, tableCards.get(c.rowId) ?? null),
          name: c.cardName,
          usage,
          type: input.attackLine ? 'Attack' : 'Utility',
          level: null,
          attackType: input.rangeLine ?? null,
          keywords: input.keywords,
          displayText: `${c.itemName === c.cardName ? '' : `${c.itemName} · `}Item ${usage} · ${input.actionType}`,
          className: null,
          fields,
          itemName: c.itemName,
        });
      });
    }
    return out;
  });

  // 0.8.351 (B-HYB2 — RFacxYZDQIPg6sgB6tak): a daily slot a hybrid executioner filled with a poison recipe
  // ("Hybrid Poison Use 5") shows as the poison it makes (utils/assassinPoisons.ts + utils/poisonSheetCards.ts).
  const poisonDailyPicks = computed(() => {
    const ids = new Set<string>();
    for (const p of Object.values(store.activePowerSelections)) {
      const iid = powerMeta(p.id)?.internalId ?? (p as { internalId?: string }).internalId ?? (/^ID_/.test(p.id) ? p.id : null);
      if (iid) ids.add(iid);
    }
    if (!ids.size) return new Map<string, PoisonRecipePick>();
    const picks = poisonRecipePicks([...store.choiceBundles, ...store.classBundle], store.resolvedChoices, ids);
    return new Map(picks.filter(k => k.inPlaceOfDaily).map(k => [k.providerId, k] as const));
  });
  watch(poisonDailyPicks, m => { if (m.size) void fetchItemCards([...m.values()].map(k => k.itemId)); }, { immediate: true });

  const powers = computed((): SheetPower[] => [
    // activePowerSelections, NOT the raw map: de-leveling strands picks in
    // slots that no longer exist — those must never reach sheet or exports.
    ...Object.values(store.activePowerSelections).map((p): SheetPower => {
      const row: SheetPower = {
        id: p.id, name: p.name,
        internalId: powerMeta(p.id)?.internalId ?? (/^ID_/.test(p.id) ? p.id : null),
        usage: null,
        type: powerMeta(p.id)?.powerType ?? null,
        level: powerMeta(p.id)?.level ?? null,
        attackType: powerMeta(p.id)?.attackType ?? null,
        keywords: powerMeta(p.id)?.keywords ?? [],
        displayText: powerMeta(p.id)?.displayText ?? null,
        className: store.className,
      };
      const pick = poisonDailyPicks.value.get(row.internalId ?? (p as { internalId?: string }).internalId ?? '');
      if (!pick) return row;
      return poisonDailyCard(row, pick, null, itemCardCache.value.get(pick.itemId)) ?? row;
    }),
    ...grantedPowerItems.value,
    ...itemPowerItems.value,
  ]);

  // ── Hybrid power points (glossary "Psionic Augmentation and Hybrid
  // Characters"): with the Hybrid Power Point Option chosen, PP is DERIVED
  // from the augmentable at-will attack powers you have — 2 each at levels
  // 1–10, 4 at 11–20, 6 at 21–30, recalculated on swap. Not a stat schedule
  // (the option entry is rules-less BY DESIGN); the empty PP display for
  // hybrids was this computation simply not existing anywhere. ──
  const HYBRID_PP_OPTION = 'ID_INTERNAL_CLASS_FEATURE_HYBRID_POWER_POINT_OPTION';
  const hybridPowerPoints = computed(() => {
    const hasOption = Object.values(store.resolvedChoices ?? {}).includes(HYBRID_PP_OPTION);
    if (!hasOption) return 0;
    let pp = 0;
    for (const p of powers.value) {
      const meta = powerMeta(p.id);
      const kws = meta?.keywords ?? p.keywords ?? [];
      const type = (meta?.powerType ?? p.type ?? '').toLowerCase();
      if (type !== 'attack') continue;
      if (!kws.some(k => /augmentable/i.test(k))) continue;
      const lvl = meta?.level ?? p.level ?? 1;
      pp += lvl >= 21 ? 6 : lvl >= 11 ? 4 : 2;
    }
    return pp;
  });

  // Request meta for any power ids not yet cached (deduped module-wide).
  // Item-granted powers carry their own fields — no compendium power to fetch.
  watch(powers, (list) => { void fetchPowerMeta(list.filter(p => !p.fields).map(p => p.id)); }, { immediate: true });

  /** Resolve every selected power's compendium meta (internal id, usage, keywords) before something that
   *  cannot degrade gracefully reads the sheet — the .dnd4e export. Re-asks for anything still missing,
   *  even if an earlier request is in flight or failed, and returns once that request settles. */
  async function ensurePowerMeta(): Promise<void> {
    const missing = powerIdsMissingMeta(powers.value);
    if (missing.length === 0) return;
    for (const id of missing) powerMetaInFlight.delete(id);
    await fetchPowerMeta(missing);
  }

  const powersByUsage = computed(() => {
    const groups: Record<string, SheetPower[]> = {
      'At-Will': [], 'Encounter': [], 'Daily': [], 'Utility': [],
    };
    // 0.8.351 (P-PRINT2): in slot order ("Encounter:0", "Encounter:1", …). The map's own key order is whatever order
    // the saved picks came back in, and it was not stable: the same character printed its powers in a different order
    // from one load to the next (seen across Chromium, WebKit and Firefox prints of one sheet minutes apart).
    const slotIndex = (k: string): number => { const n = Number(k.slice(k.lastIndexOf(':') + 1)); return Number.isFinite(n) ? n : Number.MAX_SAFE_INTEGER; };
    const picks = Object.entries(store.activePowerSelections)
      .sort(([a], [b]) => {
        const ua = a.slice(0, a.lastIndexOf(':')), ub = b.slice(0, b.lastIndexOf(':'));
        return ua === ub ? slotIndex(a) - slotIndex(b) : (ua < ub ? -1 : 1);
      });
    for (const [key, power] of picks) {
      const usage = key.split(':')[0];
      const mapped = usage in groups ? usage : 'Utility';
      groups[mapped].push({
        id: power.id, name: power.name,
        // The CB internal id rides here too: the .dnd4e export reads THIS grouping, and without it every
        // selected power went out name-only and the offline builder dropped the level-1 build (0.8.315).
        internalId: powerMeta(power.id)?.internalId ?? (/^ID_/.test(power.id) ? power.id : null),
        usage: mapped,
        type: powerMeta(power.id)?.powerType ?? null,
        level: powerMeta(power.id)?.level ?? null,
        attackType: powerMeta(power.id)?.attackType ?? null,
        keywords: powerMeta(power.id)?.keywords ?? [],
        displayText: powerMeta(power.id)?.displayText ?? null,
        className: store.className,
        powerClass: powerMeta(power.id)?.className ?? null,
        slotLevel: (() => { const idx = Number(key.split(':')[1]); return Number.isFinite(idx) ? store.slotEffectiveLevel(usage, idx) : null; })(),
      });
    }
    // Feature-granted powers get their own group (usage varies per power —
    // the card shows the real usage once details load).
    if (grantedPowerItems.value.length > 0) {
      // 0.8.362 (H7cvmyZ4): the usage the build gives the power (Binding Initiate's pact powers as encounter powers).
      groups['Feature'] = grantedPowerItems.value.map(p => ({ ...p, usage: 'Feature',
        printedUsage: (store.powerUsageOverrides as Map<string, string> | undefined)?.get(p.id.toLowerCase()) ?? powerMeta(p.id)?.usage ?? null }));
    }
    // S11 (E1): item-granted powers get their own group; each card keeps the
    // item's own usage word (Daily / Encounter / At-Will) on its band.
    if (itemPowerItems.value.length > 0) {
      groups['Item'] = itemPowerItems.value;
    }
    return groups;
  });

  // ── Features & traits ─────────────────────────────────────
  // Homebrew traits/features are synthetic granted entries whose ids look
  // like homebrew:pack:entry#trait0 — the official name map doesn't know
  // them, so their names come from the homebrew bundle cache.
  function homebrewGrantName(id: string): string | null {
    const [e] = getCachedHomebrewEntries([id]).filter(en => en.internalId === id);
    return e?.name ?? null;
  }

  // Chosen homebrew feature/trait options live in resolvedChoices (choice
  // resolutions land in grantedNames but not grantedIds) — surface them too.
  function chosenHomebrewIds(kind: 'feature' | 'trait'): string[] {
    const re = new RegExp(`^homebrew:.*#${kind}\\d+o\\d+$`);
    return Object.values(store.resolvedChoices).filter(v => typeof v === 'string' && re.test(v));
  }

  const racialTraits = computed((): SheetSection => ({
    label: 'Racial Traits',
    items: [...new Set([
      ...[...store.grantedIds].filter(id => id.includes('RACIAL_TRAIT') || /^homebrew:.*#trait\d+$/.test(id)),
      ...chosenHomebrewIds('trait'),
    ])]
      .map(id => ({ name: store.nameMap[id] || homebrewGrantName(id) || id, id }))
      .filter(t => t.name !== t.id),
  }));

  /** Feature ids the paragon path / epic destiny chains granted — the
   *  store captures these as a grantedIds diff during recompute (bundle
   *  membership can't attribute: payload restores share one bundle array
   *  across every ref). Fills the Paragon Path / Epic Destiny sheet
   *  sections (items was hardcoded [] — the sections rendered as bare
   *  headers forever) and keeps those features out of the
   *  generic Class Features block. */
  function pathFeatureIds(granted: Set<string>): string[] {
    return [...granted].filter(id => id.includes('CLASS_FEATURE'));
  }
  const pathFeatureIdSet = computed(() => new Set([
    ...pathFeatureIds(store.paragonPathGrantedIds ?? new Set()),
    ...pathFeatureIds(store.epicDestinyGrantedIds ?? new Set()),
  ]));

  const classFeatures = computed((): SheetSection => ({
    label: 'Class Features',
    items: [...new Set([
      ...[...store.grantedIds].filter(id => id.includes('CLASS_FEATURE') || /^homebrew:.*#feature\d+$/.test(id)),
      // Build-option CHOICES (Rageblood Vigor vs Thaneborn Triumph…) live in
      // resolvedChoices, not grantedIds — chosen features never rendered
      // here (a user's barbarian).
      ...Object.values(store.resolvedChoices ?? {}).filter(
        (v): v is string => typeof v === 'string' && v.includes('CLASS_FEATURE')),
      ...chosenHomebrewIds('feature'),
    ])]
      .filter(id => !pathFeatureIdSet.value.has(id))
      .map(id => ({ name: store.nameMap[id] || homebrewGrantName(id) || id, id }))
      .filter(t => t.name !== t.id),
  }));

  const ABILITY_SHORT_TO_FULL: Record<string, string> = {
    Str: 'Strength', Con: 'Constitution', Dex: 'Dexterity',
    Int: 'Intelligence', Wis: 'Wisdom', Cha: 'Charisma',
  };
  const titleAbility = (s: string): string =>
    ABILITY_SHORT_TO_FULL[s] ?? (s.charAt(0).toUpperCase() + s.slice(1).toLowerCase());

  /** Which abilities the RACE raised, by full name. Two sources, because 4e has two kinds of race:
   *  a fixed "+2 Dexterity, +2 Wisdom" lands in `grantedIds` as the scaffolding element, and a
   *  "+2 to one ability of your choice" is a resolved pick that the store maps to the same id
   *  (stores/builder-v3.ts). The .dnd4e export needs the elements back; nothing else reads this. */
  const raceAbilityBonuses = computed((): string[] => {
    const PREFIX = 'ID_INTERNAL_RACE_ABILITY_BONUS_';
    const granted = [...(store.grantedIds ?? [])]
      .filter((id): id is string => typeof id === 'string' && id.startsWith(PREFIX))
      .map(id => titleAbility(id.slice(PREFIX.length)));
    // The floating-racial-bonuses house rule replaces the race's own picks; the store skips them
    // when it is on, so we do too rather than exporting a bonus that is not being applied.
    const picked = store.floatingRacialBonuses ? [] : Object.entries(store.resolvedChoices ?? {})
      .filter(([k]) => k.startsWith('Race Ability Bonus:'))
      .map(([, v]) => titleAbility(String(v)));
    return [...new Set([...granted, ...picked])];
  });

  /** The level-up ability increases, as the levels they were taken at. These are the player's own
   *  picks — keys look like "Ability Increase (Level 8):…" and hold a short ability key. Levels
   *  above the character's own are stored but not applied, and are not exported either. */
  const abilityIncreases = computed((): Array<{ level: number; name: string }> =>
    Object.entries(store.resolvedChoices ?? {})
      .filter(([k]) => k.startsWith('Ability Increase'))
      .map(([k, v]) => ({ level: parseInt(k.match(/\(Level (\d+)\)/)?.[1] ?? '0', 10), name: titleAbility(String(v)) }))
      .filter(x => x.level > 0 && x.level <= store.level)
      .sort((a, b) => a.level - b.level));

  /** The class BUILD the character picked — "Guardian Fighter", "Control Wizard". It is a resolved
   *  choice, never a granted id, and nothing on the sheet displays it today; the .dnd4e export needs it
   *  because the offline Character Builder keeps a Build slot between a class's at-will powers and its
   *  skill trainings, and a save with that slot missing loses a trained skill into it (0.8.315). */
  const classBuild = computed((): { name: string; id: string } | null => {
    const id = Object.values(store.resolvedChoices ?? {}).find(
      (v): v is string => typeof v === 'string' && /^ID_FMP_BUILD_/.test(v));
    if (!id) return null;
    const name = store.nameMap[id];
    return name ? { name, id } : null;
  });

  const paragonPath = computed((): SheetSection | null => {
    if (store.level < 11 || !store.paragonPathInternalId) return null;
    const name = store.paragonPathName || homebrewGrantName(store.paragonPathInternalId) || 'Paragon Path';
    return {
      label: name,
      items: pathFeatureIds(store.paragonPathGrantedIds ?? new Set())
        .map(id => ({ name: store.nameMap[id] || id, id }))
        .filter(t => t.name !== t.id),
    };
  });

  const epicDestiny = computed((): SheetSection | null => {
    if (store.level < 21 || !store.epicDestinyInternalId) return null;
    const name = store.epicDestinyName || homebrewGrantName(store.epicDestinyInternalId) || 'Epic Destiny';
    return {
      label: name,
      items: pathFeatureIds(store.epicDestinyGrantedIds ?? new Set())
        .map(id => ({ name: store.nameMap[id] || id, id }))
        .filter(t => t.name !== t.id),
    };
  });

  // ── Feats ─────────────────────────────────────────────────
  // Bonus feats granted by features (Tempest Technique → Two-Weapon
  // Defense) live in grantedIds, not selectedFeatList — their math
  // applied but the feat was invisible, which read as "missing"
  // (panicked hunting a feat they already had).
  const grantedFeats = computed(() => {
    // The store grants every SELECTED feat's internal id into the context,
    // and a selected feat's `id` is the database uuid — matching on `id`
    // alone let a taken feat show a second time as "(granted)", and its
    // card text twice on Healing Word (Pacifist Healer).
    const chosen = new Set(store.selectedFeatList.flatMap(f => [f.id, f.internalId].filter(Boolean)));
    return [...store.grantedIds]
      .filter(id => typeof id === 'string' && !chosen.has(id)
        // Internal synthesized markers (the equip pipeline's
        // ID_INTERNAL_FEAT_WEAPON_PROFICIENCY_(URGROSH) that makes a double
        // weapon's secondary end proficient) are plumbing, not feats — one
        // showed as a duplicate of a feat a user had actually taken.
        // 0.8.317 (bT8RJh1XBBVZHnZ1gs15): nor is an id a grant node typed as something else — the
        // Fey Beast Tamer's per-level `(Companion)` markers (ID_TIV_FEAT_FEY_BEAST_COMPANION-2, "Fey Beast
        // Companion: Displacer Beast 2") showed as two gold feat cards.
        && isGrantedFeatId(id, grantTypes.value))
      .map(id => ({ id, name: store.nameMap[id] || id }))
      .filter(t => t.name !== t.id);
  });

  const feats = computed((): SheetSection => ({
    label: 'Feats',
    items: [
      ...store.selectedFeatList.map(f => ({ name: f.name, id: f.id, internalId: f.internalId })),
      ...grantedFeats.value.map(f => ({ name: `${f.name} (granted)`, id: f.id, internalId: f.id })),
    ],
  }));

  // ── Equipment ─────────────────────────────────────────────
  const equipment = computed(() =>
    store.selectedEquipmentList.map(e => ({
      // Composite name so enchanted gear reads as one item on the sheet's
      // cards instead of the bare base (2026-08-03) — and reads
      // like a 4e item name, "Vicious Mace +1", rather than an equation
      // (C30kp4Oi).
      name: e.enchantment ? composeItemDisplayName(e.name, e.enchantment.name)
        : e.augment ? `${e.name} [${e.augment.name}]` : e.name,
      baseName: e.name,
      id: e.id, internalId: e.internalId, type: e.magicItemType || null,
      slot: e.equippedSlot || null,
      // The store carries these — dropping them here starved print, the
      // Roll20/Foundry exports, and any cost display (always-null goldCost
      // meant "0 GP" headers and quantity-less exports).
      goldCost: e.goldCost ?? null,
      enhancement: e.enchantment?.enhancement ?? e.enhancement ?? null,
      // Attached magic template (base + enchantment composite) — the
      // .dnd4e export writes both elements in one <loot> like CB.
      enchantment: e.enchantment
        ? { name: e.enchantment.name, id: e.enchantment.internalId || e.enchantment.id, goldCost: e.enchantment.goldCost ?? null }
        : null,
      // Enchantment's ENTRY uuid for click-through preview (the export id
      // above prefers internalId, which the entry viewer can't open) —
      // clicking a composite item only ever showed one half.
      enchantUuid: e.enchantment?.id ?? null,
      // Attached dragonshard augment — exported as a sibling loot element,
      // shown alongside the item on the sheet.
      augment: e.augment
        ? { name: e.augment.name, id: e.augment.internalId || e.augment.id, goldCost: e.augment.goldCost ?? null }
        : null,
      weaponProperties: e.weaponProperties ?? null,
      quantity: e.quantity ?? 1,
      equipped: e.equippedSlot === 'armor',
      equippedAsWeapon: e.equippedSlot === 'mainHand',
      equippedAsOffhand: e.equippedSlot === 'offHand',
      equippedAsAmmo: e.equippedSlot === 'ammo',
      profWarning: '', isWeapon: !!e.weaponGroup, isArmor: !!e.armorBonus,
      isAmmo: e.equippedSlot === 'ammo', canOffhand: !!e.weaponGroup,
    })),
  );

  // Composite display name + preview target for enchanted/augmented gear —
  // the loadout rows showed only the mundane base ("Items are still not
  // showing up as enchanted", 2026-08-03). `name` stays the BASE
  // name (math consumers key on it); display/preview get their own fields.
  const dressSlot = (e: (typeof store.selectedEquipmentList)[number] | undefined) => {
    if (!e) return null;
    const ench = (e as { enchantment?: { id: string; name: string } | null }).enchantment;
    const aug = (e as { augment?: { id: string; name: string } | null }).augment;
    return {
      ...e,
      displayName: ench ? composeItemDisplayName(e.name, ench.name) : aug ? `${e.name} [${aug.name}]` : e.name,
      previewId: ench?.id ?? aug?.id ?? e.id,
    };
  };
  const loadout = computed(() => ({
    weapon: dressSlot(store.selectedEquipmentList.find(e => e.equippedSlot === 'mainHand')),
    offhand: dressSlot(store.selectedEquipmentList.find(e => e.equippedSlot === 'offHand')),
    armor: dressSlot(store.selectedEquipmentList.find(e => e.equippedSlot === 'armor')),
    ammo: dressSlot(store.selectedEquipmentList.find(e => e.equippedSlot === 'ammo')),
  }));

  // Gold actually spent on gear (free-acquired items excluded) — was
  // hardcoded 0, so the sheet header always read "0 GP".
  const totalGold = computed(() =>
    store.selectedEquipmentList.reduce((sum, e) =>
      sum + ((e.acquiredFree || typeof e.goldCost !== 'number') ? 0 : e.goldCost * (e.quantity ?? 1)), 0));

  // What the character CARRIES (starting − spent + the play ledger), as the
  // sheet's coin purse shows it. The exports need it: a .dnd4e written with
  // an empty CarriedMoney and a Foundry actor with no currency lost every
  // coin the ledger was invented to keep.
  const purse = computed(() => store.purse);

  // ── Slot status ───────────────────────────────────────────
  const slotStatus = computed(() => ({
    feats: {
      filled: store.selectedFeatList.length,
      total: store.featSlotCount,
      granted: 0,
    },
    powers: Object.fromEntries(
      ['At-Will', 'Encounter', 'Daily', 'Utility'].map(usage => {
        const slots = store.powerSlots.filter(s => s.usage === usage);
        const filled = Object.keys(store.selectedPowerMap).filter(k => k.startsWith(usage)).length;
        // What the character actually HAS in this usage: picks plus
        // feature/theme/paragon/racial grants (real usage from power meta).
        // A user read "3/3" as an inventory and undercounted their six
        // castable encounters — the sheet chip now counts owned powers,
        // with the pick fraction shown only while picks are missing.
        const granted = grantedPowerItems.value.filter(g =>
          (powerMeta(g.id)?.usage ?? '').startsWith(usage)).length;
        return [usage, { filled, total: slots.length, owned: filled + granted }];
      }),
    ),
    skills: {
      filled: store.trainedSkillNames.length,
      choices: store.skillSelections.reduce((s: number, sel: any) => s + sel.count, 0),
    },
  }));

  // ── Proficiencies ─────────────────────────────────────────
  // One cleaned list for every sheet surface: deduped, classified by
  // proficiency KIND, and with each category grant absorbing the weapons it
  // already covers — a Fighter printed all 71 of its grants. The
  // uncollapsed names stay on `.raw`; equipment checks still read
  // store.proficiencies directly and are untouched.
  const proficiencies = computed(() => store.proficiencySummary);

  // ── Rituals ───────────────────────────────────────────────
  // The character's ritual book: rituals GRANTED by class/feat (reached
  // grantedIds) + rituals/formulas/practices the user ACQUIRED (store.
  // acquiredRituals). Both click through to the entry modal (Component
  // Cost/Time/Skill); acquired ones also carry inline meta + a type badge.
  interface SheetRitual {
    id: string; name: string; source: 'granted' | 'acquired';
    /** CB internal id (ID_FMP_RITUAL_*) — used by the .dnd4e export. */
    internalId: string;
    level?: number | null; type?: string; keySkill?: string; componentCost?: string;
  }
  const rituals = computed((): SheetRitual[] => {
    const acquiredIds = new Set(store.acquiredRituals.map(r => r.internalId));
    const granted: SheetRitual[] = [...store.grantedIds]
      .filter(id => id.includes('_RITUAL_') || id.includes('RITUAL_'))
      .filter(id => !acquiredIds.has(id)) // don't double-list an acquired grant
      .map(id => ({ id, internalId: id, name: store.nameMap[id] || id, source: 'granted' as const }))
      .filter(r => r.name !== r.id);
    const acquired: SheetRitual[] = store.acquiredRituals.map(r => ({
      id: r.id, internalId: r.internalId, name: r.name, source: 'acquired' as const,
      level: r.level, type: r.type, keySkill: r.keySkill, componentCost: r.componentCost,
    }));
    return [...granted, ...acquired].sort((a, b) => a.name.localeCompare(b.name));
  });

  // ── Active item sets ──────────────────────────────────────
  // Set bonuses were applied to the math with NO visible surface — the user
  // couldn't tell a set was active or what it granted.
  const itemSets = computed(() => store.activeItemSets);

  // ── Item Property effects (parsed / manual, with toggles) ─────
  // The store owns the effective-state resolution (session override ??
  // builder toggle, equipCondition evaluation); the sheet just re-exposes it
  // and derives the reminder-note list for note-only stats.
  const itemEffects = computed(() => store.equippedItemEffects);

  // Active REMINDER effects: on, but with no computed number to fold into
  // (saves, opportunity attacks, "when you hit…" triggers, surge value). The
  // player applies these by hand at the table — surfaced as reminder lines so
  // an active toggle is never silently ignored.
  const itemEffectNotes = computed((): Array<{ text: string; source: string }> => {
    const out: Array<{ text: string; source: string }> = [];
    for (const grp of itemEffects.value) {
      for (const fx of grp.effects) {
        if (fx.reminder) {
          out.push({ text: `${fx.value >= 0 ? '+' : ''}${fx.value} ${effectStatLabel(fx.stat)}`, source: grp.itemName });
        }
      }
    }
    return out;
  });

  // ── Companions & familiars ────────────────────────────────
  // Chosen beast companions / familiars land in grantedIds but had no
  // display bucket — a Beastmaster's sheet showed no companion at all.
  // "Notes" powercard sub-entries are internal and excluded.
  const companions = computed((): Array<{ id: string; name: string }> =>
    [...store.grantedIds]
      .filter(id => (id.includes('_COMPANION_') || id.includes('_FAMILIAR_'))
        && !id.includes('_POWERCARD_'))
      .map(id => ({ id, name: store.nameMap[id] || id }))
      .filter(c => c.name !== c.id)
      .sort((a, b) => a.name.localeCompare(b.name)),
  );

  // Companion HP from the data's statadd convention (Sentinel's "Pet Hit
  // Points" ladder). Null when no companion stat is present.
  const companionHp = computed((): number | null => {
    const v = store.stats.get('Pet Hit Points');
    return typeof v === 'number' && v > 0 ? v : null;
  });

  // ── Conditional defense reminders ─────────────────────────
  // Situational defense bonuses ("+1 all defenses vs bloodied attackers")
  // are correctly EXCLUDED from the computed totals by the stacking engine;
  // surface them as reminder lines so the player applies them at the table.
  // Equipment-gated conditionals (wearing:/not-wearing:) are resolved into
  // the math already and are not reminders.
  const conditionalDefenseNotes = computed(() => {
    const statBonuses = store.context?.statBonuses as Map<string, { value: number; source: string; conditional: string | null }[]> | undefined;
    if (!statBonuses) return [];
    // Conditional SAVING THROWS ride the same surface: the engine keeps
    // narrative-conditional bonuses out of the flat save bonus (they can't
    // be verified), so the reminder line is the only place they exist
    // (quality-sweep W4 — Opportune Reflexes, Venomous Heritage, ~100 rules).
    const DEFS: Array<[string, string]> = [
      ['AC', 'AC'], ['Fortitude Defense', 'Fort'], ['Reflex Defense', 'Ref'], ['Will Defense', 'Will'],
      ['Saving Throws', 'saves'],
    ];
    const grouped = new Map<string, { value: number; source: string; conditional: string; defs: string[] }>();
    for (const [stat, label] of DEFS) {
      for (const b of statBonuses.get(stat) ?? []) {
        if (!b.conditional || b.conditional.includes('wearing:')) continue;
        // A +0 reminder says nothing: an expression the sheet cannot settle (Resplendent Boots' set count read 0 —
        // "+0 Fort/Ref/Will against opportunity attacks") is no number to remind anyone of (0.8.318 review).
        if (b.value === 0) continue;
        const key = `${b.source}|${b.value}|${b.conditional}`;
        const g = grouped.get(key);
        if (g) g.defs.push(label);
        else grouped.set(key, { value: b.value, source: b.source, conditional: b.conditional, defs: [label] });
      }
    }
    const defLabel = (defs: string[]): string => {
      const hasSaves = defs.includes('saves');
      const pure = defs.filter(d => d !== 'saves');
      const base = pure.length === 4 ? 'all defenses' : pure.join('/');
      return hasSaves ? (base ? `${base} & saves` : 'saving throws') : base;
    };
    const notes = [...grouped.values()].map(g => ({
      text: `${g.value > 0 ? '+' : ''}${g.value} ${defLabel(g.defs)} ${g.conditional}`,
      source: g.source.replace(/\s*\([^)]*\)\s*$/, ''),
    }));
    // Death saving throws are their own stat and had NO display surface —
    // Shadar-kai Winterkin's +2 was computed and invisible (
    // tracker xLFvRnRv). Unconditional entries surface here too: unlike
    // regular saves there's no flat "save bonus" line, so the reminder
    // list is where death-save math lives.
    for (const b of statBonuses.get('Death Saving Throws') ?? []) {
      if (b.conditional?.includes('wearing:')) continue;
      notes.push({
        text: `${b.value > 0 ? '+' : ''}${b.value} death saving throws${b.conditional ? ` ${b.conditional}` : ''}`,
        source: b.source.replace(/\s*\([^)]*\)\s*$/, ''),
      });
    }
    // Conditional RESISTS ("resist 10 to all damage after a critical hit")
    // are also pool-only — the flat resistances list reads verified stats.
    // Same reminder surface (batch 4, 2026-08-04).
    for (const [key, bonuses] of statBonuses) {
      const m = key.match(/^resist:(.+)$/i);
      if (!m) continue;
      for (const b of bonuses) {
        if (!b.conditional || b.conditional.includes('wearing:')) continue;
        notes.push({
          text: `resist ${Math.abs(b.value)} ${m[1]} ${b.conditional}`,
          source: b.source.replace(/\s*\([^)]*\)\s*$/, ''),
        });
      }
    }
    return notes;
  });

  // 0.8.349: homebrew `modify` rules the builder does not apply — "Magic Missile: Damage → 2d4", named by the entry
  // that carries them — so a rule written in the homebrew rules editor is never silently ignored (store.homebrewModifyNotes).
  const homebrewRuleNotes = computed((): Array<{ text: string; source: string }> => store.homebrewModifyNotes ?? []);

  // 0.8.351 (B-HBW2): a pre-0.8.347 copy of an official paragon path or epic destiny, read from the character's save
  // while the compendium could not be reached, keeps the features it was saved with (all at the path's first level,
  // without the official powers) — the sheet says so, and that a re-save once the site is reachable refreshes it.
  const homebrewRefreshNotes = computed((): Array<{ text: string; source: string }> => {
    const stale = stalePathCopies.value;
    return [store.paragonPathInternalId, store.epicDestinyInternalId]
      .filter((id): id is string => !!id && !!stale[id])
      .map(id => ({
        text: `${stale[id]} is an older copy of an official ${id === store.paragonPathInternalId ? 'paragon path' : 'epic destiny'}; `
          + 'its features are shown as they were saved because the compendium could not be reached. Re-save the character '
          + 'in the builder once you are online to refresh it.',
        source: stale[id],
      }));
  });

  // Conditional SKILL and INITIATIVE bonuses are pool-only too (same
  // narrative-conditional rule) — without this surface, authoring them
  // would be a silent no-op (quality-sweep W4 batch 5, 2026-08-08).
  const conditionalSkillNotes = computed(() => {
    const statBonuses = store.context?.statBonuses as Map<string, { value: number; source: string; conditional: string | null }[]> | undefined;
    if (!statBonuses) return [];
    const SKILLS = ['Acrobatics', 'Arcana', 'Athletics', 'Bluff', 'Diplomacy', 'Dungeoneering',
      'Endurance', 'Heal', 'History', 'Insight', 'Intimidate', 'Nature', 'Perception',
      'Religion', 'Stealth', 'Streetwise', 'Thievery', 'Initiative'];
    const grouped = new Map<string, { value: number; source: string; conditional: string; skills: string[] }>();
    for (const name of SKILLS) {
      for (const key of [name, `${name} Misc`]) {
        for (const b of statBonuses.get(key) ?? []) {
          if (!b.conditional || b.conditional.includes('wearing:')) continue;
          const gk = `${b.source}|${b.value}|${b.conditional}`;
          const g = grouped.get(gk);
          if (g) { if (!g.skills.includes(name)) g.skills.push(name); }
          else grouped.set(gk, { value: b.value, source: b.source, conditional: b.conditional, skills: [name] });
        }
      }
    }
    return [...grouped.values()].map(g => ({
      text: `${g.value > 0 ? '+' : ''}${g.value} ${g.skills.join('/')} ${g.conditional}`,
      source: g.source.replace(/\s*\([^)]*\)\s*$/, ''),
    }));
  });

  // ── Healing bonus notes ───────────────────────────────────
  // The healing items/features live in the 'Healing' pool and fold into
  // healing POWER cards — but the sheet's Surge Value box is where players
  // look for them ("second wind doesn't show my surge bonuses").
  // Surface each with its trigger so the table knows where it DOES apply
  // (per errata these are power-triggered — plain second wind gets only
  // the flat surge value).
  const healingNotes = computed(() => {
    const statBonuses = store.context?.statBonuses as Map<string, { value: number; source: string; conditional: string | null }[]> | undefined;
    if (!statBonuses) return [];
    const notes: Array<{ text: string; source: string }> = [];
    const push = (b: { value: number; source: string; conditional: string | null }) => {
      const trigger = b.conditional ?? 'on healing you grant with powers';
      notes.push({
        text: `${b.value > 0 ? '+' : ''}${b.value} hp ${trigger}`,
        source: b.source.replace(/\s*\([^)]*\)\s*$/, ''),
      });
    };
    for (const b of statBonuses.get('Healing') ?? []) push(b);

    // Rageblood Vigor's combined temp-hp total (feature + Improved feat +
    // Belt of Feral Might) — the pieces each showed but nothing summed them
    // (a user's barbarian). Trigger per RAW: reduce an enemy to 0 hp.
    const hasRageblood = [...(store.grantedNames ?? [])].some(n => /rageblood vigor/i.test(String(n)))
      || Object.values(store.resolvedChoices ?? {}).includes('ID_FMP_CLASS_FEATURE_1061');
    if (hasRageblood) {
      const conMod = Math.floor(((store.totalAbilities?.Con ?? 10) - 10) / 2);
      const tier = store.level >= 21 ? 10 : store.level >= 11 ? 5 : 0;
      const improved = (store.selectedFeatList ?? []).some(f => /improved rageblood vigor/i.test(f.name ?? '')) ? 5 : 0;
      const belt = (store.selectedEquipmentList ?? []).some(e =>
        e.equippedSlot && /belt of feral might/i.test(e.name ?? ''));
      const strMod = belt ? Math.floor(((store.totalAbilities?.Str ?? 10) - 10) / 2) : 0;
      const total = conMod + tier + improved + strMod;
      const parts = [`Con ${conMod}`, ...(tier ? [`tier +${tier}`] : []),
        ...(improved ? ['Improved +5'] : []), ...(belt ? [`Belt +Str ${strMod}`] : [])];
      notes.push({
        text: `+${total} temp hp when you reduce an enemy to 0 hp (${parts.join(', ')})`,
        source: 'Rageblood Vigor',
      });
    }
    return notes;
  });

  // ── Resistances & vulnerabilities ─────────────────────────
  const resistances = computed(() => {
    const statBonuses = store.context?.statBonuses as Map<string, { value: number; source: string }[]> | undefined;
    const res: Array<{ type: string; value: number; kind: 'resist' | 'vulnerable'; sources: string }> = [];
    for (const [key, value] of store.stats) {
      const m = key.match(/^(resist|vuln(?:erable)?):(.+)$/i);
      if (!m || value <= 0) continue;
      const kind = m[1].toLowerCase() === 'resist' ? 'resist' : 'vulnerable';
      // 0.8.360: a resistance is its highest source plus the rows printed as an increase; the hover names the
      // sources that are lower and so are not added (interpreter/resistStacking.ts).
      const sources = kind === 'resist' && store.context
        ? resistanceBreakdown(store.context, key).lines
          .map(l => l.part === 'lower' ? `${l.source} ${l.value} (lower: not added)` : `${l.source} ${l.value > 0 ? '+' : ''}${l.value}`)
          .join(', ')
        : (statBonuses?.get(key) ?? [])
          .map(b => `${b.source} ${b.value > 0 ? '+' : ''}${b.value}`)
          .join(', ');
      res.push({ type: m[2], value, kind, sources });
    }
    return res;
  });

  return {
    identity, abilities, combat, skills, passivePerception, passiveInsight,
    powers, powersByUsage, ensurePowerMeta, racialTraits, classFeatures, classBuild, raceAbilityBonuses, abilityIncreases,
    paragonPath, epicDestiny,
    feats, grantedFeats, equipment, loadout, totalGold, purse, slotStatus, proficiencies, resistances,
    conditionalDefenseNotes, conditionalSkillNotes, homebrewRuleNotes, homebrewRefreshNotes, healingNotes, rituals, itemSets, companions, companionHp,
    itemEffects, itemEffectNotes, biography,
  };
}
