/**
 * 0.8.353 (T-FOG2) — En8Z3glh94LAJkDajqIv: "I can see through walls", filed at round 0 of a solo delve with
 * the hero still on its start square.
 *
 * The engine saw exactly the reported start room (35 squares) — and the fog it shades from (`engineVisibleCells`) agreed. But the reported
 * run's fog doc remembered 354 squares the engine never saw over the whole run: 338 rock squares behind walls, the
 * corner of a room nobody opened, two hall squares behind a shut door, and 11 squares of the secret room nobody found.
 * Remembered squares are drawn as map (dimmed), so a wall's far side shows.
 *
 * One way in, reproduced headless (scripts/qa-tmp/fog2-probe-1106.mjs): until the engine's view of a delve exists — the
 * seconds of Start between the rebuilt map and the engine's first view, a reload, a resume — the fog fell back to the
 * MAP's own raycaster, from the token sprites, against whatever walls the page held at that moment, and every square it
 * lit was stamped into the explored trail for good (the host then pushes that trail to the run's fog doc). In the probe
 * (a second run started in the same tab) that pass lit the two rock squares behind the start square's walls — both in
 * the reporter's list — and they stayed remembered.
 *
 * A delve's sight is the engine's: with no view yet, the fog now WAITS — it keeps what it last drew and stamps nothing —
 * and shades the moment the view arrives. A campaign table keeps the map's own sight (its fog is the DM's).
 */
import { committedSquares, engineFogSource, type FogSightSource, type SeatView } from './seatVisibility.js';

export function delveFogSource(o: {
  /** A Proving Grounds run or an engine-run table (the page's `isProving`). */
  proving: boolean;
  /** A delve (not a campaign table). */
  delve: boolean;
  view: SeatView | null;
  /** The tokens that see for this seat (`fogViewerIds`); null = every party token with vision. */
  viewerIds: ReadonlySet<string> | null;
}): FogSightSource | null {
  if (!o.proving) return null;
  if (!o.view) return o.delve ? { kind: 'wait' } : null;
  return engineFogSource(o.view, o.viewerIds) ?? (o.delve ? { kind: 'wait' } : { kind: 'client', committed: committedSquares(o.view) });
}
