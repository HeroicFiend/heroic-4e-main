/**
 * 0.8.351 (B-HYB2 — OWED-1105 item 26; RFacxYZDQIPg6sgB6tak): the assassin poisons a character can prepare,
 * read ONE way for the Executioner's own Poison Use and for a hybrid executioner's Poison Use (Hybrid).
 *
 * The compendium (Heroes of Shadow; Dragon 400):
 *  - Executioner — Poison Use: "You learn the recipes for two 1st-level assassin poisons of your choice. During an
 *    extended rest, you can prepare one vial of a 1st-level assassin poison." Level 5 / Level 9 Improved Poison Use: one
 *    more recipe each and "you can now prepare two / three vials". The recipe picks are `select Class Feature
 *    Category="Assassin Poison,N"` on those features.
 *  - Hybrid executioner — Poison Use (Hybrid): "When you gain a daily attack power, you can instead opt to learn a poison
 *    recipe … For each daily attack power you forgo, you can prepare one poison per day." The compendium files that as a
 *    daily-slot power ("Hybrid Poison Use 5", "… 9" …) whose only rule is the same recipe `select`.
 *  - A recipe ("Bloodroot Poison Recipe") grants the poison item ("Bloodroot Poison (heroic tier)", `grant type="Magic
 *    Item"` + `FREEBEE:<id>`), whose card prints the poison: "Power (Consumable ✦ Poison): Minor Action. You apply the
 *    poison to your melee weapon or one piece of your ammunition. During this encounter, the next creature you hit with a
 *    weapon attack using the poisoned item takes 6 extra poison damage, and it is dazed (save ends)."
 *
 * The delve seats the prepared vials as carried consumables (the item compiler already reads the apply-and-next-hit
 * card); the sheet shows a hybrid's poison pick as the daily it stands in for. Pure — tested in
 * tests/unit/assassin-poisons-1105.test.ts.
 */

export interface PoisonRule { tag: string; attrs?: Record<string, string | undefined> | null }
export interface PoisonBundleEntry { internalId: string; name: string; rules?: ReadonlyArray<PoisonRule> | null }

export interface PoisonRecipePick {
  /** The resolvedChoices key ("Class Feature:ID_FMP_CLASS_FEATURE_3538:0", "Class Feature:ID_CDJ_POWER_40006"). */
  key: string;
  /** The element that asked for the recipe (the Poison Use feature, or the hybrid's daily-slot power). */
  providerId: string;
  recipeId: string;
  recipeName: string;
  /** The poison item the recipe makes. */
  itemId: string;
  /** The recipe was learned in place of a daily attack power (Poison Use (Hybrid)): one vial of it a day. */
  inPlaceOfDaily: boolean;
}

/** Does this element ask for an assassin poison recipe? */
export function asksForPoisonRecipe(entry: PoisonBundleEntry | null | undefined): boolean {
  return !!entry?.rules?.some(r => r.tag === 'select' && /^Class Feature$/i.test(String(r.attrs?.type ?? ''))
    && /^Assassin Poison\b/i.test(String(r.attrs?.Category ?? r.attrs?.category ?? '')));
}

/** The poison item a recipe grants (its `grant type="Magic Item"`), or null when the element is not a recipe. */
export function poisonItemOfRecipe(recipe: PoisonBundleEntry | null | undefined): string | null {
  for (const r of recipe?.rules ?? []) {
    if (r.tag === 'grant' && /^magic item$/i.test(String(r.attrs?.type ?? '')) && r.attrs?.name) return String(r.attrs.name);
  }
  return null;
}

/**
 * Every recipe the build has learned. `selectedPowerIds` are the internal ids of the powers in the build's slots — a
 * recipe asked for by a power counts only while that power is still picked (a pick left behind by a retrain is not a
 * recipe the character knows).
 */
