/**
 * F-TABLE (0.8.348): the DM's hand on the engine at a campaign table — pure reads of the host's full state.
 *
 * At a table the DM is the host and runs the monsters BY HAND (controller 'host'); a per-monster toggle hands one to
 * the brain (controller 'brain', the delve's monster AI). These helpers build what the DM's panel shows — whose turn
 * it is, that creature's cards with the engine's own usability, the legal targets of a card with the exact command
 * that targets each one — and nothing here dispatches: `useTableEngine` sends what the panel picks.
 *
 * Every legality comes from `propose()` (the same rule the dispatch will apply), so a target the panel lists is a
 * target the engine takes. Area cards are aimed the way the seat's Targets panel aims them: an area burst centred on
 * the creature picked, a close blast at the first anchor beside the attacker that covers it.
 */

import type { Combatant, Command, EncounterState, Legality, ViewCombatant } from '@heroic4e/shared/combat/types.js';
import { propose } from '@heroic4e/shared/combat/engine.js';
import { view as engineView } from '@heroic4e/shared/combat/view.js';

export type ViewPowerRow = NonNullable<ViewCombatant['powers']>[number];

/** A creature the DM's panel lists: everything on the field that is not a hero (heroes are their players'). */
export interface TableCreatureRow {
  id: string;
  name: string;
  side: 'party' | 'enemy';
  hp: number;
  maxHp: number;
  /** The brain plays it (true) or the DM does (false). */
  brain: boolean;
  dead: boolean;
  isTurn: boolean;
}

const turnIdOf = (s: EncounterState): string | null => (s.turnIndex >= 0 ? s.order[s.turnIndex] ?? null : null);

/**
 * Update 2 (C1): who is playing the living creatures of the DM's list, as numbers and as the one line the panel shows
 * ("the table plays all 4", "you play all 4", "you play 3, the table 1").
 */
export function monsterHands(rows: ReadonlyArray<Pick<TableCreatureRow, 'brain' | 'dead'>>): { total: number; byTable: number; byHand: number; line: string } {
  const alive = rows.filter(r => !r.dead);
  const byTable = alive.filter(r => r.brain).length;
  const byHand = alive.length - byTable;
  const all = (n: number): string => (n === 1 ? 'it' : n === 2 ? 'both' : `all ${n}`);
  const line = alive.length === 0 ? 'none left'
    : byHand === 0 ? `the table plays ${all(byTable)}`
    : byTable === 0 ? `you play ${all(byHand)}`
    : `you play ${byHand}, the table ${byTable}`;
  return { total: alive.length, byTable, byHand, line };
}

export function isDmRun(c: Combatant | undefined | null): boolean {
  return !!c && c.kind !== 'pc' && c.kind !== 'object' && c.controller === 'host';
}

/** Every creature the DM may run (by hand or through the brain), alive first, in initiative order. */
export function tableCreatureRows(s: EncounterState): TableCreatureRow[] {
  const turnId = turnIdOf(s);
  const rows: TableCreatureRow[] = [];
  for (const c of Object.values(s.combatants)) {
    if (c.kind === 'pc' || c.kind === 'object' || c.status.removed) continue;
    if (c.controller !== 'host' && c.controller !== 'brain') continue;
    // A hero's own beast acts on its owner's turn and belongs to that seat.
    if (c.ownerId && s.combatants[c.ownerId]?.kind === 'pc') continue;
    rows.push({
      id: c.id, name: c.name, side: c.side === 'party' ? 'party' : 'enemy',
      hp: c.hp, maxHp: c.maxHp, brain: c.controller === 'brain', dead: !!c.status.dead, isTurn: turnId === c.id,
    });
  }
  const order = new Map(s.order.map((id, i) => [id, i]));
  return rows.sort((a, b) => Number(a.dead) - Number(b.dead) || (order.get(a.id) ?? 999) - (order.get(b.id) ?? 999) || a.name.localeCompare(b.name));
}

