/**
 * One root's grant chain out of a batch bundle response.
 *
 * POST /api/interpreter/entry-bundles answers several roots with ONE merged entry list
 * (server services/interpreter.ts getEntryBundles: a breadth-first walk over `grant` nodes, MAX_GRANT_DEPTH = 6
 * levels counting the roots). The client used to cache that whole merged list under EVERY id of the request, so
 * an id's cached "bundle" carried every other root's chain with it.
 *
 * 0.8.330 (tracker ITbF1hcMmEYDz40rT8CF): a save restore batches race + class + every entry-shaped
 * resolved choice, and a Human's Bonus Feat record (`Feat:<trait>` → a feat id, utils/raceBonusPicks.ts) puts a
 * feat id in that batch. The feat's cached bundle then held the race and class chains, the next feat change (a
 * level-up pick) loaded them into featBundles, and the Feats step listed the race's and the class's choices
 * (Choose Language, Human Power Selection, the wizard's three skill picks as "Choose Skill 1/2/3").
 *
 * The walk below is the server's walk run per root over the merged list: same edge (a `grant` node's `name`),
 * same depth cap, so each root gets exactly what a single-id request for it returns — every entry the merged
 * walk reached within the cap is within the cap of some root, so the union of the per-root chains is the merged
 * list again.
 */
import type { EntryWithRules } from '@heroic4e/shared/interpreter';

/** Mirrors MAX_GRANT_DEPTH in packages/server/src/services/interpreter.ts (levels fetched, the root's included). */
export const BUNDLE_GRANT_DEPTH = 6;

/** The entries of `entries` reachable from `rootId` by `grant` nodes within `maxDepth` levels, in walk order.
 *  An id the list does not carry contributes nothing (the server skips rows it cannot find the same way). */
export function rootGrantChain(
  entries: ReadonlyArray<EntryWithRules>,
  rootId: string,
  maxDepth: number = BUNDLE_GRANT_DEPTH,
): EntryWithRules[] {
  const byId = new Map<string, EntryWithRules>();
  for (const e of entries) if (!byId.has(e.internalId)) byId.set(e.internalId, e);
  return chainFrom(byId, rootId, maxDepth);
}

/** Every root's chain in one pass over the list (the lookup map is built once). */
export function splitBundleByRoot(
  entries: ReadonlyArray<EntryWithRules>,
  rootIds: ReadonlyArray<string>,
  maxDepth: number = BUNDLE_GRANT_DEPTH,
): Map<string, EntryWithRules[]> {
  const byId = new Map<string, EntryWithRules>();
  for (const e of entries) if (!byId.has(e.internalId)) byId.set(e.internalId, e);
  const out = new Map<string, EntryWithRules[]>();
  for (const root of rootIds) out.set(root, chainFrom(byId, root, maxDepth));
  return out;
}

function chainFrom(byId: ReadonlyMap<string, EntryWithRules>, rootId: string, maxDepth: number): EntryWithRules[] {
  const found = new Map<string, EntryWithRules>();
  let frontier = [rootId];
  for (let depth = 0; depth < maxDepth && frontier.length > 0; depth++) {
    const next = new Set<string>();
    for (const id of frontier) {
      const entry = byId.get(id);
      if (!entry) continue;
      found.set(id, entry);
      for (const rule of entry.rules ?? []) {
        const target = rule?.tag === 'grant' ? rule.attrs?.name : undefined;
        if (target && !found.has(target)) next.add(target);
      }
    }
    frontier = [...next];
  }
  return [...found.values()];
}
