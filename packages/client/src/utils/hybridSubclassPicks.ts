/**
 * 0.8.349 (B-HYB — RFacxYZDQIPg6sgB6tak, q3x1XcOywpW4uTX0gTuE): the Essentials subclass hybrids'
 * own power picks (Dragon 400).
 *
 * A blackguard is GRANTED Dread Smite; a hybrid blackguard instead "can select the dread smite power whenever you have
 * the opportunity to gain or replace a class encounter attack power that has a level. If you already have dread
 * smite, you gain an additional use of the power if you select it again." A hybrid executioner takes Assassin's Strike
 * (Hybrid) the same way and may learn a poison recipe in place of a daily (the "Hybrid Poison Use N" rows). The
 * compendium files them as rows whose prerequisite names the hybrid half ("Blackguard or Hybrid Blackguard"); the
 * powers endpoint flags them `hybridSubclassPick`. Pure — tested in tests/unit/hybrid-subclass-picks-1103.test.ts.
 */

export interface SubclassPickRow {
  name: string;
  level: number | null;
  powerUsage: string | null;
  hybridSubclassPick?: boolean;
}

/** Does the row belong in a slot whose (effective) level is `targetLevel` while the list shows that level only?
 *  An encounter subclass pick of a LOWER level is offered too — "a class encounter attack power that has a level",
 *  any level. Dailies (the poison rows) keep to their own level, as every other row does. */
export function passesExactSlotLevel(row: SubclassPickRow, targetLevel: number): boolean {
  if (row.level === targetLevel) return true;
  if (row.hybridSubclassPick !== true || row.powerUsage !== 'Encounter' || row.level === null) return false;
  // 0.8.351 (B-HYB2): the "(Second Use)" row is the same power selected again ("If you already have dread smite, you
  // gain an additional use of the power if you select it again") — any encounter slot, whatever level the compendium
  // filed the row at (Dread Smite (Second Use) is level 7). `isSecondUseWithoutFirst` still holds it back until the
  // first is held.
  if (secondUseBaseName(row.name)) return true;
  return row.level <= targetLevel;
}

/** "Dread Smite (Second Use)" → "Dread Smite"; null for any other name. */
export function secondUseBaseName(name: string): string | null {
  const m = /^(.+?)\s*\(Second Use\)$/i.exec(name.trim());
  return m ? m[1].trim() : null;
}

/** A "(Second Use)" row while the power it is the second use of is not held: not offered. */
export function isSecondUseWithoutFirst(name: string, heldNames: Iterable<string>): boolean {
  const base = secondUseBaseName(name);
  if (!base) return false;
  const want = base.toLowerCase();
  for (const n of heldNames) if ((n ?? '').trim().toLowerCase() === want) return false;
  return true;
}
