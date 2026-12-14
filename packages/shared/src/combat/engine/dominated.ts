/**
 * 0.8.317 (round 2) — the DOMINATOR's seat chooses the dominated creature's action.
 *
 * RC p.230 (glossary "Dominated"): "The creature can't take actions voluntarily. Instead, the dominator chooses a
 * single action for the creature to take on the creature's turn: a standard, a move, a minor, or a free action. The
 * only powers and other game features that the dominator can make the creature use are ones that can be used at
 * will, such as at-will powers. … In spite of this condition, the creature's allies remain its allies, and its
 * enemies remain its enemies. If the dominator tries to force the creature to throw itself into a pit or to move
 * into some other form of hindering terrain, the creature gets a saving throw to resist entering the terrain."
 *
 * Until now the ENGINE's brain picked (`dominatedStep`, brain.ts) whoever the dominator was — a druid's Charm Beast
 * made the charmed beast do whatever the monster brain liked. When the dominator is a SEAT (a player's creature whose
 * windows are asked: the table, or a delve whose reactions are not automatic) the creature's turn now opens a
 * `dominatedAction` window for that seat, listing the legal at-will choices the engine built and checked as the
 * creature's own commands, plus the squares a walk can end in. The seat's pick is taken as the creature's single
 * action and the rest of its turn is spent. The default (a timeout, "let the engine pick") leaves it to the brain, as
 * before; an engine or monster dominator never opens a window — the brain keeps choosing.
 *
 * Self-targeting: the dominator picks from the targets the creature ITSELF could legally pick. The engine's target
 * rule (`sideOk`, attack.ts) keeps the user out of a "one creature" line and lets an area it stands in include it, and
 * RC p.230 grants the dominator no exception, so a dominated creature cannot be made to attack itself with a melee or
 * ranged power. (The other reading — a basic attack at itself — is recorded as a decision in the lane report.)
 * Area attacks that need a placement (a close blast, an area burst) are not listed: the engine's own pick covers
 * them, and a close burst (no placement) is.
 *
 * Review round: the creature's movement conditions shape the lit squares (prone crawls, immobilized lights none,
 * slowed lights two squares); a pick the rules refuse is refused by `ChooseDominatedAction`'s own legality, before
 * anything is spent, and the window stays open; and every command the dominator makes the creature take carries
 * `byDominator`, the one mark that lets a command in a dominated creature's name through (commands.ts).
 */
import type { Cell, Combatant, Command, Decision, DominatedOption, DominatedRoute, Legality } from '../types.js';
import { Ctx } from './ctx.js';
import { canAct, has, movementState, whyCannotAct } from '../conditions.js';
import { footprintCells, keyOf } from '../geometry.js';
import { proposeCommand, executeCommand } from './commands.js';
import { chargePathTo, speedFor, walkRouteChoices } from './movement.js';
import { reachableWithin, trailCells } from './effects.js';
import { byCodePoint } from '../compare.js';

/** 0.8.317 (round 2, review): a command the DOMINATOR (its seat's pick, or the brain playing its part) makes the
 *  dominated creature take. The engine refuses any other command in a dominated creature's own name during a delve
 *  fight (commands.ts `dominatedSelfReason`) — the host's own seat dispatches locally and had still commanded its
 *  dominated hero while the brain played it. */
export function byDominator<T extends Command>(cmd: T): T {
  return { ...cmd, byDominator: true };
}

/** Was this command made by the dominator (see `byDominator`)? */
export function isByDominator(cmd: Command): boolean {
  return (cmd as { byDominator?: boolean }).byDominator === true;
}

/** How a dominated creature's walk goes: a prone creature crawls (standing up is a choice of its own).
 *  0.8.335 (PoFhzjkWTvezwzo9HnYV): the dominator may make it RUN instead (RC p.291: speed + 2, and it grants
 *  combat advantage until the start of its next turn — `movement.ts` lays the `running` condition) — a creature that
 *  must crawl cannot. */
function walkModeOf(c: Combatant, run = false): 'walk' | 'crawl' | 'run' {
  return movementState(c).mustCrawl ? 'crawl' : run ? 'run' : 'walk';
}

/** The living creature that dominates `c` (the newest dominated condition's source), or null. */
export function dominatorOf(ctx: Ctx, c: Combatant): Combatant | null {
  const inst = [...c.conditions].reverse().find(x => x.kind === 'dominated' && x.sourceId);
  const d = inst?.sourceId ? ctx.maybe(inst.sourceId) : null;
  return d && d.id !== c.id && !d.status.dead && !d.status.removed ? d : null;
}

