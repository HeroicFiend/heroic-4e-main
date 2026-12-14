<script setup lang="ts">
/**
 * Builder V3 — Data-driven character builder.
 *
 * Desktop layout:
 * - Left: Character summary panel
 * - Center: Step tabs (top) + content (middle) + action bar (bottom)
 * - Right: Detail panel (read-only, shows clicked item's full info)
 */
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue';
import { useRoute, useRouter, onBeforeRouteLeave } from 'vue-router';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { useGiftInbox, acceptedLine } from '../composables/useGiftInbox.js';
import { isCoinGift, type AnyGift } from '../utils/coinAwards.js';
import type { FirestoreCampaignGift } from '@heroic4e/shared';
import { useAuthStore } from '../stores/auth.js';
import { listCharacters, logAnalyticsEvent, type FirestoreCharacter } from '../firebase.js';
import { useBuilderHomebrew } from '../composables/useBuilderHomebrew.js';
import { useToast } from '../composables/useToast.js';
import { usePendingSelections } from '../composables/usePendingSelections.js';
import { useConfirmDialog, promptDialog } from '../composables/useConfirmDialog.js';
import BuilderSummary from '../components/builder/BuilderSummary.vue';
import EntryDetailDrawer from '../components/builder/EntryDetailDrawer.vue';
import CustomizePanel from '../components/builder/CustomizePanel.vue';
import RaceStep from '../components/builder/steps/RaceStep.vue';
import ClassStep from '../components/builder/steps/ClassStep.vue';
import AbilitiesStep from '../components/builder/steps/AbilitiesStep.vue';
import SkillsStep from '../components/builder/steps/SkillsStep.vue';
import PowersStep from '../components/builder/steps/PowersStep.vue';
import FeatsStep from '../components/builder/steps/FeatsStep.vue';
import EquipmentStep from '../components/builder/steps/EquipmentStep.vue';
import RitualsStep from '../components/builder/steps/RitualsStep.vue';
import DetailsStep from '../components/builder/steps/DetailsStep.vue';
import ParagonStep from '../components/builder/steps/ParagonStep.vue';
import EpicStep from '../components/builder/steps/EpicStep.vue';
import { ALL_SKILLS } from '@heroic4e/shared/rules/constants.js';
import { openSkillPicks } from '../utils/featSkillPicks.js';
import { emptySaveRefusal, retryAction } from '../utils/builderSaveGuard.js';
import { useCampaignSourceRules } from '../composables/useCampaignSourceRules.js';

const route = useRoute();
const router = useRouter();
const store = useBuilderV3Store();
// 0.8.365: the source rules of the campaigns this character is linked to (allowed books, allow/ban entries).
useCampaignSourceRules();
const auth = useAuthStore();
// (RitualsStep imported with the other steps below)

// Step definitions
const steps = [
  { id: 'class', label: 'Class', icon: '⚔', component: ClassStep, minLevel: 1 },
  { id: 'race', label: 'Race', icon: '🛡', component: RaceStep, minLevel: 1 },
  { id: 'abilities', label: 'Abilities', icon: '💪', component: AbilitiesStep, minLevel: 1 },
  { id: 'skills', label: 'Skills', icon: '🎯', component: SkillsStep, minLevel: 1 },
  { id: 'powers', label: 'Powers', icon: '✨', component: PowersStep, minLevel: 1 },
  { id: 'feats', label: 'Feats', icon: '📜', component: FeatsStep, minLevel: 1 },
  { id: 'equipment', label: 'Gear', icon: '🎒', component: EquipmentStep, minLevel: 1 },
  // Rituals appears only for characters that can plausibly use it — see
  // ritualCapable below (Ritual Casting / Alchemist / Martial Practice, or
  // rituals already acquired via import/free-edit).
  { id: 'rituals', label: 'Rituals', icon: '📖', component: RitualsStep, minLevel: 1, conditional: 'rituals' as const },
  { id: 'paragon', label: 'Paragon', icon: '🌟', component: ParagonStep, minLevel: 11 },
  { id: 'epic', label: 'Epic', icon: '👑', component: EpicStep, minLevel: 21 },
  { id: 'details', label: 'Details', icon: '📋', component: DetailsStep, minLevel: 1 },
];

/** One-line guidance per step — shown in the step header. */
const STEP_HINTS: Record<string, string> = {
  class: 'Your class defines your role, power source, and hit points.',
  race: 'Your race grants ability bonuses, traits, and usually a racial power.',
  abilities: 'Set your six ability scores — racial bonuses apply on top.',
  skills: 'Train skills from your class list. Trained skills get +5.',
  powers: 'Fill your power slots — the heart of a 4e character.',
  feats: 'Pick feats you qualify for. Prerequisites are checked as you build.',
  equipment: 'Spend your starting gold on armor, weapons, and gear.',
  rituals: 'Your ritual book — rituals, alchemical formulas, and practices.',
  paragon: 'Choose the paragon path that defines levels 11–20.',
  epic: 'Choose the epic destiny that carries you to level 30.',
  details: 'Name, alignment, faith, and story — who this character is.',
};

/** Step completion for the tab checkmarks — "the picks this step exists
 *  for have been made". Advisory only, never blocks navigation.
 *  UX audit 2026-08-22: the ✓ appeared the instant a class/race was
 *  CLICKED, while its required sub-choices (Fighter Talent, subrace,
 *  Choose Ability) sat unanswered — all-green tabs on an unfinished
 *  build. Steps now stay unchecked while they own required pending
 *  selections (same classifier the summary's pending panel uses), and
 *  Skills requires ALL trained-skill slots filled, not just one. */
const { pendingCountForStep } = usePendingSelections();

// 0.8.362 (H7cvmyZ4): a feat's skill pick answered on the Feats step is made (utils/featSkillPicks, as SkillsStep).
const openSkills = computed(() => openSkillPicks(
  (store.pendingSelections as Array<{ selectionType: string; sourceEntryId: string; category?: string; count?: number }>)
    .filter(s => s.selectionType === 'Skill Training').map(s => ({ ...s, count: s.count || 1 })),
  store.resolvedChoices as Record<string, unknown>, id => store.nameMap[id]));
const totalSkillChoices = computed(() => openSkills.value.total);

// Same pick-counting rule as SkillsStep: canonical skill names only, and
// never the auto-granted ones — imports can list the auto skill and even
// house-content phantom names (a user's 6/5 counter), which made this tab
// tick green early.
const pickedSkillCount = computed(() => {
  const auto = new Set<string>();
  for (const id of store.grantedIds) {
    if (id.startsWith('ID_INTERNAL_SKILL_TRAINING_')) {
      const n = store.nameMap[id];
      if (n) auto.add(n);
    }
  }
  for (const n of openSkills.value.answeredSkills) auto.add(n);
  return store.trainedSkillNames.filter(n =>
    (ALL_SKILLS as readonly string[]).includes(n) && !auto.has(n)).length;
});

function stepDone(id: string): boolean {
  const noPending = pendingCountForStep.value(id) === 0;
  switch (id) {
    case 'class': return !!store.classInternalId && noPending;
    case 'race': return !!store.raceInternalId && noPending;
    // 0.8.340 (qFlrY4TbVBx8RN0VsLNN): an unmade level-up ability increase keeps the tab yellow.
    case 'abilities': return Object.values(store.baseAbilities).some(v => v !== 10 && v !== 8) && noPending;
    case 'skills': return pickedSkillCount.value > 0
      && pickedSkillCount.value >= totalSkillChoices.value;
    case 'powers': {
      const slots = store.powerSlots.length;
      return slots > 0 && Object.keys(store.selectedPowerMap).length >= slots;
    }
    case 'feats': return store.featSlotCount > 0
      && store.selectedFeatList.length >= store.featSlotCount && noPending;
    case 'equipment': return store.selectedEquipmentList.length > 0;
    case 'rituals': return store.acquiredRituals.length > 0;
    case 'paragon': return !!store.paragonPathInternalId && noPending;
    case 'epic': return !!store.epicDestinyInternalId && noPending;
    case 'details': return !!store.characterName && noPending;
    default: return false;
  }
}

const ritualCapable = computed(() => {
  if (store.acquiredRituals.length > 0) return true;
  const names = [...store.grantedNames, ...store.selectedFeatList.map(f => f.name)];
  return names.some(n =>
    /ritual cast|ritual caster/i.test(n) || /^alchemist$/i.test(n) || /practiced study|martial practice/i.test(n));
});

const activeStepId = ref('class');
const detailCollapsed = ref(false);
// Immersive picking (Powers step's card picker): the step header, action
// bar, and detail pane all yield the space — the full power cards ARE the
// information (the maintainer, 2026-07-24).
const immersiveMode = ref(false);

const activeStep = computed(() =>
  steps.find(s => s.id === activeStepId.value) || steps[0]
);

const visibleSteps = computed(() =>
  steps.filter(s => s.minLevel <= store.level
    && (s.conditional !== 'rituals' || ritualCapable.value))
);

// "Is my character done?" — the top confusion in feedback wording. A
// compact checklist chip on the action bar lists what's left; tapping an
// item jumps to that step. Same advisory semantics as the tab checkmarks.
const remainingWork = computed(() => {
  const out: Array<{ step: string; label: string }> = [];
  for (const s of visibleSteps.value) {
    if (stepDone(s.id)) continue;
    let label = s.label;
    if (s.id === 'powers') {
      const remaining = store.powerSlots.length - Object.keys(store.selectedPowerMap).length;
      label = remaining > 0 ? `${remaining} power${remaining === 1 ? '' : 's'} to pick` : 'Pick your powers';
    } else if (s.id === 'feats') {
      const remaining = store.featSlotCount - store.selectedFeatList.length;
      label = remaining > 0 ? `${remaining} feat${remaining === 1 ? '' : 's'} to pick` : 'Pick your feats';
    } else if (s.id === 'class') {
      const pending = pendingCountForStep.value('class');
      label = store.classInternalId
        ? `${pending} class choice${pending === 1 ? '' : 's'} to make` : 'Pick a class';
    } else if (s.id === 'race') {
      const pending = pendingCountForStep.value('race');
      label = store.raceInternalId
        ? `${pending} race choice${pending === 1 ? '' : 's'} to make` : 'Pick a race';
    } else if (s.id === 'abilities') label = 'Assign ability scores';
    else if (s.id === 'skills') {
      const remaining = totalSkillChoices.value - pickedSkillCount.value;
      label = pickedSkillCount.value > 0 && remaining > 0
        ? `${remaining} skill${remaining === 1 ? '' : 's'} to train` : 'Train skills';
    }
    else if (s.id === 'equipment') label = 'Buy equipment';
    else if (s.id === 'rituals') label = 'Ritual book is empty';
    else if (s.id === 'paragon') label = 'Pick a paragon path';
    else if (s.id === 'epic') label = 'Pick an epic destiny';
    else if (s.id === 'details') label = 'Name your character';
    out.push({ step: s.id, label });
  }
  return out;
});
const showWhatsLeft = ref(false);

// ── Flow chrome (design pass 2026-08-22): the step strip becomes a real
// stepper (numbers, states, progress rail), Continue names its
// destination, and a finished build gets a visible "ready" moment. ──
const doneCount = computed(() => visibleSteps.value.filter(s => stepDone(s.id)).length);
const progressPct = computed(() =>
  Math.round((doneCount.value / Math.max(1, visibleSteps.value.length)) * 100));
const nextStepLabel = computed(() => {
  const idx = visibleSteps.value.findIndex(s => s.id === activeStepId.value);
  return visibleSteps.value[idx + 1]?.label ?? '';
});
const buildReady = computed(() => !!store.className && remainingWork.value.length === 0);

/** Per-step guidance for the preview pane's resting state — the panel
 *  used to be a black void with two faint lines (~40% of a fresh page,
 *  design pass). */
