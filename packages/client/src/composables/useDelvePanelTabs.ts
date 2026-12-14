/**
 * U-FLOW (Session G owed: "tablet widths under 900 px are tight"): between the phone layout (< 768 px, the strip and
 * bands) and a desktop, the delve's three floating panels — the room card, the hero card and the Targets pane — land
 * on each other over a map 500 px wide (the power rail and the initiative sidebar keep their columns). From 768 to
 * 899 px they collapse to tabs: one panel at a time in the map's top-left corner, a tab strip to switch, and the
 * panel the moment needs opened for you (Targets while a card is primed or a target marked; the hero card when the
 * turn reaches you).
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';

export type DelveTab = 'room' | 'hero' | 'targets';

export const TABLET_TABS_MIN = 768;
export const TABLET_TABS_MAX = 899;

export function tabletTabsActive(viewportWidth: number): boolean {
  return viewportWidth >= TABLET_TABS_MIN && viewportWidth <= TABLET_TABS_MAX;
}

/** The tab the moment calls for, or null to leave the reader's pick alone. */
export function tabFor(prev: { targetsOpen: boolean; myTurn: boolean }, next: { targetsOpen: boolean; myTurn: boolean }, active: DelveTab): DelveTab | null {
  if (next.targetsOpen && !prev.targetsOpen) return 'targets';
  if (!next.targetsOpen && prev.targetsOpen && active === 'targets') return 'hero';
  if (next.myTurn && !prev.myTurn) return next.targetsOpen ? 'targets' : 'hero';
  return null;
}

/** 0.8.351 (O-FLOW-UX): while a window is answered on the map (a teleport's squares), the tab's panel steps aside — at
 *  820 px the hero card covered the lit squares — until the player taps a tab to look at one anyway. */
export function tabPanelShows(on: boolean, active: DelveTab, t: DelveTab, picking: boolean, peeked: boolean): boolean {
  return !on || ((!picking || peeked) && active === t);
}

export function useDelvePanelTabs(opts: { enabled: () => boolean; targetsOpen: () => boolean; myTurn: () => boolean; picking?: () => boolean }) {
  const width = ref(typeof window !== 'undefined' ? window.innerWidth : 1280);
  const onResize = (): void => { width.value = window.innerWidth; };
  if (typeof window !== 'undefined') window.addEventListener('resize', onResize);
  onBeforeUnmount(() => { if (typeof window !== 'undefined') window.removeEventListener('resize', onResize); });

  const on = computed(() => opts.enabled() && tabletTabsActive(width.value));
  const active = ref<DelveTab>('hero');
  watch(() => ({ targetsOpen: opts.targetsOpen(), myTurn: opts.myTurn() }), (next, prev) => {
    const to = tabFor(prev ?? { targetsOpen: false, myTurn: false }, next, active.value);
    if (to) active.value = to;
  });

  const picking = computed(() => !!opts.picking?.());
  const peeked = ref(false);
  watch(picking, () => { peeked.value = false; });
  /** Is this panel on screen? Always, outside the tablet band. */
  const shows = (t: DelveTab): boolean => tabPanelShows(on.value, active.value, t, picking.value, peeked.value);
  const select = (t: DelveTab): void => { active.value = t; peeked.value = true; };
  return { on, active, shows, select };
}
