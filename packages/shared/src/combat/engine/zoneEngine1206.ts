/**
 * 0.8.365 (lane Z2): what the delve engine does with the zone fields the gap reader (zoneGaps1206.ts) lays.
 *
 *  - `syncZoneGrants1206` — `ZoneEffects.grants`: what a creature has against creatures in the zone ("You and your allies gain
 *    a +2 bonus to attack rolls against enemies in the zone"; "Your allies have concealment against enemies within the zone").
 *    Each grant lands on the creatures it names as a condition on a `while zoneStands` clock; a modifier carries the `zone`
 *    predicate (zoneHolds1206.ts), so every reader of modifiers already weighs it at the moment it asks.
 *  - `zoneStep1206` — a creature's own step: "cannot enter the zone" (`noEnter`), "cannot leave" (`noLeave`, `noLeaveAny`),
 *    "a creature that enters the zone stops moving" (`stopOnEnter`), "an enemy that leaves a square in the zone must make a
 *    saving throw" (`leaveSquareSave`).
 *  - `zoneMoveEnded1206` — "any creature that ends its move in the zone" (`onEndMove`).
 *  - `zoneRefusesTeleport1206` — "cannot teleport into the zone" (`noTeleportIn`).
 *  - `zoneRefusesForced1206` — "cannot be pulled, pushed, or slid into the zone" (`noForcedIn`); `noLeaveAny` holds a forced
 *    move out as well.
 *  - `zoneSaveFits1206` — which effects a save the zone grants is against (`conditions`, `ongoingType`, `sourceObject`).
 */
import type { AttackKind, Cell, Combatant, ConditionInstance, Effect, Predicate, Zone, ZoneEffects, ZoneEvent1206 } from '../types.js';
import type { TriggerPayload } from './triggers.js';
import type { Ctx } from './ctx.js';
import { applyEffect, endCondition, zoneFilterMatches } from './effects.js';
import { zoneHolds, zoneSideOf } from '../zoneHolds1206.js';
import { attackFactsOf } from './attackFacts.js';

const tablesOf = (z: Zone): ZoneEffects[] => [z.effects, ...(z.sides ?? [])];
const at = (c: Combatant, pos: Cell): Combatant => ({ ...c, pos: { ...c.pos, x: pos.x, y: pos.y } });

/** Lay each zone's grants on the creatures they name, once per zone and grant (the clock's label is the receipt). */
export function syncZoneGrants1206(ctx: Ctx): void {
  for (const z of ctx.s.zones) {
    const owner = ctx.maybe(z.ownerId);
    if (!owner) continue;
    for (const [ti, t] of tablesOf(z).entries()) {
      for (const [gi, g] of (t.grants ?? []).entries()) {
        const tag = `${z.label} (grant ${ti}.${gi})`;
        const zonePred: Predicate = { kind: 'zone', zoneId: z.id, ...(g.targetIn ? { targetIn: true } : {}), ...(g.targetOf ? { targetOf: g.targetOf } : {}), ...(g.selfIn ? { selfIn: true } : {}), ...(g.companionIn ? { companionIn: true } : {}) };
        for (const c of ctx.living()) {
          if (c.kind === 'object' || !zoneFilterMatches({ filter: g.by }, owner, c)) continue;
          if (c.conditions.some(x => x.duration.kind === 'while' && x.duration.state === 'zoneStands' && x.duration.zoneId === z.id && x.duration.label === tag)) continue;
          for (const e of g.effects) {
            const timed = (e.kind === 'modifier'
              ? { ...e, modifier: { ...e.modifier, predicate: !e.modifier.predicate || e.modifier.predicate.kind === 'always' ? zonePred : { kind: 'and', all: [e.modifier.predicate, zonePred] } } }
              : e) as Effect;
            const dur = { kind: 'while' as const, state: 'zoneStands' as const, subjectId: c.id, zoneId: z.id, label: tag };
            applyEffect(ctx, { ...timed, ...('duration' in timed ? { duration: dur } : {}), who: 'target' } as Effect, { actorId: owner.id, targetId: c.id, label: z.label, where: 'zone', attackKind: null });
          }
        }
      }
    }
  }
}

/** A creature's own step from `from` to `to`: 'refuse' = the step is not taken and the move ends; 'stop' = the step is
 *  taken and the move ends on it. */
