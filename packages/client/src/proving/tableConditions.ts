/**
 * 0.8.351 (V-TABLE-B, owed item 22): every condition a campaign table carries rides into an engine run, and back out.
 *
 * Before 0.8.351 only nine plain conditions and ongoing damage on a hero's sheet were carried into "Run with the
 * engine"; a monster token's conditions (C-TABLE: the DM's toggles on a token, the tracker's reminder conditions) and
 * every other condition were dropped at Start. The table's vocabulary is `data/conditions4e.ts` (CONDITIONS_4E, the
 * ids a token's `activeConditions` and a live doc's `conditions` carry). Each id is one of:
 *
 *   ENGINE     the engine has the condition and needs nothing more than the creature (blinded … weakened, helpless,
 *              unconscious, petrified, insubstantial, invisible, granting combat advantage, squeezing, removed from
 *              play, concealment and cover on the creature, the second wind's +2) — an `ApplyEffect` condition.
 *   SOURCED    the engine has it but it needs the creature that put it there: a mark (`mark` effect from the marker),
 *              a domination (`dominated` from the dominator), a designation (quarry / curse / oath, `designate` from its
 *              hunter / warlock / avenger). When that creature is in the fight (found by the name the table recorded)
 *              it is applied from it; otherwise it is NOTED.
 *   DERIVED    the engine works it out itself from hit points and death saves (bloodied, dying, stabilized, dead):
 *              nothing is carried.
 *   NOTED      everything else (grabbed — a grab needs its grabber's hold; hidden — the engine's own Stealth rules;
 *              flying, burrowing, mounted, running, charging, surprised, a power's defence bonus, a free-text
 *              condition): a `custom` chip with the table's id (`ConditionData.tableCarry`) — the seat's hero card and
 *              the DM's panel show it, the token keeps its badge, nothing is applied, and End writes it back.
 *
 * Durations: the table's 'saveEnds' is the engine's save ends; "until the end / start of X's next turn" X's next turn
 * (X = the creature the table tied it to, the creature itself when none — `whose`); 'encounter', 'stance' and 'rounds'
 * last until the end of the encounter; 'none' (no set end: prone, grabbed, a noted chip) has none in the engine either
 * ('permanent') and so outlasts the fight. 0.8.366 (fix lane F1): the picker's choice reaches the engine — the DM's
 * "Slowed (save ends)" had been recorded "until the end of the encounter" (`conditionEdit` hard-coded it), and a turn
 * tied to another creature was the target's own turn.
 *
 * Pure: no Firestore, no Vue. tests/unit/table-conditions-1105.test.ts.
 */
import type { Combatant, CombatantSetup, Command, ConditionInstance, ConditionKind, DefenseKey, Duration, DurationShorthand } from '@heroic4e/shared/combat/types.js';
import { CONDITIONS_4E } from '../data/conditions4e.js';

/** A table condition as a token or a live doc carries it. */
export interface TableCondition {
  conditionId: string;
  duration?: { type?: string; whose?: string } | null;
  source?: string | null;
  markerName?: string | null;
  /** A power's defence bonus on a token (`powerDefBonus`): additive numbers by defence (ac/fortitude/reflex/will/all). */
  bonuses?: Record<string, number> | null;
}

export type CarryKind = 'engine' | 'sourced' | 'derived' | 'noted';

/** The table id → the engine's condition, for the ones the engine plays from the creature alone. */
const ENGINE_KIND: Readonly<Record<string, ConditionKind>> = {
  blinded: 'blinded', dazed: 'dazed', deafened: 'deafened', immobilized: 'immobilized', prone: 'prone',
  restrained: 'restrained', slowed: 'slowed', stunned: 'stunned', weakened: 'weakened', helpless: 'helpless',
  unconscious: 'unconscious', petrified: 'petrified', insubstantial: 'insubstantial', invisible: 'invisible',
  grantingAdvantage: 'grantingAdvantage', squeezing: 'squeezing', removedFromPlay: 'removedFromPlay',
  partialConcealment: 'concealed', totalConcealment: 'totallyConcealed', cover: 'cover', superiorCover: 'superiorCover',
  'second-wind-defense': 'secondWindDefense',
};
/** Need the creature that put them there. */
const SOURCED = new Set(['marked', 'dominated', 'quarry', 'curse', 'oath']);
/** The engine derives these itself. */
const DERIVED = new Set(['bloodied', 'dying', 'stabilized', 'dead']);

