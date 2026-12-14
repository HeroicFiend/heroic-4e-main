<script setup lang="ts">
import { confirmDialog } from '../composables/useConfirmDialog.js';
/**
 * Character Sheet — default "digital responsive" layout.
 *
 * Architecture: consumes useSheetData() composable, which transforms
 * raw builder store state into display-ready data. Future alternate
 * layouts (dense/tactical, official-style) will consume the same
 * composable with different templates/styles.
 */
import { reactive, ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue';
import { useSheetData, type SheetPower } from '../composables/useSheetData.js';
import PowerCardV3 from '../components/cards/PowerCardV3.vue';
import FeatCard from '../components/cards/FeatCard.vue';
import ItemCard from '../components/cards/ItemCard.vue';
import PowerCardInteractive from '../components/session/PowerCardInteractive.vue';
import MiscRollFields from '../components/common/MiscRollFields.vue';
import MiscDefenseDialog from '../components/proving/MiscDefenseDialog.vue';
import { miscDefenseLine, normalizeMiscDefense, signedMisc } from '@heroic4e/shared/combat/miscModifiers.js';
import GhostTemplateCard from '../components/sheet/GhostTemplateCard.vue';
import CoinPurse from '../components/sheet/CoinPurse.vue';
import CoinAwardsWaiting from '../components/sheet/CoinAwardsWaiting.vue';
import InventoryPanel from '../components/sheet/InventoryPanel.vue';
import ItemCardInteractive from '../components/session/ItemCardInteractive.vue';
import ItemEffectChips from '../components/cards/ItemEffectChips.vue';
import SessionControls from '../components/session/SessionControls.vue';
import SessionHud from '../components/session/SessionHud.vue';
import type { RollResult } from '../composables/useDice.js';
import InitiativeStrip from '../components/session/InitiativeStrip.vue';
import PortraitIcon from '../components/PortraitIcon.vue';
import EntryDetailModal from '../components/common/EntryDetailModal.vue';
import { useEntryModal } from '../composables/useEntryModal.js';
import { useLiveState } from '../composables/useLiveState.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { usePreferencesStore } from '../stores/preferences.js';
import { useEquipment } from '../composables/useEquipment.js';
import { baseEntryId } from '../utils/entryId.js';
import { displaySlotLabel } from '../composables/equipmentSlot.js';
import { getStackedStatBreakdown } from '@heroic4e/shared/interpreter';
import { isEmpty } from '@heroic4e/shared/rules/statBreakdown.js';
import StatBreakdown from '../components/common/StatBreakdown.vue';
import {
  defenceBreakdown, skillBreakdown, passiveBreakdown, initiativeBreakdown,
  speedBreakdown, hitPointBreakdown, bloodiedBreakdown, surgeCountBreakdown,
  surgeValueBreakdown,
} from '../utils/statBreakdowns.js';

// Mobile jump bar targets — ids stamped on the matching <section>s below.
// Content sections (Powers/Feats/Gear) left this list when they became
// TABS (SHT-1, a user's top-nav blueprint); only the always-visible stats
// column still scroll-jumps.
const JUMP_SECTIONS = [
  { id: 'sheet-combat', label: 'Combat' },
  { id: 'sheet-defenses', label: 'Defenses' },
  { id: 'sheet-skills', label: 'Skills' },
];
// Last dice roll from any power card — surfaced in the sticky HUD.
const lastRoll = ref<RollResult | null>(null);
/** 0.8.351 (F-MISC): the table's misc numbers for the next attack / damage roll a card makes (DM fiat) —
 *  each resets once the roll it was for is made. Local, like the situational toggles beside it. */
const sheetMisc = reactive({ attack: 0, damage: 0 });
function onCardRolled(r: RollResult, part?: 'attack' | 'damage'): void {
  lastRoll.value = r;
  if (part === 'attack') sheetMisc.attack = 0;
  else if (part === 'damage') sheetMisc.damage = 0;
}

function jumpTo(id: string): void {
  document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

// Right-edge fade hints that more jump chips exist offscreen ("Gear"
// clipped dead at 390 — persona audit). Same scroll-aware pattern as the
// builder step tabs.
const jumpbarEl = ref<HTMLElement | null>(null);
const jumpFadeRight = ref(false);
function updateJumpFade(): void {
  const el = jumpbarEl.value;
  if (!el) return;
  jumpFadeRight.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
}
onMounted(() => {
  updateJumpFade();
  window.addEventListener('resize', updateJumpFade);
});
onUnmounted(() => window.removeEventListener('resize', updateJumpFade));
import { useSheetPowerCards } from '../composables/useSheetPowerCards.js';
import { useSheetGroupCollapse } from '../composables/useSheetGroupCollapse.js';
import { BASIC_ACTIONS_GROUP } from '../utils/basicActions.js';
import { powerUsesLeft } from '@heroic4e/shared/rules/powerUses.js';
import SituationToggles from '../components/sheet/SituationToggles.vue';
import SheetFeaturesGroup from '../components/sheet/SheetFeaturesGroup.vue';
import { useSheetFeatures, SHEET_FEATURES_GROUP } from '../composables/useSheetFeatures.js';
import SheetBiography from '../components/sheet/SheetBiography.vue';
import { biographyIsEmpty } from '../utils/biography.js';
import { itemDailyBudgetView } from '../utils/itemDailyBudgetView.js';
import { conditionBadgesFor, conditionMathFor, effectiveSpeed } from '../data/conditions.js';
import { safeImageUrl } from '../utils/safeUrl.js';

const props = defineProps<{
  sessionMode?: boolean;
  /** Uploaded character portrait (characters/{id}.portraitUrl). */
  portraitUrl?: string | null;
  /** Portrait display shape (characters/{id}.portraitShape). Square default —
   *  circular crops lose too much of typical character art. */
  portraitShape?: 'square' | 'circle';
  /** Whether the viewer can set/change the portrait (owner + cloud-saved). */
  portraitEditable?: boolean;
  /** Custom power-card arrangement (characters/{id}.powerLayout). */
  powerLayout?: { sections: Array<{ name: string; powerIds: string[] }> } | null;
  /** Table notes (characters/{id}.sheetNotes — top-level, survives builder saves). */
  sheetNotes?: string;
  notesEditable?: boolean;
  /** Whether the viewer can rearrange power cards (owner + cloud-saved). */
  layoutEditable?: boolean;
}>();

const emit = defineEmits<{
  (e: 'edit-portrait'): void;
  (e: 'toggle-portrait-shape'): void;
  (e: 'save-layout', layout: { sections: Array<{ name: string; powerIds: string[] }> } | null): void;
  (e: 'saveNotes', notes: string): void;
  (e: 'toggle-session'): void;
}>();

const portraitShapeClass = computed(() =>
  props.portraitShape === 'circle' ? 'sh-portrait--circle' : 'sh-portrait--square');

const sheet = useSheetData();
const live = useLiveState();

// ── Table notes (debounced emit; parent persists to the character doc,
// same pattern as the power-card arrangement) ──────
const notesDraft = ref('');
const notesSaving = ref(false);
let notesTimer: ReturnType<typeof setTimeout> | null = null;
let notesTouched = false;
watch(() => props.sheetNotes, (n) => {
  if (!notesTouched) notesDraft.value = n ?? '';
}, { immediate: true });
function onNotesInput(v: string) {
  notesTouched = true;
  notesDraft.value = v;
  if (notesTimer) clearTimeout(notesTimer);
  notesSaving.value = true;
  notesTimer = setTimeout(() => {
    emit('saveNotes', notesDraft.value);
    notesSaving.value = false;
  }, 800);
}
const v3Store = useBuilderV3Store();
const prefs = usePreferencesStore();
const { equipSlot, unequipSlot, removeItem } = useEquipment();

/** Sheet-side gear removal (BCOKgIDv: no way to get rid of gear outside
 *  the builder — including slot-stuck items from an old picker bug). */
async function confirmRemoveItem(e: { id: string; name: string; quantity?: number }) {
  const label = (e.quantity ?? 1) > 1 ? `one ${e.name} (you have ${e.quantity})` : e.name;
  if (await confirmDialog({ title: 'Remove from this character?', message: `Remove ${label}.`, confirmLabel: 'Remove' })) removeItem(e.id);
}

// Condition reminder badges (session mode): slowed → speed box, weakened →
// power damage, blinded/prone/restrained → attack lines. Reminders only —
// the math stays the player's (full integration tracked separately).
const conditionBadges = computed(() =>
  conditionBadgesFor(props.sessionMode ? (live.liveState.value?.conditions ?? []) : []));
// Tier 3: the actual numbers. Speed caps (slowed 2, immobilized 0), attack
// penalties, and weakened-halving flow into the displayed values.
const conditionMath = computed(() =>
  conditionMathFor(props.sessionMode ? (live.liveState.value?.conditions ?? []) : []));
const displayedSpeed = computed(() => {
  const base = Number(sheet.combat.value.speed) || 0;
  return effectiveSpeed(base, conditionMath.value);
});
const speedReduced = computed(() =>
  props.sessionMode && displayedSpeed.value < (Number(sheet.combat.value.speed) || 0));

// Where every number on this sheet comes from. One term model, one popover
// component (StatBreakdown.vue). The old bespoke def-breakdown and
// init-workup blocks were the same idea written twice, for two of the forty
// numbers on the page; the adapters RELABEL what the producers already carry,
// and a number whose producer publishes only a scalar says so out loud
// instead of guessing ("click AC and see where the values come
// from"; the Discord warlock who could not tell whether their Curse was in).
const DEF_STAT_NAMES = { ac: 'AC', fort: 'Fortitude Defense', ref: 'Reflex Defense', will: 'Will Defense' } as const;
const DEF_TITLES = { ac: 'AC', fort: 'Fortitude', ref: 'Reflex', will: 'Will' } as const;
const DEF_SHORT = { ac: 'AC', fort: 'Fort', ref: 'Ref', will: 'Will' } as const;

/** One defence, resolved from the SAME typed pool the displayed number uses,
 *  so the rows always sum to it — suppressed rows teach the stacking rule the
 *  second enhancement bonus quietly loses to.
 *
 *  Called when a panel OPENS, not on every recompute: resolving all four pools
 *  on every keystroke in the builder bought nothing, since a reader opens at
 *  most one. */
function defBreakdownFor(key: 'ac' | 'fort' | 'ref' | 'will') {
  const pool = v3Store.context ? getStackedStatBreakdown(v3Store.context, DEF_STAT_NAMES[key]) : null;
  const data = defenceBreakdown(pool, { level: v3Store.level ?? null });
  // Session mode nudges the displayed number (second wind +2, unconscious
  // −5); the panel has to move with it or it contradicts its own box.
  if (defenseAdjust.value !== 0 && !isEmpty(data)) {
    data.terms.push({
      label: defenseAdjustTitle.value || 'condition',
      value: defenseAdjust.value,
      type: 'situational',
      stacksWith: true,
    });
    if (typeof data.total === 'number') data.total += defenseAdjust.value;
  }
  // 0.8.351 (F-MISC): the misc number by hand, as its own row.
  const misc = miscDef.value[key] ?? 0;
  if (misc !== 0 && !isEmpty(data)) {
    data.terms.push({ label: 'misc (by hand)', value: misc, type: 'situational', stacksWith: true });
    if (typeof data.total === 'number') data.total += misc;
  }
  return data;
}

/** Speed: the interpreter's additive Speed pool plus the armor penalty the
 *  sheet applies at the display layer. */
const speedBd = computed(() => speedBreakdown(
  v3Store.context?.statBonuses?.get('Speed') as Array<{ value: number; type?: string | null; source?: string | null }> | undefined,
  sheet.combat.value.armorSpeedPenalty ?? 0,
  displayedSpeed.value,
));

const initiativeBd = computed(() => initiativeBreakdown(
  sheet.combat.value.initiativeParts, sheet.combat.value.initiative));

const passivePerceptionBd = computed(() => passiveBreakdown(
  sheet.skills.value.find(s => s.name === 'Perception'), sheet.passivePerception.value));
const passiveInsightBd = computed(() => passiveBreakdown(
  sheet.skills.value.find(s => s.name === 'Insight'), sheet.passiveInsight.value));

/** The vitals, from the parts the builder store now publishes. `hp` and
 *  `surges` ARE the sums of these lists, so the panels cannot disagree with
 *  the numbers above them; bloodied and surge value are built from max HP the
 *  way the sheet builds them, with the rule on the card. */
const hpBd = () => hitPointBreakdown(v3Store.hpParts, v3Store.hp);
const bloodiedBd = () => bloodiedBreakdown(
  v3Store.hp, sheet.combat.value.bloodied, v3Store.bloodiedCaption);
const surgesBd = () => surgeCountBreakdown(v3Store.surgeParts, v3Store.surges);
const surgeValueBd = () => surgeValueBreakdown(
  v3Store.hp,
  v3Store.context ? getStackedStatBreakdown(v3Store.context, 'Healing Surge Value') : null,
  v3Store.surgeValue,
  v3Store.surgeValueCaption,
);

// Situational attack modifiers (session mode) — per-attack table state,
// deliberately local: syncing "I have CA right now" to Firestore would
// mislead the DM view.
const situational = reactive({
  combatAdvantage: false,
  concealment: 'none' as 'none' | 'partial' | 'total',
  cover: 'none' as 'none' | 'partial' | 'superior',
});
const situationalAdjust = computed(() => {
  let bonus = 0; const sources: string[] = [];
  if (situational.combatAdvantage) { bonus += 2; sources.push('combat advantage +2'); }
  if (situational.concealment === 'partial') { bonus -= 2; sources.push('concealment −2'); }
  if (situational.concealment === 'total') { bonus -= 5; sources.push('total concealment −5'); }
  if (situational.cover === 'partial') { bonus -= 2; sources.push('cover −2'); }
  if (situational.cover === 'superior') { bonus -= 5; sources.push('superior cover −5'); }
  return { bonus, sources };
});
/** Condition math + situational toggles merged for the attack workup. */
const attackAdjust = computed(() => {
  const cm = conditionMath.value;
  const s = situationalAdjust.value;
  if (s.bonus === 0 && s.sources.length === 0) return cm;
  return {
    ...cm,
    attackPenalty: cm.attackPenalty + s.bonus,
    attackPenaltySources: [...cm.attackPenaltySources, ...s.sources],
  };
});

// Item Property-effect toggle (session mode only — flips the live override,
// which syncs to all viewers and bridges back into the store's math).
function onSheetEffectToggle(fx: { key: string; enabled: boolean }) {
  if (!props.sessionMode) return;
  void live.toggleItemEffect(fx.key, fx.enabled); // fx.enabled = builder default seed
}

// Session-mode defense adjustment (second wind +2, unconscious −5)
const defenseAdjust = computed(() => (props.sessionMode ? conditionMath.value.defenseBonus : 0));
const defenseAdjustTitle = computed(() => conditionMath.value.defenseBonusSources.join(', '));
// 0.8.351 (F-MISC): the standing misc number on each defence, kept on the play state (never the build).
const miscDef = computed(() => (props.sessionMode ? normalizeMiscDefense(live.liveState.value?.miscDefense) : {}));
const miscDefLine = computed(() => miscDefenseLine(miscDef.value));
const miscDefOpen = ref(false);
function onSaveMiscDefense(values: Record<'ac' | 'fort' | 'ref' | 'will', number>): void {
  void live.setMiscDefense(values);
  miscDefOpen.value = false;
}
function adjustedDef(v: number | null | undefined, key?: 'ac' | 'fort' | 'ref' | 'will'): number | string {
  if (typeof v !== 'number') return v ?? '—';
  return v + defenseAdjust.value + (key ? (miscDef.value[key] ?? 0) : 0);
}

// Session-mode temp resistances/vulnerabilities (manual entries on the live doc)
const displayedResistances = computed(() => {
  const build = sheet.resistances.value;
  if (!props.sessionMode) return build;
  const temp = live.liveState.value?.tempResistances ?? [];
  const merged = new Map<string, { type: string; value: number; kind: 'resist' | 'vulnerable'; sources: string }>();
  for (const r of build) merged.set(`${r.kind}:${r.type.toLowerCase()}`, { ...r });
  for (const t of temp) {
    const key = `${t.kind}:${t.type.toLowerCase()}`;
    const existing = merged.get(key);
    // 4e: resistances don't stack — take the better; vulnerabilities likewise use the highest.
    if (!existing || t.amount > existing.value) {
      merged.set(key, { type: t.type, value: t.amount, kind: t.kind, sources: existing ? `temp (overrides ${existing.value})` : 'temp' });
    }
  }
  return [...merged.values()];
});
// Card pipeline shared with the Dense and Classic layouts — computed
// attack/damage lines, feat reminders, companion powers, detail loading.
// Session-mode and custom-section concerns feed in as getters.
const {
  computedPowers,
  powerDetailMap,
  entryDetailMap,
  buildPowerCard,
  buildFeatCard,
  featureSnippet,
  buildItemCard,
  computedLines,
  getPowerWithDetails,
  sessionRiderLines,
  usesPerEncounter,
  displayPowerGroups,
  encounterRechargeIds,
  heldWeaponReach,
} = useSheetPowerCards({
  sessionMode: () => !!props.sessionMode,
  attackAdjust: () => attackAdjust.value,
  claimedPowerIds: () => claimedPowerIds.value,
});

/** 0.8.351 (O-TRAITS): the held weapon's reach for the loadout row (utils/weaponReach.ts). */
const loadoutReach = computed(() => heldWeaponReach());

onMounted(() => {
  if (props.sessionMode) {
    void import('../firebase.js').then(({ logAnalyticsEvent }) =>
      logAnalyticsEvent('session_mode_entered'));
  }
});

/** Session-card variant of the same, shaped for PowerCardInteractive. */
function sessionComputedLines(p: SheetPower) {
  const d = powerDetailMap.value.get(p.id);
  const lines = computedLines(p, d, p.keywords);
  if (!lines.computedAttack && !lines.computedHit) return null;
  return {
    attack: lines.computedAttack ?? null,
    attackTitle: lines.computedAttackTitle ?? null,
    hit: lines.computedHit ?? null,
    hitTitle: lines.computedHitTitle ?? null,
    // The session card is the one a player reads at the table — give it the
    // same structured terms the printed card gets, not just the prose title.
    attackBreakdown: lines.attackBreakdown ?? null,
    hitBreakdown: lines.hitBreakdown ?? null,
  };
}

// 0.8.353 (O-ITEMS2 — lIaMPYTEGukkq3SOTukQ): the item cards' use marks and the magic item daily
// allowance on the sheet. In a session the live doc is the session's; on the plain sheet the owner's view reads the same
// doc without starting a session (useLiveState `watchOutsideSession`) and an item daily or encounter card gets a used
// toggle that writes the entry the campaign table reads (`item:<row>:<n>`).
const plainLive = ref<{ powersUsed: Record<string, boolean>; milestones: number } | null>(null);
watch(() => [!!props.sessionMode, v3Store.charId ?? null, !!props.layoutEditable] as const, ([session, id, own], _old, onCleanup) => {
  plainLive.value = null;
  if (session || !id || !own) return;
  const un = live.watchOutsideSession(id, d => { plainLive.value = { powersUsed: d?.powersUsed ?? {}, milestones: d?.milestones ?? 0 }; });
  onCleanup(un);
}, { immediate: true });
const itemUseMarks = computed((): Record<string, boolean> => (props.sessionMode ? (live.liveState.value?.powersUsed ?? {}) : (plainLive.value?.powersUsed ?? {})));
const itemDailyBudget = computed(() => {
  const ids = (displayPowerGroups.value['Item'] ?? []).filter(p => /daily/i.test(String(p.usage ?? ''))).map(p => p.id);
  const milestones = props.sessionMode ? (live.liveState.value?.milestones ?? 0) : (plainLive.value?.milestones ?? 0);
  return itemDailyBudgetView(Number(sheet.identity.value.level) || 1, milestones, ids, itemUseMarks.value);
});
/** The plain sheet's toggle: on an item's daily or encounter card, for the owner, once the live doc has been read. */
function plainItemToggleable(p: SheetPower, usage: string | number): boolean {
  return !props.sessionMode && !!plainLive.value && String(usage) === 'Item' && /daily|encounter/i.test(String(p.usage ?? ''));
}
function onPlainItemToggle(p: SheetPower): void {
  if (v3Store.charId) void live.toggleUsedOutsideSession(v3Store.charId, p.id);
}

/** The sheet's card by id (the session button names the card it was pressed on). */
function sheetPowerById(id: string): SheetPower | undefined {
  return Object.values(displayPowerGroups.value).flat().find(p => p.id === id) ?? sheet.powers.value.find(p => p.id === id);
}

/** Marking a limited power used during your turn also spends its action chip
 *  (turn engine); un-marking never restores one — corrections are manual. */
function onPowerToggleUsed(powerId: string) {
  const wasUsed = !!live.liveState.value?.powersUsed[powerId];
  // 0.8.351: a card with a second use (Improved Pact Weapon, Power Strike, Inspiring Word) spends one per
  // press and reads used when the last goes (shared/rules/powerUses).
  const p = sheetPowerById(powerId);
  void live.pressPowerUsed(powerId, p ? usesPerEncounter(p) : 1);
  if (!wasUsed) {
    const d = powerDetailMap.value.get(powerId);
    void live.markActionForPower(d?.actionType ?? null);
  }
}

// 0.8.363 (mKZD36FJ): "Basic Actions" starts collapsed and remembers being opened.
const { collapsedGroups, toggleGroup } = useSheetGroupCollapse();
// 0.8.363 (T2 item 4 — rwRO9d6l, sTxamgem): the table's Features group, read-only (composables/useSheetFeatures).
const { features: sheetFeatures } = useSheetFeatures({ powerNames: () => Object.values(displayPowerGroups.value).flat().map(p => p.name) });

// ── Custom power-card arrangement ─────────────────────────────
// User-defined sections render above the default usage groups; powers claimed
// by a section leave their default group. Layout is persisted per character
// (characters/{id}.powerLayout) by the parent via the save-layout emit.
const arrangeMode = ref(false);
const newSectionName = ref('');

const powersById = computed(() => {
  const m = new Map<string, SheetPower>();
  // powersByUsage, NOT the flat list — the flat list carries usage:null,
  // so every power moved into a custom section rendered with the null
  // fallback badge and "all became Utility" (tracker
  // uqGd2eUNdbhifJgYZHUn).
  for (const group of Object.values(sheet.powersByUsage.value)) {
    for (const p of group) m.set(p.id, p);
  }
  return m;
});

/** Sections with their powers resolved; ids for missing powers (retrained
 *  away etc.) are silently skipped but preserved in the stored layout. */
const customSections = computed(() => {
  const sections = props.powerLayout?.sections ?? [];
  return sections.map(s => ({
    name: s.name,
    powers: s.powerIds.map(id => powersById.value.get(id)).filter((p): p is SheetPower => !!p),
  }));
});

const claimedPowerIds = computed(() => {
  const claimed = new Set<string>();
  for (const s of props.powerLayout?.sections ?? []) for (const id of s.powerIds) claimed.add(id);
  return claimed;
});

function cloneLayout(): { sections: Array<{ name: string; powerIds: string[] }> } {
  return { sections: (props.powerLayout?.sections ?? []).map(s => ({ name: s.name, powerIds: [...s.powerIds] })) };
}

function addSection() {
  const name = newSectionName.value.trim();
  if (!name) return;
  const layout = cloneLayout();
  if (layout.sections.some(s => s.name === name)) return;
  layout.sections.push({ name, powerIds: [] });
  newSectionName.value = '';
  emit('save-layout', layout);
}

function removeSection(name: string) {
  const layout = cloneLayout();
  layout.sections = layout.sections.filter(s => s.name !== name);
  emit('save-layout', layout.sections.length > 0 ? layout : null);
}

/** Assign a power to a section ('' = back to its default usage group). */
function assignPower(powerId: string, sectionName: string) {
  const layout = cloneLayout();
  for (const s of layout.sections) s.powerIds = s.powerIds.filter(id => id !== powerId);
  if (sectionName) layout.sections.find(s => s.name === sectionName)?.powerIds.push(powerId);
  emit('save-layout', layout.sections.length > 0 ? layout : null);
}

function sectionOfPower(powerId: string): string {
  for (const s of props.powerLayout?.sections ?? []) {
    if (s.powerIds.includes(powerId)) return s.name;
  }
  return '';
}

function movePowerInSection(sectionName: string, powerId: string, dir: -1 | 1) {
  const layout = cloneLayout();
  const s = layout.sections.find(x => x.name === sectionName);
  if (!s) return;
  const i = s.powerIds.indexOf(powerId);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= s.powerIds.length) return;
  [s.powerIds[i], s.powerIds[j]] = [s.powerIds[j], s.powerIds[i]];
  emit('save-layout', layout);
}

// ── SHT-1: content tabs + power filters (a user's blueprint, rmxVYMaA) ───────
// Top nav = the major sections; the old quick-scroll chips became
// single-select FILTERS (click At-Will → only at-wills; click again →
// everything), plus a second axis by action type ("what can I use with
// my minor action"). All = the classic consolidated view, preserved.
type ContentTab = 'all' | 'powers' | 'features' | 'equipment' | 'biography';
const TAB_KEY = 'heroic4e_sheet_tab';
const TABS: Array<{ id: ContentTab; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'powers', label: 'Powers' },
  { id: 'features', label: 'Features' },
  { id: 'equipment', label: 'Equipment' },
  // 0.8.363 (qfGa8GHw): the character's biography as its own section.
  { id: 'biography', label: 'Biography' },
];
const contentTab = ref<ContentTab>('all');
try {
  const savedTab = localStorage.getItem(TAB_KEY) as ContentTab | null;
  if (savedTab && TABS.some(t => t.id === savedTab)) contentTab.value = savedTab;
} catch { /* default stands */ }
function setTab(t: ContentTab): void {
  contentTab.value = t;
  try { localStorage.setItem(TAB_KEY, t); } catch { /* fine */ }
  // Phones stack stats above content — land the reader on the section
  // they just picked instead of leaving them mid-stats.
  if (t !== 'all' && window.innerWidth < 768) {
    void nextTick(() => document.getElementById('sheet-content-col')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }
}
const showPowers = computed(() => contentTab.value === 'all' || contentTab.value === 'powers');
const showFeatures = computed(() => contentTab.value === 'all' || contentTab.value === 'features');
const showEquipment = computed(() => contentTab.value === 'all' || contentTab.value === 'equipment');
const showBiography = computed(() => contentTab.value === 'all' || contentTab.value === 'biography');
const biographyBlank = computed(() => biographyIsEmpty(sheet.biography.value) && !sheet.biography.value.backgroundElements.length);

const usageFilter = ref<string | null>(null);
function toggleUsageFilter(u: string): void {
  usageFilter.value = usageFilter.value === u ? null : u;
}
type ActionFilter = 'standard' | 'move' | 'minor' | 'free' | 'offturn';
const ACTION_FILTERS: Array<{ id: ActionFilter; label: string; title: string }> = [
  { id: 'standard', label: 'Standard', title: 'Standard-action powers' },
  { id: 'move', label: 'Move', title: 'Move-action powers' },
  { id: 'minor', label: 'Minor', title: 'Minor-action powers' },
  { id: 'free', label: 'Free', title: 'Free-action powers' },
  { id: 'offturn', label: 'Off-Turn', title: 'Immediate interrupts, immediate reactions, and opportunity actions' },
];
const actionFilter = ref<ActionFilter | null>(null);
function toggleActionFilter(a: ActionFilter): void {
  actionFilter.value = actionFilter.value === a ? null : a;
}
function matchesActionFilter(p: SheetPower): boolean {
  if (!actionFilter.value) return true;
  const at = (powerDetailMap.value.get(p.id)?.actionType ?? '').toLowerCase();
  if (!at) return false;
  if (actionFilter.value === 'offturn') return at.includes('immediate') || at.includes('opportunity');
  return at.startsWith(actionFilter.value);
}
/** Usage-group key for a custom-section power (mirrors powersByUsage). */
function usageGroupOf(p: SheetPower): string {
  const u = p.usage ?? powerDetailMap.value.get(p.id)?.powerUsage ?? '';
  if (u.startsWith('At-Will')) return 'At-Will';
  if (u.startsWith('Encounter')) return 'Encounter';
  if (u.startsWith('Daily')) return 'Daily';
  return 'Utility';
}
// Arrange mode bypasses both filters — hiding cards mid-rearrange would
// make powers appear to vanish from the sections being edited.
const filteredPowerGroups = computed((): Record<string, SheetPower[]> => {
  if (arrangeMode.value) return displayPowerGroups.value;
  const out: Record<string, SheetPower[]> = {};
  for (const [usage, group] of Object.entries(displayPowerGroups.value)) {
    // The Basic Actions group mixes usages (the basic attacks are at-will, Second Wind an encounter power): a usage
    // filter keeps the ones of that usage rather than dropping the group.
    if (usage === BASIC_ACTIONS_GROUP) {
      out[usage] = group.filter(p => (!usageFilter.value || usageGroupOf(p) === usageFilter.value) && matchesActionFilter(p));
      continue;
    }
    if (usageFilter.value && usage !== usageFilter.value) continue;
    out[usage] = group.filter(matchesActionFilter);
  }
  return out;
});
const filteredCustomSections = computed(() => {
  if (arrangeMode.value) return customSections.value;
  return customSections.value.map(s => ({
    name: s.name,
    powers: s.powers.filter(p =>
      (!usageFilter.value || usageGroupOf(p) === usageFilter.value) && matchesActionFilter(p)),
  }));
});
const powerFiltersActive = computed(() => !!usageFilter.value || !!actionFilter.value);
const noPowersMatchFilters = computed(() =>
  powerFiltersActive.value
  && sheet.powers.value.length > 0
  && Object.values(filteredPowerGroups.value).every(g => g.length === 0)
  && filteredCustomSections.value.every(s => s.powers.length === 0));
function clearPowerFilters(): void {
  usageFilter.value = null;
  actionFilter.value = null;
}

function usageColor(usage: string | null): string {
  if (!usage) return '';
  if (usage.startsWith('At-Will')) return 'power--atwill';
  if (usage.startsWith('Encounter')) return 'power--encounter';
  if (usage.startsWith('Daily')) return 'power--daily';
  return '';
}

// ── Entry detail modal with back-navigation history ───────────────────────
const { entryStack, currentEntry, openEntry, onModalNavigate, onModalBack, closeModal } = useEntryModal();
</script>

<template>
  <div class="sheet-page" v-if="sheet.identity.value.race || sheet.identity.value.class">

    <!-- ═══ SESSION MODE CONTROLS ═══ -->
    <div v-if="props.sessionMode" class="session-mode-bar">
      <!-- Live campaign initiative ("who's up") — renders only during an
           active encounter in a campaign this character belongs to. -->
      <InitiativeStrip />
      <SessionControls :encounter-power-ids="encounterRechargeIds" />
      <SessionHud :last-roll="lastRoll" />
      <!-- Situational attack modifiers: local per-attack toggles, folded into
           the computed attack lines below. Not synced to the live doc. -->
      <div class="situational-bar">
        <span class="situational-label">Attack mods</span>
        <button class="sit-chip" :class="{ active: situational.combatAdvantage }"
          title="+2 to attack rolls against a target granting combat advantage"
          @click="situational.combatAdvantage = !situational.combatAdvantage">CA +2</button>
        <button class="sit-chip" :class="{ active: situational.concealment === 'partial' }"
          title="−2 to attack rolls against a target with concealment"
          @click="situational.concealment = situational.concealment === 'partial' ? 'none' : 'partial'">Conceal −2</button>
        <button class="sit-chip" :class="{ active: situational.concealment === 'total' }"
          title="−5 to attack rolls against a target with total concealment"
          @click="situational.concealment = situational.concealment === 'total' ? 'none' : 'total'">Total conceal −5</button>
        <button class="sit-chip" :class="{ active: situational.cover === 'partial' }"
          title="−2 to attack rolls against a target with cover"
          @click="situational.cover = situational.cover === 'partial' ? 'none' : 'partial'">Cover −2</button>
        <button class="sit-chip" :class="{ active: situational.cover === 'superior' }"
          title="−5 to attack rolls against a target with superior cover"
          @click="situational.cover = situational.cover === 'superior' ? 'none' : 'superior'">Sup. cover −5</button>
        <span v-if="situationalAdjust.bonus !== 0" class="sit-total">
          net {{ situationalAdjust.bonus > 0 ? '+' : '' }}{{ situationalAdjust.bonus }} to attacks
        </span>
        <!-- 0.8.351 (F-MISC): the DM's misc number for the next roll a card makes — "by hand +2" on it. -->
        <MiscRollFields v-model:attack="sheetMisc.attack" v-model:damage="sheetMisc.damage" compact class="sit-misc" />
        <span v-if="sheetMisc.attack || sheetMisc.damage" class="sit-misc-note">next roll: by hand {{ [sheetMisc.attack ? signedMisc(sheetMisc.attack) + ' attack' : '', sheetMisc.damage ? signedMisc(sheetMisc.damage) + ' damage' : ''].filter(Boolean).join(', ') }}</span>
      </div>
    </div>

    <!-- ═══ HEADER BAND ═══ -->
    <header class="sheet-header">
      <div class="sh-portraits">
        <!-- Uploaded character portrait takes the spot when set; the race/class
             icons stay as the fallback. Owners get an add/change affordance. -->
        <div v-if="props.portraitUrl" class="sh-portrait-wrap">
          <button
            type="button"
            class="sh-portrait-btn"
            :class="portraitShapeClass"
            :disabled="!props.portraitEditable"
            :title="props.portraitEditable ? 'Change character portrait' : undefined"
            @click="emit('edit-portrait')"
          >
            <img :src="safeImageUrl(props.portraitUrl) ?? undefined" alt="Character portrait" class="sh-portrait-img" :class="portraitShapeClass" />
            <span v-if="props.portraitEditable" class="sh-portrait-pencil"><UiGlyph name="pencil" /></span>
          </button>
          <button
            v-if="props.portraitEditable"
            type="button"
            class="sh-portrait-shape"
            :title="props.portraitShape === 'circle' ? 'Switch to square portrait' : 'Switch to circular portrait'"
            @click="emit('toggle-portrait-shape')"
          >{{ props.portraitShape === 'circle' ? '▢ square' : '◯ circle' }}</button>
        </div>
        <template v-else>
          <PortraitIcon v-if="sheet.identity.value.race" :name="sheet.identity.value.race" type="race" :size="48" />
          <PortraitIcon v-if="sheet.identity.value.class" :name="sheet.identity.value.class" type="class" :size="48" />
          <button
            v-if="props.portraitEditable"
            type="button"
            class="sh-portrait-add"
            title="Add a character portrait"
            @click="emit('edit-portrait')"
          >＋</button>
        </template>
      </div>
      <div class="sh-identity">
        <h1 class="sh-name entry-title">{{ sheet.identity.value.name }}</h1>
        <div class="sh-subtitle">
          <span v-if="sheet.identity.value.race">{{ sheet.identity.value.race }}</span>
          <span v-if="sheet.identity.value.class">{{ sheet.identity.value.class }}</span>
          <span>Level {{ sheet.identity.value.level }}</span>
          <span class="chip" :class="`tier-${sheet.identity.value.tier}`">{{ sheet.identity.value.tier }}</span>
          <span v-if="sheet.identity.value.supportLevel === 'essentials'" class="chip support-essentials" title="Essentials class">Essentials</span>
          <span v-else-if="sheet.identity.value.supportLevel === 'partial'" class="chip support-partial" title="Non-standard power structure">Partial</span>
        </div>
        <div class="sh-details">
          <span v-if="sheet.identity.value.theme">Theme: {{ sheet.identity.value.theme }}</span>
          <span v-if="sheet.identity.value.background">Bg: {{ sheet.identity.value.background }}</span>
          <span v-if="sheet.identity.value.deity">Deity: {{ sheet.identity.value.deity }}</span>
          <span v-if="sheet.identity.value.languages?.length">Languages: {{ sheet.identity.value.languages.join(', ') }}</span>
          <span v-if="sheet.identity.value.alignment" class="sh-alignment">{{ sheet.identity.value.alignment }}</span>
          <span v-if="sheet.identity.value.paragonPath">PP: {{ sheet.identity.value.paragonPath }}</span>
          <span v-if="sheet.identity.value.epicDestiny">ED: {{ sheet.identity.value.epicDestiny }}</span>
        </div>
        <div v-if="sheet.identity.value.themeDesc" class="sh-theme-desc">
          {{ sheet.identity.value.themeDesc }}
        </div>
        <div v-if="sheet.identity.value.backgroundBenefit" class="sh-bg-benefit">
          <strong>Bg benefit:</strong> {{ sheet.identity.value.backgroundBenefit }}
        </div>
      </div>
      <router-link
        to="/power-cards?importCurrent=1"
        class="edit-link"
        title="Open this character's powers as printable power cards"
      ><UiGlyph name="wallet-cards" /> Cards</router-link>
      <router-link to="/builder" class="edit-link"><UiGlyph name="pencil" /> Edit</router-link>
    </header>

    <!-- Sheet nav (SHT-1, a user's blueprint): section TABS at every width —
         the content column shows the picked section; All keeps the classic
         one-page view. Phones also keep Play + the stats jump links. -->
    <div class="sheet-jumpbar-wrap">
      <nav class="sheet-jumpbar" ref="jumpbarEl" aria-label="Sheet sections" @scroll.passive="updateJumpFade">
        <!-- Play first: session mode is the killer table feature and its only
             other entry on phones is the hamburger menu (persona audit). -->
        <button
          class="jump-link jump-link--play jump-mobile-only"
          :class="{ 'jump-link--play-on': sessionMode }"
          @click="emit('toggle-session')"
        ><UiGlyph name="swords" /> {{ sessionMode ? 'End' : 'Play' }}</button>
        <button
          v-for="t in TABS" :key="t.id"
          class="jump-link jump-link--tab"
          :class="{ active: contentTab === t.id }"
          :aria-pressed="contentTab === t.id"
          @click="setTab(t.id)"
        >{{ t.label }}</button>
        <span class="jump-divider jump-mobile-only" aria-hidden="true"></span>
        <button v-for="j in JUMP_SECTIONS" :key="j.id" class="jump-link jump-mobile-only" @click="jumpTo(j.id)">{{ j.label }}</button>
      </nav>
      <div v-show="jumpFadeRight" class="jumpbar-fade" aria-hidden="true"></div>
    </div>

    <!-- ═══ MAIN GRID ═══ -->
    <div class="sheet-grid">

      <!-- ── LEFT COLUMN: stats ────────────────────────────── -->
      <div class="sheet-col sheet-col--stats">

        <!-- Ability scores -->
        <section class="sheet-section">
          <h2 class="section-title">Abilities</h2>
          <div class="ability-grid">
            <div v-for="a in sheet.abilities.value" :key="a.key" class="ability-block">
              <span class="ab-label">{{ a.key }}</span>
              <span class="ab-mod">{{ a.modStr }}</span>
              <span class="ab-score">{{ a.total }}</span>
            </div>
          </div>
        </section>

        <!-- Combat stats -->
        <section id="sheet-combat" class="sheet-section">
          <h2 class="section-title">Combat</h2>
          <div class="stat-grid">
            <div class="stat-box stat-box--lg">
              <!-- The sub-line is its own number with its own sources, so it
                   gets its own trigger: hovering "Bloodied 18" must not open a
                   panel headed "Max HP". -->
              <StatBreakdown :data="hpBd" label="Max HP" block>
                <span class="stat-label">HP</span>
                <span class="stat-val">{{ sheet.combat.value.hp ?? '—' }}</span>
              </StatBreakdown>
              <StatBreakdown :data="bloodiedBd" label="Bloodied">
                <span class="stat-sub">Bloodied {{ sheet.combat.value.bloodied }}</span>
              </StatBreakdown>
            </div>
            <div class="stat-box" :title="sheet.healingNotes.value.map(n => `${n.text} (${n.source})`).join('\n')">
              <StatBreakdown :data="surgesBd" label="Healing surges" block>
                <span class="stat-label">Surges</span>
                <span class="stat-val">{{ sheet.combat.value.surges ?? '—' }}</span>
              </StatBreakdown>
              <StatBreakdown :data="surgeValueBd" label="Surge value">
                <span class="stat-sub">Val {{ sheet.combat.value.surgeValue }}</span>
              </StatBreakdown>
            </div>
            <div v-if="sheet.combat.value.powerPoints != null" class="stat-box" title="Psionic power points — spent to augment at-will attack powers; all return after a short rest">
              <span class="stat-label">PP</span>
              <span class="stat-val">{{ sheet.combat.value.powerPoints }}</span>
              <span class="stat-sub">augment</span>
            </div>
            <div class="stat-box">
              <StatBreakdown :data="speedBd" label="Speed" block>
              <span class="stat-label">Speed</span>
              <span class="stat-val" :class="{ 'stat-val--reduced': speedReduced }">{{ displayedSpeed }}</span>
              <span v-if="speedReduced" class="stat-sub">base {{ sheet.combat.value.speed }}</span>
              <span v-else-if="sheet.combat.value.speedNote" class="stat-sub" :title="sheet.combat.value.speedNote">{{ sheet.combat.value.speedNote }}</span>
              <span
                v-for="b in conditionBadges.speed" :key="b"
                class="cond-badge" :title="b"
              >{{ b.split(':')[0] }}</span>
              </StatBreakdown>
            </div>
            <div class="stat-box">
              <StatBreakdown :data="initiativeBd" label="Initiative" block>
                <span class="stat-label">Initiative</span>
                <span class="stat-val">{{ sheet.combat.value.initiativeStr }}</span>
              </StatBreakdown>
            </div>
          </div>
          <!-- Healing bonus reminders (Healer's Brooch/Armor/Implement…): these
               fold into healing POWER cards; second wind alone uses the flat
               surge value — this line says where each bonus actually lands. -->
          <div v-if="sheet.healingNotes.value.length" class="def-conditionals">
            <div v-for="(n, i) in sheet.healingNotes.value" :key="i" class="def-conditional-row">
              <span class="def-conditional-text">{{ n.text }}</span>
              <span class="def-conditional-src">{{ n.source }}</span>
            </div>
          </div>
        </section>

        <!-- Defenses -->
        <section id="sheet-defenses" class="sheet-section">
          <h2 class="section-title">Defenses</h2>
          <div class="defense-grid">
            <div
              v-for="key in (['ac', 'fort', 'ref', 'will'] as const)"
              :key="key"
              class="def-box def-box--tappable"
              :class="{ 'def-box--adjusted': defenseAdjust !== 0 || !!miscDef[key] }"
            >
              <StatBreakdown :data="() => defBreakdownFor(key)" :label="DEF_TITLES[key]" block>
                <span class="def-label">{{ DEF_SHORT[key] }}</span>
                <span class="def-val">{{ adjustedDef(sheet.combat.value[key], key) }}</span>
              </StatBreakdown>
            </div>
          </div>
          <div v-if="defenseAdjust !== 0" class="def-adjust-note">{{ defenseAdjustTitle }}</div>
          <!-- 0.8.351 (F-MISC): play mode's standing misc number on the defences (DM fiat), on the play state. -->
          <div v-if="props.sessionMode" class="def-misc" data-testid="sheet-misc-defense">
            <span class="def-misc-label">Misc (by hand):</span>
            <span class="def-misc-val">{{ miscDefLine || 'none' }}</span>
            <button type="button" class="def-misc-btn" title="A standing bonus or penalty to your defenses by hand — the DM's call — until you change it" @click="miscDefOpen = true">{{ miscDefLine ? 'Change…' : 'Set…' }}</button>
          </div>
          <MiscDefenseDialog
            v-if="miscDefOpen"
            :name="sheet.identity.value.name || 'Your character'"
            :values="{ ac: miscDef.ac ?? 0, fort: miscDef.fort ?? 0, ref: miscDef.ref ?? 0, will: miscDef.will ?? 0 }"
            @save="onSaveMiscDefense"
            @close="miscDefOpen = false"
          />
          <div class="armor-note">
            Armor: {{ sheet.combat.value.armorName }}
            <span v-if="sheet.combat.value.isHeavyArmor" class="chip">Heavy</span>
          </div>
          <div v-if="sheet.conditionalDefenseNotes.value.length" class="def-conditionals">
            <div v-for="(n, i) in sheet.conditionalDefenseNotes.value" :key="i" class="def-conditional-row">
              <span class="def-conditional-text">{{ n.text }}</span>
              <span class="def-conditional-src">{{ n.source }}</span>
            </div>
          </div>
        </section>

        <hr class="gold-rule" aria-hidden="true" />

        <!-- Senses -->
        <section class="sheet-section">
          <h2 class="section-title">Senses</h2>
          <div class="sense-row">
            <span>Passive Perception:
              <StatBreakdown :data="passivePerceptionBd" label="Passive Perception">
                <strong>{{ sheet.passivePerception.value }}</strong>
              </StatBreakdown>
            </span>
            <span>Passive Insight:
              <StatBreakdown :data="passiveInsightBd" label="Passive Insight">
                <strong>{{ sheet.passiveInsight.value }}</strong>
              </StatBreakdown>
            </span>
          </div>
        </section>

        <!-- Resistances -->
        <section class="sheet-section" v-if="displayedResistances.length || props.sessionMode">
          <h2 class="section-title">Resistances</h2>
          <div class="resist-list">
            <div v-for="r in displayedResistances" :key="r.kind + r.type" class="resist-item" :title="r.sources || undefined">
              <span class="resist-type" :class="{ 'resist-type--vuln': r.kind === 'vulnerable' }">
                {{ r.kind === 'vulnerable' ? 'Vulnerable' : 'Resist' }} {{ r.value }} {{ r.type }}
              </span>
            </div>
            <div v-if="!displayedResistances.length" class="resist-empty">None</div>
          </div>
        </section>

        <!-- Rituals (only for characters that have them) -->
        <section class="sheet-section" v-if="sheet.rituals.value.length">
          <h2 class="section-title">Rituals</h2>
          <div class="ritual-list">
            <button
              v-for="r in sheet.rituals.value" :key="r.id"
              class="ritual-row"
              :title="'View ritual details'"
              @click="openEntry(r.id, r.name)"
            >
              <span class="ritual-name">{{ r.name }}</span>
              <span v-if="r.type && r.type !== 'Ritual'" class="ritual-tag">{{ r.type === 'Alchemical Formula' ? 'Formula' : r.type === 'Martial Practice' ? 'Practice' : r.type }}</span>
              <span v-if="r.level != null" class="ritual-tag ritual-tag--muted">Lvl {{ r.level }}</span>
              <span v-if="r.keySkill" class="ritual-tag ritual-tag--muted">{{ r.keySkill }}</span>
              <span v-if="r.componentCost" class="ritual-tag ritual-tag--muted">{{ r.componentCost }}</span>
              <span v-if="r.source === 'granted'" class="ritual-tag ritual-tag--granted">granted</span>
            </button>
          </div>
        </section>

        <!-- Companions & Familiars (only for characters that have them) -->
        <section class="sheet-section" v-if="sheet.companions.value.length">
          <h2 class="section-title">Companions &amp; Familiars</h2>
          <div class="ritual-list">
            <button
              v-for="c in sheet.companions.value" :key="c.id"
              class="ritual-row"
              :title="'View companion details'"
              @click="openEntry(c.id, c.name)"
            >{{ c.name }}<span v-if="sheet.companionHp.value" class="companion-hp">{{ sheet.companionHp.value }} HP</span></button>
          </div>
        </section>

        <!-- Skills -->
        <section id="sheet-skills" class="sheet-section">
          <h2 class="section-title">Skills</h2>
          <div class="skill-list">
            <div v-for="s in sheet.skills.value" :key="s.name" class="skill-row" :class="{ trained: s.trained }">
              <span class="skill-trained">{{ s.trained ? '●' : '○' }}</span>
              <span class="skill-name">{{ s.name }}</span>
              <span class="skill-ability" :data-skill-ability="s.name" :title="s.abilityUsed ? `${s.abilityUsed} instead of ${s.ability}${s.abilitySource ? ` (${s.abilitySource})` : ''}` : undefined">{{ s.abilityUsed ?? s.ability }}</span>
              <StatBreakdown :data="() => skillBreakdown(s)" :label="s.name">
                <span class="skill-total">{{ s.totalStr }}</span>
              </StatBreakdown>
            </div>
          </div>
          <!-- Conditional skill/initiative bonuses are pool-only (never in
               the flat totals) — this reminder line is where they live. -->
          <div v-if="sheet.conditionalSkillNotes.value.length" class="def-conditionals">
            <div v-for="(n, i) in sheet.conditionalSkillNotes.value" :key="i" class="def-conditional-row">
              <span class="def-conditional-text">{{ n.text }}</span>
              <span class="def-conditional-src">{{ n.source }}</span>
            </div>
          </div>
        </section>
      </div>

      <!-- ── RIGHT COLUMN: powers, feats, features, equipment ── -->
      <div id="sheet-content-col" class="sheet-col sheet-col--content">

        <!-- Ghost character template (Dragon 420) — renders only when active -->
        <GhostTemplateCard v-if="showPowers" />

        <!-- Powers -->
        <section v-show="showPowers" id="sheet-powers" class="sheet-section">
          <h2 class="section-title">Powers
            <router-link
              v-if="Object.values(sheet.slotStatus.value.powers).some(i => i.filled < i.total)"
              to="/builder/powers" class="slot-warning"
            ><UiGlyph name="triangle-alert" /> unpicked powers — finish in Powers →</router-link>
            <button
              class="computed-toggle"
              :class="{ active: computedPowers }"
              @click="computedPowers = !computedPowers"
              :title="computedPowers
                ? 'Showing your character\'s numbers (hover a value for the full workup). Click for book text.'
                : 'Show computed attack and damage values from your character'"
            >
              <UiGlyph :name="computedPowers ? 'zap' : 'book-open'" /> {{ computedPowers ? 'My numbers' : 'Book text' }}
            </button>
            <SituationToggles v-if="computedPowers" />
            <button
              class="computed-toggle"
              :class="{ active: prefs.powerCardFeatMode !== 'off' }"
              :title="'Feats that modify a specific power show on its card. Click to cycle: off → name only → full text.'"
              @click="prefs.powerCardFeatMode = prefs.powerCardFeatMode === 'off' ? 'name' : prefs.powerCardFeatMode === 'name' ? 'full' : 'off'"
            >
              {{ prefs.powerCardFeatMode === 'off' ? '◇ Feats: off' : prefs.powerCardFeatMode === 'name' ? '◈ Feats: names' : '◆ Feats: full' }}
            </button>
            <button
              v-if="props.layoutEditable"
              class="computed-toggle"
              :class="{ active: arrangeMode }"
              title="Create your own card sections and move powers between them"
              @click="arrangeMode = !arrangeMode"
            ><UiGlyph name="settings" /> Arrange</button>
          </h2>

          <!-- Filter bar (SHT-1): the old quick-scroll chips as single-select
               filters, plus the action-type axis. Click again to clear. -->
          <div class="power-filter-bar">
            <button
              v-for="(info, usage) in sheet.slotStatus.value.powers" :key="usage"
              class="pf-pill"
              :class="{ active: usageFilter === String(usage) }"
              :title="usageFilter === String(usage) ? 'Show every usage group' : `Show only ${usage} powers`"
              @click="toggleUsageFilter(String(usage))"
            >
              {{ usage }} <span class="pf-count">{{ (info as { owned?: number }).owned ?? info.filled }}<template v-if="info.filled < info.total"> · {{ info.filled }}/{{ info.total }} picked</template></span>
            </button>
            <span class="pf-divider" aria-hidden="true"></span>
            <button
              v-for="a in ACTION_FILTERS" :key="a.id"
              class="pf-pill"
              :class="{ active: actionFilter === a.id }"
              :title="actionFilter === a.id ? 'Show every action type' : a.title"
              @click="toggleActionFilter(a.id)"
            >{{ a.label }}</button>
          </div>

          <!-- Arrange mode: section management -->
          <div v-if="arrangeMode" class="arrange-bar">
            <input
              v-model="newSectionName"
              class="arrange-input"
              placeholder="New section name…"
              @keydown.enter="addSection"
            />
            <button class="arrange-btn" :disabled="!newSectionName.trim()" @click="addSection">+ Add section</button>
            <span class="arrange-hint">Use the dropdown on each power to move it. Sections save automatically.</span>
          </div>

          <!-- Custom sections -->
          <div v-for="sec in filteredCustomSections" :key="'custom-' + sec.name">
            <template v-if="sec.powers.length > 0 || arrangeMode">
              <h3 class="power-group-title power-group-title--custom" @click="toggleGroup('custom-' + sec.name)">
                <span class="power-group-arrow">{{ collapsedGroups.has('custom-' + sec.name) ? '▸' : '▾' }}</span>
                {{ sec.name }}
                <span class="power-group-count">{{ sec.powers.length }}</span>
                <button v-if="arrangeMode" class="arrange-remove" title="Remove section (powers return to their groups)" @click.stop="removeSection(sec.name)">×</button>
              </h3>
              <div v-if="!collapsedGroups.has('custom-' + sec.name)" class="power-list">
                <div v-for="p in sec.powers" :key="p.id" class="arranged-card">
                  <div v-if="arrangeMode" class="arrange-row">
                    <span class="arrange-name">{{ p.name }}</span>
                    <button class="arrange-btn" @click="movePowerInSection(sec.name, p.id, -1)">↑</button>
                    <button class="arrange-btn" @click="movePowerInSection(sec.name, p.id, 1)">↓</button>
                    <select class="arrange-select" :value="sec.name" @change="assignPower(p.id, ($event.target as HTMLSelectElement).value)">
                      <option value="">— default group —</option>
                      <option v-for="s2 in customSections" :key="s2.name" :value="s2.name">{{ s2.name }}</option>
                    </select>
                  </div>
                  <PowerCardInteractive
                    v-if="props.sessionMode"
                    :power="getPowerWithDetails(p)"
                    :used="!!(live.liveState.value?.powersUsed[p.id])"
                    :uses-max="usesPerEncounter(p)"
                    :uses-left="powerUsesLeft(live.liveState.value, p.id, usesPerEncounter(p))"
                    :computed-lines="sessionComputedLines(p)"
                    :condition-badges="conditionBadges"
                    :rider-lines="sessionRiderLines(p)"
                    @toggle-used="onPowerToggleUsed"
                    :misc="sheetMisc"
                    @rolled="onCardRolled"
                  />
                  <PowerCardV3 v-else :power="buildPowerCard(p)" />
                </div>
                <div v-if="sec.powers.length === 0" class="empty-note">Empty — assign powers with the dropdowns below</div>
              </div>
            </template>
          </div>

          <div v-for="(group, usage) in filteredPowerGroups" :key="usage" :id="`power-group-${String(usage)}`" class="power-group-anchor">
            <template v-if="group.length > 0">
              <h3 class="power-group-title" :class="usageColor(usage)" @click="toggleGroup(String(usage))">
                <span class="power-group-arrow">{{ collapsedGroups.has(String(usage)) ? '▸' : '▾' }}</span>
                {{ usage }}
                <span class="power-group-count">{{ group.length }}</span>
              </h3>
              <!-- 0.8.353 (O-ITEMS2 — lIaMPYTE): the magic item daily allowance (heroic 1, paragon 2, epic 3, +1 a milestone). -->
              <div v-if="String(usage) === 'Item' && itemDailyBudget" class="item-dailies-line" :class="{ 'item-dailies-line--spent': itemDailyBudget.spent }" data-testid="sheet-item-dailies">✦ {{ itemDailyBudget.text }}</div>
              <div v-if="!collapsedGroups.has(String(usage))" class="power-list">
                <div v-for="p in group" :key="p.id" class="arranged-card">
                  <div v-if="arrangeMode && customSections.length > 0" class="arrange-row">
                    <span class="arrange-name">{{ p.name }}</span>
                    <select class="arrange-select" value="" @change="assignPower(p.id, ($event.target as HTMLSelectElement).value)">
                      <option value="">— default group —</option>
                      <option v-for="s2 in customSections" :key="s2.name" :value="s2.name">{{ s2.name }}</option>
                    </select>
                  </div>
                  <PowerCardInteractive
                    v-if="props.sessionMode"
                    :power="getPowerWithDetails(p)"
                    :used="!!(live.liveState.value?.powersUsed[p.id])"
                    :uses-max="usesPerEncounter(p)"
                    :uses-left="powerUsesLeft(live.liveState.value, p.id, usesPerEncounter(p))"
                    :computed-lines="sessionComputedLines(p)"
                    :condition-badges="conditionBadges"
                    :rider-lines="sessionRiderLines(p)"
                    @toggle-used="onPowerToggleUsed"
                    :misc="sheetMisc"
                    @rolled="onCardRolled"
                  />
                  <PowerCardV3 v-else :power="buildPowerCard(p)" />
                  <!-- 0.8.353 (O-ITEMS2 — lIaMPYTE): the plain sheet's used toggle on an item's daily or encounter card. -->
                  <button
                    v-if="plainItemToggleable(p, usage)"
                    type="button"
                    class="item-use-toggle"
                    :class="{ 'item-use-toggle--used': !!itemUseMarks[p.id] }"
                    :aria-pressed="!!itemUseMarks[p.id]"
                    data-testid="sheet-item-used-toggle"
                    :title="itemUseMarks[p.id] ? 'Marked used — the campaign table shows the same mark. Click to take it back.' : 'Mark this item power used (the campaign table and your session sheet show the same mark until an extended rest).'"
                    @click="onPlainItemToggle(p)"
                  >{{ itemUseMarks[p.id] ? 'Used — click to undo' : 'Mark used' }}</button>
                </div>
              </div>
            </template>
          </div>
          <SheetFeaturesGroup v-if="!arrangeMode" variant="digital" :features="sheetFeatures" :collapsed="collapsedGroups.has(SHEET_FEATURES_GROUP)" @toggle="toggleGroup(SHEET_FEATURES_GROUP)" />
          <div v-if="sheet.powers.value.length === 0" class="empty-note">No powers selected</div>
          <div v-else-if="noPowersMatchFilters" class="empty-note">
            No powers match these filters.
            <button class="pf-clear" @click="clearPowerFilters">Clear filters</button>
          </div>
        </section>

        <hr v-if="contentTab === 'all'" class="gold-rule" aria-hidden="true" />

        <!-- Feats -->
        <section v-show="showFeatures" id="sheet-feats" class="sheet-section">
          <h2 class="section-title">Feats
            <span class="slot-info">{{ sheet.slotStatus.value.feats.filled }}/{{ sheet.slotStatus.value.feats.total }}</span>
            <span v-if="sheet.slotStatus.value.feats.granted" class="slot-info slot-info--granted">+{{ sheet.slotStatus.value.feats.granted }} granted</span>
            <!-- Unspent slots printed as plain text were the ONLY gap
                 signal on the sheet and skimmed right past (UX audit) -->
            <router-link
              v-if="sheet.slotStatus.value.feats.filled < sheet.slotStatus.value.feats.total"
              to="/builder/feats" class="slot-warning"
            ><UiGlyph name="triangle-alert" /> {{ sheet.slotStatus.value.feats.total - sheet.slotStatus.value.feats.filled }} unpicked — finish in Feats →</router-link>
          </h2>
          <div class="feat-card-list">
            <div v-for="f in sheet.feats.value.items" :key="f.id || f.name" class="feat-card-wrap" @click="openEntry(f.id, f.name)">
              <FeatCard :feat="buildFeatCard(f)" />
            </div>
          </div>
          <div v-if="sheet.feats.value.items.length === 0" class="empty-note">No feats selected</div>
        </section>

        <!-- Racial Traits -->
        <section class="sheet-section" v-if="showFeatures && sheet.racialTraits.value.items.length > 0">
          <h2 class="section-title">Racial Traits</h2>
          <div class="feature-list">
            <button v-for="t in sheet.racialTraits.value.items" :key="t.id" @click="openEntry(t.id, t.name)" class="feature-item entry-btn">
              {{ t.name }}
              <span v-if="featureSnippet(t.id)" class="feature-snippet">{{ featureSnippet(t.id) }}</span>
            </button>
          </div>
        </section>

        <!-- Class Features -->
        <section class="sheet-section" v-if="showFeatures && sheet.classFeatures.value.items.length > 0">
          <h2 class="section-title">Class Features</h2>
          <div class="feature-list">
            <button v-for="f in sheet.classFeatures.value.items" :key="f.id" @click="openEntry(f.id, f.name)" class="feature-item entry-btn">
              {{ f.name }}
              <span v-if="f.detail" class="feature-detail">{{ f.detail }}</span>
              <span v-if="featureSnippet(f.id)" class="feature-snippet">{{ featureSnippet(f.id) }}</span>
            </button>
          </div>
        </section>

        <!-- 0.8.349: homebrew rules the builder does not apply by itself — apply these by hand. -->
        <section class="sheet-section" v-if="showFeatures && (sheet.homebrewRuleNotes.value.length || sheet.homebrewRefreshNotes.value.length)">
          <h2 class="section-title">Homebrew rules to apply by hand</h2>
          <div class="def-conditionals">
            <!-- 0.8.351 (B-HBW2): an old path / destiny copy read from the save while offline. -->
            <div v-for="(n, i) in sheet.homebrewRefreshNotes.value" :key="`r${i}`" class="def-conditional-row" data-testid="homebrew-refresh-note">
              <span class="def-conditional-text"><i>{{ n.text }}</i></span>
            </div>
            <div v-for="(n, i) in sheet.homebrewRuleNotes.value" :key="i" class="def-conditional-row">
              <span class="def-conditional-text">{{ n.text }}</span>
              <span class="def-conditional-src">{{ n.source }}</span>
            </div>
          </div>
        </section>

        <!-- Paragon Path -->
        <section class="sheet-section" v-if="showFeatures && sheet.paragonPath.value">
          <h2 class="section-title">Paragon Path: {{ sheet.paragonPath.value.label }}</h2>
          <div class="feature-list">
            <button v-for="f in sheet.paragonPath.value.items" :key="f.id" @click="openEntry(f.id, f.name)" class="feature-item entry-btn">
              {{ f.name }}
              <span v-if="f.detail" class="feature-detail">{{ f.detail }}</span>
            </button>
          </div>
        </section>

        <!-- Epic Destiny -->
        <section class="sheet-section" v-if="showFeatures && sheet.epicDestiny.value">
          <h2 class="section-title">Epic Destiny: {{ sheet.epicDestiny.value.label }}</h2>
          <div class="feature-list">
            <button v-for="f in sheet.epicDestiny.value.items" :key="f.id" @click="openEntry(f.id, f.name)" class="feature-item entry-btn">
              {{ f.name }}
              <span v-if="f.detail" class="feature-detail">{{ f.detail }}</span>
            </button>
          </div>
        </section>

        <hr v-if="contentTab === 'all'" class="gold-rule" aria-hidden="true" />

        <!-- Equipment -->
        <section v-show="showEquipment" id="sheet-gear" class="sheet-section">
          <h2 class="section-title">Equipment
            <span class="gold-total" title="Gold spent on gear (your budget lives in the builder's Equipment step)">{{ sheet.totalGold.value.toLocaleString() }} gp spent</span>
            <!-- Coins carried, with +/- entry that never touches starting
                 gold (jGBVebglwiJNd88tKH9h). -->
            <CoinPurse />
          </h2>
          <!-- 0.8.367 (lane L): money from the campaign (a loot sale's share, a hand-out) waiting to be accepted. -->
          <CoinAwardsWaiting />

          <!-- Combat loadout -->
          <div class="loadout">
            <div class="loadout-row">
              <span class="loadout-label">Weapon</span>
              <template v-if="sheet.loadout.value.weapon">
                <!-- Name and properties share the middle cell: as two grid
                     children they pushed the × onto a row of its own and cut
                     the properties to "O…" (Y8iwGOvcVo9ZDrfqPEaM). -->
                <span class="loadout-main">
                  <button @click="openEntry(sheet.loadout.value.weapon.previewId, sheet.loadout.value.weapon.displayName)" class="entry-btn loadout-name">{{ sheet.loadout.value.weapon.displayName }}</button>
                  <span v-if="sheet.loadout.value.weapon.weaponProperties" class="loadout-props" :title="'Weapon properties'">{{ sheet.loadout.value.weapon.weaponProperties }}</span>
                  <!-- 0.8.351 (O-TRAITS): reach a feature gives the weapon (its own Reach property already prints above). -->
                  <span v-if="loadoutReach && !loadoutReach.fromProperty" class="loadout-props" :title="`Reach from ${loadoutReach.why}`">reach {{ loadoutReach.reach }} ({{ loadoutReach.why }})</span>
                </span>
                <button @click="unequipSlot('mainHand')" class="unequip-btn" title="Unequip">×</button>
              </template>
              <span v-else class="loadout-empty">—</span>
            </div>
            <div class="loadout-row">
              <span class="loadout-label">Off-Hand</span>
              <template v-if="sheet.loadout.value.offhand">
                <button @click="openEntry(sheet.loadout.value.offhand.previewId, sheet.loadout.value.offhand.displayName)" class="entry-btn loadout-name">{{ sheet.loadout.value.offhand.displayName }}</button>
                <button @click="unequipSlot('offHand')" class="unequip-btn" title="Unequip">×</button>
              </template>
              <span v-else class="loadout-empty">—</span>
            </div>
            <div class="loadout-row">
              <span class="loadout-label">Armor</span>
              <template v-if="sheet.loadout.value.armor">
                <button @click="openEntry(sheet.loadout.value.armor.previewId, sheet.loadout.value.armor.displayName)" class="entry-btn loadout-name">{{ sheet.loadout.value.armor.displayName }}</button>
                <button @click="unequipSlot('armor')" class="unequip-btn" title="Unequip">×</button>
              </template>
              <span v-else class="loadout-empty">—</span>
            </div>
            <div class="loadout-row" v-if="sheet.loadout.value.ammo">
              <span class="loadout-label">Ammo</span>
              <span class="loadout-main">
                <button @click="openEntry(sheet.loadout.value.ammo.id, sheet.loadout.value.ammo.name)" class="entry-btn loadout-name">
                  {{ sheet.loadout.value.ammo.name }}<template v-if="(sheet.loadout.value.ammo.quantity ?? 1) > 1"> ×{{ sheet.loadout.value.ammo.quantity }}</template>
                </button>
                <span class="loadout-props" title="Magic ammo's enhancement bonus replaces the weapon's on ranged attacks">replaces weapon enhancement</span>
              </span>
              <button @click="unequipSlot('ammo')" class="unequip-btn" title="Unequip">×</button>
            </div>
          </div>

          <!-- Active item sets: the bonuses already apply to the math — this
               makes them VISIBLE (and shows what the next piece unlocks). -->
          <div v-if="sheet.itemSets.value.length" class="item-sets">
            <div v-for="set in sheet.itemSets.value" :key="set.setInternalId" class="item-set">
              <div class="item-set-head">
                <span class="item-set-name">{{ set.setName }}</span>
                <span class="item-set-pieces">{{ set.pieces }} piece{{ set.pieces === 1 ? '' : 's' }}</span>
              </div>
              <div v-for="b in set.activeBenefits" :key="b.internalId" class="item-set-benefit">
                ✓ {{ b.name }}
              </div>
              <div v-for="b in set.inactiveBenefits" :key="b.internalId" class="item-set-benefit item-set-benefit--inactive"
                :title="`Unlocks at ${b.pieceCount} pieces`">
                ○ {{ b.name }} ({{ b.pieceCount }} pc)
              </div>
            </div>
          </div>

          <!-- Item Property effects: parsed / manual stat bonuses per item,
               with toggles. In session mode situational ones flip live. -->
          <div v-if="sheet.itemEffects.value.length" class="item-effects">
            <div class="item-effects-head">Item Effects</div>
            <div v-for="grp in sheet.itemEffects.value" :key="grp.itemId" class="item-effect-group">
              <span class="item-effect-name">{{ grp.itemName }}</span>
              <ItemEffectChips
                :effects="grp.effects"
                :mode="props.sessionMode ? 'session' : 'readonly'"
                @toggle="fx => onSheetEffectToggle(fx)"
              />
            </div>
            <div v-if="sheet.itemEffectNotes.value.length" class="item-effect-notes">
              <span v-for="(n, i) in sheet.itemEffectNotes.value" :key="i" class="item-effect-note"
                :title="n.source">⚑ {{ n.text }}</span>
            </div>
          </div>

          <!-- Inventory (session mode: interactive item cards) -->
          <template v-if="props.sessionMode">
            <div class="equip-list equip-list--session">
              <!-- fields/description come from the hydrated detail map — the
                   daily-power toggle reads fields.Power, so without them the
                   whole itemsUsed feature was invisible. -->
              <ItemCardInteractive
                v-for="e in sheet.equipment.value" :key="e.id"
                :item="{
                  id: baseEntryId(e.id), name: e.quantity > 1 ? `${e.name} ×${e.quantity}` : e.name,
                  type: e.type, slot: displaySlotLabel(e.slot),
                  fields: entryDetailMap.get(baseEntryId(e.id))?.fields ?? {},
                  description: entryDetailMap.get(baseEntryId(e.id))?.description ?? '',
                }"
                :used="!!(live.liveState.value?.itemsUsed[e.id])"
                :equipped="e.equipped"
                :equipped-as-weapon="e.equippedAsWeapon"
                :equipped-as-offhand="e.equippedAsOffhand"
                @toggle-used="live.toggleItemUsed"
              />
            </div>
          </template>
          <template v-else>
            <!-- 0.8.326 (sSclOPFjd44LMUl2oEyb + DPmiPArptqCjRY7UO1xg):
                 sections, search, sort, your own order, containers, a count
                 on every row, items written in by hand, carried weight. Each
                 equipment row keeps this card and its buttons. -->
            <InventoryPanel :items="sheet.equipment.value" :fields-for="id => entryDetailMap.get(id)?.fields">
              <template #item="{ e }">
              <div class="equip-card-wrap">
                <div @click="openEntry(baseEntryId(e.id), e.baseName)" class="equip-card-clickable">
                  <ItemCard :item="buildItemCard(e)" compact />
                </div>
                <div class="equip-actions">
                  <!-- Composite gear: the card click previews the BASE; this
                       chip opens the attached enchantment (only one
                       half of "Mace + Weapon of Healing" was ever reachable). -->
                  <button v-if="e.enchantUuid" @click="openEntry(e.enchantUuid, e.enchantment!.name)" class="equip-action-btn"><UiGlyph name="sparkles" /> {{ e.enchantment!.name }}</button>
                  <button v-if="e.isWeapon" @click="e.equippedAsWeapon ? unequipSlot('mainHand') : equipSlot(e.id, 'mainHand')" class="equip-action-btn" :class="{ 'equip-action-btn--active': e.equippedAsWeapon }">{{ e.equippedAsWeapon ? 'Main ✓' : 'Main' }}</button>
                  <button v-if="e.canOffhand" @click="e.equippedAsOffhand ? unequipSlot('offHand') : equipSlot(e.id, 'offHand')" class="equip-action-btn" :class="{ 'equip-action-btn--active': e.equippedAsOffhand }">{{ e.equippedAsOffhand ? 'Off ✓' : 'Off' }}</button>
                  <button v-if="e.isArmor" @click="e.equipped ? unequipSlot('armor') : equipSlot(e.id, 'armor')" class="equip-action-btn" :class="{ 'equip-action-btn--active': e.equipped }">{{ e.equipped ? 'Worn ✓' : 'Wear' }}</button>
                  <button @click="confirmRemoveItem(e)" class="equip-action-btn equip-action-btn--danger" title="Remove from character">Remove</button>
                </div>
              </div>
              </template>
            </InventoryPanel>
          </template>
          <div v-if="props.sessionMode && sheet.equipment.value.length === 0" class="empty-note">No equipment selected</div>
        </section>

        <!-- Proficiencies -->
        <section v-show="showEquipment" class="sheet-section">
          <h2 class="section-title">Proficiencies</h2>
          <div class="prof-group" v-if="sheet.proficiencies.value.armor.length">
            <span class="prof-label">Armor:</span> {{ sheet.proficiencies.value.armor.join(', ') }}
          </div>
          <div class="prof-group" v-if="sheet.proficiencies.value.weapons.length">
            <span class="prof-label">Weapons:</span> {{ sheet.proficiencies.value.weapons.join(', ') }}
          </div>
          <div class="prof-group" v-if="sheet.proficiencies.value.implements.length">
            <span class="prof-label">Implements:</span> {{ sheet.proficiencies.value.implements.join(', ') }}
          </div>
        </section>

        <section v-show="showBiography && (!biographyBlank || contentTab === 'biography')" class="sheet-section" data-testid="sheet-biography-section">
          <SheetBiography :bio="sheet.biography.value" heading-tag="h2" />
          <p v-if="contentTab === 'biography' && biographyBlank" class="bio-empty">
            No biography yet. Add age, height, weight, traits and a backstory on the builder's Details step.
          </p>
        </section>

        <!-- Table notes — free text, lives with the character's live state
             (survives sessions, syncs across devices). "probably the
             most important thing any character sheet can have," and the
             escape hatch for features the sheet doesn't surface yet. -->
        <section v-if="props.notesEditable" class="sheet-section notes-section">
          <h2 class="section-title">Notes
            <span v-if="notesSaving" class="notes-saving">saving…</span>
          </h2>
          <textarea
            class="notes-area"
            :value="notesDraft"
            placeholder="Anything you want to remember — house rulings, quest threads, features the sheet doesn't show…"
            rows="5"
            @input="onNotesInput(($event.target as HTMLTextAreaElement).value)"
          ></textarea>
        </section>
      </div>
    </div>

    <!-- Entry detail modal (features, traits, feats, equipment) -->
    <EntryDetailModal
      :entryId="currentEntry?.id ?? null"
      :entryName="currentEntry?.name"
      :showSelect="false"
      :showBack="entryStack.length > 1"
      @close="closeModal"
      @navigate="onModalNavigate"
      @back="onModalBack"
    />
  </div>

  <!-- Broken save: content loaded but the core class/race references are
       missing (a corrupt payload used to render the generic empty state with
       no explanation). Re-picking in the builder and saving repairs it. -->
  <div v-else-if="v3Store.charId && v3Store.characterName" class="sheet-empty">
    <h2>This save needs repair</h2>
    <p>
      "{{ v3Store.characterName }}" loaded, but its class/race references are
      missing from the save. Open it in the builder, re-pick the class and
      race (your powers, feats, and other choices are still there), and save.
    </p>
    <router-link to="/builder/class" class="btn-primary">Repair in Builder</router-link>
  </div>

  <!-- Empty state -->
  <div v-else class="sheet-empty">
    <h2>No Character</h2>
    <p>Create or load a character in the builder first.</p>
    <div class="sheet-empty-actions">
      <router-link to="/builder" class="btn btn--primary">Open the Builder</router-link>
      <router-link to="/characters" class="btn btn--secondary">My Characters</router-link>
    </div>
  </div>
</template>

<style scoped>
.sheet-page { max-width: 1100px; margin: 0 auto; }

/* Session mode bar */
.session-mode-bar {
  margin-bottom: var(--space-4);
  max-width: 480px;
}

/* Situational attack modifier toggles */
.situational-bar {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px;
  margin-top: var(--space-2); padding: 6px 10px;
  background: var(--bg-secondary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
}
.situational-label {
  font-size: var(--text-3xs); font-weight: 700; color: var(--text-muted);
  text-transform: uppercase; letter-spacing: 0.05em;
}
.sit-chip {
  font-size: var(--text-xs); padding: 2px 8px; border-radius: var(--border-radius-md);
  border: 1px solid var(--border-primary); color: var(--text-secondary);
  background: transparent; cursor: pointer; transition: all 0.15s;
}
.sit-chip:hover { background: var(--bg-hover); }
.sit-chip.active { border-color: var(--accent-gold); color: var(--accent-gold); background: rgba(196,163,90,0.12); }
.sit-total { font-size: var(--text-xs); font-weight: 700; color: var(--accent-gold); margin-left: auto; }

/* Stat tiles are now breakdown triggers end to end — StatBreakdown.vue
   carries the popover; the tile keeps its own look. A tile's sub-line is a
   second, separate trigger, so the block one must not claim the whole height. */
.stat-box :deep(.sb-trigger--block) { gap: 2px; height: auto; }
.stat-box :deep(.sb-trigger:not(.sb-trigger--block)) { justify-content: center; }

/* Session defense adjustments + conditional reminders */
.def-box--adjusted .def-val { color: var(--accent-gold); }
.def-adjust-note { font-size: var(--text-xs); color: var(--accent-gold); margin-top: 4px; }
/* 0.8.351 (F-MISC): the standing misc number on the defences (play mode). */
.def-misc { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; font-size: var(--text-xs); margin-top: 4px; color: var(--text-secondary); }
.def-misc-val { font-weight: 700; color: var(--accent-gold); }
.def-misc-btn { padding: 2px 8px; border-radius: var(--border-radius); border: 1px solid var(--border-primary); background: none; color: inherit; cursor: pointer; font-size: inherit; }
@media (pointer: coarse) { .def-misc-btn { padding: 6px 10px; } }
.sit-misc { color: var(--text-secondary); }
.sit-misc-note { font-size: var(--text-xs); color: var(--accent-gold); }
.def-conditionals { margin-top: var(--space-2); display: flex; flex-direction: column; gap: 2px; }
.def-conditional-row {
  display: flex; justify-content: space-between; gap: var(--space-2);
  font-size: var(--text-xs); color: var(--text-secondary);
  padding: 2px 8px; background: var(--bg-secondary);
  border-left: 2px solid var(--border-primary); border-radius: var(--border-radius-sm);
}
/* NO white-space:nowrap here: an unwrappable source ("Bonemail Armor +
   Healer's Armor +6") inflates the grid track's min-content width and drags
   the ENTIRE single-column mobile sheet wider than the viewport — every
   section clipped at the right edge (a user's 0.7.001 screenshots). */
.def-conditional-src { color: var(--text-muted); text-align: right; flex-shrink: 0; max-width: 45%; }
.resist-type--vuln { color: var(--power-encounter); }
.resist-empty { font-size: var(--text-xs); color: var(--text-muted); font-style: italic; }

/* Custom power-card arrangement */
.arrange-bar {
  display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap;
  padding: 6px 10px; margin-bottom: var(--space-2);
  background: var(--bg-secondary); border: 1px dashed var(--accent-gold);
  border-radius: var(--border-radius);
}
.arrange-input {
  padding: 3px 8px; font-size: var(--text-xs);
  background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-primary); width: 160px;
}
.arrange-btn {
  font-size: var(--text-xs); padding: 2px 8px; border-radius: var(--border-radius-sm);
  border: 1px solid var(--border-primary); color: var(--text-secondary);
  background: transparent; cursor: pointer;
}
.arrange-btn:hover:not(:disabled) { background: var(--bg-hover); color: var(--text-primary); }
.arrange-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.arrange-hint { font-size: var(--text-xs); color: var(--text-muted); }
.arrange-remove {
  margin-left: 6px; border: none; background: none; color: var(--text-muted);
  font-size: var(--text-sm); cursor: pointer;
}
.arrange-remove:hover { color: var(--power-encounter); }
.arrange-row {
  display: flex; align-items: center; gap: 6px;
  padding: 3px 8px; margin-bottom: 2px;
  background: rgba(196,163,90,0.06); border: 1px dashed var(--border-primary);
  border-radius: var(--border-radius-sm); font-size: var(--text-xs);
}
.arrange-name { flex: 1; color: var(--text-secondary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.arrange-select {
  font-size: var(--text-xs); padding: 2px 4px;
  background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-primary); max-width: 140px;
}
.power-group-title--custom { color: var(--accent-gold); }
.arranged-card { display: flex; flex-direction: column; }

/* Session mode item list */
.equip-list--session {
  display: flex; flex-direction: column; gap: var(--space-2);
}

/* Header band */
.sheet-header {
  display: flex; justify-content: space-between; align-items: flex-start;
  /* wrap + gap: on narrow screens the Cards/Edit links drop to their own
     line instead of being pushed past the right edge (Firefox
     mobile — Firefox honors the flex-item intrinsic minimum strictly). */
  flex-wrap: wrap; gap: var(--space-2);
  padding: var(--space-4); margin-bottom: var(--space-4);
  background: var(--bg-secondary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
}
/* The identity block must be allowed to shrink below its intrinsic width —
   without min-width:0 a long display-font name refuses to compress and
   shoves the header actions off-screen. */
.sh-identity { flex: 1 1 240px; min-width: 0; }
.sh-name { overflow-wrap: break-word; }
.sh-portraits { display: flex; gap: var(--space-2); align-items: center; flex-shrink: 0; }

.sh-portrait-wrap {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 2px;
}
.sh-portrait-btn {
  position: relative;
  padding: 0;
  border: none;
  background: none;
  cursor: pointer;
  line-height: 0;
}
.sh-portrait-btn:disabled { cursor: default; }
.sh-portrait-img {
  width: 64px;
  height: 64px;
  object-fit: cover;
  border: 2px solid var(--accent-gold);
}
.sh-portrait--circle, .sh-portrait--circle .sh-portrait-img { border-radius: 50%; }
.sh-portrait--square, .sh-portrait--square .sh-portrait-img { border-radius: var(--border-radius-md); }
.sh-portrait-shape {
  padding: 1px 6px;
  border: none;
  background: none;
  color: var(--text-muted);
  font-size: var(--text-3xs);
  line-height: 1.5;
  white-space: nowrap;
  cursor: pointer;
  border-radius: var(--border-radius-sm);
}
.sh-portrait-shape:hover { color: var(--accent-gold); background: var(--bg-hover); }
.sh-portrait-pencil {
  position: absolute;
  right: -2px;
  bottom: -2px;
  width: 20px;
  height: 20px;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: var(--text-2xs);
  line-height: 1;
  border-radius: 50%;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  color: var(--text-secondary);
  opacity: 0;
  transition: opacity 0.15s;
}
.sh-portrait-btn:hover .sh-portrait-pencil,
.sh-portrait-btn:focus-visible .sh-portrait-pencil { opacity: 1; }

.sh-portrait-add {
  width: 32px;
  height: 32px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  border: 1.5px dashed var(--border-primary);
  background: none;
  color: var(--text-muted);
  font-size: var(--text-lg);
  line-height: 1;
  cursor: pointer;
  transition: all 0.15s;
}
.sh-portrait-add:hover {
  border-color: var(--accent-gold);
  color: var(--accent-gold);
}
.sh-name { font-size: var(--text-2xl); font-weight: 700; margin-bottom: 2px; }
.sh-subtitle { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; font-size: var(--text-sm); color: var(--text-secondary); margin-bottom: 4px; }
.sh-details { display: flex; flex-wrap: wrap; gap: var(--space-3); font-size: var(--text-xs); color: var(--text-muted); }
.sh-alignment { color: var(--accent-gold); font-weight: 500; }
.sh-theme-desc { font-size: var(--text-xs); color: var(--text-muted); margin-top: 2px; font-style: italic; }
.sh-bg-benefit { font-size: var(--text-xs); color: var(--text-secondary); margin-top: 2px; }
.edit-link { color: var(--text-muted); font-size: var(--text-sm); text-decoration: none; flex-shrink: 0; }
.edit-link:hover { color: var(--accent-blue); }
.support-essentials { background: rgba(91,141,217,0.12); color: var(--accent-blue); }
.support-partial { background: rgba(196,163,90,0.12); color: var(--accent-gold); }

/* Main grid — minmax(0,…) tracks: a bare 1fr's minimum is min-content, so
   any unwrappable child (long composite gear names, wide tables) silently
   widens the track past the viewport. minmax(0,1fr) pins the floor. */
.sheet-grid { display: grid; grid-template-columns: 300px minmax(0, 1fr); gap: var(--space-4); }
.sheet-grid > * { min-width: 0; }

/* Tablet: narrower stats column */
@media (min-width: 768px) and (max-width: 1023px) {
  .sheet-grid {
    grid-template-columns: 240px minmax(0, 1fr);
    gap: var(--space-3);
  }

  .ability-grid {
    gap: 4px;
  }

  .defense-grid {
    gap: 4px;
  }
}

/* Mobile: single column */
@media (max-width: 767px) {
  .sheet-grid { grid-template-columns: minmax(0, 1fr); }

  .ability-grid {
    grid-template-columns: repeat(2, 1fr);
  }

  .power-group-title {
    min-height: 44px;
    padding: var(--space-2);
  }
}

/* Sections */
.sheet-section { margin-bottom: var(--space-4); }
.notes-section { margin-top: var(--space-3); }
.notes-saving { font-size: var(--text-xs); color: var(--text-muted); font-weight: 400; margin-left: var(--space-2); }
.notes-area {
  width: 100%;
  min-height: 120px;
  resize: vertical;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  padding: var(--space-2) var(--space-3);
  font-size: var(--text-sm);
  line-height: 1.5;
}
.notes-area:focus { border-color: var(--accent-gold); outline: none; }

.section-title {
  font-size: var(--text-2xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em;
  color: var(--text-muted); margin-bottom: var(--space-2);
  padding-bottom: var(--space-1); border-bottom: 1px solid var(--border-subtle);
  display: flex; align-items: center; gap: var(--space-2);
}
.slot-info { font-size: var(--text-3xs); color: var(--text-muted); font-weight: 500; padding: 0 4px; background: var(--bg-surface); border-radius: var(--border-radius-sm); }
/* Jump target clears the sticky mobile jump bar. */
.power-group-anchor { scroll-margin-top: 70px; }
.gold-total { color: var(--accent-gold); margin-left: auto; font-size: var(--text-3xs); }

.stat-val--reduced { color: var(--power-encounter, #d95b5b); }

.cond-badge {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em;
  padding: 1px 6px; border-radius: var(--border-radius-md); margin-left: 4px;
  border: 1px solid var(--power-encounter, #d95b5b);
  color: var(--power-encounter, #d95b5b);
  background: rgba(217,91,91,0.08);
  cursor: help;
}

/* Computed-values toggle (book text ⇄ my numbers) */
.computed-toggle {
  margin-left: auto;
  font-size: var(--text-3xs);
  font-weight: 600;
  text-transform: none;
  letter-spacing: 0;
  padding: 3px 10px;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  background: none;
  color: var(--text-secondary);
  cursor: pointer;
  min-height: 24px;
}
.computed-toggle:hover { background: var(--bg-hover); color: var(--text-primary); }
.computed-toggle.active {
  border-color: var(--accent-gold);
  color: var(--accent-gold);
  background: rgba(196, 163, 90, 0.08);
}
/* Phones: the powers header (title + usage counts + toggle) overflows a
   390px row — wrap onto a second line instead of pushing offscreen. */
@media (max-width: 767px) {
  .section-title { flex-wrap: wrap; row-gap: 4px; }
  .computed-toggle { margin-left: 0; flex-basis: 100%; width: fit-content; min-height: 32px; }
}

/* Abilities */
.ability-grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.ability-block {
  display: flex; flex-direction: column; align-items: center;
  padding: var(--space-2); background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
}
.ab-label { font-size: var(--text-3xs); font-weight: 600; color: var(--text-muted); }
.ab-mod { font-size: var(--text-xl); font-weight: 700; color: var(--text-primary); }
.ab-score { font-size: var(--text-xs); color: var(--text-secondary); }

/* Combat stats */
.stat-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; margin-bottom: var(--space-2); }
.stat-box {
  display: flex; flex-direction: column; align-items: center;
  padding: var(--space-2); background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
}
.stat-box--lg { grid-column: span 2; }
.stat-label { font-size: var(--text-3xs); font-weight: 600; color: var(--text-muted); text-transform: uppercase; }
.stat-val { font-size: var(--text-xl); font-weight: 700; color: var(--text-primary); }
.stat-sub { font-size: var(--text-3xs); color: var(--text-muted); }

/* Defenses */
.defense-grid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-bottom: var(--space-2); }
.def-box {
  display: flex; flex-direction: column; align-items: center;
  padding: var(--space-2); background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
}
.def-label { font-size: var(--text-3xs); font-weight: 600; color: var(--text-muted); }
.def-val { font-size: var(--text-lg); font-weight: 700; color: var(--text-primary); }
.def-box--tappable { cursor: pointer; }
.def-box--tappable:hover { border-color: rgba(196,163,90,0.5); }
.def-box :deep(.sb-trigger--block) { gap: 2px; }
.def-box :deep(.sb-trigger[aria-expanded="true"]) { color: var(--accent-gold); }
.armor-note { font-size: var(--text-3xs); color: var(--text-muted); display: flex; align-items: center; gap: var(--space-1); }

/* Senses */
.sense-row { display: flex; gap: var(--space-4); font-size: var(--text-sm); color: var(--text-secondary); }

/* Skills */
.skill-list { font-size: var(--text-sm); }
.skill-row {
  display: grid; grid-template-columns: 16px 1fr 30px 36px;
  gap: var(--space-1); align-items: center;
  padding: 2px 0; border-bottom: 1px solid var(--border-subtle);
}
.skill-row.trained { color: var(--text-primary); }
.skill-row:not(.trained) { color: var(--text-muted); }
.skill-trained { font-size: var(--text-3xs); text-align: center; }
.skill-row.trained .skill-trained { color: var(--power-at-will); }
.skill-name { font-weight: 500; }
.skill-ability { font-size: var(--text-3xs); color: var(--text-muted); text-align: center; }
.skill-total { font-weight: 600; text-align: right; font-variant-numeric: tabular-nums; }

/* Powers */
.power-group-title {
  font-size: var(--text-xs); font-weight: 600; margin: var(--space-2) 0 var(--space-1);
  padding: 4px var(--space-2); border-radius: var(--border-radius-sm);
  cursor: pointer; user-select: none; display: flex; align-items: center; gap: var(--space-1);
}
.power-group-title:hover { filter: brightness(1.2); }
.power-group-arrow { font-size: var(--text-3xs); width: 12px; text-align: center; }
.power-group-count { font-size: var(--text-3xs); opacity: 0.6; margin-left: auto; }
.power--atwill { background: rgba(91,189,114,0.08); color: var(--power-at-will); }
.power--encounter { background: rgba(217,91,91,0.08); color: var(--power-encounter); }
.power--daily { background: color-mix(in srgb, var(--power-daily) 10%, transparent); color: var(--power-daily); }
.power-group-title.power--atwill   { border-top: 2px solid var(--power-at-will); }
.power-group-title.power--encounter { border-top: 2px solid var(--power-encounter); }
.power-group-title.power--daily     { border-top: 2px solid var(--power-daily); }

.power-list { display: flex; flex-direction: column; gap: var(--space-3); margin-bottom: var(--space-2); }
.power-card {
  display: flex; flex-direction: column; gap: 2px;
  padding: var(--space-2) var(--space-3); background: var(--bg-surface);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
  text-decoration: none; color: inherit; border-left: 3px solid transparent;
}
.power-card.power--atwill { border-left-color: var(--power-at-will); }
.power-card.power--encounter { border-left-color: var(--power-encounter); }
.power-card.power--daily { border-left-color: var(--power-daily); }
.power-card:hover { background: var(--bg-hover); }

.pc-header { display: flex; align-items: baseline; gap: var(--space-2); }
.pc-name { font-weight: 600; font-size: var(--text-sm); }
.pc-level { font-size: var(--text-xs); color: var(--text-muted); }
.pc-meta { display: flex; gap: 3px; flex-wrap: wrap; }

/* Resistances */
.resist-list { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.resist-item {
  display: flex; gap: var(--space-1); align-items: baseline;
  padding: 2px 8px; background: rgba(217,91,91,0.08); border: 1px solid rgba(217,91,91,0.2);
  border-radius: var(--border-radius-sm); font-size: var(--text-sm);
}
.resist-type { color: var(--text-secondary); font-weight: 500; }
.resist-val { color: var(--accent-red); font-weight: 700; }

/* Feats */
.feat-list { display: flex; flex-wrap: wrap; gap: var(--space-1); }
.feat-card-list { display: flex; flex-direction: column; gap: var(--space-2); }
.feat-card-wrap { cursor: pointer; }
.feat-card-wrap:hover { opacity: 0.9; }
.equip-card-list { display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2); }

/* Rituals */
.ritual-list { display: flex; flex-direction: column; gap: 3px; }
.ritual-row {
  text-align: left; padding: 4px 10px; cursor: pointer;
  background: var(--bg-secondary); border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm); color: var(--text-primary); font-size: var(--text-sm);
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
}
.ritual-row:hover { border-color: var(--accent-gold); }
.ritual-name { font-weight: 600; }
.ritual-tag {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.03em;
  padding: 0 5px; border-radius: var(--border-radius-md); background: rgba(155,109,217,0.15);
  border: 1px solid rgba(155,109,217,0.4); color: var(--tier-epic, #9b6dd9);
}
.ritual-tag--muted { background: none; border-color: var(--border-subtle); color: var(--text-muted); font-weight: 500; text-transform: none; }
.ritual-tag--granted { background: rgba(91,141,217,0.12); border-color: rgba(91,141,217,0.4); color: var(--accent-blue); }
.companion-hp {
  float: right; font-size: var(--text-xs); color: var(--power-at-will);
  font-weight: 700;
}

/* Loadout weapon properties: a second, wrapping line under the weapon's name */
.loadout-main { display: flex; flex-direction: column; align-items: flex-start; min-width: 0; }
.loadout-props {
  font-size: var(--text-xs); color: var(--text-muted);
  overflow-wrap: anywhere;
}

/* Active item sets */
.item-sets { display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-2); }
.item-set {
  padding: 6px 10px; background: var(--bg-secondary);
  border-left: 2px solid var(--accent-gold); border-radius: var(--border-radius-sm);
}
.item-set-head { display: flex; justify-content: space-between; gap: var(--space-2); }
.item-set-name { font-weight: 700; font-size: var(--text-sm); color: var(--accent-gold); }
.item-set-pieces { font-size: var(--text-xs); color: var(--text-muted); }
.item-set-benefit { font-size: var(--text-xs); color: var(--text-secondary); padding-top: 2px; }
.item-set-benefit--inactive { color: var(--text-muted); }

/* Item Property effects */
.item-effects {
  margin-top: var(--space-2); padding: var(--space-2);
  border: 1px solid var(--border-subtle); border-radius: var(--border-radius); background: var(--bg-primary);
}
.item-effects-head {
  font-size: var(--text-xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.04em; color: var(--text-muted); margin-bottom: 4px;
}
.item-effect-group { display: flex; flex-direction: column; gap: 2px; padding: 2px 0; }
.item-effect-name { font-size: var(--text-xs); font-weight: 600; color: var(--text-secondary); }
.item-effect-notes { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 4px; }
.item-effect-note {
  font-size: var(--text-3xs); color: var(--accent-purple, #9b6dd9);
  border: 1px dashed rgba(155,109,217,0.4); border-radius: var(--border-radius-md); padding: 0 6px;
}

.equip-card-wrap { display: flex; align-items: center; gap: var(--space-2); }
.equip-card-clickable { flex: 1; min-width: 0; cursor: pointer; }
.equip-card-clickable:hover { opacity: 0.9; }
/* Reset button to look like a link/chip for entry items */
.entry-btn {
  background: none; border: none; font: inherit; cursor: pointer;
  text-align: left; color: inherit; padding: 0;
}
.entry-btn:disabled { cursor: default; opacity: 0.6; }

.feat-item {
  display: flex; align-items: center; gap: 4px;
  padding: 2px 8px; background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); font-size: var(--text-sm); color: var(--text-primary);
  text-decoration: none;
}
.feat-item:hover { background: var(--bg-hover); }
.feat-granted { border-color: rgba(196,163,90,0.3); background: rgba(196,163,90,0.06); }
.feat-granted-tag { font-size: var(--text-3xs); color: var(--accent-gold); font-weight: 600; }
.slot-info--granted { color: var(--accent-gold); }

/* Unspent-slot warning: the ONE place the sheet says "you're not done" —
 * it has to look like a warning, not a caption (UX audit 2026-08-22). */
.slot-warning {
  font-size: var(--text-3xs);
  font-weight: 700;
  color: #e8a33d;
  background: rgba(232, 163, 61, 0.12);
  border: 1px solid rgba(232, 163, 61, 0.45);
  border-radius: var(--border-radius-sm);
  padding: 1px 7px;
  text-decoration: none;
}
.slot-warning:hover { background: rgba(232, 163, 61, 0.22); }

/* Features */
.feature-list { display: flex; flex-direction: column; gap: 2px; }
.feature-snippet {
  display: block;
  font-size: var(--text-2xs);
  color: var(--text-muted, #999);
  margin-top: 2px;
  line-height: 1.35;
  text-align: left;
}
.feature-item {
  display: flex; align-items: center; gap: var(--space-2);
  padding: 3px var(--space-2); font-size: var(--text-sm);
  color: var(--text-primary); text-decoration: none;
  border-bottom: 1px solid var(--border-subtle);
}
.feature-item:hover { background: var(--bg-hover); }
.feature-detail { font-size: var(--text-3xs); color: var(--text-muted); }

/* Equipment loadout */
.loadout {
  display: flex; flex-direction: column; gap: 1px;
  background: var(--bg-surface); border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius-sm); padding: var(--space-2);
  margin-bottom: var(--space-2);
}
.loadout-row {
  display: grid; grid-template-columns: 58px minmax(0, 1fr) auto;
  align-items: center; gap: var(--space-2); padding: 2px 0;
  border-bottom: 1px solid var(--border-subtle);
}
.loadout-row:last-child { border-bottom: none; }
.loadout-label { font-size: var(--text-3xs); font-weight: 600; color: var(--text-muted); }
.loadout-name { font-size: var(--text-xs); color: var(--text-primary); }
.loadout-name:hover { color: var(--accent-blue); }
.loadout-empty { font-size: var(--text-xs); color: var(--text-muted); font-style: italic; grid-column: span 2; }
.unequip-btn { padding: 0 5px; background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: var(--text-sm); line-height: 1; }
.unequip-btn:hover { color: var(--accent-red); }

/* Equipment inventory */
.equip-list { display: flex; flex-direction: column; gap: 2px; }
.equip-item {
  display: flex; align-items: center; gap: var(--space-2);
  padding: 3px var(--space-2); font-size: var(--text-sm);
  border-bottom: 1px solid var(--border-subtle);
}
.equip-name { flex: 1; color: var(--text-primary); text-decoration: none; }
.equip-name:hover { color: var(--accent-blue); }
.equip-actions { display: flex; gap: 2px; flex-shrink: 0; }
.equip-action-btn {
  padding: 1px 5px; font-size: var(--text-3xs); background: var(--bg-active);
  border: 1px solid var(--border-primary); border-radius: 2px;
  color: var(--text-muted); cursor: pointer;
}
.equip-action-btn:hover { border-color: var(--accent-blue); color: var(--text-primary); }
.equip-action-btn--active { background: rgba(91,141,217,0.12); border-color: var(--accent-blue); color: var(--accent-blue); }
.equip-action-btn--danger:hover { border-color: var(--accent-red); color: var(--accent-red); }
.equip-cost { font-size: var(--text-3xs); color: var(--accent-gold); }
.equip-prof-warn { color: var(--accent-red); font-size: var(--text-xs); cursor: help; }
.equip-warn { opacity: 0.7; }

/* Proficiencies */
.prof-group { font-size: var(--text-xs); color: var(--text-secondary); margin-bottom: 4px; }
.prof-label { font-weight: 600; color: var(--text-muted); }

/* Character Log */
.char-log-section { margin-top: var(--space-4); }
.char-log {
  display: flex; flex-direction: column; gap: 2px;
}
.log-entry {
  display: flex; gap: var(--space-3); align-items: baseline;
  padding: var(--space-1) var(--space-2);
  font-size: var(--text-xs);
  border-left: 2px solid var(--border-subtle);
}
.log-date {
  flex-shrink: 0; color: var(--text-muted); font-size: var(--text-3xs); min-width: 80px;
}
.log-text { color: var(--text-secondary); }

/* Empty */
.empty-note { font-size: var(--text-xs); color: var(--text-muted); font-style: italic; padding: var(--space-2) 0; }
/* Sheet nav (SHT-1): section tabs at every width; Play + stat jump links
   join on phones only. Sticky inside whichever container scrolls the
   sheet (.sheet-main on desktop, the page on phones). */
.sheet-jumpbar-wrap {
  position: sticky;
  top: 0;
  z-index: 20;
}
.jumpbar-fade {
  position: absolute;
  top: 0;
  bottom: 1px;
  right: 0;
  width: 28px;
  pointer-events: none;
  background: linear-gradient(270deg, var(--bg-primary), transparent);
}
.sheet-jumpbar {
  display: flex;
  gap: var(--space-1);
  background: var(--bg-primary);
  padding: 6px 2px;
  overflow-x: auto;
  scrollbar-width: none;
  border-bottom: 1px solid var(--border-subtle);
}
.sheet-jumpbar::-webkit-scrollbar { display: none; }
.jump-link {
  flex-shrink: 0;
  padding: 5px 12px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: 999px;
  color: var(--text-secondary);
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.jump-link:hover { color: var(--text-primary); border-color: var(--accent-gold); }
.jump-link:active { color: var(--accent-gold); border-color: var(--accent-gold); }
/* The selected tab is ILLUMINATED (a user's word) — gold, unmistakable. */
.jump-link--tab.active {
  color: var(--accent-gold);
  border-color: var(--accent-gold);
  background: color-mix(in srgb, var(--accent-gold) 14%, transparent);
  font-weight: 700;
}
.jump-divider {
  flex-shrink: 0;
  width: 1px;
  margin: 2px 4px;
  background: var(--border-primary);
}
/* Jump targets land below the sticky bar, not underneath it. */
.sheet-section { scroll-margin-top: 44px; }
@media (min-width: 768px) {
  .jump-mobile-only { display: none; }
}
@media (max-width: 767px) {
  .sheet-jumpbar { margin: 0 calc(-1 * var(--space-1)); }
  .jump-link--play {
    border-color: color-mix(in srgb, var(--accent-gold) 55%, transparent);
    color: var(--accent-gold);
    font-weight: 700;
  }
  .jump-link--play-on {
    background: color-mix(in srgb, var(--accent-gold) 18%, transparent);
  }
}

/* Power filter bar (SHT-1): usage + action-type single-select pills. */
.power-filter-bar {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  padding: 6px 10px;
  margin-bottom: var(--space-2);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
}
.pf-pill {
  font-size: var(--text-xs);
  padding: 3px 10px;
  min-height: 26px;
  border: 1px solid var(--border-primary);
  border-radius: 999px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.12s;
}
.pf-pill:hover { background: var(--bg-hover); color: var(--text-primary); }
.pf-pill.active {
  border-color: var(--accent-gold);
  color: var(--accent-gold);
  background: rgba(196, 163, 90, 0.14);
  font-weight: 700;
}
.pf-count { opacity: 0.65; font-size: var(--text-3xs); }
.pf-divider {
  width: 1px;
  align-self: stretch;
  margin: 2px 6px;
  background: var(--border-primary);
}
.pf-clear {
  border: none;
  background: none;
  padding: 0;
  color: var(--accent-gold);
  font-size: inherit;
  font-style: normal;
  text-decoration: underline;
  cursor: pointer;
}
@media (max-width: 767px) {
  .pf-pill { min-height: 34px; }
}

.sheet-empty { text-align: center; padding: var(--space-8); color: var(--text-muted); }
.sheet-empty h2 { font-size: var(--text-xl); margin-bottom: var(--space-2); color: var(--text-secondary); }
.sheet-empty-actions {
  display: flex;
  justify-content: center;
  gap: var(--space-2);
  margin-top: var(--space-4);
}
/* 0.8.353 (O-ITEMS2 — lIaMPYTE): the item daily allowance line and the plain sheet's item used toggle. */
.item-dailies-line { margin: 2px 0 6px; font-size: var(--text-sm); color: var(--text-muted, #8b90a0); }
.item-dailies-line--spent { color: var(--accent-amber); }
.item-use-toggle {
  margin-top: 4px; padding: 2px 10px; font-size: var(--text-xs); border-radius: var(--border-radius-sm); cursor: pointer;
  border: 1px solid var(--accent-gold, #c4a35a); background: transparent; color: var(--accent-gold, #c4a35a);
}
.item-use-toggle--used { color: var(--text-muted, #8b90a0); border-color: var(--border-color, #444); text-decoration: line-through; }
.bio-empty { color: var(--text-muted); font-size: var(--text-sm); }
.sheet-section :deep(.sbio-title) {
  font-size: var(--text-2xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em;
  color: var(--text-muted); padding-bottom: var(--space-1); border-bottom: 1px solid var(--border-subtle);
}
</style>
