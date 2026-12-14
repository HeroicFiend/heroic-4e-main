/**
 * Multiclass power swaps for a power the class GRANTS rather than lets you pick (0.8.362; 8eih2tH0 — "taking
 * Battle Awareness and Novice Power I am unable to swap an encounter attack for a fighter encounter attack").
 *
 * Novice Power (PHB p.209): "You can swap one encounter attack power you know for one of the same level or lower from
 * the class you have multiclassed into." Acolyte Power swaps a utility power, Adept Power a daily attack power, and
 * Paragon Multiclassing an at-will. The Powers step offered the trade only through a power SLOT of that usage
 * (multiclassSwapQuota.ts). A vampire has no encounter or daily slots: its attack powers come from levelled class
 * features ("Feral Assault": grant ID_FMP_POWER_13857 Level="3-16", printed "Vampire Attack 3"), so the feat had
 * nothing to trade. The same shape is in the data for the warpriest's domain powers ("Cleric Attack 1"), the
 * hexblade's pact powers ("Warlock Attack 1") and the witch's coven powers ("Wizard Attack 1").
 *
 * Read here, from the data: a granted power is a swap candidate when its printed line is "<one of the character's
 * classes> Attack N" (or "Utility N") and its usage is the feat's — a class power of that usage at a printed level.
 * Class features printed "Fighter Feature" (Power Strike) are not class attack powers and are never offered. The
 * swapped-in power must be of the multiclass class, of the feat's usage, and of the replaced power's level or lower.
 *
 * The record (one per traded power) is saved on the character as `grantedPowerSwaps`; a character saved without it
 * loads exactly as before. A record counts only while the feat that allows it is held (the same one-power-per-feat
 * quota the slot road uses — a feat's trade is either a slot's or a granted power's, never both) and while the
 * replaced power is one the character has at its level; otherwise it is set aside and the granted power is back.
 */

export type SwapUsage = 'At-Will' | 'Encounter' | 'Daily' | 'Utility';

export interface GrantedPowerSwap {
  usage: SwapUsage;
  /** The granted power traded away (internal id), its name and printed level. */
  replacedId: string;
  replacedName: string;
  replacedLevel: number;
  /** The multiclass power taken in its place: internal id, entry id (the picker's `id`), name, class, level. */
  powerId: string;
  powerEntryId: string;
  powerName: string;
  powerClass: string;
  powerLevel: number;
}

const USAGES: Record<string, SwapUsage> = {
  'at-will': 'At-Will', 'atwill': 'At-Will', 'encounter': 'Encounter', 'daily': 'Daily', 'utility': 'Utility',
};

export function swapUsageOf(raw: unknown): SwapUsage | null {
  return USAGES[String(raw ?? '').trim().toLowerCase()] ?? null;
}

/** A Paragon Multiclassing pick slot ("$$MULTICLASS,encounter,7"; shared getPowerSelectionsFromContext). */
export function isMulticlassPickSlot(slot: unknown): boolean {
  return !!(slot && (slot as { multiclassPick?: unknown }).multiclassPick);
}

/** A slot whose multiclass pick is NOT a swap-feat trade: a feature's own cross-class pick (Initiate of the Old Faith)
 *  or a Paragon Multiclassing pick. */
export function swapExemptSlot(slot: unknown): boolean {
  return !!(slot && ((slot as { classIdFilter?: unknown }).classIdFilter || isMulticlassPickSlot(slot)));
}

/** The key a swapped-in power is listed under among the character's picks ("Encounter:swap-ID_FMP_POWER_13857"):
 *  the usage before the colon, no slot index after it — readers that sort or count slots by index skip it. */
export function swapSelectionKey(r: Pick<GrantedPowerSwap, 'usage' | 'replacedId'>): string {
  return `${r.usage}:swap-${r.replacedId}`;
}

export function isSwapSelectionKey(key: string): boolean {
  return /:swap-/.test(key);
}

