/**
 * Hit/Effect text → applicable 4e effects (table-complete GAP A).
 *
 * Parses the rider clauses of a power's Hit/Effect lines into structured
 * effects the VTT's attack-resolution apply can write to targets:
 * conditions with durations, ongoing damage, forced movement, prone.
 *
 * FAIL CLOSED, like the item-property parser: emit only phrasings we can
 * state unambiguously. Anything else stays book text on the card — the
 * DM applies it by hand as today.
 *
 * Grammar (from the corpus's own conventions):
 *   "the target is dazed (save ends)"
 *   "the target is knocked prone"  /  "falls prone"
 *   "the target is slowed and takes ongoing 5 fire damage (save ends)"
 *   "... until the end of your next turn" / "until the start of your next
 *    turn" / "until the end of the encounter"
 *   "you push the target 3 squares" / "the target is pushed 2 squares"
 *   "slide the target 3 squares" / "pull the target 2 squares"
 */

export type HitEffectDuration =
  | { type: 'saveEnds' }
  | { type: 'untilEndOfNextTurn'; whose: 'attacker' }
  | { type: 'untilStartOfNextTurn'; whose: 'attacker' }
  | { type: 'encounter' };

export interface ParsedHitEffect {
  /** 0.8.354: `allyHitHeal` — "The next ally who hits it … regains hit points equal to X" (Astral Seal): `amountText`
   *  is X, in the card's words; the table turns it into a number with the caster's own modifiers. */
  kind: 'condition' | 'ongoing' | 'forcedMovement' | 'allyHitHeal';
  /** 0.8.354: a penalty (or bonus) to the target's defenses that rides the condition — keys ac / fortitude / reflex /
   *  will / all, the shape getTokenDefense reads ("the target takes a –2 penalty to all defenses"). */
  bonuses?: Record<string, number>;
  /** 0.8.354: the amount's own words for `allyHitHeal` ("2 + your Charisma modifier"). */
  amountText?: string;
  /** conditions4e id ('dazed', 'prone', …) when kind is condition. */
  conditionId?: string;
  duration?: HitEffectDuration;
  /** Ongoing damage amount / type. */
  amount?: number;
  damageType?: string;
  /** Forced movement. */
  movement?: { type: 'push' | 'pull' | 'slide'; distance: number };
  /** The matched source phrase (UI label + audit trail). */
  text: string;
}

/** Conditions the apply pipeline knows how to write (conditions4e ids). */
const CONDITION_WORDS: Record<string, string> = {
  blinded: 'blinded', dazed: 'dazed', deafened: 'deafened',
  dominated: 'dominated', grabbed: 'grabbed', immobilized: 'immobilized',
  marked: 'marked', petrified: 'petrified', restrained: 'restrained',
  slowed: 'slowed', stunned: 'stunned', weakened: 'weakened', helpless: 'helpless',
};

const CONDITION_ALT = Object.keys(CONDITION_WORDS).join('|');

/**
 * Update 2 (W1-PENALTY): a clock that runs to the next turn of the creature USING the card — "your", "its", "the
 * caster's", or the card's own creature by name: a monster's card names itself ("until the end of the goblin's next
 * turn", "until the start of the hobgoblin warcaster's next turn"), and until now no rider of a monster's hit with
 * such a clock was read at the by-hand table at all. Somebody else's turn ("the target's", "an ally's", "the enemy's
 * next turn") is not this clock and stays unread. `s` is lower-case; `verbs` = the words that may lead it.
 */
const SOMEBODY_ELSES_TURN = /\b(?:target|ally|allies|enemy|enemies|creature|creatures|attacker|character|hero)$/;
function turnClock(s: string, verbs = 'until'): HitEffectDuration | undefined {
  const m = new RegExp(String.raw`(?:${verbs}) the (end|start) of (?:your|the caster(?:'|’)s|its|the ([a-z][a-z -]{0,40}?)(?:'|’)s) next turn`).exec(s);
  if (!m) return undefined;
  if (m[2] && SOMEBODY_ELSES_TURN.test(m[2].trim())) return undefined;
  return m[1] === 'end' ? { type: 'untilEndOfNextTurn', whose: 'attacker' } : { type: 'untilStartOfNextTurn', whose: 'attacker' };
}

