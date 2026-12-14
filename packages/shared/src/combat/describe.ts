/**
 * 4e Encounter Engine — the announcer.
 *
 * A pure projection of `EncounterEvent`s to short, hand-authored table
 * lines ("Goblin Cutter — Bite vs Borin: 22 vs AC — HIT"). No narrative
 * invention: every line is a template over the event's own fields.
 *
 * Spoiler rules mirror view.ts (§3.17): the reader side never learns the
 * hit points or defence VALUES of the other side, and never hears about
 * a creature it has not seen — an unseen attacker is "Something in the
 * dark". `state` is the state AFTER the events, so wound state, names and
 * `seenBy` read post-hoc ("once seen, always seen").
 *
 * Companion module: logEntries.ts turns the same events into structured
 * CombatLogEntry documents for the session log panel.
 */

import { miscDefenseLine } from './miscModifiers.js';
import { lootDeltaWords } from './engine/loot.js';
import type {
  Combatant, CombatantId, ConditionInstance, DefenseKey, Duration, EncounterEvent,
  EncounterState, PowerDef, RollTerm, Side,
} from './types.js';
import { CONDITION_LABELS, againstPhrase, hiddenFromSide } from './conditions.js';
import { durationLabel } from './durations.js';
import { noteFamilyOf } from './families.js';

// ── Public shapes ─────────────────────────────────────────────────────────

export type LogTone = 'info' | 'good' | 'bad' | 'hit' | 'miss' | 'crit' | 'warn';

export type LogKind =
  | 'attack' | 'damage' | 'heal' | 'condition' | 'move' | 'turn' | 'phase'
  | 'roll' | 'door' | 'trap' | 'rest' | 'decision' | 'note';

export interface LogLine {
  text: string;
  tone: LogTone;
  kind: LogKind;
  actorId?: string | null;
  targetId?: string | null;
  attackId?: string;
  seq: number;
  round: number;
}

export interface DescribeOptions {
  /** Whose eyes: the side that reads the line (default 'party'). */
  side?: Side;
  /** Name override (defaults to the combatant's name, then its id). */
  nameOf?: (id: string) => string;
}

/** What an unseen creature is called in a public line. */
export const UNSEEN_LABEL = 'Something in the dark';

// ── Visibility (the spoiler gate) ─────────────────────────────────────────

/** Can `side` see this combatant at all? Own side always; others once
 *  `seenBy` records them and while they are not hidden (as view.ts). */
export function isVisibleTo(state: EncounterState, id: CombatantId | null | undefined, side: Side): boolean {
  if (!id) return false;
  const c = state.combatants[id];
  if (!c) return true; // gone from the state: nothing left to protect
  if (c.side === side) return true;
  if (!c.status.seenBy.includes(side)) return false;
  return !hiddenFromSide(state, c, side);
}

/** The name a reader on `side` is allowed to hear for this combatant. */
export function displayNameFor(
  state: EncounterState, id: CombatantId | null | undefined, side: Side, nameOf?: (id: string) => string,
): string {
  if (!id) return UNSEEN_LABEL;
  if (!isVisibleTo(state, id, side)) return UNSEEN_LABEL;
  return nameOf ? nameOf(id) : state.combatants[id]?.name ?? id;
}

/** The power definition behind a PowerId, wherever it lives. */
export function powerDefOf(state: EncounterState, actorId: CombatantId | null | undefined, powerId: string): PowerDef | null {
  const actor = actorId ? state.combatants[actorId] : null;
  const own = actor?.powers.find(p => p.def.id === powerId);
  if (own) return own.def;
  for (const c of Object.values(state.combatants)) {
    const p = c.powers.find(x => x.def.id === powerId);
    if (p) return p.def;
  }
  for (const o of Object.values(state.objects)) {
    if (o.trap?.power?.id === powerId) return o.trap.power;
  }
  for (const cj of state.conjurations) {
    if (cj.attack?.id === powerId) return cj.attack;
  }
  return null;
}

// ── Small word helpers ────────────────────────────────────────────────────

const DEFENSE_WORD: Record<DefenseKey, string> = { ac: 'AC', fort: 'Fortitude', ref: 'Reflex', will: 'Will' };

function poss(name: string): string {
  return name.endsWith('s') ? `${name}'` : `${name}'s`;
}

function sq(n: number): string {
  return `${n} square${n === 1 ? '' : 's'}`;
}

function listJoin(parts: string[]): string {
  if (parts.length === 0) return '';
  if (parts.length === 1) return parts[0];
  return `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`;
}

/** "fire", "fire and radiant", "" — always leading-space ready. */
function typeWords(types: string[]): string {
  const clean = types.filter(Boolean);
  return clean.length > 0 ? `${listJoin(clean)} ` : '';
}