/** The nine plain conditions F-TABLE (0.8.348) already carried — kept for the tests that pin that set. */
export const PLAIN_CONDITIONS: readonly string[] = ['blinded', 'dazed', 'deafened', 'immobilized', 'prone', 'restrained', 'slowed', 'stunned', 'weakened'];

/** How a table condition rides into the engine. Ongoing-damage tags ('ongoing', 'ongoing-fire' …) are DERIVED here: the
 *  amounts ride separately (`ongoingCommands`). */
export function carryKindOf(conditionId: string): CarryKind {
  if (ENGINE_KIND[conditionId]) return 'engine';
  if (SOURCED.has(conditionId)) return 'sourced';
  if (DERIVED.has(conditionId) || conditionId === 'ongoing' || conditionId.startsWith('ongoing-')) return 'derived';
  return 'noted';
}

/** The engine condition a table id maps to (null = not one the engine plays from the creature alone). */
export function engineKindOf(conditionId: string): ConditionKind | null {
  return ENGINE_KIND[conditionId] ?? null;
}

/**
 * The table's duration → the engine's. `targetId` is the creature that has it (whose own turn "self" / no creature
 * means); `inFight` says whether a creature the table tied the turn to is seated (a turn of a creature not in the fight
 * falls back to the target's own). With no `targetId` the old shorthand words are returned ('eont' / 'sont').
 */
export function engineDuration(
  d: TableCondition['duration'], saveEnds = false, targetId?: string | null, inFight: (id: string) => boolean = () => true,
): Duration | DurationShorthand {
  const t = d?.type;
  if (saveEnds || t === 'saveEnds') return 'saveEnds';
  const owner = (): string | null => {
    const w = d?.whose;
    if (w && w !== 'self' && inFight(w)) return w;
    return targetId ?? null;
  };
  if (t === 'untilEndOfNextTurn' || t === 'endOfMyNextTurn') {
    const o = owner();
    return o ? { kind: 'untilEndOfOwnerNextTurn', ownerId: o } : 'eont';
  }
  if (t === 'untilStartOfNextTurn' || t === 'startOfMyNextTurn') {
    const o = owner();
    return o ? { kind: 'untilStartOfOwnerNextTurn', ownerId: o } : 'sont';
  }
  // No set end (the picker's "no set end", or a chip that never had a clock) has none in the fight either.
  if (t === 'none' || t == null) return 'permanent';
  return 'encounter';
}

/** A `TableCarry` takes the shorthand words: a turn clock of the creature itself is its own next turn ('eotnt' /
 *  'sotnt'), any other creature's the carry's own ('eont' / 'sont'). */
function shorthandOf(d: Duration | DurationShorthand, targetId: string): DurationShorthand {
  if (typeof d === 'string') return d;
  if (d.kind === 'untilEndOfOwnerNextTurn') return d.ownerId === targetId ? 'eotnt' : 'eont';
  if (d.kind === 'untilStartOfOwnerNextTurn') return d.ownerId === targetId ? 'sotnt' : 'sont';
  return d.kind === 'saveEnds' ? 'saveEnds' : d.kind === 'permanent' ? 'permanent' : 'encounter';
}

/** The words on a NOTED chip ("Affected by Grabbed (noted from the table)"). */
export function notedLabel(conditionId: string): string {
  return `${CONDITIONS_4E[conditionId]?.label ?? conditionId} (noted from the table)`;
}

export interface CarryResult {
  /** Host commands, in order, to dispatch once the encounter has started. */
  commands: Command[];
  /** What rode in as a NOTED chip, and why (the Start log names them). */
  noted: Array<{ conditionId: string; why: string }>;
  /** What went in as the engine's own condition. */
  applied: string[];
}

/**
 * The commands that carry one creature's table conditions into the engine.
 *  - `conditions`: the token's `activeConditions` and/or the live doc's tags (deduplicated by id)
 *  - `markedBy`: the token's marker NAME (`MapToken.markedBy`), when the conditions do not carry one
 *  - `idOfName`: a creature in the fight by the name the table recorded (null = not in the fight)
 */
