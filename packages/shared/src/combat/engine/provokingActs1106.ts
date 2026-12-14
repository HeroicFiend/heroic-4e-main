/**
 * 0.8.353 (lane O-MOVE-HEADS — O-CONJ-C's provoke leftovers): who an act provokes from, beyond the conditions the moving
 * creature carries (engine/provokingActs.ts `actProvokedIds` calls `provokesAdmits1106` per condition and adds
 * `extraActProvokedIds`).
 *
 *  - "from an ally of your choice" (Viper's Strike; Ghesh's and Gharash Vren's): ONE ally of the condition's source that
 *    could take the opportunity attack as the act provokes. The source's seat picks it — a `chooseTarget` window
 *    (`allyOfChoiceWindow`, the Move command's shift parks on it; `recordProvokePick` keeps the answer on the condition) —
 *    and the brain, an auto seat, a lapse, or a walk that cannot park pick the ally standing nearest the creature (then by
 *    id). With one candidate there is nothing to pick.
 *  - "from adjacent blackstar prowlers" (`adjacentNamed`), "from you if you are adjacent to the target" (`adjacentOnly`).
 *  - "the first time it stands up" / "When the target stands up" (`once`): the condition ends as the act provokes.
 *  - Thug's Trick: a `holder: 'flanked'` condition sits on the TAKER — an enemy it flanks provokes from it when it shifts.
 *  - Realm of Battle: a zone with `shiftProvokes` — a creature its filter matches provokes when it shifts inside.
 *  - Fanatical Aura (`Passives.provokeTraits` 'shiftOutOfAura'): an enemy that started its turn adjacent to the cultist and
 *    shifts out of the aura provokes. Swarming Wretches ('standsAmong'): with two or more such creatures adjacent to it, a
 *    creature that stands up provokes from the creatures adjacent to it.
 *  - Disorienting Strike's teleport (`teleportProvokes1106`): the creature provokes from the square it leaves, before it goes
 *    (called at a teleport's departure, engine/actMoments.ts `teleportDepartureFails`).
 * "provokes opportunity attacks" with no "from" is every enemy that threatens the creature, as the rules' own provocations are.
 */
import type { Cell, Combatant, CombatantId, ConditionInstance, Decision, ProvokeAct } from '../types.js';
import type { Ctx } from './ctx.js';
import { adjacent, flanks, footprintCells, footprintDistance } from '../geometry.js';
import { canAct } from '../conditions.js';
import { endCondition, insideZone } from './effects.js';
import { opportunityAttackReason, provokeByAct } from './movement.js';

const keyOf = (c: Cell): string => `${c.x},${c.y}`;
const isSeat = (c: Combatant): boolean => c.controller.startsWith('player:') || c.controller === 'host';

/** Does this condition admit `taker` (the new `from` words, `adjacentOnly`)? null = not one of the 1106 shapes (the 1105
 *  `fromAdmits` decides). */
export function provokesAdmits1106(ctx: Ctx, inst: ConditionInstance, mover: Combatant, taker: Combatant): boolean | null {
  const pv = inst.data?.provokes;
  if (!pv) return null;
  if (pv.adjacentOnly && !adjacent(taker, mover)) return false;
  if (pv.from === 'adjacentNamed') return adjacent(taker, mover) && taker.name.toLowerCase().includes(pv.named ?? '\u0000');
  if (pv.from === 'allyOfChoice') return allyOfChoicePick(ctx, inst, mover) === taker.id;
  return null;
}

