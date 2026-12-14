/**
 * 0.8.369 (WHpMxJ74): the person's Sources choices switched in one press — to a named preset, or to what a campaign
 * allows — with an Undo that lasts while the page stays open. Presets live in the preferences store beside the choices
 * themselves (utils/sourcePresets.ts has the rules; the campaign's own check decides what "match" means).
 */
import { computed, ref } from 'vue';
import { usePreferencesStore } from '../stores/preferences.js';
import { sourcesReady, useSourceFilter } from './useSourceFilter.js';
import { homebrewSourceNames, ensureHomebrewPacksLoaded } from './useBuilderHomebrew.js';
import { aliasTargets } from '../utils/sourceAliases.js';
import {
  planPreset, planCampaignMatch, campaignAsDisabled, savePreset, renamePreset, deletePreset,
  type SourceChangePlan, type SourceRow, type SourcePreset, type PresetResult,
} from '../utils/sourcePresets.js';
import type { CampaignSourceRules } from '../utils/campaignSourceRules.js';

/** The last change made here, so it can be undone (module-level: lasts until the page is reloaded). */
const lastChange = ref<{ before: string[]; what: string; summary: string } | null>(null);

export function useSourcePresets() {
  const prefs = usePreferencesStore();
  const sourceList = useSourceFilter().sources;

  /** Load the source list and the person's homebrew packs (both needed to tell a removed source from a live one). */
  async function ready(): Promise<void> {
    await Promise.all([
      sourcesReady(),
      ensureHomebrewPacksLoaded().catch(() => { /* signed out or offline: packs are not rows then */ }),
    ]);
  }

  const followers = computed(() => new Set(aliasTargets(sourceList.value).keys()));
  /** Every row the person can switch: books (not shorthand rows), curated homebrew, and their homebrew packs. */
  const rows = computed((): SourceRow[] => {
    const out: SourceRow[] = sourceList.value
      .filter(s => !followers.value.has(s.name))
      .map(s => ({ name: s.name, isHomebrew: !!s.isHomebrew }));
    const seen = new Set(out.map(r => r.name));
    for (const n of homebrewSourceNames.value) if (!seen.has(n)) out.push({ name: n, isHomebrew: true });
    return out;
  });

  function presetPlan(p: SourcePreset): SourceChangePlan {
    return planPreset(prefs.disabledSources, p, rows.value, followers.value);
  }
  function campaignPlan(rules: CampaignSourceRules): SourceChangePlan {
    return planCampaignMatch(prefs.disabledSources, rules, rows.value, followers.value);
  }

  /** Put a plan into effect, keeping what was there for Undo. */
  function apply(plan: SourceChangePlan, what: string, summary: string): void {
    lastChange.value = { before: [...prefs.disabledSources], what, summary };
    prefs.disabledSources.splice(0, prefs.disabledSources.length, ...plan.next);
  }
  function undo(): void {
    const c = lastChange.value;
    if (!c) return;
    prefs.disabledSources.splice(0, prefs.disabledSources.length, ...c.before);
    lastChange.value = null;
  }

  function commit(r: PresetResult): string | null {
    if (!r.ok) return r.error;
    prefs.sourcePresets = r.presets;
    return null;
  }
  /** Save the current choices (or `disabled`) under `name`. Returns an error to show, or null. */
  function save(name: string, disabled: readonly string[] = prefs.disabledSources): string | null {
    return commit(savePreset(prefs.sourcePresets, name, disabled));
  }
  function rename(from: string, to: string): string | null {
    return commit(renamePreset(prefs.sourcePresets, from, to));
  }
  function remove(name: string): void {
    prefs.sourcePresets = deletePreset(prefs.sourcePresets, name);
  }
  /** Save what a campaign allows as a preset (homebrew rows as they are now). */
  function saveCampaign(name: string, rules: CampaignSourceRules): string | null {
    return save(name, campaignAsDisabled(prefs.disabledSources, rules, rows.value, followers.value));
  }

  return {
    presets: computed(() => prefs.sourcePresets),
    rows, ready, presetPlan, campaignPlan, apply, undo, lastChange, save, rename, remove, saveCampaign,
  };
}