export function zoneStep1206(ctx: Ctx, mover: Combatant, from: Cell, to: Cell): 'refuse' | 'stop' | null {
  let stop = false;
  for (const z of ctx.s.zones) {
    const owner = ctx.maybe(z.ownerId);
    if (!owner) continue;
    const before = zoneHolds(z, at(mover, from));
    const after = zoneHolds(z, at(mover, to));
    for (const t of tablesOf(z)) {
      if (!(t.noEnter || t.noLeave || t.noLeaveAny || t.stopOnEnter || t.leaveSquareSave?.length)) continue;
      if (!zoneFilterMatches(t, owner, mover, 'move')) continue;
      if (!before && after && t.noEnter) { ctx.note(`${mover.name} cannot enter ${z.label}`, 'info'); return 'refuse'; }
      if (before && !after && (t.noLeave || t.noLeaveAny)) { ctx.note(`${mover.name} cannot leave ${z.label}`, 'info'); return 'refuse'; }
      if (!before && after && t.stopOnEnter) stop = true;
      if (before && t.leaveSquareSave?.length) {
        const v = ctx.die(20);
        ctx.emit({ type: 'RollMade', kind: 'save', combatantId: mover.id, expr: '1d20', breakdown: [{ label: 'd20', value: v, type: 'dice' }], natural: v, value: v, label: `${z.label}: ${mover.name} leaves a square of the zone`, dice: [v] });
        if (v < 10) {
          ctx.note(`${z.label} — ${mover.name} fails the saving throw (${v})`, 'info');
          for (const e of t.leaveSquareSave) applyEffect(ctx, e, { actorId: owner.id, targetId: mover.id, label: z.label, where: 'zone', attackKind: null });
          return 'refuse';
        }
        ctx.note(`${z.label} — ${mover.name} saves (${v}) and moves on`, 'info');
      }
    }
  }
  if (stop) ctx.note(`${mover.name} enters the zone and stops moving`, 'info');
  return stop ? 'stop' : null;
}

/** "Any creature that ends its move in the zone …" — the move that just finished ended inside. */
export function zoneMoveEnded1206(ctx: Ctx, mover: Combatant): void {
  for (const z of ctx.s.zones) {
    const owner = ctx.maybe(z.ownerId);
    if (!owner || !zoneHolds(z, mover)) continue;
    for (const t of tablesOf(z)) {
      if (!t.onEndMove?.length || !zoneFilterMatches(t, owner, mover, 'onEndMove')) continue;
      for (const e of t.onEndMove) applyEffect(ctx, e, { actorId: owner.id, targetId: mover.id, label: z.label, where: 'zone', attackKind: null });
    }
  }
}

/** 0.8.365 (lane Z3): "When any enemy charges, its movement cannot include any square of the zone" (`noCharge`) — the zone a
 *  charge's path (any square of the charger's footprint along it) enters, or null. */
export function zoneRefusesCharge1206(ctx: Ctx, mover: Combatant, path: readonly Cell[]): string | null {
  if (!path.length) return null;
  for (const z of ctx.s.zones) {
    const owner = ctx.maybe(z.ownerId);
    if (!owner || !tablesOf(z).some(t => t.noCharge && zoneFilterMatches(t, owner, mover, 'move'))) continue;
    if (path.some(p => zoneHolds(z, at(mover, p)))) return z.label;
  }
  return null;
}

export function zoneRefusesTeleport1206(ctx: Ctx, mover: Combatant, dest: Cell): string | null {
  for (const z of ctx.s.zones) {
    const owner = ctx.maybe(z.ownerId);
    if (!owner || zoneHolds(z, mover) || !zoneHolds(z, at(mover, dest))) continue;
    if (tablesOf(z).some(t => t.noTeleportIn && zoneFilterMatches(t, owner, mover, 'move'))) return z.label;
  }
  return null;
}

/** A forced move's square `to` from `from` is refused: into a zone that forbids it, or out of one nobody leaves. */
export function zoneRefusesForced1206(ctx: Ctx, mover: Combatant, from: Cell, to: Cell): string | null {
  for (const z of ctx.s.zones) {
    const owner = ctx.maybe(z.ownerId);
    if (!owner) continue;
    const before = zoneHolds(z, at(mover, from));
    const after = zoneHolds(z, at(mover, to));
    for (const t of tablesOf(z)) {
      if (!zoneFilterMatches(t, owner, mover, 'move')) continue;
      if (!before && after && t.noForcedIn) return z.label;
      if (before && !after && t.noLeaveAny) return z.label;
    }
  }
  return null;
}

