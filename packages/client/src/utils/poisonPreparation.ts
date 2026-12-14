/**
 * 0.8.353 (B-HYB3 — OWED-0.8.351-after B-HYB2): WHICH assassin poisons a character prepares at an extended rest, and how
 * many vials of what level it may carry. 0.8.351 carried the first N recipes and NOTED the rest; the choice is now asked
 * (the sheet, and the delve lobby when nothing is saved) and kept on the character as `preparedPoisons` (recipe internal
 * ids, one per vial, a recipe may repeat). Pure — tested in tests/unit/b-hyb3-1106-poisons.test.ts.
 *
 * The rules, as prod prints them (2026-11-06):
 *  - Poison Use (ID_FMP_CLASS_FEATURE_3538): "During an extended rest, you can prepare one vial of a 1st-level assassin
 *    poison." Level 5 / 9 Improved Poison Use: "you can now prepare two / three vials of 1st-level assassin poison."
 *  - Level 15 (3553): "one of them can be up to 15th level"; Level 19 (3557): "two of them can be 15th level";
 *    Level 25 (3561): "one can be up to 25th level and two can be up to 15th level"; Level 29 (3562): "two of them can
 *    be up to 25th level and one can be up to 15th level". That is the poisons' tier upgrade: no recipe prints a
 *    paragon or epic version of itself (Bloodroot's item is "(heroic tier)" with one damage number; the 15th- and
 *    25th-level recipes are other poisons), so what changes with level is how many vials may be the higher recipes.
 *  - Poison Use (Hybrid) (ID_CDJ_CLASS_FEATURE_40012): "For each daily attack power you forgo, you can prepare one
 *    poison per day." and "The recipe's level must be less than or equal to your level."
 */
import { vialsFromFeatureTexts, type PoisonRecipePick } from './assassinPoisons.js';

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3 };

/**
 * The higher-level vials a set of Improved Poison Use texts allows, level cap → how many: the text with the most
 * high-level vials wins (each later feature restates the whole allowance; Level 29's "two … 25th … one … 15th" beats
 * Level 25's "one … 25th … two … 15th" on the 25th-level count).
 */
export function highLevelVials(texts: ReadonlyArray<string | null | undefined>): Map<number, number> {
  let best = new Map<number, number>();
  const rank = (m: Map<number, number>) => [...m.entries()].sort((a, b) => b[0] - a[0]);
  const better = (a: Map<number, number>, b: Map<number, number>): boolean => {
    const ra = rank(a), rb = rank(b);
    for (let i = 0; i < Math.max(ra.length, rb.length); i++) {
      const [la, ca] = ra[i] ?? [0, 0];
      const [lb, cb] = rb[i] ?? [0, 0];
      if (la !== lb) return la > lb;
      if (ca !== cb) return ca > cb;
    }
    return false;
  };
  for (const t of texts) {
    const m = new Map<number, number>();
    const re = /\b(one|two|three)\s+(?:of them\s+)?can be\s+(?:up to\s+)?(\d+)(?:st|nd|rd|th)[\s-]+level\b/gi;
    for (let x = re.exec(t ?? ''); x; x = re.exec(t ?? '')) {
      const n = NUMBER_WORDS[x[1].toLowerCase()] ?? 0;
      const lv = parseInt(x[2], 10);
      m.set(lv, (m.get(lv) ?? 0) + n);
    }
    if (m.size && better(m, best)) best = m;
  }
  return best;
}

export interface PoisonPlan {
  /** One entry per vial a day: the highest recipe level that vial may be. Highest first. */
  slots: number[];
  /** Vials from the Executioner's own Poison Use. */
  executionerVials: number;
  /** Vials from Poison Use (Hybrid): one per daily attack power forgone. */
  hybridVials: number;
}

/**
 * The vials a day. `executionerTexts` are the texts of the features that ask for a recipe (Poison Use and its
 * Improved steps); `level` caps a hybrid's vials ("The recipe's level must be less than or equal to your level").
 */
export function poisonPlan(picks: readonly PoisonRecipePick[], executionerTexts: ReadonlyArray<string | null | undefined>, level: number): PoisonPlan {
  const hybridVials = picks.filter(p => p.inPlaceOfDaily).length;
  const own = picks.some(p => !p.inPlaceOfDaily);
  const executionerVials = own ? vialsFromFeatureTexts(executionerTexts) : 0;
  const slots: number[] = [];
  let left = executionerVials;
  for (const [lv, n] of [...highLevelVials(own ? executionerTexts : []).entries()].sort((a, b) => b[0] - a[0])) {
    for (let i = 0; i < n && left > 0; i++, left--) slots.push(lv);
  }
  for (; left > 0; left--) slots.push(1);
  for (let i = 0; i < hybridVials; i++) slots.push(Math.max(1, level));
  return { slots: slots.sort((a, b) => b - a), executionerVials, hybridVials };
}

