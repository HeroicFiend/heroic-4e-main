/**
 * usePendingSelections — the single source of truth for "which rule-driven
 * choices are still unanswered, and which builder step answers them".
 *
 * Extracted from BuilderSummary (UX audit 2026-08-22): the step tabs
 * showed a ✓ the instant a class/race was clicked, while required
 * sub-choices (Fighter Talent, subrace, Choose Ability) sat unanswered —
 * the tab checkmarks and the summary's pending panel disagreed because
 * only the summary knew this logic. Now both read the same computed.
 */
import { computed, type ComputedRef } from 'vue';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { extendThroughChoices, isClassOwnedId } from '../utils/choiceSourceClosure.js';

export interface PendingSelection {
  selectionType: string;
  sourceEntryId: string;
  category?: string;
  optional?: boolean;
  existing?: boolean;
  count?: number;
  name?: string;
}

export interface PendingStepRef { id: string; label: string }

/** Which builder step a selection type resolves in (bundle-derived types
 *  fall through to stepForPending's bundle sniffing). */
const STEP_BY_TYPE: Record<string, PendingStepRef> = {
  'Hybrid Class': { id: 'class', label: 'Class' },
  'Class': { id: 'class', label: 'Class' },
  'Race': { id: 'race', label: 'Race' },
  'Race Ability Bonus': { id: 'race', label: 'Race' },
  'Language': { id: 'race', label: 'Race' },
  'Deity': { id: 'details', label: 'Details' },
  'Gender': { id: 'details', label: 'Details' },
  'Alignment': { id: 'details', label: 'Details' },
  'Background': { id: 'details', label: 'Details' },
  'Background Choice': { id: 'details', label: 'Details' },
  'Theme': { id: 'details', label: 'Details' },
  'Paragon Path': { id: 'paragon', label: 'Paragon' },
  'Epic Destiny': { id: 'epic', label: 'Epic' },
};

