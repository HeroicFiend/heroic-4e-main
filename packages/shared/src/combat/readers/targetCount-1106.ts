/**
 * 0.8.353 (T-TARGET — 3Nz2LHGDRanB1AD3kLCs: "Split the Tree attacked everyone, including my fighter and a goblin
 * on the far side of the room").
 *
 * Two readers for the family, not the card:
 *
 * 1. `readCountedTargetLine` — a Target line that COUNTS its creatures: "Two creatures", "One or two creatures", "One, two,
 *    three, or four creatures", "Up to four creatures in burst", "Two creatures within 3 squares of each other", "One
 *    creature, or two creatures that are adjacent to each other", "One creature, or two or three creatures that are
 *    adjacent to at least one other target". The old count test looked for the word "each" anywhere in the line, so the
 *    "each" of "each OTHER" made the line read as "each creature" — a ranged card then swung at every creature in range
 *    and sight, allies included, whatever the seat picked. Here the line's own leading quantity decides: the largest
 *    number the line offers ("one, two, or three" = up to 3), and a later "each" is a count only where it quantifies a
 *    creature ("each ally in burst"), never in "each other", "who each have", or ", each adjacent to …". A line that
 *    offers its count AND an "each" alternative ("One ally in burst, or each ally in burst if …"; "One creature and each
 *    enemy whose space you move through") keeps the counted pick and reports the "each" part (by hand) rather than
 *    reaching every creature.
 *    Returns null for a line that does not open with a count (the caller keeps its own reading).
 *
 * 2. `readAttackRolls` — an Attack line that rolls more than one d20 and keeps one: "Make two attack rolls, take the higher
 *    result, and apply it to both targets" (Split the Tree), "Make two attack rolls and use the higher result" (Barbed
 *    Arrows), "Make the attack roll twice and use either result", "You make two attack rolls and use either result",
 *    "Make two attack rolls. If either of them hits, resolve them as a single hit" (the higher roll decides), and "…
 *    use the lower result". "Apply it to both / all targets" makes ONE kept roll serve every target of the use.
 *    A sentence of that shape with a condition the predicate grammar cannot read, or one that names a different weapon
 *    per roll ("one with each weapon"), is returned as `unread` for the caller to report.
 */
import type { Predicate, TargetSpec } from '../types.js';

const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8 };
const NUM = '(?:one|two|three|four|five|six|seven|eight|\\d+)';
const toNum = (w: string): number => WORDS[w.toLowerCase()] ?? parseInt(w, 10);

export interface CountedTargetReading {
  count: TargetSpec['count'];
  mutual?: NonNullable<TargetSpec['mutual']>;
  /** Parts of the line the reading did not make (an "each … if" alternative, an "each adjacent to X" restriction). */
  notes: string[];
}

/** A target noun, reached from a count word through a list of further counts ("one, two, or three") and up to two
 *  adjectives ("two nonminion enemies", "one willing ally"). */
const COUNTED_NOUN = new RegExp(`^(?:\\s*,?\\s*(?:or|and/or|and)?\\s*${NUM}\\b)*\\s*,?\\s*(?:[a-z'-]+\\s+){0,2}?(?:creatures?|enem(?:y|ies)|all(?:y|ies)|characters?|targets?|objects?|squares?)\\b`, 'i');

/** The count words of the line that count TARGETS — a number followed by a target noun ("two creatures", "one, two, or
 *  three squares"), not "within 3 squares", "four of your shrouds", "Intelligence 5 or higher", "two healing surges". */
function targetNumbers(head: string): number[] {
  const out: number[] = [];
  const re = new RegExp(`\\b(${NUM})\\b`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(head))) {
    const before = head.slice(Math.max(0, m.index - 12), m.index);
    const after = head.slice(m.index + m[0].length);
    if (/(?:at least|within|level|every|no more than|than)\s+$/i.test(before)) continue;
    if (!COUNTED_NOUN.test(after)) continue;
    out.push(toNum(m[1]));
  }
  return out;
}

/** "each" as a quantifier of creatures ("each ally in burst", "each enemy whose space …"), not "each other",
 *  "who each have", ", each adjacent to …". */
const EACH_QUANTIFIER = /\b(?:each|every|all)\s+(?:(?:living|willing|bloodied|other|nonminion|non-minion|undead|enemy's|ally's)\s+)?(?:creatures?|enem(?:y|ies)|all(?:y|ies)|characters?|targets?|objects?)\b/i;

