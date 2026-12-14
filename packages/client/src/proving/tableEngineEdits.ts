/**
 * 0.8.353 (V-CTABLE2 — V-TABLE-A's "editing a token's HP/conditions in the Tokens panel during a run is NOT routed into
 * the engine"): the DM's by-hand edits on a creature the engine is running become host commands, so the engine mirror
 * never paints its own numbers back over them.
 *
 * V-TABLE-B (0.8.351) routed the Tokens panel's HP number into `SetHp`. The monster panel's damage / healing buttons and
 * its condition toggles still wrote the token, and the next mirror pass put the engine's numbers back. Here:
 *   hpAfter        a damage / healing amount → the hit points SetHp sets (from the ENGINE's numbers, not the token's;
 *                  temporary hit points soak damage first, as the engine's own damage does)
 *   conditionEdit  a condition switched on → the same commands the run's carry-in sends for it (proving/
 *                  tableConditions: the engine's own condition, a sourced mark, a TableCarry, or the noted chip);
 *                  switched off → RemoveCondition for every instance of it on the creature (the engine kind, the noted
 *                  chip carrying that table id, a grab or hidden of that id)
 * Pure: no Vue, no Firestore.
 */
import type { Combatant, Command } from '@heroic4e/shared/combat/types.js';
import { carryConditions, engineKindOf, type TableCondition } from './tableConditions.js';
import { buildDuration, defaultDurationKind } from '../utils/conditionTiming.js';

/** The hit points (and temporary hit points) after a by-hand damage or healing on an engine creature. */
export function hpAfter(c: Pick<Combatant, 'hp' | 'maxHp' | 'tempHp'>, kind: 'damage' | 'heal', amount: number): { hp: number; tempHp: number } {
  const n = Math.max(0, Math.floor(amount));
  if (kind === 'heal') return { hp: Math.min(c.maxHp, Math.max(0, c.hp) + n), tempHp: c.tempHp };
  const soaked = Math.min(c.tempHp, n);
  return { hp: c.hp - (n - soaked), tempHp: c.tempHp - soaked };
}

/**
 * 0.8.366 (5V131eLp — "As the DM, I should be able to set temporary HP on any token, but I cannot"): the
 * temporary hit points a creature has after the DM gives some. Given (+THP) they follow the rule — they do not add up, the
 * creature keeps the larger number (PHB p.293); set (the menu's "Set temporary hit points…") the DM's number stands,
 * 0 clearing them.
 */
export function tempHpAfter(current: number | null | undefined, amount: number, exact: boolean): number {
  const n = Math.max(0, Math.floor(Number(amount) || 0));
  return exact ? n : Math.max(Math.max(0, Math.floor(current ?? 0)), n);
}

/** The engine's condition kinds that stand for one table condition id. */
function kindsOf(conditionId: string): string[] {
  const k = engineKindOf(conditionId);
  if (k) return [k];
  return [conditionId];
}

/**
 * The commands that switch one table condition on or off on an engine creature (empty: nothing to do).
 *
 * 0.8.366 (fix lane F1 — the verifier's 23c/24a, the class of a user's JzXmCCTn): `duration` is the one the DM chose
 * in the picker (save ends, the end or start of a creature's next turn, the encounter, no set end) and goes into the
 * fight as that clock (proving/tableConditions `engineDuration`). Since lane A (0.8.366) routed the picker into a fight
 * the table runs, every choice had become "until the end of the encounter" here. With no duration (a one-tap toggle on
 * the monster card) it is the picker's own first suggestion for that condition (`defaultDurationKind`: Slowed save ends,
 * a mark to the end of the creature's next turn …). `inFight` says whether a creature a turn is tied to is seated.
 */
export function conditionEdit(
  c: Pick<Combatant, 'id' | 'conditions'> | null | undefined,
  conditionId: string,
  on: boolean,
  idOfName: (name: string) => string | null = () => null,
  source: string | null = null,
  duration: TableCondition['duration'] = null,
  inFight?: (id: string) => boolean,
): Command[] {
  if (!c) return [];
  if (on) {
    const d = duration ?? buildDuration(defaultDurationKind(conditionId));
    return carryConditions({ targetId: c.id, conditions: [{ conditionId, duration: d, source }], idOfName, inFight }).commands
      .map(cmd => (cmd.type === 'ApplyEffect' ? { ...cmd, label: 'by hand' } : cmd));
  }
  const kinds = new Set(kindsOf(conditionId));
  return c.conditions
    .filter(x => kinds.has(x.kind) || (x.kind === 'custom' && x.data?.tableCarry === conditionId))
    .map(x => ({ type: 'RemoveCondition', actorId: 'host', targetId: c.id, effectId: x.id } as Command));
}
