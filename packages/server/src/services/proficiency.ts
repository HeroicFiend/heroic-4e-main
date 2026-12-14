/**
 * Proficiency service — determines whether a build is proficient
 * with a weapon or armor based on class, race, and feat grants.
 *
 * 4e proficiency rules:
 * - Classes grant proficiency with categories: "Simple melee, military melee"
 * - Some classes grant specific weapons: "Dagger, hand crossbow, short sword"
 * - Races grant specific weapon proficiencies via traits: "Weapon Proficiency (Longsword)"
 * - Feats can grant proficiency (not yet tracked)
 * - Armor: classes grant proficiency with armor types: "Cloth, leather, hide, chainmail"
 */

import { getPool } from '../db.js';

// ── Weapon proficiency ──────────────────────────────────────

export interface WeaponProficiencyContext {
  classWeaponProf: string;     // e.g. "Simple melee, military melee, simple ranged, military ranged"
  racialWeaponGrants: string[]; // e.g. ["Weapon Proficiency (Longsword)", "Weapon Proficiency (Shortbow)"]
}

export interface WeaponProfResult {
  proficient: boolean;
  reason: string;
  confidence: 'full' | 'partial';
}

/**
 * Check if a character is proficient with a specific base weapon.
 */
export function checkWeaponProficiency(
  weaponName: string,
  weaponCategory: string | null,  // "Simple Melee", "Military Melee", "Superior Melee", etc.
  ctx: WeaponProficiencyContext,
): WeaponProfResult {
  if (!weaponCategory) {
    return { proficient: true, reason: '', confidence: 'partial' };
  }

  const classProf = ctx.classWeaponProf.toLowerCase();
  const catLower = weaponCategory.toLowerCase();
  const weaponLower = weaponName.toLowerCase();

  // Check class category proficiency: "simple melee" matches "Simple Melee"
  // Split class prof into individual entries
  const classProfEntries = classProf.split(/,\s*/).map(s => s.trim());

  for (const entry of classProfEntries) {
    // Category match: "simple melee" matches "simple melee"
    if (catLower === entry) {
      return { proficient: true, reason: 'Class proficiency', confidence: 'full' };
    }
    // Handle combined: class says "military melee", weapon is "Military Melee"
    if (catLower.includes(entry)) {
      return { proficient: true, reason: 'Class proficiency', confidence: 'full' };
    }
    // Specific weapon name match: Rogue has "dagger, hand crossbow, short sword"
    if (entry === weaponLower) {
      return { proficient: true, reason: 'Class proficiency (specific)', confidence: 'full' };
    }
  }

  // Check racial grants: "Weapon Proficiency (Longsword)"
  for (const grant of ctx.racialWeaponGrants) {
    const match = grant.match(/Weapon Proficiency \((.+)\)/i);
    if (match && match[1].toLowerCase() === weaponLower) {
      return { proficient: true, reason: 'Racial proficiency', confidence: 'full' };
    }
  }

  // Superior weapons are never proficient by default (need feat)
  if (catLower.includes('superior')) {
    return { proficient: false, reason: 'Requires Superior Weapon Proficiency feat', confidence: 'full' };
  }

  return { proficient: false, reason: 'Not proficient', confidence: 'full' };
}

// ── Armor proficiency ───────────────────────────────────────

export interface ArmorProfResult {
  proficient: boolean;
  reason: string;
  confidence: 'full' | 'partial';
}

/**
 * Check if a character is proficient with an armor type.
 * Class proficiency text looks like: "Cloth, leather, hide, chainmail"
 * Armor items have magic_item_type = "Armor" and may reference base armor in their name.
 */
export function checkArmorProficiency(
  armorName: string,
  classArmorProf: string[],
): ArmorProfResult {
  if (classArmorProf.length === 0) {
    return { proficient: true, reason: '', confidence: 'partial' };
  }

  const nameLower = armorName.toLowerCase();
  const profLower = classArmorProf.map(p => p.trim().toLowerCase());

  // Map common armor keywords to proficiency names
  const armorKeywords: [string, string][] = [
    ['plate', 'plate'],
    ['scale', 'scale'],
    ['chain', 'chainmail'],
    ['hide', 'hide'],
    ['leather', 'leather'],
    ['cloth', 'cloth'],
    ['heavy shield', 'heavy shields'],
    ['light shield', 'light shields'],
  ];

  for (const [keyword, profName] of armorKeywords) {
    if (nameLower.includes(keyword)) {
      if (profLower.some(p => p.includes(profName) || p.includes(keyword))) {
        return { proficient: true, reason: 'Class proficiency', confidence: 'full' };
      }
      return { proficient: false, reason: `Not proficient with ${profName}`, confidence: 'full' };
    }
  }

  // If we can't determine the armor type from the name, mark partial
  return { proficient: true, reason: 'Armor type not determined', confidence: 'partial' };
}

// ── Batch weapon lookup ─────────────────────────────────────

let weaponCache: Map<string, { category: string; hands: string; group: string; properties: string }> | null = null;

export async function getBaseWeaponData(): Promise<Map<string, { category: string; hands: string; group: string; properties: string }>> {
  if (weaponCache) return weaponCache;

  const { rows } = await getPool().query(`
    SELECT name,
      fields->>'Weapon Category' as category,
      fields->>'Hands Required' as hands,
      fields->>'Group' as grp,
      fields->>'Properties' as props
    FROM entries WHERE category = 'weapon' AND source_system = 'cb_xml'
  `);

  weaponCache = new Map();
  for (const r of rows) {
    weaponCache.set(r.name.toLowerCase(), {
      category: r.category || '',
      hands: r.hands || '',
      group: r.grp || '',
      properties: r.props || '',
    });
  }
  return weaponCache;
}

/**
 * Try to determine what base weapon a magic weapon uses.
 * Magic weapons have a "Weapon" field like "Any melee", "Bow", "Heavy Blade", etc.
 * We return the weapon groups/categories this magic weapon could be.
 */
export function parseMagicWeaponType(weaponField: string | null): string[] {
  if (!weaponField) return [];
  return weaponField.split(/,\s*/).map(s => s.trim()).filter(Boolean);
}
