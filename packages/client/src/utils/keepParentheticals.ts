/**
 * 0.8.351 (P-PRINT2, the 0.8.318 owed note "damage parentheticals print on their own line"): a parenthetical stays on
 * the line of the number or word it qualifies. Reproduced headless in Chromium, WebKit and Firefox at phone and iPad
 * widths: "…take a –2 penalty to attack rolls" ⏎ "(save ends).", "you gain 7 temporary hit points" ⏎ "(Con modifier;
 * …)", "Perception 24" ⏎ "(passive)" — the browser may break at the space before "(", and at a narrow card width it
 * did, so the parenthetical opened a line of its own.
 *
 * The rule, display-only (copied text, macros and exports keep plain spaces — call this in templates, not in the
 * formatters that feed them):
 *  - the space(s) between a word or number and the "(" after it become one no-break space, so the "(" and the first
 *    word inside it always share a line with what they qualify;
 *  - a SHORT parenthetical (at most three words / 24 characters, no nested brackets — "(save ends)", "(brutal 1)",
 *    "(+2 vs. bloodied)") is glued whole, so it never splits inside either;
 *  - a long one ("(Con modifier; requires Endurance …)") still wraps inside, after its first word.
 * Newlines are left alone; only spaces and tabs are glued.
 */
export const NBSP = ' ';

const SHORT_MAX = 24;

export function keepParentheticals(text: string | null | undefined): string {
  if (text == null) return '';
  const s = String(text);
  if (!s.includes('(')) return s;
  return glue(s);
}

/**
 * A card line as a template prints it: the compendium's bare \r line separators as spaces (Chrome draws a bare \r as a
 * space, Firefox and WebKit as NOTHING — the Studio deck printed "your Constitutionmodifier (+6)" in both), then
 * `keepParentheticals`. PowerCardV3 already turned \r into a space; the Studio's Classic/Modern cards did not.
 */
export function cardText(text: string | null | undefined): string {
  if (text == null) return '';
  return keepParentheticals(String(text).replace(/[ \t]*\r(?!\n)[ \t]*/g, ' '));
}

function glue(s: string): string {
  return s
    // Glue a short, flat parenthetical whole.
    .replace(/\(([^()\r\n]{1,24})\)/g, (whole, inner: string) => {
      if (inner.length > SHORT_MAX || inner.trim().split(/[ \t]+/).length > 3) return whole;
      return `(${inner.replace(/[ \t]+/g, NBSP)})`;
    })
    // Glue every "(" to the word or number before it.
    .replace(/(\S)[ \t]+\(/g, `$1${NBSP}(`);
}
