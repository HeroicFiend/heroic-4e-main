/**
 * 0.8.353 — lane O-GRAMMAR-D: the engine half of a card's `SustainSpec` (oGrammarD.ts). The Sustain command (commands.ts)
 * calls in here for what the sustain does besides keeping the effect: the requirements that refuse it, the cost to its user,
 * the zone or conjuration moving with it (the seat's square pick, the engine's pick for the brain and the autopilot), and the
 * attack repeated by it. The use itself as a host — its conditions on the sustain clock and the `sustainUse` marker — lives
 * here too. Call sites change by a line or a few.
 */
import type { Cell, Combatant, CombatantId, ConditionInstance, Conjuration, Decision, Effect, PowerDef, SustainSpec, Zone } from '../types.js';
import type { Ctx } from './ctx.js';
import type { EffectEnv } from './effects.js';
import { addCondition, applyEffects, endCondition, endConjuration, endZone, relocateConjuration, syncZoneOccupancy, zoneCellsFor } from './effects.js';
import { speedFor } from './movement.js';
import { checkPowerUse, planTargets, usePowerNow } from './attack.js';
import { zoneSustainEffects } from './oGrammarAEngine.js';
import { chebyshev, footprintCells, footprintDistance, inBounds, isSolid, keyOf, parseKey } from '../geometry.js';

export type SustainHostRef =
  | { kind: 'zone'; zone: Zone }
  | { kind: 'conjuration'; cj: Conjuration }
  | { kind: 'use'; inst: ConditionInstance; holder: Combatant };

const seat = (c: Combatant): boolean => c.controller.startsWith('player:') || c.controller === 'host';

/** The sustained thing `effectId` names, if the owner keeps it up on a sustain clock. */
export function sustainHost(ctx: Ctx, owner: Combatant, effectId: string): SustainHostRef | null {
  const zone = ctx.s.zones.find(z => z.id === effectId && z.ownerId === owner.id && z.duration.kind === 'sustain');
  if (zone) return { kind: 'zone', zone };
  const cj = ctx.s.conjurations.find(x => x.id === effectId && x.ownerId === owner.id && x.duration.kind === 'sustain');
  if (cj) return { kind: 'conjuration', cj };
  for (const holder of ctx.living()) {
    const inst = holder.conditions.find(x => x.id === effectId && x.duration.kind === 'sustain' && x.duration.ownerId === owner.id);
    if (inst) return { kind: 'use', inst, holder };
  }
  return null;
}

/** The card behind the host, with its Sustain line's spec. */
export function sustainPowerOf(owner: Combatant, host: SustainHostRef): { power: PowerDef; spec: SustainSpec } | null {
  const id = host.kind === 'zone' ? host.zone.sourcePowerId : host.kind === 'conjuration' ? host.cj.sourcePowerId : host.inst.data?.sustainUse?.powerId;
  const label = host.kind === 'use' ? host.inst.sourceLabel : null;
  const inst = owner.powers.find(p => (id && p.def.id === id) || (!id && label && p.def.name === label));
  return inst?.def.sustainSpec ? { power: inst.def, spec: inst.def.sustainSpec } : null;
}

/** Every condition of the same use on its owner's sustain clock (the use's other effects, the marker). */
function useSiblings(ctx: Ctx, owner: Combatant, inst: ConditionInstance): Array<{ holder: Combatant; inst: ConditionInstance }> {
  const out: Array<{ holder: Combatant; inst: ConditionInstance }> = [];
  for (const holder of ctx.living()) for (const x of holder.conditions) {
    if (x.duration.kind === 'sustain' && x.duration.ownerId === owner.id && x.sourceId === inst.sourceId && x.sourceLabel === inst.sourceLabel) out.push({ holder, inst: x });
  }
  return out;
}

