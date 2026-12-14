/**
 * pass69 gap hunt — PART B: a seeded multi-hero fuzz with engine invariants
 * and replay determinism.
 *
 * The four compiled heroes (gap-team-party.ts) fight the delve generator's own
 * level-1 room-1 garrison (`delveSlotPlans` + `quickMonsterSetup`, the offline
 * path `buildSyntheticDelve` and `net-delve-gen.mjs` take). Every actor —
 * heroes and monsters alike — plays by picking a RANDOM LEGAL command from the
 * engine's own legality API (`propose`), and every pending decision is answered
 * with a random legal option.
 *
 * After every command the invariants below must hold. The seeds are fixed, so
 * a violation is reproducible from the (seed, step) the report names.
 *
 * This module is the machinery; `gap-fuzz-party.test.ts` holds the assertions
 * (and a profiling script can import `runEncounter` without starting a runner).
 */
import {
  createEncounter, execute, propose, seededRng, playbackRng,
  type Cell, type Command, type Combatant, type EncounterEvent, type EncounterSetup, type EncounterState,
} from '../../src/combat/index.js';
import { replay } from '../../src/combat/replay.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { delveSlotPlans } from '../../src/proving/delveLayout.js';
import { quickMonsterSetup, type QuickRole } from '../../src/proving/monsterKits.js';
import { arena } from './harness.js';
import { hero } from './gap-team-party.js';

// ── Encounter under fuzz ─────────────────────────────────────────────────

const HERO_SEATS = ['fighter', 'cleric', 'rogue', 'wizard'] as const;
const HERO_SPOTS: Cell[] = [{ x: 4, y: 6 }, { x: 3, y: 6 }, { x: 4, y: 7 }, { x: 3, y: 7 }];
// Close enough that a first move reaches melee — a delve room, not a duelling
// field; contact in round 1 is what puts marks, flanks and OAs under the fuzz.
const MONSTER_SPOTS: Cell[] = [
  { x: 8, y: 5 }, { x: 9, y: 6 }, { x: 8, y: 7 }, { x: 9, y: 8 },
  { x: 10, y: 5 }, { x: 10, y: 7 }, { x: 7, y: 5 }, { x: 7, y: 8 },
];
const QUICK_ROLES: QuickRole[] = ['brute', 'soldier', 'skirmisher', 'artillery', 'lurker', 'controller'];

/** Room 1 of a seeded level-1 adventurer delve for a party of four, seated in
 *  an arena so the fuzz spends its budget on the fight, not on walking. */
export function fuzzSetup(seed: number): EncounterSetup {
  const rng = mulberry32(seed >>> 0);
  const slots = delveSlotPlans({ seed, level: 1, partySize: 4, tier: 'adventurer' })[0];
  const monsters = [];
  let n = 0;
  for (const slot of slots) {
    for (let i = 0; i < slot.count && n < MONSTER_SPOTS.length; i++) {
      const level = slot.levelMin + Math.floor(rng() * (slot.levelMax - slot.levelMin + 1));
      const role = QUICK_ROLES[Math.floor(rng() * QUICK_ROLES.length)];
      monsters.push(quickMonsterSetup(level, role, slot.groupRole, {
        id: `m${n + 1}`, pos: { ...MONSTER_SPOTS[n], elev: 0 }, controller: 'brain', alerted: true,
      }));
      n += 1;
    }
  }
  const party = HERO_SEATS.map((seat, i) => hero(seat, {
    pos: { ...HERO_SPOTS[i], elev: 0 },
    initiativeBonus: 20 - i * 3,
    controller: i < 2 ? (`player:p${i + 1}` as const) : 'host',
  }));
  return {
    seed,
    battlefield: arena(16, 14, { difficult: ['6,6', '6,7'], cover: ['9,5'] }),
    combatants: [...party, ...monsters],
    objects: [],
    // Half the sweep runs the Proving Grounds shape (delve, reactions taken for
    // the seat); half runs the VTT table shape, where the seat is ASKED —
    // rider choices, reaction windows, save prompts and knockout calls all
    // become decisions the fuzz has to answer as the right owner.
    options: seed % 2 === 0
      ? {
        mode: 'delve', exploration: false,
        autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false },
        knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true,
      }
      : {
        mode: 'table', exploration: false,
        autoRolls: { saves: false, deathSaves: true, recharge: true, initiative: false },
        knockOutPolicy: 'ask', reactionWindowMs: 0, autoPlayerReactions: false,
      },
  };
}