const STEP_TIPS: Record<string, { title: string; tips: string[] }> = {
  class: {
    title: 'Choosing a class',
    tips: [
      'Defenders soak hits, Strikers deal damage, Leaders heal and boost, Controllers shape the battlefield.',
      'The ★ starred classes are proven first picks — straightforward to play and strong at every table.',
      'Click any class to see its full rules, features, and powers here before you commit.',
    ],
  },
  race: {
    title: 'Choosing a race',
    tips: [
      'Pick for the ability bonuses that feed your class — the chips on each row show what boosts you get.',
      'The ★ starred races are classics that fit almost any class.',
      'Racial choices (subraces, bonus languages) appear right under the race once selected.',
    ],
  },
  abilities: {
    title: 'Ability scores',
    tips: [
      'Point buy is the standard method — the quick buttons give you solid spreads in one click.',
      'Your class key abilities matter most; racial bonuses stack on top of what you set here.',
    ],
  },
  skills: {
    title: 'Training skills',
    tips: [
      'Skills on your class list are highlighted — the muted ones need a feat or background to train.',
      'The number next to each skill is your live total, armor penalties included.',
    ],
  },
  powers: {
    title: 'Picking powers',
    tips: [
      'At-Wills are your bread and butter — you\'ll use them every round.',
      'Cards show the full rules text; powers you don\'t qualify for say so instead of hiding.',
      'Enter takes the selected card.',
    ],
  },
  feats: {
    title: 'Picking feats',
    tips: [
      'Table staples float to the top — Expertise and defense feats are near-universal picks.',
      'The eligibility filter hides feats you don\'t qualify for; toggle it to browse everything.',
    ],
  },
  equipment: {
    title: 'Gearing up',
    tips: [
      'The starred kit covers armor, weapon, and adventuring gear in a few clicks.',
      'Equip a main hand (and off hand or shield) — your attack math and power requirements read from it.',
    ],
  },
  details: {
    title: 'Finishing touches',
    tips: [
      'Name your character — everything else here is optional flavor.',
      'Backgrounds grant a skill bonus or an extra language; pick one that fits the story.',
    ],
  },
};
const activeTips = computed(() => STEP_TIPS[activeStepId.value] ?? null);

// Step-tab overflow fades: the tab bar scrolls horizontally on mobile with
// no hint that more tabs exist ("Equip…" clipped dead). Edge fades appear
// only on the side(s) with hidden tabs.
const stepTabsEl = ref<HTMLElement | null>(null);
const tabsFadeLeft = ref(false);
const tabsFadeRight = ref(false);

function updateTabFades() {
  const el = stepTabsEl.value;
  if (!el) return;
  tabsFadeLeft.value = el.scrollLeft > 4;
  tabsFadeRight.value = el.scrollLeft + el.clientWidth < el.scrollWidth - 4;
}

watch(visibleSteps, () => nextTick(updateTabFades));

// [ and ] step through the builder (advertised in the ? shortcut overlay).
function onStepKey(e: KeyboardEvent) {
  if ((e.key !== '[' && e.key !== ']') || e.ctrlKey || e.metaKey || e.altKey) return;
  const tag = (e.target as HTMLElement)?.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
  e.preventDefault();
  if (e.key === '[') prevStep();
  else nextStep();
}

onMounted(() => {
  updateTabFades();
  window.addEventListener('resize', updateTabFades);
  window.addEventListener('keydown', onStepKey);
});
onUnmounted(() => {
  window.removeEventListener('resize', updateTabFades);
  window.removeEventListener('keydown', onStepKey);
});

// Detail panel: shows full info for the clicked item
const previewEntryId = ref<string | null>(null);
const previewEntryName = ref('');

function goToStep(stepId: string) {
  activeStepId.value = stepId;
  // Keep the query (?char=<id> since 0.8.302) — a step tab that dropped it
  // made F5 land on a blank builder, undoing the reopen-by-URL promise.
  router.replace({ params: { step: stepId }, query: route.query });
  // Clear preview when switching steps
  previewEntryId.value = null;
  immersiveMode.value = false;
  logAnalyticsEvent('builder_step_viewed', { step: stepId });
}

function nextStep() {
  const idx = visibleSteps.value.findIndex(s => s.id === activeStepId.value);
  if (idx < visibleSteps.value.length - 1) {
    goToStep(visibleSteps.value[idx + 1].id);
  }
}

function prevStep() {
  const idx = visibleSteps.value.findIndex(s => s.id === activeStepId.value);
  if (idx > 0) {
    goToStep(visibleSteps.value[idx - 1].id);
  }
}

const canGoPrev = computed(() => {
  const idx = visibleSteps.value.findIndex(s => s.id === activeStepId.value);
  return idx > 0;
});

const isLastStep = computed(() => {
  const idx = visibleSteps.value.findIndex(s => s.id === activeStepId.value);
  return idx === visibleSteps.value.length - 1;
});

// Build preview data (for Build entries that have no entries table page)
const buildPreviewData = ref<{ name: string; keyAbilities: string; suggested: string } | null>(null);

function onPreview(entryId: string, entryName: string) {
  previewEntryId.value = entryId;
  previewEntryName.value = entryName;
  buildPreviewData.value = null;
  detailCollapsed.value = false;
}

function onBuildPreview(name: string, keyAbilities: string, suggested: string) {
  previewEntryId.value = null; // Clear entry preview
  buildPreviewData.value = { name, keyAbilities, suggested };
}

// ── Unsaved changes tracking ─────────────────────────────
const lastSavedHash = ref('');

function computeHash(): string {
  return JSON.stringify(store.serializePayload());
}

// Set hash after loading or saving
watch(() => store.lastSaved, () => {
  lastSavedHash.value = computeHash();
});

// …and again after a LOAD-TIME HEAL, which is not a user edit.
//
// The store brings a legacy character's item rules forward on load (the
// weapliment marker rides `rawRules`, which a save froze at equip time). That
// lands after `lastSaved` is stamped, so the hash below moved and the quiet
// cloud autosave underneath fired ~8 s later — writing the whole document back
// to Firestore for a character the player had only OPENED. Re-baselining here
// keeps the refreshed rules in the session (the sheet and the math use them
// immediately); they persist on the player's next deliberate save, which the
// existing "re-saving will change these numbers" advisory already covers.
// …but ONLY when the player had nothing pending when it landed. Everything
// that protects an unsaved edit — the autosave timer below, the route-leave
// guard and the beforeunload warning — reads `hasUnsavedChanges` and nothing
// else, so re-baselining over a pending edit takes it out of all three at
// once and the next close or route change loses it without a word. The store
// hands over the payload as it stood the instant before the heal: if that is
// not the baseline, an edit was already in flight, and the document stays
// dirty so the edit keeps its cover. The heal then persists with its save.
watch(() => store.payloadHealedAt, () => {
  if (!lastSavedHash.value) return;
  if (store.payloadHashBeforeHeal !== lastSavedHash.value) return;
  lastSavedHash.value = computeHash();
});

const hasUnsavedChanges = computed(() => {
  if (!lastSavedHash.value) return false;
  return computeHash() !== lastSavedHash.value;
});

// ── Cloud autosave + leave guards (UX audit 2026-08-22) ─────────────
// Leveling a SAVED character and navigating away silently lost every
// change since the last manual Save — the cloud copy sat frozen while
// only the local crash-recovery draft knew better, and one wrong click
// on "Discard" erased it for good. Three layers now:
//  1. quiet re-save a few seconds after any change to an already-saved,
//     named, signed-in character (no prompts — those stay manual-only);
//  2. a flush on in-app route leave;
//  3. a beforeunload warning for the tab-close/refresh path.
// Brand-new unsaved drafts keep the existing local autosave + restore
// banner (we never create cloud docs the user didn't ask for).
const autosaveEligible = computed(() =>
  !!auth.currentUser && !!store.charId
  && !!store.characterName?.trim()
  && !/^unnamed( character)?$/i.test(store.characterName.trim()));

let cloudAutosaveTimer: ReturnType<typeof setTimeout> | null = null;
watch(hasUnsavedChanges, (dirty) => {
  if (!dirty || !autosaveEligible.value) return;
  if (cloudAutosaveTimer) clearTimeout(cloudAutosaveTimer);
  cloudAutosaveTimer = setTimeout(() => {
    cloudAutosaveTimer = null;
    if (hasUnsavedChanges.value && autosaveEligible.value && !store.saving) {
      void store.save().then(() => { lastSavedHash.value = computeHash(); }).catch(() => {
        // Network blip — the beforeunload/route guards still stand watch.
      });
    }
  }, 8000);
});

function onBeforeUnload(e: BeforeUnloadEvent): void {
  if (hasUnsavedChanges.value) {
    e.preventDefault();
    e.returnValue = '';
  }
}
onMounted(() => window.addEventListener('beforeunload', onBeforeUnload));
onUnmounted(() => {
  window.removeEventListener('beforeunload', onBeforeUnload);
  if (cloudAutosaveTimer) clearTimeout(cloudAutosaveTimer);
});

onBeforeRouteLeave(async () => {
  if (cloudAutosaveTimer) { clearTimeout(cloudAutosaveTimer); cloudAutosaveTimer = null; }
  if (hasUnsavedChanges.value && autosaveEligible.value && !store.saving) {
    try {
      await store.save();
      lastSavedHash.value = computeHash();
    } catch { /* leave anyway — beforeunload already warned on hard exits */ }
  }
  return true;
});

async function saveCharacter() {
  // An empty character is refused before the name prompt, in a sentence that says what is missing (jSwkUxBA).
  const refusal = emptySaveRefusal({ raceInternalId: store.raceInternalId, classInternalId: store.classInternalId });
  if (refusal) { toast.error(refusal); return; }
  // Nameless saves pile up as "Unnamed Character" rows — prompt at save
  // time with a "<Race> <Class>" suggestion instead of hoping the user
  // scrolled to Details.
  const current = store.characterName?.trim() ?? '';
  if (!current || /^unnamed( character)?$/i.test(current)) {
    const suggestion = [store.raceName, store.classDisplayName || store.className].filter(Boolean).join(' ') || '';
    const name = await promptDialog({
      title: 'Name your character',
      message: 'Give this character a name before saving — you can rename it any time on the Details step.',
      confirmLabel: 'Save',
      input: { initial: suggestion, placeholder: 'Character name' },
    });
    if (name === null) return;
    if (name.trim()) store.characterName = name.trim();
  }
  const savedId = await store.save();
  if (!savedId) {
    // A failed save used to toast "saved" anyway.
    toast.error(store.saveError || 'The character could not be saved.');
    return;
  }
  lastSavedHash.value = computeHash();
  // The old feedback was a tiny dot quietly vanishing — easy to miss
  // whether the click landed (UX audit).
  toast.success(`${store.characterName || 'Character'} saved.`);
}

/** The error screen's Retry: reload the data when it never loaded; otherwise drop the stale message (jSwkUxBA). */
function retryBuilder(): void {
  if (retryAction(store.ready) === 'clear') store.error = null;
  else void store.init();
}

// ── Import (.heroic4e.json round-trip + .dnd4e Character Builder files) ──
const importInput = ref<HTMLInputElement | null>(null);
const importReport = ref<{ mapped: number; unmapped: Array<{ name: string; type: string }>; warnings: string[] } | null>(null);

/** Feat-driven picks that only exist as inline choice groups (Arcane
 *  Admixture's "which power?") never blocked a step and never counted as
 *  slots — an imported character could look complete while a keyword (and
 *  every bonus scoped to it) silently stayed off (a user's Winged Horde).
 *  Name them in the import report so the user knows to go answer them. */
function unresolvedChoiceWarnings(): string[] {
  const out: string[] = [];
  for (const s of store.pendingSelections as Array<{ selectionType: string; sourceEntryId: string; sourceEntryName?: string; existing?: boolean; optional?: boolean }>) {
    if (!s.existing || s.selectionType !== 'Power' || s.optional) continue;
    if (store.resolvedChoices[`Power:${s.sourceEntryId}`]) continue;
    out.push(`${s.sourceEntryName ?? 'A feat'} still needs you to choose a power (Feats step)`);
  }
  return out;
}
const importing = ref(false);

/** 0.8.292: a .dnd4e file never names the race's +2 ability choice, so the Race step stayed
 *  incomplete after an import until the player found the pick at the top of the step. The file carries the
 *  FINAL scores beside the base ones, so the ability the race's +2 landed on is the option whose final score
 *  stands 2 or more above its base (a level-up +1 cannot reach 2 on its own). One clear winner resolves the
 *  pick; a tie or no gain leaves it for the player. */
