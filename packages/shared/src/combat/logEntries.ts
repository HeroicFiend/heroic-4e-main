/**
 * 4e Encounter Engine → the site's structured combat log.
 *
 * `combatLogFromEvents` projects engine events onto the CombatLogEntry
 * shape the session log panel already renders, so an engine fight reads
 * exactly like a DM-run table fight: one `power` entry per attack (its
 * targets, outcomes, damage and conditions), plus note/heal/save/skill
 * entries for everything else.
 *
 * Two documents come out of every attack:
 *   • the PUBLIC entry — what the table would hear, redacted for the
 *     reading side (no enemy hit points, no defence values, unseen
 *     creatures omitted or "Something in the dark");
 *   • the DM-PRIVATE doc — the roll math (natural, bonus, situational,
 *     defence value, outcome) and the monster intake steps.
 *
 * Wording comes from describe.ts so the log and the delve panel never
 * drift apart.
 */

import type {
  CombatLogDmPrivate, CombatLogEntry, CombatLogIntakeStep, CombatLogKind, CombatLogTarget,
} from '../types.js';
import type {
  CombatantId, DefenseKey, EncounterEvent, EncounterEventBody, EncounterState, PowerDef, Side,
} from './types.js';
import { MISC_ROLL_LABEL } from './miscModifiers.js';
import { CONDITION_LABELS } from './conditions.js';
import {
  describeEvent, isVisibleTo, powerDefOf, situationalTotal, UNSEEN_LABEL, type LogKind,
} from './describe.js';

// ── Public shapes ─────────────────────────────────────────────────────────

export interface CombatLogDraft {
  /** Ready for useCombatLog().record() — the writer stamps ts/createdBy. */
  entry: Omit<CombatLogEntry, 'id' | 'ts' | 'createdBy'> & { ts?: number };
  dmPrivate: CombatLogDmPrivate | null;
}

export interface LogEntriesOptions {
  /** The side that reads the public entry (default 'party'). */
  side?: Side;
  nameOf?: (id: string) => string;
  /** Engine ids ARE token ids by default. */
  tokenIdOf?: (id: string) => string | null;
  /**
   * What an attack said about itself the first time any of it was seen, kept by
   * ATTACK ID so a later batch still knows it.
   *
   * The projection runs once per APPLIED batch, and an attack does not have to
   * arrive in one: an opportunity attack declared while a mover is still stepping
   * can resolve in the next batch. Its group then holds no `OATaken` and no
   * `AttackDeclared`, so the entry lost the "Opportunity attack: " prefix AND its
   * power's printed name, and the continuation read as a plain attack called by
   * its power id ("mba"). The caller keeps one map per encounter and clears it
   * with the encounter; leave it out and every batch stands alone, as before.
   *
   * `swings` counts the resolutions of that attack already projected, so a row's
   * `ref` keeps counting across batches. A two-swing card splits at every reroll
   * window (an elf's Elven Accuracy opens one on each miss), and without the
   * count BOTH batches numbered their first row "<attackId>#0" — the second
   * swing's math would have been filed under the first swing's handle.
   */
  attackFacts?: Map<string, { opportunity?: boolean; powerName?: string; swings?: number }>;
}

// ── Helpers ───────────────────────────────────────────────────────────────

const DEFENSE_WORD: Record<DefenseKey, string> = { ac: 'AC', fort: 'Fortitude', ref: 'Reflex', will: 'Will' };

/** Events that ARE the attack: they fold into its one `power` entry. */
const ATTACK_PARTS = new Set<EncounterEventBody['type']>([
  'AttackDeclared', 'RollMade', 'AttackResolved', 'DamageApplied', 'ConditionApplied', 'DesignationDice',
  // S9 (C6): the OATaken names the attack's entry ("Opportunity attack: Claw"); it is no longer its own line.
  'OATaken',
]);

/** 0.8.348 (D-REROLL): "rerolled 4 → 17" for a swing whose d20 was rerolled — the swing's first d20 and its `(reroll)`
 *  roll, between the previous resolution and this one. Null when the die was not rerolled. */
function rerollTextOf(
  bodies: EncounterEventBody[], resolved: Array<Extract<EncounterEventBody, { type: 'AttackResolved' }>>, r: Extract<EncounterEventBody, { type: 'AttackResolved' }>,
): string | null {
  const at = bodies.indexOf(r);
  const prev = Math.max(...resolved.map(x => bodies.indexOf(x)).filter(i => i < at), -1);
  const d20s = bodies.slice(prev + 1, at).filter((b): b is Extract<EncounterEventBody, { type: 'RollMade' }> => b.type === 'RollMade' && b.kind === 'd20');
  const again = d20s.find(b => /\(reroll\)\s*$/.test(b.label ?? ''));
  const first = d20s.find(b => b !== again && !/\(reroll\)\s*$/.test(b.label ?? ''));
  if (!again || !first || first.natural == null || again.natural == null) return null;
  return `rerolled ${first.natural} → ${again.natural}`;
}

/** 0.8.311: a damage roll as the table would read it aloud — "1d8+6 → [5] = 11", "6 = 6" for a flat rider. */
function rollText(rm: Extract<EncounterEventBody, { type: 'RollMade' }>): string {
  const dice = rm.dice?.length ? ` → [${rm.dice.join(', ')}]` : '';
  return `${rm.expr}${dice} = ${rm.value}`;
}

