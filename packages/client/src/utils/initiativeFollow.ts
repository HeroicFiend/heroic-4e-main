/**
 * 0.8.366 (v7bm3hyz): a long initiative list keeps the creature whose turn it is in view.
 *   scroll — the list scrolls to its row when the turn changes (the default);
 *   top    — the list is read from the creature up now, round the end of the order (each row keeps its place number);
 *   off    — the list is left where the seat put it.
 */
export type TurnView = 'scroll' | 'top' | 'off';
const KEY = 'h4e-init-turn-view';

export function readTurnView(): TurnView {
  try {
    const v = localStorage.getItem(KEY);
    return v === 'top' || v === 'off' ? v : 'scroll';
  } catch { return 'scroll'; }
}
export function saveTurnView(v: TurnView): void {
  try { localStorage.setItem(KEY, v); } catch { /* private window */ }
}

/** The rows in the order they are listed, each with its place in the order. With `top`, from the current one round. */
export function followTurnRows<T extends { id: string }>(rows: readonly T[], currentId: string | null, top: boolean): Array<{ c: T; idx: number }> {
  const all = rows.map((c, idx) => ({ c, idx }));
  if (!top || !currentId) return all;
  const at = all.findIndex(r => r.c.id === currentId);
  return at <= 0 ? all : [...all.slice(at), ...all.slice(0, at)];
}

/** The nearest ancestor that scrolls up and down (the list itself, or the panel it sits in). */
function scrollerOf(el: HTMLElement): HTMLElement | null {
  for (let n = el.parentElement; n; n = n.parentElement) {
    const oy = getComputedStyle(n).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && n.scrollHeight > n.clientHeight + 1) return n;
  }
  return null;
}

/** Scroll the row's own scroller (never the page) so the row is fully in view, with a row's margin above it. */
export function scrollRowIntoView(row: Element | null): void {
  if (!(row instanceof HTMLElement)) return;
  const box = scrollerOf(row);
  if (!box) return;
  const r = row.getBoundingClientRect();
  const b = box.getBoundingClientRect();
  const margin = Math.min(r.height, 48);
  if (r.top < b.top + margin) box.scrollTop -= (b.top + margin) - r.top;
  else if (r.bottom > b.bottom) box.scrollTop += r.bottom - b.bottom + 4;
}