/** Is the dominator a seat that is asked (the table, or a delve whose player reactions are not automatic)? */
function seatIsAsked(ctx: Ctx, d: Combatant): boolean {
  const seat = d.controller.startsWith('player:') || d.controller === 'host';
  return seat && (ctx.s.options.mode === 'table' || !ctx.s.options.autoPlayerReactions);
}

const MAX_OPTIONS = 16;

/** The dominator's legal choices for `c` right now, the creature's own allies' squares first. Review: every command a
 *  choice carries is the DOMINATOR's (`byDominator`), which is what lets the engine take it in the creature's name. */
export function dominatedOptions(ctx: Ctx, c: Combatant): DominatedOption[] {
  const attacks: Array<DominatedOption & { rank: number }> = [];
  const powers = c.powers.map(p => p.def).filter(p => p.kind === 'attack' && !!p.attack && (p.usage.kind === 'atWill' || !!p.basic));
  for (const p of powers) {
    if (p.targets.count === 'each') {
      if (p.area.kind !== 'closeBurst') continue;
      const cmd: Command = byDominator({ type: 'Attack', actorId: c.id, powerId: p.id });
      const leg = proposeCommand(ctx, cmd);
      if (leg.legal && (leg.preview?.legalTargets?.length ?? 0) > 0) attacks.push({ key: `atk:${p.id}`, label: `${p.name} (its burst)`, command: cmd, rank: 1 });
      continue;
    }
    const probe = proposeCommand(ctx, byDominator({ type: 'Attack', actorId: c.id, powerId: p.id, targetIds: [] }));
    for (const tid of probe.preview?.legalTargets ?? []) {
      if (tid === c.id) continue;
      const t = ctx.maybe(tid);
      if (!t) continue;
      const cmd: Command = byDominator({ type: 'Attack', actorId: c.id, powerId: p.id, targetIds: [tid] });
      if (!proposeCommand(ctx, cmd).legal) continue;
      const own = t.side === c.side;
      attacks.push({ key: `atk:${p.id}:${tid}`, label: `${p.name} → ${t.name}${own ? ' (its own side)' : ''}`, command: cmd, rank: own ? 0 : 2 });
    }
  }
  const charges: Array<DominatedOption & { rank: number }> = [];
  if (c.actions.standard > 0 && !has(c, 'prone')) {
    for (const t of ctx.living()) {
      if (t.id === c.id || t.kind === 'object') continue;
      const path = chargePathTo(ctx, c, t);
      if (!path) continue;
      const cmd: Command = byDominator({ type: 'Charge', actorId: c.id, targetId: t.id, path });
      if (!proposeCommand(ctx, cmd).legal) continue;
      charges.push({ key: `chg:${t.id}`, label: `Charge ${t.name}${t.side === c.side ? ' (its own side)' : ''}`, command: cmd, rank: t.side === c.side ? 0 : 2 });
    }
  }
  const ranked = [...attacks, ...charges].sort((a, b) => a.rank - b.rank || byCodePoint(a.label, b.label)).slice(0, MAX_OPTIONS - 3);
  const out: DominatedOption[] = ranked.map(({ key, label, command }) => ({ key, label, command }));
  if (has(c, 'prone')) {
    const stand: Command = byDominator({ type: 'StandUp', actorId: c.id });
    if (proposeCommand(ctx, stand).legal) out.push({ key: 'standUp', label: 'Stand up', command: stand });
  } else {
    const drop: Command = byDominator({ type: 'FallProne', actorId: c.id });
    if (proposeCommand(ctx, drop).legal) out.push({ key: 'prone', label: 'Drop prone', command: drop });
  }
  out.push({ key: 'none', label: 'Nothing — it stands where it is', command: null });
  return out;
}

/** The dominator's walk to `cell`: the path the reachability search gives, and where on it a hindering square begins
 *  (-1 when none). No dice here — the saving throw is rolled when the walk is taken (`dominatedWalk`). */
