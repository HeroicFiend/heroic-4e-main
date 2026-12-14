/**
 * 0.8.351 (lane O-CONJ-B — a user's psion; owed from 0.8.348 F-CONJ "Honest gaps" and 0.8.351 O-CONJ-A "still by hand"):
 * what a conjuration does once it stands. The compile side is `readers/conjurationBehaviours-1105.ts`; the fields are
 * `ConjurationBehaviours` (types.ts). Each rule is one function here, wired with a line where the engine already decides
 * the thing:
 *
 *  - SIGHT (`seesFrom`, Shaped Consciousness / Manifest Dream Form): the owner sees from the conjuration's square —
 *    contact with an unalerted room (`checkContact`), a hidden creature losing cover (`clearViewOf`), becoming hidden
 *    (`canBecomeHiddenFrom`). Placing or moving one re-runs contact. The seat's fog lights from it (seatVisibility.ts).
 *  - LOSS (`onDestroyed`, `attackable.hpFrom/defenseBonus/resistAll`): the spirit companion's "you take damage equal to 5 +
 *    one-half your level", Intellect Prism's daze, its surge-value hit points and +4 defenses, a keybearer's resist 20.
 *  - THE ROLL against a conjuration (`AttackConjuration`): combat advantage (judged against the owner standing in the
 *    conjuration's square, when it "uses your defenses") and cover between the attacker and that square.
 *  - THE GROUP (`groupId`): the conjurations one use made — one Sustain keeps them all, one move action moves each, the
 *    Tentacles' d6 sustain roll removes or adds one, the Seven Keys' benefits are taken once per use.
 *  - OPPORTUNITY ATTACKS THROUGH IT (`oaThrough`, Guardian Archons): the owner threatens from the guardian's square.
 *  - COVER (`coverFor`, Knights of Unyielding Valor, Spellplague Guardians): an enemy's attack on the owner's side that
 *    passes one is against cover.
 *  - EXPEND (`expend`, Call Forth the Seven Keys): a free action on the owner's turn, one benefit not yet taken.
 *  - A REQUIRED ORIGIN (`originFor.required`, the Tentacles' secondary power): that card is made only through one.
 */
import type { Cell, Combatant, Conjuration, ConjurationAttackable, Decision, Effect, EncounterState, PendingEffect, PowerDef, RollTerm } from '../types.js';
import type { Ctx } from './ctx.js';
import type { EffectEnv } from './effects.js';
import { applyEffects, endConjuration } from './effects.js';
import { checkContact } from './turns.js';
import { combatantsSee, coverFor, footprintCells, footprintDistance, keyOf, parseKey } from '../geometry.js';
import { combatAdvantage } from '../modifiers.js';
import { placementCells } from './conjurations.js';
import { askAddOne, askRemoveOne } from './conjurationPicks-1106.js';

const lc = (s: string | null | undefined): string => (s ?? '').trim().toLowerCase();

/** The owner as if it stood in the conjuration's one square (its first cell). */
function ghostAt(owner: Combatant, cell: Cell): Combatant {
  return { ...owner, pos: { ...owner.pos, x: cell.x, y: cell.y, elev: 0 }, sizeCells: 1, altitude: 0 };
}

// ── At the conjuring ──────────────────────────────────────────────────────

/** The O-CONJ-B fields a `conjure` effect hands its conjuration, and the owner's numbers an attackable one is made with
 *  ("hit points equal to your healing surge value"). Called by the `conjure` handler for each conjuration it makes. */
export function decorateConjuration(actor: Combatant, e: Extract<Effect, { kind: 'conjure' }>, cj: Conjuration, groupId: string | null): void {
  if (e.seesFrom) cj.seesFrom = true;
  // 0.8.353 (O-CONJ-D): Intellect Prism's "+3 bonus to Perception checks" while adjacent (engine/conjurationSenses-1106.ts).
  if (e.perceptionAdjacent) cj.perceptionAdjacent = e.perceptionAdjacent;
  if (e.flanks) cj.flanks = true;
  if (e.oaThrough) cj.oaThrough = true;
  if (e.coverFor) cj.coverFor = e.coverFor;
  if (e.onDestroyed?.length) cj.onDestroyed = e.onDestroyed;
  if (e.sustainRoll) cj.sustainRoll = { ...e.sustainRoll };
  if (e.expend) cj.expend = e.expend;
  if (groupId) cj.groupId = groupId;
  if (cj.attackable?.hpFrom === 'surgeValue') cj.attackable.hp = actor.surgeValue;
}

