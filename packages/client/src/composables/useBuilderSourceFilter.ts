/**
 * The builder's lists' source filter: the reader's own Sources choices (useSourceFilter) plus, while the character's
 * "only show material for my setting(s)" is on, the books of every world the character is not played in
 * (2026-11 — shared settingExcludedBooks). The compendium, encounter builder and loot roller
 * keep using useSourceFilter directly, untouched by a character's setting.
 *
 * 0.8.363 (t408qZfh): plus the character's per-entry exceptions (store `sourceExceptions`): an entry
 * allowed though its book is off, or banned though its book is on. They ride to the server inside `excludeSourcesParam`
 * as `@allow:` / `@ban:` tokens, and `isEntryExcluded` judges a list already in hand.
 *
 * 0.8.365: plus the source rules of the campaigns the character is linked to (store `campaignSourceRules`, read by
 * useCampaignSourceRules): the campaign's switched-off books join the list, and its allows and bans merge with the
 * character's own (utils/campaignSourceRules.ts effectiveExceptions — a campaign ban always holds). `campaignVerdictOf`
 * says what the campaign itself rules on an entry, for the "it is the campaign's rule" notes.
 */
import { computed } from 'vue';
import { settingExcludedBooks } from '@heroic4e/shared/rules/campaignSetting.js';
import { useSourceFilter } from './useSourceFilter.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { mergeExcludedSources } from '../utils/campaignWorlds.js';
import { sourceBookExcluded } from '../utils/sourceAliases.js';
import { appendExceptionTokens, entryExcluded, exceptionIdSets, type EntryRef } from '../utils/sourceExceptions.js';
import { campaignVerdict, effectiveExceptions, type CampaignVerdict } from '../utils/campaignSourceRules.js';

export function useBuilderSourceFilter() {
  const base = useSourceFilter();
  const store = useBuilderV3Store();
  /** The world books left out right now (empty while the switch is off or no world is chosen). */
  const settingBooks = computed((): string[] => (store.settingFilter && store.campaignWorlds.length
    ? settingExcludedBooks(base.sources.value.map(s => s.name), store.campaignWorlds)
    : []));
  /** The books the character's campaigns switched off. */
  const campaignBooks = computed((): string[] => store.campaignSourceRules?.rules.excludedBooks ?? []);
  /** The character's own exceptions merged with its campaigns' (the campaign's bans always hold). */
  const exceptions = computed(() => effectiveExceptions(store.sourceExceptions, store.campaignSourceRules?.rules ?? null));
  const extraBooks = computed((): string[] => (campaignBooks.value.length
    ? [...new Set([...settingBooks.value, ...campaignBooks.value])] : settingBooks.value));
  const excludeSourcesParam = computed((): string | undefined => appendExceptionTokens(
    mergeExcludedSources(base.excludeSourcesParam.value, extraBooks.value), exceptions.value));
  const excludedSourceSet = computed((): ReadonlySet<string> => (extraBooks.value.length
    ? new Set([...base.excludedSourceSet.value, ...extraBooks.value])
    : base.excludedSourceSet.value));
  const exceptionSets = computed(() => exceptionIdSets(exceptions.value));
  /** What the character's campaigns rule on this entry: 'ban', 'allow', 'book-off', or null. */
  function campaignVerdictOf(entry: EntryRef): CampaignVerdict {
    return campaignVerdict(store.campaignSourceRules?.rules ?? null, entry);
  }
  /** "Ashes of Athas" or "Ashes of Athas, Red Hand" — whose rule it is. */
  const campaignRuleNames = computed((): string => (store.campaignSourceRules?.names ?? []).join(', '));
  function isSourceBookExcluded(sourceBook: string | null | undefined): boolean {
    return sourceBookExcluded(sourceBook, excludedSourceSet.value);
  }
  /** The book test plus the character's exceptions, for a row that carries its ids. */
  function isEntryExcluded(entry: EntryRef): boolean {
    return entryExcluded(entry, excludedSourceSet.value, exceptionSets.value);
  }
  return {
    ...base, excludeSourcesParam, excludedSourceSet, isSourceBookExcluded, isEntryExcluded, exceptionSets, settingBooks,
    campaignBooks, campaignVerdictOf, campaignRuleNames,
  };
}