// ── Candidate commands (the legality API is `propose`) ───────────────────

function livingIds(s: EncounterState): string[] {
  return Object.values(s.combatants).filter(c => !c.status.dead && !c.status.removed && c.kind !== 'object').map(c => c.id);
}

function stepsFrom(pos: { x: number; y: number }, n: number, rng: () => number): Cell[] {
  const path: Cell[] = [];
  let { x, y } = pos;
  for (let i = 0; i < n; i++) {
    x += Math.floor(rng() * 3) - 1;
    y += Math.floor(rng() * 3) - 1;
    path.push({ x, y });
  }
  return path;
}

/** Every command shape a seat's bar can send for this actor, sampled. */
function candidates(s: EncounterState, actorId: string, rng: () => number): Command[] {
  const c = s.combatants[actorId];
  if (!c) return [];
  const others = livingIds(s).filter(id => id !== actorId);
  const out: Command[] = [{ type: 'EndTurn', actorId }];
  for (let i = 0; i < 3; i++) {
    out.push({ type: 'Move', actorId, path: stepsFrom(c.pos, 1 + Math.floor(rng() * Math.max(1, c.speed)), rng), mode: 'walk' });
  }
  out.push({ type: 'Move', actorId, path: stepsFrom(c.pos, 1, rng), mode: 'shift' });
  // Disengaging: a real seat walks out of a melee, and that is the command that
  // provokes. Without it a random walk almost never leaves an adjacent enemy.
  const foe = Object.values(s.combatants).find(x => x.side !== c.side && !x.status.dead && !x.status.removed
    && Math.max(Math.abs(x.pos.x - c.pos.x), Math.abs(x.pos.y - c.pos.y)) <= 1);
  if (foe) {
    const dx = Math.sign(c.pos.x - foe.pos.x) || 1, dy = Math.sign(c.pos.y - foe.pos.y) || 1;
    const away: Cell[] = [];
    for (let i = 1; i <= Math.min(3, Math.max(1, c.speed)); i++) away.push({ x: c.pos.x + dx * i, y: c.pos.y + dy * i });
    out.push({ type: 'Move', actorId, path: away, mode: 'walk' });
    out.push({ type: 'Move', actorId, path: [away[0]], mode: 'shift' });
  }
  out.push({ type: 'StandUp', actorId }, { type: 'FallProne', actorId }, { type: 'TotalDefense', actorId },
    { type: 'SecondWind', actorId }, { type: 'Delay', actorId }, { type: 'SpendActionPoint', actorId },
    { type: 'Hide', actorId }, { type: 'EscapeGrab', actorId, skill: rng() < 0.5 ? 'acrobatics' : 'athletics' });
  // A bare RollSave is legal whenever anything of the actor's saves, so it is
  // only offered when there IS something — otherwise it swamps the sample.
  if (c.conditions.some(x => x.duration.kind === 'saveEnds')) out.push({ type: 'RollSave', actorId });
  // Powers: one shot per card, aimed at a random creature (or a random origin
  // for an area). Proposing every power x every target each step is the
  // dominant cost, and a sample of the same space finds the same refusals.
  const pick = (): string => others[Math.floor(rng() * others.length)];
  for (const p of c.powers) {
    const type = p.def.kind === 'attack' ? 'Attack' as const : 'UsePower' as const;
    const kind = p.def.area.kind;
    if (kind === 'closeBlast' || kind === 'areaBurst' || kind === 'closeBurst' || kind === 'wall') {
      const near = others.length ? s.combatants[pick()].pos : c.pos;
      const origin = { x: near.x + Math.floor(rng() * 3) - 1, y: near.y + Math.floor(rng() * 3) - 1 };
      out.push({ type, actorId, powerId: p.def.id, origin, ...(others.length ? { targetIds: [pick()] } : {}) });
      continue;
    }
    if (p.def.targets.count === 'two' && others.length > 1 && rng() < 0.5) {
      out.push({ type, actorId, powerId: p.def.id, targetIds: [others[0], others[1]] });
      continue;
    }
    out.push({ type, actorId, powerId: p.def.id, targetIds: others.length ? [pick()] : [] });
  }
  for (const id of others.slice(0, 3)) {
    out.push({ type: 'Charge', actorId, targetId: id, path: stepsFrom(c.pos, 2 + Math.floor(rng() * 3), rng) });
    out.push({ type: 'BullRush', actorId, targetId: id });
    out.push({ type: 'Grab', actorId, targetId: id });
    out.push({ type: 'AidAnother', actorId, allyId: id, mode: rng() < 0.5 ? 'attack' : 'defense' });
    out.push({ type: 'Stabilize', actorId, targetId: id });
  }
  for (const cond of c.conditions) out.push({ type: 'EndEffect', actorId, effectId: cond.id });
  for (const cj of s.conjurations.filter(z => z.ownerId === actorId)) {
    out.push({ type: 'MoveConjuration', actorId, conjurationId: cj.id, to: { x: cj.cells[0] ? Number(cj.cells[0].split(',')[0]) + 1 : c.pos.x, y: cj.cells[0] ? Number(cj.cells[0].split(',')[1]) : c.pos.y } });
    out.push({ type: 'EndEffect', actorId, effectId: cj.id });
  }
  return out;
}