function durationAfter(text: string, from: number): HitEffectDuration | undefined {
  // Look at the clause following the match for a duration marker; stop at
  // sentence end so one rider's duration never leaks onto the next.
  const tail = text.slice(from, from + 90).split(/[.;]/)[0].toLowerCase();
  if (/\(save ends\)|\(save ends both\)/.test(tail)) return { type: 'saveEnds' };
  const turn = turnClock(tail);
  if (turn) return turn;
  if (/until the end of the encounter/.test(tail)) return { type: 'encounter' };
  return undefined;
}

export function parseHitEffects(text: string | null | undefined): ParsedHitEffect[] {
  if (!text) return [];
  // Both-hit/both-miss clauses are CONDITIONAL — parsing them here applied
  // Stunning Steel's "If both attacks hit, the target is stunned…" on any
  // single hit (ENG-6 catch). They parse separately via parseBothHitRider
  // and land only when the condition held.
  text = splitBothHitRiders(text).base;
  const out: ParsedHitEffect[] = [];
  const seen = new Set<string>();
  const push = (e: ParsedHitEffect) => {
    const key = `${e.kind}:${e.conditionId ?? ''}:${e.amount ?? ''}:${e.movement?.type ?? ''}:${e.movement?.distance ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(e);
  };

  // Ongoing damage: "ongoing 5 fire damage (save ends)" / "ongoing 10
  // damage (save ends)". Ongoing without save-ends still ticks — default
  // duration saveEnds per RAW ongoing rules.
  const ongoingRe = /\bongoing\s+(\d+)\s+((?:[a-z]+\s+){0,2}?)damage/gi;
  for (let m; (m = ongoingRe.exec(text)); ) {
    const type = m[2].trim().toLowerCase().replace(/\s+and\s+/g, ' and ');
    push({
      kind: 'ongoing',
      amount: parseInt(m[1], 10),
      damageType: type || 'untyped',
      duration: durationAfter(text, m.index) ?? { type: 'saveEnds' },
      text: m[0] + ' (save ends)',
    });
  }

  // Conditions: "the target is dazed (save ends)" / "is slowed and
  // weakened (save ends)" / "it is immobilized until the end of your next
  // turn". Each condition word within the clause gets the clause duration.
  const condClauseRe = new RegExp(
    String.raw`\b(?:target|it|creature|enemy)\s+(?:is|becomes|is also)\s+((?:(?:${CONDITION_ALT})(?:\s*(?:,|and)\s*)?)+)`,
    'gi');
  for (let m; (m = condClauseRe.exec(text)); ) {
    const clauseEnd = m.index + m[0].length;
    const duration = durationAfter(text, clauseEnd - 10);
    const words = m[1].toLowerCase().match(new RegExp(CONDITION_ALT, 'g')) ?? [];
    for (const w of words) {
      // No parseable duration → fail closed: without one we can't expire
      // it correctly, and (save ends) is NOT a safe default for plain
      // conditions (unlike ongoing damage). Exception: grabbed — like
      // prone it has no clock (it ends by escaping), so it lands and the
      // table clears it by hand.
      if (!duration && w !== 'grabbed') continue;
      push({
        kind: 'condition', conditionId: CONDITION_WORDS[w],
        ...(duration ? { duration } : {}),
        text: duration ? `${w} ${durText(duration)}` : w,
      });
    }
  }

  // 0.8.354 (aYXnKVD8 — Phantasmal Assault: "the target grants combat advantage and can't make opportunity
  // attacks until the end of your next turn"; 25U2YC6U — Astral Seal: "Until the end of your next turn, the target takes
  // a –2 penalty to all defenses. The next ally who hits it before the end of your next turn regains hit points equal to
  // 2 + your Charisma modifier."): four more riders the table can state without guessing. Each needs its clock, like
  // every condition above; a clause with none stays the card's own text.
  {
    /** The clock of the sentence the match sits in — after the match, or leading it ("Until the end of your next turn, …"). */
    const clockOf = (at: number): HitEffectDuration | undefined => {
      const start = Math.max(text.lastIndexOf('.', at), text.lastIndexOf(';', at), text.lastIndexOf('\r', at), text.lastIndexOf('\n', at)) + 1;
      const lead = text.slice(start, at).toLowerCase();
      const leadTurn = turnClock(lead, String.raw`\buntil`);
      if (leadTurn) return leadTurn;
      if (/\buntil the end of the encounter\b/.test(lead)) return { type: 'encounter' };
      const tail = text.slice(at, at + 140).split(/[.;]/)[0].toLowerCase();
      if (/\(save ends(?: both| all)?\)/.test(tail)) return { type: 'saveEnds' };
      const tailTurn = turnClock(tail, String.raw`\b(?:until|before)`);
      if (tailTurn) return tailTurn;
      if (/\buntil the end of the encounter\b/.test(tail)) return { type: 'encounter' };
      return undefined;
    };
    const SUBJECT = String.raw`\b(?:target|it|creature|enemy)\s+(?:also\s+)?`;
    // "the target grants combat advantage [to you | to you and your allies] until …"
    const ca = new RegExp(String.raw`${SUBJECT}grants?\s+combat\s+advantage(\s+to\s+you(?!\s+and\b))?`, 'i').exec(text);
    if (ca) {
      const duration = clockOf(ca.index);
      if (duration) push({ kind: 'condition', conditionId: 'grantingAdvantage', duration, text: `grants combat advantage${ca[1] ? ' (to the attacker)' : ''} ${durText(duration)}` });
    }
    // "… can't make opportunity attacks until …" — said of the creature the clause is about.
    const noOa = /\b(?:can(?:'|’)t|cannot)\s+make\s+opportunity\s+attacks\b/i.exec(text);
    if (noOa && new RegExp(String.raw`${SUBJECT}[^.;]{0,80}$`, 'i').test(text.slice(0, noOa.index))) {
      const duration = clockOf(noOa.index);
      if (duration) push({ kind: 'condition', conditionId: 'noOpportunityAttacks', duration, text: `can't make opportunity attacks ${durText(duration)}` });
    }
    // "the target takes a –2 penalty to all defenses" / "… to AC" / "… to Fortitude and Will"
    const pen = new RegExp(String.raw`${SUBJECT}takes?\s+an?\s+[-–−](\d+)\s+penalty\s+to\s+(all\s+defenses|ac|fortitude|reflex|will)(?:\s+(?:and|or)\s+(ac|fortitude|reflex|will))?(?:\s+defenses?)?\b`, 'i').exec(text);
    if (pen) {
      const duration = clockOf(pen.index);
      const n = -parseInt(pen[1], 10);
      const keys = [pen[2], pen[3]].filter(Boolean).map(k => (/^all/i.test(k!) ? 'all' : k!.toLowerCase()));
      if (duration && n < 0) {
        push({ kind: 'condition', conditionId: 'powerDefPenalty', duration, bonuses: Object.fromEntries(keys.map(k => [k, n])),
          text: `${n} to ${keys.map(k => (k === 'all' ? 'all defenses' : k === 'ac' ? 'AC' : k.charAt(0).toUpperCase() + k.slice(1))).join(' and ')} ${durText(duration)}` });
      }
    }
    // "The next ally who hits it before the end of your next turn regains hit points equal to 2 + your Charisma modifier."
    const heal = /\bthe next ally (?:who|that) hits (?:it|the target)\b([^.;]*?)\bregains? hit points equal to ([^.;]+)/i.exec(text);
    if (heal) {
      const duration = clockOf(heal.index + 'the next ally'.length);
      if (duration) out.push({ kind: 'allyHitHeal', duration, amountText: heal[2].trim(), text: `the next ally who hits it regains hit points equal to ${heal[2].trim()} (${durText(duration)})` });
    }
  }

  // Prone: "is knocked prone" / "falls prone" / "knock the target prone" —
  // prone has no duration (stand as a move action).
  if (/\b(?:knocked?\s+(?:the\s+target\s+)?prone|falls?\s+prone)\b/i.test(text)) {
    push({ kind: 'condition', conditionId: 'prone', text: 'knocked prone' });
  }

  // Forced movement: "push the target 3 squares" / "the target is pushed
  // 3 squares" / "slide the target up to 5 squares" / "pull it 2 squares".
  const fmRe = /\b(push(?:es|ed)?|pull(?:s|ed)?|slides?|slid)\b[^.;]{0,40}?\b(?:up to\s+)?(\d+)\s+squares?/gi;
  for (let m; (m = fmRe.exec(text)); ) {
    const verb = m[1].toLowerCase();
    const type: 'push' | 'pull' | 'slide' = verb.startsWith('push') ? 'push' : verb.startsWith('pull') ? 'pull' : 'slide';
    push({
      kind: 'forcedMovement',
      movement: { type, distance: parseInt(m[2], 10) },
      text: `${type} ${m[2]}`,
    });
  }

  return out;
}

