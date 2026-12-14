/**
 * Death saving throws and stabilizing outside the engine (0.8.351, B-RULES2).
 *
 * The rule, from the prod glossary "Dying and Death" (PHB p.295 / RC):
 *  - 9 or lower: one step closer to death. Three of these before a short or an extended rest, and you die.
 *  - 10–19: no change. There is no "success" track in 4e — three 10+ results do NOT stabilize anyone.
 *  - 20 or higher: you may spend a healing surge. You count as having 0 hit points, the surge restores hit points
 *    as normal, and you are conscious (still prone). With no surge left nothing happens (decision 14).
 * "Healing the Dying" / Heal skill: an ally's DC 15 Heal check (First Aid, Stabilize the Dying) stabilizes you —
 * no more death saving throws until you take damage; your hit points do not change.
 *
 * The engine has its own (`combat/engine`); this module serves the sheet's session controls (the live doc) and the
 * campaign table's HP drawer (useCombatResources), which before 0.8.351 counted three 10+ results as stabilized.
 */
import type { CharacterLiveState } from '../types.js';
import type { LivePatch } from './liveState.js';
import { autoConditions, surgeValueOf } from './liveState.js';

/** A death saving throw fails on 9 or lower. */
export const DEATH_SAVE_TARGET = 10;
/** A total of 20 or higher lets the dying creature spend a healing surge. */
export const DEATH_SAVE_SURGE = 20;
/** Heal: Stabilize the Dying (First Aid) is DC 15. */
export const HEAL_STABILIZE_DC = 15;
/** Three failed death saves (before a rest) kill. */
export const DEATH_SAVE_FAILURES_TO_DIE = 3;

/**
 * 0.8.360: how many failed death saves kill THIS character. Former Gladiator, Wandering Mercenary, Never Surrender to
 * Darkness and Death's Brink Armor print "you die after failing four death saving throws"; the builder stamps the
 * count on the saved character (`cachedStats.deathSavesToDie`, from the 'Death Saves Count' stat) and the delve has
 * read it since 0.8.359. The by-hand surfaces (the sheet's session controls, the campaign table's HP drawer and
 * initiative tracker) counted three for everyone. Anything unreadable is three.
 */
export function deathSavesToDieOf(stamped: unknown): number {
  const n = Math.floor(Number(stamped));
  return Number.isFinite(n) && n > DEATH_SAVE_FAILURES_TO_DIE ? n : DEATH_SAVE_FAILURES_TO_DIE;
}
const ORDINAL = ['', 'first', 'second', 'third', 'fourth', 'fifth'];
/** "third", "fourth" — the failure that kills. */
export function deathSaveOrdinal(n: number): string {
  return ORDINAL[n] ?? `${n}th`;
}

/** The saved death-save track. `successes` is kept for old docs only (always 0 from 0.8.351). */
export interface DeathSaveTrack {
  successes: number;
  failures: number;
  /** Stabilized by a Heal check (or a power): makes no death saving throws until it takes damage. */
  stabilized?: boolean;
}

export type DeathSaveResult = 'fail' | 'none' | 'surge';

export interface DeathSaveJudgement {
  /** The total judged (d20 + any save bonus the caller added). */
  total: number;
  result: DeathSaveResult;
  /** Failures after this save. */
  failures: number;
  /** The failure that kills (the third; the fourth for a character who dies after four). */
  dead: boolean;
  /** How many failures kill this character (3 unless the caller said otherwise). */
  toDie: number;
}

/** Judge one death saving throw. Pure — no surge is spent here (see `deathSaveRollPatch` / the caller). */
export function judgeDeathSave(total: number, failuresBefore: number, toDie: number = DEATH_SAVE_FAILURES_TO_DIE): DeathSaveJudgement {
  const before = Math.max(0, Math.floor(failuresBefore || 0));
  if (total >= DEATH_SAVE_SURGE) return { total, result: 'surge', failures: before, dead: false, toDie };
  if (total >= DEATH_SAVE_TARGET) return { total, result: 'none', failures: before, dead: false, toDie };
  const failures = before + 1;
  return { total, result: 'fail', failures, dead: failures >= toDie, toDie };
}

