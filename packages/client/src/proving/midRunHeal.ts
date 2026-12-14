/**
 * 0.8.353 (B-RULES4 item 6; owed from B-RULES3 item 5): a homebrew path or destiny copy that was seeded while the
 * compendium was unreachable heals mid-session (utils/homebrewResolve retries it; the builder and the interpreter pick
 * it up without a reload). A seat ALREADY RUNNING a delve does not rebuild its hero then, and this says so in the log.
 *
 * Why the running delve must wait for its next Start (checked Nov 6 against this tree):
 *   1. The hero's compiled features and powers are part of the engine setup the host seeds once —
 *      `deps.host.start(setup, …)` (composables/useDelveRun.ts, Start). The run record is that setup plus the event
 *      batches; a reconnecting seat, the replay tools and the server's result verifier all rebuild the fight from the
 *      SAME setup. A seat that swapped its hero's setup locally would desync from the host's state.
 *   2. The only mid-run setup command is `AddCombatant` (a late joiner — a NEW combatant id). Nothing replaces a seated
 *      combatant's compiled powers: its hit points, used powers, effects and conditions are keyed to the powers it was
 *      seated with, and a heal that grants or removes a feature mid-fight has no rule for what happens to them.
 *   3. A command that did it would change replays (an ENGINE-SEMANTICS entry and an ENGINE_SCHEMA bump), for a case
 *      that needs the compendium to have been unreachable at the moment the copy was read.
 * So the running delve keeps the setup it started with; the next Start compiles the hero from the healed bundle.
 */

export interface HealPartyRow { name: string; homebrewIds?: string[] | null }

/** The log line for a heal that lands while a delve is running and a seated hero's sheet uses the healed copy; null
 *  when no delve is running or no seated sheet names that root. */
export function midRunPathHealNote(rootId: string, runActive: boolean, party: readonly HealPartyRow[]): string | null {
  if (!runActive || !rootId) return null;
  const who = party.filter(c => (c.homebrewIds ?? []).includes(rootId)).map(c => c.name);
  if (!who.length) return null;
  return `${who.join(', ')}: a homebrew path copy on the sheet refreshed from the compendium mid-run. This delve keeps the setup it started with; the next delve start reads the refreshed path.`;
}