/** "The target" of a use host: the creatures holding its effects (not the user), else the marker's targets. */
export function sustainTargets(ctx: Ctx, owner: Combatant, host: SustainHostRef): Combatant[] {
  if (host.kind !== 'use') return [];
  const sib = useSiblings(ctx, owner, host.inst);
  const holders = sib.map(s => s.holder).filter(h => h.id !== owner.id);
  const marked = sib.flatMap(s => s.inst.data?.sustainUse?.targetIds ?? []).map(id => ctx.maybe(id)).filter((c): c is Combatant => !!c && !c.status.dead && !c.status.removed);
  const all = [...holders, ...marked];
  if (!all.length && sib.some(s => s.holder.id === owner.id && s.inst.kind !== 'custom')) all.push(owner);
  return all.filter((c, i) => all.findIndex(x => x.id === c.id) === i);
}

function rangeOf(power: PowerDef): number {
  const a = power.area;
  return a.kind === 'ranged' ? a.range : a.kind === 'areaBurst' ? a.within : a.kind === 'wall' ? a.within : a.kind === 'melee' ? Math.max(1, a.reach ?? 1) : 1;
}

function centreOf(cells: readonly string[]): Cell | null {
  if (!cells.length) return null;
  const cs = cells.map(parseKey);
  const xs = cs.map(c => c.x), ys = cs.map(c => c.y);
  return { x: Math.floor((Math.min(...xs) + Math.max(...xs)) / 2), y: Math.floor((Math.min(...ys) + Math.max(...ys)) / 2) };
}

function hostAnchor(host: SustainHostRef): Cell | null {
  return host.kind === 'zone' ? centreOf(host.zone.cells) : host.kind === 'conjuration' && host.cj.cells.length ? parseKey(host.cj.cells[0]) : null;
}

/** The squares a sustain may move the host to (its own square first = stay put). */
function moveCells(ctx: Ctx, owner: Combatant, host: SustainHostRef, power: PowerDef, spec: SustainSpec): Cell[] {
  const from = hostAnchor(host);
  const mv = spec.move;
  if (!from || !mv) return [];
  if (mv.toSelf) return [from, { x: owner.pos.x, y: owner.pos.y }].filter((c, i, a) => a.findIndex(x => x.x === c.x && x.y === c.y) === i);
  const t = ctx.terrain();
  const n = mv.squares === 'speed' ? Math.max(0, speedFor(owner, 'walk')) : mv.squares === 'range' ? rangeOf(power) : mv.squares;
  const occupied = (c: Cell): boolean => ctx.living().some(x => x.kind !== 'object' && footprintCells(x.pos, x.sizeCells).some(f => f.x === c.x && f.y === c.y));
  const out: Cell[] = [from];
  const centre = mv.squares === 'range' ? { x: owner.pos.x, y: owner.pos.y } : from;
  for (let dy = -n; dy <= n; dy++) for (let dx = -n; dx <= n; dx++) {
    const c = { x: centre.x + dx, y: centre.y + dy };
    if (c.x === from.x && c.y === from.y) continue;
    if (!inBounds(t, c) || isSolid(t, c)) continue;
    if (mv.squares === 'range' && footprintDistance(owner.pos, owner.sizeCells, c, 1) > n) continue;
    // A conjuration needs a square it can stand in; "a different unoccupied square within range" says so of a zone too.
    if ((host.kind === 'conjuration' || mv.squares === 'range') && occupied(c)) continue;
    if (host.kind === 'conjuration' && ctx.s.conjurations.some(x => x.id !== host.cj.id && x.cells.includes(keyOf(c)))) continue;
    out.push(c);
  }
  return out;
}

/** How good a square is for the engine's own pick: enemies a zone there would hold, or closeness to the nearest enemy. */
function scoreCell(ctx: Ctx, owner: Combatant, host: SustainHostRef, c: Cell): number {
  const enemies = ctx.living().filter(x => x.side !== owner.side && x.kind !== 'object');
  if (host.kind === 'zone') {
    const cells = new Set(zoneCellsAt(ctx, owner, host.zone, c).map(keyOf));
    return enemies.filter(e => footprintCells(e.pos, e.sizeCells).some(f => cells.has(keyOf(f)))).length;
  }
  return -enemies.reduce((m, e) => Math.min(m, footprintDistance(c, 1, e.pos, e.sizeCells)), 99);
}

