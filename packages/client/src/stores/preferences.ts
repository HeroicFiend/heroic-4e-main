/**
 * User preferences store.
 * Persisted to localStorage.
 */
import { defineStore } from 'pinia';
import { ref, watch } from 'vue';
import { STORAGE_KEYS } from '../constants.js';
import { normalizeSourcePresets, type SourcePreset } from '../utils/sourcePresets.js';

const STORAGE_KEY = STORAGE_KEYS.PREFERENCES;

function loadPrefs(): Record<string, unknown> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch { return {}; }
}

function savePrefs(prefs: Record<string, unknown>) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
}

export const usePreferencesStore = defineStore('preferences', () => {
  const stored = loadPrefs();
  const showHomebrew = ref<boolean>(stored.showHomebrew === true);
  const disabledSources = ref<string[]>(Array.isArray(stored.disabledSources) ? stored.disabledSources as string[] : []);
  // Default ON — most users don't want to see e.g. Skill Training (Athletics)
  // when they already trained Athletics. Toggle lives in FeatsStep.
  const hideRedundantFeats = ref<boolean>(stored.hideRedundantFeats !== false);
  // Default ON — most users want a clean list of takeable feats; ineligible
  // ones (wrong race, wrong class, prereqs unmet) just add visual noise.
  // Toggle off to see what's blocked and why (eligibilityNote tooltip).
  const hideIneligibleFeats = ref<boolean>(stored.hideIneligibleFeats !== false);
  // 0.8.339 (p30opQRd): a feat whose prerequisite the checker could not settle ("you have a
  // spellscar", "any arcane class") stays listed with a ? — this hides those too. Default OFF: a feat the
  // character may well qualify for should not vanish by default.
  const hideUncertainFeats = ref<boolean>(stored.hideUncertainFeats === true);
  // Community request: some tables ban Essentials classes/feats outright.
  const hideEssentialsClasses = ref<boolean>(stored.hideEssentialsClasses === true);
  const hideEssentialsFeats = ref<boolean>(stored.hideEssentialsFeats === true);
  // Homebrew OVERRIDES of official content (RemoveNodes/DeleteElement/
  // Obsolete from .part fix-files). Default ON; the Sources modal pins an
  // "Overrides" row with a ⚠ + this toggle whenever any are installed —
  // own-view only, easy to switch off (the maintainer's policy, 2026-07-23).
  const overridesEnabled = ref<boolean>(stored.overridesEnabled !== false);
  // Feats that modify a specific power surface on that power's sheet card
  // (a user's three modes): 'off' | 'name' (default) | 'full'.
  const powerCardFeatMode = ref<'off' | 'name' | 'full'>(
    stored.powerCardFeatMode === 'off' || stored.powerCardFeatMode === 'full'
      ? stored.powerCardFeatMode : 'name');
  // VTT/map ambient particles (rain, fog, birds…). The viewer's setting
  // always wins over what the DM authored ("please with an off
  // switch"). Unset default: phones/tablets start reduced (battery),
  // prefers-reduced-motion starts reduced, desktop starts on.
  const defaultAmbient = (): 'on' | 'reduced' | 'off' => {
    try {
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'reduced';
      if (window.matchMedia('(pointer: coarse)').matches) return 'reduced';
    } catch { /* SSR/very old browsers */ }
    return 'on';
  };
  const ambientEffects = ref<'on' | 'reduced' | 'off'>(
    stored.ambientEffects === 'on' || stored.ambientEffects === 'reduced' || stored.ambientEffects === 'off'
      ? stored.ambientEffects : defaultAmbient());

  // Power picker: full 4e cards for every candidate, or a scannable list.
  // "showing the entire cards should be an option rather than
  // mandatory." Cards stay the default — that is what the step has always
  // done — and the compact list is one click away.
  const powerPickerView = ref<'cards' | 'compact'>(
    stored.powerPickerView === 'compact' ? 'compact' : 'cards');
  // A user's second ask — "an option to just show on utilities usage": while
  // the compact list is on, utility powers still render as cards.
  const powerPickerCardsForUtility = ref<boolean>(stored.powerPickerCardsForUtility === true);

  watch(powerPickerView, (val) => {
    const prefs = loadPrefs();
    prefs.powerPickerView = val;
    savePrefs(prefs);
  });
  watch(powerPickerCardsForUtility, (val) => {
    const prefs = loadPrefs();
    prefs.powerPickerCardsForUtility = val;
    savePrefs(prefs);
  });

  // Default ON — pinned (★) compendium entries float to the top of builder
  // pickers. A user asked for the off switch ("floating to the top
  // should be an option"). Toggle lives on the profile Preferences card.
  const hoistPinned = ref<boolean>(stored.hoistPinned !== false);

  // Delve pacing: how long the run overlay holds each declaration/result
  // beat before moving on. 'relaxed' is the new default — the old fixed
  // pace outran readers when a companion kicked off a cascade
  // (HQw8nAXv); Continue on the banner still skips ahead
  // instantly, so a faster reader loses nothing.
  // S9 (C8, OmcAgcqR): 'wait' — "Wait for me": no beat advances until you Continue it, and the dungeon
  // holds its next action while a banner is up.
  const delvePace = ref<'relaxed' | 'normal' | 'brisk' | 'wait'>(
    stored.delvePace === 'relaxed' || stored.delvePace === 'normal' || stored.delvePace === 'brisk' || stored.delvePace === 'wait'
      ? stored.delvePace : 'relaxed');

  watch(delvePace, (val) => {
    const prefs = loadPrefs();
    prefs.delvePace = val;
    savePrefs(prefs);
  });

  // Reaction windows (Session F, ticket HQw8nAXv): the window scales with
  // the pace (Relaxed 13 s / Normal 8 s / Brisk 5 s) and this adds seconds
  // on top for a player who wants longer to read what just happened. Hold
  // still stops the clock outright.
  const delveReactionExtra = ref<0 | 5 | 10>(
    stored.delveReactionExtra === 5 || stored.delveReactionExtra === 10 ? stored.delveReactionExtra : 0);

  watch(delveReactionExtra, (val) => {
    const prefs = loadPrefs();
    prefs.delveReactionExtra = val;
    savePrefs(prefs);
  });

  watch(hoistPinned, (val) => {
    const prefs = loadPrefs();
    prefs.hoistPinned = val;
    savePrefs(prefs);
  });

  watch(showHomebrew, (val) => {
    const prefs = loadPrefs();
    prefs.showHomebrew = val;
    savePrefs(prefs);
  });

  watch(disabledSources, (val) => {
    const prefs = loadPrefs();
    prefs.disabledSources = val;
    savePrefs(prefs);
  }, { deep: true });

  // 0.8.369 (WHpMxJ74): named presets of the Sources choices, kept beside them (utils/sourcePresets.ts).
  const sourcePresets = ref<SourcePreset[]>(normalizeSourcePresets(stored.sourcePresets));
  watch(sourcePresets, (val) => {
    const prefs = loadPrefs();
    prefs.sourcePresets = normalizeSourcePresets(val);
    savePrefs(prefs);
  }, { deep: true });

  watch(hideEssentialsClasses, (val) => {
    const prefs = loadPrefs();
    prefs.hideEssentialsClasses = val;
    savePrefs(prefs);
  });
  watch(hideEssentialsFeats, (val) => {
    const prefs = loadPrefs();
    prefs.hideEssentialsFeats = val;
    savePrefs(prefs);
  });

  watch(hideRedundantFeats, (val) => {
    const prefs = loadPrefs();
    prefs.hideRedundantFeats = val;
    savePrefs(prefs);
  });

  watch(hideIneligibleFeats, (val) => {
    const prefs = loadPrefs();
    prefs.hideIneligibleFeats = val;
    savePrefs(prefs);
  });

  watch(hideUncertainFeats, (val) => {
    const prefs = loadPrefs();
    prefs.hideUncertainFeats = val;
    savePrefs(prefs);
  });

  watch(overridesEnabled, (val) => {
    const prefs = loadPrefs();
    prefs.overridesEnabled = val;
    savePrefs(prefs);
  });

  watch(powerCardFeatMode, (val) => {
    const prefs = loadPrefs();
    prefs.powerCardFeatMode = val;
    savePrefs(prefs);
  });

  watch(ambientEffects, (val) => {
    const prefs = loadPrefs();
    prefs.ambientEffects = val;
    savePrefs(prefs);
  });

  // 0.8.363 (cPqkTY5A): the attack effects on the map (the attacker's pulse, a target's flash, spark or
  // "miss" — engine/fx/attackEffects.ts) have their own off switch, apart from the weather and the rest of the ambient
  // effects. On unless turned off; Reduced motion still comes from "Ambient effects" and the OS setting.
  const attackEffects = ref<boolean>(stored.attackEffects !== false);
  watch(attackEffects, (val) => {
    const prefs = loadPrefs();
    prefs.attackEffects = val;
    savePrefs(prefs);
  });

  // 0.8.363 (mKZD36FJ): the sheets' "Basic Actions" group (the five basic attacks and Second Wind) starts
  // collapsed; opening it once keeps it open on every sheet view (utils/basicActions.ts).
  const basicActionsOpen = ref<boolean>(stored.basicActionsOpen === true);
  watch(basicActionsOpen, (val) => {
    const prefs = loadPrefs();
    prefs.basicActionsOpen = val;
    savePrefs(prefs);
  });

  return { basicActionsOpen, showHomebrew, powerPickerView, powerPickerCardsForUtility, disabledSources, sourcePresets, hideRedundantFeats, hideIneligibleFeats, hideUncertainFeats, hideEssentialsClasses, hideEssentialsFeats, overridesEnabled, powerCardFeatMode, ambientEffects, attackEffects, hoistPinned, delvePace, delveReactionExtra };
});