/** After a use conjured: one that sees for its owner looks around at once (contact with an unalerted room). */
export function afterConjured(ctx: Ctx, made: Conjuration[]): void {
  if (made.some(cj => cj.seesFrom) && ctx.s.phase !== 'ended') checkContact(ctx, null);
}

// ── Sight ─────────────────────────────────────────────────────────────────

/** The squares `c` also sees from: its own conjurations that see for it, as one-square stand-ins with its senses. */
export function conjurationEyes(state: Pick<EncounterState, 'conjurations'>, c: Combatant): Combatant[] {
  const out: Combatant[] = [];
  for (const cj of state.conjurations) {
    if (cj.ownerId !== c.id || !cj.seesFrom || !cj.cells.length) continue;
    out.push(ghostAt(c, parseKey(cj.cells[0])));
  }
  return out;
}

/** Line of sight from the creature or from any square it sees from. */
export function seesFromAnyEye(state: Pick<EncounterState, 'conjurations'>, t: Parameters<typeof combatantsSee>[0], viewer: Combatant, subject: Combatant): boolean {
  if (combatantsSee(t, viewer, subject)) return true;
  return conjurationEyes(state, viewer).some(eye => combatantsSee(t, eye, subject));
}

/** A conjuration that sees was moved: contact again. */
export function afterConjurationMoved(ctx: Ctx, cj: Conjuration): void {
  if (cj.seesFrom && ctx.s.phase !== 'ended') checkContact(ctx, null);
}

// ── Loss ──────────────────────────────────────────────────────────────────

/** An attack destroyed the conjuration: what its owner suffers ("you take damage equal to 5 + one-half your level",
 *  "you are dazed until the end of your next turn"). Called right after `endConjuration(…, 'destroyed')`. */
export function conjurationDestroyed(ctx: Ctx, cj: Conjuration): void {
  if (!cj.onDestroyed?.length) return;
  const owner = ctx.maybe(cj.ownerId);
  if (!owner || owner.status.dead || owner.status.removed) return;
  ctx.note(`${cj.label} is destroyed — ${owner.name} pays for it`, 'warn');
  applyEffects(ctx, cj.onDestroyed, { actorId: owner.id, targetId: owner.id, label: cj.label, where: 'effect' });
}

/** The defense an attack on the conjuration is judged against, with its own printed bonus ("+4 to all defenses"). */
export function conjurationDefenseBonus(at: Pick<ConjurationAttackable, 'defenseBonus'> | null | undefined): number {
  return at?.defenseBonus ?? 0;
}

/** Damage a blow deals after the conjuration's own resistance ("resist 20 to all damage"). */
export function conjurationDamageAfterResist(at: Pick<ConjurationAttackable, 'resistAll'> | null | undefined, amount: number): number {
  return Math.max(0, amount - (at?.resistAll ?? 0));
}

// ── The roll against a conjuration ───────────────────────────────────────

/**
 * Combat advantage and cover for an attack on a conjuration (the S7 roll had neither). The conjuration's square is the
 * target's space; combat advantage is judged against the OWNER standing there when the conjuration "uses your
 * defenses" (a conjuration is not a creature: flanking it gives nothing); cover is the terrain's between the attacker and
 * that square (a melee attack at an adjacent square is not judged for it, as for a creature).
 */
export function conjurationAttackTerms(ctx: Ctx, attacker: Combatant, cj: Conjuration, power: PowerDef): RollTerm[] {
  const terms: RollTerm[] = [];
  if (!cj.cells.length) return terms;
  const cell = parseKey(cj.cells[0]);
  const owner = ctx.maybe(cj.ownerId);
  const t = ctx.terrain();
  const kind = power.attack?.kind ?? (power.area.kind === 'melee' ? 'melee' : 'ranged');
  if (owner && cj.attackable?.defenses === 'owner') {
    const ghost = ghostAt(owner, cell);
    const ca = combatAdvantage({ state: ctx.s, terrain: t, attacker, target: ghost, power, attackKind: kind, weapon: attacker.weapon ?? null, charging: false, isOpportunityAttack: false });
    const reasons = ca.reasons.filter(r => !/^flanking\b/.test(r) && !/^Distant Advantage\b/.test(r));
    if (ca.ca && reasons.length) terms.push({ label: `combat advantage (${reasons[0]})`, value: 2, type: 'situational' });
  }
  const target = owner ? ghostAt(owner, cell) : ({ ...attacker, id: `__cj__${cj.id}`, pos: { ...attacker.pos, x: cell.x, y: cell.y, elev: 0 }, sizeCells: 1, altitude: 0 } as Combatant);
  const adjacentMelee = kind === 'melee' && footprintDistance(attacker.pos, attacker.sizeCells, cell, 1) <= 1;
  let cover: 'none' | 'cover' | 'superior' = 'none';
  const k = keyOf(cell);
  if (t.superiorCover.has(k)) cover = 'superior';
  else if (t.cover.has(k)) cover = 'cover';
  if (!adjacentMelee && cover === 'none') {
    const geo = coverFor(t, attacker, target);
    if (geo === 'cover' || geo === 'superior') cover = geo;
  }
  if (cover === 'cover') terms.push({ label: 'cover', value: -2, type: 'situational' });
  if (cover === 'superior') terms.push({ label: 'superior cover', value: -5, type: 'situational' });
  return terms;
}

