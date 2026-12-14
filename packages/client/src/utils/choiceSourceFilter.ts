/**
 * 0.8.351 (T-CORE, wUohtD6UvuwZeHzU1jrQ — "Filtered to 'core', but character class features still show some
 * non-core: Psion has 'Shaper Focus' … Monk has Desert Wind, Eternal Tide, Iron Soul … Battlemind has 'Persistent
 * Harrier', Wild Focus"): the Sources filter applied to the OPTIONS of a builder choice (a class feature's "choose one",
 * a feature's own power list, a trait package or racial-trait pick), with the same rule the list endpoints use
 * (`sourceBookExcluded`: an option printed in several books stays while any of them is on).
 *
 * Pure. Three promises the picker keeps:
 *  - a pick already made is never dropped: it stays in the list, labelled with its book ("outside your Sources");
 *  - the filter has an escape hatch: `showAll` lists everything, labelling the options it would have hidden;
 *  - a REQUIRED list the filter would empty is shown whole (labelled), never as a choice nobody can answer; an
 *    optional one is simply hidden (with its count), like any other filtered list.
 */
import { sourceBookExcluded } from './sourceAliases.js';

/** The selection types whose options the Sources filter narrows.
 *  0.8.351: the feature-like picks (Class Feature, Trait Package, Racial Trait) and a feature's own power list.
 *  0.8.353 (T-CORE2, plan decision 6 — reverses 0.8.351 decision 2): every other pick list the builder draws from the
 *  compendium too — languages, skill trainings, proficiencies, feats, familiars, companions, hybrid-class halves, the
 *  $$CLASS Build suggestions, the revenant's race in life, implement and weapon picks. The same fail-open rules hold
 *  for all of them (a pick already made stays; a required list the filter would empty is listed whole, labelled; an
 *  option whose book is not known is kept). Only the ability-bonus pick (six ability names, no book) is left alone.
 *  ('Feat': no builder pick list draws a Feat select today — feat picks are the Feats step's list, which has sent the
 *  filter to the server since 0.8.323 — so the entry is there for the day one does.) */
export const SOURCE_FILTERED_SELECTION_TYPES: ReadonlySet<string> = new Set([
  'Class Feature', 'Trait Package', 'Racial Trait', 'Power',
  'Language', 'Skill Training', 'Proficiency', 'Feat', 'Familiar', 'Companion', 'Hybrid Class', 'Build', 'CountsAsRace',
  'Implement', 'Weapon',
]);

export interface ChoiceSourcePartition<T> {
  /** What the picker lists: the options the filter keeps, plus the pick already made (labelled; an option the
   *  character banned also carries `banned: true`). */
  options: Array<T & { outsideSources?: string; banned?: boolean }>;
  /** How many options the filter is hiding right now (0 under `showAll` or when nothing is excluded). */
  hiddenCount: number;
  /** Every option is outside the Sources filter, so the whole list is shown (labelled). */
  allOutside: boolean;
}

/**
 * @param options    the choice's options (ids are entry internal ids)
 * @param bookOf     an option's source book (`undefined` = not known yet → kept: the filter fails open)
 * @param excluded   the switched-off source names (useSourceFilter's expanded set)
 * @param selectedId the pick already made for this choice, kept whatever its book
 * @param showAll    the escape hatch: list everything
 * @param optional   the choice may be left unanswered (an optional list the filter empties stays empty)
 * @param exceptions 0.8.363 (t408qZfh): the character's per-entry exceptions, by option id — allowed options stay
 *                   though their book is off; banned ones are treated as outside whatever their book
 */
export function partitionChoiceOptionsBySources<T extends { id: string }>(
  options: readonly T[],
  bookOf: (id: string) => string | null | undefined,
  excluded: ReadonlySet<string>,
  selectedId?: string | null,
  showAll = false,
  optional = false,
  exceptions?: { allow: ReadonlySet<string>; ban: ReadonlySet<string> },
): ChoiceSourcePartition<T> {
  const allow = exceptions?.allow;
  const ban = exceptions?.ban;
  if (excluded.size === 0 && !ban?.size) return { options: [...options], hiddenCount: 0, allOutside: false };
  const banned = (o: T) => !!ban?.has(o.id);
  const outside = (o: T) => banned(o) || (!allow?.has(o.id) && sourceBookExcluded(bookOf(o.id) ?? null, excluded));
  const label = (o: T): T & { outsideSources?: string; banned?: boolean } =>
    (banned(o) ? { ...o, outsideSources: String(bookOf(o.id) ?? ''), banned: true }
      : outside(o) ? { ...o, outsideSources: String(bookOf(o.id) ?? '') } : o);
  const inside = options.filter(o => !outside(o));
  if (inside.length === 0 && options.length > 0 && !optional && !showAll) {
    return { options: options.map(label), hiddenCount: 0, allOutside: true };
  }
  if (showAll) return { options: options.map(label), hiddenCount: 0, allOutside: false };
  const kept = options.filter(o => !outside(o) || (!!selectedId && o.id === selectedId)).map(label);
  return { options: kept, hiddenCount: options.length - kept.length, allOutside: false };
}