function zoneCellsAt(ctx: Ctx, owner: Combatant, zone: Zone, to: Cell): Cell[] {
  const shape = zone.shape;
  if (shape && (shape.kind === 'areaBurst')) return zoneCellsFor(ctx, owner, shape, to);
  if (shape && shape.kind === 'closeBurst' && to.x === owner.pos.x && to.y === owner.pos.y) return zoneCellsFor(ctx, owner, shape, null);
  const from = centreOf(zone.cells);
  if (!from) return [];
  const t = ctx.terrain();
  return zone.cells.map(parseKey).map(c => ({ x: c.x + to.x - from.x, y: c.y + to.y - from.y })).filter(c => inBounds(t, c));
}

function moveHost(ctx: Ctx, owner: Combatant, host: SustainHostRef, to: Cell): void {
  const from = hostAnchor(host);
  if (!from || (from.x === to.x && from.y === to.y)) { ctx.note(`${host.kind === 'zone' ? host.zone.label : host.kind === 'conjuration' ? host.cj.label : 'it'} stays where it is`, 'info'); return; }
  if (host.kind === 'zone') {
    host.zone.cells = zoneCellsAt(ctx, owner, host.zone, to).map(keyOf);
    ctx.invalidateTerrain();
    ctx.emit({ type: 'ZoneMoved', zoneId: host.zone.id, cells: host.zone.cells });
    syncZoneOccupancy(ctx);
    return;
  }
  if (host.kind === 'conjuration') relocateConjuration(ctx, host.cj, to, { squares: Math.max(chebyshev(from, to), 0), cost: 'free', byId: owner.id });
}

/** The requirements a sustain must meet, and a named square it can move to. Empty = legal. */
export function sustainRefusals(ctx: Ctx, owner: Combatant, effectId: string, moveTo?: Cell): string[] {
  const host = sustainHost(ctx, owner, effectId);
  if (!host) return [];
  const got = sustainPowerOf(owner, host);
  if (!got) return [];
  const { power, spec } = got;
  const out: string[] = [];
  // A use's effects land on the sustain clock unsustained; the turn they land in is the use's own (a zone's `createdRound`).
  if (host.kind === 'use' && host.inst.appliedRound === ctx.s.round && host.inst.duration.kind === 'sustain' && host.inst.duration.lastSustainedRound < 0) out.push('already sustained this round');
  const targets = sustainTargets(ctx, owner, host);
  for (const r of spec.requires ?? []) {
    if (r.kind === 'ownerInZone' && host.kind === 'zone') {
      const cells = new Set(host.zone.cells);
      if (!footprintCells(owner.pos, owner.sizeCells).some(f => cells.has(keyOf(f)))) out.push(`${power.name}: you must be in the zone to sustain it`);
      continue;
    }
    if (r.kind === 'ownerNotBloodied') { if (owner.hp * 2 <= owner.maxHp) out.push(`${power.name} can't be sustained while you are bloodied`); continue; }
    if (!targets.length) continue;
    const t = targets[0];
    if (r.kind === 'targetWithin') {
      const n = r.squares === 'range' ? rangeOf(power) : r.squares;
      if (footprintDistance(owner.pos, owner.sizeCells, t.pos, t.sizeCells) > n) out.push(`${power.name}: ${t.name} is more than ${n} square${n === 1 ? '' : 's'} away`);
    } else if (r.kind === 'targetBloodied') {
      if (t.hp * 2 > t.maxHp) out.push(`${power.name}: ${t.name} is not bloodied`);
    } else if (r.kind === 'targetHasHitPoints') {
      if (t.hp < 1) out.push(`${power.name}: ${t.name} has no hit points left`);
    } else if (r.kind === 'targetHas') {
      if (!t.conditions.some(x => x.kind === r.condition && x.sourceId === owner.id && x.sourceLabel === power.name)) out.push(`${power.name}: ${t.name} is no longer ${r.condition} by this power`);
    }
  }
  if (moveTo && spec.move) {
    const ok = moveCells(ctx, owner, host, power, spec).some(c => c.x === moveTo.x && c.y === moveTo.y);
    if (!ok) out.push(`${power.name}: it cannot be moved to ${moveTo.x},${moveTo.y} with this sustain`);
  }
  return out;
}

