/**
 * The multiclass power-swap feats trade ONE power each (0.8.362; zkYg1hhH — "as soon as you have the feat,
 * the tool lets you select as many powers of the second class as you want").
 *
 * Novice Power (PHB p.209): "You can swap one encounter attack power … for one of the same level or lower from the
 * class you have multiclassed into." Acolyte Power: one utility power; Adept Power: one daily power. The data carries
 * each as `replace name="encounter swap" Level="1…29" optional multiclass="Encounter"` rows (one per level, so the
 * number of rows says nothing about how many powers), which the interpreter keeps in ctx.replacements. The Powers step
 * offered the multiclass class's list in EVERY slot of the usage, with no count.
 *
 * Read here: the quota per usage is the number of distinct entries that open a swap of that usage (one feat, one
 * power); a pick counts against it when its class is a class the character multiclasses into. A slot that already
 * holds the multiclass pick keeps the offer (to change it); every other slot loses it once the quota is used. A saved
 * build holding more than the quota is reported, never changed.
 */

export interface SwapReplacement {
  multiclass?: string | null;
  retrain?: boolean | null;
  sourceEntryId: string;
}

export interface HeldPower { name: string; className?: string | null }

/** usage (lowercase) → how many multiclass powers it may hold. */
export function swapQuotaByUsage(replacements: readonly SwapReplacement[]): Map<string, number> {
  const sources = new Map<string, Set<string>>();
  for (const r of replacements) {
    if (!r.multiclass || r.retrain) continue;
    const u = String(r.multiclass).trim().toLowerCase();
    if (!sources.has(u)) sources.set(u, new Set());
    sources.get(u)!.add(r.sourceEntryId);
  }
  return new Map([...sources].map(([u, s]) => [u, s.size]));
}

/** usage (lowercase) → the slots holding a multiclass class's power (`Usage:index` keys of selectedPowerMap). */
export function multiclassPicksByUsage(
  selected: Record<string, HeldPower | null | undefined>,
  multiclassClassNames: Iterable<string>,
  /** Slots that are a feature's own cross-class pick (Initiate of the Old Faith's druid at-will, used as an encounter
   *  power, sits in an Encounter slot scoped to the druid list): not a swap. */
  exemptKeys: ReadonlySet<string> = new Set(),
): Map<string, Array<{ key: string; name: string }>> {
  const mc = new Set([...multiclassClassNames].map(n => n.trim().toLowerCase()).filter(Boolean));
  const out = new Map<string, Array<{ key: string; name: string }>>();
  if (mc.size === 0) return out;
  for (const [key, p] of Object.entries(selected ?? {})) {
    if (exemptKeys.has(key)) continue;
    if (!p?.className || !mc.has(p.className.trim().toLowerCase())) continue;
    const usage = key.slice(0, key.lastIndexOf(':')).toLowerCase();
    if (!out.has(usage)) out.set(usage, []);
    out.get(usage)!.push({ key, name: p.name });
  }
  return out;
}

/** Does this slot still get the multiclass class's list? */
export function swapOfferOpen(usage: string, slotKey: string, quota: Map<string, number>, picks: Map<string, Array<{ key: string }>>): boolean {
  const u = usage.toLowerCase();
  const allowed = quota.get(u) ?? 0;
  if (allowed <= 0) return false;
  const held = picks.get(u) ?? [];
  return held.some(p => p.key === slotKey) || held.length < allowed;
}

/** Usages holding more multiclass powers than their swap feats allow (a saved build from before the limit). */
export function swapOverflow(quota: Map<string, number>, picks: Map<string, Array<{ key: string; name: string }>>): Array<{ usage: string; allowed: number; names: string[] }> {
  const out: Array<{ usage: string; allowed: number; names: string[] }> = [];
  for (const [u, held] of picks) {
    const allowed = quota.get(u) ?? 0;
    // Only usages a swap feat opens: elsewhere the offer never listed the class (a power there came another way).
    if (allowed > 0 && held.length > allowed) out.push({ usage: u, allowed, names: held.map(h => h.name) });
  }
  return out;
}