async function healImportedRacialPick(payload: Record<string, unknown>): Promise<void> {
  const finals = payload.importedFinalAbilities as Record<string, number> | undefined;
  const base = payload.baseAbilities as Record<string, number> | undefined;
  if (!finals || !base) return;
  const SHORT: Record<string, string> = { Strength: 'Str', Constitution: 'Con', Dexterity: 'Dex', Intelligence: 'Int', Wisdom: 'Wis', Charisma: 'Cha' };
  for (const sel of store.pendingSelections) {
    if (sel.selectionType !== 'Race Ability Bonus' || !sel.category) continue;
    const key = `Race Ability Bonus:${sel.sourceEntryId}`;
    if (store.resolvedChoices[key] !== undefined) continue;
    const gains = sel.category.split('|').map(o => o.trim()).filter(o => SHORT[o])
      .map(o => ({ o, d: (finals[SHORT[o]] ?? 0) - (base[SHORT[o]] ?? 0) }))
      .filter(g => g.d >= 2).sort((a, b) => b.d - a.d);
    if (gains.length && (gains.length === 1 || gains[0].d > gains[1].d)) await store.resolveChoice(key, gains[0].o);
  }
}

/**
 * Answer the race's own selects from the imported tally.
 *
 * A .dnd4e file names its subrace in the RulesElementTally, but nothing mapped it, so an imported eladrin
 * arrived with "Eladrin Subrace" unanswered — and after migration 075 that costs the whole eladrin skill
 * package until the player finds the Race step. The matching rule and the "Standard …" fallback for files
 * written before subraces existed live in utils/importRaceSelects.ts; this applies them.
 *
 * Rounds, because resolving one select raises the next: picking Moon Elf is what emits its two trades.
 */
async function healImportedRaceSelects(elementIds: readonly string[], report: { mapped: number; warnings: string[] }): Promise<void> {
  const { planRaceSelectResolutions, assumedSubraceWarning } = await import('../utils/importRaceSelects.js');
  const tallied = new Set(elementIds);
  if (tallied.size === 0) return;
  const cache = new Map<string, Array<{ internalId: string; name: string }>>();
  const assumed: string[] = [];

  const optionsFor = (category: string, sourceEntryId: string) => cache.get(`${category}|${sourceEntryId}`);
  const load = async (category: string, sourceEntryId: string) => {
    const key = `${category}|${sourceEntryId}`;
    if (cache.has(key)) return;
    // The options endpoint answers to the text category and to the select's own entry id; a text category is
    // the cheaper lookup, the entry id the reliable one. A failure caches empty so no round re-asks.
    let options: Array<{ internalId: string; name: string }> = [];
    for (const lookup of [category, sourceEntryId]) {
      if (options.length > 0 || !lookup) continue;
      try {
        const base = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
        const res = await fetch(`${base}/api/interpreter/category-options/${encodeURIComponent(lookup)}?type=${encodeURIComponent('Racial Trait')}`);
        if (res.ok) options = (await res.json()).options ?? [];
      } catch { /* offline or 500 — the select stays for the player */ }
    }
    cache.set(key, options);
  };

  for (let round = 0; round < 4; round++) {
    const selects = store.pendingSelections as Array<{ selectionType: string; sourceEntryId: string; category?: string | null; count?: number }>;
    let plan = planRaceSelectResolutions(selects, store.resolvedChoices, tallied, optionsFor);
    if (plan.needOptions.length > 0) {
      for (const n of plan.needOptions) await load(n.category, n.sourceEntryId);
      plan = planRaceSelectResolutions(selects, store.resolvedChoices, tallied, optionsFor);
    }
    if (plan.resolutions.length === 0) break;
    for (const r of plan.resolutions) {
      await store.resolveChoice(r.key, r.chosenId);
      if (r.source === 'tally') report.mapped++;
      else assumed.push(r.optionName);
    }
  }

  const warning = assumedSubraceWarning(assumed);
  if (warning) report.warnings.push(warning);
}

async function onImportFile(e: Event) {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  importing.value = true;
  try {
    const text = await file.text();
    if (/\.dnd4e$/i.test(file.name) || text.trimStart().startsWith('<')) {
      const { parseDnd4eFile, buildImportPayload } = await import('../utils/importDnd4e.js');
      const parsed = parseDnd4eFile(text);
      // Homebrew fallback: ids the compendium doesn't know may be the user's
      // own part-imported homebrew (packs keep original CBLoader ids).
      const { useBuilderHomebrew } = await import('../composables/useBuilderHomebrew.js');
      const hb = useBuilderHomebrew();
      await hb.init();
      const result = await buildImportPayload(parsed, (internalId) => {
        const item = hb.findBySourceInternalId(internalId) as (ReturnType<typeof hb.findBySourceInternalId> & { powerUsage?: string | null; powerType?: string | null; level?: number | null; id: string; internalId: string; name: string; category?: string | null; magicItemType?: string | null; itemSlot?: string | null; goldCost?: number | null; fields?: Record<string, string> | null }) | null;
        return item ? {
          id: item.id, internalId: item.internalId, name: item.name,
          powerUsage: item.powerUsage ?? null, powerType: item.powerType ?? null, level: item.level ?? null,
          // 0.8.362 (rDFVv6dE): a homebrew item's columns and card, for the loot importer's row.
          category: item.category ?? null, magicItemType: item.magicItemType ?? null, itemSlot: item.itemSlot ?? null,
          goldCost: item.goldCost ?? null, fields: item.fields ?? null,
        } : null;
      });
      await store.init();
      await store.restoreFromPayload(result.payload as Record<string, any>, result.name);
      await healImportedRacialPick(result.payload as Record<string, unknown>);
      await healImportedRaceSelects(result.elementIds, result.report);
      // A select a Grants block carries (the Hybrid Cleric's Lore) is written among its grants; answer it now
      // that the builder has emitted it as an open selection.
      {
        const { answerGrantsSelects } = await import('../utils/importDnd4e.js');
        const open = store.pendingSelections.filter(s => store.resolvedChoices[`${s.selectionType}:${s.sourceEntryId}`] === undefined);
        for (const [k, v] of Object.entries(answerGrantsSelects(result.grantsChildren, open))) {
          await store.resolveChoice(k, v);
          result.report.mapped++;
        }
        // A power held back as its feature's select answer (a wizard's cantrips) that no select took is
        // named, never dropped without a word.
        const answered = new Set(Object.entries(store.resolvedChoices).filter(([k]) => k.startsWith('Power:')).map(([, v]) => String(v)));
        const missed = (result.heldAnswers ?? []).filter(h => !answered.has(h.internalId));
        for (const h of missed) {
          result.report.warnings.push(`${h.name || h.internalId} (under ${h.parentName || h.parentInternalId}) did not come across — pick it again on the Powers step.`);
        }
      }
      importReport.value = result.report;
      for (const w of unresolvedChoiceWarnings()) importReport.value.warnings.push(w);
      logAnalyticsEvent('character_import', {
        format: 'dnd4e',
        mapped: result.report.mapped,
        unmapped: result.report.unmapped.length,
      });
    } else {
      const payload = JSON.parse(text);
      if (!payload || typeof payload !== 'object') throw new Error('Not a character file');
      await store.init();
      await store.restoreFromPayload(payload, payload.name ?? file.name.replace(/\..*$/, ''));
      importReport.value = { mapped: 0, unmapped: [], warnings: unresolvedChoiceWarnings() };
    }
    lastSavedHash.value = '';
  } catch (err) {
    console.error('Import failed:', err);
    importReport.value = { mapped: 0, unmapped: [], warnings: [`Import failed: ${(err as Error).message}`] };
  } finally {
    importing.value = false;
  }
}

/** Open the character sheet (print / .dnd4e / Foundry / Roll20 export live
 *  there). SPA navigation keeps the in-memory build, so this works for
 *  signed-out users too — no account needed to view or export a character. */
function viewSheet() {
  router.push('/sheet');
}

// ── Load character list ──────────────────────────────────
const showLoadPanel = ref(false);
const loadList = ref<FirestoreCharacter[]>([]);
const loadingList = ref(false);

async function openLoadPanel() {
  showLoadPanel.value = true;
  if (!auth.isSignedIn || !auth.currentUser) return;
  loadingList.value = true;
  try {
    loadList.value = await listCharacters(auth.currentUser.uid);
  } catch (e) { console.error('Failed to load character list:', e); loadList.value = []; }
  finally { loadingList.value = false; }
}

/** Delete a saved character from the Load panel (a user couldn't find the
 *  Del buttons on My Characters / My Content — now it's here too). */
async function deleteFromLoadList(c: FirestoreCharacter) {
  const ok = await confirmDialog({
    title: `Delete ${c.name}?`,
    message: 'This permanently deletes the saved character. It cannot be undone.',
    confirmLabel: 'Delete',
  });
  if (!ok) return;
  try {
    const { deleteCharacter } = await import('../firebase.js');
    await deleteCharacter(c.id);
    loadList.value = loadList.value.filter(x => x.id !== c.id);
  } catch {
    toast.error('Could not delete — try again');
  }
}

/** Summary "Power Slots" row → the Powers step, scrolled to that usage
 *  group (a user's bookmark ask). PowersStep listens for the event once
 *  it's mounted; the small delay lets the step swap in. */
function gotoPowersUsage(usage: string): void {
  goToStep('powers');
  setTimeout(() => {
    window.dispatchEvent(new CustomEvent('h4e:powers-goto-usage', { detail: usage }));
  }, 120);
}

async function loadCharacterFromList(charId: string) {
  showLoadPanel.value = false;
  await store.init();
  await store.load(charId);
  lastSavedHash.value = computeHash();
  goToStep('class');
  void reapplyAcceptedGifts();
}

const showNewConfirm = ref(false);

function newCharacter() {
  // Only confirm if there's an actual character in progress
  if (store.raceName || store.className) {
    showNewConfirm.value = true;
    return;
  }
  doNewCharacter();
}

function doNewCharacter() {
  showNewConfirm.value = false;
  store.reset();
  previewEntryId.value = null;
  buildPreviewData.value = null;
  goToStep('class');
}

// Sync route param to active step
watch(() => route.params.step, (step) => {
  if (step && typeof step === 'string' && steps.some(s => s.id === step)) {
    activeStepId.value = step;
  }
}, { immediate: true });

// "Choices remaining" jumps land on the right step, but the target choice
// used to sit below the fold. Scroll it into view once it renders —
// choice options load async, so retry briefly before giving up.
watch(() => route.query.focus, (focus) => {
  if (typeof focus !== 'string' || !focus) return;
  const focusType = typeof route.query.focusType === 'string' ? route.query.focusType : '';
  let tries = 0;
  const seek = () => {
    const esc = focus.replace(/"/g, '\\"');
    const el = document.querySelector(`[data-focus-key^="${esc}"]`)
      ?? (focusType ? document.querySelector(`[data-focus-type="${focusType}"]`) : null);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      const q = { ...route.query };
      delete q.focus;
      delete q.focusType;
      void router.replace({ query: q });
      return;
    }
    if (++tries < 20) setTimeout(seek, 150);
  };
  void nextTick(seek);
}, { immediate: true });

const showAutosavePrompt = ref(false);
const showCustomize = ref(false);
const showMobileSummary = ref(false);
const autosaveData = ref<Record<string, any> | null>(null);

const homebrew = useBuilderHomebrew();

// "Pack updated since save" refresh — explicit user action, never automatic.
const hbRefreshing = ref(false);
async function refreshHomebrew() {
  hbRefreshing.value = true;
  try {
    await store.refreshHomebrewContent();
  } finally {
    hbRefreshing.value = false;
  }
}
const toast = useToast();
const { confirmDialog } = useConfirmDialog();

// 0.8.349 (NdH8swQOtLS0NNu8FLss): items the DM gave THIS character, waiting for an answer.
const giftInbox = useGiftInbox();
const giftsHere = computed(() => store.charId ? giftInbox.openGifts.value.filter(g => g.toCharId === store.charId) : []);
const giftBusy = ref<string | null>(null);
async function answerGift(g: FirestoreCampaignGift, accept: boolean): Promise<void> {
  giftBusy.value = g.id;
  const r = accept ? await giftInbox.acceptGift(g) : await giftInbox.declineGift(g);
  giftBusy.value = null;
  if (!r.ok) toast.error(r.error);
  // 0.8.367 (lane L): a coin award goes into the coin purse.
  else if (accept) toast.success(isCoinGift(g as AnyGift) ? acceptedLine(g as AnyGift) : `${g.itemName} is in your inventory, carried — equip it below.`);
}
/** 0.8.351 (H-GIFT2): a gift accepted while another tab held this character (whose save dropped it) comes back. */
async function reapplyAcceptedGifts(): Promise<void> {
  const { reconcileAcceptedGifts } = await import('../composables/useGiftInbox.js');
  const names = await reconcileAcceptedGifts();
  if (names.length) lastSavedHash.value = computeHash();
}

