/**
 * 0.8.366 (lane A) — who may do what at a campaign table, as ONE rule.
 *
 * A user's game stalled (Discord, Dec 10): they picked "Let the table run the rules" for the first time, and the
 * page treated the DM of a campaign table as it treats the host of a Proving Grounds delve — a player with bookkeeping
 * rights, whose dungeon runs itself. Since 0.8.348 `isProving` (delve OR an engine-run table fight) switched off the
 * maps, Add to the map, the fog / light / names / view tools, the session buttons, the party panel's DM tools, the drag
 * of any token the DM did not run by hand, every hit-point / condition tool on a creature's card, and it armed the
 * delve's ten-minute idle backstop. Each was decided gate by gate, for the delve.
 *
 * The rule, from 0.8.366:
 *
 *   The DM of a campaign table is the table's referee at every moment — a fight by hand, a fight the table runs, or no
 *   fight. Every DM tool stays; every token can be moved, edited, damaged, healed, given or cleared of a condition and
 *   removed. While the table runs a fight, an edit to a creature the fight seats is sent to the fight as the host's own
 *   command (Place / SetHp / ApplyEffect / RemoveCondition / RemoveCombatant), so the fight and the board stay one; an
 *   edit to anything the fight does not seat (a marker, a token added after the start) is the table's plain edit.
 *   A Proving Grounds delve has no DM: there, nothing here applies.
 *
 * What the engine-run fight still owns (on purpose, the reason to choose it): the turn order, the actions a creature
 * spends on its own turn, and the by-hand pipeline's own automation (auto-apply, zone prompts, roll requests), which the
 * engine does itself.
 */

/** The DM of this campaign table (never in a delve): every DM tool, every token, at any time. */
export function dmRunsTheTable(r: { isDm: boolean; isDelve: boolean }): boolean {
  return r.isDm && !r.isDelve;
}

/**
 * The idle backstop of a fight the engine runs: how long a human seat may sit with nothing done before the host ends
 * its turn. The DM's Turn Timer where one is set (30 seconds at least). With no timer, a delve keeps its long backstop
 * (a guest who closed the tab must not hold the dungeon forever) and a CAMPAIGN table has none — the DM is there, and
 * the DM decides when a turn is over (Dec 10: "it forced the turn to move because the active player was
 * idle for 10 minutes — but I have the timer turned off").
 */
export function idleBackstopSeconds(r: { members: number; timerSeconds: number | null | undefined; isDelve: boolean; delveBackstop: number }): number | null {
  if (r.members < 2) return null;
  const t = r.timerSeconds ?? null;
  if (t != null && t > 0) return Math.max(30, t);
  return r.isDelve ? (devIdleBackstopOverride() ?? r.delveBackstop) : null;
}

/**
 * 0.8.367 (lane C): a DEV-only shortening of the delve's idle backstop, so a headless probe can wait it out (0.8.366's
 * ten minutes was never waited out in a browser). A dev build reads `window.__h4eIdleBackstopSeconds` (a positive number
 * of seconds) in place of the delve's backstop; it changes nothing else — a campaign table with no Turn Timer still has
 * no backstop, and a Turn Timer still says its own number. A production build never reads it: `import.meta.env.DEV` is
 * false there.
 */
export function devIdleBackstopOverride(isDev: boolean = viteDev(), w: unknown = typeof window !== 'undefined' ? window : undefined): number | null {
  if (!isDev || !w) return null;
  const n = (w as { __h4eIdleBackstopSeconds?: unknown }).__h4eIdleBackstopSeconds;
  return typeof n === 'number' && Number.isFinite(n) && n > 0 ? n : null;
}

function viteDev(): boolean {
  // `import.meta.env` is Vite's (undefined under node's test runner, where this is false too).
  return import.meta.env?.DEV === true;
}

/**
 * 0.8.366 (fix lane F1 — the verifier, on a user's shape of table: a monster's opportunity attack gave the DM "11s to
 * decide" and, unanswered, the table took the attack — with the campaign's Turn Timer OFF). The same rule as the idle
 * backstop, for EVERY clock that answers for a person: a reaction / interrupt / opportunity window, a choice, a failed
 * save's or check's reroll offer, a forced-move square, a short rest's surge prompt — for the DM and for every player.
 *
 *   A delve keeps its clocks (the seat's pace: Relaxed / Normal / Brisk / Wait for me).
 *   A campaign table with a Turn Timer set keeps the seat's pace window too — the DM chose a table that moves on.
 *   A campaign table with the Turn Timer off has NO clock: a prompt waits for its person. The DM can answer a player's
 *   open window from the Monsters panel ("Answer for <hero>" — the DM acts as that hero and the window comes to the DM's
 *   banner), and End the fight; nothing is decided for anybody by a timer.
 */
export function decisionsWait(r: { isDelve: boolean; timerSeconds: number | null | undefined }): boolean {
  if (r.isDelve) return false;
  const t = r.timerSeconds ?? null;
  return !(t != null && t > 0);
}

/** The window (ms) a seat's prompt is given: 0 = no clock (it waits). `paceMs` is the seat's own pace window. */
export function decisionWindowMs(r: { isDelve: boolean; timerSeconds: number | null | undefined; paceMs: number }): number {
  return decisionsWait(r) ? 0 : Math.max(0, r.paceMs);
}

/**
 * What the DM's drop of a token does while the table runs a fight:
 *   'engineMove'  a creature the DM plays by hand, on its own turn — the rules' Move (path, cost, provokes);
 *   'place'       any other creature the fight seats — `Place`, the DM's hand (no action, no provoke);
 *   'token'       a token the fight does not seat — the table's plain move.
 */
export type DmDrop = 'engineMove' | 'place' | 'token';
export function dmDropKind(r: { seated: boolean; dmPlaysIt: boolean; itsTurn: boolean }): DmDrop {
  if (!r.seated) return 'token';
  return r.dmPlaysIt && r.itsTurn ? 'engineMove' : 'place';
}

/**
 * A player's drop of their own creature while the table runs a fight: on its turn the rules' Move; off its turn a
 * `Place` when the DM's "Lock to turn" setting is off (the default for a campaign), else it stays where it is.
 * The DM changes the setting in the Monsters panel during the fight, or in the campaign's settings.
 */
export type SeatDrop = 'move' | 'place' | 'locked';
export function seatDropKind(r: { itsTurn: boolean; lockToTurn: boolean }): SeatDrop {
  if (r.itsTurn) return 'move';
  return r.lockToTurn ? 'locked' : 'place';
}

/** The host's gate on a seat's `Place` (blockCommand): never in a delve, and not while the DM locks seats to their turn. */
export function seatPlaceBlock(r: { isDelve: boolean; lockToTurn: boolean }): string | null {
  if (r.isDelve) return 'in a delve your hero moves on its own turn';
  if (r.lockToTurn) return 'the DM keeps tokens to their own turn in this fight (Monsters panel → "Players may move off their turn")';
  return null;
}