/** Every legal answer to one pending decision. */
function decisionAnswers(s: EncounterState, d: EncounterState['pendingDecisions'][number]): Command[] {
  const actorId = d.forId;
  const out: Command[] = [{ type: 'ResolveDecision', actorId, decisionId: d.id, choice: 'default' }];
  switch (d.kind) {
    case 'reaction': case 'attackRoll': case 'attackHit':
      out.push({ type: 'DeclineReaction', actorId, decisionId: d.id });
      for (const o of d.options) out.push({ type: 'React', actorId, decisionId: d.id, powerId: o.powerId });
      for (const o of d.options) out.push({ type: 'Interrupt', actorId, decisionId: d.id, powerId: o.powerId });
      break;
    case 'opportunityAttack':
      out.push({ type: 'TakeOA', actorId, decisionId: d.id }, { type: 'DeclineOA', actorId, decisionId: d.id });
      break;
    case 'forcedMoveDestination':
      for (const cell of d.candidates) out.push({ type: 'ChooseForcedMoveDestination', actorId, decisionId: d.id, cell });
      break;
    case 'moveDestination':
      for (const cell of d.candidates) out.push({ type: 'ChooseMoveDestination', actorId, decisionId: d.id, cell });
      if (d.canDefer) out.push({ type: 'ChooseMoveDestination', actorId, decisionId: d.id, defer: true });
      break;
    case 'knockOut':
      out.push({ type: 'KnockOut', actorId, decisionId: d.id, choice: 'kill' }, { type: 'KnockOut', actorId, decisionId: d.id, choice: 'unconscious' });
      break;
    case 'chooseTarget':
      for (const targetId of d.candidates) out.push({ type: 'ChooseTarget', actorId, decisionId: d.id, targetId });
      break;
    case 'savePrompt':
      out.push({ type: 'RollSave', actorId, decisionId: d.id });
      for (const cand of d.candidates ?? []) out.push({ type: 'RollSave', actorId, decisionId: d.id, effectId: cand.effectId });
      break;
    default: break;
  }
  return out;
}

// ── Invariants ───────────────────────────────────────────────────────────

export interface Violation { kind: string; detail: string; seed: number; step: number; round: number; command: Command }

function scanNumbers(value: unknown, path: string, push: (why: string) => void, depth = 0): void {
  if (depth > 8 || value == null) return;
  if (typeof value === 'number') { if (!Number.isFinite(value)) push(`${path} = ${value}`); return; }
  if (Array.isArray(value)) { value.forEach((v, i) => { if (v === undefined) push(`${path}[${i}] is undefined`); scanNumbers(v, `${path}[${i}]`, push, depth + 1); }); return; }
  if (typeof value === 'object') for (const [k, v] of Object.entries(value as Record<string, unknown>)) scanNumbers(v, `${path}.${k}`, push, depth + 1);
}

