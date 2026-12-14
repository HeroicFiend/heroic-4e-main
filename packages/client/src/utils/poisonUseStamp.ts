/**
 * 0.8.353 (B-HYB3): the assassin poisons a build knows, as a reader WITHOUT rule bundles needs them — the campaign
 * table's vials, the delve lobby's "which poisons did you prepare?" prompt, the sheet's Poisons prepared panel.
 *
 * The builder stamps it into `cachedStats.poisonUse` at save (the table has no bundles); the sheet computes it live from
 * the store. Both go through `poisonUseStamp`: the recipe picks (utils/assassinPoisons.ts), the poison items' names and
 * levels, and the vials a day from the held Poison Use features' own text (utils/poisonPreparation.ts `poisonPlan`).
 */
import { asksForPoisonRecipe, poisonRecipePicks, type PoisonBundleEntry, type PoisonRecipePick } from './assassinPoisons.js';
import { poisonPlan, preparePoisons, savedPoisonChoice, type PoisonPlan, type PreparedPoisonSet } from './poisonPreparation.js';

export interface PoisonUseRecipe {
  recipeId: string; recipeName: string; itemId: string; itemName: string | null; level: number | null; inPlaceOfDaily: boolean;
  /** The resolvedChoices key that learned it (kept so the picks read the same way everywhere). */
  key: string; providerId: string;
}
export interface PoisonUseStamp { recipes: PoisonUseRecipe[]; slots: number[] }

export interface DetailRowLite { id: string; internalId?: string | null; name: string; level?: number | null; description?: string | null; fields?: Record<string, string> | null }

async function defaultFetchRows(ids: string[]): Promise<DetailRowLite[]> {
  const base = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL ?? '';
  const res = await fetch(`${base}/api/builder/entry-details`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids }) });
  if (!res.ok) throw new Error(`entry-details ${res.status}`);
  return ((await res.json()) as { entries?: DetailRowLite[] }).entries ?? [];
}

const plain = (html: string | null | undefined) => String(html ?? '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * The stamp, or null when the build knows no recipe. `heldIds` = the build's granted element ids (the Poison Use
 * features among them give the vials a day); `selectedPowerIds` = internal ids of the powers in its slots.
 */
export async function poisonUseStamp(input: {
  bundle: readonly PoisonBundleEntry[]; resolvedChoices: Record<string, unknown> | null | undefined;
  selectedPowerIds: ReadonlySet<string>; heldIds: Iterable<string>; level: number;
  fetchRows?: (ids: string[]) => Promise<DetailRowLite[]>;
}): Promise<PoisonUseStamp | null> {
  const picks = poisonRecipePicks(input.bundle, input.resolvedChoices, input.selectedPowerIds);
  if (!picks.length) return null;
  const byId = new Map(input.bundle.map(e => [e.internalId, e]));
  const providers = [...new Set(input.heldIds)].filter(id => asksForPoisonRecipe(byId.get(id)));
  for (const k of picks) if (!k.inPlaceOfDaily && !providers.includes(k.providerId)) providers.push(k.providerId);
  const rows = await (input.fetchRows ?? defaultFetchRows)([...new Set([...providers, ...picks.map(k => k.itemId)])]);
  const row = (id: string) => rows.find(r => r.internalId === id || r.id === id);
  const texts = providers.map(id => plain(row(id)?.description) || Object.values(row(id)?.fields ?? {}).join(' '));
  const plan = poisonPlan(picks, texts, input.level);
  return {
    recipes: picks.map(k => ({ key: k.key, providerId: k.providerId, recipeId: k.recipeId, recipeName: k.recipeName, itemId: k.itemId,
      itemName: row(k.itemId)?.name ?? null, level: row(k.itemId)?.level ?? null, inPlaceOfDaily: k.inPlaceOfDaily })),
    slots: plan.slots,
  };
}

/** The picks a stamp carries, as the preparation reads them. */
export function picksOfStamp(stamp: PoisonUseStamp): PoisonRecipePick[] {
  return stamp.recipes.map(r => ({ key: r.key, providerId: r.providerId, recipeId: r.recipeId, recipeName: r.recipeName, itemId: r.itemId, inPlaceOfDaily: r.inPlaceOfDaily }));
}

/** Today's vials from a stamp and a character document's saved choice. */
export function preparedFromStamp(stamp: PoisonUseStamp, doc: { preparedPoisons?: unknown } | null | undefined): PreparedPoisonSet {
  const plan: PoisonPlan = { slots: stamp.slots, executionerVials: 0, hybridVials: 0 };
  const lv = new Map(stamp.recipes.map(r => [r.recipeId, r.level]));
  return preparePoisons(picksOfStamp(stamp), plan, id => lv.get(id) ?? null, savedPoisonChoice(doc));
}

/** Read a stamp off a character's cachedStats (a missing or malformed one is null). */
export function stampOf(cachedStats: unknown): PoisonUseStamp | null {
  const s = (cachedStats as { poisonUse?: PoisonUseStamp } | null | undefined)?.poisonUse;
  return s && Array.isArray(s.recipes) && s.recipes.length && Array.isArray(s.slots) ? s : null;
}
