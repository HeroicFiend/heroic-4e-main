/**
 * 0.8.351 (O-WEAPONS — owed since 0.8.348): saves made before the builder stored `weaponProperties` / `handsRequired` on
 * an equipment row showed no "Two hands" button on the delve drawer until the character was re-saved in the builder —
 * the drawer's model (`gripToggleFor`) reads the row's own "Versatile". The drawer now derives the two fields on load from
 * the row's compendium entry (its `Properties` and `Hands Required` fields — the same fields the builder copies onto a
 * row it saves), without touching the save. An older save still (the probe's ranger, Kaeltor) carries no `weaponGroup`
 * either, and its Longsword and Dagger rows had no Main / Off buttons at all: a carried or hand-slot row without a group
 * is looked up too, and gets its group when its entry is a weapon (a `Group` and a `Damage` field).
 */
import { baseEntryId } from './entryId.js';

export interface WeaponRowLike {
  id?: string;
  name: string;
  weaponGroup?: string;
  weaponProperties?: string;
  handsRequired?: string;
}

export interface DerivedWeaponProps { weaponProperties?: string; handsRequired?: string; weaponGroup?: string }

const HAND_OR_CARRIED = new Set(['', 'mainHand', 'offHand']);

/** The rows to derive: a weapon (or a carried / hand-slot row that may be one) with a compendium id and no saved
 *  Properties. A worn item (armor, a neck slot …) is never looked up. */
export function rowsMissingWeaponProps<T extends WeaponRowLike & { equippedSlot?: string }>(rows: readonly T[]): T[] {
  return rows.filter(r => !!r.id && !r.weaponProperties && (!!r.weaponGroup || HAND_OR_CARRIED.has(String(r.equippedSlot ?? ''))));
}

/** Read each missing row's Properties / Hands Required from its entry (keyed by the row's own id). */
export async function deriveWeaponRowProps(rows: readonly WeaponRowLike[], fetchFields: (entryId: string) => Promise<Record<string, string>>): Promise<Record<string, DerivedWeaponProps>> {
  const out: Record<string, DerivedWeaponProps> = {};
  for (const r of rowsMissingWeaponProps(rows)) {
    const f = await fetchFields(baseEntryId(r.id));
    const props = String(f['Properties'] ?? '').trim();
    const hands = String(f['Hands Required'] ?? '').trim();
    const group = !r.weaponGroup && String(f['Damage'] ?? '').trim() ? String(f['Group'] ?? '').trim() : '';
    if (props || hands || group) out[r.id!] = { ...(props ? { weaponProperties: props } : {}), ...(hands ? { handsRequired: hands } : {}), ...(group ? { weaponGroup: group } : {}) };
  }
  return out;
}

/** The rows with the derived fields filled in where the save had none (a saved value always wins). */
export function withDerivedWeaponProps<T extends WeaponRowLike>(rows: T[], derived: Record<string, DerivedWeaponProps>): T[] {
  if (!Object.keys(derived).length) return rows;
  return rows.map(r => {
    const d = r.id ? derived[r.id] : undefined;
    if (!d) return r;
    return { ...r, ...(!r.weaponProperties && d.weaponProperties ? { weaponProperties: d.weaponProperties } : {}), ...(!r.handsRequired && d.handsRequired ? { handsRequired: d.handsRequired } : {}), ...(!r.weaponGroup && d.weaponGroup ? { weaponGroup: d.weaponGroup } : {}) };
  });
}
