/**
 * Party-safe event feed (§3.16/§3.17).
 *
 * The host publishes every engine event twice: the full stream (host/DM
 * read, the server's replay input) and this redaction for the seats. A
 * seat may hear what the table would hear — outcomes, damage numbers,
 * conditions — but never the other side's hit points, defense values,
 * or the movements of creatures it has not seen.
 */

import type { EncounterEvent, EncounterState, Side } from './types.js';
import { hiddenFromSide } from './conditions.js';

/**
 * The value an `AttackResolved` carries for a defence the reading side may not
 * know. Negative on purpose: a reader tells "withheld" from a real defence by
 * the sign, the same way `hpAfter: -1` marks a hit-point total it may not read.
 */
export const DEFENSE_WITHHELD = -1;

function sideOf(state: EncounterState, id: string | null | undefined): Side | null {
  if (!id) return null;
  return state.combatants[id]?.side ?? null;
}

function seenBy(state: EncounterState, id: string | null | undefined, side: Side): boolean {
  if (!id) return true;
  const c = state.combatants[id];
  if (!c) return true;
  if (c.side === side) return true;
  return c.status.seenBy.includes(side) && !hiddenFromSide(state, c, side);
}

function foreign(state: EncounterState, id: string | null | undefined, side: Side): boolean {
  const s = sideOf(state, id);
  return s != null && s !== side;
}

/**
 * Project one event for `side`. Returns null when the seat must not see
 * it at all (an unseen creature's turn, move, roll or command).
 * `state` is the state AFTER the batch; "seen" is sticky, so judging on
 * the post-state never hides something the seat was entitled to.
 */
