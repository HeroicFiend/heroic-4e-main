/**
 * Power card text for a build's powers — attack/hit/effect lines plus
 * 'Power Usage' — via /api/entries/{id}. Used by the VTT power bar and
 * by the delve host when it compiles every seated hero for the engine.
 *
 * The interpreter entry-bundle endpoint is NOT usable here: for powers it
 * returns rules nodes with empty `specifics` — no Attack/Hit lines and no
 * 'Power Usage', which made every power classify as "utility". The
 * entries endpoint returns the full display fields and accepts the entry
 * UUIDs that both v1 and v3 payloads store. Names-only fallback (an empty
 * map) if the API is down.
 */

import { normalizeBuild } from './normalizeBuild.js';

export type PowerDetailMap = Map<string, { fields: Record<string, string>; flavor?: string; fieldOrder?: string[] | null }>;

/**
 * 0.8.330 (the found-bugs lane): a psionic "(Augment N)" sub-entry — "Mind Lock (Augment 0)", "Aspect of Living Stone
 * (Augment 1)" — is a synthesized card variant of its base power, not a power of its own: it prints one tier's lines and
 * none of the "(Augment N)" keys, so a sheet holding it compiled a power with no tiers (an aspect daily's grant sentence
 * kept as notes, granting nothing). The power pickers hide them, but the multiclass power-swap picker and the bonus-entry
 * search did not, and one saved sheet holds one. The entry API names the base by the `augments` relationship; the base's
 * card is the one compiled. Null when the entry is not such a variant.
 */
export function augmentVariantBaseId(resp: { entry: { name?: string }; relationships?: ReadonlyArray<{ relationship: string; direction: string; entry: { id: string; category?: string } }> }): string | null {
  if (!/\(Augment \d+\)\s*$/.test(resp.entry?.name ?? '')) return null;
  const base = (resp.relationships ?? []).find(r => r.relationship === 'augments' && r.direction === 'from' && (r.entry.category ?? 'power') === 'power');
  return base?.entry.id ?? null;
}

export async function fetchPowerDetails(
  build: unknown,
  grantedPowers: ReadonlyArray<{ id: string; name: string }> | undefined,
): Promise<PowerDetailMap> {
  const n = normalizeBuild(build);
  // Granted powers (cachedStats stamp) carry internal ids only.
  const grantedList = (grantedPowers ?? []).map(g => ({ id: g.id, name: g.name, internalId: g.id }));
  const allPowers = [...(n?.powers ?? []), ...grantedList];
  const m: PowerDetailMap = new Map();
  if (allPowers.length === 0) return m;
  // api/client reads import.meta.env at module load (Vite-coupled) — lazy
  // so headless callers can import this module.
  const { api } = await import('../api/client.js');
  // 0.8.351 (O-CONJ-B — Static Mote): the child cards a power grants ("Grant: ID_FMP_POWER_13463 (Power)") that the build
  // did not hand over, fetched by id and kept as `grant:<lowercased name>` — the parent's follow-up fallback reads the
  // child's own augment tiers from it (`attachFollowUpFallback`).
  const known = new Set(allPowers.flatMap(p => [p.id, p.internalId].filter(Boolean) as string[]));
  const grants = new Set<string>();
  await Promise.all(allPowers.map(async (p) => {
    for (const id of [...new Set([p.id, p.internalId].filter(Boolean))] as string[]) {
      try {
        let resp = await api.getEntry(id);
        // 0.8.330: an "(Augment N)" sub-entry plays as its base power (`augmentVariantBaseId`).
        const baseId = augmentVariantBaseId(resp);
        if (baseId) { try { resp = await api.getEntry(baseId); } catch { /* the variant's own card, as before */ } }
        const { entry } = resp;
        const e = entry as unknown as { fields?: Record<string, string>; fieldOrder?: string[] | null; powerUsage?: string; actionType?: string; attackTypeDetail?: string };
        const fields = { ...(e.fields ?? {}) };
        // Some fields live as top-level columns — surface the ones the
        // card renderer, usage classifier and engine compiler read.
        if (e.powerUsage && !fields['Power Usage']) fields['Power Usage'] = e.powerUsage;
        if (e.actionType && !fields['Action Type']) fields['Action Type'] = e.actionType;
        if (e.attackTypeDetail && !fields['_AttackTypeDetail']) fields['_AttackTypeDetail'] = e.attackTypeDetail;
        if (Object.keys(fields).length > 0) {
          m.set(p.id, { fields, flavor: fields['Flavor'], ...(e.fieldOrder?.length ? { fieldOrder: e.fieldOrder } : {}) });
          for (const g of String((entry as { rulesText?: string }).rulesText ?? '').matchAll(/\bGrant:\s*(ID_[A-Z0-9_]+)\s*\(Power\)/g)) if (!known.has(g[1])) grants.add(g[1]);
          return;
        }
      } catch { /* try the next id form */ }
    }
  }));
  await Promise.all([...grants].map(async (id) => {
    try {
      const { entry } = await api.getEntry(id);
      const e = entry as unknown as { name?: string; fields?: Record<string, string> };
      if (e.name && e.fields && Object.keys(e.fields).length) m.set(`grant:${e.name.trim().toLowerCase()}`, { fields: { ...e.fields } });
    } catch { /* the parent's own summary stays the fallback */ }
  }));
  return m;
}
