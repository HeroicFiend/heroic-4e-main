/**
 * 0.8.351 (O-FLIGHT-B) — the engine side of the flying lines O-FLIGHT left noted (grammar in flightTextB1105.ts and
 * readers/flightB-1105.ts; every card read from prod on Nov 5).
 *
 *  - GRAVITY WELL (Orb of Indisputable Gravity): 0.8.353 (O-FLIGHT-C) moved onto the general any-attack `hit` moment
 *    (a granted trigger, `filter.anyAttack`); this module no longer answers it.
 *  - GROUNDING AURA (Earth-Binder): at the start of each creature's turn — first, a grounding it carries ends if it starts
 *    this turn outside the aura that gave it; then a creature (not the owner) starting its turn inside a `groundsFliers`
 *    aura loses its fly speed (`restricted` fly) until it starts a turn outside. Nothing "while inside": the clock is the
 *    start of its turns, as printed.
 *  - SOFT LANDINGS: a flight that ends in the air with nothing holding the mover up lands it unhurt (Windwalker, Elusive
 *    Wind); the granted flight / hover that ends lands it unhurt (`ConditionData.softLanding`, altitude.ts `supportEnded`).
 *  - SHORTER FALLS (Treetop Lurker): `fallShorter` squares off the distance a fall counts for damage.
 *  - FALL GUARD (Buoyancy of Thought): an immediate interrupt, answered by the engine when the holder is not asked (a
 *    brain-run creature, or a seat whose reactions are automatic): its level off falling damage and no prone from the fall;
 *    an attack's prone does not land. A seat that would be asked is told it could have used it (by hand) — falls happen
 *    inside moves and hits that cannot pause.
 *  - FLY SPEED HALVED (Skyrender Weapon) — `flySpeedOf` reads `flyHalve`.
 */
import type { AttackOptions, Cell, Combatant, Effect, PowerDef } from '../types.js';
import type { Ctx } from './ctx.js';
import { canAct, has } from '../conditions.js';
import { addCondition, auraActive, auraReaches, endCondition } from './effects.js';
import { altitudeOf, canStayAloft, landSafely, verticalExtraCost } from './altitude.js';
import { spendUseOf } from './attack.js';

// ── Gravity well ─────────────────────────────────────────────────────────────
// 0.8.353 (O-FLIGHT-C): the Orb of Indisputable Gravity is a granted trigger on the any-attack moment now
// (flightTextB1105.ts `gravityGrant`, triggers.ts `filter.anyAttack`); `gravityWellOnHit` is gone.

// ── Earth-Binder ─────────────────────────────────────────────────────────────

/** The start of `c`'s turn (turns.ts, before the zones and auras tick). */
export function groundingAtTurnStart(ctx: Ctx, c: Combatant): void {
  for (const inst of [...c.conditions]) {
    const label = inst.data?.groundedByAura;
    if (!label) continue;
    const owner = inst.sourceId ? ctx.maybe(inst.sourceId) : null;
    const inside = !!owner && !owner.status.dead && owner.passives.auras.some(a => a.label === label && a.effects.groundsFliers && auraActive(owner, a) && auraReaches(ctx, owner, a.radius, c));
    if (!inside) {
      endCondition(ctx, c, inst.id, 'expired');
      ctx.note(`${c.name} starts its turn outside ${label}'s aura — it can fly again`, 'info');
    }
  }
  if (c.status.dead || c.status.removed) return;
  for (const owner of ctx.living()) {
    if (owner.id === c.id) continue;
    for (const aura of owner.passives.auras) {
      if (!aura.effects.groundsFliers || !auraActive(owner, aura) || !auraReaches(ctx, owner, aura.radius, c)) continue;
      if (c.conditions.some(x => x.sourceId === owner.id && x.data?.groundedByAura === aura.label)) continue;
      addCondition(ctx, c, 'restricted', 'encounter', { sourceId: owner.id, sourceLabel: aura.label, data: { forbids: ['fly'], groundedByAura: aura.label ?? 'aura', text: 'loses its fly speed' } });
    }
  }
}

// ── Soft landings ────────────────────────────────────────────────────────────

