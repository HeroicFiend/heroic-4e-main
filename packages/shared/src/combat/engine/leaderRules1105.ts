/**
 * 0.8.351 — lane O-LEADERS: the runtime halves of packages/shared/src/combat/leaderGrammar1105.ts and of the D-LEADERS /
 * D-RUNS leftovers. Each function is called from one place in effects.ts / triggers.ts with a minimal edit.
 */
import type { Combatant, CombatantId, DamageSpec, Effect, TriggerDef } from '../types.js';
import type { Ctx } from './ctx.js';
import { adjacent, distanceBetween, flanks } from '../geometry.js';
import { has } from '../conditions.js';
import { conditionModifiers, seesCreature } from '../modifiers.js';

/** `DamageSpec.typeFromChoice` (Breaching Action, Elemental Breach): the dealer's chosen type, or untyped when the dealer
 *  never chose (said once in the log). Null when the spec does not name a choice — the caller's own resolution stands. */
export function choiceDamageTypes(ctx: Ctx, dealer: Combatant, spec: DamageSpec, label: string): string[] | null {
  if (!spec.typeFromChoice) return null;
  const t = dealer.featureChoices?.[spec.typeFromChoice];
  if (!t) { ctx.note(`${label}: no ${spec.typeFromChoice} damage type was chosen — the damage is untyped`, 'info'); return []; }
  return [t];
}

/** `Effect.featureChoice`: records the subject's choice for a feature. */
export function recordFeatureChoice(ctx: Ctx, subject: Combatant, key: string, value: string, label: string): void {
  subject.featureChoices = { ...(subject.featureChoices ?? {}), [key]: value };
  ctx.note(`${subject.name}: ${label} — ${value}`, 'info');
}

/** `TriggerFilter.damageTypeChoice`: the event's damage includes the type the owner chose for that feature. */
export function damageTypeChoiceHolds(owner: Combatant, filter: TriggerDef['filter'], damageTypes: readonly string[] | undefined): boolean {
  const key = filter?.damageTypeChoice;
  if (!key) return true;
  const chosen = owner.featureChoices?.[key];
  return !!chosen && (damageTypes ?? []).some(d => d.toLowerCase() === chosen);
}

/**
 * `choose.perTarget` (Instant Planning with Resourceful Presence: "You can grant a different bonus to each target"): one
 * branch pick per target of the power, in the power's target order. Returns the list of pinned picks to apply in its place,
 * or null when there is nothing to split (one target, or already pinned).
 */
export function splitPerTargetChoose(ctx: Ctx, e: Extract<Effect, { kind: 'choose' }>, targetIds: readonly CombatantId[] | null | undefined): Effect[] | null {
  if (!e.perTarget || e.pinTargetId || !e.options?.length) return null;
  const ids = [...new Set(targetIds ?? [])].filter(id => { const c = ctx.maybe(id); return !!c && !c.status.dead && !c.status.removed; });
  if (ids.length < 2) return null;
  return ids.map(id => {
    const name = ctx.maybe(id)?.name ?? id;
    return { ...e, perTarget: undefined, pinTargetId: id, options: e.options!.map(o => ({ label: `${name}: ${o.label}`, then: o.then })) } as Effect;
  });
}

/** The env a pinned pick's branch runs with: its `eachTarget` is the one pinned target. */
export function pinnedTargets(e: Extract<Effect, { kind: 'choose' }>): CombatantId[] | null {
  return e.pinTargetId ? [e.pinTargetId] : null;
}

/** `choose.consent` (Shared Healing's willing payer): the subject asked is the acting creature's own seat — it already
 *  said yes, so the first branch is taken without a second window. */
export function consentAlreadyGiven(e: Extract<Effect, { kind: 'choose' }>, decider: Combatant, actor: Combatant): boolean {
  return !!e.consent && decider.id === (actor.ownerId ?? actor.id);
}

/**
 * Fey Command ("the ally can teleport 1 square before or after the attack") when the ally's own seat cannot be asked (the
 * action point's use does not pause, a brain-run ally, an auto-reacting delve): the engine places it as the brain would
 * for the attack the point bought. A square beside the attack's target (any enemy when the target is not known) scores 2,
 * one that also flanks it with another ally 3; the ally teleports only to a square that scores higher than where it
 * stands (the nearest such square), else it stays (null). The compiled line stays NOTED (the square is the engine's).
 */
