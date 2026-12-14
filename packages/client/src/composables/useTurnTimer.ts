/**
 * useTurnTimer — the campaign's Turn Timer for the turn now running, read from the turn record.
 *
 * 0.8.363 (lane T1): this used to be a local countdown (30/60/90 s) that nothing at a by-hand table ever started, so the
 * DM's Turn Timer setting showed nothing. It now reads the turn's start (`turnStartedAt`, stamped by every advance —
 * utils/encounterLifecycle) and the limit, and every seat shows the same time left (utils/turnClock). It re-renders only
 * as often as the label can change: every second in the last two minutes, every 30 s while hours are left.
 */

import { computed, onUnmounted, ref, watch } from 'vue';
import { turnClock, turnClockTickMs, type TurnClock } from '../utils/turnClock.js';

export interface TurnTimerSource {
  /** The turn's start (ms number or a Timestamp-like), null when the turn record has none yet. */
  startedAt: unknown;
  /** Seconds per turn; null / 0 = no timer. */
  limitS: number | null | undefined;
  /** False when no clock should run (no fight, or a fight the table's own engine runs). */
  on: boolean;
}

export function useTurnTimer(source: () => TurnTimerSource) {
  const now = ref(Date.now());
  let timer: ReturnType<typeof setTimeout> | null = null;

  const clock = computed<TurnClock | null>(() => {
    const s = source();
    return s.on ? turnClock(s.startedAt, s.limitS, now.value) : null;
  });

  function schedule(): void {
    if (timer) { clearTimeout(timer); timer = null; }
    const c = clock.value;
    if (!c || c.expired) return;
    timer = setTimeout(() => { now.value = Date.now(); schedule(); }, turnClockTickMs(c.leftS));
  }

  // A new turn, a new limit, or the fight starting or ending: read the clock now and re-arm.
  watch(() => { const s = source(); return [s.on, s.limitS, s.startedAt]; }, () => { now.value = Date.now(); schedule(); },
    { immediate: true, deep: true });

  onUnmounted(() => { if (timer) clearTimeout(timer); timer = null; });

  return {
    clock,
    /** 0–1 for the HUD's bar; null = no timer. */
    progress: computed(() => clock.value?.progress ?? null),
    displayTime: computed(() => clock.value?.label ?? ''),
    isWarning: computed(() => !!clock.value?.warning),
  };
}