// ── Cover from conjurations ──────────────────────────────────────────────

/** Does a conjuration that "grants cover to you and your allies" stand between this attack and its target? `from` is
 *  where the attack is traced from (the attacker, or an area burst's origin). */
export function conjurationCoverFor(ctx: Ctx, attacker: Combatant, from: Combatant, target: Combatant): boolean {
  const blockers = new Set<string>();
  for (const cj of ctx.s.conjurations) {
    if (cj.coverFor !== 'allies') continue;
    const owner = ctx.maybe(cj.ownerId);
    if (!owner || owner.side !== target.side || owner.side === attacker.side) continue;
    for (const k of cj.cells) blockers.add(k);
  }
  if (!blockers.size) return false;
  for (const f of footprintCells(target.pos, target.sizeCells)) blockers.delete(keyOf(f));
  if (!blockers.size) return false;
  return coverFor(ctx.terrain(), from, target, blockers) !== 'none';
}

// ── Opportunity attacks through a conjuration ────────────────────────────

/** The squares `taker` makes opportunity attacks from besides its own ("as if you occupied its square"). */
export function oaThroughCells(state: Pick<EncounterState, 'conjurations'>, taker: Combatant): Cell[] {
  return state.conjurations.filter(cj => cj.ownerId === taker.id && cj.oaThrough && cj.cells.length).map(cj => parseKey(cj.cells[0]));
}

/** The taker standing in that square for the opportunity attack's geometry. */
export function takerAt(taker: Combatant, cell: Cell): Combatant {
  return ghostAt(taker, cell);
}

// ── The group ────────────────────────────────────────────────────────────

/** The conjurations of one use (itself first), or itself alone. */
export function conjurationGroup(state: Pick<EncounterState, 'conjurations'>, cj: Conjuration): Conjuration[] {
  if (!cj.groupId) return [cj];
  return [cj, ...state.conjurations.filter(x => x.id !== cj.id && x.groupId === cj.groupId)];
}

/** One Sustain keeps every conjuration of the use ("Sustain Minor: The guardians persist"), then the card's sustain roll
 *  ("Roll a d6. On a 1, remove one tentacle. On a 6, add one tentacle …"). Called after the sustained one is marked. */
export function sustainConjurationGroup(ctx: Ctx, owner: Combatant, cj: Conjuration): void {
  const group = conjurationGroup(ctx.s, cj);
  for (const x of group) if (x !== cj && x.duration.kind === 'sustain') x.duration.lastSustainedRound = ctx.s.round;
  const roll = cj.sustainRoll;
  if (!roll) return;
  const n = ctx.die(roll.die);
  ctx.emit({ type: 'RollMade', kind: 'other', combatantId: owner.id, expr: `1d${roll.die}`, breakdown: [{ label: `d${roll.die}`, value: n, type: 'dice' }], natural: n, value: n, label: `${cj.label}: sustain roll`, dice: [n] });
  if (roll.removeOn.includes(n)) {
    // 0.8.353 (O-CONJ-D): a seat picks which one goes (the common brief's rule: the seat's pick, never the engine's).
    if (group.length > 1 && askRemoveOne(ctx, owner, cj, group, n)) return;
    const last = group[group.length - 1];
    ctx.note(`${cj.label}: rolled ${n} — one is removed (${last.label})`, 'info');
    endConjuration(ctx, last, 'removed');
  } else if (roll.addOn.includes(n)) {
    addToGroup(ctx, owner, cj, roll.addRange, n);
  } else {
    ctx.note(`${cj.label}: rolled ${n} — nothing is added or removed`, 'info');
  }
}

/** "add one tentacle to an unoccupied square within 10 squares of you": the engine picks the open square nearest an enemy
 *  of the owner (the one the tentacle's aura reaches soonest), among the squares a placement could take. */