/** Does a Heal check total stabilize a dying creature? */
export function healCheckStabilizes(total: number): boolean {
  return Number.isFinite(total) && total >= HEAL_STABILIZE_DC;
}

/** One plain-English line for the log / a toast. */
export function deathSaveLine(name: string, j: DeathSaveJudgement, opts: { surgeSpent?: boolean } = {}): string {
  const who = name || 'The character';
  if (j.result === 'surge') {
    return opts.surgeSpent
      ? `${who} death save: ${j.total} — 20 or higher, spends a healing surge and wakes (prone).`
      : `${who} death save: ${j.total} — 20 or higher, but no healing surge left: nothing happens.`;
  }
  if (j.result === 'none') return `${who} death save: ${j.total} — 10 to 19, no change.`;
  return j.dead
    ? `${who} death save: ${j.total} — ${deathSaveOrdinal(j.toDie)} failure: dies.`
    : `${who} death save: ${j.total} — 9 or lower, failure ${j.failures} of ${j.toDie}.`;
}

function track(state: CharacterLiveState): DeathSaveTrack {
  return (state.deathSaves ?? { successes: 0, failures: 0 }) as DeathSaveTrack;
}

/** Whether the live doc's character is dying and stabilized. */
export function isStabilized(state: CharacterLiveState): boolean {
  return state.currentHp <= 0 && !!track(state).stabilized;
}

/**
 * The live doc after a death saving throw of `total`. A stabilized creature makes none (null). On 20+ the surge is
 * spent when one is left: hit points count from 0 and the surge value is restored (conscious, so `dying` drops off).
 */
export function deathSaveRollPatch(state: CharacterLiveState, total: number, toDie: number = DEATH_SAVE_FAILURES_TO_DIE): { patch: LivePatch; judgement: DeathSaveJudgement | null; surgeSpent: boolean } {
  const t = track(state);
  if (state.currentHp > 0 || t.stabilized) return { patch: null, judgement: null, surgeSpent: false };
  const j = judgeDeathSave(total, t.failures, toDie);
  if (j.result === 'fail') {
    return { patch: { deathSaves: { successes: 0, failures: j.failures, stabilized: false } }, judgement: j, surgeSpent: false };
  }
  if (j.result === 'surge' && state.surgesUsed < state.maxSurges) {
    const currentHp = Math.min(state.maxHp, Math.max(0, surgeValueOf(state)));
    return {
      patch: {
        currentHp,
        surgesUsed: state.surgesUsed + 1,
        conditions: autoConditions(state.conditions, currentHp, state.maxHp),
        // Failures stand until a rest (the glossary); only the stabilized flag goes with consciousness.
        deathSaves: { successes: 0, failures: t.failures, stabilized: false },
      },
      judgement: j,
      surgeSpent: true,
    };
  }
  return { patch: null, judgement: j, surgeSpent: false };
}

/** Record a failed death save by hand (the player rolled at the table). */
export function deathSaveFailurePatch(state: CharacterLiveState, toDie: number = DEATH_SAVE_FAILURES_TO_DIE): LivePatch {
  const t = track(state);
  if (t.stabilized) return null;
  return { deathSaves: { successes: 0, failures: Math.min(toDie, t.failures + 1), stabilized: false } };
}

/**
 * A Heal check (DC 15) made by hand stabilizes a dying character. Returns null — and the caller says so — when the
 * total is under 15 or the character is not dying.
 */
export function stabilizePatch(state: CharacterLiveState, healTotal: number, toDie: number = DEATH_SAVE_FAILURES_TO_DIE): LivePatch {
  const t = track(state);
  if (state.currentHp > 0 || t.stabilized || t.failures >= toDie) return null;
  if (!healCheckStabilizes(healTotal)) return null;
  return { deathSaves: { successes: 0, failures: t.failures, stabilized: true } };
}

/** Undo a stabilize by hand (marked by mistake). */
export function unstabilizePatch(state: CharacterLiveState): LivePatch {
  const t = track(state);
  if (!t.stabilized) return null;
  return { deathSaves: { successes: 0, failures: t.failures, stabilized: false } };
}
