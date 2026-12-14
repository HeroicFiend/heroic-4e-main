/**
 * 4e Encounter Engine — durations.
 *
 * Shorthand expansion (relative to the actor/target at application time),
 * the "longest remaining duration wins" ordering for same-condition
 * stacking (RC p.226), the arming rule for turn-relative effects, and the
 * boundary checks the turn pipeline asks.
 */

import type { CombatantId, Duration, DurationShorthand } from './types.js';

export interface DurationCtx {
  /** The creature applying the effect (owner of "your next turn"). */
  actorId: CombatantId;
  /** The creature receiving it (owner of "its next turn"). */
  targetId: CombatantId;
  round: number;
  /** Coverage batch 2: the attack of the use applying the effect — an `untilTrigger` clock ignores its events. */
  attackId?: string;
  /** Coverage batch 2: the target of that use (an `untilTrigger` clock's anchor 'target'); the recipient when unknown. */
  powerTargetId?: CombatantId;
  /** Phase 3 (marks): the power applying the effect — the one "until you use this power again" waits for. */
  powerName?: string;
}

/** S6: the grammar's symbolic rule ('owner' / 'subject') becomes ids when the effect is applied; `also` (the
 *  printed cap) expands beside it. A word expands as before; `stance` is the clock of the actor's stance. */
export function expandDuration(d: Duration | DurationShorthand, ctx: DurationCtx): Duration {
  if (typeof d !== 'string') {
    // 0.8.353 (O-GRAMMAR-D): "until the end of your next turn" on a card whose Sustain line keeps it — the applier's sustain
    // clock (never sustained yet: `appliedRound` keeps it through the round it lands in, as a zone's `createdRound` does).
    if (d.kind === 'sustained') return { kind: 'sustain', action: d.action, ownerId: ctx.actorId, lastSustainedRound: -1 };
    if (d.kind === 'untilEvent' && !('ownerId' in d)) {
      // Phase 3 (marks): "until you use this power again" is the APPLYING power's clock — with no name on it any power
      // the owner used ended it (the melee basic attack ended Aegis of Ensnarement's mark). A clock that names its power
      // ("until you use the wild shape power again") keeps that name.
      const powerName = d.event === 'usesPowerAgain' ? d.powerName ?? ctx.powerName : undefined;
      return { kind: 'untilEvent', event: d.event, who: d.who, ownerId: ctx.actorId, subjectId: ctx.targetId, ...(d.action ? { action: d.action } : {}), ...(powerName ? { powerName } : {}), ...(d.also ? { also: expandDuration(d.also, ctx) } : {}) };
    }
    // Coverage batch 2: the event clock's anchor becomes an id, and "you or one of your allies" the owner's side.
    if (d.kind === 'untilTrigger' && !('anchorId' in d)) {
      const { counterpartSide, ...rest } = d.trigger.filter ?? {};
      const filter = { ...rest, ...(counterpartSide === 'owner' ? { counterpartSideOf: ctx.actorId } : {}) };
      return {
        kind: 'untilTrigger', trigger: { when: d.trigger.when, ...(d.trigger.who ? { who: d.trigger.who } : {}), ...(Object.keys(filter).length ? { filter } : {}) },
        anchorId: d.anchor === 'owner' ? ctx.actorId : d.anchor === 'target' ? ctx.powerTargetId ?? ctx.targetId : ctx.targetId, ownerId: ctx.actorId, subjectId: ctx.targetId,
        ...(ctx.attackId ? { sinceAttackId: ctx.attackId } : {}), ...(d.also ? { also: expandDuration(d.also, ctx) } : {}),
        ...(d.unless ? { unless: { state: d.unless.state, id: d.unless.of === 'target' ? ctx.powerTargetId ?? ctx.targetId : ctx.targetId } } : {}),
      };
    }
    if (d.kind === 'stanceOf') return { kind: 'stance', ownerId: ctx.actorId, form: d.form };
    if (d.kind === 'while' && !('subjectId' in d)) {
      const subject = d.who === 'owner' ? ctx.actorId : ctx.targetId;
      // Coverage batch 2: "until you aren't adjacent to it" — the subject beside the owner; on an effect the owner takes, beside the
      // use's target.
      const by = d.state === 'adjacentTo' ? (subject === ctx.actorId ? ctx.powerTargetId ?? ctx.actorId : ctx.actorId)
        : d.state === 'markedBy' || d.state === 'grabbedBy' || d.state === 'designatedBy' ? ctx.actorId : null;
      return { kind: 'while', state: d.state, subjectId: subject, ...(by ? { byId: by } : {}), ...(d.label ? { label: d.label } : {}), ...(d.also ? { also: expandDuration(d.also, ctx) } : {}) };
    }
    return d as Duration;
  }
  switch (d) {
    case 'saveEnds': return { kind: 'saveEnds' };
    case 'eont': return { kind: 'untilEndOfOwnerNextTurn', ownerId: ctx.actorId };
    case 'sont': return { kind: 'untilStartOfOwnerNextTurn', ownerId: ctx.actorId };
    case 'eotnt': return { kind: 'untilEndOfTargetNextTurn', targetId: ctx.targetId };
    // 0.8.318 (round 3): the start of the TARGET's next turn — the owner-start clock, owned by the target.
    case 'sotnt': return { kind: 'untilStartOfOwnerNextTurn', ownerId: ctx.targetId };
    case 'encounter': return { kind: 'untilEndOfEncounter' };
    case 'thisTurn': return { kind: 'untilEndOfThisTurn' };
    case 'permanent': return { kind: 'permanent' };
    case 'stance': return { kind: 'stance', ownerId: ctx.actorId };
    case 'untilExtendedRest': return { kind: 'untilExtendedRest' };
  }
}