// ── Level-up assistant (roadmap A2 MVP) ─────────────────────────────────────
// Deep link: /builder?char=<id>&levelUp=<N> (the dashboard's "Level up!"
// flag). Diffs the ENGINE's slot output between the saved level and the
// target — so essentials/hybrid schedules are exact, not table-guessed —
// and shows a gained-at-level checklist with jump links. ASI/paragon/epic
// milestones come from the universal advancement rules.
const levelUpSummary = ref<null | {
  from: number; to: number;
  slots: string[]; feats: number; asi: string[];
  paragon: boolean; epic: boolean;
}>(null);

function applyLevelUpDiff(target: number): void {
  const from = store.level;
  if (!(target > from) || target > 30) return;
  const slotKey = (s: { usage: string; slotLevel: number }) => `${s.usage}|${s.slotLevel}`;
  const before = new Map<string, number>();
  for (const s of store.powerSlots) before.set(slotKey(s), (before.get(slotKey(s)) ?? 0) + 1);
  const beforeFeats = store.featSlotCount;

  store.setLevel(target);
  store.recompute();

  const gained: string[] = [];
  const after = new Map<string, number>();
  for (const s of store.powerSlots) after.set(slotKey(s), (after.get(slotKey(s)) ?? 0) + 1);
  for (const [k, n] of after) {
    const delta = n - (before.get(k) ?? 0);
    if (delta > 0) {
      const [usage, lvl] = k.split('|');
      gained.push(`${delta > 1 ? `${delta}× ` : ''}${usage} (L${lvl})`);
    }
  }
  const asi = [
    ...[11, 21].filter(l => l > from && l <= target).map(l => `+1 to ALL abilities (level ${l})`),
    ...[4, 8, 14, 18, 24, 28].filter(l => l > from && l <= target).map(l => `+1 to two abilities (level ${l})`),
  ];
  levelUpSummary.value = {
    from, to: target,
    slots: gained,
    feats: Math.max(0, store.featSlotCount - beforeFeats),
    asi,
    paragon: from < 11 && target >= 11,
    epic: from < 21 && target >= 21,
  };
}

// 0.8.302 (tKu7O4CJ8Z4Px4jJllWH): a refresh landed on a blank builder. The mount below reloads a
// character only from `?char=<id>`, and only the Characters page ever put it there — a character opened from the
// in-builder Load dialog, or saved for the first time, lived in the store alone, so F5 forgot it. The saved
// character's id now rides the URL whenever the store holds one (and leaves it on New), so a refresh — or a
// bookmark — reopens the same character on the same step; the cloud autosave (8 s after an edit on a named,
// saved character) carries the pending edits across. Brand-new unsaved drafts keep the local restore banner.
watch(() => store.charId, (id) => {
  const q: Record<string, unknown> = { ...route.query };
  if (id) { if (q.char === id) return; q.char = id; }
  else { if (!('char' in q)) return; delete q.char; }
  void router.replace({ query: q as never });
});

onMounted(async () => {
  await Promise.all([store.init(), homebrew.init()]);
  const charParam = route.query.char;
  if (charParam && typeof charParam === 'string') {
    await store.load(charParam);
    void reapplyAcceptedGifts();
    const levelUpParam = route.query.levelUp;
    if (levelUpParam && typeof levelUpParam === 'string') {
      applyLevelUpDiff(parseInt(levelUpParam, 10) || 0);
      const newQuery = { ...route.query };
      delete newQuery.levelUp;
      await router.replace({ query: newQuery });
    }
  } else {
    // Check for crash recovery autosave
    const saved = store.getAutosave();
    if (saved && !store.classInternalId && !store.raceInternalId) {
      autosaveData.value = saved;
      showAutosavePrompt.value = true;
    }
  }

  // Bug #11: handle "Add to Character" deep-link from compendium entry detail.
  // Compendium pages route to /builder?addEquip=<entryId>; consume it here,
  // add the item via the store, then clear the query param BEFORE switching
  // to the equipment step (going /builder → /builder/equipment is a route-
  // record change that remounts this component; if addEquip is still in the
  // query, the new mount tries to add the item a second time).
  const addEquip = route.query.addEquip;
  if (addEquip && typeof addEquip === 'string') {
    const result = await store.addEquipmentByEntryId(addEquip);
    const newQuery = { ...route.query };
    delete newQuery.addEquip;
    if (result.ok) {
      const replacedNote = result.replaced ? ` (replaced ${result.replaced})` : '';
      toast.success(`Added ${result.name} to character${replacedNote}`);
      // Why it had to replace something — a two-handed implement with no hand
      // free, a shield already in the off hand. Silence here is how the Orb
      // Wizard lost a Staff of Ruin +2 without being told.
      if (result.warning) toast.warn(result.warning);
      // Single navigation: switch to equipment step + drop addEquip query.
      await router.replace({ params: { step: 'equipment' }, query: newQuery });
      activeStepId.value = 'equipment';
    } else {
      toast.error(result.error);
      await router.replace({ query: newQuery });
    }
  }
});

async function restoreAutosave() {
  if (!autosaveData.value) return;
  const payload = autosaveData.value;
  const name = payload.characterName || '';
  // Re-attach the draft to its cloud doc (the autosave stamps _charId) —
  // restoring without the id made Save CREATE a duplicate character
  // every session.
  await store.restoreFromPayload(payload, name, (payload._charId as string) ?? null);
  showAutosavePrompt.value = false;
}

function dismissAutosave() {
  store.clearAutosave();
  showAutosavePrompt.value = false;
}
</script>

