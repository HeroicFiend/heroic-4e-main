/**
 * 0.8.363 (lane C — JzXmCCTn / 6xzbnASO / EozU0So1 / oQKmwddx, 9TNglUao): the campaign table's
 * conditions in one place — how long one lasts, how that is said, when it ends, and what the picker offers.
 *
 * The table had a duration model (`ConditionDuration`, data/conditions4e) and no way to use it: every condition added by
 * hand was written "save ends" and labelled "SE" — on Bloodied and a warlock's Curse too — and the turn hooks ignored
 * WHOSE turn a duration was tied to. Everything that lists, draws, expires or adds a condition at the table reads this
 * module, so the words and the clock are the same on the token panel, the token's popup and badge, the initiative list,
 * the player's strip and the Tokens list.
 *
 * Rules (PHB 278, RC 226 — "Conditional Durations"): "Until the Start/End of Someone's Next Turn: The effect ends when a
 * specific creature's next turn starts or ends. The creature is usually the one who produced the effect or else the
 * target of the effect." "Until the End of the Encounter: The effect ends at the end of the current encounter."
 * "Save Ends: The effect ends when the target makes a successful saving throw against it" — at the end of each of the
 * target's turns. RC 229 ("Conditions"): "some conditions have built-in rules for when they end. For instance, the prone
 * condition ends on a character who stands up" — those have no set end here: they stay until removed.
 *
 * Pure: no Vue, no Firestore.
 */
import {
  CONDITIONS_4E, CUSTOM_CONDITION_PREFIX, DESIGNATION_CONDITIONS, POWER_PLACED_CONDITIONS, type ConditionDuration,
} from '../data/conditions4e.js';

export type DurationKind = 'none' | 'saveEnds' | 'untilEndOfNextTurn' | 'untilStartOfNextTurn' | 'encounter';

/** The duration kinds a person picks, in the picker's order, with their plain names. */
export const DURATION_CHOICES: ReadonlyArray<{ kind: DurationKind; label: string; needsCreature: boolean }> = [
  { kind: 'none', label: 'No set end (until removed)', needsCreature: false },
  { kind: 'saveEnds', label: 'Save ends', needsCreature: false },
  { kind: 'untilEndOfNextTurn', label: "Until the end of a creature's next turn", needsCreature: true },
  { kind: 'untilStartOfNextTurn', label: "Until the start of a creature's next turn", needsCreature: true },
  { kind: 'encounter', label: 'Until the end of the encounter', needsCreature: false },
];

/** A condition as tokens and lists carry it (MapToken.activeConditions, ActiveCondition). */
export interface ConditionEntryLike {
  conditionId: string;
  duration?: { type?: string; whose?: string; whoseName?: string; count?: number } | null;
  source?: string | null;
  label?: string | null;
  note?: string | null;
}

// ── Names ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export function isCustomConditionId(id: string): boolean {
  return id.startsWith(CUSTOM_CONDITION_PREFIX);
}

/** A fresh id for a custom effect. */
export function newCustomConditionId(rand: () => number = Math.random): string {
  return `${CUSTOM_CONDITION_PREFIX}${Math.floor(rand() * 2 ** 40).toString(36)}${Date.now().toString(36).slice(-4)}`;
}

/** States read from hit points or from the creature itself, not laid by an effect with a clock — never a duration. */
export const DERIVED_STATES: ReadonlySet<string> = new Set(['bloodied', 'dying', 'dead', 'stabilized', 'consciousDying']);

/** 0.8.363 (T2 item 7, found by the table probe): states the table lays itself under an id of its own — second wind's
 *  "+2 to all defenses until the start of your next turn" (useCombatResources.secondWind) read "secondWind" on the
 *  hero's strip, token and initiative row. */
const TABLE_STATE_NAMES: Readonly<Record<string, string>> = { secondWind: 'Second wind: +2 defenses' };

/** A condition's name: the printed label, a custom effect's own name, or the id itself. */
export function conditionName(id: string, label?: string | null): string {
  if (isCustomConditionId(id)) return (label ?? '').trim() || 'Custom effect';
  return CONDITIONS_4E[id]?.label ?? TABLE_STATE_NAMES[id] ?? id;
}

