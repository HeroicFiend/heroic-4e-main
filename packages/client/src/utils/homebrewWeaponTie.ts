/**
 * 0.8.351 (B-HBW2; p3tmNC7vh9SnjbH2VKCO follow-up): a custom weapon tied to the official weapon it is a kind
 * of, for proficiency.
 *
 * 0.8.349 made a .part `type="Weapon"` element a plain weapon, with proficiency read from its own `Weapon Category`.
 * Two ways a file says "this is a longbow" were not read:
 *  - by Category id — CBLoader's grammar: an official weapon lists its OWN internal id in its `<Category>` (the
 *    Longbow, ID_FMP_WEAPON_40, is the one entry in category ID_FMP_WEAPON_40), and "Weapon Proficiency (Longbow)"
 *    covers whatever is in that category. A custom weapon whose `<Category>` names ID_FMP_WEAPON_40 is a longbow to
 *    the Character Builder;
 *  - by name — a custom weapon with no Weapon Category named "Quillwood Longbow" is a longbow by any reading.
 *
 * The tie fills what the custom weapon leaves out (its Weapon Category, its Proficiency Bonus) from the official one
 * and names it (`_Counts As Weapon`), so a proficiency that names the official weapon ("Weapon Proficiency (Longbow)",
 * the elf's racial one) covers the custom one too. Nothing the file states is overwritten. The tie is worked out when
 * the entry is read (the bridge's listing, the entry detail the Equipment step, the sheet and the delve read, and the
 * bundle) and is never saved into the pack.
 *
 * Named-weapon matching is by normalised containment: a magic weapon whose Weapon line names "Longbow" goes on a
 * "Quillwood Longbow" (`weaponNameContains`).
 */
import { homebrewMundaneWeapon, type HomebrewItemLike } from './homebrewWeapon.js';

/** The official weapon a custom one is tied to. */
export interface OfficialWeaponTie {
  internalId: string;
  name: string;
  /** "Military Ranged" — what a class's category proficiency names. */
  weaponCategory: string | null;
  proficiencyBonus: number | null;
  via: 'category' | 'name';
}

/** An official weapon as the compendium serves it (`/api/entries/<id>`). */
export interface OfficialWeaponRecord {
  internalId: string;
  name: string;
  category?: string | null;
  magicItemType?: string | null;
  fields?: Record<string, string> | null;
}

/** How the tie is looked up — injectable so a unit test can answer without the server. */
export interface WeaponTieLookups {
  /** The official weapon with this internal id, or null. */
  byId(internalId: string): Promise<OfficialWeaponRecord | null>;
  /** The official PLAIN weapon whose name is exactly this (case-insensitive), or null. */
  byName(name: string): Promise<OfficialWeaponRecord | null>;
}

/** Field names the tie writes (in-memory only; underscore keys are never exported or shown as card lines). */
export const COUNTS_AS_WEAPON_FIELD = '_Counts As Weapon';
export const COUNTS_AS_WEAPON_ID_FIELD = '_Counts As Weapon Id';

const SIZE_SUFFIX = /\s*\((?:tiny|small|medium|large|huge|gargantuan)\)\s*$/i;

