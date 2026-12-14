/**
 * 0.8.353 (B-RULES4, owed from B-RULES2 item 1): the theme picker's build context. Themes were listed with no context
 * (server getThemeOptions), so a theme prerequisite — "Drow, any martial class or defender role" (Melee-Magthere
 * Champion), "trained in Diplomacy" (Courtier), a class id (Renegade Red Wizard), a subrace id (Knight of Synnoria) —
 * was never judged. The request now carries the paragon/epic steps' eligibility params (which carry the class id and the
 * hybrid halves' ids from 0.8.353), and the server returns `eligible` / `eligibilityNote` per theme.
 */
import { buildEligibilityParams } from './useEligibilityParams.js';
import type { useBuilderV3Store } from '../stores/builder-v3.js';

type Store = ReturnType<typeof useBuilderV3Store>;

export interface ThemeVerdictFields {
  prereqs?: string | null;
  printPrereqs?: string | null;
  eligible?: boolean;
  eligibilityNote?: string;
  eligibilityConfidence?: 'full' | 'partial' | 'unchecked';
}

/** The JSON body for POST /api/builder/themes. */
export function buildThemeRequestBody(store: Store, excludeSources?: string): Record<string, string> {
  const params = new URLSearchParams({ limit: '500' });
  if (store.className) params.set('className', store.className);
  if (store.raceName) params.set('raceName', store.raceName);
  params.set('level', String(store.level || 1));
  buildEligibilityParams(store, params); // carries classId / hybridClassIds since 0.8.353
  if (excludeSources) params.set('excludeSources', excludeSources);
  return Object.fromEntries(params);
}

/** What the verdicts depend on, minus the theme itself (picking a theme must not refetch the list). A change here
 *  reloads the list. classFeatureNames is left out on purpose: it changes with every pick on the page; the facts that
 *  decide the 27 printed theme prerequisites (race, class, role, source, skills, multiclass, subrace) are below. */
export function themeEligibilityKey(store: Store): string {
  const b = buildThemeRequestBody(store);
  const subraceish = [...store.grantedIds].filter(id => /_SUBRACE_|_RACIAL_TRAIT_/.test(id)).sort().join(',');
  return JSON.stringify([b.className, b.raceName, b.level, b.classId, b.hybridClassIds, b.classRole, b.classPowerSource,
    b.trainedSkills, b.multiclassTargets, b.countsAsClasses, b.countsAsRaces, b.hybridClassNames, b.deityName, subraceish]);
}

/** A theme row is offered unless the server (or the homebrew stamp) judged it a confirmed miss. */
export function themeOfferable(t: ThemeVerdictFields): boolean {
  return t.eligible !== false;
}