function walkPlan(ctx: Ctx, c: Combatant, cell: Cell, reachIn?: ReturnType<typeof reachableWithin>, chosen?: Cell[] | null, run = false): { path: Cell[]; hinderingAt: number } | null {
  if (!movementState(c).canMove) return null;
  const budget = speedFor(c, walkModeOf(c, run));
  if (budget <= 0) return null;
  const reach = reachIn ?? reachableWithin(ctx, c, budget);
  if (!reach.has(keyOf(cell))) return null;
  // 0.8.331: a route the dominator named (`moveRoutes`) is walked as named.
  const path = chosen?.length ? chosen.map(p => ({ x: p.x, y: p.y })) : [...trailCells(reach, c.pos, cell).slice(1), { x: cell.x, y: cell.y }];
  const hazard = new Set(ctx.s.battlefield.hazard);
  const pits = ctx.s.battlefield.fallDepth ?? {};
  const hindering = (p: Cell): boolean => footprintCells(p, c.sizeCells).some(f => hazard.has(keyOf(f)) || (pits[keyOf(f)] ?? 0) > 0);
  return { path, hinderingAt: path.findIndex(hindering) };
}

function walkCommand(c: Combatant, path: Cell[], acceptHazard: boolean, run = false): Command {
  return byDominator({ type: 'Move', actorId: c.id, path, mode: walkModeOf(c, run), ...(acceptHazard ? { acceptHazard: true } : {}) });
}

/** The squares a walk of the creature's can end in (the seat taps one; the walk takes the reachability path).
 *  Review: what holds the creature is respected — immobilized, restrained or grabbed it lights nothing; prone it
 *  CRAWLS (half its speed; standing up is a choice of its own); slowed, 2 squares — and only a square the engine would
 *  let it walk (or crawl) to is lit. A prone thrall had 117 squares lit; the tap was accepted, the walk refused, and
 *  its turn was gone. */
export function dominatedMoveCells(ctx: Ctx, c: Combatant, run = false): Cell[] {
  if (c.actions.standard <= 0 && c.actions.move <= 0) return [];
  if (!movementState(c).canMove) return [];
  // 0.8.335: a run's squares — none for a creature that must crawl (a run is no crawl), and a creature forbidden to run
  // lights none because each square's command is refused below.
  if (run && movementState(c).mustCrawl) return [];
  const budget = speedFor(c, walkModeOf(c, run));
  if (budget <= 0) return [];
  const reach = reachableWithin(ctx, c, budget);
  const own = new Set(footprintCells(c.pos, c.sizeCells).map(keyOf));
  return [...reach.values()].map(e => e.cell).filter(cell => {
    if (own.has(keyOf(cell))) return false;
    const plan = walkPlan(ctx, c, cell, reach, undefined, run);
    return !!plan && plan.path.length > 0 && proposeCommand(ctx, walkCommand(c, plan.path, plan.hinderingAt >= 0, run)).legal;
  }).sort((a, b) => a.y - b.y || a.x - b.x);
}

/** At the start of a dominated creature's turn: the dominator's seat is asked, when it is a seat that is asked. */
export function openDominatedWindow(ctx: Ctx, c: Combatant): void {
  if (!has(c, 'dominated') || whyCannotAct(c) || !canAct(c)) return;
  const dom = dominatorOf(ctx, c);
  if (!dom || !seatIsAsked(ctx, dom)) return;
  if (ctx.s.pendingDecisions.some(x => x.kind === 'dominatedAction' && x.dominatedId === c.id)) return;
  const moveCells = dominatedMoveCells(ctx, c);
  const moveRoutes = dominatedMoveRoutes(ctx, c, moveCells);
  // 0.8.335: the squares a RUN reaches (a superset of the walk's) — the dominator may want the two extra squares, or the
  // combat advantage the run grants against its thrall.
  const runCells = dominatedMoveCells(ctx, c, true);
  const decision: Decision = {
    id: ctx.nextId('dc'), kind: 'dominatedAction', forId: dom.id, dominatedId: c.id, dominatorId: dom.id,
    options: dominatedOptions(ctx, c), moveCells, defaultChoice: 'engine', ...(moveRoutes.length ? { moveRoutes } : {}),
    ...(runCells.length ? { runCells } : {}),
  };
  ctx.s.pendingDecisions.push(decision);
  ctx.emit({ type: 'DecisionOpened', decision });
}

/** The walk the dominator named, with RC's saving throw against a hindering square on the way. */
function dominatedWalk(ctx: Ctx, c: Combatant, cell: Cell, chosen?: Cell[] | null, run = false): Command | null {
  const plan = walkPlan(ctx, c, cell, undefined, chosen, run);
  if (!plan) return null;
  let path = plan.path;
  const at = plan.hinderingAt;
  let accept = false;
  if (at >= 0) {
    // "the creature gets a saving throw to resist entering the terrain"
    const natural = ctx.die(20);
    const total = natural + (c.saveBonus ?? 0);
    ctx.emit({ type: 'RollMade', kind: 'save', combatantId: c.id, expr: `1d20${c.saveBonus ? `+${c.saveBonus}` : ''}`, breakdown: [{ label: 'd20', value: natural, type: 'dice' }], natural, value: total, label: 'save vs being walked into hindering terrain', dice: [natural] });
    if (total >= 10) {
      ctx.note(`${c.name} resists — it stops short of the hindering square`, 'info');
      path = path.slice(0, at);
    } else {
      ctx.note(`${c.name} fails to resist and walks into the hindering square`, 'warn');
      accept = true;
    }
  }
  if (!path.length) return null;
  return walkCommand(c, path, accept, run);
}

