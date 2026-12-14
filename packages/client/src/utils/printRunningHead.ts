/**
 * A running head for the printable sheets (0.8.317): the character's name on every printed page after the first,
 * and "Page N of M" on every page, as CSS page-margin boxes. 0.8.353 (P-PRINT3): the counter moved to the top right, so
 * the head of each page reads name (the layouts' own repeating band, a table header group) + "Page N of M"; the three
 * print layouts (print sheet, MM3 block, custom sheet) pass no text — their band carries the name. Measured: Chromium
 * keeps the margin rules, Firefox (Playwright 1511) and WebKit (2272) drop them at parse (no CSSMarginRule, @page cssText
 * without them), so the counter is Chrome/Edge only. Chrome and Edge draw these (131+); Firefox and
 * Safari do not, and print the page exactly as before — the sheet's own header is on page 1 either way, and every
 * power, trait and entry already stays whole across a page break. No Vue here; composables/usePrintRunningHead.ts
 * puts the rule on the page while a print page is open.
 */

/** A CSS string literal: quotes and backslashes escaped, line breaks flattened. */
export function cssString(s: string): string {
  return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]+/g, ' ')}"`;
}

/** The @page rules for a running head (null or empty: the page counter alone). */
export function runningHeadCss(text: string | null | undefined): string {
  const head = (text ?? '').trim();
  const box = 'font: 8pt Georgia, "Times New Roman", serif; color: #555;';
  return [
    '@page {',
    head ? `  @top-left { content: ${cssString(head)}; ${box} }` : '',
    `  @top-right { content: "Page " counter(page) " of " counter(pages); ${box} }`,
    '}',
    // Page 1 carries the sheet's own name band; the running head starts on page 2.
    head ? '@page :first { @top-left { content: none; } }' : '',
  ].filter(Boolean).join('\n');
}
