/**
 * 0.8.351 (V-CTABLE — C-TABLE's owed item): the seat's own Ctrl+Z at the plain campaign table restored HP, temporary
 * HP, surges and conditions only. Powers used (a card pressed by mistake, a two-use card's count) and death saves (a
 * mis-rolled or mis-clicked save) were not covered. One snapshot of everything the seat's live doc holds that a click
 * can change, and the values to put back.
 */
export interface SeatVitalsSnapshot {
  currentHp: number;
  tempHp: number;
  surgesRemaining: number;
  activeConditions: unknown[];
  deathSaves: { successes: number; failures: number };
  secondWindUsed: boolean;
  usedPowers: string[];
  usesSpent: Record<string, number>;
}

export function seatVitalsSnapshot(v: {
  currentHp: number; tempHp: number; surgesRemaining: number; activeConditions: unknown[];
  deathSaves: { successes: number; failures: number }; secondWindUsed: boolean;
  usedPowers: Iterable<string>; usesSpent: Record<string, number>;
}): SeatVitalsSnapshot {
  return {
    currentHp: v.currentHp,
    tempHp: v.tempHp,
    surgesRemaining: v.surgesRemaining,
    activeConditions: JSON.parse(JSON.stringify(v.activeConditions)) as unknown[],
    deathSaves: { successes: v.deathSaves.successes, failures: v.deathSaves.failures },
    secondWindUsed: v.secondWindUsed,
    usedPowers: [...v.usedPowers],
    usesSpent: { ...v.usesSpent },
  };
}