function durText(d: HitEffectDuration): string {
  switch (d.type) {
    case 'saveEnds': return '(save ends)';
    case 'untilEndOfNextTurn': return 'until the end of your next turn';
    case 'untilStartOfNextTurn': return 'until the start of your next turn';
    case 'encounter': return 'until the end of the encounter';
  }
}

// ── Both-hit escalation riders (ENG-6) ──────────────────────────────────
// 30 corpus powers carry "If both attacks hit[ the same target], …" (all
// the two-weapon/double-shot family — Plant to the Hilt, Death Rend,
// Stunning Steel…) and one carries "If both attacks miss" (Leonine Surge).

const BOTH_HIT_RE = /if both attacks hit(?: the same target)?,?\s*([^.]*)/i;
const BOTH_MISS_RE = /if both attacks miss,?\s*([^.]*)/i;

/** Split a Hit line into its unconditional base and the conditional
 *  both-hit / both-miss clauses (sentence-scoped). */
export function splitBothHitRiders(text: string): {
  base: string; bothHit: string | null; bothMiss: string | null;
} {
  let base = text;
  const hit = BOTH_HIT_RE.exec(base);
  if (hit) base = base.replace(BOTH_HIT_RE, ' ');
  const miss = BOTH_MISS_RE.exec(base);
  if (miss) base = base.replace(BOTH_MISS_RE, ' ');
  return {
    base,
    bothHit: hit ? hit[1].trim() : null,
    bothMiss: miss ? miss[1].trim() : null,
  };
}

