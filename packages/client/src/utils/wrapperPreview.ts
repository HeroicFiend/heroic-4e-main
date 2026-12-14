/**
 * 0.8.354 (k2140zS26aolv6wsIP2e): which entry the builder's detail pane shows for a class-feature choice option.
 *
 * Some options are bare scaffolding wrappers whose only rule grants a power (the Elementalist's Howling Zephyr /
 * Static Charge / Blazing Cloud picks): their own bodies are empty, so the pane follows the grant and shows the power
 * (2026-07-24). That used to be decided by NAME — "any loaded power with the wrapper's name" — and names
 * collide: a hybrid Invoker|Cleric picking the Invoker's "Manifestation of Wrath" covenant manifestation was shown
 * the warpriest's Cleric Attack 15 of the same name, because the cleric's powers were loaded. The wrapper's OWN rules
 * say what it grants, so they decide; the name is only a last resort for an option with no page of its own.
 */
import type { EntryWithRules } from '@heroic4e/shared/interpreter/types.js';

type RuleLike = { tag?: string; attrs?: Record<string, unknown> | null };
type EntryLike = { internalId: string; rules?: readonly RuleLike[] | null };

/** Only internal scaffolding ids can be wrappers; real feature entries (ID_FMP_…) have bodies worth showing. */
export function isWrapperCandidate(optionId: string): boolean {
  return optionId.startsWith('ID_INTERNAL_CLASS_FEATURE_');
}

/**
 * The power a PURE power-grant wrapper stands for, or null. Pure = its rules are exactly one grant of a Power
 * (text rows aside); an option that does anything else is a feature in its own right and previews as itself.
 */
export function grantedPowerOf(optionId: string, bundle: readonly EntryLike[] | readonly EntryWithRules[]): string | null {
  if (!isWrapperCandidate(optionId)) return null;
  const entry = (bundle as readonly EntryLike[]).find(e => e.internalId === optionId);
  if (!entry) return null;
  const rules = (entry.rules ?? []).filter(r => r?.tag !== 'textstring');
  if (rules.length !== 1) return null;
  const [only] = rules;
  if (only.tag !== 'grant' || String(only.attrs?.type ?? '').toLowerCase() !== 'power') return null;
  const id = String(only.attrs?.name ?? '').trim();
  return id || null;
}

/**
 * Last resort, for a wrapper that has NO page of its own and no grant rule: a loaded power with the same name. With
 * two or more same-named powers there is no telling which, so it answers only when exactly one matches.
 */
export function sameNamedPower(optionId: string, nameMap: Readonly<Record<string, string>>): string | null {
  if (!isWrapperCandidate(optionId)) return null;
  const name = nameMap[optionId];
  if (!name) return null;
  const hits = Object.entries(nameMap).filter(([id, n]) => /_POWER_/.test(id) && n === name);
  return hits.length === 1 ? hits[0][0] : null;
}