/**
 * What the sustain does before its own list: the user's cost, then the move. A seat that can be asked picks the square (an
 * `areaAnchor` window with `relocate`; the rest of the sustain waits on it — `then`); every automatic path takes the engine's
 * pick. Returns true when a window holds the rest.
 */
export function sustainBefore(ctx: Ctx, owner: Combatant, host: SustainHostRef, moveTo?: Cell): boolean {
  if (host.kind === 'use') {
    // The use's other effects and its marker are kept by the same sustain.
    for (const s of useSiblings(ctx, owner, host.inst)) if (s.inst.duration.kind === 'sustain') s.inst.duration.lastSustainedRound = ctx.s.round;
  }
  const got = sustainPowerOf(owner, host);
  if (!got) return false;
  const { power, spec } = got;
  const label = `${power.name} (sustained)`;
  if (spec.cost?.length) applyList(ctx, owner, spec.cost, { actorId: owner.id, targetId: owner.id, label, powerId: power.id, powerName: power.name, where: 'effect', attackKind: null });
  if (!spec.move) return false;
  if (moveTo) { moveHost(ctx, owner, host, moveTo); return false; }
  const cells = moveCells(ctx, owner, host, power, spec);
  if (cells.length <= 1) return false;
  const scored = cells.map((c, i) => ({ c, s: scoreCell(ctx, owner, host, c), i })).sort((a, b) => b.s - a.s || a.i - b.i);
  if (seat(owner) && !ctx.s.options.autoPlayerReactions) {
    const id = ctx.nextId('dc');
    const hostLabel = host.kind === 'zone' ? host.zone.label : host.kind === 'conjuration' ? host.cj.label : power.name;
    const effectId = host.kind === 'zone' ? host.zone.id : host.kind === 'conjuration' ? host.cj.id : host.inst.id;
    const shape = host.kind === 'zone' && host.zone.shape ? host.zone.shape : { kind: 'areaBurst' as const, size: 0, within: 0 };
    const n = spec.move.squares === 'speed' ? 'your speed' : spec.move.squares === 'range' ? (spec.move.toSelf ? 'to your square' : 'within range') : `${spec.move.squares} square${spec.move.squares === 1 ? '' : 's'}`;
    // The engine's answer (a timeout, the host) stays put, as the seat's own "keep it here": decision 1 — a move the card gives
    // is the seat's to make, never the engine's for a seat. Its current square leads the list.
    const decision: Decision = { id, kind: 'areaAnchor', forId: owner.id, actorId: owner.id, reason: `${power.name}: move ${hostLabel} (${n}) or keep it where it is`,
      area: shape, options: cells.map(c => ({ cell: c, enemies: Math.max(0, scoreCell(ctx, owner, host, c)) })), defaultChoice: 'engine',
      relocate: { effectId, what: host.kind === 'zone' ? 'zone' : 'conjuration', label: hostLabel, then: true } };
    ctx.s.pendingDecisions.push(decision);
    ctx.emit({ type: 'DecisionOpened', decision });
    return true;
  }
  moveHost(ctx, owner, host, scored[0].c);
  return false;
}

/**
 * 0.8.365 (lane Z3): a zone's own action moves it ("As a move action, you can move the zone 3 squares", `zoneMove1206`) — the
 * sustain's move without the sustain: to `to` when the seat named a square it may reach, else the seat's window (its current
 * square first = keep it there), else the engine's pick (the square catching the most enemies). Returns the window's id
 * when one holds the move.
 */
