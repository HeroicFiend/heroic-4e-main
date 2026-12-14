/**
 * 0.8.353 (lane T-WALLS2 — T-WALLS's by-hand list and the corpus sweep of monster wall cards): the wall sentences
 * readers/monsterWalls-1105.ts left as notes, and the printed shapes it did not recognise as a wall card.
 *
 * Sentences (each read whole or left a note):
 *   - "The wall can be up to N squares high" / "… 5 squares long and 2 squares high" / "The wall is 6 squares high" →
 *     `height` (wallSquares1106.ts: a creature wholly above it is not in it, a flier passes over a blocking one);
 *   - "each square of the wall has N hit points" → `attackable.perSquare` (a square at 0 opens a gap);
 *   - "The wall has vulnerable N <type>" / "vulnerable N to <type>" → `attackable.vulnerable`;
 *   - "Any creature adjacent to the wall that hits it with a melee attack is <condition> (save ends)" → `attackable.onMeleeHit`.
 *
 * Shapes (the prod cache of 2,913 statblocks, scripts/qa-tmp/t-walls2-1106-sweep.mts):
 *   - the range line inside the Effect: "Wall 8 within 10; the giant conjures a wall of swirling snow …" (Frost Giant Ice
 *     Shaper, no range line) → the area, the prefix dropped from the text;
 *   - half a range line in each field: range "Area wall 8", Effect "within 10; a wall of fire appears, …" (Shantaira) →
 *     the range's within, the prefix dropped;
 *   - the wall printed in the MISS line after "Half damage." with no Effect line (Dragonborn Fire Adept's Fiery Denial:
 *     "Miss: Half damage. This power creates a wall of contiguous squares filled with arcane fire. …") → the wall
 *     sentences are the card's Effect (they happen hit or miss), the miss keeps "Half damage.";
 *   - a wall named with an adjective or appearing by itself: "the illusory wall occupies 4 contiguous squares" (Baphomet),
 *     "a wall of fire appears" (Shantaira) → a wall-making sentence.
 */
import type { AreaSpec, Effect } from '../types.js';
import type { MonsterPower } from '../../monsterTypes.js';
import { parseEffectText } from '../effectText.js';

/** "Wall 8 within 10;" / "Area wall 8 within 10;" at the start of the Effect (the range line printed there). */
const PREFIX_WALL = /^\s*(?:area\s+)?(?:burst\s+)?wall\s+(\d+)\s+within\s+(\d+)(?:\s+squares?)?\s*[;:.,]\s*/i;
/** "within 10;" at the start of the Effect when the range line is a wall with no "within" (Shantaira). */
const PREFIX_WITHIN = /^\s*within\s+(\d+)(?:\s+squares?)?\s*[;:.,]\s*/i;
/** A sentence that makes the wall without the 1105 verbs: "a wall of fire appears", "the illusory wall occupies …". */
export const WALL_SUBJECT = /^(?:an?|the|this)\s+(?:[a-z'-]+\s+){0,3}wall\b(?:\s+of\s+[a-z' -]+?)?\s+(?:appears?|occupies|rises?|springs?\s+up|forms?|fills?)\b/i;
/** "This power creates a wall …" / "… conjures a wall …" (the sentence the miss line carries). */
const MAKES_IN_MISS = /\b(?:creates?|conjures?|makes?|raises?)\s+(?:an?\s+)?(?:area\s+)?wall\b/i;

/** The wall's extent printed in the Effect ("Wall 8 within 10; …"), or the "within 10;" half beside a range-line wall. */
export function effectWallPrefix(p: Pick<MonsterPower, 'effect'>, rangeArea: AreaSpec): { area: AreaSpec; rest: string } | null {
  const text = p.effect ?? '';
  const full = PREFIX_WALL.exec(text);
  if (full) return { area: { kind: 'wall', length: parseInt(full[1], 10), within: parseInt(full[2], 10) }, rest: text.slice(full[0].length) };
  const half = rangeArea.kind === 'wall' ? PREFIX_WITHIN.exec(text) : null;
  if (half && rangeArea.kind === 'wall') return { area: { ...rangeArea, within: parseInt(half[1], 10) }, rest: text.slice(half[0].length) };
  return null;
}