/** Expected remaining turns, for longest-wins comparisons. S6: an event- or state-ended clock ranks by its printed
 *  cap when it has one, else as a long clock (the event may never come). */
export function durationRank(d: Duration): number {
  switch (d.kind) {
    case 'untilEndOfThisTurn': return 0.5;
    case 'untilStartOfOwnerNextTurn': return 1;
    case 'untilEndOfOwnerNextTurn': return 1.5;
    case 'untilEndOfTargetNextTurn': return 1.5;
    case 'rounds': return d.remaining;
    case 'sustain': return 3;
    case 'whileAdjacent': return 3;
    case 'whileGrabbed': return 3;
    case 'stance': return 4;
    case 'saveEnds': return 5;
    case 'untilEvent': return d.also ? durationRank(d.also) : 20;
    case 'while': return d.also ? durationRank(d.also) : 20;
    case 'untilTrigger': return d.also ? durationRank(d.also) : 20;
    case 'untilEndOfEncounter': return 50;
    case 'untilExtendedRest': return 60;
    case 'permanent': return 100;
  }
}

/** S6: the printed cap riding an event- or state-ended clock (the turn-boundary checks read it). Coverage batch 2:
 *  the cap may itself be an event or a state (a clock LIST), so a clock is a chain of links read through this. */
export function capOf(d: Duration): Duration | null {
  return (d.kind === 'untilEvent' || d.kind === 'while' || d.kind === 'untilTrigger') && d.also ? d.also : null;
}

/** Coverage batch 2: every link of a clock — the clock, then its cap, and the cap's cap. */
export function clockLinks(d: Duration): Duration[] {
  const out: Duration[] = [];
  for (let link: Duration | null = d; link && out.length < 8; link = capOf(link)) out.push(link);
  return out;
}

/** Coverage batch 2: the word clock at the end of a chain (the turn-boundary checks' clock), or the clock itself. */
export function finalCap(d: Duration): Duration {
  const links = clockLinks(d);
  return links[links.length - 1];
}

export function longerDuration(a: Duration, b: Duration): Duration {
  return durationRank(b) > durationRank(a) ? b : a;
}

/** Turn-relative effects applied on the owner's OWN turn last through the
 *  owner's next turn: they start un-armed and arm when that next turn
 *  starts. Applied on someone else's turn they are armed immediately. */
export function startsArmed(d: Duration, currentTurnId: CombatantId | null): boolean {
  const cap = capOf(d);
  if (cap) return startsArmed(cap, currentTurnId);
  switch (d.kind) {
    case 'untilEndOfOwnerNextTurn': return currentTurnId !== d.ownerId;
    case 'untilEndOfTargetNextTurn': return currentTurnId !== d.targetId;
    case 'untilStartOfOwnerNextTurn': return true;
    default: return true;
  }
}

/** Does this duration end when `id`'s turn STARTS? */
export function endsAtStartOfTurn(d: Duration, id: CombatantId): boolean {
  const cap = capOf(d);
  if (cap) return endsAtStartOfTurn(cap, id);
  return d.kind === 'untilStartOfOwnerNextTurn' && d.ownerId === id;
}

/** Does this duration end when `id`'s turn ENDS (given its armed flag)? */
export function endsAtEndOfTurn(d: Duration, id: CombatantId, armed: boolean, isCurrentTurnOwner: boolean): boolean {
  const cap = capOf(d);
  if (cap) return endsAtEndOfTurn(cap, id, armed, isCurrentTurnOwner);
  switch (d.kind) {
    case 'untilEndOfOwnerNextTurn': return d.ownerId === id && armed;
    case 'untilEndOfTargetNextTurn': return d.targetId === id && armed;
    case 'untilEndOfThisTurn': return true || isCurrentTurnOwner;
    default: return false;
  }
}

/** Should the effect become armed when `id`'s turn starts? */
export function armsAtStartOfTurn(d: Duration, id: CombatantId): boolean {
  const cap = capOf(d);
  if (cap) return armsAtStartOfTurn(cap, id);
  switch (d.kind) {
    case 'untilEndOfOwnerNextTurn': return d.ownerId === id;
    case 'untilEndOfTargetNextTurn': return d.targetId === id;
    default: return false;
  }
}

/** S6: does this clock end on the encounter's end like every other, or is it the sustain/stance kind the
 *  encounter-end sweep already handles? (Everything ends at the encounter's end; kept for symmetry.) */
