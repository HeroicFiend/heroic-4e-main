/**
 * Update 2 (the kit): "it cannot be pressed twice". A press runs the work once; while the work's promise is pending a
 * second press does nothing, and the flag says busy — whether the work finishes or throws. The error still reaches
 * the caller's own handling (it is re-thrown to whoever awaits the run; the button itself does not await it).
 *
 * Pure but for the flag it is handed (a Vue ref, or anything with a `value`). Tested in tests/unit/u2-kit.test.ts.
 */
export interface BusyFlag { value: boolean }

export function guardedRun(flag: BusyFlag): (work: () => unknown) => Promise<boolean> {
  return async (work) => {
    if (flag.value) return false;
    flag.value = true;
    try {
      await work();
      return true;
    } finally {
      flag.value = false;
    }
  };
}