/** Sources that say nothing about who laid it (the by-hand default). */
function meaningfulSource(source: string | null | undefined): string | null {
  const s = (source ?? '').trim();
  return s && s !== 'DM' && s.toLowerCase() !== 'attack' ? s : null;
}

/** The title of one entry: "Dazed", "Marked by Wharton", "Cursed by Ilsa", "Hunter's Mark" (custom). */
export function conditionTitle(e: ConditionEntryLike): string {
  const src = meaningfulSource(e.source);
  const designation = DESIGNATION_CONDITIONS[e.conditionId];
  if (designation && src) return designation.phrase(src);
  if (e.conditionId === 'marked' && src) return `Marked by ${src}`;
  return conditionName(e.conditionId, e.label);
}

// ── Words ───────────────────────────────────────────────────────────────────────────────────────────────────────────

export interface WordsContext {
  /** A token's name by its id (the creature a turn duration is tied to). */
  nameOf?: (tokenId: string) => string | null | undefined;
  /** The creature that has the condition ('self' means it). */
  afflictedId?: string | null;
  afflictedName?: string | null;
}

function possessive(name: string): string {
  return /s$/i.test(name) ? `${name}'` : `${name}'s`;
}

/** Whose turn a duration is tied to, as a token id ('self' resolved to the creature that has it). */
export function whoseTokenId(d: { whose?: string } | null | undefined, afflictedId: string | null | undefined): string | null {
  const w = d?.whose;
  if (!w) return afflictedId ?? null;
  if (w === 'self') return afflictedId ?? null;
  if (w === 'owner' || w === 'attacker') return null;
  return w;
}

function whoseWords(d: { whose?: string; whoseName?: string }, ctx: WordsContext): string {
  const w = d.whose;
  if (!w || w === 'self' || (ctx.afflictedId && w === ctx.afflictedId)) {
    const n = (ctx.afflictedName ?? '').trim();
    return n ? possessive(n) : 'its';
  }
  if (w === 'attacker') return "the attacker's";
  if (w === 'owner') return "its owner's";
  const n = (ctx.nameOf?.(w) ?? d.whoseName ?? '').trim();
  return n ? possessive(n) : "its source's";
}

/**
 * How long a condition lasts, in words: "save ends", "until the end of Wharton's next turn", "until the end of the
 * encounter". Empty for a condition with no set end and for a derived state (Bloodied never shows a duration).
 */
export function durationWords(
  d: { type?: string; whose?: string; whoseName?: string; count?: number } | null | undefined,
  ctx: WordsContext = {},
  conditionId?: string,
): string {
  if (conditionId && DERIVED_STATES.has(conditionId)) return '';
  switch (d?.type) {
    case 'saveEnds': return 'save ends';
    case 'encounter': return 'until the end of the encounter';
    case 'untilEndOfNextTurn': return `until the end of ${whoseWords(d, ctx)} next turn`;
    case 'untilStartOfNextTurn': return `until the start of ${whoseWords(d, ctx)} next turn`;
    case 'rounds': return `${d.count ?? '?'} round${d.count === 1 ? '' : 's'}`;
    case 'stance': return 'while the stance lasts';
    default: return '';
  }
}

/** One entry in words: "Dazed (save ends)", "Slowed (until the end of Wharton's next turn)", "Bloodied". */
export function conditionLine(e: ConditionEntryLike, ctx: WordsContext = {}): string {
  const words = durationWords(e.duration ?? null, ctx, e.conditionId);
  return words ? `${conditionTitle(e)} (${words})` : conditionTitle(e);
}

/** 0.8.369 review (F6c): the numbers an entry carries, in the table's words ("+1 AC, resist 5 cold, regeneration 3") —
 *  the token's hover tip said only the effect's name and clock. Empty when it carries none. */
