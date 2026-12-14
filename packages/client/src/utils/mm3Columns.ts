/**
 * 0.8.319 (4e Discord: the two-column MM3 stat block fails to print from Safari). The block's two columns
 * are CSS columns, and a printed page fragments them. Chrome and Firefox carry CSS columns from page to page;
 * WebKit (Safari, and every browser on an iPad or iPhone) balances the two columns over the WHOLE block as if
 * there were no pages, then cuts that tall box at each page edge: lines sliced in half, powers split across
 * pages, the left column running down every page before the right one starts.
 *
 * Where the browser can't carry CSS columns across a page, the block prints as two explicit column boxes side by
 * side (floats, which every print engine pages line by line), and this file decides which lines go in which box:
 * the traits and powers in reading order, split where the two columns come out closest in height.
 */

/** Characters on one line of a printed column (Georgia at the block's size, half a letter or A4 page). Fitted to
 *  122 traits and powers of three level-25 blocks at letter width: within 0.15 of a line per item on average, and
 *  the split it picks lands within one power of the best one the real heights allow. */
export const MM3_PER_LINE = 62;
/** The same with Compact type on (0.7rem against 0.8rem). */
export const MM3_PER_LINE_COMPACT = 70;
/** A band title (Traits, Standard Actions, …): its line and its padding, in lines. */
export const MM3_BAND_LINES = 1.25;
/** The gap under each trait or power, in lines. */
export const MM3_GAP_LINES = 0.25;

/** Roughly how many lines a run of text takes at `perLine` characters a line (0 for nothing, else at least 1). */
export function textLines(text: string | null | undefined, perLine: number): number {
  const len = (text ?? '').trim().length;
  if (!len) return 0;
  return Math.max(1, Math.ceil(len / Math.max(1, perLine)));
}

/** A trait's or power's estimated height in lines: its heading, then each indented line of text, then the gap. */
export function itemLines(head: string, lines: ReadonlyArray<string | null | undefined>, perLine: number): number {
  // The text lines sit indented under the heading, so a little less fits on each.
  const inner = Math.max(1, perLine - 2);
  return textLines(head, perLine) + lines.reduce((sum, l) => sum + textLines(l, inner), 0) + MM3_GAP_LINES;
}

/**
 * Where the right-hand column starts: the index of its first item, keeping the order (the left column reads
 * first). The split makes the taller column as short as it can be; on a tie the left column takes the extra line,
 * the way CSS columns balance. An item of weight 0 (a line that doesn't print) rides along with its neighbours.
 */
export function splitIndex(weights: readonly number[]): number {
  const w = weights.map(x => (Number.isFinite(x) && x > 0 ? x : 0));
  const total = w.reduce((a, b) => a + b, 0);
  let best = 0;
  let bestTaller = Infinity;
  let left = 0;
  for (let k = 0; k <= w.length; k++) {
    const taller = Math.max(left, total - left);
    if (taller <= bestTaller) { bestTaller = taller; best = k; }
    if (k < w.length) left += w[k];
  }
  return best;
}

/** One column's share of one section (Traits or an action band): items [start, end). */
export interface ColumnPart {
  section: number;
  start: number;
  end: number;
  /** The part opens its section, so the band title goes with it. */
  head: boolean;
  /** The section carries on at the top of the other column. */
  cut: boolean;
}

/** Every section whole, in one column — the one-column block. */
export function wholeSections(counts: readonly number[]): ColumnPart[] {
  return counts.map((n, section) => ({ section, start: 0, end: n, head: true, cut: false }));
}

/**
 * The sections (each a list of item weights) split into a left and a right column in reading order. A section can
 * be cut between two of its items; its continuation opens the right column without a second title, as in the book.
 */
export function splitSections(weights: ReadonlyArray<readonly number[]>): [ColumnPart[], ColumnPart[]] {
  const k = splitIndex(weights.flat());
  const left: ColumnPart[] = [];
  const right: ColumnPart[] = [];
  let base = 0;
  weights.forEach((items, section) => {
    const n = items.length;
    const cut = Math.min(Math.max(k - base, 0), n); // items [0, cut) go left
    if (n === 0) (k > base ? left : right).push({ section, start: 0, end: 0, head: true, cut: false });
    else {
      if (cut > 0) left.push({ section, start: 0, end: cut, head: true, cut: cut < n });
      if (cut < n) right.push({ section, start: cut, end: n, head: cut === 0, cut: false });
    }
    base += n;
  });
  return [left, right];
}

let forced: boolean | null = null;
let nestedColumnsCarry: boolean | null = null;

/** Test and probe hook: force the explicit print columns on (true) or off (false); null goes back to detecting. */
export function setExplicitPrintColumns(v: boolean | null): void { forced = v; }

/**
 * True when this browser should print the two-column block as two explicit column boxes. Detected, not guessed
 * from the browser's name: a tiny hidden box of CSS columns inside a fixed-height box of CSS columns (the outer
 * columns stand in for pages). Chrome and Firefox carry the inner columns into the second "page"; WebKit fills
 * both inner columns on the first one and cuts them, or runs them out sideways. Checked once per page load.
 */
export function needsExplicitPrintColumns(): boolean {
  if (forced != null) return forced;
  if (nestedColumnsCarry == null) nestedColumnsCarry = probeNestedColumns();
  return !nestedColumnsCarry;
}

function probeNestedColumns(): boolean {
  if (typeof document === 'undefined' || !document.body) return true;
  const outer = document.createElement('div');
  try {
    outer.setAttribute('aria-hidden', 'true');
    // Two 200px "pages" of 100px height; inside, a 100px-wide box of two 50px columns holding eight 50px blocks.
    outer.style.cssText = 'position:absolute;left:-10000px;top:0;visibility:hidden;pointer-events:none;width:400px;height:100px;column-count:2;column-gap:0;column-fill:auto;';
    const inner = document.createElement('div');
    inner.style.cssText = 'width:100px;column-count:2;column-gap:0;';
    const blocks: HTMLElement[] = [];
    for (let i = 0; i < 8; i++) {
      const d = document.createElement('div');
      d.style.cssText = 'height:50px;break-inside:avoid;';
      inner.appendChild(d);
      blocks.push(d);
    }
    outer.appendChild(inner);
    document.body.appendChild(outer);
    // Carried: blocks 0-3 fill both inner columns of the first page and block 4 opens the second page (x +200).
    // WebKit: block 4 sits in the first page's second inner column (x +50) or an overflow column (x +100).
    return blocks[4].getBoundingClientRect().left - blocks[0].getBoundingClientRect().left >= 150;
  } catch {
    return false;
  } finally {
    outer.remove();
  }
}
