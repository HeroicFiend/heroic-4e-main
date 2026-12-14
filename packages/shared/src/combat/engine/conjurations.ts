/**
 * 0.8.348 (lane F-CONJ — tickets 9nSCH171vRGEqjICQaGR and yYCOtDZeteC35VOEXp2l): conjurations that ACT
 * after they are placed. The S7 model (a `Conjuration` on the board with an owner, a square, a clock, a move, a
 * dismiss cost, an aura, an attackable threshold) already stood; what it lacked is here:
 *
 *  - a conjuration that FIRES a follow-up power when its clock runs out at its owner's turn start (Static Mote: "At the
 *    start of your next turn, the mote disappears and you use the Static Mote Attack power") — `ConjurationThenUse`.
 *    The power is made from the square the conjuration occupied (`AttackOptions.fromCell`); an augmentable follow-up
 *    asks its owner's seat which tier to pay (a `chooseEffect` window, the first branch unaugmented), every automatic
 *    path (the hero bot, auto reactions, a timeout) makes it unaugmented;
 *  - a conjuration that is an alternate ORIGIN square for its owner's powers (Shaped Consciousness: "use psion powers
 *    as if you were in your fragment's space") — `ConjurationOriginFor`, chosen per use with
 *    `AttackOptions.fromConjurationId`, judged here;
 *  - "It is immune to your attacks" — `Conjuration.immuneToOwner`, refused on `AttackConjuration`;
 *  - a child card that "follows the use of the power X" is never pressed on its own (`PowerDef.firedBy`).
 *
 * The seat's placement pick (`placementCells`) is pure geometry over the same terrain the engine measures with, so the
 * squares a seat lights are the squares `formAndPlacementReasons` accepts.
 */
import type { Cell, Combatant, Conjuration, ConjurationOriginFor, Decision, Effect, EncounterState, PendingEffect, PowerDef } from '../types.js';
import type { Ctx } from './ctx.js';
import type { UsePowerOpts } from './attack.js';
import { augmentAffordable, augmentedPower, payAugment, refundAugment, usePowerNow } from './attack.js';
import { endConjuration } from './effects.js';
import { originRequiredFor, requiredOriginReason } from './conjurationBehaviours.js';
import { resolveUsePower } from './triggers.js';
import { endsAtStartOfTurn } from '../durations.js';
import { canAct } from '../conditions.js';
import { footprintCells, footprintDistance, hasLineOfEffect, inBounds, isSolid, keyOf, parseKey, sightToSquare, type Terrain } from '../geometry.js';

const lc = (s: string | null | undefined): string => (s ?? '').trim().toLowerCase();

/** Does the conjuration's "use X powers as if you were in its space" admit this power? */
export function originAdmits(o: ConjurationOriginFor, power: PowerDef): boolean {
  if (o.className && lc(power.className) === lc(o.className)) return true;
  if (o.keyword && power.keywords.some(k => lc(k) === lc(o.keyword))) return true;
  if (o.powerKind && power.kind === o.powerKind) return true;
  if (o.all) return true;
  // 0.8.351 (O-CONJ-B — Tentacles of Cryonax): the one card made through it, by name.
  if (o.powerName && lc(power.name) === lc(o.powerName)) return true;
  return false;
}

/** The owner's conjurations a power may be made FROM (Shaped Consciousness's fragment), in board order. A power that
 *  is personal (no range to measure) gains nothing from another origin and is never offered one. */
export function originConjurationsFor(state: Pick<EncounterState, 'conjurations'>, ownerId: string, power: PowerDef): Conjuration[] {
  if (power.area.kind === 'personal') return [];
  return state.conjurations.filter(cj => cj.ownerId === ownerId && !!cj.originFor && cj.cells.length > 0 && originAdmits(cj.originFor, power));
}

/** The refusals a command-made use of `power` meets for the F-CONJ fields (`checkPowerUse`). Internal uses
 *  (`opts.free`: the engine's own follow-up) are not judged here. */
export function conjurationUseReasons(ctx: Ctx, actor: Combatant, power: PowerDef, opts: UsePowerOpts): string[] {
  if (opts.free) return [];
  const reasons: string[] = [];
  if (opts.options?.fromCell) reasons.push('the square a use is made from is the engine\'s to set');
  if (power.firedBy) reasons.push(`${power.name} is made from ${power.firedBy}'s conjuration when it ends — it is not used on its own`);
  const cjId = opts.options?.fromConjurationId;
  // 0.8.351 (O-CONJ-B): "you can use the secondary power through it" — never from the owner's own square.
  { const need = requiredOriginReason(ctx.s, actor, power, cjId); if (need) reasons.push(need); }
  if (cjId) {
    const cj = ctx.s.conjurations.find(x => x.id === cjId && x.ownerId === actor.id);
    if (!cj) reasons.push('no such conjuration of yours');
    else if (cj.sourcePowerId !== power.id && cj.attack?.id !== power.id && !(cj.originFor && originAdmits(cj.originFor, power))) {
      reasons.push(`${power.name} cannot be used from ${cj.label}`);
    } else if (power.area.kind === 'personal') reasons.push(`${power.name} is a personal power — it has no origin square to move`);
  }
  return reasons;
}