export function brainOwnTeleportCell(ctx: Ctx, mover: Combatant, candidates: readonly { x: number; y: number }[], focusId?: CombatantId | null): { x: number; y: number } | null {
  const enemies = ctx.living().filter(c => c.side !== mover.side && c.kind !== 'object' && !c.status.dead);
  const focus = focusId && enemies.some(e => e.id === focusId) ? enemies.filter(e => e.id === focusId) : enemies;
  const allies = ctx.living().filter(c => c.side === mover.side && c.id !== mover.id && c.kind !== 'object');
  const score = (cell: { x: number; y: number }): number => {
    const at = { ...mover, pos: { x: cell.x, y: cell.y, elev: mover.pos.elev } } as Combatant;
    const beside = focus.filter(e => adjacent(at, e));
    if (!beside.length) return 0;
    return beside.some(e => allies.some(a => adjacent(a, e) && flanks(at, a, e))) ? 3 : 2;
  };
  const here = score(mover.pos);
  let best: { cell: { x: number; y: number }; s: number; d: number } | null = null;
  for (const cell of candidates) {
    if (cell.x === mover.pos.x && cell.y === mover.pos.y) continue;
    const sc = score(cell);
    if (sc <= here) continue;
    const d = Math.max(Math.abs(cell.x - mover.pos.x), Math.abs(cell.y - mover.pos.y));
    if (!best || sc > best.s || (sc === best.s && (d < best.d || (d === best.d && (cell.y < best.cell.y || (cell.y === best.cell.y && cell.x < best.cell.x)))))) best = { cell, s: sc, d };
  }
  return best?.cell ?? null;
}

/**
 * Never Again ("You spend one or two healing surges … the target regains hit points equal to his or her surge value for each
 * healing surge you spent"): after the death is prevented with the first surge (`preventDeath`, leaderRules.ts — the card is
 * a no-action answer to the death and cannot wait), the guardian's seat is asked whether to spend the SECOND surge — a
 * `chooseEffect` window (one surge first: every automatic path, the brain and an auto-reacting delve keep one, as before).
 * The window does not hold the table up: the death is already answered. Also: the failed death saving throws the target
 * had counted are cleared — "the target does not die", and three failures standing would kill it again at its next save.
 */
export function neverAgainAfter(ctx: Ctx, guardian: Combatant, target: Combatant, cardName: string, applyFn: (ctx: Ctx, effects: Effect[], env: { actorId: CombatantId; targetId: CombatantId | null; label: string; powerName: string; where: 'effect' }) => unknown): void {
  if (target.status.deathFailures > 0) {
    ctx.note(`${target.name}'s ${target.status.deathFailures} failed death saving throw${target.status.deathFailures === 1 ? '' : 's'} are cleared — ${cardName}: the target does not die`, 'info');
    target.status.deathFailures = 0;
  }
  if (guardian.surges < 1) return;
  const second: Effect[] = [
    { kind: 'loseSurge', who: 'self' },
    { kind: 'heal', amount: target.surgeValue, who: 'target', allowUnconscious: true },
  ];
  applyFn(ctx, [{ kind: 'choose', who: 'self', then: [], options: [
    { label: 'One healing surge (spent)', then: [] },
    { label: `Spend a second healing surge: ${target.name} regains ${target.surgeValue} more hit points`, then: second },
  ] }], { actorId: guardian.id, targetId: target.id, label: cardName, powerName: cardName, where: 'effect' });
}

/**
 * Combat Leader: "You and each ally within 10 squares who can see and hear you gain a +2 power bonus to initiative." — the
 * ally's share (engine/turns.ts rollInitiative) reaches an ally within 10 squares of the leader that can see it (the one
 * sight test the engine reads, `seesCreature`: line of sight, not blinded, not hidden from or invisible to it) and can hear
 * it (not deafened). A leader that is unconscious or dying shares nothing. Taken when initiative is rolled.
 */
export function leaderShareReaches(ctx: Ctx, leader: Combatant, ally: Combatant): boolean {
  if (leader.status.dead || leader.status.dying || has(leader, 'unconscious')) return false;
  if (distanceBetween(ally, leader) > 10) return false;
  if (has(ally, 'deafened')) return false;
  return seesCreature(ctx.terrain(), ally, leader);
}

/**
 * Exposing Oath ("While a creature is your oath of enmity target, your attacks ignore any resist radiant or resist
 * necrotic the target has"): the resistance types an ATTACK by `sourceId` ignores on `target` — the attacker's standing
 * flags `designationIgnoresResist:<oath|quarry|curse>:<types>` whose designation is on the target. Empty otherwise.
 */
