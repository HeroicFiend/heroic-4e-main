/**
 * 0.8.353 (B-HYB3 — OWED-0.8.351-after B-HYB2 "Attack Finesse: Assassin paragon path powers not matched"):
 *
 *   Attack Finesse (Hybrid Executioner) ID_CDJ_CLASS_FEATURE_40004 (prod): "once per turn you can deal 1d8 extra damage on
 *   a basic attack, assassin attack power or assassin paragon path attack power with a weapon attack using a one-handed
 *   weapon, a garrote, a blowgun, or a shortbow."
 *
 * Its tier element keys the assassin half as `ID_FMP_CLASS_466,one-hand:damage` — the class id, which reaches the
 * assassin's own powers (their Class field) and not the paragon path's (whose Class field is the PATH's id, e.g. Guild
 * Executioner's Daring Escape has Class ID_FMP_PARAGON_PATH_812). An "assassin paragon path" is a path whose
 * prerequisite names the class (Guild Executioner: "Executioner"; Venomed Soul, Shadowblade: "Assassin"; Covenant Agent:
 * "Assassin, avenger, …"). The class's other names come from the build's own data: the element that grants
 * CountsAsClass ASSASSIN to a hybrid executioner also grants CountsAsClass EXECUTIONER, so a path for either counts.
 */
import type { EntryWithRules } from '@heroic4e/shared/interpreter/types.js';

const COUNTS_AS = /^ID_INTERNAL_COUNTSASCLASS_(.+)$/i;
const nameOfCountsAs = (id: string): string | null => {
  const m = COUNTS_AS.exec(id.trim());
  return m ? m[1].replace(/_/g, ' ').trim().toLowerCase() : null;
};

/** The names the channel's classes go by on this build (the class itself plus the CountsAsClass names granted beside it).
 *  `bundle` is the build's own grant graph (the seat's loaded bundle, select options not expanded), so an element in it
 *  is held; the internal "grants" elements (ID_INTERNAL_GRANTS_HYBRID_EXECUTIONER) are not in the feature list. */
export function classAliases(channelClasses: readonly string[], bundle: readonly EntryWithRules[]): Set<string> {
  const out = new Set(channelClasses.map(c => c.toLowerCase()));
  for (const el of bundle) {
    const names = (el.rules ?? [])
      .filter(r => r.tag === 'grant' && /^CountsAsClass$/i.test(String(r.attrs?.type ?? '')))
      .map(r => nameOfCountsAs(String(r.attrs?.name ?? ''))).filter((n): n is string => !!n);
    if (names.some(n => out.has(n))) for (const n of names) out.add(n);
  }
  return out;
}

/** Does a prerequisite line name one of these classes ("Assassin", "Executioner", "Assassin, avenger, …")? */
export function prereqNamesClass(prereqs: string | null | undefined, classes: ReadonlySet<string>): boolean {
  for (const raw of String(prereqs ?? '').split(/,|;|\bor\b|\band\b/i)) {
    const term = raw.trim().toLowerCase().replace(/^hybrid\s+/, '').replace(/\s+class$/, '');
    if (term && classes.has(term)) return true;
  }
  return false;
}

/**
 * The extra power-class names a class-scoped channel should match: the held path's id and name (lowercase — a seat's
 * PowerDef.className is whichever the power's own record carried) when the path's prerequisite names the channel's class.
 */
export function assassinPathClassNames(input: {
  channelClasses: readonly string[]; pathId: string; pathName: string | null; prereqs: string | null;
  bundle: readonly EntryWithRules[];
}): string[] {
  const classes = classAliases(input.channelClasses, input.bundle);
  if (!prereqNamesClass(input.prereqs, classes)) return [];
  return [input.pathId.toLowerCase(), ...(input.pathName ? [input.pathName.trim().toLowerCase()] : [])];
}
