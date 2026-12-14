/**
 * 0.8.353 (lane T-FIGHTER15 — a user's Wx7JAanaLitklacPXR9u, "Why is my Kensai Focus Glaive not applying to this attack?").
 *
 * Kensei Focus (PHB, Kensei 11): "You gain a +1 bonus to weapon attack rolls with a melee weapon of your choice." The builder
 * saves the choice as its own element, "Kensei Focus Glaive" ("+1 Glaive,weapon:attack"), and the stamp carries it as a rider
 * whose scope is the weapon's NAME — a flex token the stamp leaves as a tag when the wield did not answer it at save.
 *
 * (1) `riderTagPredicate` — such a tag is read as a keyword (the power's keywords, class name or name, as before) OR as the
 *     weapon in hand by that name (`weaponName`, which also reads "Glaive +4" and an enchantment's own name). A tag naming a
 *     class or a power never names a weapon, so nothing else changes.
 * (2) `dropChoiceModsClaimedByVariant` — the feature's own sentence compiles to a manual toggle ("with a melee weapon of your
 *     choice"): the seat was asked to say when the +1 applied. Where the stamp carries the chosen variant ("<feature> <pick>",
 *     the same roll), the variant is the bonus and the toggle goes — the two together would count the +1 twice.
 */
import type { Modifier, Predicate } from './types.js';

export function riderTagPredicate(tag: string): Predicate {
  return { kind: 'or', any: [{ kind: 'keyword', any: [tag] }, { kind: 'weaponName', any: [tag] }] };
}

const CHOICE_LABEL = /\bof your choice\b|\byou (?:choose|chose)\b|\bthe chosen\b/i;

function hasChoiceToggle(p: Predicate | undefined): boolean {
  if (!p) return false;
  if (p.kind === 'manual') return CHOICE_LABEL.test(p.label);
  if (p.kind === 'and') return p.all.some(hasChoiceToggle);
  if (p.kind === 'or') return p.any.some(hasChoiceToggle);
  return false;
}

const bare = (s: string): string => s.replace(/\s*\((?:feat|item|power|class feature|racial trait|theme|paragon path|epic destiny|hybrid)\)\s*$/i, '').trim().toLowerCase();

/**
 * The compiled modifiers minus every "of your choice" toggle whose chosen variant the stamp carries (same roll, the stamped
 * rider's source = the feature's name + the pick). Returns the kept list and the sources dropped (for the seat's lines).
 */
export function dropChoiceModsClaimedByVariant(compiled: readonly Modifier[], stamped: readonly Modifier[]): { kept: Modifier[]; dropped: string[] } {
  const dropped: string[] = [];
  const kept = compiled.filter(m => {
    if (m.stackingKey?.startsWith('rider:') || !hasChoiceToggle(m.predicate)) return true;
    const src = bare(m.source);
    const variant = stamped.find(r => r.applies === m.applies && bare(r.source).startsWith(`${src} `) && bare(r.source).length > src.length + 1);
    if (!variant) return true;
    dropped.push(`${m.source} → ${variant.source}`);
    return false;
  });
  return { kept, dropped };
}
