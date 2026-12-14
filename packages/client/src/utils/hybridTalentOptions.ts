/**
 * hybridTalentOptions — homebrew-added options for computed Class Feature picks.
 *
 * The Hybrid Talent feat (ID_FMP_FEAT_1366) carries ONE rule:
 *   <select type="Class Feature" number="1" Category="$$HYBRID"/>
 * Its options are COMPUTED from the character's two hybrid classes (the
 * `$$HYBRID` branch in InlineChoices.vue), never read off the feat. So an
 * AppendNodes overlay that adds a `grant` to the feat changed nothing the
 * user could pick — it silently granted the feature outright instead
 * (Reddit 2026-09-12).
 *
 * This module is the single source of truth for that merge, used by BOTH:
 *   - InlineChoices.vue — offers the overlay's grants as extra options,
 *     tagged "homebrew", alongside the computed ones;
 *   - builder-v3.ts — SKIPS those same grant nodes when it evaluates the
 *     feat, so the feature lands only when the user picks it (otherwise the
 *     pick would be a no-op: the feature would already be granted, and the
 *     already-granted filter would hide the option again).
 *
 * Pure — no Vue, no fetch. Tested in tests/unit/hybrid-talent-overlay.test.ts.
 */

import type { RuleNode } from '@heroic4e/shared';

/** The computed-option macro the Hybrid Talent pick uses. */
export const HYBRID_TALENT_MACRO = '$$HYBRID';

export interface TalentOption {
  id: string;
  name: string;
  /** Rendered with a small "homebrew" tag in the picker. */
  homebrew?: boolean;
}

function attr(node: RuleNode, key: string): string {
  const v = (node.attrs ?? {})[key];
  return typeof v === 'string' ? v.trim() : '';
}

/** Does this entry carry a pick whose options are computed from the
 *  character's hybrid classes? (i.e. is it Hybrid Talent, by SHAPE — the
 *  feat id is never hard-coded.) */
export function hasComputedHybridPick(rules: RuleNode[] | undefined | null): boolean {
  return (rules ?? []).some(r =>
    r.tag === 'select'
    && (attr(r, 'Category') || attr(r, 'category')) === HYBRID_TALENT_MACRO);
}

/** Is this grant node a CLASS FEATURE grant? `type` is authoritative when
 *  present (the visual rules editor writes "Class Feature"); .part imports
 *  sometimes omit it, so an unlabelled grant is read off its id. */
export function isClassFeatureGrant(node: RuleNode): boolean {
  if (node.tag !== 'grant') return false;
  const name = attr(node, 'name');
  if (!name) return false;
  const type = attr(node, 'type').toLowerCase().replace(/[\s_-]/g, '');
  if (type) return type === 'classfeature';
  return /CLASS_FEATURE|HYBRID/i.test(name);
}

/** Two rule nodes are "the same rule" for overlay-attribution purposes when
 *  the tag and every attribute the OVERLAY node carries match. */
function sameNode(a: RuleNode, b: RuleNode): boolean {
  if (a.tag !== b.tag) return false;
  for (const [k, v] of Object.entries(a.attrs ?? {})) {
    if ((b.attrs ?? {})[k] !== v) return false;
  }
  return true;
}

/**
 * The Class-Feature grants an overlay ADDED to this entry — i.e. overlay
 * grant nodes that are actually present in the entry's effective (merged)
 * rules. Checking presence rather than trusting the overlay registry means
 * the Sources "homebrew off" toggle is honoured for free: with overlays not
 * merged, nothing matches and the list is empty.
 */
export function overlayAddedFeatureGrants(
  effectiveRules: RuleNode[] | undefined | null,
  overlayRules: RuleNode[] | undefined | null,
): RuleNode[] {
  const rules = effectiveRules ?? [];
  if (rules.length === 0) return [];
  const out: RuleNode[] = [];
  const seen = new Set<string>();
  for (const node of overlayRules ?? []) {
    if (!isClassFeatureGrant(node)) continue;
    const id = attr(node, 'name');
    if (seen.has(id)) continue;
    if (!rules.some(r => sameNode(node, r))) continue;
    seen.add(id);
    out.push(node);
  }
  return out;
}

/** Ids of the features an overlay added to this entry's computed pick.
 *  Empty unless the entry actually carries a `$$HYBRID` pick — a grant
 *  appended to any OTHER entry keeps its plain unconditional meaning. */
export function overlayAddedOptionIds(
  effectiveRules: RuleNode[] | undefined | null,
  overlayRules: RuleNode[] | undefined | null,
): string[] {
  if (!hasComputedHybridPick(effectiveRules)) return [];
  return overlayAddedFeatureGrants(effectiveRules, overlayRules).map(n => attr(n, 'name'));
}

/** The overlay's additions as picker options, in overlay order. */
export function overlayAddedOptions(
  effectiveRules: RuleNode[] | undefined | null,
  overlayRules: RuleNode[] | undefined | null,
  nameFor: (id: string) => string | null | undefined,
): TalentOption[] {
  return overlayAddedOptionIds(effectiveRules, overlayRules).map(id => ({
    id,
    name: nameFor(id) || id,
    homebrew: true,
  }));
}

/**
 * Stock computed options + the overlay's additions. Stock order is kept and
 * homebrew options follow it; an id the class suites already offer is NOT
 * duplicated (it keeps its stock, untagged row).
 */
export function mergeTalentOptions(
  stock: TalentOption[],
  added: TalentOption[],
): TalentOption[] {
  if (added.length === 0) return stock;
  const have = new Set(stock.map(o => o.id));
  return [...stock, ...added.filter(o => !have.has(o.id))];
}

/**
 * The rules to EVALUATE for an entry whose computed pick absorbed some of
 * its grants: the overlay's option-grants are dropped so the feature lands
 * only when picked. Returns the input array untouched when nothing applies.
 */
export function rulesWithoutAbsorbedGrants(
  effectiveRules: RuleNode[] | undefined | null,
  overlayRules: RuleNode[] | undefined | null,
): RuleNode[] {
  const rules = effectiveRules ?? [];
  if (!hasComputedHybridPick(rules)) return rules;
  const absorbed = overlayAddedFeatureGrants(rules, overlayRules);
  if (absorbed.length === 0) return rules;
  return rules.filter(r => !absorbed.some(a => sameNode(a, r)));
}
