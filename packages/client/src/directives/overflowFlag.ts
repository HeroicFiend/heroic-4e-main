/**
 * 0.8.357 (P1) — `v-overflow-flag`: marks a row that scrolls sideways with `data-overflows`, and only while it does.
 *
 * A strip of controls that may not fit a narrow screen scrolls inside itself and fades its far edge to say "more this
 * way". The fade was painted always, so on a screen where everything fitted, the last control of the row was dimmed
 * for no reason. With this the fade (and anything else a row does when it is cut) is styled on `[data-overflows]`.
 */
import type { ObjectDirective } from 'vue';

/** Does content of this width overflow a box of that width? (One pixel of rounding is not an overflow.) */
export function overflows(scrollWidth: number, clientWidth: number): boolean {
  return scrollWidth > clientWidth + 1;
}

interface Watched { ro: ResizeObserver | null; mo: MutationObserver | null; sync: () => void }
const WATCHED = new WeakMap<HTMLElement, Watched>();

function sync(el: HTMLElement): void {
  if (overflows(el.scrollWidth, el.clientWidth)) el.dataset.overflows = 'true';
  else delete el.dataset.overflows;
}

export const vOverflowFlag: ObjectDirective<HTMLElement> = {
  mounted(el) {
    const run = () => sync(el);
    const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(run) : null;
    ro?.observe(el);
    // A child added, removed or relabelled changes what the row needs.
    const mo = typeof MutationObserver === 'function' ? new MutationObserver(run) : null;
    mo?.observe(el, { childList: true, subtree: true, characterData: true });
    WATCHED.set(el, { ro, mo, sync: run });
    run();
  },
  updated(el) { WATCHED.get(el)?.sync(); },
  unmounted(el) {
    const w = WATCHED.get(el);
    w?.ro?.disconnect();
    w?.mo?.disconnect();
    WATCHED.delete(el);
  },
};
