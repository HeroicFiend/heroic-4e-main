/**
 * `requires` on an ITEM PROPERTY rule, resolved by name.
 *
 * A superior implement (PH3) carries one extra property, and the property is
 * yours only if you have Superior Implement Training for that implement. The
 * compendium says so in the rule node itself — the Accurate orb
 * (ID_FMP_SUPERIOR_IMPLEMENT_100) is:
 *
 *   <statadd name="implement:attack(Accurate orb)" value="+1"
 *            type="Superior Implement"
 *            requires="Superior Implement Training (Accurate orb)" />
 *
 * …and until 0.8.309 nothing read that `requires`. The property channel that
 * actually applies the +1 (powerMath's implementPropertyAttackTerms, fed from
 * the item's printed Properties field, and the delve's own item stamp in
 * heroSetup) never looked at the item's rule nodes at all, so the bonus landed
 * on any character who picked the orb up. The slot badge said "Requires
 * Superior Implement Training (Accurate orb)" at the same time the attack
 * workup counted the +1 — the badge and the math disagreed.
 *
 * This module is the gate, and it is written for ANY `requires` naming a feat
 * or feature, not for this one item: the same expression grammar the
 * interpreter reads (`!`, `&`, `|`, parentheses, "11 level", "Paragon Tier"),
 * resolved against the names the character actually has.
 *
 * FAIL CLOSED: a `requires` we cannot satisfy suppresses the property. A
 * `requires` we cannot PARSE resolves through the same atom path and, finding
 * no such name, also suppresses it. The character keeps the item, its
 * enhancement and its book text — only the extra property's number is held
 * back, with the requirement named so the sheet can say why.
 */

import type { RuleNode } from '../types.js';
import { checkRequiresWith } from '../interpreter/requires-checker.js';

/** What the character has, for a by-name `requires` check. */
export interface RequiresNameContext {
  /** Every feat / feature / class / race / power name the character has, as
   *  printed. Matching is case-insensitive and whitespace-normalized. */
  names: Iterable<string>;
  /** Character level — for "11 level" / "Paragon Tier" / "Epic Tier" atoms. */
  level?: number;
}

const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');

/**
 * Is a `requires` attribute satisfied by the character's NAMES (and level)?
 *
 * Empty / missing `requires` is an open gate — the overwhelming majority of
 * rules carry none and must keep applying exactly as before.
 */
export function requiresMetByName(
  requires: string | null | undefined,
  ctx: RequiresNameContext,
): boolean {
  const have = new Set([...ctx.names].map(n => norm(String(n))).filter(Boolean));
  const level = ctx.level ?? 1;
  return checkRequiresWith(requires, atom => {
    const lvl = /^(\d+)\s+level$/i.exec(atom);
    if (lvl) return level >= parseInt(lvl[1], 10);
    if (/^paragon tier$/i.test(atom)) return level >= 11;
    if (/^epic tier$/i.test(atom)) return level >= 21;
    if (/^heroic tier$/i.test(atom)) return level < 11;
    return have.has(norm(atom));
  });
}

/** Superior-implement property words (MME/HotFL). The applied ones
 *  (accurate/unerring/undeniable/unstoppable/deadly/energized) and the
 *  display-only ones are all gated together: they are the one property the
 *  training feat buys. */
const SUPERIOR_PROPERTY_WORDS = new Set([
  'accurate', 'unerring', 'undeniable', 'unstoppable', 'deadly',
  'distant', 'forceful', 'empowered crit', 'shielding',
]);

/** Is this property word a superior implement's extra property (rather than an
 *  ordinary weapon property like "off-hand" or "versatile")? */
export function isSuperiorImplementProperty(property: string): boolean {
  const p = norm(property);
  return SUPERIOR_PROPERTY_WORDS.has(p) || /^energized \(/.test(p);
}

/** A rule node that feeds a property/card channel — the shape itemCardStatName
 *  admits, plus anything typed "Superior Implement". Only these carry a
 *  `requires` that is about the PROPERTY rather than about the item existing. */
function isPropertyRule(n: RuleNode): boolean {
  if (n?.tag !== 'statadd') return false;
  if (norm(n.attrs?.type ?? '') === 'superior implement') return true;
  const name = n.attrs?.name ?? '';
  return /^(.+:(?:attack|damage))\(.+\)$/i.test(name)
    || /^(attack|damage) rolls(\(.+\))?$/i.test(name)
    || /:healing$/i.test(name);
}

/**
 * The `requires` strings on an item's property rules that the character does
 * NOT meet. Empty array = every property rule's gate is open.
 *
 * `rawRules` is `unknown` because every caller holds it loosely (saved payload
 * rows, browse rows, the delve's sources) — a non-array is simply no rules.
 */
export function unmetPropertyRequires(
  rawRules: unknown,
  ctx: RequiresNameContext,
): string[] {
  if (!Array.isArray(rawRules)) return [];
  const out: string[] = [];
  for (const node of rawRules as RuleNode[]) {
    if (!isPropertyRule(node)) continue;
    const req = node.attrs?.requires;
    if (!req || !req.trim()) continue;
    if (requiresMetByName(req, ctx)) continue;
    if (!out.includes(req.trim())) out.push(req.trim());
  }
  return out;
}

/**
 * The property words that still apply, given the item's own rule nodes.
 *
 * When a property rule's `requires` is unmet, the item's SUPERIOR properties
 * are withheld — they are what that rule prices. Ordinary weapon properties
 * ("off-hand", "versatile", "heavy thrown") are untouched: they drive wield
 * and bucket tokens that have nothing to do with the training feat, and
 * dropping them would break the weapon.
 *
 * With no rules, no `requires`, or every gate open, the list comes back as it
 * went in (same order, same casing) — this is a filter, never a rewrite.
 */
export function allowedItemProperties(
  properties: readonly string[] | null | undefined,
  rawRules: unknown,
  ctx: RequiresNameContext,
): string[] {
  const props = [...(properties ?? [])];
  if (props.length === 0) return props;
  if (unmetPropertyRequires(rawRules, ctx).length === 0) return props;
  return props.filter(p => !isSuperiorImplementProperty(p));
}