export function conditionNumbers(e: { bonuses?: Record<string, number> | null; resist?: Record<string, number> | null; regeneration?: number | null }): string {
  const out: string[] = [];
  for (const [k, v] of Object.entries(e.bonuses ?? {})) {
    if (typeof v !== 'number' || !v) continue;
    const name = k === 'all' ? 'defenses' : k === 'ac' ? 'AC' : k === 'fortitude' ? 'Fortitude' : k === 'reflex' ? 'Reflex' : k === 'will' ? 'Will' : k;
    out.push(`${v > 0 ? '+' : ''}${v} ${name}`);
  }
  for (const [k, v] of Object.entries(e.resist ?? {})) if (typeof v === 'number' && v) out.push(v > 0 ? `resist ${v} ${k}` : `vulnerable ${-v} ${k}`);
  if (e.regeneration) out.push(`regeneration ${e.regeneration}`);
  return out.join(', ');
}

// ── Defaults and building ───────────────────────────────────────────────────────────────────────────────────────────

/** Conditions an effect usually lays "save ends" — the picker suggests it for these (shown, never silent). */
const USUALLY_SAVE_ENDS = new Set([
  'blinded', 'dazed', 'deafened', 'dominated', 'immobilized', 'petrified', 'restrained', 'slowed', 'stunned', 'weakened',
  'grantingAdvantage',
]);

/** The picker's first suggestion for a condition. Marks are usually "until the end of your next turn" (Combat Challenge),
 *  quarry / curse / oath last the encounter, a running creature until the start of its next turn; anything with its own
 *  way of ending (prone, grabbed, hidden, cover…) and any custom effect has no set end. */
export function defaultDurationKind(conditionId: string): DurationKind {
  if (USUALLY_SAVE_ENDS.has(conditionId)) return 'saveEnds';
  if (conditionId === 'marked') return 'untilEndOfNextTurn';
  if (conditionId === 'quarry' || conditionId === 'curse' || conditionId === 'oath') return 'encounter';
  if (conditionId === 'running') return 'untilStartOfNextTurn';
  return 'none';
}

/** A duration from the picker's choice. A turn kind with no creature named is tied to the creature that has it. */
export function buildDuration(kind: DurationKind, whose?: { tokenId: string; name?: string | null } | null): ConditionDuration {
  switch (kind) {
    case 'saveEnds': return { type: 'saveEnds' };
    case 'encounter': return { type: 'encounter' };
    case 'untilEndOfNextTurn':
    case 'untilStartOfNextTurn': {
      if (!whose?.tokenId) return { type: kind, whose: 'self' };
      const name = (whose.name ?? '').trim();
      return name ? { type: kind, whose: whose.tokenId, whoseName: name } : { type: kind, whose: whose.tokenId };
    }
    default: return { type: 'none' };
  }
}

/** The fight's turn as the add path needs it: whose turn it is now (a token id) and the round. */
export interface TableTurn { tokenId: string | null; round: number }

/**
 * A duration as it should be stored when laid now: "until the end of X's next turn" laid DURING X's own turn lives
 * through this turn's end (it is X's NEXT turn that ends it) — `count` records the round. Anything else is unchanged.
 */
export function stampDuration<D extends { type?: string; whose?: string; count?: number }>(
  d: D, afflictedId: string, turn: TableTurn | null,
): D {
  if (d.type !== 'untilEndOfNextTurn' || d.count != null || !turn?.tokenId) return d;
  return whoseTokenId(d, afflictedId) === turn.tokenId ? { ...d, count: turn.round } : d;
}

// ── A character's live doc ──────────────────────────────────────────────────────────────────────────────────────────

export type LiveDurationTag = 'startOfMyNextTurn' | 'endOfMyNextTurn' | 'encounter';

/**
 * How a character's live doc says a duration (CharacterLiveState: `saveEnds[]` lists the save-ends ids,
 * `conditionDurations` the turn and encounter tags, absent = removed by hand). Null when the live doc cannot say it —
 * a duration tied to ANOTHER creature's turn, or "until the end of my next turn" laid during my own turn — and the
 * character's token carries it instead (the DM's turn hook ends it).
 */