/** Applied swaps as held picks, for the swap quota (multiclassSwapQuota.multiclassPicksByUsage). */
export function grantedSwapHeldEntries(applied: readonly GrantedPowerSwap[]): Record<string, { name: string; className: string }> {
  const out: Record<string, { name: string; className: string }> = {};
  for (const r of applied) out[swapSelectionKey(r)] = { name: r.powerName, className: r.powerClass };
  return out;
}

/** Applied swaps as entries of the character's power picks (builder-v3 activePowerSelections). */
export function grantedSwapSelections(applied: readonly GrantedPowerSwap[]): Record<string, { id: string; internalId: string; name: string; className: string }> {
  const out: Record<string, { id: string; internalId: string; name: string; className: string }> = {};
  for (const r of applied) out[swapSelectionKey(r)] = { id: r.powerEntryId || r.powerId, internalId: r.powerId, name: r.powerName, className: r.powerClass };
  return out;
}

/** Read the saved field: anything malformed is dropped, one record per replaced power (the last one saved). */
export function readGrantedPowerSwaps(raw: unknown): GrantedPowerSwap[] {
  if (!Array.isArray(raw)) return [];
  const byReplaced = new Map<string, GrantedPowerSwap>();
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const o = x as Record<string, unknown>;
    const usage = swapUsageOf(o.usage);
    const str = (k: string) => (typeof o[k] === 'string' ? (o[k] as string) : '');
    const num = (k: string) => (typeof o[k] === 'number' && Number.isFinite(o[k]) ? (o[k] as number) : NaN);
    if (!usage || !str('replacedId') || !str('powerId')) continue;
    const replacedLevel = num('replacedLevel');
    const powerLevel = num('powerLevel');
    if (!Number.isFinite(replacedLevel) || !Number.isFinite(powerLevel)) continue;
    byReplaced.set(str('replacedId'), {
      usage, replacedId: str('replacedId'), replacedName: str('replacedName'), replacedLevel,
      powerId: str('powerId'), powerEntryId: str('powerEntryId') || str('powerId'), powerName: str('powerName'),
      powerClass: str('powerClass'), powerLevel,
    });
  }
  return [...byReplaced.values()];
}

/** The saved form (plain objects, no undefined) — written only when there is at least one record. */
export function serializeGrantedPowerSwaps(list: readonly GrantedPowerSwap[]): GrantedPowerSwap[] {
  return list.map(r => ({
    usage: r.usage, replacedId: r.replacedId, replacedName: r.replacedName, replacedLevel: r.replacedLevel,
    powerId: r.powerId, powerEntryId: r.powerEntryId, powerName: r.powerName, powerClass: r.powerClass, powerLevel: r.powerLevel,
  }));
}

export type SetAsideReason = 'no-feat' | 'swap-used' | 'not-held' | 'too-high';
export interface SwapVerdicts {
  applied: GrantedPowerSwap[];
  setAside: Array<{ swap: GrantedPowerSwap; reason: SetAsideReason }>;
}

/**
 * Which records count now.
 * - `quota`: usage (lowercase) → trades the build's swap feats allow (multiclassSwapQuota.swapQuotaByUsage);
 * - `slotPicks`: usage (lowercase) → how many SLOTS already hold a multiclass power (those spend the trade first —
 *   the slot road predates this one, and a saved build is never changed, only told);
 * - `heldIds`: what the character's own grants hold at its level (the interpreter's grantedIds, before swaps).
 */
