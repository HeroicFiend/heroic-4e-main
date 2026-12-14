/**
 * A weapon proficiency "of your choice" among weapon CATEGORIES (0.8.358).
 *
 * Three rules in the compendium ask for one: the backgrounds Gritty Sergeant and Noble Bred for War ("a simple or
 * military weapon of your choice" — `select type="Proficiency" Category="Simple|Military"`) and the feat Battle
 * Cleric Armaments (`Category="Military"`). The proficiencies themselves ("Weapon Proficiency (Longsword)") are
 * filed under `ID_INTERNAL_CATEGORY_SIMPLE` / `_MILITARY`. Asked by the bare word, the data's only answer is the
 * placeholder "Choose Nothing"; and the builder's picker read the pipe as two options named Simple and Military.
 */

const WEAPON_CATEGORY_WORDS = new Set(['simple', 'military', 'superior', 'improvised']);

/** The category ids a select's Category names, when EVERY part of it is a weapon category word; otherwise null
 *  (a weapon group such as "Heavy Blade", an id, a list of names — the other lookups' business). */
export function weaponCategoryIds(category: string | null | undefined): string[] | null {
  const parts = (category ?? '').split('|').map(p => p.trim()).filter(Boolean);
  if (parts.length === 0 || !parts.every(p => WEAPON_CATEGORY_WORDS.has(p.toLowerCase()))) return null;
  return [...new Set(parts.map(p => `ID_INTERNAL_CATEGORY_${p.toUpperCase()}`))];
}

/** "Weapon Proficiency (Longsword)" → "Longsword" — the picker lists weapons, and the prefix sixty times over is noise. */
export function weaponOfProficiency(name: string): string {
  const m = /^Weapon Proficiency \((.+)\)$/i.exec(name.trim());
  return m ? m[1] : name;
}

/** Several categories' answers as one list: weapon proficiencies only (never "Choose Nothing"), each once, by name. */
export function mergeWeaponProficiencyOptions<T extends { internalId: string; name: string }>(lists: readonly T[][]): T[] {
  const seen = new Map<string, T>();
  for (const o of lists.flat()) {
    if (/^Weapon Proficiency \(/i.test(o.name) && !seen.has(o.internalId)) seen.set(o.internalId, o);
  }
  return [...seen.values()].sort((a, b) => weaponOfProficiency(a.name).localeCompare(weaponOfProficiency(b.name)));
}
