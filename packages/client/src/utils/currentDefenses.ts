/**
 * 0.8.365 (8wBCayud: "Wharton in this screenshot has 19 AC nominally, but he should have 19+2+4=25 AC right now
 * due to Second Wind and Earthstrength"; MqG1lVK8: current defenses on the token's pop-up): a creature's CURRENT
 * defenses and speed at the by-hand table — the printed number plus every effect the table counts on it, each named.
 *
 * One source: the table's hit comparison (VttPage getTokenDefense), the seat's Stats panel and the token pop-up all read
 * these, so the number shown is the number an attack is compared against.
 *
 * What counts:
 *   - an effect laid on the token with numbers of its own (`bonuses` — Earthstrength's AC, Shield of Blades, Astral
 *     Seal's penalty, a defense bonus or penalty set by hand);
 *   - a condition whose own rule has a number, when no entry for it carries numbers: second wind ("you gain a +2 bonus
 *     to all defenses until the start of your next turn", PHB p. 291) and unconscious ("You take a -5 penalty to all
 *     defenses", RC p. 232; a dying creature is unconscious);
 *   - the standing misc defense (utils/tableMiscDefense), named by its own note;
 *   - speed: an effect's `bonuses.speed`, then slowed ("its speed becomes 2, if it was higher") and immobilized,
 *     restrained or grabbed (it cannot move: 0).
 * Pure: no Vue, no Firestore.
 */
import { conditionName } from './conditionTiming.js';

export type DefenseKey = 'ac' | 'fortitude' | 'reflex' | 'will';
export const DEFENSE_KEYS: readonly DefenseKey[] = ['ac', 'fortitude', 'reflex', 'will'];
export const DEFENSE_SHORT: Readonly<Record<DefenseKey, string>> = { ac: 'AC', fortitude: 'Fort', reflex: 'Ref', will: 'Will' };

export interface NumberPart { label: string; value: number }
export interface CurrentNumber {
  /** The printed number (the sheet's stamp, the monster's block). */
  base: number;
  /** What it is now. */
  total: number;
  /** What changed it, in order. Empty when nothing did. */
  parts: NumberPart[];
}
export type CurrentDefenses = Record<DefenseKey, CurrentNumber>;

/** An effect laid on the token (MapToken.activeConditions entry). */
export interface TimedEntryLike { conditionId: string; label?: string | null; bonuses?: Record<string, number> | null }
/** One effect with the numbers it adds. */
export interface CountedEffect { label: string; bonuses: Record<string, number> }

/** A condition's own printed number, when the entry laid for it carries none. */
const RULE_NUMBERS: Readonly<Record<string, CountedEffect>> = {
  secondWind: { label: 'second wind', bonuses: { all: 2 } },
  unconscious: { label: 'unconscious', bonuses: { all: -5 } },
};
const RULE_SAME_AS: Readonly<Record<string, string>> = { dying: 'unconscious' };

function finiteBonuses(b: Record<string, number> | null | undefined): Record<string, number> | null {
  if (!b || typeof b !== 'object') return null;
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(b)) if (typeof v === 'number' && Number.isFinite(v) && v !== 0) out[k] = v;
  return Object.keys(out).length ? out : null;
}

/**
 * The effects that count on a creature: each laid entry with numbers, then each condition id whose rule has a number
 * (`ids` — the hero's own conditions from its live doc, the token's flat status list), once, and only when no laid
 * entry for that condition already carries numbers. A condition's own numbers come first ("19 +2 second wind +4
 * Earthstrength").
 */