export function pcLiveForm(
  d: { type?: string; whose?: string; count?: number } | null | undefined, ownTokenId: string,
): { tag: LiveDurationTag | null; saveEnds: boolean } | null {
  switch (d?.type) {
    case undefined:
    case 'none': return { tag: null, saveEnds: false };
    case 'saveEnds': return { tag: null, saveEnds: true };
    case 'encounter': return { tag: 'encounter', saveEnds: false };
    case 'untilStartOfNextTurn':
      return whoseTokenId(d, ownTokenId) === ownTokenId ? { tag: 'startOfMyNextTurn', saveEnds: false } : null;
    case 'untilEndOfNextTurn':
      return whoseTokenId(d, ownTokenId) === ownTokenId && d.count == null ? { tag: 'endOfMyNextTurn', saveEnds: false } : null;
    default: return null;
  }
}

/** A live-doc condition's duration: its tag, else "save ends" when listed in `saveEnds`, else no set end. */
export function durationFromLive(
  conditionId: string,
  live: { conditionDurations?: Record<string, string> | null; saveEnds?: readonly string[] | null } | null | undefined,
): ConditionDuration {
  const tag = live?.conditionDurations?.[conditionId];
  if (tag === 'encounter') return { type: 'encounter' };
  if (tag === 'endOfMyNextTurn') return { type: 'untilEndOfNextTurn', whose: 'self' };
  if (tag === 'startOfMyNextTurn') return { type: 'untilStartOfNextTurn', whose: 'self' };
  if ((live?.saveEnds ?? []).includes(conditionId)) return { type: 'saveEnds' };
  return { type: 'none' };
}

/** A character's own condition as its hero mirror's clock (heroState.clocks); null for no set end or another's turn. */
export function heroClockOf(d: { type?: string; whose?: string } | null | undefined): 'saveEnds' | LiveDurationTag | null {
  switch (d?.type) {
    case 'saveEnds': return 'saveEnds';
    case 'encounter': return 'encounter';
    case 'untilEndOfNextTurn': return !d.whose || d.whose === 'self' ? 'endOfMyNextTurn' : null;
    case 'untilStartOfNextTurn': return !d.whose || d.whose === 'self' ? 'startOfMyNextTurn' : null;
    default: return null;
  }
}

function durationFromClock(c: string | undefined): ConditionEntryLike['duration'] {
  if (c === 'saveEnds') return { type: 'saveEnds' };
  if (c === 'encounter') return { type: 'encounter' };
  if (c === 'endOfMyNextTurn') return { type: 'untilEndOfNextTurn', whose: 'self' };
  if (c === 'startOfMyNextTurn') return { type: 'untilStartOfNextTurn', whose: 'self' };
  return { type: 'none' };
}

// ── What a token carries ────────────────────────────────────────────────────────────────────────────────────────────

export interface TokenConditionsLike {
  id: string;
  characterId?: string | null;
  isPlayerControlled?: boolean;
  statusEffects?: readonly string[] | null;
  activeConditions?: ReadonlyArray<ConditionEntryLike> | null;
  markedBy?: string | null;
  markSource?: string | null;
  heroState?: { conditions?: readonly string[] | null; clocks?: Record<string, string> | null } | null;
}

/**
 * Every condition on a token, once each, as entries: the rich ones the token carries (with their clocks), a hero's
 * public mirror (its live doc's conditions and their clocks — what the other players may read), the flat legacy list
 * for anything else, and a mark laid through the mark fields.
 */
export function tokenConditionEntries(t: TokenConditionsLike): ConditionEntryLike[] {
  const out: ConditionEntryLike[] = [];
  const seen = new Set<string>();
  for (const c of t.activeConditions ?? []) {
    if (!c?.conditionId || seen.has(c.conditionId)) continue;
    seen.add(c.conditionId);
    out.push(c);
  }
  const hero = t.heroState && (t.characterId || t.isPlayerControlled) ? t.heroState : null;
  if (hero) {
    for (const id of hero.conditions ?? []) {
      if (seen.has(id)) continue;
      seen.add(id);
      out.push({ conditionId: id, duration: durationFromClock(hero.clocks?.[id]), source: null });
    }
  }
  for (const id of t.statusEffects ?? []) {
    if (seen.has(id)) continue;
    // A hero's flat list is the DM screens' mirror of its live doc; with the public mirror present it says nothing
    // more, except the wound states the mirror keeps in its wound word (bloodied / dying).
    if (hero && !DERIVED_STATES.has(id)) continue;
    seen.add(id);
    out.push({ conditionId: id, duration: { type: 'none' }, source: null });
  }
  if (t.markedBy && !seen.has('marked')) out.push({ conditionId: 'marked', duration: { type: 'none' }, source: t.markedBy });
  return out;
}

