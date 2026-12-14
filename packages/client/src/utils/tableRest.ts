/**
 * 0.8.354 (tracker aqgYm5lkz9mJR9pkMVZr — "Short rest and long rest do not seem to work from the DM screen …
 * on my end nothing seems to happen when I call short or extended rests"): the by-hand table's called rest.
 *
 * The DM's ☕ / 🌙 wrote a `restPrompt` on the session; every PLAYER screen then rested the character it holds. Two
 * things were missing:
 *
 *  1. A character a DM of the table runs has no player screen — nothing rested it. The DM's own screen now rests those
 *     characters when it calls the rest: the one it holds through its own resources, the others by a patch to their
 *     live doc (`shortRestLivePatch` here; an extended rest is the shared `extendedRestPatch`).
 *  2. The prompt was remembered only in memory, so it had no "already taken": a screen that loaded the table later met
 *     the last prompt as a new one and — when its character happened to be picked before the session arrived — rested
 *     again (full hit points and every power back on a reload). A prompt now carries when it was called, each screen
 *     keeps the id of the last one its character took, and a prompt with no time (called before this release) or one
 *     older than `REST_PROMPT_MAX_AGE_MS` is not taken.
 *
 * Pure — tested in tests/unit/r354-table-rest.test.ts.
 */

export interface RestPrompt { id: string; type: 'short' | 'extended'; at?: number }

/** A rest called this long ago is no longer offered to a screen that was not there for it. */
export const REST_PROMPT_MAX_AGE_MS = 6 * 60 * 60 * 1000;

/** What a player's screen does with the session's rest prompt for the character it holds. */
export function restPromptVerdict(rp: RestPrompt | null | undefined, lastTakenId: string | null, now: number): 'take' | 'taken' | 'stale' | 'none' {
  if (!rp?.id) return 'none';
  if (rp.id === lastTakenId) return 'taken';
  if (typeof rp.at !== 'number' || !Number.isFinite(rp.at)) return 'stale';
  if (now - rp.at > REST_PROMPT_MAX_AGE_MS || rp.at - now > 5 * 60 * 1000) return 'stale';
  return 'take';
}

/** localStorage key: the last rest prompt this browser's copy of a character took at a campaign's table. */
export const restTakenKey = (campaignId: string, charId: string): string => `vtt-rest-taken-${campaignId}-${charId}`;

interface LiveForRest {
  powersUsed?: Record<string, boolean> | null;
  powerUsesSpent?: Record<string, number> | null;
  conditions?: string[] | null;
  conditionDurations?: Record<string, string> | null;
  deathSaves?: { successes: number; failures: number; stabilized?: boolean } | null;
  secondWindUsed?: boolean;
}

/** Is this printed usage an encounter power's ("Encounter", "Encounter (Special)")? */
export function isEncounterUsage(usage: string | null | undefined): boolean {
  return /^\s*encounter\b/i.test(usage ?? '');
}

/**
 * A short rest on a live doc this screen does not hold (PHB p.263 / RC p.172: encounter powers return, Second Wind
 * returns, effects that last "until the end of the encounter" end, failed death saves are forgotten). `usageOf` is the
 * printed usage of each used power the caller could look up; a used card it could not place (an item's, a synthetic
 * card's id) stays used — said by the caller, never guessed. Hit points and healing surges are the character's own
 * choice during the rest and are not touched. Null when nothing changes.
 */
export function shortRestLivePatch(live: LiveForRest, usageOf: Record<string, string | null | undefined>): { patch: Record<string, unknown> | null; unplaced: string[] } {
  const patch: Record<string, unknown> = {};
  const used = Object.entries(live.powersUsed ?? {}).filter(([, v]) => !!v).map(([k]) => k);
  const spentKeys = Object.entries(live.powerUsesSpent ?? {}).filter(([, v]) => Number(v) > 0).map(([k]) => k);
  // (`prepared:<id>` is the spellbook's mark for the day's prepared spell, not a card: it stays, and is nobody's to place.)
  const ids = [...new Set([...used, ...spentKeys])].filter(id => !id.startsWith('prepared:'));
  const back = ids.filter(id => isEncounterUsage(usageOf[id]));
  const unplaced = ids.filter(id => !(id in usageOf) || usageOf[id] == null);
  if (back.length) {
    const powersUsed = { ...(live.powersUsed ?? {}) };
    const powerUsesSpent = { ...(live.powerUsesSpent ?? {}) };
    for (const id of back) { delete powersUsed[id]; delete powerUsesSpent[id]; }
    patch.powersUsed = powersUsed;
    patch.powerUsesSpent = powerUsesSpent;
  }
  if (live.secondWindUsed) patch.secondWindUsed = false;
  const ds = live.deathSaves;
  if (ds && (ds.failures > 0 || ds.successes > 0)) patch.deathSaves = { successes: 0, failures: 0, ...(ds.stabilized ? { stabilized: true } : {}) };
  const durations = live.conditionDurations ?? {};
  const ending = (live.conditions ?? []).filter(c => durations[c] === 'encounter');
  if (ending.length) {
    patch.conditions = (live.conditions ?? []).filter(c => !ending.includes(c));
    patch.conditionDurations = Object.fromEntries(Object.entries(durations).filter(([k]) => !ending.includes(k)));
  }
  return { patch: Object.keys(patch).length ? patch : null, unplaced };
}
