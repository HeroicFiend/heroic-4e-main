/**
 * Execution context for one `execute()` call: the working (cloned) state,
 * the event sink, the logging rng, deterministic id allocation, and the
 * lookups every module uses. Nothing here decides rules.
 */

import type {
  Cell, Combatant, CombatantId, Effect, EncounterEvent, EncounterEventBody, EncounterState, EngineRng, RollTerm,
} from '../types.js';
import { buildTerrain, type Terrain } from '../geometry.js';

export class Ctx {
  readonly s: EncounterState;
  readonly events: EncounterEvent[] = [];
  private terrainCache: Terrain | null = null;
  readonly cmdNo: number;
  activeEffectKeywords: readonly string[] = [];
  /** Coverage batch 2: the target of the use whose effect is being applied (`applyEffect`) — an event clock that names
   *  "the target" on an effect the user takes ("you gain … until the target drops to 0 hit points") anchors on it. */
  activePowerTargetId: CombatantId | null = null;
  /** Phase 3 (marks): the power whose effect is being applied (`applyEffect`) — the one an "until you use this power
   *  again" clock is stamped with when the effect lands, so only a use of THAT power ends it (`fireDurationEvent`). */
  activePowerName: string | null = null;
  /** Synchronous save batches defer aftereffects until this target finishes all saves.
   * Drained before the command returns; no suspended decisions live in this queue. */
  readonly savingAftereffects = new Map<CombatantId, Array<{effects:Effect[];actorId:CombatantId;targetId:CombatantId;keywords?:string[]}>>();
  /** 0.8.342 (nested attacks pausable): the option records (`AttackFrame.opts`, shared by every copy of a frame) of the
   *  uses an effect list started inside a RUNNING use during this command — a directed basic attack, a second swing —
   *  that may park on a seat's window before the use whose list made them has parked itself. That use's own park
   *  (`pauseAttack`) becomes their parent instead of replacing them. Transient: never part of the state, so a record
   *  from an earlier command can never be adopted by mistake. */
  readonly nestedAwaiting = new Set<object>();
  /** 0.8.351 (O-FLIGHT): the flight the use's own self-move takes (`AttackOptions.flight` — Flyby Attack's "flies 6
   *  squares and makes a … attack at any point during that movement", aimed by its user). Consumed by the first fly move
   *  of the actor's own in the command; transient (never part of the state). */
  /** 0.8.351 (O-FLIGHT-B): `next` = the leg after the attack of a flight split at its attack (`AttackOptions.flight.attackAt`). */
  presetFlight: { actorId: CombatantId; to?: Cell; altitude?: number; next?: { to?: Cell; altitude?: number }; splitAttack?: true } | null = null;

  constructor(state: EncounterState, readonly rng: EngineRng, cmdNo: number) {
    this.s = state;
    this.cmdNo = cmdNo;
  }

  emit(body: EncounterEventBody): EncounterEvent {
    this.s.lastSeq += 1;
    const ev: EncounterEvent = {
      seq: this.s.lastSeq,
      cmd: this.cmdNo,
      round: this.s.round,
      turnId: this.turnId(),
      body,
    };
    this.events.push(ev);
    return ev;
  }

  note(text: string, tone: 'info' | 'warn' | 'good' | 'bad' = 'info'): void {
    this.emit({ type: 'Note', text, tone });
  }

  /** Roll one die through the rng and log it. */
  die(sides: number): number {
    const v = this.rng.die(sides);
    this.s.rngLog.push(v);
    return v;
  }

  nextId(prefix: string): string {
    this.s.idCounter += 1;
    return `${prefix}-${this.s.idCounter.toString(36)}`;
  }

  turnId(): CombatantId | null {
    if (this.s.turnIndex < 0) return null;
    return this.s.order[this.s.turnIndex] ?? null;
  }

  c(id: CombatantId): Combatant {
    const c = this.s.combatants[id];
    if (!c) throw new Error(`[combat] unknown combatant ${id}`);
    return c;
  }

  maybe(id: CombatantId | null | undefined): Combatant | null {
    return id ? this.s.combatants[id] ?? null : null;
  }

  nameOf(id: CombatantId | null | undefined): string {
    return id ? this.s.combatants[id]?.name ?? id : 'someone';
  }

  /** Live combatants (not dead/removed). */
  living(): Combatant[] {
    return Object.values(this.s.combatants).filter(c => !c.status.dead && !c.status.removed);
  }

  terrain(): Terrain {
    if (!this.terrainCache) this.terrainCache = buildTerrain(this.s.battlefield, this.s.zones);
    return this.terrainCache;
  }

  /** Call after doors/zones/battlefield change. */
  invalidateTerrain(): void {
    this.terrainCache = null;
  }
}

// ── Dice ──────────────────────────────────────────────────────────────────

interface DiceGroup { sign: 1 | -1; count: number; sides: number }
export interface ParsedDice { groups: DiceGroup[]; flat: number }

/** "2d8+3", "1d6 + 4", "10", "-2", "2d8+1d6+3". */
export function parseDice(expr: string): ParsedDice {
  const normalized = expr.replace(/\s+/g, '').toLowerCase();
  const parts = normalized.replace(/^([^+-])/, '+$1').match(/[+-][^+-]*/g) ?? [];
  const groups: DiceGroup[] = [];
  let flat = 0;
  for (const part of parts) {
    const sign: 1 | -1 = part[0] === '-' ? -1 : 1;
    const body = part.slice(1);
    const m = body.match(/^(\d*)d(\d+)$/);
    if (m) {
      groups.push({ sign, count: Math.min(parseInt(m[1] || '1', 10), 100), sides: Math.min(parseInt(m[2], 10), 1000) });
    } else {
      const n = parseInt(body, 10);
      if (!Number.isNaN(n)) flat += sign * n;
    }
  }
  return { groups, flat };
}

export interface DiceRoll { total: number; dice: number[]; breakdown: RollTerm[] }

/** Roll an expression with the context's logged dice. `brutal` rerolls
 *  dice ≤ brutal (RC: brutal N weapons reroll results of N or lower). */
export function rollDice(ctx: Ctx, expr: string, opts: { maximize?: boolean; brutal?: number; label?: string } = {}): DiceRoll {
  const p = parseDice(expr);
  const dice: number[] = [];
  let total = p.flat;
  const breakdown: RollTerm[] = [];
  for (const g of p.groups) {
    let sum = 0;
    for (let i = 0; i < g.count; i++) {
      let v: number;
      if (opts.maximize) v = g.sides;
      else {
        v = ctx.die(g.sides);
        if (opts.brutal && opts.brutal > 0) {
          let guard = 0;
          while (v <= opts.brutal && guard++ < 20) v = ctx.die(g.sides);
        }
      }
      dice.push(v);
      sum += v;
    }
    total += g.sign * sum;
    breakdown.push({ label: `${g.sign < 0 ? '-' : ''}${g.count}d${g.sides}${opts.maximize ? ' (max)' : ''}`, value: g.sign * sum, type: 'dice' });
  }
  if (p.flat !== 0) breakdown.push({ label: opts.label ?? 'modifier', value: p.flat, type: 'flat' });
  return { total, dice, breakdown };
}

export function maxOfDice(expr: string): number {
  const p = parseDice(expr);
  return p.flat + p.groups.reduce((s, g) => s + g.sign * g.count * g.sides, 0);
}

export function abilityMod(score: number): number {
  return Math.floor((score - 10) / 2);
}

export function tierOfLevel(level: number): 1 | 2 | 3 {
  return level >= 21 ? 3 : level >= 11 ? 2 : 1;
}
