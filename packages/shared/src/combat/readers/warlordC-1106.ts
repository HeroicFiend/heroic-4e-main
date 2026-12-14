/**
 * 0.8.353 — lane T-WARLORD-C (the T-WARLORD-A / T-WARLORD-B owed list; a user's Opening Shove, Battlefront Shift and
 * Fearless Rescue tickets). Compile-side readers; the engine side is engine/pickRules1106.ts.
 *
 * Prod text (the live site's API, /api/entries/<id>, read 2026-11-06):
 *   Opening Shove (ce3de80f-…), Hit: "You push the target 1 square. Then choose one ally you can see. That ally either shifts a
 *     number of squares equal to your Intelligence modifier or makes a melee basic attack against the target."
 *   Battlefront Shift (dd750e33-…), Close burst 3, Target "You or one ally in burst", Trigger "You roll initiative", Effect
 *     "The target shifts half his or her speed."
 *   Fearless Rescue (99d8b888-…), Effect "Before the attack, you can move to the nearest square from which you can attack the
 *     target.", second (indented) Effect "The ally can spend a healing surge and regains an additional 1d6 hit points for every
 *     opportunity attack you provoke while moving to the target."
 */
import type { Effect, EffectWho, PickRules } from '../types.js';

// ── 1. "one ally you can see" / "an ally who can see you" on a clause's subject ─────────────────────────────────────────

const ALLY_YOU_SEE = /\b(?:an?|one|each|every|any|all)\s+(?:of\s+your\s+)?(?:bloodied\s+)?all(?:y|ies)\b[^.;]{0,30}?\b(?:(?:that|whom)\s+)?you\s+can\s+see\b/i;
const ALLY_SEES_YOU = /\b(?:an?|one|each|every|any|all)\s+(?:of\s+your\s+)?(?:bloodied\s+)?all(?:y|ies)\b[^.;]{0,30}?\b(?:that|who)\s+can\s+see(?:\s+and\s+hear)?\s+you\b/i;

/** The sight limit a clause prints on its ally subject ("one ally you can see" → the user sees it; "each ally that can see
 *  and hear you" → it sees the user — hearing is not judged), or null. */
export function allySightOf(clause: string): PickRules['sight'] | null {
  if (ALLY_SEES_YOU.test(clause)) return 'seesUser';
  if (ALLY_YOU_SEE.test(clause)) return 'userSees';
  return null;
}

const ALLY_SUBJECT = /^(?:ally|eachAlly|oneAllyInArea|eachAllyInArea|(?:each|one)(?:Bloodied)?(?:Ally|AllyOrSelf)Within\d+(?:OfTarget|OfSelfOrTarget)?)$/;
function allySubject(e: Effect): boolean {
  const w = (e.kind === 'usePower' || e.kind === 'charge') && e.by ? e.by : (e as { who?: EffectWho }).who;
  return !!w && ALLY_SUBJECT.test(w);
}

/**
 * The clause post-pass (effectText.ts `parseClause`): every effect read from `clause` (from index `from`) whose subject is a
 * creature of the user's side picked or grouped — the swinger of a granted attack, a granted move's mover, a pick, a bonus's
 * ally — carries the clause's printed sight limit. The grammar had read "you can see" / "who can see you" away (the "you" in
 * it is the vantage point, not the subject) and kept nothing of it. Returns how many effects it stamped.
 */
export function stampAllySight(clause: string, effects: Effect[], from: number): number {
  const sight = allySightOf(clause);
  if (!sight) return 0;
  let n = 0;
  // Top level only: what a pick nests is bound to the creature it chose (the chosen id is never judged again).
  for (let i = from; i < effects.length; i++) {
    const e = effects[i];
    if (!allySubject(e)) continue;
    e.pickRules = { ...(e.pickRules ?? {}), sight };
    n += 1;
  }
  return n;
}

// ── 2. A triggered card's one-ally Target line ──────────────────────────────────────────────────────────────────────────

/**
 * The limits a triggered card's Target line prints on its one-creature pick of the user's side (engine/grantedMoves.ts
 * `triggerTargetPick`): "in burst" / a ranged pick → line of effect from the user; "other than the triggering ally";
 * "adjacent to the triggering enemy"; "you can see" / "who can see you". Null when it prints none of them and the pick is not
 * a burst's or a range's.
 */
