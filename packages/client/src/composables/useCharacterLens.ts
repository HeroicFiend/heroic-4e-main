/**
 * Character lens for the compendium: filter/annotate lists by what the
 * builder's current character actually qualifies for.
 *
 * Two mechanisms, per category:
 * - Filter lens (powers/items/rituals): derives EXISTING list filters
 *   (className include, level_max, goldMax) from the character — no engine
 *   work, the server never knows a character was involved.
 * - Eligibility lens (feats): batch-checks the visible entry ids against
 *   /api/builder/feats in ids mode, using buildCharacterCtxParams — the
 *   exact context the builder's feats step sends, so the compendium can
 *   never disagree with the builder about a prerequisite.
 *
 * Confidence honesty: 'partial'/'unchecked' verdicts render as "?" — never
 * as a green check. Advisory, not a gate (free-edit philosophy).
 */
import { ref, computed, watch } from 'vue';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { buildCharacterCtxParams } from './useEligibilityParams.js';
import { computeSpentGold } from './equipmentGold.js';
import { computePurse } from '../utils/coinLedger.js';
import { getStartingGoldBudget, getDmg1StartingBudget } from '@heroic4e/shared/rules/constants.js';

const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

export interface FeatEligibility {
  eligible?: boolean;
  note?: string;
  confidence?: 'full' | 'partial' | 'unchecked';
}

export interface LensFilters {
  include?: Record<string, string[]>;
  level_max?: number;
  goldMax?: number;
}

/** Categories the lens can do something useful for. */
const LENS_CATEGORIES = new Set([
  'power', 'feat', 'item', 'weapon', 'armor', 'implement', 'ritual',
]);

// Session-scoped toggle: the lens follows the person browsing, not the URL —
// a shared link must show the recipient the plain list, not "for Tordek".
const LENS_KEY = 'h4e-lens-on';
function readInitial(): boolean {
  try { return sessionStorage.getItem(LENS_KEY) === '1'; } catch { return false; }
}
const lensOn = ref(readInitial());
watch(lensOn, v => { try { sessionStorage.setItem(LENS_KEY, v ? '1' : '0'); } catch { /* private mode */ } });

// Module-level annotation cache — survives keep-alive remounts. Keyed by
// entry id; wiped whenever the character context changes.
const featAnnotations = ref<Record<string, FeatEligibility>>({});
let annotationsCharKey = '';
const inFlight = new Set<string>();

export function useCharacterLens() {
  const store = useBuilderV3Store();

  const hasCharacter = computed(() =>
    !!store.classInternalId && !!store.className);

  const label = computed(() => {
    if (!hasCharacter.value) return '';
    const name = store.characterName?.trim() || 'Unnamed';
    return `${name} · L${store.level} ${store.className}`;
  });

  /** Everything eligibility depends on, in one string — cache invalidation
   *  and refetch triggering both key off this. */
  const charKey = computed(() => {
    if (!hasCharacter.value) return '';
    return `${store.level}|${JSON.stringify(buildCharacterCtxParams(store))}`;
  });

  function supportsCategory(category: string): boolean {
    return LENS_CATEGORIES.has(category);
  }

  /** Class names whose powers this character can pick. */
  function lensClassNames(): string[] {
    if (store.hybridClassNames && store.hybridClassNames.length > 0) {
      return store.hybridClassNames;
    }
    return store.className ? [store.className] : [];
  }

  function remainingGold(): number {
    const starting = store.startingGold
      ?? (store.effectiveStartingGoldMode === 'dmg1'
        ? getDmg1StartingBudget(store.level).total
        : getStartingGoldBudget(store.level));
    // Plus what play has added or taken (the sheet's Coins control) —
    // a user (jGBVebglwiJNd88tKH9h) was editing the STARTING budget to
    // record loot, which fought the computed spend.
    return computePurse({
      startingGold: starting,
      spentGold: computeSpentGold(store.selectedEquipmentList),
      entries: store.coinLedger,
    }).totalGp;
  }

  /** Filter overrides for a category. Feats return {} — they get the
   *  annotation treatment instead (a feat list filtered to "eligible only"
   *  hides WHY things are missing; greyed rows teach the prereqs). */
  function filtersFor(category: string): LensFilters {
    if (!hasCharacter.value) return {};
    switch (category) {
      case 'power': {
        const classes = lensClassNames();
        return {
          ...(classes.length > 0 ? { include: { className: classes } } : {}),
          level_max: store.level,
        };
      }
      case 'ritual':
        return { level_max: store.level };
      case 'item': case 'weapon': case 'armor': case 'implement': {
        const gold = remainingGold();
        return {
          level_max: store.level,
          ...(gold > 0 ? { goldMax: gold } : {}),
        };
      }
      default:
        return {};
    }
  }

  /** Batch-check feat eligibility for these entry ids (compendium page
   *  slices). Verdicts land in `annotations` as responses arrive; already-
   *  cached and in-flight ids are skipped. Uses the character's CURRENT
   *  level (the builder's feats step checks at slot-grant level instead —
   *  the lens asks "could I take this now", not "does slot N accept it"). */
  async function annotateFeats(ids: string[]): Promise<void> {
    if (!hasCharacter.value) return;
    if (annotationsCharKey !== charKey.value) {
      featAnnotations.value = {};
      inFlight.clear();
      annotationsCharKey = charKey.value;
    }
    const missing = ids.filter(id => !(id in featAnnotations.value) && !inFlight.has(id));
    if (missing.length === 0) return;
    missing.forEach(id => inFlight.add(id));
    const keyAtSend = charKey.value;
    try {
      const body: Record<string, string> = {
        ids: missing.join(','),
        level: String(store.level),
        slotLevel: String(store.level),
        limit: '200',
        ...buildCharacterCtxParams(store),
      };
      const baseUrl = BASE ? `${BASE}/api/builder/feats` : '/api/builder/feats';
      const res = await fetch(baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (!res.ok) return;
      const data = await res.json();
      if (charKey.value !== keyAtSend) return; // character changed mid-flight
      const next = { ...featAnnotations.value };
      const returned = new Set<string>();
      for (const item of (data.items ?? []) as Array<{
        id: string; eligible?: boolean; eligibilityNote?: string;
        eligibilityConfidence?: 'full' | 'partial' | 'unchecked';
      }>) {
        returned.add(item.id);
        next[item.id] = {
          eligible: item.eligible,
          note: item.eligibilityNote,
          confidence: item.eligibilityConfidence,
        };
      }
      // Ids the server didn't return can't be verified — fail toward "?",
      // never toward a green check.
      for (const id of missing) {
        if (!returned.has(id)) next[id] = { confidence: 'unchecked', note: 'Could not verify prerequisites' };
      }
      featAnnotations.value = next;
    } catch { /* transient — rows just stay unannotated */ }
    finally {
      missing.forEach(id => inFlight.delete(id));
    }
  }

  function annotationFor(entry: { id: string; isHomebrew?: boolean | null }): FeatEligibility | undefined {
    if (entry.isHomebrew) {
      return { confidence: 'unchecked', note: 'Homebrew — prerequisites not checked' };
    }
    return featAnnotations.value[entry.id];
  }

  return {
    on: lensOn,
    hasCharacter,
    label,
    charKey,
    supportsCategory,
    filtersFor,
    annotateFeats,
    annotationFor,
    annotations: featAnnotations,
  };
}