/** 0.8.314 (gCCNA75FaaVnTPzTAOhn and FbFBvDVxxEyd81zrnLbB): the rest of the swing's arithmetic.
 *  The dice were printed alone, so a crit that read "1d10+5 → [10] = 15" beside 16 force damage looked like a
 *  magic weapon's Critical line had never been rolled (it had: the d6 came up 1), and a Two-Weapon Fighting +1
 *  that WAS in the total had nothing naming it. A magic item's critical dice and the flat damage bonuses now
 *  follow the dice, each step carrying the running total — "1d10+5 → [10] = 15, crit +1d6 → [1] = 16". */
function rollTextWithExtras(rm: Extract<EncounterEventBody, { type: 'RollMade' }>, extras: Array<Extract<EncounterEventBody, { type: 'RollMade' }>>): string {
  let total = rm.value;
  let out = rollText(rm);
  for (const x of extras) {
    total += x.value;
    if (x.kind === 'critDice') {
      const dice = x.dice?.length ? ` → [${x.dice.join(', ')}]` : '';
      out += `, ${x.label === 'high crit' ? 'high crit' : 'crit'} +${x.expr}${dice} = ${total}`;
    } else {
      const named = (x.breakdown ?? []).filter(t => t.value !== 0)
        .map(t => `${t.value >= 0 ? '+' : ''}${t.value} ${t.label}`).join(', ');
      out += `, ${named || x.expr} = ${total}`;
    }
  }
  return out;
}

/** 0.8.351 (F-MISC): "by hand +2" — the misc term the seat typed for this attack roll, or null. */
export function byHandTextOf(terms: ReadonlyArray<{ label: string; value: number }>): string | null {
  const v = terms.filter(x => x.label === MISC_ROLL_LABEL).reduce((n, x) => n + x.value, 0);
  return v ? `${MISC_ROLL_LABEL} ${v >= 0 ? '+' : ''}${v}` : null;
}

function attackIdOf(b: EncounterEventBody): string | null {
  return 'attackId' in b && typeof b.attackId === 'string' ? b.attackId : null;
}

function sideTag(state: EncounterState, id: CombatantId | null | undefined): 'pc' | 'enemy' | 'ally' {
  const c = id ? state.combatants[id] : null;
  if (!c || c.side !== 'party') return 'enemy';
  return c.kind === 'pc' ? 'pc' : 'ally';
}

function usageTag(def: PowerDef | null): string | null {
  switch (def?.usage.kind) {
    case 'atWill': return 'at-will';
    case 'encounter': return 'encounter';
    case 'daily': case 'itemDaily': return 'daily';
    case 'recharge': case 'rechargeWhenBloodied': return 'recharge';
    default: return null;
  }
}

/** "burst 1" / "blast 3" / "burst 1 within 10" — close and area only. */
function targetingOf(def: PowerDef | null): { form: string; sizeText: string } | null {
  const a = def?.area;
  if (!a) return null;
  switch (a.kind) {
    case 'closeBurst': return { form: 'burst', sizeText: `burst ${a.size}` };
    case 'closeBlast': return { form: 'blast', sizeText: `blast ${a.size}` };
    case 'areaBurst': return { form: 'burst', sizeText: `burst ${a.size} within ${a.within}` };
    case 'wall': return { form: 'wall', sizeText: `wall ${a.length} within ${a.within}` };
    default: return null;
  }
}

/** The aggregate intake on the event, rebuilt as the panel's steps. */
function intakeSteps(intake: Extract<EncounterEventBody, { type: 'DamageApplied' }>['intake']): CombatLogIntakeStep[] {
  // 0.8.367 (lane N, EEFq99od): the engine's own steps, each with its reason ("Resist 10 necrotic", "Insubstantial").
  if (intake.steps?.length) {
    return intake.steps.map(s => ({ label: s.label.charAt(0).toUpperCase() + s.label.slice(1), kind: s.kind, delta: s.delta, after: s.after }));
  }
  const steps: CombatLogIntakeStep[] = [];
  let pending = intake.initial;
  if (intake.immune) {
    steps.push({ label: 'Immune', kind: 'resist', delta: -pending, after: 0 });
    return steps;
  }
  if (intake.vulnerable > 0) { pending += intake.vulnerable; steps.push({ label: 'Vulnerable', kind: 'vuln', delta: intake.vulnerable, after: pending }); }
  if (intake.resisted > 0) { pending -= intake.resisted; steps.push({ label: 'Resistance', kind: 'resist', delta: -intake.resisted, after: pending }); }
  // 0.8.367 (lane N): a damage reduction (or the part an immunity swallowed) was left out, and the steps did not add up.
  if ((intake.reduced ?? 0) > 0) { pending -= intake.reduced!; steps.push({ label: 'Damage reduction', kind: 'reduction', delta: -intake.reduced!, after: pending }); }
  if (intake.halved > 0) { pending -= intake.halved; steps.push({ label: 'Halved', kind: 'half', delta: -intake.halved, after: pending }); }
  if (intake.tempAbsorbed > 0) { pending -= intake.tempAbsorbed; steps.push({ label: 'Temporary hit points', kind: 'tempHp', delta: -intake.tempAbsorbed, after: pending }); }
  return steps;
}

/**
 * 0.8.367 (lane N, EEFq99od "couldnt kill the fey thing even tho i hit hard twice"): what changed a hit's
 * damage and why, on the row everyone reads — "24 → 12: insubstantial", "15 → 0: immune to fire", "18 → 8: resist 10
 * necrotic". A monster's intake was DM math under the row's expander, and the event kept only totals, so a halved or
 * resisted hit read as plain "12 damage". Temporary hit points are not a reduction of the damage and are left to the
 * steps. Null when nothing changed the number.
 */