export function usePendingSelections(): {
  pendingItems: ComputedRef<PendingSelection[]>;
  stepForPending: (sel: { selectionType: string; sourceEntryId: string; existing?: boolean }) => PendingStepRef;
  pendingCountForStep: ComputedRef<(stepId: string) => number>;
} {
  const store = useBuilderV3Store();

  // Field-backed selection types resolve into dedicated store fields, never
  // resolvedChoices — checking only resolvedChoices kept them "pending"
  // forever (Race/Class/Theme listed on a fully built character).
  const FIELD_RESOLVED: Record<string, () => boolean> = {
    'Race': () => !!store.raceInternalId,
    'Class': () => !!store.classInternalId,
    'Hybrid Class': () => false, // multi-slot — handled by the :N key check
    'Paragon Path': () => !!store.paragonPathInternalId,
    'Epic Destiny': () => !!store.epicDestinyInternalId,
    'Theme': () => !!store.themeName,
    'Background': () => !!store.backgroundName,
    'Deity': () => !!store.deityName,
    // Alignment always has a value (defaults Unaligned — itself a legitimate
    // 4e choice) and Gender has no builder field at all; both sat as
    // permanently-unresolvable rows inflating "N choices remaining".
    // Flavor selects never count as pending.
    'Alignment': () => true,
    'Gender': () => true,
    // Build selects are deliberately unrendered everywhere (InlineChoices
    // skips $$CLASS/Build — the data's build suggestions are outdated), so
    // they could never be resolved: every class with a Build select showed
    // a permanently-stuck "Build — <class>" pending row (a user's imported
    // Human read it as broken racial choices).
    'Build': () => true,
    // The background benefit picker stores under "Background Skill:<name>"
    // keys, which the base-key check can never match.
    'Background Choice': () => {
      // 0.8.358: a language taken as the benefit is the benefit too — it sits under its own key, and the row
      // stayed open beside a picked language.
      if (Object.keys(store.resolvedChoices).some(k => k.startsWith('Background Skill:') || k === 'Language (Background)')) return true;
      // A background with no associated-skill grants (Born Under a Bad
      // Sign: empty rules, benefit is pure text) has NOTHING to pick —
      // the "select a background benefit" row was permanently
      // unresolvable (Reddit launch thread).
      if (store.backgroundName) {
        return ![...store.grantedIds].some((id: string) => id.startsWith('ID_INTERNAL_BACKGROUND_ASSOCIATION_'));
      }
      return false;
    },
  };

  const pendingItems = computed<PendingSelection[]>(() => {
    const rc = store.resolvedChoices;
    return (store.pendingSelections as PendingSelection[]).filter(s => {
      // Power/Feat/Skill slots are handled by their dedicated steps — EXCEPT
      // existing-power selects (Arcane Admixture's "choose one arcane power
      // you know"): those render only as an InlineChoices group on the Feats
      // step, and excluding them made the unresolved admixture invisible
      // everywhere (Winged Horde never got its Thunder keyword).
      const dedicated = ['Power', 'Feat', 'Skill Training'].includes(s.selectionType)
        && !(s.selectionType === 'Power' && s.existing);
      if (dedicated) return false;
      // The 'Background Choice' shortcut answers for the book's ONE-benefit select (the scaffolding's). A
      // background's own pick of that type — the race of "Birth - Among Another Race", Noble Scion's knowledge
      // skill — is an ordinary pick, counted by its own key below (0.8.358: it was never counted, or drawn).
      const ownBackgroundPick = s.selectionType === 'Background Choice' && s.sourceEntryId !== 'ID_INTERNAL_INTERNAL_BACKGROUND_BENEFIT';
      if (!ownBackgroundPick && FIELD_RESOLVED[s.selectionType]?.()) return false;
      // "Choose a power you know" (Rattling Exploit): one answer key, read by
      // the store (either the Feats step or the Powers step may have written it).
      if (s.selectionType === 'Power' && s.existing) return store.existingPowerChoice(s.sourceEntryId) === undefined;
      const base = `${s.selectionType}:${s.sourceEntryId}`;
      const count = s.count || 1;
      // 0.8.345 (fC0MPI4bb98VNHx0rOoJ): a pick whose option list came back empty in the picker (which says
      // so in place) is nothing anyone can answer — not counted. The picker keys it as it renders it.
      const dead: Set<string> = (store.unanswerableChoiceKeys as Set<string> | undefined) ?? new Set();
      if (count > 1) {
        // Multi-pick selects (Hybrid Class, bonus languages) resolve one key
        // per slot — `base:0` … `base:N-1` (InlineChoices' key scheme). The
        // old bare-key check never matched, so both-languages-checked still
        // counted as pending.
        let resolved = 0;
        for (let i = 0; i < count; i++) {
          if (rc[`${base}:${i}`] !== undefined || dead.has(`${base}:${i}`)) resolved++;
        }
        return resolved < count;
      }
      // Single picks: exact key, or category-suffixed when one entry emits
      // several selects (Dragon Breath's ability + element choices).
      if (rc[base] !== undefined || dead.has(base)) return false;
      if (s.category && (rc[`${base}:${s.category}`] !== undefined || dead.has(`${base}:${s.category}`))) return false;
      return true;
    });
  });

  /** The feat bundles plus whatever their answers opened (utils/choiceSourceClosure.ts). */
  const featOwnedIds = computed<Set<string>>(() => {
    const feats = (Array.isArray(store.featBundles) ? store.featBundles : []) as Array<{ internalId: string }>;
    if (feats.length === 0) return new Set();
    const pool = new Map<string, any>();
    for (const e of [...((store.choiceBundles as any[]) || []), ...feats]) if (e?.internalId) pool.set(e.internalId, e);
    return extendThroughChoices(feats.map(e => e.internalId), (store.resolvedChoices ?? {}) as Record<string, unknown>, id => pool.get(id));
  });
  const featOwned = () => featOwnedIds.value;

  function stepForPending(sel: { selectionType: string; sourceEntryId: string; existing?: boolean }): PendingStepRef {
    const inBundleId = (bundle: unknown, id: string): boolean =>
      Array.isArray(bundle) && (bundle as Array<{ internalId?: string }>).some(e => e?.internalId === id);
    // 0.8.354: paragon paths and epic destinies were missing here — a path's own pick (a Kensei's Kensei Focus weapon)
    // put its badge on the Class tab while the picker sat on the Paragon step.
    // 0.8.362 (wARkboLl): a pick opened by a feat's answer (Hybrid Talent → Bardic Virtue) is the Feats
    // step's; and a class-owned entry is never the race's. After a reload every restored bundle holds the whole loaded
    // list, so the race bundle "contained" Bardic Virtue and the badge moved from Feats to Race (InlineChoices already
    // keeps class-owned picks off the Race step).
    const stepOf = (id: string): PendingStepRef | null =>
      inBundleId(store.featBundles, id) || featOwned().has(id) ? { id: 'feats', label: 'Feats' }
      : inBundleId(store.raceBundle, id) && !isClassOwnedId(id) ? { id: 'race', label: 'Race' }
      : inBundleId(store.themeBundle, id) || inBundleId(store.backgroundBundle, id) ? { id: 'details', label: 'Details' }
      : inBundleId(store.paragonPathBundle, id) ? { id: 'paragon', label: 'Paragon' }
      : inBundleId(store.epicDestinyBundle, id) ? { id: 'epic', label: 'Epic' }
      : inBundleId(store.classBundle, id) ? { id: 'class', label: 'Class' }
      : null;
    // 0.8.354 (WVnUP6qJFzmSsTNJPHEz): a Language pick is answered where the thing that grants it lives.
    // Every one was sent to the Race tab, where only the race's own picks render: a theme's (Ghost of the Past, Scholar),
    // a background's (Dragon Coast and eight more), a feat's (Linguist) or a path's (Well Traveled) showed "1 choice
    // remaining" on a tab with nothing to answer.
    if (sel.selectionType === 'Language') {
      const own = stepOf(sel.sourceEntryId);
      return own && own.id !== 'class' ? own : STEP_BY_TYPE.Language;
    }
    const byType = STEP_BY_TYPE[sel.selectionType];
    if (byType) return byType;
    // A power-you-know pick is answered where the powers are — the Powers
    // step's "Choices on Powers You Know" (the sidebar sent Rattling Exploit
    // to Feats, where nothing asked; 0.8.326).
    if (sel.selectionType === 'Power' && sel.existing) return { id: 'powers', label: 'Powers' };
    // 0.8.351 (B-HYB2): a choice a PICKED power asks for (the poison recipe of a "Hybrid Poison Use N" daily) is answered
    // under the pick on the Powers step; it fell through to the Class step, where nothing renders it.
    if (Object.values(store.selectedPowerMap ?? {}).some(p => !!p && (p.internalId || p.id) === sel.sourceEntryId)) return { id: 'powers', label: 'Powers' };
    // 0.8.339 (qFlrY4TbPmqtlkRkPZHu): the level 4/8/14/18/24/28 ability increase is answered on the
    // Abilities step, where the +1 picks live — the badge sat on the Class tab because the scaffolding's Level
    // entries are not in any bundle this sniffing reads.
    if (sel.selectionType.startsWith('Ability Increase')) return { id: 'abilities', label: 'Abilities' };
    const own = stepOf(sel.sourceEntryId);
    if (own) return own;
    // 0.8.345 (fC0MPI4bb98VNHx0rOoJ): a pick opened by an ANSWER (Wood Elf's two either-or racial traits,
    // opened by the Elf's subrace pick) lives in the choice bundles, not in the race bundle, and landed on the Class
    // step — a "1 choice remaining" badge there, with the pick itself rendered on the Race step. It is answered where
    // the choice that opened it was: trace the chooser back through the saved answers (a few hops at most).
    let sourceId = sel.sourceEntryId;
    for (let hop = 0; hop < 4; hop++) {
      const chooser = Object.entries(store.resolvedChoices as Record<string, string>).find(([, v]) => v === sourceId)?.[0];
      // "Type:source" or "Type:source:category" — the source is the second segment.
      const parentSource = chooser?.split(':')[1];
      if (!parentSource || parentSource === sourceId) break;
      const step = stepOf(parentSource);
      if (step) return step;
      sourceId = parentSource;
    }
    // Class bundle + transitive choice bundles land on the Class step
    return { id: 'class', label: 'Class' };
  }

  /** REQUIRED pending choices per step (optional ones don't block a ✓). */
  const pendingCountForStep = computed(() => {
    const counts = new Map<string, number>();
    for (const sel of pendingItems.value) {
      if (sel.optional) continue;
      const step = stepForPending(sel).id;
      counts.set(step, (counts.get(step) ?? 0) + 1);
    }
    return (stepId: string) => counts.get(stepId) ?? 0;
  });

  return { pendingItems, stepForPending, pendingCountForStep };
}