/**
 * 0.8.317 (round 2, review): is the dominator's pick one the creature can take RIGHT NOW? Null when it is, else why not.
 * `ChooseDominatedAction`'s own legality asks this, so a pick the rules refuse (a walk for a creature that can only
 * crawl, a swing at a target that has since moved away) is refused before anything is spent, and the window stays open
 * for another pick. It used to be accepted, refused inside, and the creature's whole turn went with it.
 */
export function dominatedChoiceReason(ctx: Ctx, d: Extract<Decision, { kind: 'dominatedAction' }>, option: string, cell?: Cell | null, route?: number, run = false): string | null {
  const c = ctx.maybe(d.dominatedId);
  if (!c || c.status.dead || c.status.removed) return null;
  if (option === 'move') {
    // 0.8.335: a run ends in one of the run's squares; a walk in one of the walk's.
    const cells = run ? d.runCells ?? [] : d.moveCells;
    if (!cell || !cells.some(x => x.x === cell.x && x.y === cell.y)) return run ? 'name one of the squares a run reaches' : 'name one of the lit squares';
    const routes = routesFor(d, cell);
    if (route != null && !routes[route]) return 'not one of the routes to that square';
    const chosen = routes.length ? dominatedRoutePath(ctx, c, cell, routes[route ?? 0]) : null;
    if (routes.length && !chosen) return 'that route is not open now';
    const plan = walkPlan(ctx, c, cell, undefined, chosen, run);
    if (!plan || !plan.path.length) return `${c.name} cannot reach that square now`;
    const leg = proposeCommand(ctx, walkCommand(c, plan.path, plan.hinderingAt >= 0, run));
    return leg.legal ? null : leg.reasons[0] ?? (run ? 'that run is not legal now' : 'that walk is not legal now');
  }
  const picked = d.options.find(o => o.key === option);
  if (!picked) return 'not one of the choices';
  if (!picked.command) return null;
  const leg = proposeCommand(ctx, byDominator(picked.command));
  return leg.legal ? null : leg.reasons[0] ?? 'that is not legal now';
}

/** The seat's answer: the creature takes that one action, and the rest of its turn is spent. */
export function answerDominated(ctx: Ctx, d: Extract<Decision, { kind: 'dominatedAction' }>, option: string, cell?: Cell | null, route?: number, run = false): void {
  ctx.s.pendingDecisions = ctx.s.pendingDecisions.filter(x => x.id !== d.id);
  ctx.emit({ type: 'DecisionResolved', decisionId: d.id, kind: 'dominatedAction', choice: option === 'move' && cell ? `${run ? 'run' : 'move'} ${cell.x},${cell.y}` : option });
  const c = ctx.maybe(d.dominatedId);
  if (!c || c.status.dead || c.status.removed) return;
  const dom = ctx.maybe(d.dominatorId);
  const picked = option === 'move' ? null : d.options.find(o => o.key === option) ?? null;
  const routes = option === 'move' && cell ? routesFor(d, cell) : [];
  const way = routes[route ?? 0] ?? null;
  const cmd = option === 'move' && cell ? dominatedWalk(ctx, c, cell, way ? dominatedRoutePath(ctx, c, cell, way) : null, run) : picked?.command ? byDominator(picked.command) : null;
  // 0.8.335: a run is said as one — the creature grants combat advantage until its next turn for it.
  ctx.note(`${dom?.name ?? 'The dominator'} chooses for ${c.name}: ${option === 'move' && cell ? `${run ? 'run' : 'walk'} to ${cell.x},${cell.y}${routes.length > 1 && way ? ` (${dominatedRouteLabel(way, id => ctx.maybe(id)?.name ?? id).toLowerCase()})` : ''}${run ? ' — it grants combat advantage until the start of its next turn' : ''}` : picked?.label ?? 'nothing'}`, 'info');
  if (cmd) {
    const leg: Legality = proposeCommand(ctx, cmd);
    if (!leg.legal) {
      // Review: `ChooseDominatedAction`'s legality asked the same question a moment ago, so this is belt and braces —
      // but if it is ever reached the creature keeps its turn and the dominator is asked again.
      ctx.note(`${c.name} cannot do that now (${leg.reasons[0] ?? 'not legal'}) — ${dom?.name ?? 'the dominator'} chooses again`, 'warn');
      openDominatedWindow(ctx, c);
      return;
    }
    executeCommand(ctx, cmd, leg);
  }
  // RC p.230: a SINGLE action. Whatever else the creature had this turn is not its to take.
  const now = ctx.maybe(c.id);
  if (now && !now.status.dead) {
    now.actions.standard = 0; now.actions.move = 0; now.actions.minor = 0;
    if (!ctx.s.suspended) now.actions.moveInProgress = null;
  }
}