<template>
  <div class="builder-v3" :class="{ 'detail-collapsed': detailCollapsed, immersive: immersiveMode }">
    <!-- Screen-reader page heading (a11y audit: the builder had no h1 at
         all, so heading navigation had nothing to land on). -->
    <h1 class="sr-only">Character Builder</h1>
    <!-- Level-up assistant (roadmap A2): what this level-up grants, with jump links -->
    <div v-if="levelUpSummary" class="levelup-banner">
      <div class="levelup-head">
        <strong><UiGlyph name="arrow-up" /> Level {{ levelUpSummary.from }} → {{ levelUpSummary.to }}</strong> — here's what you gain. Review each, then Save.
        <button class="levelup-dismiss" aria-label="Dismiss" @click="levelUpSummary = null">✕</button>
      </div>
      <ul class="levelup-list">
        <li v-if="levelUpSummary.paragon">
          <UiGlyph name="sparkles" /> Choose your <strong>Paragon Path</strong>
          <button class="levelup-go" @click="goToStep('paragon')">Choose →</button>
        </li>
        <li v-if="levelUpSummary.epic">
          <UiGlyph name="crown" /> Choose your <strong>Epic Destiny</strong>
          <button class="levelup-go" @click="goToStep('epic')">Choose →</button>
        </li>
        <li v-for="a in levelUpSummary.asi" :key="a">
          <UiGlyph name="biceps-flexed" /> {{ a }}
          <button class="levelup-go" @click="goToStep('abilities')">Assign →</button>
        </li>
        <li v-if="levelUpSummary.slots.length">
          <UiGlyph name="sparkles" /> New power slot{{ levelUpSummary.slots.length === 1 ? '' : 's' }}: {{ levelUpSummary.slots.join(', ') }}
          <button class="levelup-go" @click="goToStep('powers')">Pick →</button>
        </li>
        <li v-if="levelUpSummary.feats > 0">
          <UiGlyph name="scroll-text" /> {{ levelUpSummary.feats }} new feat{{ levelUpSummary.feats === 1 ? '' : 's' }}
          <button class="levelup-go" @click="goToStep('feats')">Pick →</button>
        </li>
        <li class="levelup-retrain">
          <UiGlyph name="repeat" /> You may also <strong>retrain</strong>: swap one feat, power, or trained skill for another you qualify for.
        </li>
        <li v-if="!levelUpSummary.slots.length && !levelUpSummary.feats && !levelUpSummary.asi.length && !levelUpSummary.paragon && !levelUpSummary.epic">
          A quiet level for picks — HP, defenses, and half-level bonuses went up automatically.
        </li>
      </ul>
    </div>

    <!-- Autosave restore prompt -->
    <div v-if="showAutosavePrompt" class="autosave-banner">
      <span class="autosave-text">
        Unsaved character found
        <span v-if="autosaveData?.characterName" class="autosave-name">({{ autosaveData.characterName }})</span>
      </span>
      <div class="autosave-actions">
        <button class="autosave-btn autosave-btn--restore" @click="restoreAutosave">Restore</button>
        <button class="autosave-btn autosave-btn--dismiss" @click="dismissAutosave">Discard</button>
      </div>
    </div>

    <!-- 0.8.349: an item the DM gave this character -->
    <div v-for="g in giftsHere" :key="g.id" class="autosave-banner gift-banner" data-testid="builder-gift">
      <span class="autosave-text">
        <UiGlyph name="gift" /> {{ g.fromName }} gave {{ g.toCharName }} <strong>{{ g.itemName }}</strong><template v-if="g.note"> — "{{ g.note }}"</template>
      </span>
      <div class="autosave-actions">
        <button class="autosave-btn autosave-btn--restore" :disabled="giftBusy === g.id" @click="answerGift(g, true)">{{ giftBusy === g.id ? 'Adding…' : 'Accept' }}</button>
        <button v-if="!isCoinGift(g as AnyGift)" class="autosave-btn autosave-btn--dismiss" :disabled="giftBusy === g.id" @click="answerGift(g, false)">Decline</button>
      </div>
    </div>

    <!-- Homebrew pack updated since this character was saved -->
    <div v-if="store.homebrewUpdatesAvailable.length > 0" class="autosave-banner hb-update-banner">
      <span class="autosave-text">
        Homebrew updated: {{ store.homebrewUpdatesAvailable.map(p => p.name).join(', ') }} changed since this character was saved.
      </span>
      <div class="autosave-actions">
        <button class="autosave-btn autosave-btn--restore" :disabled="hbRefreshing" @click="refreshHomebrew">
          {{ hbRefreshing ? 'Updating…' : 'Update character' }}
        </button>
        <button class="autosave-btn autosave-btn--dismiss" @click="store.homebrewUpdatesAvailable = []">Keep as is</button>
      </div>
    </div>

    <!-- Loading -->
    <div v-if="store.loading" class="builder-loading" aria-live="polite" role="status">
      <div class="loading-spinner" />
      <p>Loading character builder...</p>
    </div>

    <!-- Error -->
    <div v-else-if="store.error" class="builder-error">
      <p>{{ store.error }}</p>
      <button @click="retryBuilder" class="btn-primary">Retry</button>
      <button v-if="store.ready" @click="doNewCharacter" class="btn btn--sm">Start a new character</button>
    </div>

    <!-- Builder -->
    <template v-else-if="store.ready">
      <!-- Mobile: compact character bar + actions -->
      <div class="mobile-bar">
        <div
          class="mobile-char-info"
          role="button"
          tabindex="0"
          aria-label="Open character preview"
          @click="showMobileSummary = !showMobileSummary"
          @keydown.enter.prevent="showMobileSummary = !showMobileSummary"
          @keydown.space.prevent="showMobileSummary = !showMobileSummary"
        >
          <div class="mobile-char-text">
            <span class="mobile-char-name">{{ store.characterName || 'New Character' }}</span>
            <span class="mobile-char-detail" v-if="store.raceName || store.className">
              {{ store.raceName }} {{ store.className }} Lv{{ store.level }}
            </span>
            <span class="mobile-char-detail" v-else>Tap to view character</span>
          </div>
          <svg class="mobile-char-chevron" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="9 18 15 12 9 6"></polyline>
          </svg>
        </div>
        <div class="mobile-actions">
          <button v-if="auth.isSignedIn" class="btn btn--primary btn--sm mobile-save" :disabled="store.saving" @click="saveCharacter">
            {{ store.saving ? '…' : 'Save' }}<span v-if="hasUnsavedChanges" class="save-dot"></span>
          </button>
          <button class="btn btn--sm act-gear" @click="showCustomize = true" title="Customize & house rules" aria-label="Customize and house rules">
            <svg width="15" height="15" viewBox="0 0 20 20" fill="none"><path d="M11.078 2.064a1 1 0 0 0-1.956 0l-.264 1.27a1 1 0 0 1-.679.71l-.127.044a1 1 0 0 1-.961-.17l-1.042-.816a1 1 0 0 0-1.382 1.382l.816 1.042a1 1 0 0 1 .17.961l-.044.127a1 1 0 0 1-.71.679l-1.27.264a1 1 0 0 0 0 1.956l1.27.264a1 1 0 0 1 .71.679l.044.127a1 1 0 0 1-.17.961l-.816 1.042a1 1 0 0 0 1.382 1.382l1.042-.816a1 1 0 0 1 .961-.17l.127.044a1 1 0 0 1 .679.71l.264 1.27a1 1 0 0 0 1.956 0l.264-1.27a1 1 0 0 1 .679-.71l.127-.044a1 1 0 0 1 .961.17l1.042.816a1 1 0 0 0 1.382-1.382l-.816-1.042a1 1 0 0 1-.17-.961l.044-.127a1 1 0 0 1 .71-.679l1.27-.264a1 1 0 0 0 0-1.956l-1.27-.264a1 1 0 0 1-.71-.679l-.044-.127a1 1 0 0 1 .17-.961l.816-1.042a1 1 0 0 0-1.382-1.382l-1.042.816a1 1 0 0 1-.961.17l-.127-.044a1 1 0 0 1-.679-.71l-.264-1.27zM10.1 13a3 3 0 1 1 0-6 3 3 0 0 1 0 6z" fill="currentColor"/></svg>
          </button>
          <!-- Import lived only in the desktop sidebar — on a phone there
               was literally no way to import a file (a user's report). -->
          <button
            class="btn btn--sm"
            :disabled="importing"
            title="Import a character file — .dnd4e (Character Builder) or .heroic4e.json"
            @click="importInput?.click()"
          >{{ importing ? '…' : 'Import' }}</button>
          <button class="btn btn--sm" @click="newCharacter">New</button>
        </div>
      </div>

      <!-- Import report -->
      <div v-if="importReport" class="import-report-overlay" @click.self="importReport = null">
        <div class="import-report" role="dialog" aria-modal="true">
          <h3>Character imported</h3>
          <p v-if="importReport.mapped > 0" class="ir-line ir-good">✓ {{ importReport.mapped }} picks mapped automatically</p>
          <p v-for="(w, i) in importReport.warnings" :key="i" class="ir-line ir-warn"><UiGlyph name="triangle-alert" /> {{ w }}</p>
          <template v-if="importReport.unmapped.length > 0">
            <p class="ir-line ir-warn">Couldn't map {{ importReport.unmapped.length }} item{{ importReport.unmapped.length === 1 ? '' : 's' }}:</p>
            <ul class="ir-list">
              <li v-for="(u, i) in importReport.unmapped.slice(0, 12)" :key="i">{{ u.name }} <span class="ir-type">({{ u.type }})</span></li>
            </ul>
          </template>
          <p class="ir-line">Walk the builder steps to confirm everything, then Save.</p>
          <button class="ir-close" @click="importReport = null">Got it</button>
        </div>
      </div>

      <!-- Mobile: expandable summary panel -->
      <div v-if="showMobileSummary" class="mobile-summary-overlay" @click.self="showMobileSummary = false">
        <div class="mobile-summary-sheet">
          <button
            class="mobile-summary-close"
            @click="showMobileSummary = false"
            aria-label="Close character preview"
          >
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
          <BuilderSummary @preview="onPreview" @navigate="showMobileSummary = false" @goto-powers="gotoPowersUsage" />
        </div>
      </div>

      <!-- Left: Character Summary (desktop only) -->
      <aside class="builder-summary">
        <div class="summary-header">
          <!-- One tidy toolbar: primary Save on top, quiet utilities below.
               The old ragged two-row cluster was the maintainer's first "funky
               buttons" complaint. -->
          <div class="summary-actions">
            <button
              v-if="auth.isSignedIn"
              class="btn btn--primary btn--sm act-save"
              :disabled="store.saving"
              @click="saveCharacter"
            >{{ store.saving ? 'Saving…' : 'Save Character' }}<span v-if="hasUnsavedChanges" class="save-dot" title="Unsaved changes"></span></button>
            <div class="summary-actions-row">
              <button
                v-if="auth.isSignedIn"
                class="btn btn--sm"
                :class="{ 'act-active': showLoadPanel }"
                @click="showLoadPanel ? (showLoadPanel = false) : openLoadPanel()"
              >Load</button>
              <button
                class="btn btn--sm"
                :disabled="importing"
                title="Import a character file — .dnd4e (Character Builder) or .heroic4e.json"
                @click="importInput?.click()"
              >{{ importing ? 'Importing…' : 'Import' }}</button>
              <button class="btn btn--sm" @click="newCharacter">New</button>
              <button class="btn btn--sm act-gear" @click="showCustomize = true" title="Customize & house rules" aria-label="Customize and house rules">
                <svg width="15" height="15" viewBox="0 0 20 20" fill="none"><path d="M11.078 2.064a1 1 0 0 0-1.956 0l-.264 1.27a1 1 0 0 1-.679.71l-.127.044a1 1 0 0 1-.961-.17l-1.042-.816a1 1 0 0 0-1.382 1.382l.816 1.042a1 1 0 0 1 .17.961l-.044.127a1 1 0 0 1-.71.679l-1.27.264a1 1 0 0 0 0 1.956l1.27.264a1 1 0 0 1 .71.679l.044.127a1 1 0 0 1-.17.961l-.816 1.042a1 1 0 0 0 1.382 1.382l1.042-.816a1 1 0 0 1 .961-.17l.127.044a1 1 0 0 1 .679.71l.264 1.27a1 1 0 0 0 1.956 0l.264-1.27a1 1 0 0 1 .679-.71l.127-.044a1 1 0 0 1 .961.17l1.042.816a1 1 0 0 0 1.382-1.382l-.816-1.042a1 1 0 0 1-.17-.961l.044-.127a1 1 0 0 1 .71-.679l1.27-.264a1 1 0 0 0 0-1.956l-1.27-.264a1 1 0 0 1-.71-.679l-.044-.127a1 1 0 0 1 .17-.961l.816-1.042a1 1 0 0 0-1.382-1.382l-1.042.816a1 1 0 0 1-.961.17l-.127-.044a1 1 0 0 1-.679-.71l-.264-1.27zM10.1 13a3 3 0 1 1 0-6 3 3 0 0 1 0 6z" fill="currentColor"/></svg>
              </button>
            </div>
            <input ref="importInput" type="file" accept=".dnd4e,.json,.heroic4e.json,application/xml,application/json" hidden @change="onImportFile" />
          </div>
        </div>
        <!-- Load panel replaces summary when active -->
        <div v-if="showLoadPanel" class="load-panel">
          <div class="load-panel-header">
            <h3 class="load-panel-title">Load Character</h3>
            <button class="load-panel-close" @click="showLoadPanel = false" aria-label="Close load panel">&times;</button>
          </div>
          <div v-if="loadingList" class="load-panel-loading"><UiLoading /></div>
          <div v-else-if="loadList.length === 0" class="load-panel-empty">No saved characters</div>
          <div v-else class="load-panel-list">
            <div v-for="c in loadList" :key="c.id" class="load-panel-row">
              <button
                class="load-panel-item"
                @click="loadCharacterFromList(c.id)"
              >
                <span class="load-item-name">{{ c.name }}</span>
                <span class="load-item-meta">
                  <span v-if="c.raceName">{{ c.raceName }}</span>
                  <span v-if="c.className">{{ c.className }}</span>
                  <span>Lv{{ c.level }}</span>
                </span>
              </button>
              <button
                class="load-item-delete"
                :aria-label="`Delete ${c.name}`"
                title="Delete this character"
                @click.stop="deleteFromLoadList(c)"
              >✕</button>
            </div>
          </div>
        </div>
        <BuilderSummary v-else @preview="onPreview" @navigate="showMobileSummary = false" @goto-powers="gotoPowersUsage" />
      </aside>

      <!-- Center: Tabs + Content + Action Bar -->
      <main class="builder-center">
        <!-- Step tabs (✓ = step has its picks made) -->
        <div class="step-tabs-wrap">
          <nav class="step-tabs" ref="stepTabsEl" @scroll.passive="updateTabFades">
            <button
              v-for="(step, i) in visibleSteps"
              :key="step.id"
              class="step-tab"
              :class="{ active: activeStepId === step.id, done: stepDone(step.id) }"
              :title="!stepDone(step.id) && pendingCountForStep(step.id) > 0 ? `${pendingCountForStep(step.id)} choice${pendingCountForStep(step.id) === 1 ? '' : 's'} still needed on this step` : undefined"
              @click="goToStep(step.id)"
            ><span class="tab-num" :class="{ needs: !stepDone(step.id) && pendingCountForStep(step.id) > 0 }" aria-hidden="true">{{ stepDone(step.id) ? '✓' : pendingCountForStep(step.id) > 0 ? '!' : i + 1 }}</span>{{ step.label }}</button>
          </nav>
          <!-- Progress rail: the strip reads as a journey, not browser tabs -->
          <div class="tabs-progress" aria-hidden="true">
            <div class="tabs-progress-fill" :style="{ width: progressPct + '%' }"></div>
          </div>
          <div v-show="tabsFadeLeft" class="tabs-fade tabs-fade--left" aria-hidden="true">‹</div>
          <div v-show="tabsFadeRight" class="tabs-fade tabs-fade--right" aria-hidden="true">›</div>
        </div>

        <!-- Content area -->
        <div class="step-content">
          <header class="step-header" v-if="!immersiveMode">
            <h2 class="step-title">{{ activeStep.label }}</h2>
            <p class="step-hint">{{ STEP_HINTS[activeStep.id] || '' }}</p>
          </header>
          <Transition name="step-swap" mode="out-in">
            <div :key="activeStepId" class="step-anim">
              <component
                v-if="activeStep.component"
                :is="activeStep.component"
                @next="nextStep"
                @preview="onPreview"
                @build-preview="onBuildPreview"
                @immersive="(v: boolean) => immersiveMode = v"
              />
            </div>
          </Transition>
        </div>

        <!-- Action bar (always visible) -->
        <div class="action-bar" v-if="!immersiveMode">
          <button
            class="btn-prev"
            @click="prevStep"
            :disabled="!canGoPrev"
            v-if="canGoPrev"
          >
            ← Back
          </button>
          <div v-else class="action-bar-spacer" />
          <div v-if="store.className && remainingWork.length" class="whats-left">
            <button
              class="whats-left-chip"
              :aria-expanded="showWhatsLeft"
              @click="showWhatsLeft = !showWhatsLeft"
            >{{ remainingWork.length }} step{{ remainingWork.length === 1 ? '' : 's' }} left</button>
            <div v-if="showWhatsLeft" class="whats-left-pop">
              <button
                v-for="item in remainingWork"
                :key="item.step"
                class="whats-left-item"
                @click="goToStep(item.step); showWhatsLeft = false"
              >{{ item.label }}</button>
            </div>
          </div>
          <!-- The finish line deserves a moment: every required pick made. -->
          <button
            v-else-if="buildReady && !isLastStep"
            class="ready-pill"
            @click="viewSheet"
          ><UiGlyph name="check" /> <span class="ready-pill__long">Ready to play — </span>View Sheet <UiGlyph name="arrow-right" /></button>
          <template v-if="isLastStep">
            <!-- Signed-out finish line: nothing used to say the character
                 lives only in this browser (persona audit). -->
            <button
              v-if="!auth.isSignedIn && store.className"
              class="signin-nudge"
              @click="auth.openAuthModal()"
            >Sign in to keep this character on any device</button>
            <!-- View Sheet / Export — available to everyone, no sign-in
                 needed (print, .dnd4e, Foundry, Roll20 all live on the sheet). -->
            <button
              v-if="store.className"
              class="btn-continue btn-view-sheet"
              @click="viewSheet"
            >
              View Sheet &amp; Export →
            </button>
            <button
              v-if="auth.isSignedIn"
              class="btn-continue btn-finish"
              :disabled="store.saving"
              @click="saveCharacter"
            >
              {{ store.saving ? 'Saving...' : 'Save' }}
            </button>
          </template>
          <!-- When the ready pill is up it takes the lead — a gold Continue
               beside a green Ready read as two competing CTAs. -->
          <button v-else class="btn-continue" :class="{ 'btn-continue--quiet': buildReady }" @click="nextStep">
            <template v-if="nextStepLabel"><span class="btn-continue__lead">Continue: </span>{{ nextStepLabel }} →</template>
            <template v-else>Continue →</template>
          </button>
        </div>
      </main>

      <!-- Right: Detail Panel (read-only) -->
      <aside class="builder-detail" :class="{ empty: !previewEntryId && !buildPreviewData, collapsed: detailCollapsed }">
        <button
          class="detail-collapse-btn"
          @click="detailCollapsed = !detailCollapsed"
          :aria-label="detailCollapsed ? 'Expand detail panel' : 'Collapse detail panel'"
          :title="detailCollapsed ? 'Expand detail panel' : 'Collapse detail panel'"
        >
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <path v-if="!detailCollapsed" d="M10 4l-4 4 4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
            <path v-else d="M6 4l4 4-4 4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>
          </svg>
        </button>
        <div v-if="previewEntryId" class="detail-content">
          <EntryDetailDrawer
            :entry-id="previewEntryId"
            :entry-name="previewEntryName"
            :inline="true"
            @close="previewEntryId = null"
          />
        </div>
        <div v-else-if="buildPreviewData" class="detail-content build-preview-panel">
          <header class="build-preview-header">
            <h2 class="build-preview-title">{{ buildPreviewData.name }}</h2>
            <p class="build-preview-subtitle">Build Suggestion</p>
          </header>
          <div class="build-preview-body">
            <div v-if="buildPreviewData.keyAbilities" class="build-preview-field">
              <h4 class="build-preview-label">Key Abilities</h4>
              <p class="build-preview-value">{{ buildPreviewData.keyAbilities }}</p>
            </div>
            <div v-if="buildPreviewData.suggested" class="build-preview-field">
              <h4 class="build-preview-label">Suggested Choices</h4>
              <p class="build-preview-value build-preview-suggested">{{ buildPreviewData.suggested }}</p>
            </div>
          </div>
        </div>
        <!-- Resting state: a per-step field guide instead of a black void
             (the empty pane was ~40% of a fresh page, design pass). -->
        <div v-else class="detail-empty">
          <div v-if="activeTips" class="guide-card">
            <p class="guide-kicker">Field Guide</p>
            <h3 class="guide-title">{{ activeTips.title }}</h3>
            <hr class="guide-rule" aria-hidden="true" />
            <ul class="guide-tips">
              <li v-for="(tip, i) in activeTips.tips" :key="i">{{ tip }}</li>
            </ul>
            <p class="guide-foot">Click any option to preview its full rules here.</p>
          </div>
          <p v-else class="detail-empty-text">Click any option to preview its full details here</p>
        </div>
      </aside>

      <!-- Mobile: Detail bottom sheet -->
      <div v-if="previewEntryId" class="mobile-detail-overlay" @click.self="previewEntryId = null">
        <div class="mobile-detail-sheet">
          <button class="mobile-detail-close" @click="previewEntryId = null" aria-label="Close detail panel">&times;</button>
          <EntryDetailDrawer
            :entry-id="previewEntryId"
            :entry-name="previewEntryName"
            :inline="true"
            @close="previewEntryId = null"
          />
        </div>
      </div>
    </template>

    <!-- Customize overlay -->
    <CustomizePanel v-if="showCustomize" @close="showCustomize = false" />

    <!-- New Character confirmation -->
    <div v-if="showNewConfirm" class="confirm-backdrop" @click.self="showNewConfirm = false">
      <div class="confirm-dialog">
        <p class="confirm-text">Start a new character? Any unsaved changes will be lost.</p>
        <div class="confirm-actions">
          <button class="confirm-btn confirm-btn--danger" @click="doNewCharacter">New Character</button>
          <button class="confirm-btn confirm-btn--cancel" @click="showNewConfirm = false">Cancel</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.builder-v3 {
  display: grid;
  /* 480px preview at desktop; the old hard 560 starved the step lists at
   * 1440-1799 (class chips wrapped). Widescreens get the full 560 below. */
  grid-template-columns: 260px 1fr 480px;
  /* Two rows: an auto-sized banner row at the top (only used when the
   * autosave banner is showing — collapses to 0 otherwise) and the main
   * builder row that fills remaining height. Without `auto 1fr`, the
   * banner ended up in the single 1fr row and pushed the rest of the
   * builder out of view (a bug the maintainer spotted in v0.3.023). */
  grid-template-rows: auto 1fr;
  height: 100%;
  overflow: hidden;
  background: var(--bg-primary);
}

/* ── Autosave Banner ──────────────────────────────────────── */
.hb-update-banner {
  border-left: 3px solid var(--accent-gold, #c9a227);
}

.levelup-banner {
  grid-column: 1 / -1;
  padding: var(--space-3) var(--space-4);
  background: rgba(90, 163, 196, 0.1);
  border-bottom: 1px solid rgba(90, 163, 196, 0.3);
}

.levelup-head {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-base);
}

.levelup-dismiss {
  margin-left: auto;
  background: none;
  border: none;
  color: var(--text-secondary);
  cursor: pointer;
  font-size: var(--text-base);
}

.levelup-list {
  list-style: none;
  margin: var(--space-2) 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--text-base);
}