export function readCountedTargetLine(raw: string): CountedTargetReading | null {
  const s = raw.toLowerCase().replace(/\s+/g, ' ').trim().replace(/[.\s]+$/, '');
  if (!new RegExp(`^(?:${NUM}|up to ${NUM})\\b`).test(s)) return null;
  // "One of two creatures" (a compendium misprint of "one or two", four psion cards) — read as printed by intent.
  const head = (s.split(';')[0] ?? s).replace(/^one of two\b/, 'one or two');
  const nums = targetNumbers(head);
  if (!nums.length) return null;
  const n = Math.max(...nums);
  const notes: string[] = [];
  const count: TargetSpec['count'] = n === 1 ? 'one' : n === 2 ? 'two' : n === 3 ? 'three' : n;
  const eachAt = EACH_QUANTIFIER.exec(head);
  if (eachAt) notes.push(`target line: "${raw.trim()}" — the "${eachAt[0]}" part is not made (the counted pick is)`);
  else if (/,\s*each\b/.test(head) && !/\beach other\b/.test(head)) notes.push(`target line: "${raw.trim()}" — the restriction after "each" is not checked`);
  if (s.includes(';') && /\b(?:additional|another|more)\s+(?:enemy|creature|target)\b/.test(s.slice(s.indexOf(';')))) {
    notes.push(`target line: "${raw.trim()}" — the extra targets after the semicolon are not made`);
  }
  let mutual: CountedTargetReading['mutual'];
  const within = new RegExp(`\\b(?:within|no more than)\\s+(${NUM})\\s+squares?\\s+(?:of|apart from|from)\\s+each other\\b`).exec(head)
    ?? new RegExp(`\\bno more than\\s+(${NUM})\\s+squares?\\s+apart\\b`).exec(head);
  if (within) mutual = { within: toNum(within[1]) };
  else if (/\badjacent to each other\b/.test(head)) mutual = { within: 1 };
  else if (/\badjacent to at least one other target\b/.test(head)) mutual = { within: 1, chain: true };
  else if (new RegExp(`\\bwithin\\s+(${NUM})\\s+squares?\\s+of at least one other target\\b`).test(head)) {
    mutual = { within: toNum(new RegExp(`\\bwithin\\s+(${NUM})\\s+squares?`).exec(head)![1]), chain: true };
  }
  return { count, ...(mutual ? { mutual } : {}), notes };
}

/** Footprint (Chebyshev) distance between two creatures' spaces; adjacent = 1. Pure — the client's pick UI uses it. */
function footprintGap(a: { pos: { x: number; y: number }; sizeCells?: number }, b: { pos: { x: number; y: number }; sizeCells?: number }): number {
  const as = Math.max(1, a.sizeCells ?? 1), bs = Math.max(1, b.sizeCells ?? 1);
  const dx = Math.max(0, b.pos.x - (a.pos.x + as - 1), a.pos.x - (b.pos.x + bs - 1));
  const dy = Math.max(0, b.pos.y - (a.pos.y + as - 1), a.pos.y - (b.pos.y + bs - 1));
  return Math.max(dx, dy);
}

export interface PickCreature { id: string; name: string; pos: { x: number; y: number; elev?: number }; sizeCells?: number; altitude?: number }

/** Squares between two picked creatures, the height counted the way the engine's range is (the larger of across and up). */
export function pickGap(a: PickCreature, b: PickCreature): number {
  const top = (c: PickCreature): number => (c.pos.elev ?? 0) + Math.max(0, c.altitude ?? 0) + Math.max(1, c.sizeCells ?? 1) - 1;
  const foot = (c: PickCreature): number => (c.pos.elev ?? 0) + Math.max(0, c.altitude ?? 0);
  const up = Math.max(0, foot(b) - top(a), foot(a) - top(b));
  return Math.max(footprintGap(a, b), up);
}

/**
 * The mutual-distance rule on a set of picks: null when it holds, else the sentence saying which pick breaks it.
 * `all` (default): every two picks within N of each other ("two creatures within 3 squares of each other").
 * `chain`: each pick within N of at least one other pick ("adjacent to at least one other target").
 */
