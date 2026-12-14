import type { EntryWithRules } from '@heroic4e/shared/interpreter';

export const HOMEBREW_PREFIX = 'homebrew:';

/** The field a saved snapshot entry kept under its ORIGINAL CBLoader id carries: the root whose bundle it belongs to. */
export const SNAPSHOT_ROOT_FIELD = 'snapshotRoot';

/**
 * 0.8.342: a snapshot's entries, grouped into the bundles they were saved from. A part-imported pack entry's bundle
 * carries the pack's other elements under their ORIGINAL CBLoader ids (a class's features, its build, the grants element
 * that lists them); grouping by id alone filed each under its own id, so a reopened character's class held only its
 * own entry and lost its features, and the delve could not find a picked build. An original-id entry belongs to the
 * root its `snapshotRoot` names, or (saves written before the field) to the homebrew root saved just before it.
 * `carrierOf` maps each original id to the root whose group carries it.
 */
export function groupSnapshotEntries(entries: readonly unknown[]): {
  byRoot: Map<string, EntryWithRules[]>;
  carrierOf: Map<string, string>;
} {
  const byRoot = new Map<string, EntryWithRules[]>();
  const carrierOf = new Map<string, string>();
  const seen = new Map<string, Set<string>>();
  const add = (root: string, entry: EntryWithRules) => {
    const ids = seen.get(root) ?? new Set<string>();
    if (ids.has(entry.internalId)) return;
    ids.add(entry.internalId);
    seen.set(root, ids);
    const group = byRoot.get(root) ?? [];
    group.push(entry);
    byRoot.set(root, group);
  };
  let current: string | null = null;
  for (const raw of entries) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as EntryWithRules & Record<string, unknown>;
    if (typeof entry.internalId !== 'string' || !Array.isArray(entry.rules)) continue;
    if (entry.internalId.startsWith(HOMEBREW_PREFIX)) {
      current = entry.internalId.split('#')[0];
      add(current, entry);
      continue;
    }
    const marked = entry[SNAPSHOT_ROOT_FIELD];
    const root = typeof marked === 'string' && marked.startsWith(HOMEBREW_PREFIX) ? marked : current;
    if (!root) continue;
    add(root, entry);
    if (!carrierOf.has(entry.internalId)) carrierOf.set(entry.internalId, root);
  }
  return { byRoot, carrierOf };
}

/**
 * The homebrew a save can be derived with, in isolation, and the homebrew it cannot.
 *
 * A save embeds the BODY of every homebrew element it uses (`homebrewSnapshot.entries`, written by the
 * builder at save time, read back by the delve's hero setup since S11). Those entries are the isolated
 * source: a pack entry the payload references (a homebrew power in a slot, a homebrew item, a homebrew
 * feat) is served from them, the same converted bundle the live builder keeps in its homebrew cache.
 * (Discord, 2026-09-12): a level-1 wizard carrying "Magic Missile (Pre-Errata)" could not start a practice
 * delve — the refresh refused every homebrew reference outright.
 *
 * What still cannot be derived in isolation: an OVERLAY (a snapshot entry that rewrites an official element
 * by `targetId` / `sourceInternalId`), because applying it means the preference-dependent overlay registry
 * the isolated runtime deliberately has no access to; and a homebrew reference whose body the save never
 * embedded.
 *
 * Store-free on purpose: deriveCharacterSnapshot imports the builder store, which reads Vite env at load;
 * this module is what the unit tests exercise.
 */
export function homebrewSnapshotSources(payload: Record<string, unknown>): {
  entries: EntryWithRules[];
  /** Root ids the snapshot can serve (`homebrew:<pack>:<entry>`; synthesized children add `#…`). */
  roots: Set<string>;
  /** Official ids a snapshot overlay rewrites — referencing one needs the overlay registry. */
  overlayTargets: Set<string>;
} {
  const snapshot = payload.homebrewSnapshot as { entries?: unknown[] } | undefined;
  const overlayTargets = new Set<string>();
  for (const raw of snapshot?.entries ?? []) {
    if (!raw || typeof raw !== 'object') continue;
    const entry = raw as Record<string, unknown>;
    for (const key of ['sourceInternalId', 'targetId']) {
      if (typeof entry[key] === 'string') overlayTargets.add(entry[key] as string);
    }
  }
  // Pack entries by root, with the part-imported elements each root's bundle carries under their original ids.
  const { byRoot } = groupSnapshotEntries(snapshot?.entries ?? []);
  const entries: EntryWithRules[] = [];
  const roots = new Set<string>();
  for (const [root, group] of byRoot) {
    roots.add(root);
    entries.push(...group);
  }
  return { entries, roots, overlayTargets };
}

/** Throws for a reference the isolated derivation cannot honour; returns the servable snapshot entries. */
export function checkHomebrewReferences(payload: Record<string, unknown>): EntryWithRules[] {
  const { entries, roots, overlayTargets } = homebrewSnapshotSources(payload);
  function checkReference(value: unknown, key = ''): void {
    if (key === 'homebrewSnapshot') return;
    if (typeof value === 'string') {
      if (!(/id[s]?$/i.test(key) || key.startsWith('choice:'))) return;
      if (overlayTargets.has(value)) throw new Error('Referenced homebrew overlay requires isolated source support');
      if (value.startsWith(HOMEBREW_PREFIX) && !roots.has(value.split('#')[0])) {
        throw new Error(`Referenced homebrew entry ${value} is not in the character's saved snapshot`);
      }
    } else if (Array.isArray(value)) value.forEach(v => checkReference(v, key));
    else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) {
      checkReference(v, key === 'resolvedChoices' ? `choice:${k}` : k);
    }
  }
  checkReference(payload);
  return entries;
}

/**
 * A derived payload keeps the save's homebrew snapshot. The headless serializer (deriveCharacterSnapshot's
 * builder) has no homebrew cache to rebuild one from and writes none; the run clone is written from that
 * payload, and its own Start-time derivation then had no bodies to serve (0.8.280 on the live site:
 * "Referenced homebrew entry … is not in the character's saved snapshot"). The input's snapshot rides along
 * unless the serializer produced one itself.
 */
export function carryHomebrewSnapshot<T extends Record<string, unknown>>(input: Record<string, unknown>, serialized: T): T {
  const carried = input.homebrewSnapshot;
  if (serialized.homebrewSnapshot != null || !carried || typeof carried !== 'object') return serialized;
  if (homebrewSnapshotSources(input).entries.length === 0) return serialized;
  return { ...serialized, homebrewSnapshot: structuredClone(carried) };
}
