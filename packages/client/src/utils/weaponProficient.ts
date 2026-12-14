/**
 * Is the character proficient with this weapon? Matches the specific weapon name or its category ("Military Melee")
 * against the granted proficiencies.
 *
 * 0.8.317 (E1 fix round): moved out of `usePowerMath` (which keeps using it) so the delve seat (`heroSetup`, which must
 * not load the builder store) credits an off-hand weapon's proficiency bonus by the same rule the sheet's workup does.
 */
/**
 * 0.8.366 (Discord): a proficiency that is NOT a weapon proficiency never makes a weapon proficient.
 * Swordmage Implements grants "Implement Proficiency (Heavy Blade group)", whose rules grant one implement proficiency
 * per heavy blade — "Implement Proficiency (Bastard sword)", "(Fullblade)" among them. Read by substring, those made
 * every swordmage proficient with the superior heavy and light blades (+3 to hit with a bastard sword, no feat).
 * Implement, armor and shield proficiencies and Superior Implement Training are read only by their own checks.
 */
export function isWeaponProficiencyName(name: string): boolean {
  return !/^\s*(?:implement|armou?r|shield|sheild)\s+proficiency\b|^\s*superior implement training\b|^\s*arcane implement proficiency\b/i
    .test(name ?? '');
}

export function isProficient(proficiencies: string[], weaponName: string, category: string, countsAs?: string | null): boolean {
  // 0.8.351 (B-HBW2): a custom weapon tied to an official one ("Quillwood Longbow" counts as a Longbow —
  // utils/homebrewWeaponTie.ts) is covered by a proficiency that names the official weapon.
  if (countsAs && countsAs.trim() && countsAs.trim().toLowerCase() !== weaponName.trim().toLowerCase()
    && isProficient(proficiencies, countsAs.trim(), category)) return true;
  const wn = weaponName.toLowerCase();
  // Sized variants ride the base weapon's proficiency — "Weapon Proficiency
  // (Bastard sword)" must cover "Bastard sword (Large)". The browser filter
  // already normalizes this way; the attack math has to agree or the card
  // silently drops the proficiency bonus (p2zOhM4o, gate catch).
  const base = wn
    .replace(/\s*\((?:large|small|huge|gargantuan)\)\s*$/i, '')
    .replace(/^(?:large|small|huge|gargantuan)\s+/i, '')
    .trim();
  const cat = category.toLowerCase();
  // An empty name would be "included" in every proficiency.
  if (!base) return !!cat && proficiencies.some(p => isWeaponProficiencyName(p) && p.toLowerCase().includes(cat));
  return proficiencies.some(p => {
    if (!isWeaponProficiencyName(p)) return false;
    const pl = p.toLowerCase();
    return pl.includes(wn) || pl.includes(base) || (cat && pl.includes(cat));
  });
}