function checkInvariants(s: EncounterState, _log: EncounterEvent[], add: (kind: string, detail: string) => void): void {
  for (const c of Object.values(s.combatants)) {
    if (c.kind === 'object') continue;
    if (c.hp > c.maxHp) add('hp>maxHp', `${c.id} hp ${c.hp} > maxHp ${c.maxHp}`);
    if (c.side === 'party' && c.hp < -c.bloodiedValue && !c.status.dead) add('hp<-bloodied', `${c.id} hp ${c.hp} < -${c.bloodiedValue} and not dead`);
    if (c.tempHp < 0) add('tempHp<0', `${c.id} tempHp ${c.tempHp}`);
    if (c.surges < 0) add('surges<0', `${c.id} surges ${c.surges}`);
    for (const k of ['standard', 'move', 'minor'] as const) {
      if (c.actions[k] < 0) add('action<0', `${c.id} ${k} ${c.actions[k]}`);
    }
    if (c.actions.standard > 2) add('action>2', `${c.id} standard ${c.actions.standard}`);
    if (c.actionPoints < 0) add('actionPoints<0', `${c.id} ${c.actionPoints}`);
    for (const p of c.powers) if (p.usesLeft != null && p.usesLeft < 0) add('uses<0', `${c.id} ${p.def.name} ${p.usesLeft}`);
    for (const [pool, left] of Object.entries(c.usage.pools ?? {})) if (left < 0) add('pool<0', `${c.id} ${pool} ${left}`);
  }
  scanNumbers({ combatants: s.combatants, zones: s.zones, conjurations: s.conjurations, round: s.round, turnIndex: s.turnIndex },
    'state', why => add('non-finite', why));
}

/** Event sequence numbers must be unique and contiguous across the whole run.
 *  Checked on the tail only (the head was checked when it was the tail). */
function checkSeq(log: EncounterEvent[], from: number, add: (kind: string, detail: string) => void): void {
  for (let i = Math.max(1, from); i < log.length; i++) {
    const prev = log[i - 1].seq, cur = log[i].seq;
    if (cur <= prev) add('seq-not-increasing', `seq ${prev} then ${cur}`);
    else if (cur !== prev + 1) add('seq-gap', `seq ${prev} then ${cur}`);
  }
}

/** One standard action per turn unless an action point paid for another. */
function checkActionEconomy(log: EncounterEvent[], add: (kind: string, detail: string) => void): void {
  let turnKey = '';
  let standards = new Map<string, number>();
  let points = new Map<string, number>();
  for (const e of log) {
    const b = e.body;
    if (b.type === 'TurnStarted') { turnKey = `${b.combatantId}@${b.round}`; standards = new Map(); points = new Map(); }
    if (b.type === 'ActionPointSpent') points.set(b.combatantId, (points.get(b.combatantId) ?? 0) + 1);
    if (b.type === 'ActionSpent' && b.action === 'standard') {
      const n = (standards.get(b.combatantId) ?? 0) + 1;
      standards.set(b.combatantId, n);
      const allowed = 1 + (points.get(b.combatantId) ?? 0);
      // Only the creature whose turn it is is bound by the budget; an
      // interrupt, a readied action and a companion's free command are not.
      if (turnKey.startsWith(`${b.combatantId}@`) && n > allowed) {
        add('standard-over-budget', `${b.combatantId} spent ${n} standards on ${turnKey} with ${points.get(b.combatantId) ?? 0} action points`);
      }
    }
  }
}

// ── The fuzz loop ────────────────────────────────────────────────────────

export interface RunResult {
  seed: number;
  commands: Command[];
  issued: number;
  refusedWithoutReason: number;
  legalButRefused: number;
  rounds: number;
  state: EncounterState;
  log: EncounterEvent[];
  violations: Violation[];
}