export function judgeGrantedSwaps(
  records: readonly GrantedPowerSwap[],
  opts: { quota: ReadonlyMap<string, number>; slotPicks: ReadonlyMap<string, number>; heldIds: ReadonlySet<string> },
): SwapVerdicts {
  const used = new Map<string, number>();
  const out: SwapVerdicts = { applied: [], setAside: [] };
  for (const r of records) {
    const u = r.usage.toLowerCase();
    const allowed = opts.quota.get(u) ?? 0;
    if (allowed <= 0) { out.setAside.push({ swap: r, reason: 'no-feat' }); continue; }
    if (!opts.heldIds.has(r.replacedId)) { out.setAside.push({ swap: r, reason: 'not-held' }); continue; }
    if (r.powerLevel > r.replacedLevel) { out.setAside.push({ swap: r, reason: 'too-high' }); continue; }
    const spent = (opts.slotPicks.get(u) ?? 0) + (used.get(u) ?? 0);
    if (spent >= allowed) { out.setAside.push({ swap: r, reason: 'swap-used' }); continue; }
    used.set(u, (used.get(u) ?? 0) + 1);
    out.applied.push(r);
  }
  return out;
}

export interface SwapCandidateEntry { internalId?: string; name?: string; fields?: Record<string, string> | null }
export interface SwapCandidate { id: string; name: string; level: number; className: string }

/** "Vampire Attack 3" → { className: 'Vampire', kind: 'attack', level: 3 }. */
export function readPowerLine(display: string | undefined | null): { className: string; kind: 'attack' | 'utility'; level: number } | null {
  const m = /^(.+?)\s+(Attack|Utility)\s+(\d+)\s*$/i.exec(String(display ?? '').trim());
  if (!m) return null;
  return { className: m[1].trim(), kind: m[2].toLowerCase() as 'attack' | 'utility', level: Number(m[3]) };
}

/**
 * The granted powers a swap of `usage` may trade away: a class power (printed "<class> Attack N" / "<class> Utility
 * N" for one of `ownClassNames`) of that usage. Utility swaps take a utility power of any usage; the attack swaps take
 * an attack power whose Power Usage is the feat's. Sorted by level, then name.
 */
export function grantedSwapCandidates(
  entries: readonly SwapCandidateEntry[],
  usage: SwapUsage,
  ownClassNames: readonly string[],
  multiclassName: string | null,
): SwapCandidate[] {
  const own = new Set(ownClassNames.map(n => n.trim().toLowerCase()).filter(Boolean));
  const mc = (multiclassName ?? '').trim().toLowerCase();
  const out: SwapCandidate[] = [];
  for (const e of entries) {
    const f = e.fields ?? {};
    const line = readPowerLine(f['Display']);
    if (!line || !e.internalId) continue;
    const cls = line.className.toLowerCase();
    if (!own.has(cls) || cls === mc) continue;
    const type = String(f['Power Type'] ?? '').trim().toLowerCase();
    const pu = String(f['Power Usage'] ?? '').trim().toLowerCase();
    if (usage === 'Utility') {
      if (line.kind !== 'utility' && type !== 'utility') continue;
    } else {
      if (line.kind !== 'attack' || (type && type !== 'attack')) continue;
      const want = usage.toLowerCase();
      if (!pu.startsWith(want)) continue;
    }
    out.push({ id: e.internalId, name: e.name ?? e.internalId, level: line.level, className: line.className });
  }
  return out.sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
}

/** Plain-words reason a record is set aside, for the Powers step. */
export function setAsideNote(s: { swap: GrantedPowerSwap; reason: SetAsideReason }, level: number): string {
  const { swap } = s;
  const u = swap.usage.toLowerCase();
  switch (s.reason) {
    case 'no-feat': return `${swap.powerName} for ${swap.replacedName} is set aside: no feat of this build swaps an ${u} power any more, so ${swap.replacedName} is back.`;
    case 'not-held': return `${swap.powerName} for ${swap.replacedName} is set aside: ${swap.replacedName} is not one of your powers at level ${level}. Trade a power you have, or undo it.`;
    case 'too-high': return `${swap.powerName} (level ${swap.powerLevel}) cannot replace ${swap.replacedName} (level ${swap.replacedLevel}): the new power must be of the same level or lower.`;
    case 'swap-used': return `${swap.powerName} for ${swap.replacedName} is set aside: the ${u} swap is already spent by a power in a slot.`;
  }
}
