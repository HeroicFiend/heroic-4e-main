/**
 * Repair run-together subheadings in imported CB field text. Epic-destiny
 * "Immortality" fields (and friends) lost their paragraph breaks at import
 * time in two ways (2026-08-01, verified across the ED corpus):
 *   - bare carriage returns ("Living the Destiny\rAlthough…") — HTML/CSS
 *     never treats a lone \r as a line break, so it renders as a space;
 *   - fully fused boundaries ("Exarch or Free Agent?One or more gods…").
 * Normalize \r to real newlines, then split the remaining fused boundaries.
 * The fused-boundary match requires two preceding lowercase letters (or
 * sentence punctuation) so interior-caps names like "McMillan" survive.
 */
export function fixRunOnText(text: string | null | undefined): string {
  if (!text) return '';
  // 0.8.311: a field value that is not a string (a number, a list — the entry page maps every field through
  // here) crashed the whole page with "e.replace is not a function" (9 prod reports on 0.8.310).
  if (typeof text !== 'string') return String(text);
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/([a-z]{2}|[?.!])(?=[A-Z])/g, '$1\n\n');
}
