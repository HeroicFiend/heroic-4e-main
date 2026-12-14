/**
 * Armor data service — base armor AC lookup.
 *
 * Standard 4e base armor AC values (from the armor category entries):
 *   Cloth: 0, Leather: 2, Hide: 3, Chainmail: 6, Scale: 7, Plate: 8
 *   Light Shield: +1, Heavy Shield: +2
 *
 * This is used by the builder to calculate AC from equipped armor.
 * Magic armor adds an enhancement bonus on top of the base armor AC.
 */

import { getPool } from '../db.js';

export interface BaseArmor {
  name: string;
  ac: number;
  type: string;   // Light, Heavy, Shield
  category: string; // Cloth, Leather, Hide, Chain, Scale, Plate
  checkPenalty: number;
  speedPenalty: number;
}

// Cache loaded on first call
let armorCache: BaseArmor[] | null = null;

export async function getBaseArmors(): Promise<BaseArmor[]> {
  if (armorCache) return armorCache;

  const { rows } = await getPool().query(`
    SELECT name,
      CASE WHEN fields->>'Armor Bonus' ~ '^[0-9]+$' THEN (fields->>'Armor Bonus')::int ELSE 0 END as ac,
      fields->>'Armor Type' as type,
      fields->>'Armor Category' as category,
      CASE WHEN fields->>'Check' ~ '^-?\\d' THEN (fields->>'Check')::int ELSE 0 END as check_penalty,
      CASE WHEN fields->>'Speed' ~ '^-?\\d' THEN (fields->>'Speed')::int ELSE 0 END as speed_penalty
    FROM entries WHERE category = 'armor' AND source_system = 'cb_xml'
    ORDER BY ac, name
  `);

  armorCache = rows.map(r => ({
    name: r.name,
    ac: r.ac,
    type: r.type || 'Light',
    category: r.category || '',
    checkPenalty: r.check_penalty,
    speedPenalty: r.speed_penalty,
  }));

  return armorCache;
}

/**
 * Look up a base armor by matching a magic armor's "Armor" field
 * against known base armor categories.
 *
 * Magic items have fields like: Armor: "Scale, Plate" or "Any"
 * We return the standard base armors that match.
 */
export function getStandardBaseArmors(): BaseArmor[] {
  // Hardcoded standard armors for reliable AC calculation.
  // These never change and don't need a DB query.
  return [
    { name: 'Cloth', ac: 0, type: 'Light', category: 'Cloth', checkPenalty: 0, speedPenalty: 0 },
    { name: 'Leather', ac: 2, type: 'Light', category: 'Leather', checkPenalty: 0, speedPenalty: 0 },
    { name: 'Hide', ac: 3, type: 'Light', category: 'Hide', checkPenalty: -1, speedPenalty: 0 },
    { name: 'Chainmail', ac: 6, type: 'Heavy', category: 'Chain', checkPenalty: -1, speedPenalty: -1 },
    { name: 'Scale', ac: 7, type: 'Heavy', category: 'Scale', checkPenalty: 0, speedPenalty: -1 },
    { name: 'Plate', ac: 8, type: 'Heavy', category: 'Plate', checkPenalty: -2, speedPenalty: -1 },
    { name: 'Light Shield', ac: 1, type: 'Shield', category: 'Light Shields', checkPenalty: 0, speedPenalty: 0 },
    { name: 'Heavy Shield', ac: 2, type: 'Shield', category: 'Heavy Shields', checkPenalty: -2, speedPenalty: 0 },
  ];
}