export function designationIgnoredResist(ctx: Ctx, target: Combatant, input: { sourceId?: CombatantId | null; fromAttack?: boolean }): Set<string> {
  const out = new Set<string>();
  if (!input.fromAttack || !input.sourceId) return out;
  const src = ctx.maybe(input.sourceId);
  if (!src) return out;
  for (const f of src.passives.features) {
    const m = /^designationIgnoresResist:(oath|quarry|curse):(.+)$/.exec(f);
    if (!m) continue;
    const d = target.designations;
    const on = m[1] === 'oath' ? d.oathOf === src.id : m[1] === 'quarry' ? d.quarryOf === src.id : d.cursedBy.includes(src.id);
    if (on) for (const t of m[2].split(',')) out.add(t);
  }
  return out;
}

/** Holy Ardor: the oath of enmity's two dice showed the same number (not 1) and the attack hits → a critical hit. */
export function holyArdorDoubles(actor: Combatant, oath: boolean, first: number, second: number): boolean {
  return oath && first === second && first !== 1 && actor.passives.features.includes('holyArdor');
}

/** The `ongoing` flag of a `takesDamage` payload: the packet is an ongoing tick (turns.ts labels it "ongoing <type>"). */
export function ongoingPacket(input: { label?: string }): { ongoing?: true } {
  return /^ongoing\b/i.test(input.label ?? '') ? { ongoing: true } : {};
}

// ── "At the start of each encounter" / "when you roll initiative" (the D-RUNS watch item: the startOfEncounter audit) ──

/** A passive trigger answering the initiative roll itself by rolling twice ("When you roll initiative, you can roll twice
 *  and use either result" — Preternatural Instinct, Centered Intuition): read where the initiative is rolled. */
export function rollsInitiativeTwice(c: Combatant): TriggerDef | null {
  return c.passives.triggers.find(t => t.when === 'startOfEncounter' && (t.then.effects ?? []).length > 0 && (t.then.effects ?? []).every(e => e.kind === 'rollTwice')) ?? null;
}

/** The initiative bonus a creature's TIMED modifiers give (a "when you roll initiative, you gain +5 to the initiative check"
 *  power lays one with an encounter clock). */
export function timedInitiative(c: Combatant): number {
  return conditionModifiers(c).filter(m => m.applies === 'initiative').reduce((n, m) => n + (typeof m.value === 'number' ? m.value : 0), 0);
}

/**
 * The start-of-encounter answers fire AFTER initiative is rolled (turns.ts beginCombat), so an answer that adds to the
 * initiative check ("Trigger: You roll initiative. Effect: You gain a +5 power bonus to the initiative check" — Dramatic
 * Entrance, Improvise Ambush, Rune of Meritorious Alacrity; Sense Threat's +2 to allies) had landed on a roll already made
 * and changed nothing. The difference each creature's timed initiative modifiers made across the firing is added to its
 * result, and the order is sorted again before the first turn. Returns true when an initiative changed.
 */
export function landInitiativeGrants(ctx: Ctx, ids: readonly CombatantId[], before: ReadonlyMap<CombatantId, number>): boolean {
  let changed = false;
  for (const id of ids) {
    const c = ctx.maybe(id);
    if (!c || ctx.s.initiative[id] == null) continue;
    const delta = timedInitiative(c) - (before.get(id) ?? 0);
    if (!delta) continue;
    ctx.s.initiative[id] += delta;
    ctx.note(`${c.name}'s initiative ${delta > 0 ? '+' : ''}${delta} from what answered the initiative roll — now ${ctx.s.initiative[id]}`, 'info');
    changed = true;
  }
  return changed;
}

/** The startOfEncounter audit (Krylanthi Cloak: "Trigger: You roll initiative. Effect: You lose a healing surge and are
 *  removed from play. At the start of your first turn, you appear … adjacent to an enemy"): an automatic answer at the
 *  start of an encounter that COSTS the owner something (a healing surge) while part of what the card does is not
 *  automated is not taken by itself — the hero lost a surge every fight and was never removed or placed. Said in the log;
 *  a seat that is asked still gets its window. */
export function skipCostlyPartialStart(ctx: Ctx, owner: Combatant, trigger: TriggerDef, power: { def: { notAutomated?: string[] } } | null, when: string): boolean {
  if (when !== 'startOfEncounter' || !power?.def.notAutomated?.length) return false;
  if (!(trigger.then.effects ?? []).some(e => e.kind === 'loseSurge')) return false;
  ctx.note(`${trigger.label}: not used automatically — it costs ${owner.name} a healing surge and part of what it does is not automated; use it by hand if you want it`, 'info');
  return true;
}