/** "If you don't end your move on solid ground, you float to the ground without taking falling damage." */
export function softLandAfterFlight(ctx: Ctx, mover: Combatant, label: string): void {
  if (altitudeOf(mover) <= 0 || canStayAloft(mover)) return;
  landSafely(ctx, mover, label);
}

// ── Shorter falls ────────────────────────────────────────────────────────────

/** Squares a fall counts less for its damage (Treetop Lurker's "20 feet shorter"). */
export function fallShorterOf(c: Combatant): number {
  let n = 0;
  for (const inst of c.conditions) if (typeof inst.data?.fallShorter === 'number') n = Math.max(n, inst.data.fallShorter);
  return n;
}

// ── Buoyancy of Thought ──────────────────────────────────────────────────────

function isPlayerControlled(c: Combatant): boolean {
  return c.controller.startsWith('player:') || c.controller === 'host';
}

function ownTurn(ctx: Ctx, c: Combatant): boolean {
  const cur = ctx.s.turnIndex >= 0 ? ctx.s.order[ctx.s.turnIndex] ?? null : null;
  return cur === c.id;
}

/**
 * The holder's fall guard, if it can answer now: a `fallGuard` card not spent, its immediate action free, able to act, not
 * its own turn (an immediate action is never taken on your own turn). Null when none. A seat that would be asked gets the
 * note and the card stays unspent.
 */
function readyFallGuard(ctx: Ctx, c: Combatant, why: string, asked = false): { reduce: number; name: string; spend: () => void } | null {
  const p = c.powers.find(x => x.def.fallGuard && !x.expended);
  if (!p || c.status.dead || !canAct(c) || c.actions.immediateUsedRound != null || ownTurn(ctx, c)) return null;
  // 0.8.353 (O-FLIGHT-C): `asked` — the seat answered the fall's window (engine/fallWindow1106.ts) and chose the card.
  if (!asked && isPlayerControlled(c) && !ctx.s.options.autoPlayerReactions) {
    ctx.note(`${c.name} could use ${p.def.name} against ${why} — by hand (the engine does not stop a fall to ask)`, 'info');
    return null;
  }
  return {
    reduce: p.def.fallGuard!.reduce, name: p.def.name,
    spend: () => {
      c.actions.immediateUsedRound = ctx.s.round;
      ctx.emit({ type: 'ActionSpent', combatantId: c.id, action: 'immediate', powerId: p.def.id });
      ctx.emit({ type: 'PowerUsed', combatantId: c.id, powerId: p.def.id, powerName: p.def.name, targetIds: [c.id], free: true });
      spendUseOf(ctx, c, p, p.def);
    },
  };
}

/** The landing's damage before it is dealt: the guard takes its points off and keeps the creature on its feet. */
export function fallGuardOnLanding(ctx: Ctx, c: Combatant, damage: number, asked = false): { damage: number; standing: boolean } {
  if (damage <= 0) return { damage, standing: false };
  const g = readyFallGuard(ctx, c, 'the fall', asked);
  if (!g) return { damage, standing: false };
  g.spend();
  const after = Math.max(0, damage - g.reduce);
  ctx.note(`${c.name} uses its fall guard: ${Math.min(g.reduce, damage)} off the falling damage (${damage} → ${after}), and it is not knocked prone`, 'good');
  return { damage: after, standing: true };
}

/** 0.8.353 (O-FLIGHT-C): the seat chose its fall guard against an attack's prone: spend it (false when it can no longer). */
export function spendFallGuardVsProne(ctx: Ctx, c: Combatant): boolean {
  const g = readyFallGuard(ctx, c, 'being knocked prone', true);
  if (!g) return false;
  g.spend();
  ctx.note(`${c.name} uses its fall guard: the attack does not knock it prone`, 'good');
  return true;
}

/** 0.8.353 (O-FLIGHT-C): the fall guard card that could answer a fall now, for the seat's window — nothing said, nothing spent. */
export function fallGuardReady(ctx: Ctx, c: Combatant): { name: string; reduce: number } | null {
  const g = readyFallGuard(ctx, c, 'the fall', true);
  return g ? { name: g.name, reduce: g.reduce } : null;
}

/** An attack would knock it prone: the guard refuses the prone (true = it does not land). */
export function fallGuardVsProne(ctx: Ctx, c: Combatant): boolean {
  if (has(c, 'prone')) return false;
  const g = readyFallGuard(ctx, c, 'being knocked prone');
  if (!g) return false;
  g.spend();
  ctx.note(`${c.name} uses its fall guard: the attack does not knock it prone`, 'good');
  return true;
}