/** The creature whose turn the DM is to play by hand right now, or null. */
export function dmTurnActor(s: EncounterState | null): Combatant | null {
  if (!s || (s.phase !== 'combat' && s.phase !== 'surprise')) return null;
  const id = turnIdOf(s);
  const c = id ? s.combatants[id] : null;
  return c && isDmRun(c) && !c.status.dead ? c : null;
}

/** The creature's own-side view row: its cards with usability, its action budget, its conditions. */
export function dmViewRow(s: EncounterState, id: string): ViewCombatant | null {
  const c = s.combatants[id];
  if (!c) return null;
  return engineView(s, c.side).combatants.find(x => x.id === id) ?? null;
}

export interface TargetOption {
  id: string;
  name: string;
  side: string;
  /** The command that aims this card at this creature (the engine took it in `propose`). */
  command: Command;
  legality: Legality;
}

/** Close-blast anchors beside the attacker that cover the target, most foes first (the seat panel's rule). */
function blastAnchors(s: EncounterState, actor: Combatant, size: number, target: Combatant): Array<{ x: number; y: number }> {
  const covers = (a: { x: number; y: number }, c: Combatant): boolean =>
    c.pos.x + c.sizeCells > a.x && c.pos.x < a.x + size && c.pos.y + c.sizeCells > a.y && c.pos.y < a.y + size;
  const out: Array<{ a: { x: number; y: number }; score: number }> = [];
  for (let y = actor.pos.y - size; y <= actor.pos.y + actor.sizeCells; y++) {
    for (let x = actor.pos.x - size; x <= actor.pos.x + actor.sizeCells; x++) {
      const a = { x, y };
      if (!covers(a, target)) continue;
      const foes = Object.values(s.combatants).filter(c => c.side !== actor.side && !c.status.dead && !c.status.removed && covers(a, c)).length;
      out.push({ a, score: foes });
    }
  }
  return out.sort((p, q) => q.score - p.score || p.a.y - q.a.y || p.a.x - q.a.x).map(p => p.a);
}

/** The commands that could aim `power` at `target`, most direct first. */
function aimingCommands(s: EncounterState, actor: Combatant, power: ViewPowerRow, target: Combatant): Command[] {
  const type = power.kind === 'attack' ? 'Attack' : 'UsePower';
  const base = { type, actorId: actor.id, powerId: power.id, targetIds: [target.id] } as Command;
  const area = power.area;
  if (area?.kind === 'areaBurst') {
    const at = { x: target.pos.x, y: target.pos.y };
    return [{ ...base, origin: at, cells: [at] } as Command, base];
  }
  if (area?.kind === 'closeBlast') {
    return [...blastAnchors(s, actor, area.size, target).slice(0, 12).map(a => ({ ...base, origin: a, cells: [a] } as Command)), base];
  }
  if (area?.kind === 'closeBurst') {
    const at = { x: actor.pos.x, y: actor.pos.y };
    return [base, { ...base, origin: at } as Command];
  }
  return [base];
}

/** The creatures this card can be aimed at right now, each with the command the engine accepts. */
export function targetOptions(s: EncounterState, actorId: string, powerId: string): TargetOption[] {
  const actor = s.combatants[actorId];
  const row = dmViewRow(s, actorId);
  const power = row?.powers?.find(p => p.id === powerId);
  if (!actor || !power) return [];
  const out: TargetOption[] = [];
  for (const t of Object.values(s.combatants)) {
    if (t.status.removed || t.status.dead || t.kind === 'object') continue;
    for (const cmd of aimingCommands(s, actor, power, t)) {
      const leg = propose(s, cmd);
      if (leg.legal) { out.push({ id: t.id, name: t.name, side: t.side, command: cmd, legality: leg }); break; }
    }
  }
  // Enemies of the actor first, then its allies, then itself.
  return out.sort((a, b) => Number(a.side === actor.side) - Number(b.side === actor.side) || Number(a.id === actorId) - Number(b.id === actorId) || a.name.localeCompare(b.name));
}