.levelup-list li {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  flex-wrap: wrap;
}

.levelup-go {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: 1px var(--space-2);
  font-size: var(--text-xs);
  cursor: pointer;
}

.levelup-go:hover { border-color: var(--accent); }

.levelup-retrain { color: var(--text-secondary); }

.autosave-banner {
  grid-column: 1 / -1;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-4);
  padding: var(--space-3) var(--space-4);
  background: rgba(196,163,90,0.12);
  border-bottom: 1px solid rgba(196,163,90,0.3);
}

.autosave-text {
  font-size: var(--text-sm);
  color: var(--text-primary);
}

.autosave-name {
  color: var(--accent-gold);
  font-weight: 600;
}

.autosave-actions {
  display: flex;
  gap: var(--space-2);
}

.autosave-btn {
  min-height: 34px;
  padding: var(--space-1) var(--space-3);
  border-radius: var(--border-radius-sm);
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
  border: none;
}
@media (pointer: coarse) { .autosave-btn { min-height: 42px; } }

.autosave-btn--restore {
  background: var(--accent-gold);
  color: var(--accent-ink);
}

.autosave-btn--restore:hover { filter: brightness(1.1); }

.autosave-btn--dismiss {
  background: var(--bg-surface);
  color: var(--text-muted);
  border: 1px solid var(--border-primary);
}

.autosave-btn--dismiss:hover { color: var(--text-primary); }

/* ── Left: Summary ────────────────────────────────────────── */
.builder-summary {
  grid-column: 1;
  background: var(--bg-secondary);
  border-right: 1px solid var(--border-primary);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  box-shadow: inset -8px 0 16px -12px rgba(0,0,0,0.25);
}

.summary-header {
  padding: var(--space-3);
  border-bottom: 1px solid var(--border-primary);
}

/* Toolbar: full-width primary Save, quiet utility row beneath. */
.summary-actions {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}
.act-save { width: 100%; position: relative; }
.save-dot {
  position: absolute;
  top: 5px;
  right: 6px;
  width: 8px;
  height: 8px;
  background: var(--power-encounter);
  border-radius: 50%;
  border: 1px solid var(--bg-secondary);
}
.summary-actions-row {
  display: flex;
  gap: var(--space-1);
}
.summary-actions-row .btn { flex: 1; padding: 0 var(--space-2); }
.summary-actions-row .act-gear { flex: 0 0 34px; padding: 0; }
.summary-actions-row .act-active { color: var(--accent-gold); border-color: rgba(196,163,90,0.4); background: rgba(196,163,90,0.08); }
@media (pointer: coarse) {
  .summary-actions-row .btn { min-height: 42px; }
  .summary-actions-row .act-gear { flex-basis: 42px; }
}
.mobile-save { position: relative; }
.mobile-actions .act-gear { padding: 0; min-width: 34px; }

