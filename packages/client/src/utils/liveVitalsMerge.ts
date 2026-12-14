/**
 * 0.8.351 (V-CTABLE — C-TABLE's owed item): the campaign table's 800 ms live-doc persist wrote the WHOLE vitals block
 * from this screen's view. When the DM runs a player's character from the drawer (or a player has two devices), an edit
 * the player made inside that window was overwritten by the DM's stale copy — the player's HP went back.
 *
 * Last writer per FIELD instead: this screen writes only what IT changed since the last server state it saw (the
 * baseline), merged onto the server's current doc.
 *   - plain fields (HP, temp HP, surges used, action points, Second Wind, gold, each death-save count): this screen's
 *     value when it changed it, otherwise the server's;
 *   - conditions: a set — this screen's additions and removals applied to the server's list;
 *   - powers used / uses spent: per card — only the cards this screen pressed;
 *   - ongoing damage and granted items: whole lists, this screen's only when it changed them.
 * Pure; VttPage reads the server doc inside a transaction and writes `liveVitalsPatch`.
 */

export interface LiveVitals {
  currentHp: number;
  tempHp: number;
  surgesUsed: number;
  actionPoints: number;
  conditions: string[];
  powersUsed: Record<string, boolean>;
  powerUsesSpent: Record<string, number>;
  deathSaves: { successes: number; failures: number };
  secondWindUsed: boolean;
  ongoingDamage: Array<{ amount: number; type: string }>;
  grantedItems: Array<{ name: string; note?: string }>;
  gold: number;
}

const SCALARS = ['currentHp', 'tempHp', 'surgesUsed', 'actionPoints', 'secondWindUsed', 'gold'] as const;
const LISTS = ['ongoingDamage', 'grantedItems'] as const;
const MAPS = ['powersUsed', 'powerUsesSpent'] as const;

const num = (v: unknown, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);

/** A live doc (any shape, possibly missing fields) as the vitals this module merges. */
export function vitalsOf(doc: Record<string, unknown> | null | undefined): LiveVitals {
  const d = doc ?? {};
  const ds = (d.deathSaves ?? {}) as { successes?: unknown; failures?: unknown };
  return {
    currentHp: num(d.currentHp, 0),
    tempHp: num(d.tempHp, 0),
    surgesUsed: num(d.surgesUsed, 0),
    actionPoints: num(d.actionPoints, 1),
    conditions: Array.isArray(d.conditions) ? (d.conditions as unknown[]).filter((c): c is string => typeof c === 'string') : [],
    powersUsed: { ...((d.powersUsed ?? {}) as Record<string, boolean>) },
    powerUsesSpent: { ...((d.powerUsesSpent ?? {}) as Record<string, number>) },
    deathSaves: { successes: num(ds.successes, 0), failures: num(ds.failures, 0) },
    secondWindUsed: d.secondWindUsed === true,
    ongoingDamage: Array.isArray(d.ongoingDamage) ? (d.ongoingDamage as LiveVitals['ongoingDamage']).map(e => ({ ...e })) : [],
    grantedItems: Array.isArray(d.grantedItems) ? (d.grantedItems as LiveVitals['grantedItems']).map(e => ({ ...e })) : [],
    gold: num(d.gold, 0),
  };
}

/** Key-order-free JSON (a map read back from Firestore need not keep the order it was written in). */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as Record<string, unknown>).sort()
      .filter(k => (v as Record<string, unknown>)[k] !== undefined)
      .map(k => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'undefined';
}
const same = (a: unknown, b: unknown): boolean => stable(a) === stable(b);

/** The server's doc with this screen's own changes (local vs baseline) laid over it, field by field. */
export function mergeLiveVitals(baseline: LiveVitals, local: LiveVitals, remote: LiveVitals): LiveVitals {
  const out: LiveVitals = vitalsOf(remote as unknown as Record<string, unknown>);
  for (const f of SCALARS) {
    if (local[f] !== baseline[f]) (out as unknown as Record<string, unknown>)[f] = local[f];
  }
  for (const f of LISTS) {
    if (!same(local[f], baseline[f])) (out as unknown as Record<string, unknown>)[f] = local[f].map(e => ({ ...e }));
  }
  if (local.deathSaves.successes !== baseline.deathSaves.successes) out.deathSaves.successes = local.deathSaves.successes;
  if (local.deathSaves.failures !== baseline.deathSaves.failures) out.deathSaves.failures = local.deathSaves.failures;
  // Conditions: this screen's additions and removals, applied to the server's set.
  const base = new Set(baseline.conditions);
  const mine = new Set(local.conditions);
  const added = local.conditions.filter(c => !base.has(c));
  const removed = new Set(baseline.conditions.filter(c => !mine.has(c)));
  const conds = out.conditions.filter(c => !removed.has(c));
  for (const c of added) if (!conds.includes(c)) conds.push(c);
  out.conditions = conds;
  // Per card: only the cards this screen changed.
  for (const f of MAPS) {
    const map = out[f] as Record<string, unknown>;
    const b = baseline[f] as Record<string, unknown>;
    const l = local[f] as Record<string, unknown>;
    for (const k of new Set([...Object.keys(b), ...Object.keys(l)])) {
      if (same(l[k], b[k])) continue;
      if (l[k] === undefined) delete map[k]; else map[k] = l[k];
    }
  }
  return out;
}

/** The fields to write so the server holds `mergeLiveVitals(…)`: only those that differ from the server's doc. */
export function liveVitalsPatch(baseline: LiveVitals, local: LiveVitals, remote: LiveVitals): Partial<LiveVitals> {
  const merged = mergeLiveVitals(baseline, local, remote);
  const patch: Partial<LiveVitals> = {};
  for (const k of Object.keys(merged) as Array<keyof LiveVitals>) {
    if (!same(merged[k], remote[k])) (patch as Record<string, unknown>)[k] = merged[k];
  }
  return patch;
}

/** Did this screen change anything since the baseline? */
export function vitalsChanged(baseline: LiveVitals, local: LiveVitals): boolean {
  return !same(baseline, local);
}