/** The effects a save the zone grants can end: of the conditions named, ongoing damage of the type named, or laid by an
 *  object (a trap). No narrowing printed = any. */
export function zoneSaveFits1206(ctx: Ctx, e: Extract<Effect, { kind: 'save' }>, inst: ConditionInstance): boolean {
  // The kinds named ("slowed, immobilized, or ongoing cold damage"); with only a damage type named, ongoing damage of it.
  if (e.conditions?.length ? !e.conditions.includes(inst.kind) : !!e.ongoingType && inst.kind !== 'ongoing') return false;
  if (e.ongoingType && e.ongoingType !== 'ongoing' && inst.kind === 'ongoing'
    && !String(inst.data?.damageType ?? '').toLowerCase().split(/[\s,]+/).includes(e.ongoingType.toLowerCase())) return false;
  if (e.sourceObject && !(inst.sourceId && ctx.maybe(inst.sourceId)?.kind === 'object')) return false;
  return true;
}

/** 0.8.365 (lane Z3): "insubstantial against attacks that target Reflex" (`ConditionData.halvesVs.vs`) — the defense word
 *  when the attack this damage comes from targets one the holder's condition names, else null. The attack's defense is
 *  its card's (`AttackFacts.powerId` on the attacker's bar). */
export function insubstantialVs1206(ctx: Ctx, target: Combatant, attackId: string | undefined, sourceId: string | null): string | null {
  const held = target.conditions.flatMap(x => x.data?.halvesVs?.vs ?? []);
  if (!held.length || !attackId) return null;
  const facts = attackFactsOf(ctx.s, attackId);
  const src = sourceId ? ctx.maybe(sourceId) : null;
  const vs = facts && src ? src.powers.find(p => p.def.id === facts.powerId)?.def.attack?.vs : undefined;
  if (!vs || !held.includes(vs)) return null;
  return ({ ac: 'AC', fort: 'Fortitude', ref: 'Reflex', will: 'Will' } as Record<string, string>)[vs] ?? vs;
}

/** 0.8.365 (lane Z3): a saving throw a zone grants against an effect whose clock is not "save ends" (`save.anyEnds`): a d20
 *  (with the save's own bonus) of 10 or higher ends it. */
export function zoneSaveAnyEnds1206(ctx: Ctx, target: Combatant, inst: ConditionInstance, bonus: number): boolean {
  const v = ctx.die(20);
  const total = v + bonus;
  const label = inst.sourceLabel ?? inst.kind;
  ctx.emit({ type: 'RollMade', kind: 'save', combatantId: target.id, expr: `1d20${bonus ? (bonus > 0 ? `+${bonus}` : `${bonus}`) : ''}`, breakdown: [{ label: 'd20', value: v, type: 'dice' }, ...(bonus ? [{ label: 'save bonus', value: bonus, type: 'flat' as const }] : [])], natural: v, value: total, label: `save vs ${label}`, dice: [v] });
  if (total < 10) { ctx.note(`${target.name} fails the saving throw against ${label} (${total})`, 'info'); return false; }
  endCondition(ctx, target, inst.id, 'save');
  ctx.note(`${target.name} saves against ${label} (${total})`, 'good');
  return true;
}

/** 0.8.365 (lane Z3): one answer at a time — what a zone event does may raise another event (damage, a drop). */
let answering1206 = false;

/** The engine event a zone event kind answers. */
const EVENT_OF: Record<Exclude<ZoneEvent1206['when'], 'zoneEnds' | 'prone'>, TriggerPayload['when']> = {
  hit: 'hit', missedAll: 'missedAll', attackMade: 'attackMade', takesDamage: 'takesDamage', creatureDrops: 'creatureDrops',
  spentHealingSurge: 'spentHealingSurge', forcedMoved: 'forcedMoved', bloodied: 'bloodied',
};

/** Is this payload the settled moment of its event (not an interrupt stage, an extra-damage or reroll pass, a before-damage
 *  look)? Each event answers once. */
function settled(p: TriggerPayload): boolean {
  return p.phase !== 'interrupt' && !p.onlyExtraDamage && !p.onlyRerolls && !p.onlyImmediateInterrupts && !p.onlyImmediateReactions && !p.beforeDamage;
}