/**
 * 0.8.365 (jPz2xiJH: "the Bloodied icon has disappeared with the pill condition marker update"): the pills a
 * token's foot draws. 0.8.363's pills dropped Bloodied whenever the token had hit points and left it to the thin red
 * square drawn round the token — which a red (enemy) circle hides, so a bloodied monster looked fresh. Bloodied is now
 * the first pill again on every seat, read from the token's hit points where it has them (a stale flag on a healed
 * creature is not drawn) and from the flat list or a hero's public wound word where it does not. Hit points the viewer
 * may not see stay unseen: the pill says bloodied, which the table is told by the rules, never a number.
 */
export function tokenBadgeEntries(t: TokenConditionsLike & {
  currentHp?: number | null; maxHp?: number | null; heroState?: (TokenConditionsLike['heroState'] & { wound?: string | null }) | null;
}): ConditionEntryLike[] {
  const rest = tokenConditionEntries({ ...t, markedBy: null }).filter(c => c.conditionId !== 'bloodied');
  const max = t.maxHp ?? 0;
  const hasHp = max > 0 && typeof t.currentHp === 'number';
  const bloodied = hasHp
    ? (t.currentHp as number) > 0 && (t.currentHp as number) <= Math.floor(max / 2)
    : (t.statusEffects ?? []).includes('bloodied') || (t.activeConditions ?? []).some(c => c?.conditionId === 'bloodied')
      || t.heroState?.wound === 'bloodied';
  return bloodied ? [{ conditionId: 'bloodied', duration: { type: 'none' }, source: null }, ...rest] : rest;
}

// ── Turn boundaries ─────────────────────────────────────────────────────────────────────────────────────────────────

/** A token's own entries (a character's live-doc conditions are not here: their save-ends are its player's to roll,
 *  their turn tags are read with `liveTagsEnding`). */
export interface BoundaryToken {
  id: string;
  activeConditions?: ReadonlyArray<ConditionEntryLike> | null;
}

export interface BoundaryResult {
  /** Conditions that end now. */
  remove: Array<{ tokenId: string; conditionId: string; why: string }>;
  /** Save-ends conditions the creature saves against now (the end of its own turn). */
  saves: Array<{ tokenId: string; conditionId: string }>;
}

/**
 * What a turn boundary does to the conditions tokens carry.
 *  - The START of X's turn ends every "until the start of X's next turn".
 *  - The END of X's turn (in round `round`) ends every "until the end of X's next turn" — except one laid during this
 *    same turn of X's (`count` = this round), which waits for X's next turn — and asks X to save against each of its
 *    save-ends conditions.
 *  - A duration tied to a creature no longer in the fight (`inFight` — taken out of the order, or a defeated monster
 *    whose turns the order now skips) can never reach its creature's turn: it ends at the next boundary of its kind,
 *    where that turn would have come at the latest. (The printed rules do not cover a creature that leaves; this is
 *    the table's ruling, said in the log.)
 */
export function turnBoundary(
  boundary: { kind: 'start' | 'end'; tokenId: string; round: number },
  tokens: readonly BoundaryToken[],
  inFight: ReadonlySet<string>,
): BoundaryResult {
  const remove: BoundaryResult['remove'] = [];
  const saves: BoundaryResult['saves'] = [];
  for (const t of tokens) {
    for (const c of t.activeConditions ?? []) {
      const type = c.duration?.type;
      if (boundary.kind === 'end' && type === 'saveEnds' && t.id === boundary.tokenId) {
        saves.push({ tokenId: t.id, conditionId: c.conditionId });
        continue;
      }
      const wantType = boundary.kind === 'start' ? 'untilStartOfNextTurn' : 'untilEndOfNextTurn';
      if (type !== wantType) continue;
      const who = whoseTokenId(c.duration, t.id);
      if (!who) continue;
      if (who === boundary.tokenId) {
        if (boundary.kind === 'end' && c.duration?.count != null && c.duration.count >= boundary.round) continue;
        remove.push({ tokenId: t.id, conditionId: c.conditionId, why: 'turn' });
      } else if (!inFight.has(who)) {
        remove.push({ tokenId: t.id, conditionId: c.conditionId, why: 'gone' });
      }
    }
  }
  return { remove, saves };
}

