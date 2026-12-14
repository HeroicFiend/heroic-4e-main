/**
 * Resistances to one damage type are not cumulative: only the highest applies.
 *
 *   "Not Cumulative: Resistances against the same damage type are not cumulative. Only the highest resistance
 *    applies." (Rules Compendium p. 225; Player's Handbook p. 55 says the same.)
 *
 * Until 0.8.360 the builder added every `resist:<kind>` row it evaluated (handlers/statadd.ts reads the data's
 * `type="resist"` as untyped, and the sheet reads the raw sum): a tiefling from Calimshan read resist 9 fire (5 + 4),
 * two rings of resist 5 and 10 read 15, the Gifts for the Queen set's "the bracelet's resistances increase to 10"
 * read 15. The rule here, checked against the printed text of the 770 elements that write a resistance
 * (a census of the live rows on 2026-11-12; the site and the local mirror agree on all 1,086 rows):
 *
 *   A resistance is the largest amount any ONE source grants, plus every row that is printed as an increase.
 *
 *   - A source is one evaluated element (a racial trait, a feat, one worn item). Its own rows are summed as they
 *     always were — "5 + one-half your level", a ladder's steps (resistLadder.ts), a `zero` row.
 *   - A row is a GRANT when the data names a type on it (974 of the rows: `resist`, `item`, `Class Feature`, …).
 *   - A row ADDS when it is untyped (112 rows — the data's own idiom for an increase: Guardian of the Flame's "if
 *     you already have fire resistance, it increases by 5", Forged in Flame's "increase your resistance to fire by
 *     one-half your level", Winter's Embrace's "this resistance stacks", Essential Resistance, and the Adaptation
 *     feats, which are written additively and stay as they were), or when it is a `non-zero` row ("if you already
 *     have …": Book Imp's +2, Firedancer's +5).
 *   - A typed `non-zero` row that only repeats its `zero` twin (Volcanic Resistance, Amulet of Aranea, the Wands of
 *     Frost: one amount written once for a character with no resistance and once for a character with one — 29
 *     elements, each printed as plain "you gain resist N") is that source's grant, not an increase.
 *   - PRINTED_STACKING holds the five elements whose rows cannot say what their text does.
 *
 * What it does not decide: one printed source written as SEVERAL elements that each add a typed row to the same
 * resistance would now read as the highest of them. The census found none (level scaling is written inside one
 * element, through a named stat), but it reads elements one at a time.
 */
import type { RuleNode } from '../types.js';
import type { CharacterEvalContext, EntryWithRules } from './types.js';
import type { TypedBonus } from '../rules/types.js';
import { isNarrativeConditional } from './context.js';

/** Elements whose printed sentence the rows do not carry. Each is quoted from its compendium entry. */
const PRINTED_STACKING: Record<string, { adds: true } | { ifNotLower: number }> = {
  // Fireblessed: "You gain resist 5 fire. If you already have fire resistance, it increases by 5." (a typed +5)
  ID_FMP_CLASS_FEATURE_2522: { adds: true },
  // Infernal Soul: "… you gain resist 5 fire. If you already have fire resistance, add 5 to your resistance." (a typed +5)
  ID_FMP_FEAT_2197: { adds: true },
  // Legendary Hexblade, level 11 pact aspects: "You gain resist 10 fire … At 21st level, the resistance increases
  // to 20. If you already have resist 10 fire or higher (or resist 20 fire or higher at 21st level), your
  // resistance increases by 5." Infernal and Star are written untyped (10, then 20 behind "21 level" — a ladder,
  // resistLadder.ts), Gloom typed; none of the three carries the "increases by 5".
  ID_WOG_LEGENDARY_HEXBLADE_CLASS_FEATURE_2B: { ifNotLower: 5 },
  ID_WOG_LEGENDARY_HEXBLADE_CLASS_FEATURE_2C: { ifNotLower: 5 },
  ID_FMP_CLASS_FEATURE_3735: { ifNotLower: 5 },
};