export interface PreparedVial { recipeId: string; recipeName: string; itemId: string; level: number; count: number }

export interface PreparedPoisonSet {
  vials: PreparedVial[];
  perDay: number;
  /** Recipes known but not prepared today. */
  notCarried: string[];
  /** True when the vials are the character's own saved choice; false = the seat's default. */
  chosen: boolean;
  /** Saved picks that could not be prepared, each with the reason. */
  refused: string[];
}

/** The recipes the build knows, once each, in the order they were learned. */
export function knownRecipes(picks: readonly PoisonRecipePick[]): PoisonRecipePick[] {
  const seen = new Set<string>();
  return picks.filter(p => (seen.has(p.recipeId) ? false : (seen.add(p.recipeId), true)));
}

const recipeLabel = (name: string) => name.replace(/\s+Recipe$/i, '');

/**
 * The vials for today. `chosen` = the character's saved `preparedPoisons` (recipe ids, one per vial); null/empty = no
 * choice saved, and the seat's default fills each vial, highest cap first, with a recipe not yet carried that fits
 * (the highest level among them, then the order learned) — one of each before any repeats, as 0.8.351 spread them. `levelOf(recipeId)` = the recipe's level (its poison item's level);
 * unknown = 1.
 */
export function preparePoisons(
  picks: readonly PoisonRecipePick[], plan: PoisonPlan, levelOf: (recipeId: string) => number | null, chosen?: readonly string[] | null,
): PreparedPoisonSet {
  const known = knownRecipes(picks);
  const byId = new Map(known.map(p => [p.recipeId, p]));
  const lv = (id: string) => Math.max(1, levelOf(id) ?? 1);
  const perDay = plan.slots.length;
  const out = new Map<string, PreparedVial>();
  const add = (p: PoisonRecipePick) => {
    const row = out.get(p.recipeId) ?? { recipeId: p.recipeId, recipeName: p.recipeName, itemId: p.itemId, level: lv(p.recipeId), count: 0 };
    row.count++;
    out.set(p.recipeId, row);
  };
  const refused: string[] = [];
  const saved = (chosen ?? []).filter(id => typeof id === 'string' && id);
  let usedChoice = false;
  if (saved.length) {
    // Best fit: the highest recipes take the smallest vial that holds them.
    const free = [...plan.slots].sort((a, b) => a - b);
    const wanted = saved.map(id => ({ id, p: byId.get(id) })).sort((a, b) => (b.p ? lv(b.id) : 0) - (a.p ? lv(a.id) : 0));
    for (const w of wanted) {
      if (!w.p) { refused.push(`${w.id}: not a recipe this character knows — left off`); continue; }
      if (!free.length) { refused.push(`${recipeLabel(w.p.recipeName)}: only ${perDay} vial${perDay === 1 ? '' : 's'} a day — left off`); continue; }
      const i = free.findIndex(cap => cap >= lv(w.id));
      if (i < 0) { refused.push(`${recipeLabel(w.p.recipeName)} (level ${lv(w.id)}): none of today's vials can be that level — left off`); continue; }
      free.splice(i, 1);
      add(w.p);
      usedChoice = true;
    }
  }
  if (!usedChoice) {
    out.clear();
    const used = new Map<string, number>();
    for (const cap of plan.slots) {
      const fits = known.filter(p => lv(p.recipeId) <= cap);
      if (!fits.length) continue;
      // A recipe not yet carried first (one of each, as 0.8.351 did), then the highest level, then learning order.
      const best = [...fits].sort((a, b) => ((used.get(a.recipeId) ?? 0) - (used.get(b.recipeId) ?? 0)) || (lv(b.recipeId) - lv(a.recipeId)))[0];
      used.set(best.recipeId, (used.get(best.recipeId) ?? 0) + 1);
      add(best);
    }
  }
  const vials = [...out.values()];
  const carried = new Set(vials.map(v => v.recipeId));
  return { vials, perDay, notCarried: known.filter(p => !carried.has(p.recipeId)).map(p => p.recipeName), chosen: usedChoice, refused };
}

/** The saved choice, read off a character document (top-level `preparedPoisons`) or a payload copy of it. */
export function savedPoisonChoice(doc: { preparedPoisons?: unknown } | null | undefined): string[] | null {
  const v = doc?.preparedPoisons;
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x).slice(0, 12) : null;
}