/**
 * 0.8.331 (lane sight-oa-1003; 5q7iSrscb83CUyYVhOXR #4): the routes the dominator may name for a walk to each
 * lit square whose routes provoke different creatures' opportunity attacks (`walkRouteChoices`) — RC p.230: the
 * dominator chooses the creature's action, and a walk's route is part of it, so it may walk the creature past the
 * dominator's allies on purpose. Fewest provoked first (the default when no route is named); at most four per square;
 * a square with a single route (or one whose routes all provoke the same creatures) is not listed.
 */
export function dominatedMoveRoutes(ctx: Ctx, c: Combatant, cells: Cell[]): Array<{ cell: Cell; routes: DominatedRoute[] }> {
  if (!cells.length) return [];
  const all = dominatedRouteChoices(ctx, c);
  const out: Array<{ cell: Cell; routes: DominatedRoute[] }> = [];
  for (const cell of cells) {
    const list = all.get(keyOf(cell)) ?? [];
    if (list.length < 2) continue;
    // 0.8.331 (fix-engine-1003, review #6): who each route walks past and its cost — not its squares (a speed-8 window
    // carried ~1,000 paths, 172 KB, in the state and in the logged `DecisionOpened`). The one named is rebuilt when it is
    // chosen (`dominatedRoutePath`).
    const routes = list.slice(0, 4).filter(r => proposeCommand(ctx, walkCommand(c, r.path, false)).legal).map(r => ({ provokes: [...r.provokes], cost: r.cost }));
    if (routes.length > 1) out.push({ cell: { x: cell.x, y: cell.y }, routes });
  }
  return out;
}

/** 0.8.331: the routes a `dominatedAction` window lists for `cell` (empty when it lists none). */
function routesFor(d: Extract<Decision, { kind: 'dominatedAction' }>, cell: Cell): DominatedRoute[] {
  return d.moveRoutes?.find(x => x.cell.x === cell.x && x.cell.y === cell.y)?.routes ?? [];
}

/** 0.8.331 (fix-engine-1003): the walk routes `walkRouteChoices` finds for a dominated creature, by end square. */
function dominatedRouteChoices(ctx: Ctx, c: Combatant): ReturnType<typeof walkRouteChoices> {
  const mode = walkModeOf(c);
  return walkRouteChoices(ctx, c, speedFor(c, mode), mode);
}

/** 0.8.331 (fix-engine-1003, review #6): the squares of the listed route `way` to `cell` — the route the same search
 *  finds now to that square that walks past the same creatures (`provokes`) at the same cost; a record that still carries
 *  the squares walks them. Null when no such route is open any more (the window refuses the pick and stays open). */
function dominatedRoutePath(ctx: Ctx, c: Combatant, cell: Cell, way: DominatedRoute): Cell[] | null {
  if (way.path?.length) return way.path;
  const same = (a: string[], b: string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
  const list = dominatedRouteChoices(ctx, c).get(keyOf(cell)) ?? [];
  const hit = list.slice(0, 4).find(r => same(r.provokes, way.provokes) && (way.cost == null || r.cost === way.cost));
  return hit ? hit.path.map(p => ({ x: p.x, y: p.y })) : null;
}

/** 0.8.331 (fix-engine-1003): a dominated walk's route named by who it walks past (the window's `DominatedRoute` carries
 *  only the ids; the seat's prompt words it the same way). */
export function dominatedRouteLabel(way: DominatedRoute, nameOf: (id: string) => string): string {
  if (way.label) return way.label;
  return way.provokes.length ? `Past ${way.provokes.map(nameOf).join(', ')} (provokes)` : 'Provokes no opportunity attack';
}