interface ResistRow { key: string; role: 'grant' | 'adds'; ifNotLower?: number; name?: string }

/** The context's own record of the resistance rows it evaluated (the bonus objects are the pool's). */
type ResistCtx = CharacterEvalContext & {
  _resistRows?: Map<TypedBonus, ResistRow>;
  _resistEvaluations?: number;
  _resistEntryKey?: { entry: EntryWithRules; key: string };
  _resistExcess?: Map<string, number>;
};

const isResistStat = (stat: string): boolean => /^resist:/i.test(stat);
const attr = (n: RuleNode, k: string): string => String(n.attrs?.[k] ?? '').trim();
const xmlType = (n: RuleNode): string => (attr(n, 'type') || attr(n, 'Type')).toLowerCase();
const statOf = (n: RuleNode): string => attr(n, 'name').toLowerCase();

const twinCache = new WeakMap<readonly RuleNode[], Set<RuleNode>>();

/** The `non-zero` rows of an entry that only repeat their `zero` twin: one such pair on the stat, the same type,
 *  value and other gates. */
export function restatedGrantRows(rules: readonly RuleNode[]): Set<RuleNode> {
  const done = twinCache.get(rules);
  if (done) return done;
  const out = new Set<RuleNode>();
  const rows = rules.filter(n => n.tag === 'statadd' && isResistStat(attr(n, 'name')));
  const byStat = new Map<string, RuleNode[]>();
  for (const n of rows) byStat.set(statOf(n), [...(byStat.get(statOf(n)) ?? []), n]);
  for (const group of byStat.values()) {
    const nz = group.filter(n => n.attrs?.['non-zero'] != null);
    const z = group.filter(n => n.attrs?.zero != null);
    if (nz.length !== 1 || z.length !== 1) continue;
    const [a, b] = [nz[0], z[0]];
    const same = xmlType(a) !== '' && xmlType(a) === xmlType(b)
      && attr(a, 'value') === attr(b, 'value')
      && ['requires', 'condition', 'wearing', 'not-wearing'].every(k => attr(a, k) === attr(b, k));
    if (same) out.add(a);
  }
  twinCache.set(rules, out);
  return out;
}

/** Called by the evaluator for each stat bonus an entry's rule produced: remembers what a resistance row is. */
export function noteResistRow(
  ctx: CharacterEvalContext, entry: EntryWithRules, node: RuleNode, stat: string, bonus: TypedBonus,
): void {
  if (!isResistStat(stat)) return;
  const c = ctx as ResistCtx;
  // One evaluation of an element is one source: two copies of a ring are two.
  if (c._resistEntryKey?.entry !== entry) {
    c._resistEvaluations = (c._resistEvaluations ?? 0) + 1;
    c._resistEntryKey = { entry, key: `${entry.internalId}#${c._resistEvaluations}` };
  }
  const printed = PRINTED_STACKING[entry.internalId];
  const typed = xmlType(node) !== '';
  const nonZero = node.attrs?.['non-zero'] != null;
  let role: ResistRow['role'];
  if (printed && 'adds' in printed) role = 'adds';
  else if (printed) role = 'grant';
  else if (!typed) role = 'adds';
  else role = nonZero && !restatedGrantRows(entry.rules).has(node) ? 'adds' : 'grant';
  (c._resistRows ??= new Map()).set(bonus, {
    key: c._resistEntryKey.key, role, name: entry.name,
    ...(printed && 'ifNotLower' in printed ? { ifNotLower: printed.ifNotLower } : {}),
  });
}

/** A new entry's evaluation begins (evaluateEntry): the next resistance row opens a new source. Returns what to hand
 *  to `endResistSource`, so an element evaluated inside another (a grant) leaves the outer one's source as it was. */
export function beginResistSource(ctx: CharacterEvalContext): unknown {
  const c = ctx as ResistCtx;
  const outer = c._resistEntryKey;
  c._resistEntryKey = undefined;
  return outer;
}
export function endResistSource(ctx: CharacterEvalContext, outer: unknown): void {
  (ctx as ResistCtx)._resistEntryKey = outer as ResistCtx['_resistEntryKey'];
}

