/**
 * 4e Encounter Engine — propose / execute / decisions.
 *
 * `execute` never mutates its input: it clones the state, runs the
 * command through a Ctx, and returns the new state with the events the
 * command produced. Illegal commands return the input state untouched
 * (plus a CommandRejected event on a fresh copy so the log stays honest).
 */

import type { Command, Decision, EncounterState, EngineRng, ExecuteResult, Legality } from './types.js';
import { Ctx } from './engine/ctx.js';
import { executeCommand, proposeCommand, resolveByDefault } from './engine/commands.js';
import { retireSpentTurrets } from './engine/turns.js';
import { drainAfterActions } from './engine/movement.js';

export { createEncounter, buildCombatant, SIZE_CELLS, ENGINE_SCHEMA } from './setup.js';
/** The one door-reach geometry (Session F): the table's badges and buttons use what the command is ruled on.
 *  0.8.306 adds the squares themselves, so the seat can light where to stand instead of only refusing. */
export { doorInReach, doorReachSquares, outOfReachReason } from './engine/commands.js';

function cloneState(state: EncounterState): EncounterState {
  // SB2: the state is JSON (it is persisted as JSON); a host that let a framework proxy into it once threw
  // "DataCloneError: #<Object> could not be cloned" from here and froze the seat mid-decision (
  // 3ZFngmGe). The JSON round trip strips the proxy instead of stopping the delve.
  try { return structuredClone(state); } catch { return JSON.parse(JSON.stringify(state)) as EncounterState; }
}

/** Is `cmd` an answer to a pending decision (never auto-resolved away)? */
function answersDecision(cmd: Command): boolean {
  return cmd.type === 'Interrupt' || cmd.type === 'React' || cmd.type === 'DeclineReaction' || cmd.type === 'TakeOA'
    || cmd.type === 'DeclineOA' || cmd.type === 'ChooseForcedMoveDestination' || cmd.type === 'ChooseMoveDestination' || cmd.type === 'ChooseAreaAnchor' || cmd.type === 'KnockOut'
    // pass69 residual 4: a `chooseEffect` window now SUSPENDS the rider list the way a move window does, so the
    // command that answers it has to be allowed through the suspension gate — before, that window never paused
    // anything and the seat could always be asked mid-flight.
    || cmd.type === 'ChooseEffect'
    // pass69 (the party's short rest): the rest parks itself on `state.suspended` while the seats answer,
    // so each seat's answer has to come through the suspension gate like every other window's.
    || cmd.type === 'ChooseRestSurges'
    // 0.8.317 (round 2, review): the dominator's pick for the creature it dominates answers ITS window — it must not be
    // refused behind the suspension gate, nor default away the other seats' open reaction windows as it runs.
    || cmd.type === 'ChooseDominatedAction'
    || cmd.type === 'ChooseTarget' || cmd.type === 'ResolveDecision' || (cmd.type === 'RollSave' && !!cmd.decisionId)
    // 0.8.351 (V-TABLE-A): handing a creature to the brain (or back to the DM) is not a game action — it is allowed while
    // a window is open and must not default that window away: the creature's new decider answers it.
    || cmd.type === 'SetController'
    // 0.8.351 (F-MISC): the table's misc defense number is bookkeeping, not an action — it may be set while a window is
    // open, and setting it never defaults that window away.
    || cmd.type === 'SetMiscDefense'
    // 0.8.353 (T-LOOT): the loot list's bookkeeping (a find listed, a keep recorded) is no move in the fight.
    || cmd.type === 'AddLoot' || cmd.type === 'KeepLoot';
}

const HOST_ONLY = new Set<Command['type']>(['StartEncounter', 'EndEncounter', 'ShortRest', 'ExtendedRest', 'Milestone', 'AddCombatant', 'RemoveCombatant', 'RollInitiative', 'Alert', 'SpringTrap', 'SetHp', 'GrantItem', 'SetController', 'SetAway', 'SwitchFloor', 'AddLoot', 'TableCarry']);

export function propose(state: EncounterState, command: Command): Legality {
  const ctx = new Ctx(state, { die: () => 1 }, state.lastCmd + 1);
  if (HOST_ONLY.has(command.type) && command.actorId !== 'host') {
    return { legal: false, reasons: [`${command.type} is a host command`], cost: { action: 'none' }, provokes: [] };
  }
  if (state.suspended && !answersDecision(command)) {
    return { legal: false, reasons: ['a decision is pending; answer it first'], cost: { action: 'none' }, provokes: [] };
  }
  try {
    return proposeCommand(ctx, command);
  } catch (e) {
    return { legal: false, reasons: [`engine error: ${(e as Error).message}`], cost: { action: 'none' }, provokes: [] };
  }
}

export function execute(state: EncounterState, command: Command, rng: EngineRng): ExecuteResult {
  const legality = propose(state, command);
  const next = cloneState(state);
  next.lastCmd += 1;
  next.version += 1;
  const ctx = new Ctx(next, rng, next.lastCmd);
  if (!legality.legal) {
    ctx.emit({ type: 'CommandRejected', command, reasons: legality.reasons });
    return { state: next, events: ctx.events, legality };
  }
  ctx.emit({ type: 'CommandExecuted', command });
  // Stale reaction decisions (no suspension) resolve by default when any
  // other command runs, so state never carries dead prompts.
  if (!answersDecision(command)) {
    for (const d of [...next.pendingDecisions]) {
      if (next.suspended && 'decisionId' in next.suspended && next.suspended.decisionId === d.id) continue;
      if (next.suspended?.kind === 'attack' && next.suspended.decisionIds.includes(d.id)) continue;
      if (next.suspended?.kind === 'rest' && next.suspended.decisionIds.includes(d.id)) continue;
      if (d.kind === 'reaction' || d.kind === 'chooseTarget' || d.kind === 'attackRoll' || d.kind === 'attackHit') resolveByDefault(ctx, d);
    }
  }
  executeCommand(ctx, command, legality);
  // 0.8.318 (Combat Agility): a provoke response waiting for its provoking action is made once the command that
  // carried that action has finished with nothing suspended.
  drainAfterActions(ctx);
  // Session F: a turret broken by AttackObject or shut down by DisarmTrap
  // leaves the order in the same breath as the command that did it.
  retireSpentTurrets(ctx);
  return { state: next, events: ctx.events, legality };
}

export function decisions(state: EncounterState): Decision[] {
  return state.pendingDecisions;
}