/** The allies of the condition's source that could take the opportunity attack now (the creature on its square). */
function allyCandidates(ctx: Ctx, inst: ConditionInstance, mover: Combatant): Combatant[] {
  const src = inst.sourceId ? ctx.maybe(inst.sourceId) : null;
  if (!src) return [];
  return ctx.living()
    .filter(c => c.id !== src.id && c.side === src.side && c.side !== mover.side && c.kind !== 'object'
      && opportunityAttackReason(ctx, c, mover, 'move', mover.pos) === null)
    .sort((a, b) => footprintDistance(a.pos, a.sizeCells, mover.pos, mover.sizeCells) - footprintDistance(b.pos, b.sizeCells, mover.pos, mover.sizeCells) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** The ally an `allyOfChoice` condition gives the opportunity attack to, at the creature's square — the seat's recorded pick,
 *  else the one candidate, else the nearest. */
function allyOfChoicePick(ctx: Ctx, inst: ConditionInstance, mover: Combatant): CombatantId | null {
  const pv = inst.data?.provokes;
  const cands = allyCandidates(ctx, inst, mover);
  if (!cands.length) return null;
  const at = keyOf(mover.pos);
  if (pv?.picked && pv.picked.at === at) return pv.picked.allyId && cands.some(c => c.id === pv.picked!.allyId) ? pv.picked.allyId : null;
  return cands[0].id;
}

/**
 * A seat's pick for "from an ally of your choice" as the creature shifts from `at`: a `chooseTarget` window for the source's
 * seat when two or more allies could take the attack and nothing was picked (or asked) at this square. The caller parks the
 * shift on it (movement.ts `walkSteps`); null = nothing to ask.
 */
export function allyOfChoiceWindow(ctx: Ctx, mover: Combatant, acts: readonly ProvokeAct[]): Decision | null {
  if (ctx.s.options.autoPlayerReactions) return null;
  const at = keyOf(mover.pos);
  for (const inst of mover.conditions) {
    const pv = inst.data?.provokes;
    if (inst.kind !== 'provokes' || pv?.from !== 'allyOfChoice' || pv.holder || !(pv.acts ?? []).some(a => acts.includes(a))) continue;
    if (pv.askedAt === at || pv.picked?.at === at) continue;
    const src = inst.sourceId ? ctx.maybe(inst.sourceId) : null;
    const decider = src?.ownerId ? (ctx.maybe(src.ownerId) ?? src) : src;
    if (!src || !decider || !isSeat(decider)) continue;
    const cands = allyCandidates(ctx, inst, mover);
    if (cands.length < 2) continue;
    pv.askedAt = at;
    const label = inst.sourceLabel ?? 'the card';
    const id = ctx.nextId('dc');
    const decision: Decision = {
      id, kind: 'chooseTarget', forId: decider.id,
      reason: `${label}: ${mover.name} shifts — choose the ally who makes the opportunity attack against it`,
      candidates: cands.map(c => c.id), defaultChoice: 'engine', provokePick: { moverId: mover.id, at },
      ...(ctx.s.options.reactionWindowMs ? { deadlineMs: ctx.s.options.reactionWindowMs } : {}),
    } as Decision;
    ctx.s.pendingDecisions.push(decision);
    ctx.emit({ type: 'DecisionOpened', decision });
    return decision;
  }
  return null;
}

/** The answer to an `allyOfChoiceWindow` (commands.ts `ChooseTarget`): kept on every such condition the creature carries
 *  from that seat's creatures, for the square it was asked at. */
export function recordProvokePick(ctx: Ctx, d: Extract<Decision, { kind: 'chooseTarget' }>, allyId: CombatantId | null): void {
  const pick = d.provokePick;
  const mover = pick ? ctx.maybe(pick.moverId) : null;
  if (!pick || !mover) return;
  for (const inst of mover.conditions) {
    const pv = inst.data?.provokes;
    if (inst.kind !== 'provokes' || pv?.from !== 'allyOfChoice' || pv.askedAt !== pick.at) continue;
    pv.picked = { allyId, at: pick.at };
  }
  const ally = allyId ? ctx.maybe(allyId) : null;
  if (ally) ctx.note(`${ctx.maybe(d.forId)?.name ?? d.forId} picks ${ally.name} for the opportunity attack against ${mover.name}`, 'info');
}

/** Living creatures on the other side from `mover` (the takers the rules' own provocations admit). */
const enemiesOf = (ctx: Ctx, mover: Combatant): Combatant[] => ctx.living().filter(c => c.side !== mover.side && c.kind !== 'object' && c.id !== mover.id);

/** The takers an act provokes from by what OTHER creatures, zones and traits say (not the mover's own conditions). `to` = the
 *  square a shift step goes into. */
export function extraActProvokedIds(ctx: Ctx, mover: Combatant, acts: readonly ProvokeAct[], to?: Cell | null): CombatantId[] {
  const out = new Set<CombatantId>();
  const foes = enemiesOf(ctx, mover);
  // Thug's Trick: "enemies you flank provoke opportunity attacks from you if they shift".
  for (const c of foes) {
    const held = c.conditions.some(x => x.kind === 'provokes' && x.data?.provokes?.holder === 'flanked' && (x.data.provokes.acts ?? []).some(a => acts.includes(a)));
    if (!held) continue;
    if (ctx.living().some(mate => mate.id !== c.id && mate.side === c.side && mate.kind !== 'object' && canAct(mate) && flanks(c, mate, mover))) out.add(c.id);
  }
  if (acts.includes('shift')) {
    // Realm of Battle's zone.
    const cells = new Set(footprintCells(mover.pos, mover.sizeCells).map(keyOf));
    for (const z of ctx.s.zones ?? []) {
      const f = z.effects.shiftProvokes;
      if (!f) continue;
      const owner = ctx.maybe(z.ownerId);
      if (!owner) continue;
      const matches = f === 'enemy' ? mover.side !== owner.side : f === 'ally' || f === 'allyOrSelf' ? mover.side === owner.side : f === 'creature';
      if (matches && insideZone(z, cells, mover)) for (const c of foes) out.add(c.id);
    }
    // Fanatical Aura: started its turn adjacent to the cultist, the shift leaves the aura.
    const start = mover.history.turnStartPos;
    if (to && start) {
      for (const c of foes) {
        for (const t of c.passives?.provokeTraits ?? []) {
          if (t.kind !== 'shiftOutOfAura') continue;
          const near = (sq: Cell): number => footprintDistance(sq, mover.sizeCells, c.pos, c.sizeCells);
          if (near(start) <= 1 && near(mover.pos) <= t.radius && near(to) > t.radius) for (const e of foes) out.add(e.id);
        }
      }
    }
  }
  if (acts.includes('standUp')) {
    // Swarming Wretches: two or more creatures with the trait adjacent → it provokes from the creatures adjacent to it.
    const traits = new Map<string, number>();
    for (const c of foes) for (const t of c.passives?.provokeTraits ?? []) {
      if (t.kind === 'standsAmong' && adjacent(c, mover)) traits.set(t.label, (traits.get(t.label) ?? 0) + 1);
    }
    for (const c of foes) for (const t of c.passives?.provokeTraits ?? []) {
      if (t.kind === 'standsAmong' && (traits.get(t.label) ?? 0) >= t.count) for (const e of foes) if (adjacent(e, mover)) out.add(e.id);
    }
  }
  return [...out];
}

/** "the first time it stands up" (`once`): the conditions that admitted a taker for this act end now. */
export function spendOnceProvokes(ctx: Ctx, mover: Combatant, acts: readonly ProvokeAct[]): void {
  const gone = mover.conditions.filter(x => x.kind === 'provokes' && x.data?.provokes?.once && (x.data.provokes.acts ?? []).some(a => acts.includes(a)));
  for (const g of gone) endCondition(ctx, mover, g.id, 'effect');
}

/** Disorienting Strike: "… provoke opportunity attacks from you when shifting or teleporting" — the creature's OWN teleport
 *  provokes from the square it leaves, before it goes. True = it dropped or was stopped (the teleport does not happen). */
export function teleportProvokes1106(ctx: Ctx, mover: Combatant, movedBy?: CombatantId | null): boolean {
  if (movedBy && movedBy !== mover.id) return false;
  if (!mover.conditions.some(x => x.kind === 'provokes' && (x.data?.provokes?.acts ?? []).includes('teleport'))) return false;
  const res = provokeByAct(ctx, mover, 'teleport');
  return !!res && (res.stopped || mover.status.dead || mover.hp <= 0);
}