export function moveZoneByAct1206(ctx: Ctx, owner: Combatant, zone: Zone, squares: number, to?: Cell): { decisionId: string } | null {
  const host: SustainHostRef = { kind: 'zone', zone };
  const spec: SustainSpec = { move: { squares }, text: zone.label };
  const fake = { name: zone.label, area: { kind: 'personal' } } as unknown as PowerDef;
  const cells = moveCells(ctx, owner, host, fake, spec);
  if (to) {
    if (cells.some(c => c.x === to.x && c.y === to.y)) { moveHost(ctx, owner, host, to); return null; }
    ctx.note(`${zone.label} cannot be moved to ${to.x},${to.y} (${squares} square${squares === 1 ? '' : 's'} at most)`, 'warn');
  }
  if (cells.length <= 1) { ctx.note(`${zone.label} has nowhere to move`, 'info'); return null; }
  const scored = cells.map((c, i) => ({ c, s: scoreCell(ctx, owner, host, c), i })).sort((a, b) => b.s - a.s || a.i - b.i);
  if (seat(owner) && !ctx.s.options.autoPlayerReactions) {
    const id = ctx.nextId('dc');
    const decision: Decision = { id, kind: 'areaAnchor', forId: owner.id, actorId: owner.id, reason: `${zone.label}: move the zone (${squares} square${squares === 1 ? '' : 's'}) or keep it where it is`,
      area: zone.shape ?? { kind: 'areaBurst', size: 0, within: 0 }, options: cells.map(c => ({ cell: c, enemies: Math.max(0, scoreCell(ctx, owner, host, c)) })), defaultChoice: 'engine',
      relocate: { effectId: zone.id, what: 'zone', label: zone.label, then: false } };
    ctx.s.pendingDecisions.push(decision);
    ctx.emit({ type: 'DecisionOpened', decision });
    return { decisionId: id };
  }
  moveHost(ctx, owner, host, scored[0].c);
  return null;
}

/** The seat's answer to a `relocate` window (`'__engine__'` = stay put), then the rest of the sustain. */
export function answerSustainMove(ctx: Ctx, d: Extract<Decision, { kind: 'areaAnchor' }>, cell: Cell | '__engine__'): void {
  const owner = ctx.maybe(d.actorId);
  if (!owner || !d.relocate) return;
  // 0.8.365 (lane Z3): a zone's own move action (`moveZoneByAct1206`) asks the same window of a zone that is not sustained.
  const anyZone = d.relocate.what === 'zone' && !d.relocate.then ? ctx.s.zones.find(z => z.id === d.relocate!.effectId && z.ownerId === owner.id) : null;
  const host = anyZone ? { kind: 'zone' as const, zone: anyZone } : sustainHost(ctx, owner, d.relocate.effectId);
  if (!host) return;
  const to = cell === '__engine__' ? d.options[0]?.cell ?? null : cell;
  if (to) moveHost(ctx, owner, host, to);
  if (d.relocate.then) sustainAfter(ctx, owner, host);
}

/** The rest of the sustain: the zone's own list, then the repeated attack. */
export function sustainAfter(ctx: Ctx, owner: Combatant, host: SustainHostRef, zoneList?: Effect[]): void {
  if (host.kind === 'zone') zoneSustainEffects(ctx, owner, host.zone, (list, env) => applyList(ctx, owner, list, env as unknown as EffectEnv), zoneList);
  sustainRepeat(ctx, owner, host);
}

function applyList(ctx: Ctx, _owner: Combatant, list: Effect[], env: EffectEnv): unknown {
  return applyEffects(ctx, list, env);
}

/** The card's attack again, at no further cost: its attack, hit and miss lines (never what made the host). */
function repeatStage(power: PowerDef): PowerDef {
  const stage: PowerDef = { ...power, effect: [] };
  delete stage.before; delete stage.sustainSpec; delete stage.notAutomated;
  return stage;
}

function endHost(ctx: Ctx, owner: Combatant, host: SustainHostRef, why: string): void {
  ctx.note(why, 'info');
  if (host.kind === 'zone') endZone(ctx, host.zone, 'ended');
  else if (host.kind === 'conjuration') endConjuration(ctx, host.cj, 'dismissed');
  else for (const s of useSiblings(ctx, owner, host.inst)) endCondition(ctx, s.holder, s.inst.id, 'ended');
}