export function runEncounter(seed: number, maxRounds = 8, maxSteps = 220): RunResult {
  const setup = fuzzSetup(seed);
  const rng = mulberry32((seed * 2654435761) >>> 0);
  const engineRng = seededRng(seed, 'fuzz');
  let state = createEncounter(structuredClone(setup));
  const commands: Command[] = [];
  const log: EncounterEvent[] = [];
  const violations: Violation[] = [];
  let refusedWithoutReason = 0;
  let legalButRefused = 0;
  let step = 0;

  const apply = (cmd: Command): void => {
    const before = log.length;
    const legality = propose(state, cmd);
    const res = execute(state, cmd, engineRng);
    state = res.state;
    log.push(...res.events);
    commands.push(cmd);
    step += 1;
    if (legality.legal && !res.legality.legal) {
      legalButRefused += 1;
      violations.push({ kind: 'legal-then-refused', detail: res.legality.reasons.join('; '), seed, step, round: state.round, command: cmd });
    }
    if (!res.legality.legal && res.legality.reasons.length === 0) {
      refusedWithoutReason += 1;
      violations.push({ kind: 'refusal-without-reason', detail: '', seed, step, round: state.round, command: cmd });
    }
    const add = (kind: string, detail: string): void => { violations.push({ kind, detail, seed, step, round: state.round, command: cmd }); };
    checkInvariants(state, log, add);
    checkSeq(log, before, add);
  };

  apply({ type: 'StartEncounter', actorId: 'host' });

  while (step < maxSteps && state.round <= maxRounds && state.phase === 'combat' && !state.outcome) {
    // Answer every pending decision first — the engine refuses everything else
    // while it is suspended, and a stale window would be defaulted away.
    const pending = state.pendingDecisions[0];
    if (pending) {
      const answers = decisionAnswers(state, pending).filter(a => propose(state, a).legal);
      if (!answers.length) {
        violations.push({ kind: 'unanswerable-decision', detail: `${pending.kind} for ${pending.forId}`, seed, step, round: state.round, command: { type: 'ResolveDecision', actorId: 'host', decisionId: pending.id, choice: 'default' } });
        apply({ type: 'ResolveDecision', actorId: 'host', decisionId: pending.id, choice: 'default' });
        continue;
      }
      apply(answers[Math.floor(rng() * answers.length)]);
      continue;
    }
    const actorId = state.turnIndex >= 0 ? state.order[state.turnIndex] : null;
    if (!actorId) break;
    const pool = candidates(state, actorId, rng);
    // Shuffle deterministically, then keep the legal ones (checking the
    // refusals carry reasons as we go).
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    // Attacks first in the sample, so a random walk still swings: the whole
    // pool is still proposed against, just in a bounded slice.
    pool.sort((a, b) => Number(b.type === 'Attack' || b.type === 'UsePower') - Number(a.type === 'Attack' || a.type === 'UsePower'));
    const legal: Command[] = [];
    for (const cmd of pool.slice(0, 22)) {
      const l = propose(state, cmd);
      if (l.legal) { legal.push(cmd); if (legal.length >= 6) break; }
      else if (l.reasons.length === 0) {
        refusedWithoutReason += 1;
        violations.push({ kind: 'refusal-without-reason', detail: JSON.stringify(cmd).slice(0, 120), seed, step, round: state.round, command: cmd });
      }
    }
    // Bias towards swinging so the sweep reaches damage, deaths and the
    // decisions that only open when a creature drops; everything else is still
    // sampled, just less often.
    const swings = legal.filter(c => c.type === 'Attack' || c.type === 'UsePower');
    const acting = legal.filter(c => c.type !== 'EndTurn');
    const roll = rng();
    const chosen = swings.length && roll < 0.6 ? swings[Math.floor(rng() * swings.length)]
      : acting.length && roll < 0.92 ? acting[Math.floor(rng() * acting.length)]
        : { type: 'EndTurn' as const, actorId };
    apply(chosen);
  }

  checkActionEconomy(log, (kind, detail) => violations.push({ kind, detail, seed, step, round: state.round, command: { type: 'EndTurn', actorId: 'host' } as Command }));
  return { seed, commands, issued: step, refusedWithoutReason, legalButRefused, rounds: state.round, state, log, violations };
}


/** What the sweep actually exercised — a fuzz that never attacks proves nothing. */
export interface Coverage { commandTypes: Record<string, number>; eventTypes: Record<string, number>; decisionKinds: Record<string, number> }

export function coverageOf(runs: RunResult[]): Coverage {
  const commandTypes: Record<string, number> = {};
  const eventTypes: Record<string, number> = {};
  const decisionKinds: Record<string, number> = {};
  for (const r of runs) {
    for (const c of r.commands) commandTypes[c.type] = (commandTypes[c.type] ?? 0) + 1;
    for (const e of r.log) {
      eventTypes[e.body.type] = (eventTypes[e.body.type] ?? 0) + 1;
      if (e.body.type === 'DecisionOpened') decisionKinds[e.body.decision.kind] = (decisionKinds[e.body.decision.kind] ?? 0) + 1;
    }
  }
  return { commandTypes, eventTypes, decisionKinds };
}

/** The sweep: 200 seeded encounters, bounded to 8 rounds each. */
export const SEEDS = Array.from({ length: 200 }, (_, i) => 6900 + i);
/** The subset that also proves replay and serialize/resume determinism. */
export const DETERMINISM_SEEDS = [6900, 6907, 6913, 6942, 6977, 6999, 7042, 7077];