/** "Triple-headed Flail (Large)" → "triple headed flail": lowercase, sized suffix dropped, punctuation to spaces. */
export function normaliseWeaponName(name: string | null | undefined): string {
  return String(name ?? '')
    .replace(SIZE_SUFFIX, '')
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/** Does `name` contain `wanted` as whole words ("Quillwood Longbow" contains "Longbow"; "Shortbowman" does not
 *  contain "Shortbow")? Normalised on both sides; an empty `wanted` never matches. */
export function weaponNameContains(name: string | null | undefined, wanted: string | null | undefined): boolean {
  const n = normaliseWeaponName(name);
  const w = normaliseWeaponName(wanted);
  if (!n || !w) return false;
  return ` ${n} `.includes(` ${w} `);
}

/** The official weapon ids a `<Category>` list names — `ID_FMP_WEAPON_40`, `ID_INTERNAL_WEAPON_LARGE_LONGBOW` — not
 *  weapon GROUPS (`ID_FMP_WEAPON_GROUP_32`) and not the entry's own id. */
export function officialWeaponIdsInCategory(category: string | null | undefined, ownId?: string | null): string[] {
  const own = String(ownId ?? '').trim().toUpperCase();
  return String(category ?? '')
    .split(/[,\s]+/)
    .map(t => t.trim().toUpperCase())
    .filter(t => /^ID_(?:FMP|INTERNAL)_WEAPON_/.test(t) && !/^ID_(?:FMP|INTERNAL)_WEAPON_GROUP_/.test(t) && t !== own);
}

/** The official names a custom weapon's name might contain, longest first: every run of up to four consecutive
 *  words ("Quillwood Longbow" → "Quillwood Longbow", "Quillwood", "Longbow"). Hyphenated words stay whole, so
 *  "Triple-headed Flail" is asked as itself. */
export function weaponNameCandidates(name: string | null | undefined): string[] {
  const words = String(name ?? '').replace(SIZE_SUFFIX, '').split(/\s+/).map(w => w.replace(/^[^\w]+|[^\w]+$/g, '')).filter(Boolean);
  const out: string[] = [];
  const seen = new Set<string>();
  for (let len = Math.min(4, words.length); len >= 1; len--) {
    for (let i = 0; i + len <= words.length; i++) {
      const c = words.slice(i, i + len).join(' ');
      const key = c.toLowerCase();
      if (c.length < 3 || seen.has(key)) continue;
      seen.add(key);
      out.push(c);
    }
  }
  return out.slice(0, 12);
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

function tieFrom(rec: OfficialWeaponRecord, via: OfficialWeaponTie['via']): OfficialWeaponTie {
  const f = rec.fields ?? {};
  const prof = parseInt(str(f['Proficiency Bonus']), 10);
  return {
    internalId: rec.internalId,
    name: rec.name,
    weaponCategory: str(f['Weapon Category']) || null,
    proficiencyBonus: Number.isFinite(prof) ? prof : null,
    via,
  };
}

const isOfficialPlainWeapon = (rec: OfficialWeaponRecord | null): rec is OfficialWeaponRecord =>
  !!rec && String(rec.category ?? 'weapon') === 'weapon' && !str(rec.magicItemType);

/**
 * The official weapon this homebrew entry is tied to, or null. Only a plain (mundane) homebrew weapon is tied. A
 * Category id that names an official weapon wins; otherwise, when the entry has no Weapon Category of its own, the
 * longest official weapon name its name contains. A lookup that fails (offline) ties nothing — the entry reads as
 * it did before.
 */
export async function resolveOfficialWeaponTie(
  entry: HomebrewItemLike & { name?: string | null; sourceInternalId?: string | null },
  lookups: WeaponTieLookups = defaultLookups,
): Promise<OfficialWeaponTie | null> {
  if (!homebrewMundaneWeapon(entry)) return null;
  const f = entry.fields ?? {};
  for (const id of officialWeaponIdsInCategory(f['Category'], entry.sourceInternalId)) {
    try {
      const rec = await lookups.byId(id);
      if (isOfficialPlainWeapon(rec)) return tieFrom(rec, 'category');
    } catch { /* unreachable — try the next id, then the name */ }
  }
  if (str(f['Weapon Category'])) return null;
  const candidates = weaponNameCandidates(entry.name);
  if (!candidates.length) return null;
  const found = await Promise.all(candidates.map(c => lookups.byName(c).catch(() => null)));
  // Longest name first (candidates are ordered so), and only a name the custom one really contains.
  for (let i = 0; i < candidates.length; i++) {
    const rec = found[i];
    if (!isOfficialPlainWeapon(rec) || !weaponNameContains(entry.name, rec.name)) continue;
    // The list row carries no Proficiency Bonus; the entry itself does.
    let full: OfficialWeaponRecord | null = rec;
    if (!rec.fields || !str(rec.fields['Proficiency Bonus'])) {
      try { full = (await lookups.byId(rec.internalId)) ?? rec; } catch { full = rec; }
    }
    return tieFrom({ ...rec, ...full, fields: { ...(rec.fields ?? {}), ...(full?.fields ?? {}) } }, 'name');
  }
  return null;
}

/** The entry's fields with the tie applied: the official Weapon Category and Proficiency Bonus where the entry has
 *  none, and the official weapon named. A field the entry states is never replaced. */
export function applyWeaponTie(fields: Record<string, string> | null | undefined, tie: OfficialWeaponTie): Record<string, string> {
  const out: Record<string, string> = { ...(fields ?? {}) };
  if (!str(out['Weapon Category']) && tie.weaponCategory) out['Weapon Category'] = tie.weaponCategory;
  if (!str(out['Proficiency Bonus']) && tie.proficiencyBonus != null) out['Proficiency Bonus'] = String(tie.proficiencyBonus);
  out[COUNTS_AS_WEAPON_FIELD] = tie.name;
  out[COUNTS_AS_WEAPON_ID_FIELD] = tie.internalId;
  return out;
}

const tieCache = new Map<string, Promise<OfficialWeaponTie | null>>();

/** A copy of the entry with its official-weapon tie applied (the same object when nothing ties). Cached per entry
 *  id and field set, so the bridge, the detail read and the bundle ask the server once. */
export async function withOfficialWeaponTie<T extends HomebrewItemLike & { id?: string | null; name?: string | null; sourceInternalId?: string | null }>(
  entry: T,
  lookups: WeaponTieLookups = defaultLookups,
): Promise<T> {
  if (!entry || !homebrewMundaneWeapon(entry)) return entry;
  const f = entry.fields ?? {};
  if (str(f[COUNTS_AS_WEAPON_FIELD])) return entry;
  const key = `${entry.id ?? ''}|${entry.name ?? ''}|${f['Category'] ?? ''}|${f['Weapon Category'] ?? ''}`;
  let pending = lookups === defaultLookups ? tieCache.get(key) : undefined;
  if (!pending) {
    pending = resolveOfficialWeaponTie(entry, lookups);
    if (lookups === defaultLookups) {
      tieCache.set(key, pending);
      // A failed or empty answer is not kept for good: the next read asks again (back online, a new pack).
      void pending.then(t => { if (!t) setTimeout(() => tieCache.delete(key), 30_000); });
    }
  }
  const tie = await pending;
  return tie ? { ...entry, fields: applyWeaponTie(f, tie) } : entry;
}

/** Test hook. */
export function __clearWeaponTieCache(): void { tieCache.clear(); }

// ── The server lookups ──────────────────────────────────────────────────────────

function apiBase(): string {
  return import.meta.env.VITE_API_URL ?? '';
}

const byIdCache = new Map<string, Promise<OfficialWeaponRecord | null>>();
const byNameCache = new Map<string, Promise<OfficialWeaponRecord | null>>();

export const defaultLookups: WeaponTieLookups = {
  byId(internalId) {
    let p = byIdCache.get(internalId);
    if (!p) {
      p = (async () => {
        const res = await fetch(`${apiBase()}/api/entries/${encodeURIComponent(internalId)}`);
        if (!res.ok) return null;
        const data = await res.json() as { entry?: OfficialWeaponRecord & { fields?: Record<string, string> } };
        const e = data.entry;
        return e?.internalId ? { internalId: e.internalId, name: e.name, category: e.category, magicItemType: e.magicItemType, fields: e.fields ?? {} } : null;
      })();
      byIdCache.set(internalId, p);
      p.catch(() => byIdCache.delete(internalId));
    }
    return p;
  },
  byName(name) {
    const key = name.toLowerCase();
    let p = byNameCache.get(key);
    if (!p) {
      p = (async (): Promise<OfficialWeaponRecord | null> => {
        const res = await fetch(`${apiBase()}/api/builder/equipment?nameExact=${encodeURIComponent(name)}&limit=3&level=30`);
        if (!res.ok) return null;
        const data = await res.json() as { items?: Array<OfficialWeaponRecord & { weaponCategory?: string | null }> };
        const row = (data.items ?? []).find(i => String(i.category ?? '') === 'weapon' && !str(i.magicItemType)
          && normaliseWeaponName(i.name) === normaliseWeaponName(name) && !SIZE_SUFFIX.test(i.name));
        const fields: Record<string, string> = row?.weaponCategory ? { 'Weapon Category': row.weaponCategory } : {};
        return row ? { internalId: row.internalId, name: row.name, category: row.category, magicItemType: null, fields } : null;
      })();
      byNameCache.set(key, p);
      p.catch(() => byNameCache.delete(key));
    }
    return p;
  },
};