// ── Flyby Attack: the attack at any point of the flight ──────────────────────

/**
 * "The dragon flies up to 12 squares and makes a bite attack at any point during the move" — the card compiles to
 * [usePower inner, move fly N] (the attack at the start of the flight). With `attackAt` aimed in the command the use is
 * walked as [fly to attackAt, the attack, fly on with what is left to `to`]: the same effects, the move split where the
 * attack is made. The first leg's squares are its distance along the floor plus any climb beyond it (RC p.210: the
 * vertical rides the diagonal). Null when the card is not that shape or the split does not fit the card's squares (the
 * use then goes as before).
 */
export function flybySplit(power: PowerDef, actor: Combatant, flight: NonNullable<AttackOptions['flight']>):
  { def: PowerDef; preset: NonNullable<Ctx['presetFlight']> } | null {
  const at = flight.attackAt;
  if (!at) return null;
  const ui = power.effect.findIndex(e => e.kind === 'usePower' && !e.by && !e.who);
  const mi = power.effect.findIndex(e => e.kind === 'move' && e.mode === 'fly' && (!e.who || e.who === 'self') && typeof e.squares === 'number');
  if (ui < 0 || mi < 0 || mi < ui) return null;
  const mv = power.effect[mi] as Extract<Effect, { kind: 'move' }>;
  const total = mv.squares as number;
  const now = altitudeOf(actor);
  const midAlt = flight.attackAltitude ?? now;
  const along = Math.max(Math.abs(at.x - actor.pos.x), Math.abs(at.y - actor.pos.y));
  // 0.8.353 (O-FLIGHT-C): the leg as planned when it costs more than its floor distance (an aerial zone on the way).
  const first = Math.max(along + verticalExtraCost(along, now, midAlt), Math.floor(flight.attackLegSquares ?? 0));
  if (first > total) return null;
  const effect = power.effect.filter((_e, i) => i !== mi);
  const use = effect.indexOf(power.effect[ui]);
  effect.splice(use, 0, { ...mv, squares: Math.max(0, first) });
  effect.splice(use + 2, 0, { ...mv, squares: Math.max(0, total - first) });
  return {
    def: { ...power, effect },
    preset: {
      actorId: actor.id, splitAttack: true, to: { x: at.x, y: at.y }, ...(midAlt !== now ? { altitude: midAlt } : {}),
      next: { ...(flight.to ? { to: flight.to } : {}), ...(flight.altitude != null ? { altitude: flight.altitude } : {}) },
    },
  };
}

/** The use's own target pick (attack.ts `usePowerNow`), while its flight is still to be split: from the attack square. */
export function atFlybyAttackSquare<T>(ctx: Ctx, actor: Combatant, fn: () => T): T {
  const p = ctx.presetFlight;
  if (!p?.splitAttack || p.actorId !== actor.id || !p.to) return fn();
  const pos = actor.pos;
  const alt = actor.altitude;
  actor.pos = { ...pos, x: p.to.x, y: p.to.y };
  const up = p.altitude ?? altitudeOf(actor);
  if (up > 0) actor.altitude = up; else delete actor.altitude;
  try { return fn(); } finally {
    actor.pos = pos;
    if (alt != null) actor.altitude = alt; else delete actor.altitude;
  }
}

/** Judge `fn` (a legality check) with the user standing where a split flyby makes its attack; restored after. */
export function withFlybyPosition<T>(c: Combatant, power: PowerDef, options: AttackOptions | undefined, fn: () => T): T {
  const flight = options?.flight;
  const split = flight?.attackAt ? flybySplit(power, c, flight) : null;
  if (!split || !flight?.attackAt) return fn();
  const pos = c.pos;
  const alt = c.altitude;
  c.pos = { ...pos, x: flight.attackAt.x, y: flight.attackAt.y };
  const up = flight.attackAltitude ?? altitudeOf(c);
  if (up > 0) c.altitude = up; else delete c.altitude;
  try { return fn(); } finally {
    c.pos = pos;
    if (alt != null) c.altitude = alt; else delete c.altitude;
  }
}

export type { Cell };
