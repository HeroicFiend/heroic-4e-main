/**
 * 0.8.351 (V-TABLE-B, owed item 22): one reading of a character's hit point and healing surge maxima for a campaign
 * table — the player's status strip and the engine's seat read the SAME saved numbers.
 *
 * The mismatch F-TABLE saw ("20/30 · SURGES 7/8" on the strip while the engine compiled 29 HP and 11 surges) had two
 * sources:
 *   1. the strip (VttPage `selectCharacter`) took `cachedStats.maxHp ?? 30` and `cachedStats.surgesPerDay ?? 8` — made-up
 *      constants for a save with no stamp — and `applyLiveSnapshot` never read the live doc's own `maxHp` / `maxSurges`,
 *      so the engine mirror's numbers (written to the live doc every change) were dropped and only `surgesUsed` was
 *      taken: 8 − (11 − 10) = 7;
 *   2. the engine seat (heroSetup `loadHeroSetup` → `buildHeroSetup`) re-derives the stamp from the payload and never
 *      reads the saved `cachedStats` — on 31.6% of community saves the two differ on at least one number.
 * The rule now: the saved stamp (`cachedStats`) is the table's numbers when it has them, for both; with no stamp the
 * live doc's maxima (the sheet persisted them, or an engine run mirrored them) are; and only with neither the strip's
 * old constants / the engine's derivation. During an engine run the strip follows the live doc the mirror writes.
 *
 * Pure. tests/store/table-saved-vitals-1105.test.mts (a real-shaped save through the real derivation) and
 * tests/unit/table-saved-vitals-1105.test.ts.
 */
import type { PcSetup } from '@heroic4e/shared/combat/types.js';

export interface SavedStamp { maxHp?: number; surgesPerDay?: number; surgeValue?: number }
export interface LiveMaxima { maxHp?: number; maxSurges?: number; surgeValue?: number; engine?: boolean }

export interface SavedVitals {
  maxHp: number | null;
  surgesPerDay: number | null;
  surgeValue: number | null;
  /** Where the maxima came from. */
  source: 'cachedStats' | 'live' | null;
}

const pos = (n: unknown): number | null => (typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : null);

/** The table's maxima for a character: the saved stamp, else the live doc's, else none (the caller's fallback). */
export function savedVitals(cached: SavedStamp | null | undefined, live?: LiveMaxima | null): SavedVitals {
  const hp = pos(cached?.maxHp);
  const surges = pos(cached?.surgesPerDay);
  if (hp != null && surges != null) return { maxHp: hp, surgesPerDay: surges, surgeValue: pos(cached?.surgeValue), source: 'cachedStats' };
  const lhp = pos(live?.maxHp);
  const lsurges = pos(live?.maxSurges);
  if (lhp != null || lsurges != null) {
    return { maxHp: hp ?? lhp, surgesPerDay: surges ?? lsurges, surgeValue: pos(cached?.surgeValue) ?? pos(live?.surgeValue), source: hp != null || surges != null ? 'cachedStats' : 'live' };
  }
  return { maxHp: hp, surgesPerDay: surges, surgeValue: pos(cached?.surgeValue), source: hp != null || surges != null ? 'cachedStats' : null };
}

/**
 * The engine seat at a campaign table plays the saved maxima (the sheet's) over its own derivation, keeping the surges
 * already spent and the hit points clamped. Returns the setup and, when the derivation disagreed, a note for the Start log.
 */
export function withSavedVitals(pc: PcSetup, saved: SavedVitals): { setup: PcSetup; note: string | null } {
  if (!saved.source) return { setup: pc, note: null };
  const maxHp = saved.maxHp ?? pc.maxHp;
  const surges = saved.surgesPerDay ?? pc.surges;
  const surgeValue = saved.surgeValue ?? (saved.maxHp != null ? Math.floor(maxHp / 4) : pc.surgeValue);
  const changed: string[] = [];
  if (maxHp !== pc.maxHp) changed.push(`${maxHp} hit points (derived ${pc.maxHp})`);
  if (surges !== pc.surges) changed.push(`${surges} healing surges (derived ${pc.surges})`);
  if (surgeValue !== pc.surgeValue) changed.push(`surge value ${surgeValue} (derived ${pc.surgeValue})`);
  const hp = typeof pc.hp === 'number' ? Math.min(pc.hp, maxHp) : pc.hp;
  const used = typeof pc.surgesUsed === 'number' ? Math.min(pc.surgesUsed, surges) : pc.surgesUsed;
  const setup: PcSetup = { ...pc, maxHp, surges, surgeValue, ...(hp !== undefined ? { hp } : {}), ...(used !== undefined ? { surgesUsed: used } : {}) };
  const note = changed.length
    ? `the table plays the character's saved numbers — ${changed.join(', ')}; re-save it in the builder if the derived ones are right`
    : null;
  return { setup, note };
}

/** The strip's maxima at selection (VttPage `selectCharacter`): the saved numbers, else the old constants. */
export function stripMaxima(cached: SavedStamp | null | undefined, charMaxHp?: number | null): { maxHp: number; surgesPerDay: number; fallback: boolean } {
  const v = savedVitals(cached, null);
  return {
    maxHp: v.maxHp ?? pos(charMaxHp) ?? 30,
    surgesPerDay: v.surgesPerDay ?? 8,
    fallback: v.maxHp == null || v.surgesPerDay == null,
  };
}

/** What the strip takes from a live doc snapshot: its maxima during an engine run (the mirror's numbers, which are the
 *  saved ones the engine seated) or when the strip only had the fallback constants. Null = keep the strip's. */
export function stripMaximaFromLive(live: LiveMaxima | null | undefined, stripFellBack: boolean): { maxHp: number | null; surgesPerDay: number | null } | null {
  if (!live || !(live.engine === true || stripFellBack)) return null;
  const maxHp = pos(live.maxHp);
  const surgesPerDay = pos(live.maxSurges);
  if (maxHp == null && surgesPerDay == null) return null;
  return { maxHp, surgesPerDay };
}