export function damageReasonText(intake: Extract<EncounterEventBody, { type: 'DamageApplied' }>['intake']): string | null {
  const steps = intakeSteps(intake).filter(s => s.kind !== 'tempHp');
  if (!steps.length) return null;
  const to = Math.max(0, steps[steps.length - 1].after);
  return `${intake.initial} → ${to}: ${steps.map(s => s.label.charAt(0).toLowerCase() + s.label.slice(1)).join(', ')}`;
}

function conditionLabel(b: Extract<EncounterEventBody, { type: 'ConditionApplied' }>): string {
  const base = CONDITION_LABELS[b.kind] ?? b.label;
  return b.duration.kind === 'saveEnds' ? `${base} (save ends)` : base;
}

/**
 * Update 1 (S9, Phase 9 C6 — mvcMSbNp): an attack made OUTSIDE its owner's turn is named for what it is. The
 * log read "Lizardfolk Mire Scout uses Claw" for an opportunity attack, and the reporter took it for an
 * illegal action on their turn. The group's own `OATaken` names an opportunity attack; the card's action names
 * an immediate interrupt or reaction. One rule per action kind, never per card.
 */
export function attackNamePrefix(
  bodies: EncounterEventBody[], def: PowerDef | null,
  /** `opportunity` when an EARLIER batch carried this attack's `OATaken` (see
   *  `LogEntriesOptions.attackFacts`) — the group in hand may not have it. */
  opts: { opportunity?: boolean } = {},
): string {
  if (opts.opportunity || bodies.some(b => b.type === 'OATaken')) return 'Opportunity attack: ';
  switch (def?.action) {
    case 'opportunity': return 'Opportunity attack: ';
    case 'immediateInterrupt': return 'Immediate interrupt: ';
    case 'immediateReaction': return 'Immediate reaction: ';
    default: return '';
  }
}

/**
 * Update 1 (S9, Phase 9 C5 — ZZyFbmlO): the log's TOP line for an attack carries the outcome and the damage —
 * "Borin hits Goblin Cutter with Cleave — 11 fire damage", "Borin misses Goblin Cutter with Cleave", and a
 * volley "Borin uses Sweeping Blow → burst 1 (1 hit, 1 miss) — 9 damage". They hid behind the expander, and
 * a fight could not be read at a glance. `nameOf` lets the panel hide a name from a side that may not see it.
 */
export function combatLogHeadline(
  e: Pick<CombatLogEntry, 'kind' | 'actor' | 'power' | 'targeting' | 'targets'>,
  opts: { actorName?: string; targetName?: (t: CombatLogTarget) => string } = {},
): string {
  const actor = opts.actorName ?? e.actor.name;
  const nameOf = opts.targetName ?? ((t: CombatLogTarget) => t.name);
  const targets = e.targets ?? [];
  const hits = targets.filter(t => t.outcome === 'hit' || t.outcome === 'crit').length;
  const misses = targets.filter(t => t.outcome === 'miss').length;
  const total = targets.reduce((s, t) => s + (t.damage?.total ?? 0), 0);
  const types = [...new Set(targets.map(t => t.damage?.type).filter((x): x is string => !!x))];
  // 0.8.367 (lane N, EEFq99od): a hit the target's resistance, immunity or insubstantial form cut says so
  // on the top line, with the number before and after ("— 12 damage (24 → 12: insubstantial)"); a hit cut to nothing
  // says "no damage" and why, instead of reading like a line with no damage at all.
  const reasons = targets.filter(t => t.reducedBy);
  const why = reasons.length === 0 ? ''
    : targets.length === 1 || new Set(targets.map(t => nameOf(t))).size === 1 ? ` (${reasons.map(t => t.reducedBy).join('; ')})`
    : ` (${reasons.map(t => `${nameOf(t)}: ${t.reducedBy}`).join('; ')})`;
  const dmg = total > 0 ? ` — ${total}${types.length === 1 ? ` ${types[0]}` : ''} damage${why}` : why ? ` — no damage${why}` : '';
  // One target, one outcome: the verb IS the outcome.
  if (e.power && targets.length === 1 && !e.targeting?.sizeText) {
    const t = targets[0];
    const verb = t.outcome === 'crit' ? 'crits' : t.outcome === 'hit' ? 'hits' : t.outcome === 'miss' ? 'misses' : null;
    if (verb) return `${actor} ${verb} ${nameOf(t)} with ${e.power.name}${dmg}`;
    return `${actor} uses ${e.power.name} → ${nameOf(t)}${dmg}`;
  }
  // One creature, several swings (Twin Strike): the rows are per swing now, so counting
  // ROWS would drop the name off the headline — "uses Twin Strike (1 hit, 1 miss)". Count
  // the creatures (OqyqL5Df6erPDxmD7xON).
  const named = [...new Set(targets.map(t => nameOf(t)))];
  const tgt = e.targeting?.sizeText
    ? ` → ${e.targeting.sizeText}`
    : (named.length === 1 ? ` → ${named[0]}` : '');
  const tally = (hits + misses) > 1 ? ` (${hits} hit${hits === 1 ? '' : 's'}, ${misses} miss${misses === 1 ? '' : 'es'})`
    : (hits + misses) === 1 ? (hits ? ' (hit)' : ' (miss)') : '';
  return e.power ? `${actor} uses ${e.power.name}${tgt}${tally}${dmg}` : `${actor}${tgt}${tally}${dmg}`;
}

/** Every LogKind has a home in the site's CombatLogKind vocabulary. */
const KIND_MAP: Record<LogKind, CombatLogKind> = {
  attack: 'power', damage: 'damage', heal: 'heal', condition: 'condition', move: 'move',
  turn: 'note', phase: 'note', roll: 'roll', door: 'note', trap: 'note', rest: 'rest',
  decision: 'note', note: 'note',
};