export function carryConditions(opts: {
  targetId: string;
  conditions: TableCondition[];
  saveEnds?: Iterable<string>;
  markedBy?: string | null;
  idOfName: (name: string) => string | null;
  /** 0.8.366 (fix lane F1): is this creature id seated in the fight (a turn duration tied to it)? Default: yes. */
  inFight?: (id: string) => boolean;
}): CarryResult {
  const out: CarryResult = { commands: [], noted: [], applied: [] };
  const saveEnds = new Set(opts.saveEnds ?? []);
  const seen = new Set<string>();
  const list = [...opts.conditions];
  if (opts.markedBy && !list.some(c => c.conditionId === 'marked')) list.push({ conditionId: 'marked', markerName: opts.markedBy, source: opts.markedBy, duration: { type: 'encounter' } });
  const label = 'from the table';
  // 0.8.353 (V-CTABLE2): the same id twice (a hero's sheet tag and its token's condition) — the token's entry names the
  // grabber / marker; the first entry's duration still decides.
  const namedSource = new Map<string, string>();
  for (const c of list) if (c?.conditionId && c.source?.trim() && !namedSource.has(c.conditionId)) namedSource.set(c.conditionId, c.source.trim());
  const bonusesOf = new Map<string, Record<string, number>>();
  for (const c of list) if (c?.conditionId && c.bonuses && !bonusesOf.has(c.conditionId)) bonusesOf.set(c.conditionId, c.bonuses);
  for (const raw of list) {
    const c: TableCondition | undefined = raw?.conditionId ? { ...raw, source: raw.source?.trim() ? raw.source : namedSource.get(raw.conditionId) ?? raw.source, bonuses: raw.bonuses ?? bonusesOf.get(raw.conditionId) ?? null } : raw;
    if (!c) continue;
    const id = c?.conditionId;
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const kind = carryKindOf(id);
    if (kind === 'derived') continue;
    const duration = engineDuration(c.duration, saveEnds.has(id), opts.targetId, opts.inFight);
    if (kind === 'engine') {
      out.commands.push({ type: 'ApplyEffect', actorId: 'host', targetId: opts.targetId, label,
        effect: { kind: 'condition', condition: engineKindOf(id)!, duration, who: 'target' } });
      out.applied.push(id);
      continue;
    }
    // 0.8.353 (V-CTABLE2): a grab whose grabber the table recorded (the condition's source names a creature in the
    // fight) and a hidden creature ride in through the engine's `TableCarry`, which applies the real hold / the
    // engine's per-enemy hidden when the board allows it and falls back to the NOTED chip (with a Note why) when not.
    if (id === 'grabbed') {
      const name = c.source?.trim() ?? '';
      const by = name ? opts.idOfName(name) : null;
      if (by && by !== opts.targetId) {
        out.commands.push({ type: 'TableCarry', actorId: 'host', targetId: opts.targetId, carry: 'grabbed', byId: by, duration: shorthandOf(duration, opts.targetId), label });
        out.applied.push(id);
        continue;
      }
    }
    if (id === 'hidden') {
      out.commands.push({ type: 'TableCarry', actorId: 'host', targetId: opts.targetId, carry: 'hidden', duration: shorthandOf(duration, opts.targetId), label });
      out.applied.push(id);
      continue;
    }
    // 0.8.353 (V-CTABLE2): a power's defence bonus with its numbers (the token's `bonuses`) → the engine's power bonus
    // to those defences for as long as the table had it. With no numbers it stays NOTED.
    if (id === 'powerDefBonus') {
      const bonusCmds = defenseBonusCommands(opts.targetId, c.bonuses, duration, label);
      if (bonusCmds.length) {
        out.commands.push(...bonusCmds);
        out.applied.push(id);
        continue;
      }
    }
    if (kind === 'sourced') {
      const name = (id === 'marked' ? c.markerName ?? c.source : c.source)?.trim() ?? '';
      const by = name ? opts.idOfName(name) : null;
      if (by && by !== opts.targetId) {
        const effect = id === 'marked' ? { kind: 'mark' as const, duration, who: 'target' as const }
          : id === 'dominated' ? { kind: 'condition' as const, condition: 'dominated' as ConditionKind, duration, who: 'target' as const }
          : { kind: 'designate' as const, which: id as 'quarry' | 'curse' | 'oath', who: 'target' as const };
        out.commands.push({ type: 'ApplyEffect', actorId: 'host', targetId: opts.targetId, sourceId: by, label, effect } as Command);
        out.applied.push(id);
        continue;
      }
      out.noted.push({ conditionId: id, why: name ? `${name} is not in the fight` : 'the table did not record who put it there' });
    } else {
      out.noted.push({ conditionId: id, why: 'the engine does not play it' });
    }
    out.commands.push({ type: 'ApplyEffect', actorId: 'host', targetId: opts.targetId, label,
      effect: { kind: 'condition', condition: 'custom', duration, who: 'target', data: { label: notedLabel(id), tableCarry: id } } } as Command);
  }
  return out;
}

const DEFENSE_OF: Readonly<Record<string, DefenseKey>> = { ac: 'ac', fortitude: 'fort', fort: 'fort', reflex: 'ref', ref: 'ref', will: 'will' };