function addToGroup(ctx: Ctx, owner: Combatant, like: Conjuration, range: number, rolled?: number): void {
  const squares = groupAddSquares(ctx, owner, range);
  if (!squares.length) { ctx.note(`${like.label}: no open square within ${range} for another`, 'info'); return; }
  // 0.8.353 (O-CONJ-D): a seat picks the square (nearest an enemy first); the engine takes the first.
  if (askAddOne(ctx, owner, like, squares, rolled)) return;
  addConjurationAt(ctx, owner, like, squares[0]);
}

/** The open squares within `range` of the owner another of the group may stand in, nearest an enemy of the owner first. */
export function groupAddSquares(ctx: Ctx, owner: Combatant, range: number): Cell[] {
  const occupied = new Set<string>();
  for (const c of ctx.living()) if (c.kind !== 'object') for (const f of footprintCells(c.pos, c.sizeCells)) occupied.add(keyOf(f));
  for (const x of ctx.s.conjurations) for (const k of x.cells) occupied.add(k);
  const squares = placementCells(ctx.terrain(), { id: owner.id, pos: owner.pos, sizeCells: owner.sizeCells, altitude: owner.altitude ?? 0 }, range, occupied, ctx.s.battlefield.elevation);
  const enemies = ctx.living().filter(c => c.side !== owner.side && c.kind !== 'object');
  const score = (s: Cell): number => enemies.length ? Math.min(...enemies.map(e => footprintDistance(e.pos, e.sizeCells, s, 1))) : 0;
  return [...squares].sort((a, b) => score(a) - score(b) || a.y - b.y || a.x - b.x);
}

/** One more of the group, standing at `best`. */
export function addConjurationAt(ctx: Ctx, owner: Combatant, like: Conjuration, best: Cell): void {
  const id = ctx.nextId('cj');
  const base = like.label.replace(/\s+\d+$/, '');
  const count = 1 + ctx.s.conjurations.filter(x => x.groupId && x.groupId === like.groupId).length;
  const cj: Conjuration = {
    ...JSON.parse(JSON.stringify(like)) as Conjuration,
    id, label: `${base} ${count}`, cells: [keyOf(best)], createdRound: ctx.s.round, movedFreeRound: null,
    groupId: like.groupId ?? like.id,
  };
  if (!like.groupId) like.groupId = like.id;
  ctx.s.conjurations.push(cj);
  if (cj.blocks) ctx.invalidateTerrain();
  ctx.note(`${like.label}: rolled high — another stands at ${best.x},${best.y}`, 'info');
  ctx.emit({ type: 'Conjured', ownerId: owner.id, conjurationId: id, label: cj.label, cells: [...cj.cells] });
}

/** What moving this conjuration costs now: its own rule, or nothing when the move action paid this turn moved the group
 *  ("You move each guardian up to 3 squares" — one move action, each guardian once). */
export function conjurationMoveCost(ctx: Ctx, owner: Combatant, cj: Conjuration): 'move' | 'free' | 'minor' {
  const mv = cj.move!;
  const rides = mv.cost === 'withMove' && owner.history.movedThisTurn && cj.movedFreeRound !== ctx.s.round;
  const groupPaid = !!cj.groupId && cj.groupMovedRound === ctx.s.round && cj.movedFreeRound !== ctx.s.round;
  return mv.cost === 'free' || rides || groupPaid ? 'free' : mv.cost === 'minor' ? 'minor' : 'move';
}

/** After the move: the free ride is spent for this one; a paid move action moves the rest of the group free this turn. */
export function conjurationMovePaid(ctx: Ctx, cj: Conjuration, cost: 'move' | 'free' | 'minor'): void {
  if (cost === 'free') { cj.movedFreeRound = ctx.s.round; return; }
  if (cost === 'move' && cj.groupId) {
    for (const x of conjurationGroup(ctx.s, cj)) x.groupMovedRound = ctx.s.round;
    cj.movedFreeRound = ctx.s.round;
  }
}

// ── Expend (the Seven Keys) ──────────────────────────────────────────────

/** The benefits not yet taken from this use's group. */
export function benefitsLeft(cj: Conjuration): number[] {
  const taken = new Set(cj.expendedBenefits ?? []);
  return (cj.expend?.benefits ?? []).map((_, i) => i).filter(i => !taken.has(i));
}

/** Why `owner` cannot expend `cj` now (besides the turn and the free action, which the command's legality checks). */
export function expendReasons(owner: Combatant, cj: Conjuration | undefined): string[] {
  if (!cj || cj.ownerId !== owner.id) return ['no such conjuration of yours'];
  if (!cj.expend) return [`${cj.label} cannot be expended`];
  if (!benefitsLeft(cj).length) return [`every benefit of ${cj.label.replace(/\s+\d+$/, '')} has been taken`];
  return [];
}

