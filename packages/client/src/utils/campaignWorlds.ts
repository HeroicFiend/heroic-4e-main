/**
 * The worlds a character is played in, and the "only show material for my setting(s)" switch (two users,
 * Discord, 2026-11: "if I pick Eberron, will all the FR material drop off the list? … it should be optional";
 * "one can toggle on Darksun and … House Vadalis … and use them all simultaneously").
 *
 * Saved on the character as `campaignWorlds` (every chosen world, in the order chosen) beside the older single
 * `campaignSetting` (the first one, so a reader that knows only that field still sees a world), and `settingFilter`.
 * Pure helpers; the allowed ids are passed in (shared's CAMPAIGN_SETTINGS) so this file has no runtime import.
 */

/** The chosen worlds from anything saved: the list when there is one, else the older single field; unknown ids,
 *  'any' and repeats dropped. */
export function readSavedWorlds(payload: { campaignWorlds?: unknown; campaignSetting?: unknown } | null | undefined, allowed: readonly string[]): string[] {
  const list = Array.isArray(payload?.campaignWorlds) ? payload!.campaignWorlds as unknown[] : [payload?.campaignSetting];
  return normalizeWorlds(list, allowed);
}

export function normalizeWorlds(list: readonly unknown[], allowed: readonly string[]): string[] {
  const out: string[] = [];
  for (const w of list) if (typeof w === 'string' && w !== 'any' && allowed.includes(w) && !out.includes(w)) out.push(w);
  return out;
}

/** Tick or untick one world. */
export function toggleWorld(current: readonly string[], world: string, allowed: readonly string[]): string[] {
  return current.includes(world) ? current.filter(w => w !== world) : normalizeWorlds([...current, world], allowed);
}

/**
 * What the builder's lists send as excludeSources: the reader's own Sources choices, plus — only while the switch is
 * on and a world is chosen — the other worlds' books. Returns undefined for nothing, like useSourceFilter's param.
 */
export function mergeExcludedSources(base: string | undefined, settingBooks: readonly string[]): string | undefined {
  // Appended, never re-split: a homebrew pack's pseudo-source is one name with commas in it.
  const have = new Set(base ? base.split(',').map(s => s.trim()) : []);
  const extra = settingBooks.filter(b => b && !have.has(b));
  if (!extra.length) return base || undefined;
  return base ? `${base},${extra.join(',')}` : extra.join(',');
}
