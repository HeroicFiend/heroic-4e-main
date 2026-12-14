/**
 * Resolving a race's own picks from an imported .dnd4e tally.
 *
 * A Character Builder file's `RulesElementTally` names every element the character ended up with — the
 * subrace among them — but the importer only ever turned the Race, Class, Path, Destiny and the two hybrid
 * halves into builder choices. Everything a subrace decides was therefore left unanswered: an imported
 * eladrin landed with "Eladrin Subrace" open, which after migration 075 means no +2 Arcana, no +2 History
 * and no Eladrin Education until the player finds the Race step.
 *
 * The rule here is deliberately general rather than an eladrin special case: an unresolved Racial Trait
 * select is answered by the tallied element that is one of ITS OWN options. That covers the subrace select
 * (options come from the category), the Moon/Sun trade between Elf Weapon Proficiency and Eladrin
 * Education, and the equivalent selects on any other race whose data is shaped the same way.
 *
 * Resolving one select can raise the next — picking Moon Elf is what emits its two trade selects — so the
 * caller runs this in rounds until it stops making progress.
 *
 * The one guess: a file written before subraces existed names none of the options. Rather than leave the
 * character short, the printed "Standard <Race> Racial Traits" option is taken (the Character Builder's own
 * name for "no subrace"), and the caller says so in the import summary. Nothing is assumed when no option
 * carries that name.
 */

/** The fields of a pending selection this planner reads. */
export interface RaceSelect {
  selectionType: string;
  sourceEntryId: string;
  category?: string | null;
  count?: number;
  optional?: boolean;
}

export interface RaceSelectOption {
  internalId: string;
  name: string;
}

export interface RaceSelectResolution {
  key: string;
  chosenId: string;
  optionName: string;
  /** 'tally' — the file named this option. 'default' — the file named none and this is the printed
   *  "Standard … Racial Traits" fallback, which the import summary has to mention. */
  source: 'tally' | 'default';
}

export interface RaceSelectPlan {
  resolutions: RaceSelectResolution[];
  /** Category lookups the planner needs before it can decide. Try `category` first, then `sourceEntryId` —
   *  the options endpoint answers to both, and a text category is the cheaper of the two. */
  needOptions: Array<{ category: string; sourceEntryId: string }>;
}

/** CB's name for the "no subrace" option: "Standard Eladrin Racial Traits", "Standard Elf Racial Traits". */
const STANDARD_OPTION = /^standard\b.*\bracial traits$/i;

/**
 * The key a resolution is stored under — InlineChoices' scheme, mirrored.
 *
 * A single pick keys on type + source; when one entry emits SEVERAL selects of the same type (Sun Elf emits
 * three Racial Trait selects) the category disambiguates them. Multi-slot selects (`count > 1`) key per slot
 * and are left alone here: no race uses one, and inventing a slot order for an import would be a guess.
 */
export function raceSelectKey(sel: RaceSelect, sameSourceCount: number): string | null {
  if ((sel.count ?? 1) > 1) return null;
  const base = `${sel.selectionType}:${sel.sourceEntryId}`;
  return sameSourceCount > 1 && sel.category ? `${base}:${sel.category}` : base;
}

/** A pipe-list category carries its option ids inline; anything else has to be looked up. */
function inlineOptions(category: string): RaceSelectOption[] | null {
  if (!category.includes('|')) return null;
  return category.split('|')
    .map(s => s.trim())
    .filter(id => id.startsWith('ID_') || id.startsWith('homebrew:'))
    .map(internalId => ({ internalId, name: '' }));
}

/**
 * One round of planning.
 *
 * @param selects         the character's pending selections (every type; only Racial Trait is acted on)
 * @param resolvedChoices what is already answered
 * @param talliedIds      every internal-id the .dnd4e file named
 * @param optionsFor      looked-up options by category, or undefined when not fetched yet
 */
export function planRaceSelectResolutions(
  selects: readonly RaceSelect[],
  resolvedChoices: Readonly<Record<string, string>>,
  talliedIds: ReadonlySet<string>,
  optionsFor: (category: string, sourceEntryId: string) => RaceSelectOption[] | undefined,
): RaceSelectPlan {
  const racial = selects.filter(s => s.selectionType === 'Racial Trait');
  const sameSource = new Map<string, number>();
  for (const s of racial) {
    const base = `${s.selectionType}:${s.sourceEntryId}`;
    sameSource.set(base, (sameSource.get(base) ?? 0) + 1);
  }

  const resolutions: RaceSelectResolution[] = [];
  const needOptions: RaceSelectPlan['needOptions'] = [];
  const claimed = new Set<string>();

  for (const sel of racial) {
    const key = raceSelectKey(sel, sameSource.get(`${sel.selectionType}:${sel.sourceEntryId}`) ?? 1);
    if (!key || resolvedChoices[key] !== undefined) continue;
    const category = (sel.category ?? '').trim();
    if (!category) continue;

    const options = inlineOptions(category) ?? optionsFor(category, sel.sourceEntryId);
    if (options === undefined) {
      needOptions.push({ category, sourceEntryId: sel.sourceEntryId });
      continue;
    }
    if (options.length === 0) continue;

    // An id the file named, and that no earlier select in this same round already took — two selects on one
    // subrace can share an option id in the data, and one tallied element answers one of them.
    const named = options.find(o => talliedIds.has(o.internalId) && !claimed.has(o.internalId));
    if (named) {
      claimed.add(named.internalId);
      resolutions.push({ key, chosenId: named.internalId, optionName: named.name, source: 'tally' });
      continue;
    }
    // Nothing named. Only the "no subrace" option is ever assumed, and only when exactly one carries the
    // name — a trade between two printed traits is the player's to make, not ours.
    const standard = options.filter(o => STANDARD_OPTION.test(o.name.trim()));
    if (standard.length === 1) {
      resolutions.push({ key, chosenId: standard[0].internalId, optionName: standard[0].name, source: 'default' });
    }
  }

  return { resolutions, needOptions };
}

/** The line the import summary carries when something was assumed. */
export function assumedSubraceWarning(names: readonly string[]): string | null {
  if (names.length === 0) return null;
  const list = [...new Set(names)].join(', ');
  return `The file names no subrace, so ${list} ${names.length === 1 ? 'was' : 'were'} assumed — change it on the Race step if that is wrong.`;
}
