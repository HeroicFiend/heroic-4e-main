/**
 * Update 2 (the kit): when the page-change line shows. A change that completes inside `showAfterMs` shows nothing (no
 * flash on a fast page); a slower one shows the line as "loading" until the page arrives, then "done" for `fadeMs`
 * while it fades, then nothing. A new change during the fade starts over. Pure but for the timers it is handed.
 * Tested in tests/unit/u2-kit.test.ts.
 */
export type RouteProgressState = 'idle' | 'loading' | 'done';

export interface RouteProgressTimers {
  set: (fn: () => void, ms: number) => unknown;
  clear: (handle: unknown) => void;
}

export function createRouteProgress(
  onState: (s: RouteProgressState) => void,
  opts: { showAfterMs?: number; fadeMs?: number; timers?: RouteProgressTimers } = {},
) {
  const showAfterMs = opts.showAfterMs ?? 140;
  const fadeMs = opts.fadeMs ?? 260;
  const timers: RouteProgressTimers = opts.timers ?? {
    set: (fn, ms) => setTimeout(fn, ms),
    clear: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
  };
  let state: RouteProgressState = 'idle';
  let showTimer: unknown = null;
  let fadeTimer: unknown = null;
  const to = (s: RouteProgressState): void => { if (s !== state) { state = s; onState(s); } };
  const clearAll = (): void => {
    if (showTimer != null) { timers.clear(showTimer); showTimer = null; }
    if (fadeTimer != null) { timers.clear(fadeTimer); fadeTimer = null; }
  };

  return {
    /** A page change began. */
    start(): void {
      clearAll();
      if (state === 'done') to('idle');
      if (state === 'loading') return;
      showTimer = timers.set(() => { showTimer = null; to('loading'); }, showAfterMs);
    },
    /** The page arrived (or the change failed). */
    finish(): void {
      if (showTimer != null) { timers.clear(showTimer); showTimer = null; }
      if (state !== 'loading') return;
      to('done');
      fadeTimer = timers.set(() => { fadeTimer = null; to('idle'); }, fadeMs);
    },
    dispose(): void { clearAll(); },
    state: (): RouteProgressState => state,
  };
}