/** 'combatChallenge' → 'Combat Challenge'. */
function humanize(key: string | null | undefined): string {
  if (!key) return '';
  const spaced = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

const DESIGNATION_WORD: Record<string, string> = {
  quarry: "Hunter's Quarry", curse: "Warlock's Curse", oath: 'Oath of Enmity', shroud: 'Shroud',
};

const END_REASON_WORD: Record<string, string> = {
  save: 'saved', expired: 'expired', removed: 'removed', sourceDown: 'source down',
  encounterEnd: 'encounter over', superseded: 'replaced', stoodUp: 'stood up', escaped: 'escaped',
  notSustained: 'not sustained', rest: 'rest', stabilized: 'stabilized', healed: 'healed',
  grabberMoved: 'grabber moved', actionRecovery: 'action recovery', effect: 'ended', moved: 'moved',
  spent: 'used up', passed: 'let pass',
};

const MOVE_VERB: Record<string, string> = {
  walk: 'moves', shift: 'shifts', run: 'runs', crawl: 'crawls', fly: 'flies',
  swim: 'swims', climb: 'climbs', teleport: 'teleports',
};

const FORCED_VERB: Record<string, string> = { push: 'pushed', pull: 'pulled', slide: 'slid' };

// ── Describe context ──────────────────────────────────────────────────────

interface Ctx {
  state: EncounterState;
  side: Side;
  /** Redacted name (UNSEEN_LABEL when the reader cannot see the creature). */
  name(id: CombatantId | null | undefined): string;
  /** Never redacted — for own-side numbers and DM channels. */
  raw(id: CombatantId | null | undefined): string;
  visible(id: CombatantId | null | undefined): boolean;
  own(id: CombatantId | null | undefined): boolean;
  at(id: CombatantId | null | undefined): Combatant | null;
}

function makeCtx(state: EncounterState, opts?: DescribeOptions): Ctx {
  const side: Side = opts?.side ?? 'party';
  const nameOf = opts?.nameOf;
  return {
    state, side,
    name: id => displayNameFor(state, id, side, nameOf),
    raw: id => (id ? (nameOf ? nameOf(id) : state.combatants[id]?.name ?? id) : ''),
    visible: id => isVisibleTo(state, id, side),
    own: id => (id ? state.combatants[id]?.side === side : false),
    at: id => (id ? state.combatants[id] ?? null : null),
  };
}

/** "Goblin Cutter and Goblin Hexer" / "5 enemies" / UNSEEN_LABEL. */
function groupPhrase(ctx: Ctx, ids: CombatantId[]): { text: string; plural: boolean } {
  const seen = ids.filter(id => ctx.visible(id));
  if (seen.length === 0) return { text: UNSEEN_LABEL, plural: false };
  if (seen.length <= 3) return { text: listJoin(seen.map(id => ctx.name(id))), plural: seen.length > 1 };
  const side = ctx.at(seen[0])?.side;
  return { text: `${ids.length} ${side === ctx.side ? 'allies' : 'enemies'}`, plural: true };
}

function conditionText(ctx: Ctx, inst: ConditionInstance | null, kind: ConditionInstance['kind'], duration: Duration, label: string, target: string): string {
  const dur = durationLabel(duration, id => ctx.name(id));
  const tail = dur ? ` ${dur}` : '';
  const data = inst?.data;
  switch (kind) {
    case 'ongoing':
      return `${target} takes ongoing ${data?.amount ?? '?'} ${data?.damageType ?? ''}`.replace(/\s+$/, '') + tail;
    case 'regeneration':
      return `${target} gains regeneration ${data?.amount ?? '?'}${tail}`;
    case 'resist':
      return `${target} gains resist ${data?.value ?? '?'} ${data?.damageType ?? 'all'}${tail}`;
    case 'vulnerable':
      return `${target} gains vulnerable ${data?.value ?? '?'} ${data?.damageType ?? 'all'}${tail}`;
    case 'defenseBonus': {
      const which = data?.which === 'all' || !data?.which ? 'all defences' : (data.which as DefenseKey[]).map(k => DEFENSE_WORD[k]).join('/');
      const v = data?.value ?? 0;
      // 0.8.342 (Mark of the Vigilante): the bonus's scope is part of what it is — "+2 to all defences against opportunity
      // attacks provoked by moving", never "+2 to all defences" alone (the engine applies it only there).
      const scope = againstPhrase(data?.against, data?.vsId ? ctx.name(data.vsId) : null);
      return `${target} gains ${v >= 0 ? '+' : ''}${v} to ${which}${scope ? ` ${scope}` : ''}${tail}`;
    }
    case 'attackBonus':
    case 'attackPenalty': {
      const v = data?.value ?? 0;
      return `${target} gains ${v >= 0 ? '+' : ''}${v} to attack rolls${tail}`;
    }
    case 'modifier': {
      // 0.8.342: a timed modifier says what it adds to and where ("+3 to attack rolls with opportunity attacks against
      // the orc" — Unbalancing Attack); it had read "<name> is bonus".
      const m = data?.modifiers?.[0];
      const word = m ? ({ attack: 'attack rolls', damage: 'damage rolls', defense: 'defences', save: 'saving throws', speed: 'speed', skill: `${m.skill ?? 'skill'} checks`, initiative: 'initiative', healing: 'healing' } as Record<string, string>)[m.applies] : undefined;
      if (!m || !word) return `${target} is ${CONDITION_LABELS[kind].toLowerCase()}${tail}`;
      const vsName = data?.vsId ? ctx.name(data.vsId) : null;
      const opp = m.predicate?.kind === 'opportunityAttack' ? ' with opportunity attacks' : '';
      const scope = againstPhrase(m.against, vsName);
      return `${target} gains ${m.value >= 0 ? '+' : ''}${m.value} to ${word}${opp}${scope ? ` ${scope}` : ''}${tail}`;
    }
    case 'custom':
      return `${target}: ${data?.text ?? label}${tail}`;
    default:
      return `${target} is ${CONDITION_LABELS[kind].toLowerCase()}${tail}`;
  }
}

// ── The describer ─────────────────────────────────────────────────────────

/**
 * One event → one line, or null when the event is noise, is covered by a
 * sibling event, or is only about a creature this side has not seen.
 * Total by construction: an unknown event type returns null.
 */
export function describeEvent(state: EncounterState, e: EncounterEvent, opts?: DescribeOptions): LogLine | null {
  const ctx = makeCtx(state, opts);
  const b = e.body;
  const mk = (text: string, tone: LogTone, kind: LogKind, ids: Partial<Pick<LogLine, 'actorId' | 'targetId' | 'attackId'>> = {}): LogLine =>
    ({ text, tone, kind, seq: e.seq, round: e.round, ...ids });

  switch (b.type) {
    // ── noise ────────────────────────────────────────────────────────────
    case 'CommandExecuted':
    case 'CommandRejected':
    case 'MoveStep':
    case 'ActionSpent':
    case 'ExplorationTick':
    case 'AuraTicked':
    case 'ZoneTicked':
    case 'OrderSet':
    case 'TurnEnded':
    case 'PowerExpended':
    case 'ReactionWindow':
    case 'AttackPaused':
    case 'AttackResumed':
      return null;

    // ── phase and rounds ─────────────────────────────────────────────────
    case 'PhaseChanged': {
      switch (b.to) {
        case 'combat': return mk('Combat begins!', 'info', 'phase');
        case 'surprise': return mk('Surprise!', 'warn', 'phase');
        case 'cleared': return mk('The room falls silent.', 'good', 'phase');
        case 'exploration': return mk('Exploring.', 'info', 'phase');
        case 'ended': return mk('The encounter is over.', 'info', 'phase');
        default: return null;
      }
    }
    case 'RoundStarted':
      return mk(`Round ${b.round}.`, 'info', 'turn');
    case 'TurnStarted': {
      if (!ctx.visible(b.combatantId)) return null;
      return mk(`Round ${b.round} — ${poss(ctx.name(b.combatantId))} turn.`, 'info', 'turn', { actorId: b.combatantId });
    }

    // ── awareness ────────────────────────────────────────────────────────
    case 'Alerted': {
      if (b.combatantIds.length === 0) return null;
      const g = groupPhrase(ctx, b.combatantIds);
      return mk(`${g.text} ${g.plural ? 'are' : 'is'} alerted!`, 'warn', 'phase');
    }
    case 'Wary':
      return mk('Something stirs beyond the door.', 'warn', 'phase');
    case 'Seen': {
      if (b.bySide !== ctx.side) return null;
      // S10 (D11): the attack's own line says "from the dark"; a second "Spotted" line would be noise.
      if (b.how === 'attacked') return null;
      return mk(`Spotted: ${ctx.name(b.combatantId)}.`, 'warn', 'note', { targetId: b.combatantId });
    }
    case 'DoorWardLifted':
      return mk('The ward on the far door fades — every room is cleared, and it opens like any other.', 'good', 'phase');
    case 'Surprise': {
      const g = groupPhrase(ctx, b.surprisedIds);
      return mk(`${g.text} ${g.plural ? 'are' : 'is'} surprised!`, b.surprisingSide === ctx.side ? 'good' : 'bad', 'phase');
    }
    case 'Hidden':
      return ctx.visible(b.combatantId) ? mk(`${ctx.name(b.combatantId)} is hidden.`, 'info', 'note', { actorId: b.combatantId }) : null;
    case 'Revealed':
      return ctx.visible(b.combatantId) ? mk(`${ctx.name(b.combatantId)} is revealed (${b.reason}).`, 'info', 'note', { actorId: b.combatantId }) : null;
    case 'Jumped':
      return ctx.visible(b.combatantId) ? mk(`${ctx.name(b.combatantId)} jumps ${b.squares} square${b.squares === 1 ? '' : 's'} (Athletics ${b.total}${b.runningStart ? ', running start' : ''}${b.cleared ? '' : ' — falls short'}).`, b.cleared ? 'info' : 'warn', 'note', { actorId: b.combatantId }) : null;
    case 'ConjurationDamaged':
      return mk(`${b.amount} damage to the conjuration${b.destroyed ? ' — destroyed' : ''}.`, b.destroyed ? 'good' : 'info', 'note', {});
    case 'AttackRedirected':
      return mk(`${ctx.name(b.byId)} redirects the attack from ${ctx.name(b.fromId)} to ${ctx.name(b.toId)}.`, 'warn', 'note', { actorId: b.byId });
    case 'AttackLost':
      return mk(`${ctx.name(b.attackerId)}'s attack on ${ctx.name(b.targetId)} is lost — ${b.reason}.`, 'warn', 'note', { actorId: b.attackerId });

    // ── initiative ───────────────────────────────────────────────────────
    case 'InitiativeRolled': {
      if (!ctx.visible(b.combatantId)) return null;
      const who = ctx.name(b.combatantId);
      if (ctx.own(b.combatantId)) {
        return mk(`${who} rolls initiative: ${b.value} (d20 ${b.natural} + ${b.bonus})`, 'info', 'roll', { actorId: b.combatantId });
      }
      return mk(`${who} rolls initiative: ${b.value}`, 'info', 'roll', { actorId: b.combatantId });
    }

    // ── movement ─────────────────────────────────────────────────────────
    case 'Moved': {
      if (!ctx.visible(b.combatantId)) return null;
      if (b.mode === 'shift') return null; // the Shifted event carries it
      if (b.squares === 0 && b.mode !== 'teleport') return null;
      const verb = MOVE_VERB[b.mode] ?? 'moves';
      const provokes = b.provoked.filter(id => ctx.visible(id)).map(id => ctx.name(id));
      const tail = provokes.length > 0 ? ` (provokes from ${listJoin(provokes)})` : '';
      // 0.8.348 (F-ALT): a flight that climbed or dived says where it ended up — "flies to (6,3) at height 2".
      if (b.altitude != null) return mk(`${ctx.name(b.combatantId)} flies to (${b.to.x},${b.to.y}) ${b.altitude > 0 ? `at height ${b.altitude}` : 'and lands'} (${sq(b.squares)})${tail}`, 'info', 'move', { actorId: b.combatantId });
      return mk(`${ctx.name(b.combatantId)} ${verb} ${sq(b.squares)}${tail}`, 'info', 'move', { actorId: b.combatantId });
    }
    case 'Shifted':
      if (!ctx.visible(b.combatantId)) return null;
      return mk(`${ctx.name(b.combatantId)} shifts ${sq(b.squares)}`, 'info', 'move', { actorId: b.combatantId });
    case 'Teleported':
      if (!ctx.visible(b.combatantId)) return null;
      return mk(`${ctx.name(b.combatantId)} teleports.`, 'info', 'move', { actorId: b.combatantId });
    case 'Charged': {
      if (!ctx.visible(b.combatantId) && !ctx.visible(b.targetId)) return null;
      return mk(`${ctx.name(b.combatantId)} charges ${ctx.name(b.targetId)}!`, 'info', 'move', { actorId: b.combatantId, targetId: b.targetId });
    }
    case 'StoodUp':
      if (!ctx.visible(b.combatantId)) return null;
      return mk(`${ctx.name(b.combatantId)} stands up.`, 'info', 'move', { actorId: b.combatantId });
    case 'ForcedMoved': {
      if (!ctx.visible(b.targetId)) return null;
      const verb = FORCED_VERB[b.move] ?? 'moved';
      const label = b.label && b.label !== 'damage' ? ` (${b.label})` : '';
      const hazard = b.intoHazard ? ' — into the hazard!' : '';
      return mk(`${ctx.name(b.targetId)} is ${verb} ${sq(b.squares)}${label}${hazard}`, ctx.own(b.targetId) ? 'bad' : 'info', 'move', { actorId: b.sourceId, targetId: b.targetId });
    }
    case 'Fell': {
      if (!ctx.visible(b.combatantId)) return null;
      const dmg = b.damage > 0 ? ` and takes ${b.damage} damage` : '';
      return mk(`${ctx.name(b.combatantId)} falls ${sq(b.squares)}${dmg}.`, ctx.own(b.combatantId) ? 'bad' : 'info', 'move', { targetId: b.combatantId });
    }
    case 'HazardEntered':
      if (!ctx.visible(b.combatantId)) return null;
      return mk(`${ctx.name(b.combatantId)} enters hindering terrain${b.forced ? ' (forced)' : ''}.`, ctx.own(b.combatantId) ? 'bad' : 'info', 'move', { actorId: b.combatantId });
    case 'Grabbed':
      if (!ctx.visible(b.targetId) && !ctx.visible(b.byId)) return null;
      return mk(`${ctx.name(b.byId)} grabs ${ctx.name(b.targetId)}.`, ctx.own(b.targetId) ? 'bad' : 'hit', 'condition', { actorId: b.byId, targetId: b.targetId });
    case 'GrabReleased':
      if (!ctx.visible(b.targetId)) return null;
      return mk(`${ctx.name(b.byId)} releases ${ctx.name(b.targetId)} (${b.reason}).`, 'info', 'condition', { actorId: b.byId, targetId: b.targetId });
    case 'GrabEscaped': {
      if (!ctx.visible(b.combatantId)) return null;
      const how = `${humanize(b.skill)} ${b.total} vs DC ${b.dc}`;
      return mk(b.success
        ? `${ctx.name(b.combatantId)} escapes ${poss(ctx.name(b.fromId))} grab (${how}).`
        : `${ctx.name(b.combatantId)} fails to escape ${poss(ctx.name(b.fromId))} grab (${how}).`,
      b.success ? 'good' : 'info', 'condition', { actorId: b.combatantId });
    }

    // ── attacks ──────────────────────────────────────────────────────────
    case 'AttackDeclared': {
      // S10 (D11): an attacker nobody had seen names itself and its distance as it strikes.
      if (b.fromTheDark != null && b.targetIds.some(id => ctx.own(id) || ctx.at(id)?.side === ctx.side)) {
        const n = b.fromTheDark;
        return mk(`${ctx.name(b.attackerId)} attacks from the dark — ${n} square${n === 1 ? '' : 's'} away.`, 'warn', 'attack', { actorId: b.attackerId, attackId: b.attackId });
      }
      // AttackResolved carries the roll; only an empty area is worth a line.
      if (b.targetIds.length > 0) return null;
      if (b.kind !== 'close' && b.kind !== 'area') return null;
      if (!ctx.visible(b.attackerId)) return null;
      return mk(`${ctx.name(b.attackerId)} uses ${b.powerName} — nobody in the area`, 'miss', 'attack', { actorId: b.attackerId, attackId: b.attackId });
    }
    case 'AttackResolved': {
      if (!ctx.visible(b.attackerId) && !ctx.visible(b.targetId)) return null;
      const name = powerDefOf(state, b.attackerId, b.powerId)?.name ?? b.powerId;
      const head = `${ctx.name(b.attackerId)} — ${name} vs ${ctx.name(b.targetId)}`;
      const ca = b.ca ? ' (combat advantage)' : '';
      const ownTarget = ctx.own(b.targetId);
      if (b.outcome === 'autoMiss') {
        return mk(`${head}: natural 1 — automatic miss`, 'miss', 'attack', { actorId: b.attackerId, targetId: b.targetId, attackId: b.attackId });
      }
      const word = b.outcome === 'crit' ? 'CRIT!' : b.outcome === 'hit' ? 'HIT' : 'MISS';
      const tone: LogTone = b.outcome === 'miss' ? 'miss' : ownTarget ? 'bad' : b.outcome === 'crit' ? 'crit' : 'hit';
      return mk(`${head}: ${b.total} vs ${DEFENSE_WORD[b.vsDefense]} — ${word}${ca}`, tone, 'attack', { actorId: b.attackerId, targetId: b.targetId, attackId: b.attackId });
    }
    case 'DamageApplied': {
      if (!ctx.visible(b.targetId)) return null;
      const who = ctx.name(b.targetId);
      const ownTarget = ctx.own(b.targetId);
      if (b.intake.immune) {
        return mk(`${who} is immune to ${typeWords(b.damageType)}damage — no damage.`, 'good', 'damage', { actorId: b.sourceId, targetId: b.targetId, attackId: b.attackId });
      }
      const notes: string[] = [];
      if (b.intake.vulnerable > 0) notes.push(`+${b.intake.vulnerable} vulnerable`);
      if (b.intake.resisted > 0) notes.push(`${b.intake.resisted} resisted`);
      if (b.intake.halved > 0) notes.push('halved');
      if (b.intake.tempAbsorbed > 0) notes.push(`temp hp absorbed ${b.intake.tempAbsorbed}`);
      const tail = notes.length > 0 ? ` (${notes.join(', ')})` : '';
      // Threshold crossing only: "bloodied" is news once, not every hit.
      const target = ctx.at(b.targetId);
      const crossed = !!target && b.bloodied && b.hpAfter + b.amount > target.bloodiedValue && b.hpAfter > 0;
      const bloodied = crossed ? ' — bloodied' : '';
      return mk(`${who} takes ${b.amount} ${typeWords(b.damageType)}damage${tail}${bloodied}`,
        ownTarget ? 'bad' : 'hit', 'damage', { actorId: b.sourceId, targetId: b.targetId, attackId: b.attackId });
    }
    case 'OAProvoked':
      if (b.decisionId) return null; // the decision line covers it
      if (!ctx.visible(b.moverId) && !ctx.visible(b.byId)) return null;
      return mk(`${ctx.name(b.moverId)} provokes an opportunity attack from ${ctx.name(b.byId)}.`, 'info', 'attack', { actorId: b.byId, targetId: b.moverId });
    case 'OATaken':
      if (!ctx.visible(b.attackerId) && !ctx.visible(b.targetId)) return null;
      return mk(`${ctx.name(b.attackerId)} takes an opportunity attack on ${ctx.name(b.targetId)}.`, 'info', 'attack', { actorId: b.attackerId, targetId: b.targetId, attackId: b.attackId });
    case 'OADeclined':
      if (!ctx.visible(b.attackerId)) return null;
      return mk(`${ctx.name(b.attackerId)} declines the opportunity attack.`, 'info', 'attack', { actorId: b.attackerId, targetId: b.targetId });
    case 'CoupDeGrace':
      if (!ctx.visible(b.attackerId) && !ctx.visible(b.targetId)) return null;
      return mk(`${ctx.name(b.attackerId)} delivers a coup de grace to ${ctx.name(b.targetId)}!`, ctx.own(b.targetId) ? 'bad' : 'crit', 'attack', { actorId: b.attackerId, targetId: b.targetId, attackId: b.attackId });

    // ── rolls ────────────────────────────────────────────────────────────
    case 'RollMade': {
      if (b.attackId) return null; // AttackResolved / DamageApplied carry it
      if (b.kind !== 'other') return null; // each kind has a richer event
      if (b.combatantId && !ctx.visible(b.combatantId)) return null;
      const who = b.combatantId ? ctx.name(b.combatantId) : null;
      const label = b.label ? ` (${b.label})` : '';
      return mk(who ? `${who} rolls ${b.expr}: ${b.value}${label}` : `Roll ${b.expr}: ${b.value}${label}`, 'info', 'roll', { actorId: b.combatantId });
    }
    case 'SkillChecked': {
      if (!ctx.visible(b.combatantId)) return null;
      const purpose = b.purpose ? ` (${b.purpose})` : '';
      const vs = b.dc != null ? ` vs DC ${b.dc}` : '';
      const outcome = b.success == null ? '' : b.success ? ' — success' : ' — failure';
      return mk(`${ctx.name(b.combatantId)} — ${humanize(b.skill)}${purpose}: ${b.total}${vs}${outcome}`,
        b.success == null ? 'info' : b.success ? 'good' : 'miss', 'roll', { actorId: b.combatantId });
    }
    case 'SaveRolled': {
      if (!ctx.visible(b.combatantId)) return null;
      const what = CONDITION_LABELS[b.kind].toLowerCase();
      const own = ctx.own(b.combatantId);
      // Phase 3: a save no condition asked for reads what it was for and how it came out ("Catching Yourself").
      const line = b.outcome ? `${ctx.name(b.combatantId)} saves (${b.label}): ${b.total} — ${b.outcome}`
        : `${ctx.name(b.combatantId)} saves vs ${what}: ${b.total} — ${b.success ? 'success' : 'fails'}`;
      return mk(line, b.success ? (own ? 'good' : 'info') : (own ? 'bad' : 'info'), 'roll', { actorId: b.combatantId });
    }
    case 'DeathSave': {
      if (!ctx.visible(b.combatantId)) return null;
      const who = poss(ctx.name(b.combatantId));
      if (b.result === 'surge') return mk(`${who} death save: ${b.total} — surges back!`, 'good', 'roll', { actorId: b.combatantId });
      if (b.result === 'fail') return mk(`${who} death save: ${b.total} — failure (${b.failures} of 3)`, 'bad', 'roll', { actorId: b.combatantId });
      // 0.8.351 (O-TRAITS, decision 14): a 20 that could spend nothing says so.
      if (b.twentyWasted) return mk(`${who} death save: ${b.total} — a 20 lets ${ctx.name(b.combatantId)} spend a healing surge, but ${b.twentyWasted === 'noSurges' ? 'there is none left' : `${ctx.name(b.combatantId)} cannot regain hit points`}: nothing happens (still dying)`, 'info', 'roll', { actorId: b.combatantId });
      return mk(`${who} death save: ${b.total} — no change`, 'info', 'roll', { actorId: b.combatantId });
    }
    case 'AidedAnother':
      if (!ctx.visible(b.combatantId)) return null;
      return mk(`${ctx.name(b.combatantId)} aids ${poss(ctx.name(b.allyId))} ${b.mode} — ${b.success ? '+2' : 'no help'} (${b.natural})`,
        b.success ? 'good' : 'miss', 'roll', { actorId: b.combatantId, targetId: b.allyId });

    // ── conditions ───────────────────────────────────────────────────────
    case 'ConditionApplied': {
      if (!ctx.visible(b.targetId)) return null;
      // Kinds with a dedicated event of their own.
      if (['marked', 'dying', 'unconscious', 'stance', 'quarry', 'curse', 'oath', 'shroud'].includes(b.kind)) return null;
      const inst = ctx.at(b.targetId)?.conditions.find(x => x.id === b.effectId) ?? null;
      const text = conditionText(ctx, inst, b.kind, b.duration, b.label, ctx.name(b.targetId));
      return mk(text, ctx.own(b.targetId) ? 'bad' : 'hit', 'condition', { actorId: b.sourceId, targetId: b.targetId, attackId: b.attackId });
    }
    case 'ConditionEnded': {
      if (!ctx.visible(b.targetId)) return null;
      if (b.kind === 'marked' || b.kind === 'stance') return null;
      const word = END_REASON_WORD[b.reason] ?? b.reason;
      return mk(`${ctx.name(b.targetId)} is no longer ${CONDITION_LABELS[b.kind].toLowerCase()} (${word})`,
        ctx.own(b.targetId) ? 'good' : 'info', 'condition', { targetId: b.targetId });
    }
    case 'OngoingTicked': {
      if (!ctx.visible(b.combatantId)) return null;
      return mk(`${ctx.name(b.combatantId)} takes ${b.amount} ongoing ${b.damageType} damage`,
        ctx.own(b.combatantId) ? 'bad' : 'hit', 'damage', { targetId: b.combatantId });
    }
    case 'MarkApplied': {
      if (!ctx.visible(b.targetId)) return null;
      const feature = b.feature ? ` (${humanize(b.feature)})` : '';
      return mk(`${ctx.name(b.targetId)} is marked by ${ctx.name(b.byId)}${feature}`, 'info', 'condition', { actorId: b.byId, targetId: b.targetId });
    }
    case 'MarkEnded':
      if (!ctx.visible(b.targetId)) return null;
      return mk(`${ctx.name(b.targetId)} is no longer marked by ${ctx.name(b.byId)} (${b.reason})`, 'info', 'condition', { actorId: b.byId, targetId: b.targetId });
    case 'MarkPunished':
      if (!ctx.visible(b.targetId)) return null;
      return mk(`${humanize(b.feature)}: ${b.detail}`, ctx.own(b.targetId) ? 'bad' : 'hit', 'condition', { actorId: b.byId, targetId: b.targetId });
    case 'DesignationApplied': {
      if (!ctx.visible(b.targetId)) return null;
      const by = ctx.name(b.byId);
      const which = b.which === 'quarry' ? `${poss(by)} quarry`
        : b.which === 'curse' ? `cursed by ${by}`
          : b.which === 'oath' ? `${poss(by)} oath of enmity`
            : `shrouded by ${by}${b.stacks ? ` (${b.stacks})` : ''}`;
      return mk(`${ctx.name(b.targetId)} is ${which}`, 'info', 'condition', { actorId: b.byId, targetId: b.targetId });
    }
    case 'DesignationDice': {
      if (!ctx.visible(b.attackerId) && !ctx.visible(b.targetId)) return null;
      const label = DESIGNATION_WORD[b.which] ?? humanize(b.which);
      return mk(`${label}: ${b.expr} → ${b.value}`, 'hit', 'damage', { actorId: b.attackerId, targetId: b.targetId, attackId: b.attackId });
    }
    case 'StanceEntered': {
      if (!ctx.visible(b.combatantId)) return null;
      const replaced = b.replaced ? ` (replacing ${b.replaced})` : '';
      // 0.8.331 (tkcI0L0puFQabJEx7g7t #1): a form, a rage or an aspect is said as what it is, never "stance".
      if (b.form === 'form') return mk(`${ctx.name(b.combatantId)} ${/^beast$/i.test(b.label) ? 'changes into beast form' : `assumes the ${b.label} form`}${replaced}.`, 'info', 'condition', { actorId: b.combatantId });
      if (b.form) return mk(`${ctx.name(b.combatantId)} enters the ${b.label} ${b.form}${replaced}.`, 'info', 'condition', { actorId: b.combatantId });
      return mk(`${ctx.name(b.combatantId)} takes the ${b.label} stance${replaced}.`, 'info', 'condition', { actorId: b.combatantId });
    }
    // S6 (Phase 6): stances ending, auras granted and gone, a restriction refusing an act.
    case 'StanceEnded': {
      if (!ctx.visible(b.combatantId)) return null;
      const why = b.reason === 'ended' ? '' : b.reason === 'superseded' ? ` (another ${b.form ?? 'stance'})` : b.reason === 'sourceDown' ? ' (unconscious)' : b.reason === 'expired' || b.reason === 'encounterEnd' ? '' : ` (${b.reason})`;
      if (b.form === 'form' && /^beast$/i.test(b.label)) return mk(`${ctx.name(b.combatantId)} returns to humanoid form${why}.`, 'info', 'condition', { actorId: b.combatantId });
      return mk(`${poss(ctx.name(b.combatantId))} ${b.label} ${b.form ?? 'stance'} ends${why}.`, 'info', 'condition', { actorId: b.combatantId });
    }
    case 'AuraActivated': {
      if (!ctx.visible(b.ownerId)) return null;
      return mk(`${ctx.name(b.ownerId)} activates ${b.label} (aura ${b.radius}).`, 'info', 'note', { actorId: b.ownerId });
    }
    case 'AuraEnded': {
      if (!ctx.visible(b.ownerId)) return null;
      return mk(`${poss(ctx.name(b.ownerId))} ${b.label} ends.`, 'info', 'note', { actorId: b.ownerId });
    }
    case 'RestrictionRefused': {
      if (!ctx.visible(b.combatantId)) return null;
      return mk(`${ctx.name(b.combatantId)} ${b.label}: ${b.act}.`, ctx.own(b.combatantId) ? 'bad' : 'info', 'note', { actorId: b.combatantId });
    }

    // ── powers, zones, auras ─────────────────────────────────────────────
    case 'PowerUsed': {
      if (b.attackId) return null; // AttackResolved covers attack powers
      if (!ctx.visible(b.combatantId)) return null;
      const on = b.targetIds.filter(id => id !== b.combatantId && ctx.visible(id)).map(id => ctx.name(id));
      const tail = on.length > 0 ? ` on ${listJoin(on)}` : '';
      return mk(`${ctx.name(b.combatantId)} uses ${b.powerName}${tail}.`, 'info', 'attack', { actorId: b.combatantId });
    }
    case 'PowerRecharged': {
      if (!ctx.visible(b.combatantId)) return null;
      const how = b.reason === 'roll' && b.natural != null ? ` (rolled ${b.natural})`
        : b.reason === 'bloodied' ? ' (bloodied)' : b.reason === 'rest' ? ' (rest)' : '';
      return mk(`${poss(ctx.name(b.combatantId))} ${b.powerName} recharges${how}.`, ctx.own(b.combatantId) ? 'good' : 'warn', 'note', { actorId: b.combatantId });
    }
    case 'RechargeFailed':
      if (!ctx.own(b.combatantId)) return null; // enemy misfires are noise
      return mk(`${poss(ctx.name(b.combatantId))} ${b.powerName} does not recharge (${b.natural}, needs ${b.needed}).`, 'info', 'note', { actorId: b.combatantId });
    case 'ZoneCreated':
      if (!ctx.visible(b.ownerId)) return null;
      return mk(`${ctx.name(b.ownerId)} creates ${b.label} (${sq(b.cells.length)}).`, 'info', 'note', { actorId: b.ownerId });
    case 'ZoneMoved': {
      const z = state.zones.find(x => x.id === b.zoneId);
      return mk(`${z?.label ?? 'The zone'} moves.`, 'info', 'note');
    }
    case 'ZoneEntered': {
      if (!ctx.visible(b.combatantId)) return null;
      const z = state.zones.find(x => x.id === b.zoneId);
      return mk(`${ctx.name(b.combatantId)} enters ${z?.label ?? 'the zone'}.`, ctx.own(b.combatantId) ? 'bad' : 'info', 'note', { targetId: b.combatantId });
    }
    case 'ZoneEnded': {
      const z = state.zones.find(x => x.id === b.zoneId);
      return mk(`${z?.label ?? 'The zone'} ends (${b.reason}).`, 'info', 'note');
    }
    case 'AuraEntered': {
      if (!ctx.visible(b.combatantId)) return null;
      const aura = ctx.at(b.ownerId)?.passives.auras.find(a => a.id === b.auraId);
      return mk(`${ctx.name(b.combatantId)} enters ${poss(ctx.name(b.ownerId))} ${aura?.label ?? 'aura'}.`,
        ctx.own(b.combatantId) ? 'bad' : 'info', 'note', { actorId: b.ownerId, targetId: b.combatantId });
    }
    case 'Sustained':
      if (!ctx.visible(b.combatantId)) return null;
      return mk(`${ctx.name(b.combatantId)} sustains ${b.label}.`, 'info', 'note', { actorId: b.combatantId });
    case 'Summoned':
      if (!ctx.visible(b.ownerId) && !ctx.visible(b.combatantId)) return null;
      return mk(`${ctx.name(b.ownerId)} summons ${b.label}.`, 'info', 'note', { actorId: b.ownerId });
    case 'Conjured':
      if (!ctx.visible(b.ownerId)) return null;
      return mk(`${ctx.name(b.ownerId)} conjures ${b.label}.`, 'info', 'note', { actorId: b.ownerId });
    case 'ConjurationEnded': {
      const cj = state.conjurations.find(x => x.id === b.conjurationId);
      return mk(`${cj?.label ?? 'The conjuration'} ends (${b.reason}).`, 'info', 'note');
    }
    // S7: a conjuration moved by its owner, a summon acting on its own nature, a summon's fall paid by its summoner.
    case 'ConjurationMoved': {
      const cj = state.conjurations.find(x => x.id === b.conjurationId);
      if (!ctx.visible(b.byId)) return null;
      return mk(`${ctx.name(b.byId)} moves ${cj?.label ?? 'the conjuration'}${b.cost === 'free' ? '' : ` (${b.cost} action)`}.`, 'info', 'note', { actorId: b.byId });
    }
    case 'IntrinsicNature':
      if (!ctx.visible(b.combatantId)) return null;
      return mk(`${b.label} was given no command this turn and acts on its own nature.`, ctx.own(b.ownerId) ? 'bad' : 'info', 'note', { actorId: b.combatantId });
    case 'SummonDestroyed':
      if (!ctx.visible(b.ownerId)) return null;
      return mk(`${b.label} is destroyed — ${ctx.name(b.ownerId)} ${b.surgeLost ? 'loses a healing surge' : `takes ${b.hpLost} damage`}.`, ctx.own(b.ownerId) ? 'bad' : 'good', 'note', { actorId: b.ownerId });

    // ── hit points ───────────────────────────────────────────────────────
    case 'SurgeLost': {
      if (!ctx.visible(b.combatantId)) return null;
      const head = b.label ? `${b.label}: ` : '';
      return mk(`${head}${ctx.name(b.combatantId)} loses ${b.count === 1 ? 'a healing surge' : `${b.count} healing surges`} (${b.remaining} left)`, 'bad', 'heal', { targetId: b.combatantId });
    }
    case 'Healed': {
      if (!ctx.visible(b.targetId)) return null;
      const src = b.sourceId && b.sourceId !== b.targetId && ctx.visible(b.sourceId) ? `${poss(ctx.name(b.sourceId))} ` : '';
      const head = b.label ? `${src}${b.label}: ` : src;
      const surge = b.surgeSpent ? ' (surge spent)' : '';
      const temp = b.tempHp ? ` (+${b.tempHp} temp hp)` : '';
      const c = ctx.at(b.targetId);
      const after = ctx.own(b.targetId) && c ? ` → ${b.hpAfter}/${c.maxHp}` : '';
      return mk(`${head}${ctx.name(b.targetId)} regains ${b.amount} hp${surge}${temp}${after}`, 'good', 'heal', { actorId: b.sourceId, targetId: b.targetId });
    }
    case 'Regenerated':
      if (!ctx.visible(b.combatantId)) return null;
      return mk(`${ctx.name(b.combatantId)} regenerates ${b.amount} hp.`, ctx.own(b.combatantId) ? 'good' : 'info', 'heal', { targetId: b.combatantId });
    case 'TempHpGranted': {
      if (!ctx.visible(b.targetId)) return null;
      const label = b.label ? ` (${b.label})` : '';
      return mk(`${ctx.name(b.targetId)} gains ${b.amount} temporary hit points${label}.`, 'good', 'heal', { targetId: b.targetId });
    }
    case 'SecondWind': {
      if (!ctx.visible(b.combatantId)) return null;
      const c = ctx.at(b.combatantId);
      const after = ctx.own(b.combatantId) && c ? ` → ${b.hpAfter}/${c.maxHp}` : '';
      return mk(`${ctx.name(b.combatantId)} takes a second wind: +${b.amount} hp${after}`, 'good', 'heal', { actorId: b.combatantId });
    }
    case 'PotionUsed': {
      if (!ctx.visible(b.combatantId)) return null;
      const who = ctx.name(b.combatantId);
      // 0.8.307: the potion given to an adjacent ally is administered, not drunk by the giver.
      const line = b.targetId !== b.combatantId
        ? `${who} gives ${ctx.name(b.targetId)} a ${b.name}.`
        : `${who} drinks a ${b.name}.`;
      return mk(line, 'good', 'heal', { actorId: b.combatantId, targetId: b.targetId });
    }
    case 'Bloodied':
      if (!ctx.visible(b.combatantId)) return null;
      return mk(`${ctx.name(b.combatantId)} is bloodied!`, ctx.own(b.combatantId) ? 'bad' : 'hit', 'damage', { targetId: b.combatantId });
    case 'Dying':
      if (!ctx.visible(b.combatantId)) return null;
      return mk(`${ctx.name(b.combatantId)} is dying!`, ctx.own(b.combatantId) ? 'bad' : 'good', 'damage', { targetId: b.combatantId });
    case 'Unconscious':
      return null; // Dying carries it (the only emitter)
    case 'KnockedOut':
      if (!ctx.visible(b.combatantId)) return null;
      return mk(`${ctx.name(b.combatantId)} is knocked out by ${ctx.name(b.byId)}.`, ctx.own(b.combatantId) ? 'bad' : 'good', 'damage', { actorId: b.byId, targetId: b.combatantId });
    case 'Died': {
      if (!ctx.visible(b.combatantId)) return null;
      const who = ctx.name(b.combatantId);
      const text = b.reason === 'deathSaves' ? `${who} dies of its wounds.`
        : b.reason === 'coupDeGrace' ? `${who} is slain (coup de grace).`
          : b.reason === 'negativeBloodied' ? `${who} is slain outright.`
            : `${who} dies.`;
      return mk(text, ctx.own(b.combatantId) ? 'bad' : 'good', 'damage', { targetId: b.combatantId });
    }
    case 'Stabilized':
      if (!ctx.visible(b.combatantId)) return null;
      return mk(b.byId ? `${ctx.name(b.combatantId)} is stabilized by ${ctx.name(b.byId)}.` : `${ctx.name(b.combatantId)} stabilizes.`,
        'good', 'heal', { actorId: b.byId, targetId: b.combatantId });

    // ── action economy ───────────────────────────────────────────────────
    case 'ActionPointSpent': {
      if (!ctx.visible(b.combatantId)) return null;
      const left = ctx.own(b.combatantId) ? ` (${b.remaining} left)` : '';
      return mk(`${ctx.name(b.combatantId)} spends an action point${left}.`, 'info', 'turn', { actorId: b.combatantId });
    }
    case 'Delayed':
      if (!ctx.visible(b.combatantId)) return null;
      // 0.8.342: and the initiative position it chose to come back at.
      return mk(b.afterId && ctx.visible(b.afterId) ? `${ctx.name(b.combatantId)} delays — it will act after ${ctx.name(b.afterId)}.` : `${ctx.name(b.combatantId)} delays.`, 'info', 'turn', { actorId: b.combatantId });
    case 'Readied': {
      if (!ctx.visible(b.combatantId)) return null;
      const name = powerDefOf(state, b.combatantId, b.powerId)?.name ?? b.powerId;
      return mk(`${ctx.name(b.combatantId)} readies ${name}: ${b.trigger}`, 'info', 'turn', { actorId: b.combatantId });
    }
    case 'ReadiedTriggered': {
      if (!ctx.visible(b.combatantId)) return null;
      const name = powerDefOf(state, b.combatantId, b.powerId)?.name ?? b.powerId;
      return mk(`${poss(ctx.name(b.combatantId))} readied ${name} triggers!`, 'info', 'turn', { actorId: b.combatantId });
    }
    case 'TotalDefense':
      if (!ctx.visible(b.combatantId)) return null;
      return mk(`${ctx.name(b.combatantId)} takes total defence.`, 'info', 'turn', { actorId: b.combatantId });
    case 'CombatantAdded':
      if (!isVisibleTo(state, b.combatantId, ctx.side)) return null;
      return mk(`${ctx.name(b.combatantId)} joins the fight.`, b.side === ctx.side ? 'good' : 'warn', 'turn', { actorId: b.combatantId });
    // 0.8.351 (V-TABLE-B): a campaign table's floors.
    case 'CombatantAway':
      if (!isVisibleTo(state, b.combatantId, ctx.side)) return null;
      return mk(`${ctx.name(b.combatantId)} is away on another floor (floor ${b.floor + 1}).`, 'info', 'turn', { actorId: b.combatantId });
    case 'CombatantReturned':
      if (!isVisibleTo(state, b.combatantId, ctx.side)) return null;
      return mk(`${ctx.name(b.combatantId)} arrives on this floor.`, 'info', 'turn', { actorId: b.combatantId });
    // 0.8.366 (lane A): put on a square by hand (engine/handPlace.ts).
    case 'PlacedByHand':
      if (!isVisibleTo(state, b.combatantId, ctx.side)) return null;
      return mk(`${ctx.name(b.combatantId)} is put on another square by hand${b.by === 'host' ? ' (the DM)' : ''}.`, 'info', 'move', { actorId: b.combatantId });
    case 'FloorSwitched':
      return mk(`The fight moves to floor ${b.floor + 1}.`, 'info', 'turn', {});
    case 'CombatantRemoved':
      if (!isVisibleTo(state, b.combatantId, ctx.side)) return null;
      return mk(`${ctx.name(b.combatantId)} leaves the fight (${b.reason}).`, 'info', 'turn', { actorId: b.combatantId });
    // pass69 (companions): a dismissed animal LEAVING says so ("leaves the fight
    // (Sentinel animal reduced to zero hit points)"); coming back said nothing at
    // all, so the log showed a surge and a minor action spent on silence.
    case 'CompanionRecalled':
      if (!isVisibleTo(state, b.combatantId, ctx.side)) return null;
      return mk(`${ctx.name(b.ownerId)} calls ${b.label} back at ${b.hpAfter} hit points`
        + `${b.surgeLost ? ', losing a healing surge' : ''} (${b.via === 'rest' ? 'at the end of a rest' : 'a minor action'}).`,
        ctx.own(b.combatantId) ? 'good' : 'info', 'turn', { actorId: b.ownerId });

    // ── the dungeon ──────────────────────────────────────────────────────
    case 'TrapRevealed': {
      const label = state.objects[b.objectId]?.label ?? 'a trap';
      return mk(b.byId && ctx.visible(b.byId) ? `${ctx.name(b.byId)} spots ${label}!` : `${label} is revealed!`, 'warn', 'trap', { actorId: b.byId });
    }
    case 'TrapSprung': {
      const label = state.objects[b.objectId]?.label ?? 'A trap';
      const on = b.targetIds.filter(id => ctx.visible(id)).map(id => ctx.name(id));
      const under = on.length > 0 ? ` under ${listJoin(on)}` : '';
      const hitsUs = b.targetIds.some(id => ctx.own(id));
      return mk(`${label} springs${under}!`, hitsUs ? 'bad' : 'info', 'trap');
    }
    case 'TrapDisarmed': {
      if (!ctx.visible(b.byId)) return null;
      const o = state.objects[b.objectId];
      const skill = humanize(o?.trap?.disarmSkill ?? 'Thievery');
      const label = o?.label ?? 'the trap';
      return mk(b.success
        ? `${ctx.name(b.byId)} disarms ${label} (${skill} ${b.total} vs DC ${b.dc}).`
        : `${ctx.name(b.byId)} fails to disarm ${label} (${skill} ${b.total} vs DC ${b.dc}).`,
      b.success ? 'good' : 'miss', 'trap', { actorId: b.byId });
    }
    case 'ObjectUsed': {
      // 0.8.351 (lane O-GEN): the delve's objective (the treasure and the board points are the delve's lines).
      const label = state.objects[b.objectId]?.label ?? 'the objective';
      const verb = b.kind === 'altar' ? 'cleanses' : b.kind === 'prisoner' ? 'frees' : b.kind === 'lever' ? 'pulls' : 'opens';
      return mk(`${ctx.visible(b.byId) ? ctx.name(b.byId) : 'Someone'} ${verb} ${label}.`, 'good', 'door', { actorId: b.byId });
    }
    // 0.8.353 (T-LOOT): the run's loot list (engine/loot.ts).
    case 'LootFound': {
      const names = b.items.map(i => i.gp ? `${i.gp} gp` : i.name);
      return mk(`Found (${b.source.label}): ${names.join(', ')} — on the run's loot list. Give an item to a hero from the Loot list on the room card.`, 'good', 'note');
    }
    case 'LootGiven':
      return mk(b.byId === b.toId
        ? `${ctx.name(b.toId)} takes ${b.name}${b.fromId ? ` from ${ctx.name(b.fromId)}` : ''} — in ${ctx.name(b.toId)}'s pack for the rest of the run.`
        : `${ctx.name(b.byId)} gives ${b.name} to ${ctx.name(b.toId)}${b.fromId && b.fromId !== b.byId ? ` (from ${ctx.name(b.fromId)})` : ''} — in ${ctx.name(b.toId)}'s pack for the rest of the run.`, 'good', 'note', { actorId: b.byId, targetId: b.toId });
    case 'LootEquipped': {
      const parts = lootDeltaWords(b.delta);
      const cards = b.powerIds.length ? `${b.powerIds.length === 1 ? 'its power is' : `its ${b.powerIds.length} powers are`} on the bar` : '';
      const said = [parts.length ? parts.join(', ') : '', cards].filter(Boolean).join('; ');
      const noted = b.notes?.length ? ` Not applied in the delve: ${b.notes.join(' ')}` : '';
      return mk(`${ctx.name(b.combatantId)} puts on ${b.name} (${b.slot})${said ? ` — ${said}` : ''}.${noted}`, 'good', 'note', { actorId: b.combatantId });
    }
    case 'LootUnequipped':
      return mk(`${ctx.name(b.combatantId)} takes off ${b.name}.`, 'info', 'note', { actorId: b.combatantId });
    case 'LootKept':
      return mk(`${ctx.name(b.byId)} keeps ${b.name} — added to the saved character's inventory.`, 'good', 'note', { actorId: b.byId });
    case 'DoorOpened':
      return mk(b.byId && ctx.visible(b.byId) ? `${ctx.name(b.byId)} opens a door.` : 'A door opens.', 'info', 'door', { actorId: b.byId });
    case 'DoorClosed':
      return mk(b.byId && ctx.visible(b.byId) ? `${ctx.name(b.byId)} closes a door.` : 'A door closes.', 'info', 'door', { actorId: b.byId });
    case 'LockPicked':
      if (!ctx.visible(b.byId)) return null;
      return mk(b.success
        ? `${ctx.name(b.byId)} picks the lock (${b.total} vs DC ${b.dc}).`
        : `${ctx.name(b.byId)} fails to pick the lock (${b.total} vs DC ${b.dc}).`,
      b.success ? 'good' : 'miss', 'door', { actorId: b.byId });
    case 'DoorForced':
      if (!ctx.visible(b.byId)) return null;
      return mk(b.success
        ? `${ctx.name(b.byId)} forces the door open (${b.total} vs DC ${b.dc}).`
        : `${ctx.name(b.byId)} fails to force the door (${b.total} vs DC ${b.dc}).`,
      b.success ? 'good' : 'miss', 'door', { actorId: b.byId });
    case 'SecretFound': {
      if (!ctx.visible(b.byId)) return null;
      const label = state.objects[b.objectId]?.label ?? 'a hidden door';
      return mk(`${ctx.name(b.byId)} finds ${label}!`, 'good', 'door', { actorId: b.byId });
    }
    case 'ObjectDamaged': {
      const label = state.objects[b.objectId]?.label ?? 'The object';
      return mk(`${label} takes ${b.amount} damage${b.destroyed ? ' — it shatters!' : ''}`, 'hit', 'damage');
    }
    case 'Rested':
      return mk(b.kind === 'short' ? 'The party takes a short rest.' : 'The party takes an extended rest.', 'good', 'rest');
    case 'Milestone':
      return mk('Milestone! Everyone gains an action point.', 'good', 'rest');
    case 'RoomCleared':
      return mk(`Room cleared! +${b.xp} XP`, 'good', 'phase');
    case 'EncounterCleared':
      return mk(`Encounter cleared! +${b.xp} XP`, 'good', 'phase');
    case 'EncounterEnded': {
      const text = b.outcome === 'victory' ? 'Victory!'
        : b.outcome === 'wipe' ? 'The party falls.'
          : b.outcome === 'retreat' ? 'The party retreats.'
            : 'The encounter ends.';
      return mk(text, b.outcome === 'victory' ? 'good' : b.outcome === 'wipe' ? 'bad' : 'info', 'phase');
    }
    case 'Retreated':
      return mk(b.byId && ctx.visible(b.byId) ? `${ctx.name(b.byId)} retreats.` : 'The party retreats.', 'info', 'phase', { actorId: b.byId });
    case 'StalemateEscalation':
      return mk(`The dungeon grows restless — its denizens fight harder (+${b.count}).`, 'warn', 'phase');

    // ── triggers and decisions ───────────────────────────────────────────
    case 'TriggerFired': {
      if (!ctx.visible(b.ownerId)) return null;
      const against = b.againstId && ctx.visible(b.againstId) ? ` vs ${ctx.name(b.againstId)}` : '';
      return mk(`${b.label}: ${ctx.name(b.ownerId)}${against}.`, 'info', 'note', { actorId: b.ownerId, targetId: b.againstId, attackId: b.attackId });
    }
    case 'InterruptResolved': {
      if (!ctx.visible(b.combatantId)) return null;
      const what = b.effect === 'cancelAttack' ? 'the attack is cancelled'
        : b.effect === 'turnHitToMiss' ? 'the hit becomes a miss'
          : b.effect === 'redirect' ? 'the attack is redirected'
            : b.effect === 'stopMovement' ? 'the movement stops' : 'no change';
      return mk(`${ctx.name(b.combatantId)} interrupts — ${what}.`, 'info', 'decision', { actorId: b.combatantId, attackId: b.attackId });
    }
    case 'DecisionOpened': {
      const d = b.decision;
      if (!ctx.visible(d.forId)) return null;
      const who = ctx.name(d.forId);
      switch (d.kind) {
        case 'reaction':
          return mk(`${who} may react: ${d.options.map(o => o.label).join(', ')}`, 'info', 'decision', { actorId: d.forId, attackId: d.attackId });
        // The two stages of the roll reveal (Update 1, Phase 1).
        case 'attackRoll':
          return mk(`${who} rolled ${d.natural} (${d.bonus >= 0 ? '+' : ''}${d.bonus} = ${d.total})${d.vs ? ` vs ${DEFENSE_WORD[d.vs]}` : ''} — it would miss; may reroll: ${d.options.map(o => o.label).join(', ')}`, 'info', 'decision', { actorId: d.forId, targetId: d.otherId, attackId: d.attackId });
        case 'attackHit': {
          const dmg = `${d.damage}${d.damageTypes.length ? ` ${d.damageTypes.join('/')}` : ''}`;
          if (d.side === 'attacker') return mk(`${who} hits ${ctx.name(d.targetId)} for ${dmg} and may add: ${d.options.map(o => o.label).join(', ')}`, 'info', 'decision', { actorId: d.forId, targetId: d.targetId, attackId: d.attackId });
          const victim = d.targetId === d.forId ? who : ctx.name(d.targetId);
          return mk(`${ctx.name(d.attackerId)} hits ${victim} for ${dmg} (${d.total} vs ${d.vs ? DEFENSE_WORD[d.vs] : 'defense'} ${d.defense}) — ${who} may interrupt: ${d.options.map(o => o.label).join(', ')}`, 'info', 'decision', { actorId: d.forId, targetId: d.attackerId, attackId: d.attackId });
        }
        case 'opportunityAttack':
          return mk(`${who} may take an opportunity attack on ${ctx.name(d.againstId)}`, 'info', 'decision', { actorId: d.forId, targetId: d.againstId });
        case 'forcedMoveDestination':
          return mk(`${who} chooses where ${ctx.name(d.moverId)} is ${FORCED_VERB[d.move] ?? 'moved'} (${sq(d.squares)})`, 'info', 'decision', { actorId: d.forId, targetId: d.moverId });
        case 'moveDestination':
          return mk(`${who} chooses where to ${d.mode === 'teleport' ? 'teleport' : d.mode === 'shift' ? 'shift' : d.mode === 'fly' ? 'fly' : 'move'} (${d.reason}, ${sq(d.squares)}${d.canDefer ? ', or after the attack' : ''})`, 'info', 'decision', { actorId: d.forId, targetId: d.moverId });
        // 0.8.309: where a mid-line blast falls ("You then howl in a blast 3 that includes the target").
        case 'areaAnchor':
          return mk(`${who} chooses where the ${d.area.kind === 'closeBlast' ? `blast ${d.area.size}` : 'area'} falls (${d.reason})`, 'info', 'decision', { actorId: d.forId });
        case 'knockOut':
          return mk(`${who} may knock ${ctx.name(d.targetId)} out instead of killing it`, 'info', 'decision', { actorId: d.forId, targetId: d.targetId });
        case 'savePrompt':
          return mk(`${who} may roll a saving throw`, 'info', 'decision', { actorId: d.forId });
        case 'chooseTarget':
          return mk(`${who} chooses a target (${d.reason})`, 'info', 'decision', { actorId: d.forId });
        // pass69 (GAP-7): the printed "either x or y" put to the seat that owns the acting creature.
        case 'chooseEffect':
          return mk(`${who} chooses: ${d.options.map(o => o.label).join(' or ')} (${d.reason})`, 'info', 'decision', { actorId: d.forId });
        case 'hazardEntry':
          return mk(`${who} may step into hindering terrain`, 'info', 'decision', { actorId: d.forId });
        case 'dominatedAction':
          // 0.8.317 (round 2): the window is the DOMINATOR's (`forId`); the creature it controls is `dominatedId`.
          return mk(`${ctx.name(d.dominatedId)} is dominated — ${ctx.name(d.dominatorId)} chooses its action`, 'bad', 'decision', { actorId: d.forId, targetId: d.dominatedId });
        case 'doubleMove':
          return mk(`${who} may spend a second move (${sq(d.cost)})`, 'info', 'decision', { actorId: d.forId });
        default:
          return null;
      }
    }
    case 'DecisionResolved': {
      if (!b.byTimeout) return null;
      if (b.kind === 'reaction' || b.kind === 'opportunityAttack' || b.kind === 'attackHit') return mk('(no reaction — window closed)', 'info', 'decision');
      if (b.kind === 'attackRoll') return mk('(the roll stands — window closed)', 'info', 'decision');
      return mk(`(${b.kind}: default choice — window closed)`, 'info', 'decision');
    }

    // ── the fail-loud channel ────────────────────────────────────────────
    case 'NotAutomated': {
      const who = b.combatantId ? ctx.raw(b.combatantId) : null;
      // The concept family (families.ts) rides the line so a player's report
      // and the coverage audit name the same gap.
      // 0.8.359: the family a NOTE reads as (`noteFamilyOf`, the residual policy first) — the tag the audit gives it.
      const fam = noteFamilyOf(b.text);
      const tag = fam === 'unclassified' ? '' : ` [${fam}]`;
      return mk(who ? `Not automated for ${who}: ${b.text}${tag}` : `Not automated: ${b.text}${tag}`, 'warn', 'note', { actorId: b.combatantId });
    }
    case 'Note':
      return mk(b.text, b.tone ?? 'info', 'note');
    // 0.8.351 (F-MISC): the table's standing misc number on a creature's defences.
    case 'MiscDefenseSet': {
      const line = miscDefenseLine(b.misc);
      const by = b.byId ? ctx.name(b.byId) : 'the DM';
      return mk(`Misc defense by hand (${by}): ${ctx.name(b.targetId)} — ${line || 'cleared'}`, 'info', 'note', { targetId: b.targetId, ...(b.byId ? { actorId: b.byId } : {}) });
    }

    default:
      return null;
  }
}

/** Every event that has something to say, in order. */
export function describeEvents(state: EncounterState, events: EncounterEvent[], opts?: DescribeOptions): LogLine[] {
  const out: LogLine[] = [];
  for (const e of events) {
    const line = describeEvent(state, e, opts);
    if (line) out.push(line);
  }
  return out;
}

/** Sum of the situational terms of an attack roll: everything beyond the
 *  power's own printed bonus (combat advantage, cover, charge, marked …).
 *  Replay parity needs it to reproduce a total (Appendix D #35). */
export function situationalTotal(terms: RollTerm[]): number {
  return terms.filter(t => t.type !== 'base').reduce((s, t) => s + t.value, 0);
}