/** The live-doc conditions of a character that end at the start / end of its own turn (its turn tags). */
export function liveTagsEnding(
  kind: 'start' | 'end',
  live: { conditions?: readonly string[] | null; conditionDurations?: Record<string, string> | null } | null | undefined,
): string[] {
  const tag = kind === 'start' ? 'startOfMyNextTurn' : 'endOfMyNextTurn';
  const d = live?.conditionDurations ?? {};
  return (live?.conditions ?? []).filter(id => d[id] === tag);
}

/** The live-doc conditions of a character that last the encounter. */
export function liveEncounterConditions(
  live: { conditions?: readonly string[] | null; conditionDurations?: Record<string, string> | null } | null | undefined,
): string[] {
  const d = live?.conditionDurations ?? {};
  return (live?.conditions ?? []).filter(id => d[id] === 'encounter');
}

/**
 * 0.8.366 (fix lane F1 — the verifier: a creature still marked when the next fight started, and still Slowed): what the
 * end of a fight ends, the same rule as a fight the table runs (proving/tableConditions `outlasts`). A mark, a quarry, a
 * curse or an oath; "until the end of the encounter"; anything timed to a turn (the end or start of a creature's next turn,
 * rounds, a stance); and save-ends effects (PHB p.278: out of combat the creature saves at the end of each of its turns
 * until it succeeds — over before the next fight). A condition with no set end (prone, grabbed, a noted state) stays.
 */
const MARKS_AND_DESIGNATIONS: ReadonlySet<string> = new Set(['marked', 'quarry', 'curse', 'oath']);
export function endsWithTheFight(e: { conditionId: string; duration?: { type?: string } | null }): boolean {
  if (MARKS_AND_DESIGNATIONS.has(e.conditionId)) return true;
  const t = e.duration?.type;
  return t === 'encounter' || t === 'saveEnds' || t === 'untilEndOfNextTurn' || t === 'untilStartOfNextTurn' || t === 'rounds' || t === 'stance';
}

/** The same on a character's live doc: its 'encounter' and turn tags, its save-ends list and its marks. */
export function liveEndsWithTheFight(
  live: { conditions?: readonly string[] | null; conditionDurations?: Record<string, string> | null; saveEnds?: readonly string[] | null } | null | undefined,
): string[] {
  const d = live?.conditionDurations ?? {};
  const se = new Set(live?.saveEnds ?? []);
  return (live?.conditions ?? []).filter(id => MARKS_AND_DESIGNATIONS.has(id) || se.has(id)
    || d[id] === 'encounter' || d[id] === 'endOfMyNextTurn' || d[id] === 'startOfMyNextTurn');
}

/** Is a new turn LATER in the fight than the last one seen (a step back, or the same turn, is not a boundary)? */
export function isLaterTurn(prev: { round: number; turnIndex: number } | null, next: { round: number; turnIndex: number }): boolean {
  if (!prev) return true;
  return next.round > prev.round || (next.round === prev.round && next.turnIndex > prev.turnIndex);
}

/** A creature the picker can tie a turn duration to. */
export interface PickerCreature { tokenId: string; name: string }

/** What the picker hands back: the condition (or a custom effect's id, name and note), how long, who laid it. */
export interface PickedCondition {
  conditionId: string;
  duration: ConditionDuration;
  source: string;
  label?: string;
  note?: string;
}

