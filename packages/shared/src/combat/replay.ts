/**
 * Replay: rebuild a state from its setup, command log and die log. The
 * server verifies gauntlet submissions this way (§3.16); tests assert
 * bit-for-bit equality with the live state.
 */

import type { Command, EncounterEvent, EncounterSetup, EncounterState } from './types.js';
import { createEncounter } from './setup.js';
import { execute } from './engine.js';
import { playbackRng } from './rng.js';

export interface ReplayResult {
  state: EncounterState;
  events: EncounterEvent[];
  /** Commands the engine rejected during replay (a divergence). */
  rejected: Array<{ index: number; command: Command; reasons: string[] }>;
  /** Dice consumed vs recorded. */
  rolls: { used: number; recorded: number };
}

export function replay(setup: EncounterSetup, commands: Command[], rngLog: number[]): ReplayResult {
  let state = createEncounter(setup);
  const rng = playbackRng(rngLog);
  const events: EncounterEvent[] = [];
  const rejected: ReplayResult['rejected'] = [];
  commands.forEach((command, index) => {
    const res = execute(state, command, rng);
    state = res.state;
    events.push(...res.events);
    if (!res.legality.legal) rejected.push({ index, command, reasons: res.legality.reasons });
  });
  return { state, events, rejected, rolls: { used: rng.cursor(), recorded: rngLog.length } };
}

/** Extract the command log from an event stream. Rejected commands are
 *  part of the record too: the live host applies their result (the
 *  rejection event, the bumped counters), so a replay must re-run them
 *  to land on the same state. */
export function commandsFrom(events: EncounterEvent[]): Command[] {
  const out: Command[] = [];
  for (const e of events) if (e.body.type === 'CommandExecuted' || e.body.type === 'CommandRejected') out.push(e.body.command);
  return out;
}

/** Replay from events alone: commands come from CommandExecuted events,
 *  dice from the final state's rngLog. */
export function replayEvents(setup: EncounterSetup, events: EncounterEvent[], rngLog: number[]): ReplayResult {
  return replay(setup, commandsFrom(events), rngLog);
}