/** Types the spec pins to a particular CombatLogKind. */
const TYPE_KIND: Partial<Record<EncounterEventBody['type'], CombatLogKind>> = {
  Healed: 'heal', PotionUsed: 'note', SecondWind: 'note',
  SaveRolled: 'save', DeathSave: 'death-save', OngoingTicked: 'ongoing', SkillChecked: 'skill',
  Rested: 'rest', Milestone: 'note',
  TrapSprung: 'note', TrapRevealed: 'note', TrapDisarmed: 'note',
  DoorOpened: 'note', DoorClosed: 'note', LockPicked: 'note', DoorForced: 'note', SecretFound: 'note',
  RoomCleared: 'note', EncounterCleared: 'note', EncounterEnded: 'note',
  Alerted: 'note', Seen: 'note', Dying: 'note', Died: 'note', Stabilized: 'note',
  ActionPointSpent: 'note', StalemateEscalation: 'note', NotAutomated: 'note',
  Moved: 'move', Charged: 'move', ForcedMoved: 'move', Shifted: 'move', Teleported: 'move', StoodUp: 'move',
};

// ── Attacks that span applied batches ─────────────────────────────────────

/**
 * The attacks still OPEN once a batch has been applied: paused on a window (a reroll, an interrupt, a flurry
 * offer, a slide the seat places) and waiting to resume. `state.suspended` is the engine's own record of that,
 * one frame per nested use (an interrupt's attack paused inside the attack it interrupts).
 */
export function openAttackIds(state: Pick<EncounterState, 'suspended'>): Set<string> {
  const out = new Set<string>();
  let s = state.suspended;
  while (s) {
    if (s.kind !== 'attack') break;
    if (s.attackId) out.add(s.attackId);
    s = s.parent ?? null;
  }
  return out;
}

/**
 * 0.8.317 (the 0.8.309 residual, "two swings split by a reroll window show as two log lines"): one attack is
 * ONE entry however many applied batches it spans — and nothing that happened after it is logged ahead of it.
 *
 * The projection runs once per applied batch, and an attack that pauses on a window finishes in a later one —
 * an elf's second Twin Strike swing, rerolled with Elven Accuracy, came out as a first entry with one swing and
 * a second with the other, and a window on the FIRST swing left an entry with no targets at all.
 *
 * `held` is the caller's queue (one per encounter, like `attackFacts`; updated in place): events waiting, in
 * the order they happened. What waits:
 *   • the parts of an attack that is still open (`openAttackIds`), until the batch that closes it;
 *   • once an open attack has RESOLVED a swing, everything after that swing — the attack's one entry will stand
 *     at that swing (`combatLogFromEvents` places an attack at its first resolution), so the death that swing
 *     caused, the window's own note, another attack, must not be written ahead of it;
 *   • any attack with a part in that waiting stretch, whole, so no attack is ever split across two entries.
 * An open attack that has not resolved anything yet holds only its own parts: what happens before its first
 * swing lands — the interrupt that answers it, the window's note — is logged before it, in its place.
 *
 * Returns the events to project now, in the order they happened.
 */
export function holdOpenAttacks(
  state: Pick<EncounterState, 'suspended'>, events: EncounterEvent[], held: EncounterEvent[],
): EncounterEvent[] {
  const combined = [...held, ...events];
  held.length = 0;
  const open = openAttackIds(state);
  if (!open.size) return combined;
  const firstResolved = combined.findIndex(e => e.body.type === 'AttackResolved' && open.has(e.body.attackId));
  const cut = firstResolved >= 0 ? firstResolved : combined.length;
  const waiting = new Set(open);
  for (let i = cut; i < combined.length; i++) {
    const id = attackIdOf(combined[i].body);
    if (id && ATTACK_PARTS.has(combined[i].body.type)) waiting.add(id);
  }
  const now: EncounterEvent[] = [];
  combined.forEach((e, i) => {
    const id = attackIdOf(e.body);
    const waits = i >= cut || (!!id && ATTACK_PARTS.has(e.body.type) && waiting.has(id));
    (waits ? held : now).push(e);
  });
  return now;
}

/**
 * Where an attack's one entry stands in the log: at its first RESOLVED swing, else at its first part. At the
 * declaration, an interrupt that answered the attack — and resolved before it — was logged after it (a
 * Riposte read as coming second); at the last swing, the death the first swing caused came before the attack
 * that caused it.
 */
function attackAnchors(events: EncounterEvent[]): Map<string, EncounterEvent> {
  const anchors = new Map<string, EncounterEvent>();
  const resolved = new Set<string>();
  for (const e of events) {
    const id = attackIdOf(e.body);
    if (!id || !ATTACK_PARTS.has(e.body.type)) continue;
    if (e.body.type === 'AttackResolved' && !resolved.has(id)) { anchors.set(id, e); resolved.add(id); continue; }
    if (!anchors.has(id)) anchors.set(id, e);
  }
  return anchors;
}

/**
 * `combatLogFromEvents`, but a throw costs only the part that threw.
 *
 * The mirror projected each applied batch in one call inside one try, so ONE event the projection could not
 * read dropped every entry of its batch — the attack, the damage, the room clearing — without a word at the
 * table (the one path found that can take attacks out of the log "at all", a user on Discord). On a throw the
 * batch is projected again attack by attack and event by event, and only what still throws is lost.
 */