/** 0.8.353 (V-CTABLE2): a token's `powerDefBonus` numbers → the engine's `defenseBonus` (power) effects, one per value
 *  ("all" covers the four; a defence named on its own adds to it). Zero / non-numbers are dropped. */
export function defenseBonusCommands(targetId: string, bonuses: Record<string, number> | null | undefined, duration: Duration | DurationShorthand, label = 'from the table'): Command[] {
  if (!bonuses) return [];
  const per: Partial<Record<DefenseKey, number>> = {};
  const all = typeof bonuses.all === 'number' && Number.isFinite(bonuses.all) ? Math.trunc(bonuses.all) : 0;
  for (const k of ['ac', 'fort', 'ref', 'will'] as DefenseKey[]) per[k] = all;
  for (const [key, v] of Object.entries(bonuses)) {
    const d = DEFENSE_OF[key.toLowerCase()];
    if (!d || typeof v !== 'number' || !Number.isFinite(v)) continue;
    per[d] = (per[d] ?? 0) + Math.trunc(v);
  }
  const byValue = new Map<number, DefenseKey[]>();
  for (const k of ['ac', 'fort', 'ref', 'will'] as DefenseKey[]) {
    const v = per[k] ?? 0;
    if (!v) continue;
    byValue.set(v, [...(byValue.get(v) ?? []), k]);
  }
  return [...byValue.entries()].map(([value, which]) => ({
    type: 'ApplyEffect', actorId: 'host', targetId, label,
    effect: { kind: 'defenseBonus', value, which: which.length === 4 ? 'all' : which, duration, who: 'target', bonusType: 'power' },
  } as Command));
}

/** Ongoing damage the table carries (a token's `ongoingDamage`, a live doc's) → save-ends ongoing in the engine. */
export function ongoingCommands(targetId: string, ongoing: Array<{ amount: number; type: string }> | null | undefined): Command[] {
  const out: Command[] = [];
  for (const o of ongoing ?? []) {
    if (!o || !(o.amount > 0)) continue;
    out.push({ type: 'ApplyEffect', actorId: 'host', targetId, label: 'from the table',
      effect: { kind: 'ongoing', amount: Math.floor(o.amount), type: o.type || 'untyped', duration: { kind: 'saveEnds' }, who: 'target' } });
  }
  return out;
}

/** The engine kind → the table id (the reverse of ENGINE_KIND, for the write-back). */
const TABLE_ID_OF: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(ENGINE_KIND).map(([t, k]) => [k, t]));

/** The labels the table's own carry-in and the DM's hand give an engine effect (`ApplyEffect.label`). */
const TABLE_LABELS: ReadonlySet<string> = new Set(['from the table', 'from the sheet', 'by hand']);

/**
 * Does this condition outlast the fight (written back at End)? 0.8.366 (fix lane F1 — the verifier: a creature was
 * still marked when the next fight started and kept Slowed): what the rules end at the end of an encounter ends —
 * "until the end of the encounter", every mark and designation, anything timed to a turn, and save-ends effects as the
 * engine's own end of an encounter ends them (PHB p.278: out of combat the creature keeps saving at the end of each of its
 * turns until it succeeds, which is over before the next fight). What goes back: a real hold and the engine's hidden
 * (0.8.353: still true when the fight ends, the grabber's name as the source), and a condition the table put on with no
 * set end ('permanent': prone, a noted chip) — the DM takes those off. Hit points and temporary hit points are written
 * by the callers, unchanged.
 */
export function outlasts(x: Pick<ConditionInstance, 'kind' | 'duration' | 'data' | 'sourceLabel'>): boolean {
  if (x.kind === 'grabbed' || x.kind === 'hidden') return true;
  if (x.kind === 'marked' || x.kind === 'quarry' || x.kind === 'curse' || x.kind === 'oath') return false;
  if (x.duration.kind !== 'permanent') return false;
  return (x.kind === 'custom' && !!x.data?.tableCarry) || TABLE_LABELS.has(x.sourceLabel ?? '');
}

export interface CarriedBack {
  /** Table condition ids, in the table's vocabulary. */
  tags: string[];
  /** The ones that are save ends. */
  saveEnds: string[];
  ongoing: Array<{ amount: number; type: string }>;
  /** Token shape (`MapToken.activeConditions`). */
  tokenConditions: Array<{ conditionId: string; duration: { type: string }; source: string }>;
}

