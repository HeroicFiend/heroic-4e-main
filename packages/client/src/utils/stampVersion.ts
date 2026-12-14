/**
 * 0.8.351 (B-RULES2, owed 27 — "old stamps keep old numbers until re-derived"): the version a saved stamp
 * (`cachedStats`) was derived with, and whether it is older than the running app.
 *
 * The stamp is what the campaign table, the DM's party panel and the share cards read without running the builder.
 * It is written at save time, so every rule fix since then (non-proficient armor in 0.8.349, a feat's numbers…) left
 * it stale until the player saved again — 31.6% of community saves differed from a fresh derivation (utils/
 * statStaleness). From 0.8.351 the stamp carries `stampVersion` = the app version that derived it; a stamp with none
 * (every save before 0.8.351) or an older one is re-derived when its OWNER loads the character (builder/sheet: the
 * store's own recompute; the campaign table: the headless derivation the delve uses) and written back — the stamp
 * only, never the build.
 *
 * Tied to the app version on purpose: a new release re-derives once, with no constant anyone has to remember to bump.
 * A build without a version (dev server, tests) never calls a stamp outdated.
 */
declare const __APP_VERSION__: string | undefined;

/** The running app's version ("0.8.351"), or null when unknown (dev, tests). */
export function currentStampVersion(): string | null {
  const v = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : null;
  return v && parseVersion(v) ? v : null;
}

function parseVersion(v: unknown): number[] | null {
  if (typeof v !== 'string') return null;
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(v.trim());
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
}

/** -1 / 0 / 1 like a comparator; null when either side is not a version. */
export function compareStampVersions(a: unknown, b: unknown): number | null {
  const x = parseVersion(a);
  const y = parseVersion(b);
  if (!x || !y) return null;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] < y[i] ? -1 : 1;
  return 0;
}

/**
 * Is this saved stamp older than the running app? No stamp at all is not "outdated" (nothing to refresh — a save
 * writes one); a stamp with no `stampVersion` predates 0.8.351 and is. With no known current version, never.
 */
export function stampIsOutdated(stamp: unknown, current: string | null = currentStampVersion()): boolean {
  if (!current || !stamp || typeof stamp !== 'object') return false;
  const v = (stamp as { stampVersion?: unknown }).stampVersion;
  if (v === undefined || v === null) return true;
  const cmp = compareStampVersions(v, current);
  return cmp === null ? true : cmp < 0;
}

/** The field a fresh stamp carries (spread-omitted when the version is unknown). */
export function stampVersionField(current: string | null = currentStampVersion()): { stampVersion?: string } {
  return current ? { stampVersion: current } : {};
}