export function combatLogFromEventsSafely(
  state: EncounterState, events: EncounterEvent[], opts: LogEntriesOptions = {},
  onError?: (e: unknown) => void,
): CombatLogDraft[] {
  // The memo is written as the batch is read; a throw halfway must not leave a swing counted twice.
  const facts = opts.attackFacts;
  const before = facts ? new Map([...facts].map(([k, v]) => [k, { ...v }])) : null;
  try {
    return combatLogFromEvents(state, events, opts);
  } catch (e) {
    onError?.(e);
  }
  if (facts && before) { facts.clear(); for (const [k, v] of before) facts.set(k, v); }
  // One chunk per attack (its parts together, where its entry stands — `attackAnchors`), one per other event.
  const byAttack = new Map<string, EncounterEvent[]>();
  for (const e of events) {
    const id = attackIdOf(e.body);
    if (!id || !ATTACK_PARTS.has(e.body.type)) continue;
    const list = byAttack.get(id);
    if (list) list.push(e); else byAttack.set(id, [e]);
  }
  const anchors = attackAnchors(events);
  const chunks: EncounterEvent[][] = [];
  for (const e of events) {
    const id = attackIdOf(e.body);
    if (id && ATTACK_PARTS.has(e.body.type)) {
      if (anchors.get(id) === e) chunks.push(byAttack.get(id) ?? [e]);
      continue;
    }
    chunks.push([e]);
  }
  const out: CombatLogDraft[] = [];
  for (const chunk of chunks) {
    try { out.push(...combatLogFromEvents(state, chunk, opts)); } catch (e) { onError?.(e); }
  }
  return out;
}

// ── The projection ────────────────────────────────────────────────────────

/**
 * Events → log drafts, in event order. Everything sharing an `attackId`
 * collapses into ONE `power` entry; every other event that has something
 * to say becomes its own entry. Unknown event types are skipped.
 */