/** End of an engine run: the conditions that go back to the sheet or the token, in the table's vocabulary. */
export function carryBack(c: Pick<Combatant, 'conditions'>, nameOf?: (id: string) => string | null): CarriedBack {
  const tags: string[] = [];
  const saveEnds: string[] = [];
  const ongoing: Array<{ amount: number; type: string }> = [];
  const tokenConditions: CarriedBack['tokenConditions'] = [];
  for (const x of c.conditions) {
    if (!outlasts(x)) continue;
    if (x.kind === 'ongoing') { ongoing.push({ amount: x.data?.amount ?? 0, type: x.data?.damageType ?? 'untyped' }); continue; }
    const id = x.kind === 'custom' ? x.data?.tableCarry ?? null : TABLE_ID_OF[x.kind] ?? (CONDITIONS_4E[x.kind] ? x.kind : null);
    if (!id || tags.includes(id)) continue;
    tags.push(id);
    const se = x.duration.kind === 'saveEnds';
    if (se) saveEnds.push(id);
    const grabber = x.kind === 'grabbed' && x.sourceId ? nameOf?.(x.sourceId) ?? null : null;
    // 0.8.366 (fix lane F1): what goes back has no set end (it outlasted the fight) — never "until the end of the
    // encounter", which the next End would have to end again.
    tokenConditions.push({ conditionId: id, duration: { type: se ? 'saveEnds' : 'none' }, source: grabber ?? (x.sourceLabel && !TABLE_LABELS.has(x.sourceLabel) ? x.sourceLabel : 'carried from the engine') });
  }
  return { tags, saveEnds, ongoing, tokenConditions };
}

/** The slice of a token (`TableTokenLike`) and a live doc the carry reads. */
export interface CarryToken {
  id: string;
  name: string;
  activeConditions?: TableCondition[];
  ongoingDamage?: Array<{ amount: number; type: string }>;
  markedBy?: string | null;
}
export interface CarryLive {
  conditions?: string[];
  saveEnds?: string[];
  conditionDurations?: Record<string, string>;
  ongoingDamage?: Array<{ amount: number; type: string }>;
}

/**
 * Start of an engine run: the commands that carry every seated creature's table conditions in, and one log line per
 * NOTED chip. A hero's come from its live doc (the sheet's conditions, save-ends list and clocks, its ongoing damage)
 * and its token (a mark); a monster's or NPC's from its token. A source is found by name among the seated creatures.
 */
export function tableCarryCommands(
  combatants: readonly CombatantSetup[],
  heroes: ReadonlyArray<{ id: string; token: CarryToken; live: CarryLive | null }>,
  tokens: readonly CarryToken[],
): { commands: Command[]; noted: string[] } {
  const byName = new Map<string, string>();
  for (const c of combatants) { const k = c.name.trim().toLowerCase(); if (!byName.has(k)) byName.set(k, c.id); }
  const idOfName = (name: string): string | null => byName.get(name.trim().toLowerCase()) ?? null;
  const nameOf = new Map(combatants.map(c => [c.id, c.name]));
  const commands: Command[] = [];
  const noted: string[] = [];
  const take = (id: string, r: CarryResult): void => {
    commands.push(...r.commands);
    for (const n of r.noted) noted.push(`${nameOf.get(id) ?? id}: ${CONDITIONS_4E[n.conditionId]?.label ?? n.conditionId} rides in as a note (${n.why}) — the engine does not apply it.`);
  };
  const heroIds = new Set(heroes.map(h => h.id));
  for (const h of heroes) {
    const dur = h.live?.conditionDurations ?? {};
    // 0.8.366 (fix lane F1): a sheet condition with no tag and not save ends has no set end (utils/conditionTiming
    // durationFromLive reads it so) — it had come in "until the end of the encounter".
    const fromSheet: TableCondition[] = (h.live?.conditions ?? []).map(id => ({ conditionId: id, duration: { type: dur[id] ?? (h.live?.saveEnds?.includes(id) ? 'saveEnds' : 'none') } }));
    take(h.id, carryConditions({ targetId: h.id, conditions: [...fromSheet, ...(h.token.activeConditions ?? [])], saveEnds: h.live?.saveEnds, markedBy: h.token.markedBy, idOfName }));
    commands.push(...ongoingCommands(h.id, h.live?.ongoingDamage));
  }
  const seated = new Set(combatants.map(c => c.id));
  for (const t of tokens) {
    if (heroIds.has(t.id) || !seated.has(t.id)) continue;
    take(t.id, carryConditions({ targetId: t.id, conditions: t.activeConditions ?? [], markedBy: t.markedBy, idOfName }));
    commands.push(...ongoingCommands(t.id, t.ongoingDamage));
  }
  return { commands, noted };
}