export function redactEventForSide(state: EncounterState, e: EncounterEvent, side: Side): EncounterEvent | null {
  const b = e.body;
  const unseen = (id: string | null | undefined): boolean => foreign(state, id, side) && !seenBy(state, id, side);
  switch (b.type) {
    case 'CommandExecuted':
    case 'CommandRejected': {
      const actor = b.command.actorId;
      if (actor !== 'host' && unseen(actor)) return null;
      // 0.8.351 (V-TABLE-A): the DM handing an unseen monster to the brain must not name it to the party.
      if (b.command.type === 'SetController' && unseen(b.command.targetId)) return null;
      // 0.8.351 (V-TABLE-B): a floor move names creatures and squares — the party sees only the ones it has seen.
      if (b.command.type === 'SetAway' && unseen(b.command.targetId)) return null;
      // 0.8.353 (V-CTABLE2): a grab or hidden carried in on an unseen creature (or by an unseen grabber) stays the DM's.
      if (b.command.type === 'TableCarry' && (unseen(b.command.targetId) || (b.command.byId != null && unseen(b.command.byId)))) return null;
      if (b.command.type === 'SwitchFloor') {
        const c = b.command;
        return { ...e, body: { ...b, command: { ...c, arrive: c.arrive.filter(a => !unseen(a.id)), away: c.away.filter(id => !unseen(id)) } } };
      }
      // 0.8.351 (F-MISC): the DM's misc number on a creature the seat cannot see stays the DM's.
      if (b.command.type === 'SetMiscDefense' && unseen(b.command.targetId)) return null;
      return e;
    }
    case 'MiscDefenseSet': {
      if (unseen(b.targetId)) return null;
      return e;
    }
    case 'TurnStarted': case 'TurnEnded': case 'ActionSpent': case 'Delayed': case 'Readied': case 'TotalDefense':
    case 'PowerRecharged': case 'RechargeFailed': case 'PowerExpended': case 'Regenerated': case 'Hidden':
    case 'StoodUp': case 'Shifted': case 'Teleported': case 'StanceEntered': case 'Sustained': case 'Jumped':
      return unseen(b.combatantId) ? null : e;
    case 'PowerUsed':
      return unseen(b.combatantId) ? null : e;
    case 'Moved': case 'MoveStep': case 'Charged':
      return unseen(b.combatantId) ? null : e;
    case 'InitiativeRolled':
      return unseen(b.combatantId) ? null : e;
    case 'CombatantAway': case 'CombatantReturned': case 'PlacedByHand':
      return unseen(b.combatantId) ? null : e;
    case 'FloorSwitched':
      return { ...e, body: { ...b, arrived: b.arrived.filter(id => !unseen(id)), away: b.away.filter(id => !unseen(id)) } };
    case 'OrderSet':
      return { ...e, body: { ...b, order: b.order.filter(id => !unseen(id)) } };
    case 'RollMade': {
      if (b.combatantId && unseen(b.combatantId)) return null;
      return e;
    }
    case 'AttackResolved': {
      if (!foreign(state, b.targetId, side)) return e;
      // The other side's defenses are DM information. WITHHELD IS -1, the marker
      // this file already uses for a hit-point total a seat may not read
      // (`hpAfter: -1` below): 0 is a number no reader can tell from a real
      // defence, and the delve's attack toast printed it as "vs AC 0" while the
      // session log showed the true number (x0AMu1rdl0YRm3GoLaqX).
      const { defenseValue: _dv, defenseTerms: _dt, ...rest } = b;
      return { ...e, body: { ...rest, defenseValue: DEFENSE_WITHHELD, defenseTerms: [] } };
    }
    case 'DamageApplied': {
      if (!foreign(state, b.targetId, side)) return e;
      return { ...e, body: { ...b, hpAfter: b.dropped || b.killed ? 0 : -1, tempAfter: 0, intake: { ...b.intake } } };
    }
    case 'Healed': case 'SecondWind': case 'TempHpGranted': case 'PotionUsed': {
      const id = b.type === 'PotionUsed' ? b.targetId : b.type === 'SecondWind' ? b.combatantId : b.targetId;
      if (!foreign(state, id, side)) return e;
      if (b.type === 'TempHpGranted') return { ...e, body: { ...b, tempAfter: 0 } };
      return { ...e, body: { ...b, hpAfter: -1 } };
    }
    case 'SurgeLost':
      return unseen(b.combatantId) ? null : e;
    case 'ObjectDamaged': {
      // A turret is an enemy's own machine: the seat hears the damage, not
      // what is left in it (§19). The Ward-stone is an objective the party
      // is told the size of, so it keeps its number.
      const o = state.objects[b.objectId];
      if (side !== 'party' || o?.trap?.trigger !== 'initiative') return e;
      return { ...e, body: { ...b, hpAfter: b.destroyed ? 0 : -1 } };
    }
    case 'ConditionApplied': case 'ConditionEnded': case 'SaveRolled': case 'OngoingTicked':
      return unseen(b.type === 'SaveRolled' || b.type === 'OngoingTicked' ? b.combatantId : b.targetId) ? null : e;
    case 'ForcedMoved': case 'HazardEntered': case 'Fell':
      return unseen(b.type === 'ForcedMoved' ? b.targetId : b.combatantId) ? null : e;
    case 'Dying': case 'DeathSave': case 'Died': case 'Stabilized': case 'Unconscious': case 'KnockedOut': case 'Bloodied':
      return unseen(b.combatantId) ? null : e;
    case 'DecisionOpened': {
      // A seat sees only decisions for its own side.
      const forSide = sideOf(state, b.decision.forId);
      return forSide === side ? e : null;
    }
    case 'DecisionResolved':
      return e;
    case 'CombatantAdded':
      return b.side === side || !unseen(b.combatantId) ? e : null;
    case 'Summoned': case 'Conjured':
      return unseen(b.ownerId) ? null : e;
    case 'Alerted':
      // The seat learns a room woke up, not who is in it until seen.
      return { ...e, body: { ...b, combatantIds: b.combatantIds.filter(id => !unseen(id)) } };
    default:
      return e;
  }
}

export function redactEventsForSide(state: EncounterState, events: EncounterEvent[], side: Side): EncounterEvent[] {
  const out: EncounterEvent[] = [];
  for (const e of events) {
    const r = redactEventForSide(state, e, side);
    if (r) out.push(r);
  }
  return out;
}
