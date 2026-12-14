/**
 * 0.8.351 — lane O-GRAMMAR-B (the Nov 5 everything release): pure readers and judges the lane's grammar items share. No
 * engine imports here — everything takes plain records — so the call sites (compilePcPower.ts, effectText.ts,
 * modifiers.ts, the engine module engine/oGrammarBEngine.ts) change by a line or two.
 *
 *  - item 3: a parent card's WINDOW for its child — "Until the end of your next turn, you can use the Echoing Boom Attack
 *    power" — read into a marker the engine keeps on the user (`affectedBy` + `window`), and judged for `self.powerActive`;
 *  - item 4: forced-move destinations that name an anchor (a summoned creature, a conjuration, a companion) or a set of
 *    squares (a named zone, outside the burst, beside any creature).
 */
import type { Combatant, ConditionKind, DurationShorthand, Effect, MoveDestination, PowerDef, Predicate, TriggerDef } from './types.js';
import { LookbehindFree, afterChar } from '../rules/lookbehindFree.js';

/** The sentence split above without its lookbehind (Safari 16.0–16.3): a sentence end, or a tabbed / newlined bullet. */
const SPLIT_GRAMMAR_B_SENTENCES = new LookbehindFree([[/\s+/, afterChar(/[.!]/)], [/\s*\t\*\s*|\s*\n\*\s*/]], '');

// ── Item 3: parent windows ─────────────────────────────────────────────────────────────────────────────────────────────

/** The condition words a "while the target is … by this power" window may be held to. */
export const WINDOW_HOLD_WORDS: Record<string, ConditionKind> = {
  immobilized: 'immobilized', slowed: 'slowed', petrified: 'petrified', dazed: 'dazed', stunned: 'stunned', restrained: 'restrained',
  marked: 'marked', grabbed: 'grabbed', weakened: 'weakened', blinded: 'blinded', dominated: 'dominated',
};

interface WindowClock { duration: DurationShorthand; holds?: ConditionKind[]; once?: boolean; stanceUnseen?: boolean; len: number; words: string }

/** A window's clock at the START of `s` ("Until the end of your next turn", "Until the mark ends", "Once during this
 *  encounter", "While the target is immobilized or slowed by this power"). Null for anything else — "Until the stance
 *  ends" on a card that entered no stance the engine sees is not a clock this reader can keep. */
function clockAt(s: string): WindowClock | null {
  const t = s.replace(/^\s+/, '');
  const off = s.length - t.length;
  const hold = (words: string): ConditionKind[] | null => {
    const ks = words.split(/\s*,\s*(?:or\s+|and\s+)?|\s+(?:or|and)\s+/).map(w => WINDOW_HOLD_WORDS[w.trim().toLowerCase()]);
    return ks.length && ks.every(Boolean) ? ks : null;
  };
  const HOLD_RE = /^while (?:the target|the primary target|at least one primary target|the secondary target|that creature) is ([a-z]+(?:(?:,\s*|,?\s+or\s+|,?\s+and\s+)[a-z]+)*) by this power\b/i;
  let m: RegExpExecArray | null;
  if ((m = /^once (?:during|before the end of) (?:this|the) encounter\b/i.exec(t))) {
    const rest = t.slice(m[0].length);
    const h = /^\s+(while (?:the target|the primary target|at least one primary target) is ([a-z]+(?:(?:,\s*|,?\s+or\s+|,?\s+and\s+)[a-z]+)*) by this power)\b/i.exec(rest);
    const holds = h ? hold(h[2]) : null;
    if (h && holds) return { duration: 'encounter', holds, once: true, len: off + m[0].length + h[0].length, words: `${m[0]} ${h[1]}` };
    return { duration: 'encounter', once: true, len: off + m[0].length, words: m[0] };
  }
  if ((m = /^once before the (start|end) of your next turn\b/i.exec(t))) return { duration: m[1].toLowerCase() === 'start' ? 'sont' : 'eont', once: true, len: off + m[0].length, words: m[0] };
  if ((m = /^until the end of your next turn\b/i.exec(t))) return { duration: 'eont', len: off + m[0].length, words: m[0] };
  if ((m = /^until the start of your next turn\b/i.exec(t))) return { duration: 'sont', len: off + m[0].length, words: m[0] };
  if ((m = /^until the end of (?:the|this) encounter\b/i.exec(t))) return { duration: 'encounter', len: off + m[0].length, words: m[0] };
  if ((m = /^until the end of your turn\b/i.exec(t))) return { duration: 'thisTurn', len: off + m[0].length, words: m[0] };
  if ((m = /^until the (mark|grab) ends\b/i.exec(t))) return { duration: 'encounter', holds: [m[1].toLowerCase() === 'mark' ? 'marked' : 'grabbed'], len: off + m[0].length, words: m[0] };
  // A stance card whose stance the engine does not see (it compiled none): the window cannot outlast the encounter, and
  // while it is open the stance's end is the seat's to judge.
  if ((m = /^until the stance ends\b/i.exec(t))) return { duration: 'encounter', stanceUnseen: true, len: off + m[0].length, words: m[0] };
  if ((m = HOLD_RE.exec(t))) { const holds = hold(m[1]); if (holds) return { duration: 'encounter', holds, len: off + m[0].length, words: m[0] }; }
  return null;
}