export function poisonRecipePicks(
  bundle: readonly PoisonBundleEntry[],
  resolvedChoices: Record<string, unknown> | null | undefined,
  selectedPowerIds: ReadonlySet<string>,
): PoisonRecipePick[] {
  const byId = new Map(bundle.map(e => [e.internalId, e]));
  const out: PoisonRecipePick[] = [];
  for (const [key, value] of Object.entries(resolvedChoices ?? {})) {
    if (typeof value !== 'string' || !value) continue;
    const parts = key.split(':');
    if (parts[0] !== 'Class Feature' || !parts[1]) continue;
    const providerId = parts[1];
    const inPlaceOfDaily = selectedPowerIds.has(providerId);
    if (!inPlaceOfDaily && !asksForPoisonRecipe(byId.get(providerId))) continue;
    const recipe = byId.get(value);
    const itemId = poisonItemOfRecipe(recipe);
    if (!itemId) continue;
    out.push({ key, providerId, recipeId: value, recipeName: recipe?.name ?? value, itemId, inPlaceOfDaily });
  }
  // Stable: the order the picks were offered (the provider's key, then its index).
  return out.sort((a, b) => a.key.localeCompare(b.key, 'en', { numeric: true }));
}

const NUMBER_WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6 };

/** "you can prepare one vial" / "you can now prepare three vials" — the most any held feature's text allows. */
export function vialsFromFeatureTexts(texts: ReadonlyArray<string | null | undefined>): number {
  let most = 0;
  for (const t of texts) {
    const re = /\bprepare (one|two|three|four|five|six|\d+) vials?\b/gi;
    for (let m = re.exec(t ?? ''); m; m = re.exec(t ?? '')) {
      const n = NUMBER_WORDS[m[1].toLowerCase()] ?? parseInt(m[1], 10);
      if (n > most) most = n;
    }
  }
  return most;
}

export interface PreparedPoisons {
  /** One stack per poison item: how many vials of it the seat carries. */
  vials: Array<{ itemId: string; recipeName: string; count: number }>;
  /** The vials a day the features allow, all told. */
  perDay: number;
  /** Recipes known but not carried (the Executioner prepares fewer vials than it knows recipes). */
  notCarried: string[];
}

/**
 * The vials the seat carries: one of each recipe learned in place of a daily (Poison Use (Hybrid)), and the
 * Executioner's daily vials (`executionerVials`, from its features' text) spread over its own recipes in the order they
 * were learned. Which poison an executioner prepares is a choice made at an extended rest that the delve does not ask —
 * the spread is the seat's default, and the recipes left over are reported.
 */
export function preparedPoisons(picks: readonly PoisonRecipePick[], executionerVials: number): PreparedPoisons {
  const counts = new Map<string, { itemId: string; recipeName: string; count: number }>();
  const add = (p: PoisonRecipePick) => {
    const row = counts.get(p.itemId) ?? { itemId: p.itemId, recipeName: p.recipeName, count: 0 };
    row.count++;
    counts.set(p.itemId, row);
  };
  const hybrid = picks.filter(p => p.inPlaceOfDaily);
  for (const p of hybrid) add(p);
  const own = picks.filter(p => !p.inPlaceOfDaily);
  const carried = new Set<string>();
  for (let i = 0; i < executionerVials && own.length; i++) { const p = own[i % own.length]; add(p); carried.add(p.recipeId); }
  return {
    vials: [...counts.values()],
    perDay: hybrid.length + (own.length ? executionerVials : 0),
    notCarried: own.filter(p => !carried.has(p.recipeId)).map(p => p.recipeName),
  };
}

/**
 * A text category with a trailing level ("Assassin Poison,1", "Assassin Poison,15") names the recipes of that level:
 * the option lookup strips the number (the options index under "Assassin Poison"), and every recipe of every level came
 * back — a 1st-level executioner was offered Dark Reaver (level 25). The number caps the option's own Level field:
 * Poison Use (Hybrid) "The recipe's level must be less than or equal to your level"; the Executioner's picks name
 * "1st-level" / "15th-level" / "25th-level" recipes. Null when the category carries no such number.
 */
export function categoryLevelCap(category: string | null | undefined): number | null {
  const parts = String(category ?? '').split(',');
  if (parts.length !== 2 || String(category).startsWith('ID_')) return null;
  const n = parts[1].trim();
  return /^\d+$/.test(n) ? parseInt(n, 10) : null;
}

/** Does an option (with the compendium's `fields.Level`) sit within the cap? An option with no level stays. */
export function withinLevelCap(option: { fields?: Record<string, unknown> | null } | null | undefined, cap: number | null): boolean {
  if (cap === null) return true;
  const lv = parseInt(String(option?.fields?.Level ?? ''), 10);
  return !(Number.isFinite(lv) && lv > cap);
}