/** "It is immune to your attacks": the owner's own `AttackConjuration` is refused. */
export function conjurationAttackRefusal(cj: Conjuration, attackerId: string): string | null {
  return cj.immuneToOwner && cj.ownerId === attackerId ? `${cj.label} is immune to your attacks` : null;
}

/**
 * The owner's turn starts: every conjuration of its whose clock is "until the start of your next turn" ends here
 * (before this, nothing ended a conjuration on that clock — it stood until the encounter ended), and one that fires a
 * follow-up (`thenUse`) makes it from the square it occupied. Called from the turn's start-of-turn expiry step.
 */
export function conjurationsAtOwnerTurnStart(ctx: Ctx, c: Combatant): void {
  for (const cj of [...ctx.s.conjurations]) {
    if (cj.ownerId !== c.id || !endsAtStartOfTurn(cj.duration, c.id)) continue;
    const cell = cj.cells.length ? parseKey(cj.cells[0]) : null;
    endConjuration(ctx, cj, 'expired');
    if (cj.thenUse && cell) fireThenUse(ctx, c, cj, cell);
  }
}

function isSeat(c: Combatant): boolean {
  return c.controller.startsWith('player:') || c.controller === 'host';
}

/** The follow-up card the owner makes: the card of that name on its bar, else the parent's own compiled summary. */
export function thenUsePower(owner: Combatant, cj: Pick<Conjuration, 'thenUse'>): PowerDef | null {
  const name = lc(cj.thenUse?.power);
  if (!name) return null;
  return owner.powers.find(p => lc(p.def.name) === name)?.def ?? cj.thenUse?.fallback ?? null;
}

function fireThenUse(ctx: Ctx, owner: Combatant, cj: Conjuration, cell: Cell): void {
  const name = cj.thenUse!.power;
  if (owner.status.dead || owner.status.removed || !canAct(owner)) {
    ctx.note(`${cj.label} disappears; ${owner.name} cannot act, so ${name} is not used`, 'info');
    return;
  }
  const child = thenUsePower(owner, cj);
  if (!child) {
    ctx.emit({ type: 'NotAutomated', combatantId: owner.id, text: `${cj.label}: ${name} is not on ${owner.name}'s sheet — make it by hand from ${cell.x},${cell.y}`, where: 'effect' });
    return;
  }
  const pool = (child.usage as { pool?: string }).pool ?? 'pp';
  const tiers = (child.augments ?? []).filter(t => t.cost > 0 && augmentAffordable(owner, child, t.cost));
  const onBar = owner.powers.some(p => p.def.id === child.id);
  if (onBar && tiers.length && isSeat(owner) && !ctx.s.options.autoPlayerReactions) {
    const base: Extract<Effect, { kind: 'usePower' }> = { kind: 'usePower', power: child.id, fromCell: { x: cell.x, y: cell.y } };
    const branches: Array<{ label: string; then: Effect[] }> = [
      { label: `${child.name} (no augment)`, then: [base] },
      ...tiers.map(t => ({ label: `${child.name} — augment ${(child.augments ?? []).indexOf(t) + 1} (${t.cost} ${pool})`, then: [{ ...base, augment: t.cost }] as Effect[] })),
    ];
    const choose: Effect = { kind: 'choose', who: 'self', then: [], options: branches };
    const id = ctx.nextId('dc');
    const pending: PendingEffect = { effect: choose, actorId: owner.id, targetId: null, powerId: child.id, powerName: child.name, label: cj.label, where: 'effect', pausable: true };
    const decision: Decision = {
      id, kind: 'chooseEffect', forId: owner.id,
      reason: `${cj.label} disappears: ${child.name} from ${cell.x},${cell.y} — augment it?`,
      options: branches.map((o, i) => ({ key: String(i), label: o.label })),
      ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'first', pending,
    };
    ctx.s.pendingDecisions.push(decision);
    ctx.emit({ type: 'DecisionOpened', decision });
    return;
  }
  ctx.note(`${cj.label} disappears: ${owner.name} uses ${child.name} from ${cell.x},${cell.y}`, 'info');
  const res = usePowerNow(ctx, owner, child, { free: true, noProvoke: true, autoTarget: true, options: { fromCell: { x: cell.x, y: cell.y } } });
  if (!res.ok && res.reason) ctx.note(`${child.name}: ${res.reason}`, 'info');
}

/** The `usePower` effect a follow-up window answers with (`fromCell`, `augment`): the card from that square, paid at
 *  that tier. Called from the `usePower` arm of `applyEffect` before any of its other readings. */