export function triggerTargetRules(targetText: string | null | undefined, areaKind: string): PickRules | null {
  const t = targetText ?? '';
  const rules: PickRules = {};
  if (areaKind === 'closeBurst' || areaKind === 'ranged') rules.loe = true;
  if (/\bother than the triggering (?:ally|character|creature)\b/i.test(t)) rules.notTriggering = true;
  if (/\badjacent to (?:the )?triggering (?:enemy|creature|attacker)\b/i.test(t)) rules.adjacentToTriggering = true;
  if (/\b(?:that|who)\s+can\s+see(?:\s+and\s+hear)?\s+you\b/i.test(t)) rules.sight = 'seesUser';
  else if (/\byou\s+can\s+see\b/i.test(t)) rules.sight = 'userSees';
  return Object.keys(rules).length ? rules : null;
}

// ── 3. Fearless Rescue's second Effect line ────────────────────────────────────────────────────────────────────────────

const RESCUE_SURGE = /^\s*(?:the|that)\s+ally\s+can\s+spend\s+a\s+healing\s+surge(?:\s+and\s+regains?\s+an?\s+additional\s+(\d*d\d+)\s+hit\s+points\s+for\s+(?:every|each)\s+opportunity\s+attack\s+you\s+provoke\s+while\s+moving\s+to\s+the\s+target)?\s*\.?\s*$/i;

/**
 * "The ally can spend a healing surge and regains an additional 1d6 hit points for every opportunity attack you provoke while
 * moving to the target." (Fearless Rescue, on a trigger "an enemy … reduces an ally to 0 hit points"): the ally the trigger is
 * about is offered the surge at ITS seat (one seat running the party answers it; every automatic path spends it — a surge at
 * 0 hit points is never worse), and the dice are rolled once per opportunity attack the user provoked on its walk to the
 * target in this use. Null for any other sentence.
 */
export function rescueSurgeLine(text: string | null | undefined): Effect[] | null {
  const m = RESCUE_SURGE.exec(text ?? '');
  if (!m) return null;
  const heal: Effect = { kind: 'heal', surge: true, who: 'triggeringAlly', allowUnconscious: true };
  const extra: Effect[] = m[1] ? [{ kind: 'heal', dice: m[1], dicePerOaProvoked: true, who: 'triggeringAlly', allowUnconscious: true }] : [];
  return [{
    kind: 'choose', who: 'triggeringAlly', decider: 'subject', then: [],
    options: [
      { label: m[1] ? `Spend a healing surge (+${m[1]} per opportunity attack provoked on the way)` : 'Spend a healing surge', then: [heal, ...extra] },
      { label: 'Keep the healing surge', then: [] },
    ],
  }];
}

// ── 4. The second (indented) Effect line of a card with no secondary attack ───────────────────────────────────────────

/**
 * T-WARLORD-B noted every second " Effect" line of a card with no stage to own it (7 of the 1,500 cached PHB-class cards). On
 * all seven the first Effect line is what happens before (or instead of the timing of) the attack — a move, a defense bonus
 * against the triggering attack, a quarry — and the second is the card's after-the-attack Effect, printed after Hit/Miss in
 * the books. It is read as more of the Effect line WHEN the whole line reads (no clause left over) and names nothing the
 * Effect line cannot hold (a primary/secondary/tertiary target, "as above" — a tier's restatement, "if you hit"); otherwise
 * the whole line stays one by-hand note, as before — a half-read line here would automate the wrong half (Shepherding
 * Slice's "command your beast companion to make an opportunity attack" read as the warlord's own opportunity attack; Tactical
 * Strike's "one ally flanking the target with you can spend a healing surge" read as the TARGET's surge).
 */
export function secondEffectLineReadable(text: string, parsed: { effects: Effect[]; notAutomated: string[] }): boolean {
  if (!parsed.effects.length || parsed.notAutomated.length) return false;
  if (/^\s*as above\b|\b(?:primary|secondary|tertiary)\s+(?:target|attack)\b|\bif you hit\b/i.test(text)) return false;
  return true;
}
