/**
 * Display names for enchanted gear.
 *
 * Composite items (a base item plus an attached enchantment template) used
 * to render as a raw join — "Greatbow + Poison Weapon +1" — which reads
 * like an equation instead of an item. 4e names these the way the books
 * do: the enchantment's adjective in front, the plus at the end
 * ("Poison Greatbow +1"), or an "of …" phrase kept behind the noun
 * ("Holy Symbol of Battle +2"). Tracker C30kp4Oi.
 *
 * Display only — the stored base name and the enchantment record are
 * untouched, so weapon-table lookups (which match the base name as a
 * substring) and exact-name bonus buckets (which match `baseName`) keep
 * working.
 */

/** Slot nouns the BASE name already supplies, so the enchantment's copy of
 *  them is redundant ("Poison **Weapon** +1" on a Greatbow). */
const SLOT_NOUNS = /\b(weapons?|armou?r|implements?|ammunition|shields?)\b/gi;

/** Words kept even when they also appear in the base name — dropping these
 *  would mangle the phrase. */
const KEEP = new Set(['of', 'the', 'and']);

/**
 * Compose the display name for a base item + enchantment pair.
 * Returns the base name unchanged when there's no enchantment, and falls
 * back to the old "base + enchant" join whenever the reduction would lose
 * information (nothing recognizable left to hang on the base name).
 */
export function composeItemDisplayName(
  baseName: string,
  enchantName?: string | null,
): string {
  const base = (baseName ?? '').trim();
  const ench = (enchantName ?? '').trim();
  if (!ench) return base;
  if (!base) return ench;

  // Trailing enhancement ("+1") always lands at the end of the result.
  const plusMatch = ench.match(/\s*\+(\d+)\s*$/);
  const plus = plusMatch ? ` +${plusMatch[1]}` : '';
  const body = plusMatch ? ench.slice(0, plusMatch.index).trim() : ench;

  const baseLower = base.toLowerCase();
  const baseWords = new Set(baseLower.split(/\s+/));
  /** The base name already says this word — as its own word ("Symbol of
   *  Battle" on a Holy Symbol) or inside one ("Staff of Ruin" on a
   *  QuarterSTAFF). The ≥3-char floor keeps short fragments from matching
   *  by accident. */
  const saidByBase = (w: string): boolean => {
    const lw = w.toLowerCase();
    return baseWords.has(lw) || (lw.length >= 3 && baseLower.includes(lw));
  };
  const qualifier = body
    .replace(SLOT_NOUNS, ' ')
    .split(/\s+/)
    .filter(w => w && (KEEP.has(w.toLowerCase()) || !saidByBase(w)))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Nothing distinctive left ("Magic Weapon +1") — the plus is the item.
  if (!qualifier) return `${base}${plus}`;
  // A dangling connective means the reduction ate the meaning; keep the
  // old join rather than print "Greatbow of +2".
  if (/^(of|the|and)$/i.test(qualifier)) return `${base} + ${ench}`;
  // "of …" phrases read behind the noun; adjectives read in front.
  if (/^of\b/i.test(qualifier)) return `${base} ${qualifier}${plus}`;
  return `${qualifier} ${base}${plus}`;
}