/**
 * 0.8.365 (lane Z3): the zones' events (`ZoneEffects.onEvent`, zoneEvents1206.ts) answered at the engine's own event —
 * every pass of `fireTriggers` asks here first. The event's creature and its counterpart are judged where they stand, by
 * the zone's maker's sides; the effects land on the event's creature, its counterpart, or each creature of a side in the
 * zone, as the zone's maker's (`where: 'zone'`).
 */
export function zoneEventsAnswer1206(ctx: Ctx, p: TriggerPayload): void {
  if (answering1206 || !ctx.s.zones.length || !settled(p)) return;
  const prone = p.when === 'conditionApplied' && (p.conditionKind === 'prone');
  for (const z of [...ctx.s.zones]) {
    const owner = ctx.maybe(z.ownerId);
    if (!owner) continue;
    for (const t of tablesOf(z)) {
      for (const ev of t.onEvent ?? []) {
        if (ev.when === 'zoneEnds') continue;
        if (ev.when === 'prone' ? !prone : EVENT_OF[ev.when] !== p.when) continue;
        const subject = ctx.maybe(p.subjectId);
        if (!subject) continue;
        const other = p.otherId ? ctx.maybe(p.otherId) : null;
        if (!zoneSideOf(ev.who, owner, subject)) continue;
        if (ev.whoIn && !zoneHolds(z, ev.fromIn && p.fromPos ? at(subject, p.fromPos) : subject)) continue;
        if (ev.other && (!other || !zoneSideOf(ev.other, owner, other))) continue;
        if (ev.otherIn && (!other || !zoneHolds(z, other))) continue;
        if (ev.fromAttack && !p.attackId) continue;
        if (ev.when === 'takesDamage' && !(p.damageDealt ?? 0)) continue;
        if (ev.damageTypes?.length && !(p.damageTypes ?? []).some(d => ev.damageTypes!.includes(String(d).toLowerCase()))) continue;
        const facts = p.attackId ? attackFactsOf(ctx.s, p.attackId) : null;
        if (ev.attackKinds?.length && !ev.attackKinds.includes((p.attackKind ?? facts?.attackKind ?? null) as AttackKind)) continue;
        if (ev.keywords?.length && !(p.keywords ?? facts?.keywords ?? []).some(k => ev.keywords!.includes(String(k).toLowerCase()))) continue;
        const to = ev.to === 'subject' ? [subject] : ev.to === 'other' ? (other ? [other] : [])
          : ctx.living().filter(c => c.kind !== 'object' && zoneHolds(z, c) && zoneSideOf(ev.toWho ?? 'creature', owner, c) && !(ev.exceptSubject && c.id === subject.id));
        if (!to.length) continue;
        ctx.note(`${z.label}: ${ev.text}`, 'info');
        answering1206 = true;
        try {
          for (const c of to) {
            if (c.status.dead || c.status.removed) continue;
            for (const e of ev.effects) applyEffect(ctx, e, { actorId: owner.id, targetId: c.id, label: z.label, where: 'zone', attackKind: null, triggeringId: (ev.to === 'subject' ? other?.id : subject.id) ?? null });
          }
        } finally { answering1206 = false; }
      }
    }
  }
}

/** 0.8.365 (lane Z3): "When the zone ends, each creature within the zone takes 15 damage" — before the zone leaves the board.
 *  Not when the encounter itself ends. */
export function zoneEnded1206(ctx: Ctx, z: Zone, reason: string): void {
  if (reason === 'rest' || reason === 'encounterEnd') return;
  const owner = ctx.maybe(z.ownerId);
  if (!owner) return;
  for (const t of tablesOf(z)) {
    for (const ev of t.onEvent ?? []) {
      if (ev.when !== 'zoneEnds') continue;
      const to = ctx.living().filter(c => c.kind !== 'object' && zoneHolds(z, c) && zoneSideOf(ev.toWho ?? 'creature', owner, c));
      if (!to.length) continue;
      ctx.note(`${z.label}: ${ev.text}`, 'info');
      for (const c of to) for (const e of ev.effects) applyEffect(ctx, e, { actorId: owner.id, targetId: c.id, label: z.label, where: 'zone', attackKind: null });
    }
  }
}
