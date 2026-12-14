/**
 * 0.8.369 (zscinBIK): the weapon stand-ins (utils/weaponStandIns.ts) of the character a sheet or a table shows, read from
 * the printed text of the feats and features it actually has. The delve's seat already holds those texts (proving/
 * heroSetup `loadHeroSources`) and hands its reading over; the sheet (usePowerMath) and the campaign table's quick math
 * (usePowerUsage) ask the compendium for the texts here — one batch, cached by id, and only for feats, class features and
 * racial traits (a stand-in is one of those: the Dec 14 census found feats and the rogue's chosen Rogue Tactics).
 *
 * Fails quiet: with no text (offline, an older server) there is no stand-in, which is what every card did before.
 */
import { computed, ref, watch, type Ref } from 'vue';
import { weaponStandInsFrom, type WeaponStandIn } from './weaponStandIns.js';

/** The ids worth reading: a feat, a class (or paragon path) feature, a racial trait. */
const FEATURE_ID = /^(?:ID_[A-Z0-9]+_(?:FEAT|CLASS_FEATURE|RACIAL_TRAIT)_|homebrew:)/i;

const textCache = new Map<string, { name: string; text: string } | null>();

/** The printed name and text of each id (null where the compendium has none), fetched once per id. */
export async function featureTextsFor(ids: readonly string[], fetcher: typeof fetch = globalThis.fetch): Promise<Array<{ name: string; text: string }>> {
  const wanted = [...new Set(ids.filter(id => !!id && FEATURE_ID.test(id) && !id.startsWith('homebrew:')))];
  const missing = wanted.filter(id => !textCache.has(id));
  if (missing.length && fetcher) {
    const base = (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_URL ?? '';
    const CHUNK = 120;
    for (let i = 0; i < missing.length; i += CHUNK) {
      const chunk = missing.slice(i, i + CHUNK);
      try {
        const res = await fetcher(`${base}/api/builder/entry-details`, {
          method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: chunk }),
        });
        if (!res.ok) continue;
        const data = await res.json() as { entries?: Array<{ internalId?: string | null; id?: string; name?: string; description?: string | null }> };
        for (const e of data.entries ?? []) {
          const key = e.internalId ?? e.id;
          if (key) textCache.set(key, { name: String(e.name ?? key), text: String(e.description ?? '') });
        }
        for (const id of chunk) if (!textCache.has(id)) textCache.set(id, null);
      } catch { /* offline or no such endpoint: no stand-ins, as before */ }
    }
  }
  return wanted.map(id => textCache.get(id)).filter((x): x is { name: string; text: string } => !!x);
}

/** The feat and feature ids a SAVED build names: its feats and the element ids its choices picked (the rogue's Rogue
 *  Tactics choice is how Ruthless Ruffian is had). */
export function featureIdsOfBuild(build: unknown): string[] {
  const b = (build ?? {}) as { selectedFeats?: unknown; resolvedChoices?: unknown };
  const ids: string[] = [];
  const feats = Array.isArray(b.selectedFeats) ? b.selectedFeats : b.selectedFeats && typeof b.selectedFeats === 'object' ? Object.values(b.selectedFeats as Record<string, unknown>) : [];
  for (const f of feats) {
    const r = (f ?? {}) as { internalId?: unknown; id?: unknown };
    for (const v of [r.internalId, r.id]) if (typeof v === 'string' && FEATURE_ID.test(v)) ids.push(v);
  }
  for (const v of Object.values((b.resolvedChoices ?? {}) as Record<string, unknown>)) if (typeof v === 'string' && FEATURE_ID.test(v)) ids.push(v);
  return [...new Set(ids)];
}

/** The stand-ins of the features `ids()` names, kept current as the character changes (re-read only when the set of
 *  ids changes). `given`, when passed (the delve seat's own reading, a test), is used instead and nothing is fetched. */
export function useWeaponStandIns(
  ids: () => readonly string[],
  given?: () => readonly WeaponStandIn[] | null | undefined,
): Readonly<Ref<readonly WeaponStandIn[]>> {
  if (given) return computed(() => given() ?? []);
  const out = ref<readonly WeaponStandIn[]>([]) as Ref<readonly WeaponStandIn[]>;
  let pass = 0;
  watch(() => [...new Set(ids())].sort().join('|'), async (key) => {
    const mine = ++pass;
    if (!key) { out.value = []; return; }
    const texts = await featureTextsFor(key.split('|'));
    if (mine !== pass) return;
    out.value = weaponStandInsFrom(texts).standIns;
  }, { immediate: true });
  return out;
}

/** For tests: forget the fetched texts. */
export function clearFeatureTextCache(): void { textCache.clear(); }