/** A clock anywhere in `s` (a window printed after its child: "… once per round until the end of the encounter if …"). */
function clockIn(s: string): (WindowClock & { at: number }) | null {
  const re = /\b(?:once (?:during|before)|until the|while (?:the|at least))\b/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const c = clockAt(s.slice(m.index));
    if (c) return { ...c, at: m.index };
  }
  return null;
}

/** The child card's name at the start of `rest` (after "you can use the …"): capitalised words and their joining "of the";
 *  "the secondary power" names the card's secondary power. Returns the name and how much of `rest` it took (with a
 *  following "power" / "attack action"). */
function childNameAt(rest: string): { name: string; len: number } | null {
  const sec = /^secondary power\b/i.exec(rest);
  if (sec) return { name: 'secondary power', len: sec[0].length };
  const words = rest.split(/(\s+)/);
  const taken: string[] = [];
  let len = 0;
  for (let i = 0; i < words.length; i += 2) {
    const w = words[i].replace(/[.,;:]+$/, '');
    const next = (words[i + 2] ?? '').replace(/[.,;:]+$/, '');
    const cap = /^[A-Z0-9][\w'’-]*$/.test(w);
    const joiner = /^(?:of|the|and|from|in)$/.test(w) && taken.length > 0 && (/^[A-Z]/.test(next) || /^(?:of|the)$/.test(next));
    if (!(cap || joiner)) break;
    taken.push(w);
    len += words[i].length + (words[i + 1]?.length ?? 0);
    if (w !== words[i]) break; // the word carried the sentence's punctuation
  }
  if (!taken.length) return null;
  let name = taken.join(' ');
  let used = len;
  const tail = rest.slice(used);
  const pw = /^\s*(?:power|attack action)\b/i.exec(tail);
  if (pw) used += pw[0].length;
  else if (/\s+power$/i.test(name)) name = name.replace(/\s+power$/i, '');
  return { name: name.trim(), len: used };
}

/** "as an immediate interrupt", "as a free action" — how the child is used, not when; not a qualifier. */
const ACTION_WORDS = /\b(?:as an? (?:immediate interrupt|immediate reaction|free action|minor action|move action|standard action|opportunity action))\b|,?\s*which can be used as an? (?:melee |ranged )?basic attack\b/gi;

export interface ReadWindow { line: 'effect' | 'hit' | 'miss'; sentence: string; effect: Extract<Effect, { kind: 'affectedBy' }> }

/**
 * Item 3 (owed since 0.8.348, D-GRAMMAR item 10's gap): the parent card's sentence that opens its child's window —
 *   "Until the end of your next turn, you can use the Echoing Boom Attack power."              (eont; Sustain Minor keeps it)
 *   "Until the end of the encounter, the primary target gains resist 5 fire, and you can use the Spirit of the Shielding
 *    Fire Attack power."                                                                        (encounter)
 *   "In addition, you can use the Static Shell Attack power once per round until the end of the encounter if the primary
 *    target is within 5 squares of you."                                        (encounter; the rest is the seat's call)
 *   "Until the mark ends, you can use the Judgment's Levy Attack power against the target."    (while its mark stands)
 *   "Until the end of the encounter, you gain …. In addition, you can use the secondary power once per round." (the line's
 *    own clock, the sentence's "once per round" the seat's call)
 * read into a marker on the user: `affectedBy` with `window` (the engine keeps it, `self.powerActive` reads it). What the
 * sentence says beyond the clock and the child ("once per round", "against the target", "if the primary target is within
 * 5 squares of you", "when the ally is within 10 squares of you") rides as `qualifier`: an open window then answers
 * `manual` (the seat judges the rest), a closed one still refuses. A card that enters a stance or places a zone or a
 * conjuration is judged by those (modifiers.ts) and gets no window. `lines` are the printed lines walked.
 */
export function readPowerWindows(lines: Array<['effect' | 'hit' | 'miss', string | null | undefined]>, sustainLine: string | null | undefined, parentName: string): ReadWindow[] {
  const out: ReadWindow[] = [];
  const sl = /^\s*sustain\s+(minor|move|standard)\s*:\s*the (?:effect|power|window) persists\b[^.]*\.?\s*$/i.exec(sustainLine ?? '');
  for (const [line, text] of lines) {
    if (!text) continue;
    const sentences = text.replace(/\r/g, ' ').split(SPLIT_GRAMMAR_B_SENTENCES).map(s => s.trim()).filter(Boolean);
    const lineClock = sentences.length ? clockAt(sentences[0].replace(/^(?:effect|hit|miss):\s*/i, '')) : null;
    sentences.forEach((raw, idx) => {
      const s = raw.replace(/^(?:effect|hit|miss):\s*/i, '').replace(/^\*\s*/, '').replace(/[.]+$/, '');
      const use = /\b(?:you\s+)?(?:can|may)\s+(?:use|command your beast companion to use)\s+(?:the\s+)?(?:power\s+)?/i.exec(s);
      if (!use) return;
      const named = childNameAt(s.slice(use.index + use[0].length));
      if (!named || named.name.trim().toLowerCase() === parentName.trim().toLowerCase()) return;
      // What comes before "you can use": joiners, a clock, a clause.
      let pre = s.slice(0, use.index).replace(/^(?:in addition|additionally|also),?\s*/i, '').trim();
      let clock: WindowClock | null = clockAt(pre);
      const qualifiers: string[] = [];
      let conjoined = false;
      if (clock) {
        if (clock.once) qualifiers.push('once');
        if (clock.stanceUnseen) qualifiers.push('while the stance lasts');
        pre = pre.slice(clock.len).replace(/^[\s,]+/, '');
      }
      if (pre) {
        // "…, the primary target gains resist 5 fire, and" — a clause of its own joined by "and"; anything else ("when the
        // ally is within 10 squares of you,") is a condition on the use.
        if (/(?:,\s*|\s)and$/i.test(pre) || /^and$/i.test(pre)) conjoined = true;
        else qualifiers.push(pre.replace(/[\s,]+$/, ''));
      }
      let tail = s.slice(use.index + use[0].length + named.len).replace(ACTION_WORDS, ' ').replace(/\s+/g, ' ').trim();
      tail = tail.replace(/^,?\s*at will\b/i, '').trim();
      if (!clock) {
        const inTail = clockIn(tail);
        if (inTail) {
          clock = inTail;
          if (inTail.once) qualifiers.push('once');
          tail = (tail.slice(0, inTail.at) + ' ' + tail.slice(inTail.at + inTail.len)).replace(/\s+/g, ' ').trim();
        }
      }
      // A sentence with no clock of its own takes its line's ("Until the end of the encounter, you gain …. In addition, you
      // can use the secondary power once per round."), when it is a continuation of that line — never a clause with a
      // trigger of its own ("When the target makes an attack roll …, you can use …").
      if (!clock && idx > 0 && lineClock && (!s.slice(0, use.index).trim() || conjoined || /^(?:in addition|additionally|also|you also)\b/i.test(raw.replace(/^\*\s*/, '')))) {
        clock = { ...lineClock, once: false };
      }
      if (!clock) return;
      tail = tail.replace(/^[\s,]+|[\s,]+$/g, '').replace(/^and\s+/i, '');
      if (tail) qualifiers.push(tail);
      const sustain = sl && clock.duration === 'eont' && !clock.holds ? (sl[1].toLowerCase() as 'minor' | 'move' | 'standard') : undefined;
      out.push({
        line, sentence: raw,
        effect: {
          kind: 'affectedBy', who: 'self', label: `${named.name} window`, duration: clock.duration,
          window: { child: named.name, ...(clock.holds?.length ? { holds: clock.holds } : {}), ...(qualifiers.length ? { qualifier: qualifiers.join('; ') } : {}) },
          ...(sustain ? { sustain } : {}),
        },
      });
    });
  }
  return out;
}

/** The window effects a parent card compiled (an `affectedBy` marker with `window`, on any of its lines). */
export function parentWindows(def: PowerDef): Array<Extract<Effect, { kind: 'affectedBy' }>> {
  const out: Array<Extract<Effect, { kind: 'affectedBy' }>> = [];
  const walk = (list: readonly Effect[] | undefined): void => {
    for (const e of list ?? []) {
      if (e.kind === 'affectedBy' && e.window) out.push(e);
      else if (e.kind === 'when') { walk(e.then); walk(e.else); }
    }
  };
  walk(def.effect); walk(def.hit); walk(def.miss);
  return out;
}

/**
 * Item 3: `self.powerActive` for a parent that opens a WINDOW (no stance, nothing placed). Open while its marker stands —
 * and, for a window held to what the parent put on a creature ("Until the mark ends", "While the target is immobilized or
 * slowed by this power"), while such a condition of the parent's stands on someone. Unused: "it has not been used" (as
 * since 0.8.348); used, the marker gone: "its window has closed". Open with a clause the engine does not judge answers
 * `manual` — the seat's call, as before. Null when the parent has no window (the caller's older reading stands).
 */
export function windowVerdict(combatants: Record<string, Combatant> | undefined, attacker: Combatant, parent: { def: PowerDef; expended?: boolean }, name: string): { applies: boolean | 'manual'; reason: string } | null {
  if (!parentWindows(parent.def).length) return null;
  const parentName = parent.def.name.trim().toLowerCase();
  const markers = attacker.conditions.filter(x => x.kind === 'custom' && x.data?.powerWindow && (x.sourceLabel ?? '').trim().toLowerCase() === parentName);
  if (!markers.length) {
    return { applies: false, reason: parent.expended ? `${name} is not active — its window has closed` : `${name} is not active — it has not been used` };
  }
  const creatures = Object.values(combatants ?? {});
  const open = markers.filter(m => {
    const holds = m.data?.powerWindow?.holds;
    if (!holds?.length) return true;
    const markIds = m.data?.powerWindow?.markIds ?? [];
    return creatures.some(c => !c.status.dead && !c.status.removed && c.conditions.some(x => holds.includes(x.kind) && x.sourceId === attacker.id
      && (x.kind === 'marked' ? markIds.includes(x.id) : (x.sourceLabel ?? '').trim().toLowerCase() === parentName)));
  });
  if (!open.length) {
    const holds = markers[0].data?.powerWindow?.holds ?? [];
    return { applies: false, reason: `${name} is not active — what it left (${holds.join(' or ')}) has ended` };
  }
  const plain = open.find(m => !m.data?.powerWindow?.qualifier);
  if (!plain) return { applies: 'manual', reason: `${name} is active — "${open[0].data?.powerWindow?.qualifier}" is yours to judge` };
  return { applies: true, reason: `${name} is active` };
}

// ── Item 4: forced-move destinations ───────────────────────────────────────────────────────────────────────────────────

/** Item 4: the destinations that are a SET of squares (forced moves pick among the squares in reach that qualify). */
export function isSquareSetDestination(dest: MoveDestination | undefined): boolean {
  return dest === 'adjacentToCreature' || dest === 'outsideArea' || dest === 'inNamedZone' || dest === 'adjacentToArea' || dest === 'adjacentToFoeOfMover';
}

/** Nouns "adjacent to the X" may NOT name as an anchor of its own — the grammar's other rows read those. */
const NOT_AN_ANCHOR = /^(?:target|primary target|secondary target|triggering (?:enemy|ally|creature)|burst|blast|area|zone|wall|enemy|ally|creature|attack's origin square|origin square|square|space|ground|edge|pit)\b/i;

export interface ForcedDestination { dest: MoveDestination | null; anchorName?: string; len: number; read: string }

/**
 * Item 4 (owed since 0.8.348, D-GRAMMAR item 12: "25 forced moves still go anywhere"): the destination words right after a
 * push, pull or slide's distance that the shared table (effectText.ts `destinationIn`) leaves unread — read for FORCED
 * moves only (a shift or a teleport keeps its own table):
 *   "to a square adjacent to the anomaly" (Psychic Anomaly Attack), "… the wicker man" (Wicker Man), "… the balor" (the
 *     summoned balor's own slide), "… the zephyr" (Zephyr Carry)                                     → adjacentToNamed
 *   "into a space adjacent to your Vadalis-bred griffon beast companion" (Griffon's Pull)           → adjacentToCompanion
 *   "to a square adjacent to any creature" (Inexplicable Attraction)                                → adjacentToCreature
 *   "to a square outside the burst" (Stone Root Spirit)                                             → outsideArea
 *   "to a square adjacent to the burst" (Watery Sphere's miss)                                      → adjacentToArea
 *   "to a square within the zone created by guarded land" (Land's Rebuke)                           → inNamedZone
 * Left unread on purpose: "toward the attack's origin square" (Furious Immolation's secondary — the engine centres that
 * secondary burst on the primary target, not on "the same origin square", so the pull would go nowhere) and "toward the
 * center of the burst" (Static Mote Attack's close burst is centred on the mote's square, which the pull does not use).
 * `rest` starts right after the move's count. Null when none of these is there.
 */
export function forcedDestination1105(rest: string): ForcedDestination | null {
  const lead = /^[\s,]*/.exec(rest)![0].length;
  const r = rest.slice(lead);
  const SQ = String.raw`(?:in)?to (?:a|an|the|any|another) (?:unoccupied )?(?:space|square)`;
  let m: RegExpExecArray | null;
  if ((m = new RegExp(String.raw`^${SQ} (?:that is )?adjacent to any creature\b`, 'i').exec(r))) return { dest: 'adjacentToCreature', len: lead + m[0].length, read: m[0] };
  if ((m = new RegExp(String.raw`^${SQ} (?:that is )?outside (?:of )?the (?:burst|blast|area)\b`, 'i').exec(r))) return { dest: 'outsideArea', len: lead + m[0].length, read: m[0] };
  if ((m = new RegExp(String.raw`^${SQ} (?:that is )?adjacent to the (?:burst|blast|area)\b`, 'i').exec(r))) return { dest: 'adjacentToArea', len: lead + m[0].length, read: m[0] };
  if ((m = new RegExp(String.raw`^${SQ} (?:with)?in the zone created by (?:your |the )?([a-z][a-z' -]*?)(?=$|[.,;]|\s+(?:and|then|or)\b)`, 'i').exec(r))) return { dest: 'inNamedZone', anchorName: m[1].trim(), len: lead + m[0].length, read: m[0] };
  if ((m = new RegExp(String.raw`^${SQ} (?:that is )?adjacent to your (?:[a-z'-]+ ){1,3}(?:beast|animal) companion\b`, 'i').exec(r))) return { dest: 'adjacentToCompanion', len: lead + m[0].length, read: m[0] };
  if ((m = new RegExp(String.raw`^${SQ} (?:that is )?adjacent to the ([a-z][a-z' -]*?)(?=$|[.,;]|\s+(?:and|then|or)\b)`, 'i').exec(r))) {
    const noun = m[1].trim();
    if (!NOT_AN_ANCHOR.test(noun)) return { dest: 'adjacentToNamed', anchorName: noun, len: lead + m[0].length, read: m[0] };
  }
  return null;
}

// ── Item 6: stabilizing without a check ────────────────────────────────────────────────────────────────────────────────

/**
 * Item 6 (from T-RULES 0.8.351, whose `Effect { kind: 'stabilize' }` no card compiled to): a clause that STABILIZES a
 * dying creature with no Heal check of its own —
 *   "If you've reached at least one milestone today, you also stabilize." (Ring of Dimensional Escape)
 *   "the target is stabilized", "you stabilize the target / it / that ally"
 * Compendium audit (2026-11-05, every power, feat, feature and item whose text says "stabiliz"): Ring of Dimensional Escape
 * is the only card that stabilizes without a check. Combat Medic (first aid as a minor action), River of Life Gloves and
 * Sanctified Touch (when YOU succeed on a Heal check to stabilize) and the Thought Servant (the servant makes a Heal check)
 * all go through the Heal check — see `stabilizeHooks` in engine/oGrammarBEngine.ts. A clause that names a check ("makes a
 * Heal check to stabilize") is never this reading. Returns the subject, or null.
 */
export function stabilizeClause(clause: string): 'self' | 'target' | null {
  const s = clause.trim().replace(/[.]+$/, '').replace(/^(?:and|then)\s+/i, '');
  if (/\bcheck\b/i.test(s)) return null;
  if (/^you (?:also |instead )?(?:become |are )?(?:stabilize|stabilized|stable)$/i.test(s)) return 'self';
  if (/^(?:the target|it|that ally|the ally|the triggering ally|the dying (?:ally|creature)|that creature) (?:is|becomes) (?:also )?(?:stabilized|stable)$/i.test(s)) return 'target';
  if (/^you (?:also |instead )?stabilize (?:the target|it|that ally|the ally|the triggering ally|the dying (?:ally|creature)|him or her|that creature)$/i.test(s)) return 'target';
  return null;
}

/** Item 6: "You don't make death saving throws unless you take more damage" — what stabilizing MEANS (said after a
 *  stabilize; the effect already does it). */
export const STABLE_MEANING = /^(?:you|it|the target|that ally|the creature) (?:don't|doesn't|do not|does not) make death saving throws (?:unless|until) (?:you|it|he or she|they) (?:take|takes) (?:more |any )?damage\.?$/i;

/** Item 6: "If you've reached at least one milestone today" — the user's milestones of the day (Ring of Dimensional
 *  Escape; the item-daily budget's own count, `usage.milestones`). */
export function milestonePredicate(s: string): Predicate | null {
  return /^(?:if )?you(?:'ve| have) reached at least (?:one|1) milestone (?:today|this day)$/i.test(s.trim()) ? { kind: 'self.resource', what: 'milestones', min: 1 } : null;
}

/**
 * Item 6 (Sanctified Touch, the epic cleric feature: "When you use the Heal skill, any creature you grant a saving throw or
 * stabilize with a successful Heal check can spend a healing surge."): the stabilize half is the healer's own
 * `stabilizedCreature` event — the creature stabilized spends a healing surge (it regains its surge value and so wakes).
 * The saving-throw half (First Aid's grant a save) has no event of its own and stays a note. Null for any other sentence.
 */
export function stabilizeSurgeTrigger(sentence: string, label: string): { trigger: TriggerDef; note: string | null } | null {
  const m = /^(?:when you use the heal skill,\s*)?any creature you (grant a saving throw (?:to )?or )?stabilize with a successful heal check can spend a healing surge\.?$/i.exec(sentence.trim());
  if (!m) return null;
  return {
    trigger: { when: 'stabilizedCreature', who: 'self', actionCost: 'none', auto: true, label: `${label}: healing surge`, then: { effects: [{ kind: 'heal', surge: true, who: 'triggering' }] } },
    note: m[1] ? 'any creature you grant a saving throw with a successful Heal check can spend a healing surge — by hand' : null,
  };
}

// ── Item 4: the creature the card slides is the anchor it names ────────────────────────────────────────────────────────

/** The forced moves whose object the subject grammar could not read ("slide the living zephyr"), with the object's last
 *  word — kept beside the effect while the line is read, never on it. */
const UNREAD_MOVER = new WeakMap<Effect, string>();
export function noteUnreadMover(e: Effect, objectPhrase: string): void {
  const m = /^the\s+(?:[a-z'-]+\s+)*?([a-z'-]+)$/i.exec(objectPhrase.trim());
  if (m) UNREAD_MOVER.set(e, m[1].toLowerCase());
}

/**
 * Item 4 (Zephyr Carry: "You slide the living zephyr up to 3 squares, and then slide the enemy up to 5 squares to a square
 * adjacent to the zephyr"): a slide whose object went unread but names the very creature a later move of the same line is
 * aimed beside (`adjacentToNamed`) moves that creature — the user's companion — not the target the unread object fell back
 * to. Called once the line's effects are read.
 */
export function bindAnchorMovers(effects: Effect[]): void {
  const anchors = new Set(effects.flatMap(e => (e.kind === 'forcedMove' && e.destination === 'adjacentToNamed' && e.anchorName ? [e.anchorName.toLowerCase().split(/\s+/).pop()!] : [])));
  if (!anchors.size) return;
  for (let i = 0; i < effects.length; i++) {
    const e = effects[i];
    const noun = UNREAD_MOVER.get(e);
    if (e.kind !== 'forcedMove' || !noun || !anchors.has(noun)) continue;
    const { destination: _d, anchorName: _a, ...rest } = e;
    effects[i] = { ...rest, who: 'companion' };
  }
}