export function combatLogFromEvents(
  state: EncounterState, events: EncounterEvent[], opts: LogEntriesOptions = {},
): CombatLogDraft[] {
  const side: Side = opts.side ?? 'party';
  const nameOf = opts.nameOf;
  const tokenIdOf = opts.tokenIdOf ?? ((id: string) => id);

  const rawName = (id: CombatantId | null | undefined): string =>
    (id ? (nameOf ? nameOf(id) : state.combatants[id]?.name ?? id) : '');
  const visible = (id: CombatantId | null | undefined): boolean => isVisibleTo(state, id, side);
  const publicName = (id: CombatantId | null | undefined): string => (visible(id) ? rawName(id) : UNSEEN_LABEL);
  const isPc = (id: CombatantId | null | undefined): boolean => {
    const c = id ? state.combatants[id] : null;
    return !!c && (c.kind === 'pc' || c.kind === 'companion');
  };

  const actorFor = (id: CombatantId | null | undefined): CombatLogEntry['actor'] => {
    if (!id) return { name: 'The dungeon', tokenId: null, side: 'enemy' };
    const hidden = !visible(id);
    return { name: hidden ? UNSEEN_LABEL : rawName(id), tokenId: hidden ? null : tokenIdOf(id), side: sideTag(state, id), hidden };
  };

  // Group by attackId; only groups with a declaration/resolution fold.
  const groups = new Map<string, EncounterEvent[]>();
  // What this batch learns about each attack, remembered for the batches after it.
  const facts = opts.attackFacts ?? new Map<string, { opportunity?: boolean; powerName?: string; swings?: number }>();
  for (const e of events) {
    const id = attackIdOf(e.body);
    if (!id) continue;
    const list = groups.get(id);
    if (list) list.push(e); else groups.set(id, [e]);
    if (e.body.type === 'OATaken') facts.set(id, { ...facts.get(id), opportunity: true });
    else if (e.body.type === 'AttackDeclared') facts.set(id, { ...facts.get(id), powerName: e.body.powerName });
  }
  const foldable = new Set<string>();
  for (const [id, list] of groups) {
    if (list.some(e => e.body.type === 'AttackDeclared' || e.body.type === 'AttackResolved')) foldable.add(id);
  }

  const emitted = new Set<string>();
  const out: CombatLogDraft[] = [];
  // 0.8.317: an attack's entry stands at its first resolved swing (see `attackAnchors`), not its declaration.
  const anchors = attackAnchors(events);

  for (const e of events) {
    const aid = attackIdOf(e.body);
    if (aid && foldable.has(aid) && ATTACK_PARTS.has(e.body.type)) {
      if (emitted.has(aid) || anchors.get(aid) !== e) continue;
      emitted.add(aid);
      out.push(...attackDraft(groups.get(aid) ?? [e]));
      continue;
    }
    const draft = simpleDraft(e);
    if (draft) out.push(draft);
  }
  return out;

  // ── one attack → one entry ──────────────────────────────────────────────
  function attackDraft(group: EncounterEvent[]): CombatLogDraft[] {
    const bodies = group.map(g => g.body);
    const declared = bodies.find(b => b.type === 'AttackDeclared') as Extract<EncounterEventBody, { type: 'AttackDeclared' }> | undefined;
    const resolved = bodies.filter(b => b.type === 'AttackResolved') as Array<Extract<EncounterEventBody, { type: 'AttackResolved' }>>;
    const allDamages = bodies.filter(b => b.type === 'DamageApplied') as Array<Extract<EncounterEventBody, { type: 'DamageApplied' }>>;
    const conds = bodies.filter(b => b.type === 'ConditionApplied') as Array<Extract<EncounterEventBody, { type: 'ConditionApplied' }>>;
    // 0.8.311 (oXsGoFyIZ4aINmzK57np; Discord): damage a RIDER dealt inside the attack — the monk's
    // flurry, a curse's dice, a mark's punishment — carries the rider's own label. It used to be summed into the
    // swing's number ("12 damage" where the card rolled 6 and the flurry 6), so the flurry read as never landing.
    // Each such packet is its own line now, named for what dealt it.
    const damageRolls = bodies.filter(b => b.type === 'RollMade' && b.kind === 'damage') as Array<Extract<EncounterEventBody, { type: 'RollMade' }>>;
    // 0.8.314: the same swing's critical dice and flat damage bonuses, to be printed after its dice.
    const damageExtras = bodies.filter(b => b.type === 'RollMade' && (b.kind === 'critDice' || b.kind === 'damageBonus')) as Array<Extract<EncounterEventBody, { type: 'RollMade' }>>;

    const attackerId = declared?.attackerId ?? resolved[0]?.attackerId ?? null;
    const powerId = declared?.powerId ?? resolved[0]?.powerId ?? '';
    const def = powerDefOf(state, attackerId, powerId);
    const ownName = (declared?.powerName ?? def?.name ?? '').toLowerCase().trim();
    // A rider that ROLLED ITS OWN DICE under its own name (the flurry's 6, a curse's d6s) is a separate thing the
    // table would announce; an item property's few points with no roll of their own (Lifestealer's 3 necrotic,
    // 0.8.308) ride the swing's number as before.
    const riderLabels = new Set(damageRolls.map(r => (r.label ?? '').toLowerCase().trim())
      .filter(l => !!l && !!ownName && l !== ownName && !l.startsWith(ownName) && !ownName.startsWith(l)));
    const isRiderDamage = (d: Extract<EncounterEventBody, { type: 'DamageApplied' }>): boolean =>
      riderLabels.has((d.label ?? '').toLowerCase().trim());
    const riderDamages = allDamages.filter(isRiderDamage);
    const damages = allDamages.filter(d => !isRiderDamage(d));
    // The id this whole group belongs to: the handle for the facts carried between
    // batches, and the stem of each row's `ref`.
    const groupId = attackIdOf(group[0].body);
    const known = groupId ? facts.get(groupId) : undefined;
    // Where this batch's swings sit in the WHOLE attack (see `attackFacts.swings`).
    const swingBase = known?.swings ?? 0;
    if (groupId && resolved.length > 0) facts.set(groupId, { ...known, swings: swingBase + resolved.length });
    const powerName = attackNamePrefix(bodies, def, { ...(known?.opportunity ? { opportunity: true } : {}) })
      + (declared?.powerName ?? known?.powerName ?? def?.name ?? powerId);

    // ONE ROW PER RESOLUTION, not one per creature (OqyqL5Df6erPDxmD7xON). Twin Strike's
    // two swings at one target folded into a single row that kept the FIRST outcome and
    // the SUM of the damage, so a miss-then-hit read "misses ... — 9 damage" and the
    // swing that finished the room had no line of its own. Rows follow the resolutions in
    // order; a creature that took damage or a condition with no resolution behind it (an
    // effect rider, a miss-damage line) gets one 'effect' row after them.
    type Row = {
      id: CombatantId;
      r: Extract<EncounterEventBody, { type: 'AttackResolved' }> | null;
      /** Where this row's resolution sits in the group; -1 for an effect row, which is
       *  the home for anything that landed before a swing existed. */
      at: number;
      dmg: Array<Extract<EncounterEventBody, { type: 'DamageApplied' }>>;
    };
    const rows: Row[] = [];
    for (const r of resolved) rows.push({ id: r.targetId, r, at: bodies.indexOf(r), dmg: [] });
    const resolvedIds = new Set(resolved.map(r => r.targetId));
    const addEffectRow = (id: CombatantId): void => {
      if (resolvedIds.has(id) || rows.some(x => x.id === id && !x.r)) return;
      rows.push({ id, r: null, at: -1, dmg: [] });
    };
    for (const d of damages) addEffectRow(d.targetId);
    for (const c of conds) addEffectRow(c.targetId);

    // Damage belongs to the LAST swing at that creature that had already resolved when it
    // landed — which is what makes Twin Strike's second hit carry its own 9 while a "half
    // damage on a miss" line stays on the miss it came from. Anything that landed before
    // any swing (a rider, a lifesteal tick) goes to that creature's first row.
    for (const d of damages) {
      const at = bodies.indexOf(d);
      const mine = rows.filter(x => x.id === d.targetId);
      const row = [...mine].reverse().find(x => x.at >= 0 && x.at < at) ?? mine[0];
      if (row) row.dmg.push(d);
    }

    const targets: CombatLogTarget[] = [];
    const privTargets: CombatLogDmPrivate['targets'] = [];
    /** Damage the attacker did to ITSELF with no resolution behind it: its own lines. */
    const spare: CombatLogDraft[] = [];
    // 0.8.317: an attacker the reading side cannot see keeps its damage dice and bonus labels off the public
    // row — the seats' feed withholds that RollMade (redact.ts) — and the DM reads them in the private math.
    const attackerUnseen = !!attackerId && !visible(attackerId);
    for (const d of riderDamages) {
      const own = simpleDraft({ ...group[0], body: d });
      if (own) {
        // The rider's own dice, when the batch carries them (a flat "6" for a flurry, "2d6" for a curse).
        const rm = damageRolls.find(r => (r.label ?? '').toLowerCase().trim() === (d.label ?? '').toLowerCase().trim());
        if (rm && own.entry.targets?.[0]) {
          if (!own.entry.actor.hidden) own.entry.targets[0].roll = rollText(rm);
          else {
            const priv = own.dmPrivate ?? { targets: [] };
            const row = priv.targets.find(x => x.tokenId === tokenIdOf(d.targetId));
            if (row) row.roll = rollText(rm);
            else priv.targets.push({ tokenId: tokenIdOf(d.targetId), name: rawName(d.targetId), roll: rollText(rm) });
            own.dmPrivate = priv;
          }
        }
        spare.push(own);
      }
    }

    for (let i = 0; i < rows.length; i++) {
      const { id, r } = rows[i];
      const share = rows[i].dmg;
      const moreRowsForId = rows.slice(i + 1).some(x => x.id === id);
      const total = share.reduce((s, x) => s + x.amount, 0);
      // A row's damage TYPE is the type of ALL of it, or nothing: a 3-point necrotic
      // rider used to put its name on the 24 points it rode along with
      // (f50b6FAzLoPcBgOxRjCN).
      const kinds = new Set(share.flatMap(x => x.damageType));
      const anyUntyped = share.some(x => x.damageType.length === 0);
      const type = !anyUntyped && kinds.size === 1 ? [...kinds][0] : null;
      const labels = moreRowsForId ? [] : conds.filter(x => x.targetId === id).map(conditionLabel);
      const steps = share.length > 0 ? intakeSteps(share[0].intake) : [];

      // The ATTACKER is not a target of its own attack. A rider that costs its user hit
      // points (Vicious Assault's rage drawback) arrived as a second "target" row on the
      // swing, and the reporter read their own 11 points as the enemy hitting back
      // (f50b6FAzLoPcBgOxRjCN). Those get their own lines, named for the rider.
      if (!r && id === attackerId && share.length > 0) {
        for (const d of share) {
          const own = simpleDraft({ ...group[0], body: d });
          if (own) spare.push(own);
        }
        continue;
      }

      // WHICH SWING this row is. Two rows of a two-swing card name the same creature
      // and the panel's private lookup went by token id, so both showed the first
      // swing's numbers; matching by NAME — which it falls back to — put one monster's
      // math under another of the same name. The private row below carries the same
      // string, so the two are paired by the resolution itself.
      const ref = groupId && r ? `${groupId}#${swingBase + resolved.indexOf(r)}` : null;
      /** This swing's damage dice, when the batch carries them — public for a seen attacker (below). */
      let swingRoll: string | null = null;

      if (visible(id)) {
        const t: CombatLogTarget = {
          name: rawName(id),
          tokenId: tokenIdOf(id),
          side: sideTag(state, id),
          outcome: r ? (r.outcome === 'autoMiss' ? 'miss' : r.outcome) : 'effect',
          damage: total > 0 ? { total, type } : null,
          ...(ref ? { ref } : {}),
        };
        if (labels.length > 0) t.conditions = labels;
        // 0.8.348 (D-REROLL): a swing whose d20 was rerolled says so on its one row — "rerolled 4 → 17" (the naturals; the
        // totals and the defence stay DM math). An unseen attacker's dice stay off the public row.
        if (r && !attackerUnseen) { const rr = rerollTextOf(bodies, resolved, r); if (rr) t.reroll = rr; }
        // 0.8.351 (F-MISC): the misc number on this roll — "by hand +2" — on the public row.
        // 0.8.353 (F-SCHED2, F-MISC's owed item): an ENEMY attacker's too (the DM's number on a monster's swing, now
        // that the DM can set one for an engine-played monster): the table sees that the DM leaned on the roll, as it
        // sees the reroll naturals. Its total and the defence stay DM math. An attacker the reading side cannot see
        // keeps it off the row, as before.
        if (r && !attackerUnseen) { const bh = byHandTextOf(r.terms); if (bh) t.byHand = bh; }
        // PC intake is table-public; monster intake is DM math.
        if (isPc(id) && steps.length > 0) t.intake = steps;
        // 0.8.367 (lane N, EEFq99od): but WHY a hit did less (or more) is said on the row, for every creature.
        { const why = share.map(x => damageReasonText(x.intake)).filter((x): x is string => !!x); if (why.length) t.reducedBy = why.join('; '); }
        // 0.8.311: the damage dice behind this swing's number — the first damage roll after this resolution
        // and before the next one, carrying the power's own label. Party-public: the attack roll stays DM math.
        if (r) {
          // The dice are rolled before the resolution is judged, so the swing's damage roll sits between the
          // previous resolution and the next one — on either side of this one.
          const at = bodies.indexOf(r);
          const prev = Math.max(...resolved.map(x => bodies.indexOf(x)).filter(i => i < at), -1);
          const next = Math.min(...resolved.map(x => bodies.indexOf(x)).filter(i => i > at), Infinity);
          let rm = damageRolls.find(x => { const i = bodies.indexOf(x); return i > prev && i < next && !isRiderDamage({ label: x.label } as Extract<EncounterEventBody, { type: 'DamageApplied' }>); });
          // 0.8.318 (tracker husVt8HhM8opz9xFBh6W — Wall of Smoke): an area attack rolls its damage ONCE
          // for every creature it hits, so a later target's window holds no roll of its own and took whatever number
          // followed (an Effect line's flat damage read as "4 = 4"). A hit that took damage shows the attack's one roll.
          let sharedRoll = false;
          if (!rm && total > 0 && (r.outcome === 'hit' || r.outcome === 'crit')) {
            rm = [...damageRolls].reverse().find(x => { const i = bodies.indexOf(x); return i < at && !isRiderDamage({ label: x.label } as Extract<EncounterEventBody, { type: 'DamageApplied' }>); });
            sharedRoll = !!rm;
          }
          // 0.8.314: the crit dice and flat bonuses of THIS swing — the ones rolled after its own dice and
          // before this swing is done with. A swing rolls its damage BEFORE its own resolution is emitted, so
          // the window has to close at THIS resolution, not at the next one: bounded at `next`, a two-swing
          // card's first row swallowed the second swing's bonus ("+2 Weapon Focus = 7, +2 Weapon Focus = 9")
          // and the second row was left with no dice at all.
          if (rm) {
            const at0 = bodies.indexOf(rm);
            const hi = at0 < at ? at : next;
            // A shared roll's extras belong to the swing that rolled it (a crit's dice are that creature's).
            swingRoll = sharedRoll ? rollText(rm) : rollTextWithExtras(rm, damageExtras.filter(x => { const i = bodies.indexOf(x); return i > at0 && i < hi; }));
            if (!attackerUnseen) t.roll = swingRoll;
          }
        }
        targets.push(t);
      }

      const priv: CombatLogDmPrivate['targets'][number] = { tokenId: tokenIdOf(id), name: rawName(id), ...(ref ? { ref } : {}) };
      if (r) {
        priv.attackRoll = {
          d20: r.natural,
          bonus: r.total - r.natural,
          total: r.total,
          vsDefense: DEFENSE_WORD[r.vsDefense] ?? r.vsDefense,
          defenseValue: r.defenseValue,
          situational: situationalTotal(r.terms),
          outcome: r.outcome,
          terms: r.terms.map(t => ({ label: t.label, value: t.value, ...(t.type ? { type: t.type } : {}) })),
        };
      }
      if (!isPc(id) && steps.length > 0) priv.intake = steps;
      if (attackerUnseen && swingRoll) priv.roll = swingRoll;
      if (priv.attackRoll || priv.intake || priv.roll) privTargets.push(priv);
    }

    const targeting = targetingOf(def);
    const entry: CombatLogDraft['entry'] = {
      round: group[0].round,
      kind: 'power',
      actor: actorFor(attackerId),
      power: { name: powerName, usage: usageTag(def) },
      targeting,
      targets,
    };
    const dmPrivate: CombatLogDmPrivate | null = privTargets.length > 0
      ? { actor: { name: rawName(attackerId), tokenId: attackerId ? tokenIdOf(attackerId) : null }, targets: privTargets }
      : null;
    return [{ entry, dmPrivate }, ...spare];
  }

  // ── everything else → one entry per described event ─────────────────────
  function simpleDraft(e: EncounterEvent): CombatLogDraft | null {
    const line = describeEvent(state, e, { side, ...(nameOf ? { nameOf } : {}) });
    if (!line) return null;
    const b = e.body;
    const kind: CombatLogKind = TYPE_KIND[b.type] ?? KIND_MAP[line.kind];
    const entry: CombatLogDraft['entry'] = {
      round: e.round,
      kind,
      actor: actorFor(line.actorId ?? line.targetId ?? null),
      note: line.text,
    };
    let dmPrivate: CombatLogDmPrivate | null = null;

    switch (b.type) {
      case 'Healed': {
        entry.actor = actorFor(b.sourceId ?? b.targetId);
        entry.targets = [{ name: publicName(b.targetId), tokenId: tokenIdOf(b.targetId), side: sideTag(state, b.targetId), outcome: 'effect' }];
        entry.note = `regains ${b.amount} hp${b.surgeSpent ? ' (surge spent)' : ''}`;
        if (b.label) entry.power = { name: b.label, usage: null };
        break;
      }
      case 'SaveRolled':
        entry.check = { skill: 'Saving throw', total: b.total, dc: 10, success: b.success };
        break;
      case 'DeathSave':
        entry.check = { skill: 'Death save', total: b.total, dc: 10, success: b.result !== 'fail' };
        break;
      case 'SkillChecked':
        entry.check = { skill: b.skill, total: b.total, dc: b.dc ?? null, success: b.success ?? null };
        break;
      case 'OngoingTicked':
        entry.targets = [{ name: publicName(b.combatantId), tokenId: tokenIdOf(b.combatantId), side: sideTag(state, b.combatantId), outcome: 'effect', damage: { total: b.amount, type: b.damageType || null } }];
        break;
      case 'DamageApplied': {
        // Damage outside an attack (a zone tick, a hazard, an aura).
        const steps = intakeSteps(b.intake);
        const t: CombatLogTarget = {
          name: publicName(b.targetId), tokenId: tokenIdOf(b.targetId), side: sideTag(state, b.targetId),
          outcome: 'effect', damage: b.amount > 0 ? { total: b.amount, type: b.damageType[0] ?? null } : null,
        };
        if (isPc(b.targetId) && steps.length > 0) t.intake = steps;
        { const why = damageReasonText(b.intake); if (why) t.reducedBy = why; }
        entry.targets = [t];
        entry.actor = actorFor(b.sourceId);
        // Preserve the persisted cause without exposing a fog-hidden source.
        // The actor remains "Something in the dark" while the table can see
        // that Burning Song, a hazard, or another named effect dealt the damage.
        if (b.label) entry.power = { name: b.label, usage: null };
        if (!isPc(b.targetId) && steps.length > 0) {
          dmPrivate = { targets: [{ tokenId: tokenIdOf(b.targetId), name: rawName(b.targetId), intake: steps }] };
        }
        break;
      }
      case 'ConditionApplied':
        entry.targets = [{ name: publicName(b.targetId), tokenId: tokenIdOf(b.targetId), side: sideTag(state, b.targetId), outcome: 'effect', conditions: [conditionLabel(b)] }];
        break;
      default:
        break;
    }
    return { entry, dmPrivate };
  }
}