export function countedEffects(entries: readonly TimedEntryLike[] | null | undefined, ids: Iterable<string> = []): CountedEffect[] {
  const out: CountedEffect[] = [];
  const numbered = new Set<string>();
  for (const e of entries ?? []) {
    const b = finiteBonuses(e?.bonuses);
    if (!b) continue;
    numbered.add(RULE_SAME_AS[e.conditionId] ?? e.conditionId);
    out.push({ label: conditionName(e.conditionId, e.label), bonuses: b });
  }
  const rules: CountedEffect[] = [];
  const seen = new Set<string>();
  for (const raw of [...(entries ?? []).map(e => e?.conditionId), ...ids]) {
    if (typeof raw !== 'string') continue;
    const id = RULE_SAME_AS[raw] ?? raw;
    const rule = RULE_NUMBERS[id];
    if (!rule || seen.has(id) || numbered.has(id)) continue;
    seen.add(id);
    rules.push(rule);
  }
  return [...rules, ...out];
}

/** One defense now: the printed number, each effect's `all` and own-key numbers, then the misc defense. */
export function currentDefense(base: number, key: DefenseKey, effects: readonly CountedEffect[], misc?: { total: number; note: string } | null): CurrentNumber {
  const parts: NumberPart[] = [];
  for (const e of effects) {
    const v = (e.bonuses.all ?? 0) + (e.bonuses[key] ?? 0);
    if (v) parts.push({ label: e.label, value: v });
  }
  if (misc?.total) parts.push({ label: misc.note || 'misc', value: misc.total });
  return { base, total: base + parts.reduce((s, p) => s + p.value, 0), parts };
}

/** All four defenses now, from the printed four. */
export function currentDefenses(base: Readonly<Record<DefenseKey, number>>, effects: readonly CountedEffect[], misc?: (key: DefenseKey) => { total: number; note: string } | null): CurrentDefenses {
  const out = {} as CurrentDefenses;
  for (const k of DEFENSE_KEYS) out[k] = currentDefense(base[k], k, effects, misc?.(k));
  return out;
}

const CANNOT_MOVE = ['immobilized', 'restrained', 'grabbed'] as const;

/** Speed now: the effects' speed numbers, then slowed (2 at most) or a condition that holds it in place (0). */
export function currentSpeed(base: number, effects: readonly CountedEffect[], ids: Iterable<string> = []): CurrentNumber {
  const parts: NumberPart[] = [];
  for (const e of effects) if (e.bonuses.speed) parts.push({ label: e.label, value: e.bonuses.speed });
  let total = Math.max(0, base + parts.reduce((s, p) => s + p.value, 0));
  const has = new Set(ids);
  const held = CANNOT_MOVE.find(c => has.has(c));
  if (held && total > 0) { parts.push({ label: held, value: -total }); total = 0; }
  else if (has.has('slowed') && total > 2) { parts.push({ label: 'slowed', value: 2 - total }); total = 2; }
  return { base, total, parts };
}

/**
 * 0.8.365 (lane TB, after lane TA): the hero's attack rolls or saving throws NOW, from the effects laid on it — the same
 * numbers the table's own rolls add (`bonuses.attack`: "a -2 penalty to attack rolls until the end of your next turn";
 * `bonuses.save`: "a +2 bonus to saving throws"). `base` is what the sheet already adds to every such roll (0 when the
 * sheet's numbers are per power, as attack bonuses are).
 */
export function currentRollModifier(key: 'attack' | 'save', effects: readonly CountedEffect[], base = 0): CurrentNumber {
  const parts: NumberPart[] = [];
  for (const e of effects) if (e.bonuses[key]) parts.push({ label: e.label, value: e.bonuses[key] });
  return { base, total: base + parts.reduce((s, p) => s + p.value, 0), parts };
}

const signed = (n: number): string => (n >= 0 ? `+${n}` : `−${Math.abs(n)}`);

/** "+1" / "−2" / "+0" — a modifier as the table prints it. */
export function signedNumber(n: number): string { return signed(n); }

/** "25 (19 +2 second wind +4 Earthstrength)" — the number alone when nothing changed it. */
export function numberWithParts(n: CurrentNumber): string {
  if (!n.parts.length) return String(n.total);
  return `${n.total} (${n.base} ${n.parts.map(p => `${signed(p.value)} ${p.label}`).join(' ')})`;
}