export interface ResistanceLine {
  source: string;
  value: number;
  /** grant: the source's own resistance · adds: an increase on top · lower: a source's grant that is not the highest. */
  part: 'grant' | 'adds' | 'lower';
}

/** How one `resist:<kind>` stat adds up: the highest source, the increases, and the sources that lost. */
export function resistanceBreakdown(ctx: CharacterEvalContext, stat: string): { total: number; raw: number; lines: ResistanceLine[] } {
  const c = ctx as ResistCtx;
  const rows = (ctx.statBonuses.get(stat) ?? []).filter(b => !isNarrativeConditional(b.conditional));
  const sources = new Map<string, { name: string; sum: number; ifNotLower?: number }>();
  const lines: ResistanceLine[] = [];
  let adds = 0;
  let raw = 0;
  for (const b of rows) {
    raw += b.value;
    // A row the evaluator did not see (an item's parsed property, a set benefit, a custom bonus): typed is a grant
    // of the source it names, untyped adds.
    const row: ResistRow = c._resistRows?.get(b) ?? { key: `name:${b.source}`, role: b.type === 'untyped' ? 'adds' : 'grant' };
    // The element's name (the pool's `source` carries the data's type after it: "Fire Resistance (resist)").
    const name = row.name ?? b.source;
    if (row.role === 'adds') { adds += b.value; lines.push({ source: name, value: b.value, part: 'adds' }); continue; }
    const s = sources.get(row.key) ?? { name, sum: 0 };
    s.sum += b.value;
    if (row.ifNotLower != null) s.ifNotLower = row.ifNotLower;
    sources.set(row.key, s);
  }
  // "If you already have a resistance that is not lower, it increases by N instead" (the pact aspects).
  for (const [key, s] of [...sources]) {
    if (s.ifNotLower == null) continue;
    const others = Math.max(0, ...[...sources].filter(([k]) => k !== key).map(([, o]) => o.sum));
    if (others > 0 && others >= s.sum) {
      sources.delete(key);
      adds += s.ifNotLower;
      lines.push({ source: s.name, value: s.ifNotLower, part: 'adds' });
    }
  }
  let best: string | null = null;
  for (const [key, s] of sources) if (best == null || s.sum > sources.get(best)!.sum) best = key;
  for (const [key, s] of sources) lines.push({ source: s.name, value: s.sum, part: key === best ? 'grant' : 'lower' });
  const top = best == null ? 0 : sources.get(best)!.sum;
  lines.sort((a, b) => (a.part === 'grant' ? 0 : a.part === 'adds' ? 1 : 2) - (b.part === 'grant' ? 0 : b.part === 'adds' ? 1 : 2));
  return { total: top + adds, raw, lines };
}

/**
 * Finalize pass: each `resist:<kind>` raw slot becomes the highest source plus the increases.
 *
 * The raw slot is lowered by what the losing sources had added, not overwritten: a raw-only writer the pool does
 * not mirror keeps its share. Idempotent (the amount taken off is remembered and put back first).
 *
 * Call after revalidateWearingConditions and resolveDeferredStatRefs (both change the pool), beside restackSkillMisc.
 * Wired into the three replay pipelines (builder recompute, parity harness, golden replay).
 */
export function restackResistances(ctx: CharacterEvalContext): void {
  const c = ctx as ResistCtx;
  const taken = (c._resistExcess ??= new Map());
  for (const stat of ctx.statBonuses.keys()) {
    if (!isResistStat(stat)) continue;
    const { total, raw } = resistanceBreakdown(ctx, stat);
    const excess = raw - total;
    const before = (ctx.stats.get(stat) ?? 0) + (taken.get(stat) ?? 0);
    ctx.stats.set(stat, before - excess);
    taken.set(stat, excess);
  }
}
