/**
 * Floating panels stay on screen (ticket 5q7iSrscb83CUyYVhOXR item 9, "various windows can appear partially
 * off screen and be difficult to move. a grabble part on the bottom might help?").
 *
 * One clamp for every floating panel on the table — the sidebar panels popped out to float, the delve's hero card and
 * room panel, the Targets panels, the token card, the attack summary — applied when a panel opens, after every drag
 * step, and whenever the viewport changes size or turns (a phone rotating, a window narrowed, a saved spot from a
 * wider screen). Each panel keeps its own position store; nothing new is remembered.
 */

export interface PanelPoint { x: number; y: number }
export interface PanelSize { w: number; h: number }
export interface PanelBounds { width: number; height: number }

/**
 * The top-left a panel may sit at inside `bounds`: the whole panel inside, `margin` from every edge, when it fits.
 * A panel wider or taller than the room left keeps its top-left edge in — that is where its title bar (the first grab
 * area) is — so it can always be taken hold of and moved. A position that is not a number lands at the margin.
 */
export function clampPanelPosition(pos: PanelPoint, size: PanelSize, bounds: PanelBounds, margin = 8): PanelPoint {
  const axis = (v: number, extent: number, room: number): number => {
    const max = Math.max(margin, room - extent - margin);
    return Number.isFinite(v) ? Math.min(Math.max(v, margin), max) : margin;
  };
  return { x: axis(pos.x, Math.max(0, size.w), bounds.width), y: axis(pos.y, Math.max(0, size.h), bounds.height) };
}

/** The same spot to within half a pixel — a caller writes its position store only when the clamp really moved it. */
export function samePanelPoint(a: PanelPoint | null | undefined, b: PanelPoint | null | undefined): boolean {
  return !!a && !!b && Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5;
}

/**
 * Call `cb` (at most once a frame) whenever the viewport changes size: a resize, a phone turning, the on-screen
 * keyboard or browser bars changing the visual viewport. Returns the unsubscribe.
 */
export function onViewportChange(cb: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  let frame = 0;
  const fire = (): void => {
    if (frame) return;
    frame = window.requestAnimationFrame(() => { frame = 0; cb(); });
  };
  window.addEventListener('resize', fire);
  window.addEventListener('orientationchange', fire);
  const vv = window.visualViewport;
  vv?.addEventListener('resize', fire);
  return () => {
    if (frame) window.cancelAnimationFrame(frame);
    window.removeEventListener('resize', fire);
    window.removeEventListener('orientationchange', fire);
    vv?.removeEventListener('resize', fire);
  };
}

/**
 * Re-run `reclamp` whenever the panel itself changes size (its content grew under a spot near the bottom) or the
 * viewport does. For a component's onMounted; returns the cleanup for its unmount.
 */
export function keepPanelInView(el: HTMLElement | null, reclamp: () => void): () => void {
  const stopViewport = onViewportChange(reclamp);
  let ro: ResizeObserver | null = null;
  if (el && typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(() => reclamp());
    ro.observe(el);
  }
  reclamp();
  return () => { stopViewport(); ro?.disconnect(); };
}

/**
 * Where each floating panel is DRAWN: its saved spot clamped into `bounds` by its measured size. The saved spots stay
 * the user's own — only a drag moves one — so a window narrowed for a moment and widened again puts every panel back
 * where it was put (0.8.331 review: the clamp had been written back into the remembered layout). A panel `sizeOf`
 * cannot measure (not open) is left out; it is drawn at its saved spot until it is.
 */
export function displayedPanelSpots(saved: Readonly<Record<string, PanelPoint>>, sizeOf: (id: string) => PanelSize | null,
  bounds: PanelBounds): Record<string, PanelPoint> {
  const out: Record<string, PanelPoint> = {};
  for (const [id, at] of Object.entries(saved)) {
    const size = sizeOf(id);
    if (size) out[id] = clampPanelPosition(at, size, bounds);
  }
  return out;
}

/** The same drawn spots, panel for panel (`samePanelPoint`) — a caller writes its drawn spots only on a real change. */
export function samePanelSpots(a: Readonly<Record<string, PanelPoint>>, b: Readonly<Record<string, PanelPoint>>): boolean {
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every(k => samePanelPoint(a[k], b[k]));
}

/**
 * Watch a changing set of panels for a change of size (a log that grew from 200 to 500 px ran its foot grab bar off
 * the screen): `cb` at most once a frame. `observe(els)` makes the set exactly `els` — only a panel new to it is
 * observed (observing reports its size once), so calling it from `cb` itself does not loop. `stop()` disconnects.
 * Inert where ResizeObserver is missing.
 */
export function watchPanelSizes(cb: () => void): { observe(els: Iterable<Element>): void; stop(): void } {
  if (typeof ResizeObserver === 'undefined') return { observe: () => {}, stop: () => {} };
  let frame: ReturnType<typeof setTimeout> | number | null = null;
  const later = (f: () => void): ReturnType<typeof setTimeout> | number =>
    typeof requestAnimationFrame === 'function' ? requestAnimationFrame(() => f()) : setTimeout(f, 16);
  const ro = new ResizeObserver(() => {
    if (frame !== null) return;
    frame = later(() => { frame = null; cb(); });
  });
  const watched = new Set<Element>();
  return {
    observe(els) {
      const now = new Set(els);
      for (const el of [...watched]) if (!now.has(el)) { ro.unobserve(el); watched.delete(el); }
      for (const el of now) if (!watched.has(el)) { ro.observe(el); watched.add(el); }
    },
    stop() {
      if (frame !== null) {
        if (typeof frame === 'number' && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame);
        else clearTimeout(frame as ReturnType<typeof setTimeout>);
      }
      frame = null;
      ro.disconnect();
      watched.clear();
    },
  };
}
