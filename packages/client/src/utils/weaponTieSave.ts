/**
 * 0.8.353 (lane E-EXPORT3, B-HBW2's not-reached): the official-weapon tie SAVED into the pack.
 *
 * B-HBW2 (0.8.351) worked the tie out on every read (utils/homebrewWeaponTie.ts) and never wrote it down, so a .part
 * export of a custom weapon with no `<Category>` went out without one: our site read "Quillwood Longbow" as a Longbow, the
 * Character Builder did not. Now:
 *
 *   - when a plain weapon is saved in the homebrew editor, or comes in from a .part, the tie found then is stored on the
 *     entry as `_Weapon Tie` (the official weapon's internal id) and `_Weapon Tie Name` — underscore fields, never shown
 *     as card lines and never written as `<specific>` rows;
 *   - a .part export writes a tied weapon's `<Category>` as the official weapon's id (ID_FMP_WEAPON_40 for a Longbow) —
 *     the Character Builder's own statement that an element is that weapon (an official weapon lists its own id in its
 *     Category, and Weapon Proficiency (Longbow) covers what is in that category). An entry saved before 0.8.353 is tied
 *     at export time (the same lookup), so the file carries the Category either way;
 *   - a Category of ids that already names an official weapon, or a Weapon Category of the entry's own, is the author's
 *     word: nothing is tied or added. A Category that names only groups and tags (Quillwood Longbow's
 *     "ID_INTERNAL_CATEGORY_TWO-HANDS,ID_FMP_WEAPON_GROUP_32,…") keeps them all and gains the official weapon's id.
 *
 * Offline, nothing is tied and nothing is stored — the entry saves and exports exactly as authored, as before.
 */
import { homebrewMundaneWeapon } from './homebrewWeapon.js';
import { defaultLookups, officialWeaponIdsInCategory, resolveOfficialWeaponTie, type WeaponTieLookups } from './homebrewWeaponTie.js';

/** The saved tie: the official weapon's internal id, and its name (for people reading the entry's data). */
export const WEAPON_TIE_SAVED_FIELD = '_Weapon Tie';
export const WEAPON_TIE_SAVED_NAME_FIELD = '_Weapon Tie Name';

type TieEntry = Parameters<typeof resolveOfficialWeaponTie>[0];

/** A Category of internal ids (homebrewResolve.looksLikeIdList's test, kept here so this module stays light). */
function looksLikeIdList(text: string | null | undefined): boolean {
  return /^(ID_[A-Z0-9_()'-]+)(\s*,\s*ID_[A-Z0-9_()'-]+)*\s*$/i.test((text ?? '').trim());
}

/**
 * The entry's fields with the tie it has now saved into them (or a stale saved tie dropped when the weapon no longer
 * ties — renamed, given a category of its own). A weapon whose Category already names an official weapon stores none.
 * A lookup that cannot be made leaves the fields as they were.
 */
export async function fieldsWithSavedWeaponTie(
  entry: TieEntry,
  lookups: WeaponTieLookups = defaultLookups,
): Promise<Record<string, string>> {
  const fields: Record<string, string> = { ...(entry.fields ?? {}) } as Record<string, string>;
  if (!homebrewMundaneWeapon(entry)) return fields;
  // Re-read without the old stamp, so a renamed weapon is tied afresh.
  const bare = { ...fields };
  delete bare[WEAPON_TIE_SAVED_FIELD];
  delete bare[WEAPON_TIE_SAVED_NAME_FIELD];
  if (officialWeaponIdsInCategory(bare['Category'], (entry as { sourceInternalId?: string | null }).sourceInternalId).length) return bare;
  let tie: Awaited<ReturnType<typeof resolveOfficialWeaponTie>>;
  try { tie = await resolveOfficialWeaponTie({ ...entry, fields: bare }, lookups); } catch { return fields; }
  if (!tie) return bare;
  return { ...bare, [WEAPON_TIE_SAVED_FIELD]: tie.internalId, [WEAPON_TIE_SAVED_NAME_FIELD]: tie.name };
}

/** The ids a .part export writes as a weapon's `<Category>`: its own ids (when its Category is a list of ids) and its
 *  saved tie's after them, once; none when it has neither. */
export function savedTieCategory(fields: Record<string, unknown> | null | undefined): string[] {
  const id = typeof fields?.[WEAPON_TIE_SAVED_FIELD] === 'string' ? String(fields[WEAPON_TIE_SAVED_FIELD]).trim().toUpperCase() : '';
  const own = typeof fields?.['Category'] === 'string' && looksLikeIdList(fields['Category'])
    ? String(fields['Category']).split(',').map(s => s.trim().toUpperCase()).filter(Boolean) : [];
  if (!/^ID_[A-Z0-9_]+$/.test(id)) return own;
  return own.includes(id) ? own : [...own, id];
}

/** Entries ready for a .part export: each plain weapon with no Category of ids and no saved tie is tied now (in
 *  memory — the export does not write to the pack). */
export async function entriesWithWeaponTies<T extends TieEntry>(entries: readonly T[], lookups: WeaponTieLookups = defaultLookups): Promise<T[]> {
  return Promise.all(entries.map(async e => {
    const f = (e.fields ?? {}) as Record<string, string>;
    if (!homebrewMundaneWeapon(e) || typeof f[WEAPON_TIE_SAVED_FIELD] === 'string') return e;
    return { ...e, fields: await fieldsWithSavedWeaponTie(e, lookups) };
  }));
}