/** A card that needs no target (a self-only utility, a personal stance): its command if the engine takes it. */
export function untargetedCommand(s: EncounterState, actorId: string, powerId: string): { command: Command; legality: Legality } | null {
  const row = dmViewRow(s, actorId);
  const power = row?.powers?.find(p => p.id === powerId);
  if (!power) return null;
  const type = power.kind === 'attack' ? 'Attack' : 'UsePower';
  const tries: Command[] = [
    { type, actorId, powerId } as Command,
    { type, actorId, powerId, targetIds: [actorId] } as Command,
  ];
  const actor = s.combatants[actorId];
  if (actor && power.area?.kind === 'closeBurst') tries.push({ type, actorId, powerId, origin: { x: actor.pos.x, y: actor.pos.y } } as Command);
  for (const cmd of tries) {
    const legality = propose(s, cmd);
    if (legality.legal) return { command: cmd, legality };
  }
  return null;
}

/** A one-line read of a command for the DM ("Claw → Aria"; "moves 4 squares"). */
export function describeCommand(s: EncounterState, cmd: Command): string {
  const name = (id: string): string => s.combatants[id]?.name ?? id;
  const actor = 'actorId' in cmd && cmd.actorId !== 'host' ? s.combatants[cmd.actorId] : null;
  const powerName = (id: string): string => actor?.powers.find(p => p.def.id === id)?.def.name ?? id;
  switch (cmd.type) {
    case 'Attack': case 'UsePower': {
      const t = cmd.targetIds?.length ? ` → ${cmd.targetIds.map(name).join(', ')}` : cmd.origin ? ' → the area' : '';
      return `${powerName(cmd.powerId)}${t}`;
    }
    case 'Charge': return `Charge → ${name(cmd.targetId)}`;
    case 'Move': return `${cmd.mode === 'shift' ? 'shifts' : 'moves'} ${cmd.path.length} square${cmd.path.length === 1 ? '' : 's'}`;
    case 'EndTurn': return 'ends its turn';
    default: return cmd.type;
  }
}

/** 0.8.366 (LbzLhnpu): one of the basic actions every creature has, with what the engine takes for it now. */
export interface BasicActionOption {
  kind: 'BullRush' | 'Grab' | 'TotalDefense';
  label: string;
  /** The creatures it can be aimed at now (Bull Rush, Grab), each with the command the engine took in `propose`. */
  targets: TargetOption[];
  /** A self-only action (Total Defense): its command when the engine takes it, else null. */
  self: { command: Command; legality: Legality } | null;
}

/**
 * 0.8.366 (LbzLhnpuWMGiT8WMoZPO — "The actions that all actors get -- like Charge, Bull Rush, Grab -- should be
 * listed on all enemy tokens"): the basic actions the DM's panel lists for the creature it shows, beside its cards — the
 * engine's own Bull Rush and Grab (Strength vs. Fortitude / Reflex, its numbers) at every creature the engine allows, and
 * Total Defense. Charge is its token's drag with Charge picked; an opportunity attack comes to the DM's banner when it is
 * provoked. Nothing here dispatches.
 */
export function basicActionOptions(s: EncounterState, actorId: string): BasicActionOption[] {
  const actor = s.combatants[actorId];
  if (!actor) return [];
  const aimed = (kind: 'BullRush' | 'Grab'): TargetOption[] => {
    const out: TargetOption[] = [];
    for (const t of Object.values(s.combatants)) {
      if (t.id === actorId || t.status.removed || t.status.dead || t.kind === 'object') continue;
      const command = { type: kind, actorId, targetId: t.id } as Command;
      const legality = propose(s, command);
      if (legality.legal) out.push({ id: t.id, name: t.name, side: t.side, command, legality });
    }
    return out.sort((a, b) => Number(a.side === actor.side) - Number(b.side === actor.side) || a.name.localeCompare(b.name));
  };
  const td = { type: 'TotalDefense', actorId } as Command;
  const tdLegal = propose(s, td);
  return [
    { kind: 'BullRush', label: 'Bull Rush', targets: aimed('BullRush'), self: null },
    { kind: 'Grab', label: 'Grab', targets: aimed('Grab'), self: null },
    { kind: 'TotalDefense', label: 'Total Defense', targets: [], self: tdLegal.legal ? { command: td, legality: tdLegal } : null },
  ];
}
