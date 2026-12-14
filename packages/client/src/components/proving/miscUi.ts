/**
 * 0.8.351 (F-MISC): the table's misc numbers on the engine table's seat surfaces — pure helpers, so the
 * page, the panels and the unit tests share one reading.
 *
 *  - Per roll: the Targets panel / template bar's "Attack misc" and "Damage misc" become `AttackOptions.miscAttack` /
 *    `miscDamage` on the use's command (`miscCommandOptions`) and reset after the roll.
 *  - Standing: "Misc defense…" on a creature sends `SetMiscDefense`. Who may: the DM of an engine-run campaign table on any
 *    creature (as the host); a seat on its own creatures (as that creature). A delve's host plays as a player, so a delve
 *    has no DM path (`miscDefenseActor`).
 */
import type { Command, DefenseKey, EncounterState } from '@heroic4e/shared/combat/types.js';
import { DEFENSE_KEYS, clampMisc, miscDefenseLine, normalizeMiscDefense } from '@heroic4e/shared/combat/miscModifiers.js';

/** The options to spread into an Attack / UsePower / Charge command — `{}` when both numbers are 0. */
export function miscCommandOptions(attack: number, damage: number): { miscAttack?: number; miscDamage?: number } {
  const a = clampMisc(attack);
  const d = clampMisc(damage);
  return { ...(a ? { miscAttack: a } : {}), ...(d ? { miscDamage: d } : {}) };
}

/** Who sends the creature's `SetMiscDefense`: 'host' (the engine table's DM), the creature itself (a seat's own), or null. */
export function miscDefenseActor(targetId: string, opts: { tableDm: boolean; mine: ReadonlySet<string> | readonly string[] }): 'host' | string | null {
  if (opts.tableDm) return 'host';
  const mine = opts.mine instanceof Set ? opts.mine.has(targetId) : (opts.mine as readonly string[]).includes(targetId);
  return mine ? targetId : null;
}

/** The four numbers the editor opens with (absent = 0). */
export function miscDefenseDraft(m: Partial<Record<DefenseKey, number>> | null | undefined): Record<DefenseKey, number> {
  const n = normalizeMiscDefense(m);
  return { ac: n.ac ?? 0, fort: n.fort ?? 0, ref: n.ref ?? 0, will: n.will ?? 0 };
}

/** The command the editor's Save sends — every defence named, so a 0 clears one the creature had. */
export function miscDefenseCommand(actorId: 'host' | string, targetId: string, values: Partial<Record<DefenseKey, number>>): Extract<Command, { type: 'SetMiscDefense' }> {
  const misc = {} as Record<DefenseKey, number>;
  for (const k of DEFENSE_KEYS) misc[k] = clampMisc(values[k]);
  return { type: 'SetMiscDefense', actorId, targetId, misc };
}

/** "Misc: AC +2, Will −1" for a card, or null when nothing is set. */
export function miscDefenseCardLine(m: Partial<Record<DefenseKey, number>> | null | undefined): string | null {
  const line = miscDefenseLine(m);
  return line ? `Misc: ${line}` : null;
}

/**
 * 0.8.351 (V-TABLE-B, F-MISC's gap): the DM's misc numbers on a monster's attack sent through the engine panel (or a
 * template the DM placed) — the same `miscAttack` / `miscDamage` options a seat's roll carries, so the engine adds the
 * "by hand" term and the DM math shows it. Commands that are not an attack use come back unchanged.
 */
export function withMiscOptions(cmd: Command, attack: number, damage: number): Command {
  const misc = miscCommandOptions(attack, damage);
  if (!misc.miscAttack && !misc.miscDamage) return cmd;
  if (cmd.type === 'Attack' || cmd.type === 'UsePower' || cmd.type === 'Charge') {
    return { ...cmd, options: { ...(cmd.options ?? {}), ...misc } } as Command;
  }
  return cmd;
}

/**
 * 0.8.353 (F-SCHED2 — F-MISC's owed gap "in an engine run the DM cannot type a per-roll misc number for a monster's
 * attack"). A creature the DM runs by hand already gets the engine panel's Attack / Damage misc on the card it sends
 * (V-TABLE-B). For a creature the ENGINE plays, the DM sets the numbers on the engine panel beforehand: they ride the
 * brain's next attack use for that creature (or every one, until cleared) as the same `miscAttack` / `miscDamage`
 * options a seat's roll carries. They live on the host's tab (useTableEngine), not in the engine state — no schema
 * change; the command that carries them is recorded, so a replay rolls the same totals.
 *
 * Why not a DM prompt before each of the brain's attacks: the brain's turn is paced by beats; a modal per monster
 * swing would hold the whole table on the DM for every attack, and the numbers are usually known in advance ("the
 * ogre is enraged, +2 to hit until it calms down").
 */
export interface BrainMisc { attack: number; damage: number; keep: boolean }

/** An attack use the misc numbers ride: an Attack, a Charge, or a UsePower whose card makes an attack roll. */
export function isAttackUse(cmd: Command, state: EncounterState | null | undefined): boolean {
  if (cmd.type === 'Attack' || cmd.type === 'Charge') return true;
  if (cmd.type !== 'UsePower') return false;
  const actor = state?.combatants[cmd.actorId];
  return !!actor?.powers.find(p => p.def.id === cmd.powerId)?.def.attack;
}

/** The brain's command with the DM's numbers on it, or the command unchanged (no numbers, or not an attack use). */
export function brainMiscCommand(cmd: Command, state: EncounterState | null | undefined, misc: BrainMisc | null | undefined): Command {
  if (!misc || !isAttackUse(cmd, state)) return cmd;
  return withMiscOptions(cmd, misc.attack, misc.damage);
}

/** A pending set's words for the panel: "+2 attack, −1 damage · next attack" ('' when both are 0). */
export function brainMiscLine(misc: BrainMisc | null | undefined): string {
  if (!misc) return '';
  const a = clampMisc(misc.attack);
  const d = clampMisc(misc.damage);
  const parts = [a ? `${a > 0 ? '+' : '−'}${Math.abs(a)} attack` : '', d ? `${d > 0 ? '+' : '−'}${Math.abs(d)} damage` : ''].filter(Boolean);
  if (!parts.length) return '';
  return `${parts.join(', ')} · ${misc.keep ? 'every attack until cleared' : 'next attack'}`;
}
