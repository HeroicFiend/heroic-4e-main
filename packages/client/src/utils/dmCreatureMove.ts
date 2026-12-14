/**
 * 0.8.366 (5fqCFbAgdOSLquXyy6oO — "Still Cannot Select Movement Type on Creature Tokens … If there is a way to
 * tell the VTT that a creature is shifting or flying or running, I can't find it"; first filed as D1dlAxbF, "fixed" in
 * 0.8.363 by a picker on the toolbar at by-hand tables only).
 *
 * How the DM's next drag moves a creature, chosen ON the creature (its pop-up and its right-click menu) as well as on the
 * toolbar, in a by-hand fight and in a fight the table runs. Why it came back:
 *  - a fight the table runs (a user's Dec 10 fights) hid the toolbar picker (`isDm && !isProving`) and sent every
 *    drag of a DM-run monster as a walk (`useTableEngine.moveCreature` hard-coded `mode: 'walk'`);
 *  - there was no Fly at all;
 *  - the picker lived only on the toolbar, a small select far from the token (and off the scrolled strip between 768 and
 *    1023 pixels wide); nothing on the creature itself said how it would move.
 *
 * The choices: a by-hand drag is the DM's (the modes say what the move provokes and what it carries — a shift provokes
 * no opportunity attack, a run grants combat advantage, a fly or teleport is logged as one); a fight the table runs sends
 * the engine's own Move with that mode (the engine rules on it: a teleport names its landing square, a fly uses the fly
 * speed; a charge is the engine's Charge at the enemy the drag ends beside, with the creature's melee basic attack).
 * Forced is by-hand only: in a fight the table runs, forced movement comes from the power that forces it.
 */
import type { Cell, MoveMode as EngineMoveMode } from '@heroic4e/shared/combat/types.js';

export type DmMoveChoice = 'walk' | 'shift' | 'run' | 'fly' | 'charge' | 'teleport' | 'forced';

export const DM_MOVE_LABEL: Record<DmMoveChoice, string> = {
  walk: 'Walk', shift: 'Shift', run: 'Run', fly: 'Fly', charge: 'Charge', teleport: 'Teleport', forced: 'Forced',
};

/** What each one means, for a title or a menu line. */
export const DM_MOVE_HINT: Record<DmMoveChoice, string> = {
  walk: 'its speed; leaving a square next to an enemy provokes an opportunity attack',
  shift: '1 square; provokes no opportunity attack',
  run: 'speed + 2; −5 to its attacks and it grants combat advantage until the start of its next turn',
  fly: 'its fly speed; leaving a square next to an enemy still provokes',
  charge: 'at least 2 squares, every square closer, ending next to the enemy it attacks',
  teleport: 'straight to the square it is dropped on; provokes nothing',
  forced: 'a push, pull or slide (moved by someone else); provokes nothing',
};

/** The choices for the DM's next drag: a fight the table runs takes the engine's own move modes. */
export function dmMoveChoices(engineRun: boolean): DmMoveChoice[] {
  return engineRun ? ['walk', 'shift', 'run', 'fly', 'charge', 'teleport'] : ['walk', 'shift', 'run', 'fly', 'charge', 'teleport', 'forced'];
}

/** The past-tense verb a log line uses ("flies 4 squares"). Walk has none: a plain move is not logged. */
export function dmMoveVerb(mode: string): string | null {
  switch (mode) {
    case 'shift': return 'shifts';
    case 'run': return 'runs';
    case 'fly': return 'flies';
    case 'teleport': return 'teleports';
    default: return null;
  }
}

/**
 * A DM-run creature's drag in a fight the table runs → the engine's Move: the mode the DM picked (walk for anything the
 * engine's Move does not take) and the path it wants — every square for a walk, shift, run or fly; the landing square
 * alone for a teleport ("a teleport names its destination square only").
 */
export function dmEngineMove(mode: string, steps: readonly Cell[]): { mode: EngineMoveMode; path: Cell[] } {
  const m: EngineMoveMode = mode === 'shift' || mode === 'run' || mode === 'fly' || mode === 'teleport' || mode === 'crawl' || mode === 'squeeze'
    ? mode : 'walk';
  if (m === 'teleport') return { mode: m, path: steps.length ? [steps[steps.length - 1]] : [] };
  return { mode: m, path: [...steps] };
}

/** 0.8.366: what the DM can do with one creature from its pop-up (components/vtt/TokenInfoPopup `dmTools`). */
export interface DmCreatureTools {
  moveChoices: readonly DmMoveChoice[];
  /** The move its next drag makes when it is the DM's move subject, else null. */
  moveArmed: string | null;
  /** Its hit points can be changed here. */
  hp: boolean;
  /** 'act' = a hero the DM may act as; 'stop' = the hero the DM acts as now; null = neither. */
  actAs: 'act' | 'stop' | null;
  /** It has a stat block to open. */
  statBlock: boolean;
}