export interface BothHitRider {
  /** The raw clause (card/log display). */
  clause: string;
  /** True when the clause offers a CHOICE or replaces an effect ("you can
   *  add 2[W] or …", "restrained instead of immobilized") — nothing
   *  auto-applies; the clause surfaces for the table to adjudicate. */
  choice: boolean;
  /** Apply-able effects inside the clause (conditions/prone/movement). */
  effects: ParsedHitEffect[];
  /** "takes an extra 1d10 damage" → '1d10'. */
  extraDice: string | null;
  /** "extra damage equal to your Wisdom modifier" → 'wis'. */
  abilityShort: string | null;
  /** "the extra damage equals 1 + your Wisdom modifier" → 1. */
  flatBonus: number;
  /** Both-miss clause, if any (advisory). */
  bothMiss: string | null;
}

const ABILITY_SHORT_MAP: Record<string, string> = {
  strength: 'str', constitution: 'con', dexterity: 'dex',
  intelligence: 'int', wisdom: 'wis', charisma: 'cha',
};

/** Parse the both-hit escalation of a Hit line, fail-closed: choice/
 *  replacement clauses parse with choice=true and nothing auto-applies. */
export function parseBothHitRider(text: string | null | undefined): BothHitRider | null {
  if (!text) return null;
  const { bothHit, bothMiss } = splitBothHitRiders(text);
  if (!bothHit && !bothMiss) return null;
  const clause = bothHit ?? '';
  const choice = /\byou can\b|\bor have\b|\beither\b|\binstead of\b/i.test(clause);
  const dice = clause.match(/extra (\d+d\d+) damage/i);
  const abil = clause.match(/extra damage equal(?:s)? to (?:your )?(strength|constitution|dexterity|intelligence|wisdom|charisma) modifier/i);
  const flatAbil = clause.match(/extra damage equals (\d+) \+ (?:your )?(strength|constitution|dexterity|intelligence|wisdom|charisma) modifier/i);
  return {
    clause,
    choice,
    effects: choice || !bothHit ? [] : parseHitEffects(clause),
    extraDice: !choice && dice ? dice[1].toLowerCase() : null,
    abilityShort: !choice ? ABILITY_SHORT_MAP[(flatAbil?.[2] ?? abil?.[1] ?? '').toLowerCase()] ?? null : null,
    flatBonus: !choice && flatAbil ? parseInt(flatAbil[1], 10) : 0,
    bothMiss,
  };
}
