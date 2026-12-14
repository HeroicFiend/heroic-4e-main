/**
 * Inherent bonuses — the campaign option that stands in for magic gear (DMG2 p.138; Dark Sun Campaign Setting p.209).
 *
 * Two tracks, both enhancement-typed so they take-the-higher against a magic item instead of stacking:
 *   attack rolls and damage rolls   +1 at 2nd level, +2 at 7th, +3 at 12th, +4 at 17th, +5 at 22nd, +6 at 27th
 *   AC, Fortitude, Reflex and Will  +1 at 4th level, +2 at 9th, +3 at 14th, +4 at 19th, +5 at 24th, +6 at 29th
 *
 * 0.8.345 (IZdJpQNqP3IjXe9gHflw — "inherent bonuses do not take into account advanced armors"): the
 * defense track is also what the worn suit's masterwork rung is read from. PHB p.212 ties masterwork armor to the
 * suit's enhancement bonus (Feyleather at +4, Starleather at +6; the masterwork suit's cost is inside the magic
 * armor's), and under this option the defense track IS the armor's enhancement — so a hide-armor hero reaches
 * Darkhide at 19th level and Elderhide at 29th without picking a magic suit, as the option promises. The reader that
 * applies the armor bonus (interpreter `applyEquipmentBonuses`, the sheet's armour line) takes the higher of the suit's
 * own enhancement and this value.
 */
export interface InherentBonuses {
  /** The attack-and-damage track. */
  attack: number;
  /** The defenses track — also the armor enhancement the masterwork ladder reads under the option. */
  defense: number;
}

export function inherentBonusesAt(level: number | null | undefined): InherentBonuses {
  const lv = Math.max(0, Math.floor(Number(level) || 0));
  const attack = lv >= 2 ? Math.min(6, Math.floor((lv - 2) / 5) + 1) : 0;
  const defense = lv >= 4 ? Math.min(6, Math.floor((lv - 4) / 5) + 1) : 0;
  return { attack, defense };
}
