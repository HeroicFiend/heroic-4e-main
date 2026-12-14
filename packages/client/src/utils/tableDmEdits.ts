/**
 * Small pure helpers for the DM's hand edits at the plain campaign table (0.8.349, lane C-TABLE).
 */

/** Surges left moved by `delta` (−1 = one spent, +1 = one given back), clamped to [0, max]. Null when nothing moves. */
export function surgeAdjustPatch(
  v: { surgesUsed?: number | null; maxSurges?: number | null },
  delta: number,
): { surgesUsed: number; maxSurges: number } | null {
  const max = Math.max(0, v.maxSurges ?? 0);
  const used = Math.max(0, Math.min(max, v.surgesUsed ?? 0));
  const left = max - used;
  const nextLeft = Math.max(0, Math.min(max, left + delta));
  if (nextLeft === left) return null;
  return { surgesUsed: max - nextLeft, maxSurges: max };
}

/**
 * The DM's drawer picker: their own characters first, then every OTHER party character (a player's copy the DM
 * runs for an absent player, a character whose token the DM moves) — by id, with the owner's name so two copies
 * of one character can be told apart (at one table the DM held their own Illathar while the board's token was a player's).
 */
export interface PickerCharacter { id: string; name: string; portraitUrl?: string | null; ownerLabel?: string | null }

export function mergeDmPicker(
  own: ReadonlyArray<PickerCharacter>,
  party: ReadonlyArray<PickerCharacter>,
): PickerCharacter[] {
  const seen = new Set(own.map(c => c.id));
  const out: PickerCharacter[] = [...own];
  for (const c of party) {
    if (seen.has(c.id)) continue;
    seen.add(c.id);
    out.push(c);
  }
  return out;
}

/**
 * Undo for the DM's hand edits on tokens (0.8.349, owed from 0.8.345): typed HP, damage / heal / temporary hit points
 * from the effects panel, conditions and ongoing damage. Ctrl+Z covered moves and removals only.
 *
 * A token carries its own vitals unless it is linked to a character — then the character's live doc holds them
 * (useTokenEffects routes there) and that is what must be put back.
 */
export interface TokenVitalsSnapshot {
  currentHp: number | null;
  tempHp: number | null;
  statusEffects: unknown[];
  activeConditions: unknown[];
  ongoingDamage: unknown[];
}
export interface LiveVitalsSnapshot {
  currentHp: number | null;
  tempHp: number;
  conditions: string[];
  conditionDurations: Record<string, unknown>;
  ongoingDamage: unknown[];
}

const clone = <T>(v: T): T => (v == null ? v : JSON.parse(JSON.stringify(v)) as T);

export function tokenVitalsSnapshot(t: {
  currentHp?: number | null; tempHp?: number | null; statusEffects?: unknown[] | null;
  activeConditions?: unknown[] | null; ongoingDamage?: unknown[] | null;
}): TokenVitalsSnapshot {
  return {
    currentHp: t.currentHp ?? null,
    tempHp: t.tempHp ?? null,
    statusEffects: clone(t.statusEffects ?? []),
    activeConditions: clone(t.activeConditions ?? []),
    ongoingDamage: clone(t.ongoingDamage ?? []),
  };
}

export function liveVitalsSnapshot(live: Record<string, unknown> | null | undefined): LiveVitalsSnapshot | null {
  if (!live) return null;
  return {
    currentHp: typeof live.currentHp === 'number' ? live.currentHp : null,
    tempHp: typeof live.tempHp === 'number' ? live.tempHp : 0,
    conditions: Array.isArray(live.conditions) ? clone(live.conditions as string[]) : [],
    conditionDurations: live.conditionDurations && typeof live.conditionDurations === 'object'
      ? clone(live.conditionDurations as Record<string, unknown>) : {},
    ongoingDamage: Array.isArray(live.ongoingDamage) ? clone(live.ongoingDamage as unknown[]) : [],
  };
}

/** The live-doc patch that puts a snapshot back (currentHp omitted when the snapshot had none). */
export function liveRestorePatch(s: LiveVitalsSnapshot): Record<string, unknown> {
  return {
    ...(s.currentHp != null ? { currentHp: s.currentHp } : {}),
    tempHp: s.tempHp,
    conditions: s.conditions,
    conditionDurations: s.conditionDurations,
    ongoingDamage: s.ongoingDamage,
  };
}