export function mutualPickProblem(picks: readonly PickCreature[], mutual: NonNullable<TargetSpec['mutual']>, powerName: string): string | null {
  if (picks.length < 2) return null;
  const words = mutual.within === 1 ? 'adjacent to each other' : `within ${mutual.within} squares of each other`;
  if (mutual.chain) {
    for (const p of picks) {
      if (!picks.some(o => o.id !== p.id && pickGap(p, o) <= mutual.within)) {
        return `${p.name} is not ${mutual.within === 1 ? 'adjacent to' : `within ${mutual.within} squares of`} another of ${powerName}'s targets`;
      }
    }
    return null;
  }
  for (let i = 0; i < picks.length; i++) {
    for (let j = i + 1; j < picks.length; j++) {
      const d = pickGap(picks[i], picks[j]);
      if (d > mutual.within) return `${powerName}'s targets must be ${words} — ${picks[i].name} and ${picks[j].name} are ${d} squares apart`;
    }
  }
  return null;
}

/** May `candidate` join `picked` under the mutual rule? (The pick UI lights only those that may.) */
export function mutualPickAllows(picked: readonly PickCreature[], candidate: PickCreature, mutual: NonNullable<TargetSpec['mutual']>): boolean {
  if (!picked.length || picked.some(p => p.id === candidate.id)) return true;
  if (mutual.chain) return picked.some(p => pickGap(p, candidate) <= mutual.within);
  return picked.every(p => pickGap(p, candidate) <= mutual.within);
}

export interface AttackRollsReading {
  rolls?: NonNullable<NonNullable<import('../types.js').PowerDef['attack']>['rolls']>;
  /** A roll-more-than-once sentence the reader could not make (reported by the caller). */
  unread?: string;
}

/**
 * Reads the attack line's "two attack rolls" sentence. `predicateOf` turns a condition phrase into a predicate (the
 * compiler's `predicateFrom`), null when it cannot.
 */
export function readAttackRolls(attackLine: string | null | undefined, predicateOf: (phrase: string) => Predicate | null): AttackRollsReading {
  const s = (attackLine ?? '').replace(/\s+/g, ' ').replace(/—|–/g, ' - ').trim();
  if (!s) return {};
  const sentences = s.replace(/([.!])\s+/g, '$1\n').split('\n');
  for (const raw of sentences) {
    const t = raw.trim();
    if (!/\b(?:two|three) attack rolls\b|\battack roll twice\b/i.test(t)) continue;
    if (/\bone with each weapon\b|\beach weapon\b/i.test(t)) return { unread: t };
    const dice = /\bthree attack rolls\b/i.test(t) ? 3 : 2;
    // "If either of them hits, resolve them as a single hit" — the next sentence; any roll hitting = the best roll.
    const next = sentences[sentences.indexOf(raw) + 1] ?? '';
    const singleHit = /^if (?:either|any) of them hits?, resolve them as a single hit\b/i.test(next.trim());
    const keepWord = /\b(?:use|take|keep)\s+the\s+(higher|highest|better|best|lower|lowest|worse)\b/i.exec(t)?.[1]?.toLowerCase()
      ?? (/\buse either (?:result|roll)\b/i.test(t) ? 'higher' : singleHit ? 'higher' : null);
    if (!keepWord) return { unread: t };
    // Three rolls with damage that grows with how many hit is not this reader's (the hit line reports it).
    if (dice === 3) return { unread: t };
    const keep: 'higher' | 'lower' = /^(?:lower|lowest|worse)$/.test(keepWord) ? 'lower' : 'higher';
    const shared = /\bapply (?:it|the result|that result) to (?:both|all|each of the|every) targets?\b/i.test(t);
    // "You can make two attack rolls and use the higher result IF you are hidden from the target before the attack";
    // "If the target is your oath of enmity target and …, you can make two attack rolls and use either result".
    const tail = /\b(?:result|roll)s?\s+if\s+(.+?)\.?$/i.exec(t)?.[1];
    const lead = /^if\s+(.+?),\s*(?:you\s+)?(?:can\s+|may\s+)?make\b/i.exec(t)?.[1];
    const cond = tail ?? lead ?? null;
    let when: Predicate | undefined;
    if (cond) {
      const p = predicateOf(cond.replace(/\s+before the attack$/i, ''));
      if (!p) return { unread: t };
      when = p;
    }
    return { rolls: { dice, keep, ...(shared ? { shared: true } : {}), ...(when ? { when } : {}) } };
  }
  return {};
}
