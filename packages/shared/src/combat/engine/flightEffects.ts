/**
 * 0.8.351 (O-FLIGHT) — the effects a card prints about a creature up in the air (the `drop` effect).
 *
 *  - "A flying target crashes" (Stormhawk's Gambit, Primal Power): the DMG's Crashing entry is "Falling while Flying" —
 *    it falls the whole way, and "if a creature falls while it is flying … subtract the creature's fly speed … from the
 *    distance of the fall" (RC p.209). A crash is not a knock-down: it lands prone only if the fall hurts it.
 *  - "forces that creature to gently fall 10 squares. If a descent of that distance would bring the creature to ground,
 *    it lands prone but takes no damage from the fall" (Orb of Indisputable Gravity), "The target falls 10 squares. If it
 *    hits the ground, it is prone but takes no damage from the fall" (Skyrender's critical hit): N squares down, no
 *    damage either way, prone when it reaches the ground.
 *
 * A creature on the ground is not flying (`isFlying`): nothing happens to it, and the log says so.
 */
import type { Cell, Combatant, CombatantId, Decision, Effect } from '../types.js';
import type { Ctx } from './ctx.js';
import { addCondition } from './effects.js';
import { altitudeOf, fallFromAltitude, flySpeedOf, hoverLimitOf, maxAltitude, setAltitude, verticalExtraCost } from './altitude.js';
import { provokeOpportunityAttacks } from './movement.js';
import { canAct } from '../conditions.js';

export function dropFromAir(ctx: Ctx, c: Combatant, e: Extract<Effect, { kind: 'drop' }>, label: string): void {
  const up = altitudeOf(c);
  if (up <= 0) {
    ctx.note(`${c.name} is not up in the air — ${label} has nothing to bring down`, 'info');
    return;
  }
  if (e.squares == null) {
    fallFromAltitude(ctx, c, `${label}: it crashes`, { wings: flySpeedOf(c) > 0 });
    return;
  }
  const n = Math.max(0, Math.floor(e.squares));
  if (n <= 0) return;
  if (n < up) {
    c.altitude = up - n;
    ctx.emit({ type: 'Fell', combatantId: c.id, squares: n, damage: 0 });
    ctx.note(`${c.name} ${e.gentle ? 'drifts' : 'drops'} ${n} square${n === 1 ? '' : 's'} down to ${c.altitude} up (${label})`, 'info');
    return;
  }
  delete c.altitude;
  delete c.falling;
  if (c.moveMode === 'fly') c.moveMode = 'ground';
  ctx.emit({ type: 'Fell', combatantId: c.id, squares: up, damage: 0 });
  ctx.note(`${c.name} is brought down ${up} square${up === 1 ? '' : 's'} to the ground, unhurt and prone (${label})`, 'info');
  if (!c.status.dead) addCondition(ctx, c, 'prone', 'permanent', { sourceId: null, sourceLabel: label });
}

/**
 * 0.8.351 (O-FLIGHT): the flight a user aimed in its command (`AttackOptions.flight`, read into `ctx.presetFlight`) for
 * its own fly-move inside the use — Flyby Attack's move after the bite. The climb or dive comes first (RC p.210: "There
 * is no additional cost for moving up or down" — it rides the diagonal; only the height beyond the squares to the
 * destination is paid out of the move), so a flier that rises out of a walker's reach before it flies off is out of that
 * walker's reach for the rest of the flight. Returns the squares left to walk to `to`, or null when nothing was aimed.
 */
export function takePresetFlight(ctx: Ctx, mover: Combatant, squares: number, e?: Extract<Effect, { kind: 'move' }> | null, targetId?: string | null): PresetFlight | null {
  const p = ctx.presetFlight;
  if (!p || p.actorId !== mover.id) return null;
  // 0.8.351 (O-FLIGHT-B): a flight split at its attack (`attackAt`) — the leg after the attack is the next one taken.
  ctx.presetFlight = p.next ? { actorId: p.actorId, ...p.next } : null;
  let left = squares;
  // 0.8.351 (O-FLIGHT-B): a card's own flight ("Fly 8 squares" — Windwalker) climbs too, with or without a fly speed.
  if (p.altitude != null && (flySpeedOf(mover) > 0 || e?.mode === 'fly')) {
    const now = altitudeOf(mover);
    const cap = Math.min(maxAltitude(ctx, mover), hoverLimitOf(mover));
    const want = Math.max(0, Math.min(Math.floor(p.altitude), cap));
    const along = p.to ? Math.max(Math.abs(p.to.x - mover.pos.x), Math.abs(p.to.y - mover.pos.y)) : 0;
    const extra = verticalExtraCost(along, now, want);
    if (want !== now && extra <= left) {
      // 0.8.351 (O-FLIGHT-B): the climb (or the dive) leaves the square it hung in — it provokes like a step from every
      // creature that threatens it there, the card's own exemption aside ("without provoking an opportunity attack from
      // the target": that one creature; "doesn't provoke": nobody). It had provoked from nobody.
      if (e?.noProvoke !== true) {
        const except = e?.noProvoke === 'target' && targetId ? [targetId] : undefined;
        const oa = provokeOpportunityAttacks(ctx, mover, 'move', null, undefined, except);
        if (oa.stopped || mover.status.dead || !canAct(mover)) return { squares: 0 };
        // 0.8.353 (O-FLIGHT-C): a seat's window — the flight waits for the answer before the climb (the move effect parks
        // its walk on the window when the list can pause; `climbAfterWindow` makes the climb when it goes on).
        if (oa.pending) return { ...(p.to ? { to: p.to } : {}), squares: left - extra, climb: { to: want, asked: [...oa.asked, ...(except ?? [])], decisionId: oa.pending.id } };
      }
      left -= extra;
      setAltitude(ctx, mover, want, want > now ? 'flies up' : 'swoops down');
      if (altitudeOf(mover) > 0) mover.moveMode = 'fly';
    }
  }
  return { ...(p.to ? { to: p.to } : {}), squares: left };
}

/** 0.8.353 (O-FLIGHT-C): what `takePresetFlight` hands the move effect — the squares left for the walk to `to`, and, when a
 *  seat's opportunity-attack window opened on the climb, the climb still to make once it is answered. */
export interface PresetFlight { to?: Cell; squares: number; climb?: { to: number; asked: CombatantId[]; decisionId: string } }

/**
 * 0.8.353 (O-FLIGHT-C): the climb of an aimed flight that a seat's opportunity-attack window parked (`PresetFlight.climb`),
 * made when the flight goes on: the takers not yet asked are asked now (another seat's window parks it again — `pending`),
 * then the creature goes up (or down). `stopped`: an attack stopped it, or it can no longer act — no climb.
 * `parked: false` = the list could not wait: the climb is made at once and the window stays open (as before 0.8.353).
 */
export function climbAfterWindow(ctx: Ctx, mover: Combatant, want: number, asked: CombatantId[], ask = true): { pending: Decision | null; asked: CombatantId[]; stopped: boolean } {
  if (ask) {
    const oa = provokeOpportunityAttacks(ctx, mover, 'move', null, undefined, asked);
    if (oa.stopped || mover.status.dead || !canAct(mover)) return { pending: null, asked, stopped: true };
    if (oa.pending) return { pending: oa.pending, asked: [...asked, ...oa.asked], stopped: false };
  }
  const now = altitudeOf(mover);
  if (want !== now) {
    setAltitude(ctx, mover, want, want > now ? 'flies up' : 'swoops down');
    if (altitudeOf(mover) > 0) mover.moveMode = 'fly';
  }
  return { pending: null, asked, stopped: false };
}