export function ownerMayEnd(d: Duration): 'free' | 'minor' | 'standard' | null {
  if (d.kind === 'stance') return 'free';
  // Coverage batch 2: "until you use a rage power or until you end it as a minor action" — any link of a list.
  for (const link of clockLinks(d)) if (link.kind === 'untilEvent' && link.event === 'ends' && link.who === 'owner') return link.action ?? 'free';
  return null;
}

/** Coverage batch 2: the owner a clock names ("you" of an event clock), for the owner's EndEffect command. */
export function clockOwnerId(d: Duration): CombatantId | null {
  return d.kind === 'untilEvent' || d.kind === 'untilTrigger' ? d.ownerId : null;
}

export function durationLabel(d: Duration, nameOf: (id: CombatantId) => string): string {
  switch (d.kind) {
    case 'untilEndOfOwnerNextTurn': return `until the end of ${nameOf(d.ownerId)}'s next turn`;
    case 'untilStartOfOwnerNextTurn': return `until the start of ${nameOf(d.ownerId)}'s next turn`;
    case 'untilEndOfTargetNextTurn': return `until the end of ${nameOf(d.targetId)}'s next turn`;
    case 'untilEndOfThisTurn': return 'until the end of this turn';
    case 'saveEnds': return '(save ends)';
    case 'untilEndOfEncounter': return 'until the end of the encounter';
    case 'untilExtendedRest': return 'until the next extended rest';
    case 'sustain': return `sustain ${d.action}`;
    case 'rounds': return `${d.remaining} round${d.remaining === 1 ? '' : 's'}`;
    case 'stance': return d.form && d.form !== 'stance' ? `while the ${d.form} lasts` : 'stance';
    case 'whileAdjacent': return `while adjacent to ${nameOf(d.toId)}`;
    case 'whileGrabbed': return `while grabbed by ${nameOf(d.byId)}`;
    case 'untilEvent': {
      const who = d.who === 'owner' ? nameOf(d.ownerId) : nameOf(d.subjectId);
      const ev = d.event === 'attacks' ? `until ${who} attacks`
        : d.event === 'moves' ? `until ${who} moves`
        : d.event === 'attacked' ? `until ${who} is attacked`
        : d.event === 'usesPowerAgain' ? `until ${who} uses ${d.powerName ?? 'the power'} again`
        : d.event === 'unconscious' ? `until ${who} falls unconscious`
        : d.event === 'spendsSurge' ? `until ${who} spends a healing surge`
        : `until ${who} ends it${d.action ? ` (${d.action} action)` : ''}`;
      return d.also ? `${durationLabel(d.also, nameOf)} or ${ev}` : ev;
    }
    case 'while': {
      const who = nameOf(d.subjectId);
      const st = d.state === 'bloodied' ? `while ${who} is bloodied`
        : d.state === 'notBloodied' ? `until ${who} is bloodied`
        : d.state === 'markedBy' ? `while ${who} is marked${d.byId ? ` by ${nameOf(d.byId)}` : ''}`
        : d.state === 'designatedBy' ? `while ${who} is ${d.byId ? `${nameOf(d.byId)}'s ` : 'your '}${d.label ?? 'quarry'}`
        : d.state === 'affectedBy' ? `while affected by ${d.label ?? 'the effect'}`
        : d.state === 'grabbedBy' ? `while ${who} is grabbed${d.byId ? ` by ${nameOf(d.byId)}` : ''}`
        // 0.8.318 (owed round, Harmonious Thunder): the link's own clock.
        : d.state === 'standing' ? `until the end of the encounter or until ${d.pairId ? `${who} or ${nameOf(d.pairId)}` : who} drops to 0 hit points`
        : `while inside ${d.label ?? 'the zone'}`;
      return d.also ? `${durationLabel(d.also, nameOf)} or ${st}` : st;
    }
    // Coverage batch 2: the event, said of the creature whose event it is.
    case 'untilTrigger': {
      const who = nameOf(d.anchorId);
      const f = d.trigger.filter ?? {};
      const ev = d.trigger.when === 'drops' ? `until ${who} drops to 0 hit points`
        : d.trigger.when === 'usedPower' ? `until ${who} uses ${f.keyword?.length ? `a ${f.keyword.join(' or ')} power` : f.powerName?.length ? f.powerName.join(' or ') : 'a power'}`
        : d.trigger.when === 'hit' ? `until ${who} is hit`
        : d.trigger.when === 'allyMisses' ? `until an ally of ${who} misses`
        : d.trigger.when === 'takesDamage' ? `until ${who} takes damage${f.fromAttack ? ' from an attack' : ''}`
        : d.trigger.when === 'attacked' ? `until ${who} is attacked${f.counterpartSideOf ? ` by ${nameOf(f.counterpartSideOf)} or an ally` : ''}`
        : d.trigger.when === 'endOfTurn' ? `until ${who}'s turn ends` : `until ${who}: ${d.trigger.when}`;
      return d.also ? `${durationLabel(d.also, nameOf)} or ${ev}` : ev;
    }
    case 'permanent': return '';
  }
}