.import-report-overlay {
  position: fixed; inset: 0; z-index: 500;
  background: rgba(0,0,0,0.6);
  display: flex; align-items: center; justify-content: center;
}
.import-report {
  width: min(460px, 92vw); max-height: 80vh; overflow-y: auto;
  background: var(--bg-secondary, #1c1c1e);
  border: 1px solid var(--accent, #c4a35a);
  border-radius: var(--border-radius-lg); padding: 18px 20px;
}
.import-report h3 { margin: 0 0 10px; }
.ir-line { margin: 6px 0; font-size: var(--text-base); }
.ir-good { color: var(--accent-green, #2ecc71); }
.ir-warn { color: var(--accent-amber); }
.ir-list { margin: 4px 0 8px; padding-left: 18px; font-size: var(--text-sm); color: var(--text-muted, #999); }
.ir-type { opacity: 0.7; }
.ir-close {
  margin-top: 10px; padding: 6px 18px;
  background: var(--accent, #c4a35a); color: var(--accent-ink);
  border: none; border-radius: var(--border-radius); font-weight: 700; cursor: pointer;
}


/* ── Center: Tabs + Content + Action Bar ──────────────────── */
.builder-center {
  grid-column: 2;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  /* S11 (E6, lf9l1MjD): a grid item defaults to min-width:auto, so a long nowrap character name in the
     mobile bar widened this whole column to the name (847px at 390 wide) and the steps were clipped off
     the right edge. min-width:0 lets the column stay the viewport wide and the name ellipsize. */
  min-width: 0;
}

.step-tabs-wrap {
  position: relative;
  flex-shrink: 0;
}

.step-tabs {
  display: flex;
  /* ONE line, always (the maintainer on the wrap experiment: "looks awful") —
     labels are short and tabs compact enough to FIT at common widths,
     and the rare overflow scrolls with the VISIBLE gold chevrons (the
     original sin was an invisible fade, not the scroll itself). */
  flex-wrap: nowrap;
  overflow-x: auto;
  -webkit-overflow-scrolling: touch;
  scrollbar-width: none;
  border-bottom: 1px solid var(--border-primary);
  background: var(--bg-secondary);
  flex-shrink: 0;
  position: relative;
}

.tabs-fade {
  position: absolute;
  top: 0;
  bottom: 1px; /* keep the bar's bottom border crisp */
  width: 34px;
  pointer-events: none;
  z-index: 2;
  display: flex;
  align-items: center;
  color: var(--accent-gold, #c9a227);
  font-size: var(--text-lg);
  font-weight: 700;
}
.tabs-fade--left {
  left: 0;
  background: linear-gradient(90deg, var(--bg-primary), transparent);
  justify-content: flex-start;
  padding-left: 2px;
}
.tabs-fade--right {
  right: 0;
  background: linear-gradient(270deg, var(--bg-primary), transparent);
  justify-content: flex-end;
  padding-right: 2px;
}

.step-tabs::after {
  content: '';
  position: absolute;
  bottom: 0;
  left: 0;
  right: 0;
  height: 1px;
  background: linear-gradient(90deg, transparent, rgba(196,163,90,0.15) 20%, rgba(196,163,90,0.15) 80%, transparent);
}

.step-tabs::-webkit-scrollbar { display: none; }

.step-tab {
  /* Compact enough that all 8 steps fit ONE line at 1440 with the
     number chips (12px sides, 0.8rem label). */
  padding: var(--space-2) 12px;
  border: none;
  border-bottom: 2px solid transparent;
  background: none;
  color: var(--text-muted);
  font-size: var(--text-sm);
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: color 0.18s ease, border-color 0.18s ease, background 0.18s ease;
  min-height: 44px;
  display: flex;
  align-items: center;
  position: relative;
}

.step-tab:hover {
  color: var(--text-primary);
  background: rgba(196,163,90,0.04);
}

.step-tab.active {
  color: var(--accent-gold);
  background: rgba(196,163,90,0.08);
  border-bottom-color: var(--accent-gold);
  font-weight: 600;
}

.step-content {
  flex: 1;
  overflow-y: auto;
  overflow-x: hidden;
  padding: var(--space-4);
  min-height: 0;
}

/* Step header: the display face gives each step a real title — steps used
 * to just start with controls, which read as unfinished. */
.step-header {
  margin-bottom: var(--space-4);
  padding-bottom: var(--space-3);
  border-bottom: 1px solid var(--border-subtle);
}
.step-title {
  margin: 0;
  font-family: var(--font-display);
  font-size: var(--text-xl);
  font-weight: 700;
  color: var(--text-primary);
  letter-spacing: 0.01em;
}
.step-hint {
  margin: 2px 0 0;
  font-size: var(--text-sm);
  color: var(--text-muted);
}

/* ── Stepper chrome (design pass 2026-08-22): numbered states + a gold
 * progress rail — the strip used to read as 2010 browser tabs. ── */
.tab-num {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 16px;
  height: 16px;
  margin-right: 6px;
  border-radius: 50%;
  font-size: var(--text-3xs);
  font-weight: 700;
  border: 1px solid var(--border-primary);
  color: var(--text-muted);
  background: var(--bg-primary);
  transition: background 0.2s ease, color 0.2s ease, border-color 0.2s ease;
  flex-shrink: 0;
}
.step-tab.active .tab-num {
  background: var(--accent-gold);
  border-color: var(--accent-gold);
  color: var(--accent-ink);
}
/* 0.8.292: a step with a required pick still open shows "!" — the step NUMBER read as a
   count of what was missing ("the Race tab says 2"). */
.step-tab .tab-num.needs {
  background: rgba(232, 168, 56, 0.18);
  border-color: rgba(232, 168, 56, 0.7);
  color: var(--accent-gold);
}
.step-tab.done .tab-num {
  background: rgba(91, 189, 114, 0.15);
  border-color: rgba(91, 189, 114, 0.5);
  color: var(--accent-green, #5bbd72);
}
.step-tab.done:not(.active) { color: var(--text-secondary); }

.tabs-progress {
  height: 2px;
  background: var(--bg-primary);
  overflow: hidden;
}
.tabs-progress-fill {
  height: 100%;
  background: linear-gradient(90deg, rgba(196,163,90,0.55), var(--accent-gold));
  transition: width 0.45s ease;
}

/* ── Action Bar (bottom, always visible) ──────────────────── */
.action-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--border-primary);
  background: var(--bg-secondary);
  flex-shrink: 0;
  gap: var(--space-3);
  box-shadow: 0 -4px 12px -4px rgba(0,0,0,0.2);
}

.action-bar-spacer {
  flex: 1;
}

/* The finish-line moment: every required pick made. */
.ready-pill {
  margin-right: var(--space-3);
  align-self: center;
  padding: 6px 16px;
  border: 1px solid rgba(91, 189, 114, 0.55);
  border-radius: 999px;
  background: rgba(91, 189, 114, 0.1);
  color: var(--accent-green, #5bbd72);
  font-size: var(--text-xs);
  font-weight: 700;
  cursor: pointer;
  transition: background 0.15s ease, transform 0.15s ease;
}
.ready-pill:hover { background: rgba(91, 189, 114, 0.2); transform: translateY(-1px); }
/* 0.8.357 (P3): between Back and Continue on a phone the pill had three lines of small words; there it says what
   it does — "View Sheet" — and the green and the tick say the rest. */
.ready-pill { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
@media (max-width: 520px) {
  .ready-pill { margin-right: var(--space-2); padding: 6px 12px; min-height: 40px; }
  .ready-pill__long { display: none; }
  /* With the pill beside it, "Continue: Abilities →" ran 8px past the edge of a 390px screen (found on the live
     site by the phone walk, minutes after 0.8.357 went out). Beside the pill the button says where it goes. */
  .btn-continue--quiet { padding-left: var(--space-3); padding-right: var(--space-3); }
  .btn-continue--quiet .btn-continue__lead { display: none; }
}

/* Continue steps back when the ready pill is the star. */
.btn-continue--quiet {
  background: none;
  border: 1px solid var(--border-primary);
  color: var(--text-secondary);
  font-weight: 600;
}
.btn-continue--quiet:hover { border-color: var(--text-muted); color: var(--text-primary); }

/* ── Step transition: content glides in instead of snapping. ── */
.step-anim { min-height: 100%; }
.step-swap-enter-active { transition: opacity 0.16s ease, transform 0.16s ease; }
.step-swap-leave-active { transition: opacity 0.11s ease; }
.step-swap-enter-from { opacity: 0; transform: translateY(6px); }
.step-swap-leave-to { opacity: 0; }
@media (prefers-reduced-motion: reduce) {
  .step-swap-enter-active, .step-swap-leave-active { transition: none; }
  .step-swap-enter-from { transform: none; }
  .tabs-progress-fill { transition: none; }
}

/* ── Field-guide resting state for the preview pane. ── */
.guide-card {
  max-width: 340px;
  width: 100%;
  padding: var(--space-4) var(--space-4) var(--space-3);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  background: linear-gradient(180deg, rgba(196,163,90,0.05), transparent 45%), var(--bg-surface, #1c1c1e);
  text-align: left;
}
.guide-kicker {
  margin: 0 0 4px;
  font-size: var(--text-3xs);
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--accent-gold);
}
.guide-title {
  margin: 0 0 10px;
  font-family: var(--font-display, Georgia, serif);
  font-size: var(--text-lg2);
  color: var(--text-primary);
}
.guide-rule {
  border: none;
  height: 1px;
  margin: 0 0 12px;
  background: linear-gradient(90deg, rgba(196,163,90,0.4), transparent);
}
.guide-tips {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.guide-tips li {
  position: relative;
  padding-left: 18px;
  font-size: var(--text-xs);
  line-height: 1.55;
  color: var(--text-secondary);
}
.guide-tips li::before {
  content: '✦';
  position: absolute;
  left: 0;
  top: 1px;
  color: var(--accent-gold);
  opacity: 0.7;
  font-size: var(--text-3xs);
}
.guide-foot {
  margin: 14px 0 0;
  font-size: var(--text-2xs);
  color: var(--text-muted);
  font-style: italic;
}

.whats-left { position: relative; margin-right: var(--space-3); align-self: center; }
.whats-left-chip {
  padding: 4px 12px;
  background: none;
  border: 1px solid var(--border-primary);
  border-radius: 999px;
  color: var(--text-muted);
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
}
.whats-left-chip:hover, .whats-left-chip[aria-expanded="true"] {
  border-color: var(--accent-gold);
  color: var(--accent-gold);
}
.whats-left-pop {
  position: absolute;
  bottom: calc(100% + 8px);
  right: 0;
  min-width: 200px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
  padding: 4px;
  z-index: 40;
  display: flex;
  flex-direction: column;
}
.whats-left-item {
  padding: 8px 12px;
  background: none;
  border: none;
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary);
  font-size: var(--text-sm);
  text-align: left;
  cursor: pointer;
  white-space: nowrap;
}
.whats-left-item:hover { background: var(--bg-hover); color: var(--text-primary); }

.signin-nudge {
  margin-right: var(--space-3);
  padding: 6px 14px;
  background: none;
  border: 1px dashed color-mix(in srgb, var(--accent-gold) 50%, transparent);
  border-radius: var(--border-radius-sm);
  color: var(--accent-gold);
  font-size: var(--text-xs);
  cursor: pointer;
  align-self: center;
}
.signin-nudge:hover { background: color-mix(in srgb, var(--accent-gold) 10%, transparent); }

.btn-continue {
  padding: var(--space-2) var(--space-5);
  min-height: 44px;
  background: var(--accent-gold);
  color: var(--accent-ink);
  border: none;
  border-radius: var(--border-radius);
  font-weight: 600;
  font-size: var(--text-sm);
  cursor: pointer;
  white-space: nowrap;
  flex-shrink: 0;
}

.btn-continue:hover { filter: brightness(1.1); }

/* When both View Sheet and Save show, keep them side by side and let the
 * primary (View Sheet) stay gold while Save reads as secondary. */
.action-bar .btn-continue + .btn-continue { margin-left: var(--space-2); }
.btn-finish {
  background: var(--bg-surface);
  color: var(--text-primary);
  border: 1px solid var(--accent-gold);
}

.btn-prev {
  padding: var(--space-2) var(--space-3);
  background: var(--bg-surface);
  color: var(--text-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
  min-height: 44px;
}
.btn-prev:hover {
  background: var(--bg-hover);
  color: var(--text-primary);
}

/* ── Right: Detail Panel ──────────────────────────────────── */
.builder-detail {
  position: relative;
  grid-column: 3;
  background: var(--bg-secondary);
  border-left: 1px solid var(--border-primary);
  overflow-y: auto;
  box-shadow: inset 8px 0 16px -12px rgba(0,0,0,0.25);
}

.detail-collapse-btn {
  display: none;
  position: absolute;
  top: var(--space-3);
  left: calc(-1 * var(--space-1));
  transform: translateX(-100%);
  width: 24px;
  height: 40px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-right: none;
  border-radius: 4px 0 0 4px;
  color: var(--text-muted);
  cursor: pointer;
  align-items: center;
  justify-content: center;
  z-index: 1;
}
.detail-collapse-btn:hover {
  color: var(--text-primary);
  background: var(--bg-hover);
}

.detail-content {
  display: flex;
  flex-direction: column;
}

.detail-power-card {
  padding: var(--space-3);
  flex-shrink: 0;
}

.detail-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: var(--text-muted);
  gap: var(--space-2);
  padding: var(--space-8);
}

.detail-empty-ornament {
  color: var(--accent-gold);
  opacity: 0.35;
  margin-bottom: var(--space-2);
}

.detail-empty-text {
  font-size: var(--text-sm);
  font-weight: 500;
  color: var(--text-secondary);
}

.detail-empty-hint {
  font-size: var(--text-xs);
  color: var(--text-muted);
}

.detail-empty-key {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 18px;
  height: 18px;
  border: 1px solid var(--border-primary);
  border-radius: 50%;
  font-size: var(--text-3xs);
  font-weight: 600;
  color: var(--text-secondary);
  vertical-align: middle;
}

/* ── Build Preview ────────────────────────────────────────── */
.build-preview-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.build-preview-header {
  padding: var(--space-4) var(--space-5);
  border-bottom: 1px solid var(--border-primary);
}

.build-preview-title {
  font-size: var(--text-xl);
  font-weight: 700;
  color: var(--text-primary);
}

.build-preview-subtitle {
  font-size: var(--text-sm);
  color: var(--text-muted);
  margin-top: 2px;
}

.build-preview-body {
  flex: 1;
  overflow-y: auto;
  padding: var(--space-5);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.build-preview-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.build-preview-label {
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--accent-gold);
}

.build-preview-value {
  font-size: var(--text-sm);
  color: var(--text-primary);
  line-height: 1.5;
}

.build-preview-suggested {
  white-space: pre-line;
}

/* ── Loading / Error ──────────────────────────────────────── */
.builder-loading,
.builder-error {
  grid-column: 1 / -1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: var(--space-4);
  color: var(--text-secondary);
}

.loading-spinner {
  width: 40px;
  height: 40px;
  border: 3px solid var(--border-primary);
  border-top-color: var(--accent-gold);
  border-radius: 50%;
  animation: spin 0.8s linear infinite;
}

@keyframes spin { to { transform: rotate(360deg); } }

.btn-primary {
  padding: var(--space-2) var(--space-4);
  background: var(--accent-gold);
  color: var(--accent-ink);
  border: none;
  border-radius: var(--border-radius);
  font-weight: 600;
  cursor: pointer;
}

/* ── Mobile bar + overlays (hidden on desktop/laptop) ──────── */
.mobile-bar { display: none; }
.mobile-summary-overlay { display: none; }
.mobile-detail-overlay { display: none; }

/* Mobile summary close button — visible on both phone and tablet */
.mobile-summary-close {
  position: absolute;
  top: var(--space-2);
  right: var(--space-2);
  display: flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  background: var(--bg-surface);
  color: var(--accent-gold);
  border: 1px solid rgba(196, 163, 90, 0.3);
  border-radius: 50%;
  cursor: pointer;
  z-index: 2;
  transition: all 0.15s ease;
}
.mobile-summary-close:hover {
  background: rgba(196, 163, 90, 0.15);
  border-color: var(--accent-gold);
}

/* ── Widescreen (1800+): roomy preview ── */
@media (min-width: 1800px) {
  .builder-v3 {
    /* 640px preview + a readable-measure cap on the step lists: at
     * 1920 the old proportions left ~550px of dead air in the preview
     * while list rows stretched past comfortable scanning width
     * (UX audit 2026-08-22). Immersive picking keeps the full width. */
    grid-template-columns: 280px 1fr 640px;
  }
  .builder-v3:not(.immersive) .step-content {
    max-width: 1080px;
    width: 100%;
    margin: 0 auto;
  }
}

/* ── Immersive picking: detail pane yields all its width to the cards.
   Only relevant ≥1024 — below that the layout is single-column anyway. ── */
@media (min-width: 1024px) {
  .builder-v3.immersive {
    grid-template-columns: 240px 1fr 0 !important;
  }
}
.builder-v3.immersive .builder-detail { display: none; }

/* ── Laptop (1024–1439): narrower detail panel, collapsible ── */
@media (min-width: 1024px) and (max-width: 1439px) {
  .builder-v3 {
    grid-template-columns: 210px 1fr 300px;
  }

  .builder-v3.detail-collapsed {
    grid-template-columns: 220px 1fr 40px;
  }

  .builder-detail.collapsed {
    overflow: hidden;
    padding: 0;
  }

  .builder-detail.collapsed .detail-content,
  .builder-detail.collapsed .detail-empty,
  .builder-detail.collapsed .build-preview-panel {
    display: none;
  }

  .detail-collapse-btn {
    display: flex;
  }
}

/* ── Tablet (768–1023): 2-column with overlay detail ── */
@media (min-width: 768px) and (max-width: 1023px) {
  .builder-v3 {
    grid-template-columns: 1fr;
    grid-template-rows: auto auto 1fr;
  }

  .builder-summary {
    display: none;
  }

  .builder-detail {
    display: none;
  }

  .mobile-bar {
    min-width: 0;
    max-width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--space-2) var(--space-3);
    background: var(--bg-secondary);
    border-bottom: 1px solid var(--border-primary);
    gap: var(--space-2);
    flex-shrink: 0;
  }

  .mobile-char-info {
    flex: 1 1 auto;
    overflow: hidden;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    cursor: pointer;
    min-width: 0;
    padding: var(--space-2) var(--space-3);
    border-radius: var(--border-radius-sm);
    border: 1px solid rgba(196, 163, 90, 0.25);
    background: rgba(196, 163, 90, 0.04);
    transition: all 0.15s ease;
    min-height: 44px;
  }

  .mobile-char-info:hover,
  .mobile-char-info:focus-visible {
    background: rgba(196, 163, 90, 0.10);
    border-color: rgba(196, 163, 90, 0.5);
    outline: none;
  }

  .mobile-char-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }

  .mobile-char-name {
    font-size: var(--text-base);
    font-weight: 700;
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: 1.2;
  }

  .mobile-char-detail {
    font-size: var(--text-sm);
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: 1.2;
  }

  .mobile-char-chevron {
    color: var(--accent-gold);
    flex-shrink: 0;
  }

  .mobile-actions {
    display: flex;
    gap: var(--space-2);
    flex-shrink: 0;
  }

  /* Summary: left drawer overlay */
  .mobile-summary-overlay {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 999;
    background: rgba(0,0,0,0.5);
  }

  .mobile-summary-sheet {
    position: absolute;
    top: 0;
    left: 0;
    width: 320px;
    max-width: 85vw;
    height: 100%;
    background: var(--bg-secondary);
    overflow-y: auto;
    box-shadow: 4px 0 20px rgba(0,0,0,0.3);
    padding: var(--space-3);
  }

  /* Detail: right-side drawer overlay (not bottom sheet) */
  .mobile-detail-overlay {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 999;
    background: rgba(0,0,0,0.5);
  }

  .mobile-detail-sheet {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    left: auto;
    width: 420px;
    max-width: 65vw;
    max-height: none;
    background: var(--bg-secondary);
    border-left: 1px solid var(--border-primary);
    border-radius: 0;
    overflow-y: auto;
    box-shadow: -4px 0 20px rgba(0,0,0,0.3);
    padding: var(--space-4);
  }

  .mobile-detail-close {
    position: sticky;
    top: 0;
    float: right;
    background: var(--bg-surface);
    border: 1px solid var(--border-primary);
    border-radius: 50%;
    width: 36px;
    height: 36px;
    color: var(--text-muted);
    font-size: var(--text-2xl);
    cursor: pointer;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .mobile-detail-close:hover { color: var(--text-primary); }

  .builder-center {
    grid-column: 1;
  }

  .step-tabs {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    padding: 0 var(--space-2);
  }
  .step-tabs::-webkit-scrollbar { display: none; }

  .step-tab {
    white-space: nowrap;
    flex-shrink: 0;
  }
}

/* ── Phone (<768): single column with overlays ── */
@media (max-width: 767px) {
  .builder-v3 {
    grid-template-columns: 1fr;
    grid-template-rows: auto auto 1fr;
  }

  .builder-summary {
    display: none;
  }

  .builder-detail {
    display: none;
  }

  .mobile-bar {
    min-width: 0;
    max-width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: var(--space-1) var(--space-2);
    background: var(--bg-secondary);
    border-bottom: 1px solid var(--border-primary);
    gap: var(--space-2);
    flex-shrink: 0;
  }

  .mobile-char-info {
    flex: 1 1 auto;
    overflow: hidden;
    display: flex;
    align-items: center;
    gap: var(--space-2);
    cursor: pointer;
    min-width: 0;
    padding: var(--space-1) var(--space-2);
    border-radius: var(--border-radius-sm);
    border: 1px solid rgba(196, 163, 90, 0.25);
    background: rgba(196, 163, 90, 0.04);
    transition: all 0.15s ease;
    min-height: 44px;
  }

  .mobile-char-info:hover,
  .mobile-char-info:focus-visible {
    background: rgba(196, 163, 90, 0.10);
    border-color: rgba(196, 163, 90, 0.5);
    outline: none;
  }

  .mobile-char-text {
    display: flex;
    flex-direction: column;
    min-width: 0;
    flex: 1;
  }

  .mobile-char-name {
    font-size: var(--text-sm);
    font-weight: 700;
    color: var(--text-primary);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: 1.2;
  }

  .mobile-char-detail {
    font-size: var(--text-xs);
    color: var(--text-muted);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    line-height: 1.2;
  }

  .mobile-char-chevron {
    color: var(--accent-gold);
    flex-shrink: 0;
  }

  .mobile-actions {
    display: flex;
    gap: var(--space-1);
    flex-shrink: 0;
  }

  /* Summary: full-width left drawer */
  .mobile-summary-overlay {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 999;
    background: rgba(0,0,0,0.5);
  }

  .mobile-summary-sheet {
    position: absolute;
    top: 0;
    left: 0;
    width: 100vw;
    max-width: 100vw;
    height: 100%;
    background: var(--bg-secondary);
    overflow-y: auto;
    box-shadow: 4px 0 20px rgba(0,0,0,0.3);
    padding: var(--space-3);
  }

  /* Detail: bottom sheet */
  .mobile-detail-overlay {
    display: block;
    position: fixed;
    inset: 0;
    z-index: 999;
    background: rgba(0,0,0,0.5);
  }

  .mobile-detail-sheet {
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    max-height: 80vh;
    background: var(--bg-secondary);
    border-top: 1px solid var(--border-primary);
    border-radius: 12px 12px 0 0;
    overflow-y: auto;
    box-shadow: 0 -4px 20px rgba(0,0,0,0.3);
    padding: var(--space-3);
  }

  .mobile-detail-close {
    position: sticky;
    top: 0;
    float: right;
    background: var(--bg-surface);
    border: 1px solid var(--border-primary);
    border-radius: var(--border-radius-sm);
    width: 44px;
    height: 44px;
    color: var(--text-muted);
    font-size: var(--text-2xl);
    cursor: pointer;
    z-index: 1;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .mobile-detail-close:hover { color: var(--text-primary); }

  .builder-center {
    grid-column: 1;
  }

  .step-tabs {
    overflow-x: auto;
    -webkit-overflow-scrolling: touch;
    scrollbar-width: none;
    padding: 0 var(--space-2);
    gap: 0;
  }
  .step-tabs::-webkit-scrollbar { display: none; }

  .step-tab {
    white-space: nowrap;
    flex-shrink: 0;
    padding: var(--space-2) var(--space-2);
    font-size: var(--text-xs);
  }

  .step-content {
    padding: var(--space-2);
  }

  .action-bar {
    padding: var(--space-2);
  }
}

/* ── Landscape phone ──
 * min-aspect-ratio instead of orientation: an open on-screen keyboard
 * shrinks the visual height below the width, so portrait-with-keyboard
 * reported as "landscape" and the detail/summary sheets became 50vw side
 * panels mid-typing ("screen splits vertically when the
 * keyboard is up"). True landscape phones are ≥13/9; keyboard-up portrait
 * stays well under it. */
@media (max-width: 767px) and (min-aspect-ratio: 13/9) {
  .mobile-detail-sheet {
    max-height: 60vh;
    max-width: 50vw;
    right: 0;
    left: auto;
    border-radius: 12px 0 0 0;
  }

  .mobile-summary-sheet {
    width: 280px;
    max-width: 40vw;
  }

  .step-content {
    min-height: 0;
    overflow-y: auto;
  }
}

/* ── Load Panel (replaces summary) ────────────────────────── */
.load-panel {
  flex: 1;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}

.load-panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3);
  border-bottom: 1px solid var(--border-primary);
  flex-shrink: 0;
}

.load-panel-title {
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--text-primary);
  margin: 0;
}

.load-panel-close {
  background: none;
  border: none;
  color: var(--text-muted);
  font-size: var(--text-lg2);
  cursor: pointer;
  line-height: 1;
}
.load-panel-close:hover { color: var(--text-primary); }

.load-panel-loading, .load-panel-empty {
  padding: var(--space-4);
  text-align: center;
  color: var(--text-muted);
  font-size: var(--text-sm);
}

.load-panel-list {
  display: flex;
  flex-direction: column;
  flex: 1;
  overflow-y: auto;
}

.load-panel-row { display: flex; align-items: stretch; gap: 4px; }
.load-panel-row .load-panel-item { flex: 1; min-width: 0; }
.load-item-delete {
  background: none; border: none; color: var(--text-muted);
  padding: 0 10px; cursor: pointer; border-radius: var(--border-radius-sm);
  flex-shrink: 0;
}
.load-item-delete:hover { color: var(--accent-red, #d95b5b); background: rgba(217,91,91,0.1); }

.load-panel-item {
  display: flex;
  flex-direction: column;
  padding: var(--space-3);
  border: none;
  border-bottom: 1px solid var(--border-subtle);
  background: none;
  cursor: pointer;
  text-align: left;
  color: var(--text-primary);
}
.load-panel-item:hover { background: var(--bg-hover); }

.load-item-name {
  font-size: var(--text-sm);
  font-weight: 600;
}

.load-item-meta {
  display: flex;
  gap: var(--space-2);
  font-size: var(--text-xs);
  color: var(--text-muted);
  margin-top: 2px;
}

/* ── Confirm Dialog ──────────────────────────────────────── */
.confirm-backdrop {
  position: fixed;
  inset: 0;
  z-index: 1000;
  background: rgba(0,0,0,0.5);
  display: flex;
  align-items: center;
  justify-content: center;
}

.confirm-dialog {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  padding: var(--space-5);
  max-width: 360px;
  box-shadow: 0 8px 32px rgba(0,0,0,0.4);
}

.confirm-text {
  font-size: var(--text-sm);
  color: var(--text-primary);
  margin: 0 0 var(--space-4);
  line-height: 1.5;
}

.confirm-actions {
  display: flex;
  gap: var(--space-2);
  justify-content: flex-end;
}

.confirm-btn {
  padding: var(--space-2) var(--space-4);
  border-radius: var(--border-radius-sm);
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
  border: 1px solid transparent;
}

.confirm-btn--danger {
  background: rgba(217,91,91,0.15);
  border-color: rgba(217,91,91,0.4);
  color: var(--power-encounter);
}
.confirm-btn--danger:hover { background: rgba(217,91,91,0.25); }

.confirm-btn--cancel {
  background: var(--bg-surface);
  border-color: var(--border-primary);
  color: var(--text-secondary);
}
.confirm-btn--cancel:hover { background: var(--bg-hover); }

/* ── Short viewports (phone landscape ≤520px tall) ─────────────────────
 * The viewport-capped builder left a ~150px sliver for step content with
 * the footer eating the rest of the screen. Let the page flow and scroll
 * normally; steps pin their commit controls to the screen instead. */
@media (max-height: 520px) {
  .builder-v3 {
    height: auto;
    overflow: visible;
  }
  .builder-center { overflow: visible; }
  .step-content { overflow: visible; }
  /* The flow-and-scroll mode above forgot the Back/Continue bar — on a
   * landscape phone it sat below 48 class rows (~11 screens of scroll,
   * UX audit 2026-08-22). Pin it to the viewport bottom instead. */
  .action-bar {
    position: sticky;
    bottom: 0;
    z-index: 20;
  }
}

</style>
