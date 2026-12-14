/**
 * 0.8.362 (lane E2, s2PipAEZ: "there's no prompt to use fey charge for charges"). Fey Charge: "When you
 * charge, you can expend your fey step racial power as a free action to replace up to 5 squares of your charge movement
 * with teleportation." The engine judges a Charge with a teleport leg (`teleport: { to }`, the rest of `path` walked
 * from there); the table offers it when the hero has the power ready. These are the pure halves of that offer.
 */
type Cell = { x: number; y: number };

/** The ways a drawn charge path can open with a teleport: its first k squares replaced (k = up to `most`, longest first),
 *  landing on the k-th square and walking the rest. */
export function chargeTeleportSplits(steps: readonly Cell[], most = 5): Array<{ to: Cell; path: Cell[]; squares: number }> {
  const out: Array<{ to: Cell; path: Cell[]; squares: number }> = [];
  for (let k = Math.min(most, steps.length); k >= 1; k--) out.push({ to: { x: steps[k - 1].x, y: steps[k - 1].y }, path: steps.slice(k).map(c => ({ x: c.x, y: c.y })), squares: k });
  return out;
}

/** Is a power of this name on the seat's bar and not yet used? ("fey step" — the one Fey Charge names.) */
export function powerReady(powers: ReadonlyArray<{ name: string; expended?: boolean }> | null | undefined, name: string): boolean {
  return (powers ?? []).some(p => p.name.trim().toLowerCase() === name.toLowerCase() && !p.expended);
}