export function useFromCell(ctx: Ctx, actor: Combatant, e: Extract<Effect, { kind: 'usePower' }>): null {
  const power = resolveUsePower(actor, e.power);
  if (!power || !e.fromCell) { ctx.note(`${e.power}: not on ${actor.name}'s bar`, 'info'); return null; }
  if (actor.status.dead || !canAct(actor)) return null;
  // A free use pays nothing itself (`usePowerNow`), so the tier the seat picked is paid here — the opportunity-attack
  // tier's way — and given back when the use is then refused.
  const augment = e.augment && e.augment > 0 && augmentAffordable(actor, power, e.augment) ? e.augment : 0;
  ctx.note(`${actor.name} uses ${power.name} from ${e.fromCell.x},${e.fromCell.y}`, 'info');
  if (augment) payAugment(ctx, actor, power, augment);
  // The tier's fields replace the card's for this use, as the command layer does for a pressed card (`augmentedPower`).
  const made = (augment ? augmentedPower(power, augment) : null) ?? power;
  const res = usePowerNow(ctx, actor, made, { free: true, noProvoke: true, autoTarget: true, options: { fromCell: { x: e.fromCell.x, y: e.fromCell.y }, ...(augment ? { augment } : {}) } });
  if (!res.ok) {
    if (augment) refundAugment(ctx, actor, power, augment, res.reason ?? 'refused');
    else if (res.reason) ctx.note(`${power.name}: ${res.reason}`, 'info');
  }
  return null;
}

/**
 * The squares a seat may place a conjuration in: within `range` of the placer's footprint, inside the map, not solid,
 * seen and reached by line of effect, with no living creature and no blocking conjuration in it — the same tests the
 * engine's placement check makes. `occupied` is the set of cell keys a creature or a blocking conjuration stands in.
 */
export function placementCells(t: Terrain, placer: { id: string; pos: Cell; sizeCells: number; altitude?: number }, range: number, occupied: ReadonlySet<string>, elevation?: Readonly<Record<string, number>>): Cell[] {
  const out: Cell[] = [];
  const foot = footprintCells(placer.pos, placer.sizeCells);
  for (let x = placer.pos.x - range; x < placer.pos.x + placer.sizeCells + range; x++) {
    for (let y = placer.pos.y - range; y < placer.pos.y + placer.sizeCells + range; y++) {
      const c = { x, y };
      if (!inBounds(t, c) || isSolid(t, c) || occupied.has(keyOf(c))) continue;
      if (footprintDistance(placer.pos, placer.sizeCells, c, 1) > range) continue;
      // 0.8.351 (O-CONJ-A): the engine's own sight test for a placement (`sightToSquare` at the square's ground, from the
      // placer's column) — over a terrain built WITH the board's sight-blocking zones, so a square behind a Cloud of
      // Darkness is not lit and then refused (the seat passes that terrain: `placementTerrainOf`).
      if (!sightToSquare(t, { id: placer.id, pos: { x: placer.pos.x, y: placer.pos.y, elev: (placer.pos as { elev?: number }).elev ?? 0 }, sizeCells: placer.sizeCells, altitude: placer.altitude ?? 0 }, c, elevation?.[keyOf(c)] ?? 0)) continue;
      if (!foot.some(f => hasLineOfEffect(t, f, c, 1))) continue;
      out.push(c);
    }
  }
  return out;
}

/** The placement a power's conjuration (or summon) wants: the range its square may be picked within. */
export function placementOf(power: PowerDef): { range: number; count?: number } | null {
  for (const e of [...(power.before ?? []), ...power.effect]) {
    // 0.8.351 (O-CONJ-A): a several-conjuration card wants that many squares (`conjure.count`).
    if (e.kind === 'conjure' && e.placement) return { range: e.placement.range, ...((e.count ?? 1) > 1 ? { count: e.count } : {}) };
    // 0.8.367 (lane S): a summoning card's creature "appears in an unoccupied square within range" — the seat picks it.
    if (e.kind === 'summon' && e.placement) return { range: e.placement.range };
  }
  return null;
}

/** The seat's view of a card's F-CONJ facts: the square pick its conjuration wants, the owner's conjurations it may be
 *  made from, and — for a follow-up card — that it is not pressed on its own. */
export function conjurationPowerView(state: Pick<EncounterState, 'conjurations'>, c: Combatant, def: PowerDef): {
  place?: { range: number; count?: number }; fromConjurations?: Array<{ id: string; label: string }>; fromRequired?: true; firedBy?: string; usable?: false; whyNot?: string;
} {
  const out: ReturnType<typeof conjurationPowerView> = {};
  const place = placementOf(def);
  if (place) out.place = place;
  const from = originConjurationsFor(state, c.id, def);
  if (from.length) out.fromConjurations = from.map(cj => ({ id: cj.id, label: cj.originFor?.label ?? cj.label }));
  if (from.length && originRequiredFor(state, c.id, def)) out.fromRequired = true;
  if (def.firedBy) { out.firedBy = def.firedBy; out.usable = false; out.whyNot = `made from ${def.firedBy}'s conjuration when it ends`; }
  return out;
}