// ── The picker ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** The printed conditions (PHB 277, RC 229–233). "Marked" sits with the marks, curses and quarry. */
const PRINTED_CONDITIONS = [
  'blinded', 'dazed', 'deafened', 'dominated', 'dying', 'grabbed', 'helpless', 'immobilized', 'petrified', 'prone',
  'removedFromPlay', 'restrained', 'slowed', 'stunned', 'surprised', 'unconscious', 'weakened',
];
const DESIGNATIONS = ['marked', 'curse', 'oath', 'quarry'];
/** Never offered by hand: each carries a number a bare toggle cannot give (the penalty, the bonus, the hit points). */
const NOT_BY_HAND = new Set([...POWER_PLACED_CONDITIONS, 'powerDefBonus']);

export interface PickerGroup { id: 'conditions' | 'designations' | 'states'; title: string; ids: string[] }

const byLabel = (a: string, b: string): number => conditionName(a).localeCompare(conditionName(b));

/** The picker's groups, each alphabetical, filtered by a search (name, id or rules text; case ignored). */
export function pickerGroups(query = ''): PickerGroup[] {
  const q = query.trim().toLowerCase();
  const match = (id: string): boolean => {
    if (!q) return true;
    const c = CONDITIONS_4E[id];
    return id.toLowerCase().includes(q) || (c?.label ?? '').toLowerCase().includes(q) || (c?.effect ?? '').toLowerCase().includes(q);
  };
  const grouped = new Set([...PRINTED_CONDITIONS, ...DESIGNATIONS]);
  const states = Object.keys(CONDITIONS_4E).filter(id => !grouped.has(id) && !NOT_BY_HAND.has(id));
  const groups: PickerGroup[] = [
    { id: 'conditions', title: 'Conditions', ids: PRINTED_CONDITIONS.filter(id => CONDITIONS_4E[id]).sort(byLabel) },
    { id: 'designations', title: 'Marks, curses and quarry', ids: DESIGNATIONS.filter(id => CONDITIONS_4E[id]).sort(byLabel) },
    { id: 'states', title: 'Other states', ids: states.sort(byLabel) },
  ];
  return groups.map(g => ({ ...g, ids: g.ids.filter(match) })).filter(g => g.ids.length > 0);
}

// ── The token badge ─────────────────────────────────────────────────────────────────────────────────────────────────

const BADGE_CODES: Record<string, string> = {
  blinded: 'Bl', dazed: 'Dz', deafened: 'Df', dominated: 'Dm', dying: 'Dy', stabilized: 'Sb', consciousDying: 'CD',
  grabbed: 'Gr', helpless: 'He', immobilized: 'Im', marked: 'M', petrified: 'Pe', prone: 'Pr', restrained: 'Re',
  slowed: 'Sl', stunned: 'St', surprised: 'Su', unconscious: 'Un', weakened: 'Wk', bloodied: 'Bd',
  partialConcealment: 'PC', totalConcealment: 'TC', cover: 'Cv', superiorCover: 'SC', grantingAdvantage: 'CA',
  insubstantial: 'In', invisible: 'Iv', hidden: 'Hd', flying: 'Fl', burrowing: 'Bu', mounted: 'Mt', squeezing: 'Sq',
  running: 'Ru', charging: 'Ch', dead: 'Dd', removedFromPlay: 'RP', powerDefPenalty: '−D', noOpportunityAttacks: 'NO',
  allyHitHeal: 'Se', powerDefBonus: '+D', quarry: 'Q', curse: 'Cu', oath: 'Oa', secondWind: 'SW',
};

/** The one or two letters a token's badge draws for a condition (the same on every system — no emoji font). */
export function badgeCode(e: { conditionId: string; label?: string | null }): string {
  const code = BADGE_CODES[e.conditionId];
  if (code) return code;
  const name = conditionName(e.conditionId, e.label).replace(/[^A-Za-z0-9]/g, '');
  if (!name) return '?';
  return name.length === 1 ? name.toUpperCase() : name[0].toUpperCase() + name[1].toLowerCase();
}

/** A condition's badge colour (custom effects a neutral violet). */
export function badgeColor(conditionId: string): string {
  return CONDITIONS_4E[conditionId]?.color ?? '#7a5fa8';
}
