/**
 * 0.8.363 (lane T1, the gap lane D left): the campaign's Turn Timer at a by-hand table, read from the turn record.
 *
 * The setting (`settings.turnTimerSeconds`) was only ever an idle guard for a delve or an engine-run fight; at a by-hand
 * table the old countdown (composables/useTurnTimer) was never started, so nothing was shown. Every turn advance now
 * stamps `turnStartedAt` (utils/encounterLifecycle `advanceTurnPatch` / `fightStartTurn`), and every seat works out the
 * time left from that and the limit — the same answer on every screen, after a reload, on a phone, and with no DM tab
 * open. A play-by-post DM gives a day a turn, so long limits read as hours ("22 h left"), not a seconds countdown.
 * Nothing is ended when the time runs out at a by-hand table: it says so, and the table decides.
 */

export interface TurnClock {
  /** Seconds left (never below 0). */
  leftS: number;
  /** 1 = the whole turn left, 0 = none. */
  progress: number;
  /** "22 h left", "1 h 30 min left", "12 min left", "0:45 left", "Time's up". */
  label: string;
  /** The last tenth of the turn (at least the last 10 seconds), and after. */
  warning: boolean;
  expired: boolean;
}

/** `turnStartedAt` as milliseconds: a number (what the advance writes), or a Firestore Timestamp-like; else null. */
export function turnStartedMs(v: unknown): number | null {
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
  if (v && typeof (v as { toMillis?: unknown }).toMillis === 'function') {
    const ms = (v as { toMillis: () => number }).toMillis();
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  return null;
}

/** "22 h left" for a long limit, minutes in the last hours, a m:ss countdown only in the last two minutes. */
export function turnClockLabel(leftS: number): string {
  const s = Math.max(0, Math.ceil(leftS));
  if (s <= 0) return "Time's up";
  if (s >= 10 * 3600) return `${Math.ceil(s / 3600)} h left`; // a day's turn reads "24 h left" as it starts
  if (s >= 3600) {
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    return m > 0 ? `${h} h ${m} min left` : `${h} h left`;
  }
  if (s >= 120) return `${Math.ceil(s / 60)} min left`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}:${String(r).padStart(2, '0')} left` : `${r} s left`;
}

/** The clock for the turn that started at `startedAt` with `limitS` seconds. Null = no timer, or no stamp yet. */
export function turnClock(startedAt: unknown, limitS: number | null | undefined, now: number): TurnClock | null {
  const start = turnStartedMs(startedAt);
  if (start == null || limitS == null || !(limitS > 0)) return null;
  const leftS = Math.max(0, (start + limitS * 1000 - now) / 1000);
  const expired = leftS <= 0;
  return {
    leftS,
    progress: Math.max(0, Math.min(1, leftS / limitS)),
    label: turnClockLabel(leftS),
    warning: expired || leftS <= Math.max(10, limitS * 0.1),
    expired,
  };
}

/** How long until the label can next change — a minute-scale label need not re-render every second. */
export function turnClockTickMs(leftS: number): number {
  if (leftS <= 0) return 60_000;
  if (leftS <= 130) return 1_000;
  if (leftS < 3600) return 5_000;
  return 30_000;
}