/**
 * Fiery Denial's shape: no Effect line, and the miss line is "Half damage." followed by the wall's own sentences. The wall
 * sentences become the Effect (a wall stands hit or miss — the power "creates a wall"), the miss keeps its first sentence.
 * Any other card is returned as it was.
 */
export function wallTextFromMiss(p: MonsterPower): MonsterPower {
  if (p.effect?.trim() || !p.missEffect) return p;
  const m = /^\s*(half damage\.?)\s+(.+)$/i.exec(p.missEffect);
  if (!m || !MAKES_IN_MISS.test(m[2])) return p;
  return { ...p, missEffect: m[1].replace(/\.?$/, '.'), effect: m[2].trim() };
}

const HEIGHT_ANY = /\b(\d+)\s+squares?\s+(?:high|tall)\b/i;
const PER_SQUARE = /\beach\s+square(?:\s+of\s+(?:the|this)\s+wall)?\s+(?:has|have)\s+(\d+)\s+hit\s+points\b/i;
const VULNERABLE = /\bvulnerable\s+(?:to\s+)?(\d+)\s+(?:to\s+)?(acid|cold|fire|force|lightning|necrotic|poison|psychic|radiant|thunder)\b/gi;
/** "resist 15 cold", "immune to cold" — the wall's own resistances, which an attack on a conjuration does not read. */
const RESIST_IMMUNE = /\bresist(?:ance)?\s+(\d+)\s+(?:to\s+)?([a-z]+)\b|\bimmune\s+to\s+([a-z]+)\b/gi;
const MELEE_HIT = /^(?:any|a|each)\s+creature\s+(?:adjacent\s+to\s+the\s+(?:wall|barrier)\s+)?that\s+hits\s+(?:it|the\s+(?:wall|barrier))\s+with\s+a\s+melee\s+attack\s+(?:is|becomes)\s+(.+?)\.?$/i;

/** The wall's height from any of its sentences. */
export function wallHeightOf(sentences: readonly string[]): number | null {
  for (const s of sentences) {
    if (!/\b(?:wall|barrier|it)\b/i.test(s)) continue;
    const m = HEIGHT_ANY.exec(s);
    if (m) return parseInt(m[1], 10);
  }
  return null;
}

export interface WallSentenceRead {
  perSquareHp?: number;
  vulnerable?: Array<{ type: string; amount: number }>;
  onMeleeHit?: Effect[];
  /** Parts of the sentence the wall cannot hold (its typed resistances and immunities). */
  byHand?: string[];
}

/** One sentence of a blocking wall: per-square hit points, vulnerability, what a melee hit on it does. Null = not read. */
export function readWallSentence(s: string): WallSentenceRead | null {
  const t = s.replace(/\s+/g, ' ').trim();
  const out: WallSentenceRead = {};
  const ps = PER_SQUARE.exec(t);
  if (ps) out.perSquareHp = parseInt(ps[1], 10);
  if (/\b(?:wall|barrier|it)\b/i.test(t)) {
    for (const v of t.matchAll(VULNERABLE)) (out.vulnerable ??= []).push({ type: v[2].toLowerCase(), amount: parseInt(v[1], 10) });
    for (const r of t.matchAll(RESIST_IMMUNE)) (out.byHand ??= []).push(r[3] ? `the wall is immune to ${r[3].toLowerCase()}` : `the wall's resist ${r[1]} ${r[2].toLowerCase()}`);
  }
  const mh = MELEE_HIT.exec(t);
  if (mh) {
    const parsed = parseEffectText(`The target is ${mh[1]}.`, { who: 'effect' } as never);
    const conds = parsed.effects.filter(e => e.kind === 'condition');
    if (conds.length && !parsed.notAutomated.length) out.onMeleeHit = conds.map(e => ({ ...e, who: 'target' }) as Effect);
  }
  return Object.keys(out).length ? out : null;
}