function isSeat(c: Combatant): boolean {
  return c.controller.startsWith('player:') || c.controller === 'host';
}

/** Expend it: it is gone, and the owner gains one benefit not yet taken — a seat is asked which; anyone else takes the
 *  first left. */
export function expendConjuration(ctx: Ctx, owner: Combatant, cj: Conjuration, named?: number): void {
  const cell = cj.cells.length ? parseKey(cj.cells[0]) : { x: owner.pos.x, y: owner.pos.y };
  // 0.8.353 (O-CONJ-D): a named benefit (the hero bot's) is taken without asking.
  const left = named != null && benefitsLeft(cj).includes(named) ? [named] : benefitsLeft(cj);
  const benefits = cj.expend!.benefits;
  const groupId = cj.groupId ?? cj.id;
  endConjuration(ctx, cj, 'expended');
  const branch = (i: number): Effect => ({ kind: 'conjurationBenefit', groupId, index: i, at: { x: cell.x, y: cell.y }, label: benefits[i].label, then: benefits[i].effects });
  if (isSeat(owner) && !ctx.s.options.autoPlayerReactions && left.length > 1) {
    const options = left.map(i => ({ label: benefits[i].label, then: [branch(i)] }));
    const choose: Effect = { kind: 'choose', who: 'self', then: [], options };
    const id = ctx.nextId('dc');
    const pending: PendingEffect = { effect: choose, actorId: owner.id, targetId: owner.id, powerId: cj.sourcePowerId ?? '', powerName: cj.label, label: cj.label, where: 'effect', pausable: true };
    const decision: Decision = {
      id, kind: 'chooseEffect', forId: owner.id,
      reason: `${cj.label} is expended — which benefit?`,
      options: options.map((o, i) => ({ key: String(i), label: o.label })),
      ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}), defaultChoice: 'first', pending,
    };
    ctx.s.pendingDecisions.push(decision);
    ctx.emit({ type: 'DecisionOpened', decision });
    return;
  }
  applyEffects(ctx, [branch(left[0])], { actorId: owner.id, targetId: owner.id, label: cj.label, where: 'effect' });
}

/** The `conjurationBenefit` effect: the benefit is taken for this use (every keybearer left knows it), then applied with
 *  "within N squares of the keybearer" measured from the square it stood in. */
export function applyConjurationBenefit(ctx: Ctx, e: Extract<Effect, { kind: 'conjurationBenefit' }>, env: EffectEnv): ReturnType<typeof applyEffects> {
  for (const x of ctx.s.conjurations) if ((x.groupId ?? x.id) === e.groupId && !(x.expendedBenefits ?? []).includes(e.index)) (x.expendedBenefits ??= []).push(e.index);
  const actor = ctx.maybe(env.actorId);
  ctx.note(`${actor?.name ?? 'Someone'} gains: ${e.label ?? `benefit ${e.index + 1}`}`, 'good');
  if (!e.then.length) {
    ctx.emit({ type: 'NotAutomated', combatantId: env.actorId, text: `${e.label ?? 'that benefit'} — by hand`, where: 'effect' });
    return null;
  }
  return applyEffects(ctx, e.then, { ...env, ...(e.at ? { anchorCell: e.at } : {}) });
}

// ── A card made only through a conjuration ───────────────────────────────

/** "While a tentacle persists, you can use the secondary power through it": the card is refused from the owner's own
 *  square while the rule names it (`originFor.required`). Null when the use is made through one, or no rule names it. */
export function requiredOriginReason(state: Pick<EncounterState, 'conjurations'>, actor: Combatant, power: PowerDef, fromConjurationId: string | undefined): string | null {
  if (fromConjurationId) return null;
  const rule = state.conjurations.find(cj => cj.ownerId === actor.id && cj.originFor?.required && cj.originFor.powerName && lc(cj.originFor.powerName) === lc(power.name));
  return rule ? `${power.name} is made through a ${rule.originFor!.label} — pick one` : null;
}

/** For the view: does every conjuration the card may be made from say it must be? */
export function originRequiredFor(state: Pick<EncounterState, 'conjurations'>, ownerId: string, power: PowerDef): boolean {
  return state.conjurations.some(cj => cj.ownerId === ownerId && cj.originFor?.required && !!cj.originFor.powerName && lc(cj.originFor.powerName) === lc(power.name));
}