export function sustainRepeat(ctx: Ctx, owner: Combatant, host: SustainHostRef): void {
  const got = sustainPowerOf(owner, host);
  if (!got?.spec.repeat) return;
  const { power, spec } = got;
  const rep = spec.repeat!;
  const stage = repeatStage(power);
  if (rep.target === 'same') {
    const t = sustainTargets(ctx, owner, host).find(x => x.id !== owner.id);
    if (!t) { ctx.note(`${power.name}: the target is gone — nothing to repeat the attack against`, 'info'); return; }
    const res = usePowerNow(ctx, owner, stage, { free: true, targetIds: [t.id] });
    if (!res.ok) { ctx.note(`${power.name}: the attack is not repeated — ${res.reason ?? 'no legal target'}`, 'warn'); return; }
    if (rep.endOnMiss && !res.hitAny && !res.paused) endHost(ctx, owner, host, `${power.name}: the repeated attack missed — the power ends`);
    return;
  }
  const plan = planTargets(ctx, owner, stage, { free: true });
  const cands = plan.candidates
    .filter(c => c.id !== owner.id && checkPowerUse(ctx, owner, stage, { free: true, targetIds: [c.id] }).legal)
    .sort((a, b) => Number(a.side === owner.side) - Number(b.side === owner.side) || footprintDistance(owner.pos, owner.sizeCells, a.pos, a.sizeCells) - footprintDistance(owner.pos, owner.sizeCells, b.pos, b.sizeCells) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  // The marker's own target, when it is still a legal one, leads ("the same or a different target").
  const same = sustainTargets(ctx, owner, host)[0];
  if (same) { const at = cands.findIndex(c => c.id === same.id); if (at > 0) cands.unshift(...cands.splice(at, 1)); }
  if (!cands.length) { ctx.note(`${power.name}: no creature to repeat the attack against`, 'info'); return; }
  if (seat(owner) && !ctx.s.options.autoPlayerReactions) {
    const id = ctx.nextId('dc');
    const effect: Effect = { kind: 'choose', who: 'target', asTarget: true, then: [{ kind: 'secondaryAttack', power: stage, who: 'target' }] } as Effect;
    const decision: Decision = { id, kind: 'chooseTarget', forId: owner.id, reason: `${power.name}: choose the creature to attack again, or make no attack`, candidates: cands.map(c => c.id), defaultChoice: 'engine',
      pending: { effect, actorId: owner.id, targetId: null, powerId: power.id, powerName: power.name, label: `${power.name} (sustained)`, where: 'effect' }, canDecline: true, declineLabel: 'Make no attack' };
    ctx.s.pendingDecisions.push(decision);
    ctx.emit({ type: 'DecisionOpened', decision });
    return;
  }
  const res = usePowerNow(ctx, owner, stage, { free: true, targetIds: [cands[0].id] });
  if (!res.ok) ctx.note(`${power.name}: the attack is not repeated — ${res.reason ?? 'no legal target'}`, 'warn');
}

/** The `sustainUse` marker: the use itself on its user's sustain clock, with the use's targets. */
export function applySustainUse(ctx: Ctx, actor: Combatant, e: Extract<Effect, { kind: 'sustainUse' }>, env: EffectEnv, label: string): void {
  const targetIds: CombatantId[] = [...(env.powerTargetIds ?? env.attackTargetIds ?? (env.targetId ? [env.targetId] : []))].filter(id => id !== actor.id);
  if (actor.conditions.some(x => x.kind === 'custom' && x.data?.sustainUse && x.sourceLabel === label && x.duration.kind === 'sustain')) return;
  addCondition(ctx, actor, 'custom', { kind: 'sustained', action: e.action }, { sourceId: actor.id, sourceLabel: label, data: { sustainUse: { powerId: env.powerId ?? '', targetIds } }, attackId: env.attackId });
}
