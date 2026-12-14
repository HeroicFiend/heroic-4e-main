/**
 * A background's benefit applies once.
 *
 * The Character Builder keeps a background's own printed benefit on a separate
 * "Background Choice" element — "Silent Hunter Benefit" (`_IsBenefit`,
 * `_SupportsID` = the background) — answered under the Background Benefit
 * select. Our compendium ALSO carries that benefit on the background element
 * itself: the Dragon and Forgotten Realms backgrounds came in with empty rules
 * and the builder has no picker for the benefit element, so choosing one
 * applied nothing until migration 050 put the benefit on the
 * background. A save the Character Builder wrote carries both — the background
 * and its benefit pick — and the builder evaluated both: Fighter_Assassin_21's
 * Silent Hunter paid its +1 Perception and +1 Stealth twice (15 and 29 where
 * CB says 14 and 28, 0.8.317 round trip).
 *
 * So the pick adds only what the background does not already give. A rule node
 * the background element carries (same tag, same attributes — the bonus TYPE
 * aside: 050 wrote "Background" where CB's element writes none) cancels one
 * identical node of the pick. What is left is the rest of CB's printed benefit
 * that 050 never synthesized (a language select, a class-skill modify, a
 * conditional saving throw), so an imported character gets the whole benefit
 * exactly once, and a background with no rules of its own leaves its pick
 * untouched.
 */
import type { RuleNode } from '../types.js';

function nodeKey(n: RuleNode): string {
  const attrs = Object.entries(n.attrs ?? {})
    .filter(([k]) => k !== 'type' && k !== 'Type')
    .map(([k, v]) => [k, String(v).trim().replace(/^\+(?=\d)/, '')] as const)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${n.tag}|${attrs.map(([k, v]) => `${k}=${v}`).join('|')}`;
}

export function backgroundBenefitRules(
  pickRules: RuleNode[],
  backgroundRules: readonly RuleNode[] | null | undefined,
): RuleNode[] {
  if (!backgroundRules?.length || !pickRules.length) return pickRules;
  const have = new Map<string, number>();
  for (const n of backgroundRules) {
    const k = nodeKey(n);
    have.set(k, (have.get(k) ?? 0) + 1);
  }
  return pickRules.filter(n => {
    const k = nodeKey(n);
    const left = have.get(k) ?? 0;
    if (left <= 0) return true;
    have.set(k, left - 1);
    return false;
  });
}

// ─────────────────── the ONE benefit, when the background has a benefit of its own ───────────────────
//
// 0.8.358 (7hTjsLRhOf0zEe8O6MVZ): eight backgrounds carry BOTH associated skills and a printed benefit
// of their own — Dragon 371's seven "Legacy of Acererak" backgrounds (Adventurer's Scion: reroll a monster
// knowledge check) and Urban Shaman. The book's rule is one benefit, and the Character Builder offers the
// printed one as an option of the same select as "+2 to Arcana" and "Arcana class skill". Our picker offered
// only the skills, so the printed benefit could not be taken, and a character that wanted it kept an open
// choice for ever.
//
// The select is the scaffolding's "Background Benefit" element; its options are the 147 "Background Choice"
// elements of that category, among them 89 named "<background> Benefit" (each one's `_SupportsID` is that
// background — checked against the import: 89 of 89 by name).

/** Where the one benefit is recorded when it is an ELEMENT (the printed benefit, or a Character Builder
 *  save's "+2 to Arcana"): the Background Benefit select's own key. */
export const BACKGROUND_BENEFIT_CATEGORY = 'ID_INTERNAL_INTERNAL_BACKGROUND_BENEFIT';
export const BACKGROUND_BENEFIT_KEY = `Background Choice:${BACKGROUND_BENEFIT_CATEGORY}`;

export interface BenefitOption { internalId: string; name: string }

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** The printed benefit of a background, among the select's options: the one named "<background> Benefit". */
export function ownBenefitOption<T extends BenefitOption>(backgroundName: string | null | undefined, options: readonly T[]): T | null {
  const name = (backgroundName ?? '').trim();
  if (!name) return null;
  return options.find(o => sameName(o.name, `${name} Benefit`)) ?? null;
}

/** What an option of the select IS, from its name: the three standard benefits, or a background's own. */
export function readBenefitOption(name: string): { kind: 'bonus' | 'class' | 'lang' | 'own'; target: string } | null {
  const n = name.trim();
  let m = /^\+2 to (.+)$/i.exec(n);
  if (m) return { kind: 'bonus', target: m[1].trim() };
  m = /^(.+) class skill$/i.exec(n);
  if (m) return { kind: 'class', target: m[1].trim() };
  m = /^Learn (.+)$/i.exec(n);
  if (m) return { kind: 'lang', target: m[1].trim() };
  m = /^(.+) Benefit$/i.exec(n);
  if (m) return { kind: 'own', target: m[1].trim() };
  return null;
}
