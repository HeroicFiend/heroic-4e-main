/**
 * 0.8.353 (O-FLIGHT-C — owed from O-FLIGHT-B): the seat aims the HEIGHT of a card's own flight (Windwalker "Fly 8 squares",
 * Draconic Torrent's movement technique, Elusive Wind, a flyby card) with the same height chip a flier's drag uses.
 *
 * The engine view lists a card whose effect flies its user (`ViewPower.ownFlight`, the squares of that flight). On the seat's
 * turn the chip shows when the hero has a fly speed OR holds such a card it can use now; its climb is capped by the larger of
 * the fly speed and the card's squares. Pressing the card with the chip armed sends the height on the use
 * (`AttackOptions.flight.altitude`): the engine makes the climb first (it provokes like a step) and then asks the seat for
 * the square, with the squares left (engine/effects.ts, the move effect's preset branch).
 */
import type { AltitudeChipModel } from './engineUi.js';
import { altitudeChipModel } from './engineUi.js';

export interface CardFlightPower { id: string; usable: boolean; ownFlight?: number }

/** The most squares any usable card of the seat flies its user (0 when none). */
export function cardFlightReach(powers: ReadonlyArray<CardFlightPower> | null | undefined): number {
  let best = 0;
  for (const p of powers ?? []) if (p.usable && (p.ownFlight ?? 0) > best) best = p.ownFlight ?? 0;
  return best;
}

/**
 * The chip with the seat's own-flight cards counted: a hero with no fly speed but a usable flying card sees it too, and the
 * climb may go as high as that card's squares.
 */
export function heightChipModel(me: { altitude?: number; flySpeed?: number; powers?: ReadonlyArray<CardFlightPower> } | null | undefined, target: number | null, isTurn: boolean): AltitudeChipModel {
  const reach = cardFlightReach(me?.powers);
  const fly = Math.max(me?.flySpeed ?? 0, reach);
  const chip = altitudeChipModel(me ? { altitude: me.altitude, flySpeed: fly } : me, target, isTurn);
  if (reach > 0 && (me?.flySpeed ?? 0) <= 0 && chip.show) {
    return { ...chip, hint: chip.armed ? `Your flying card (Windwalker and the like) climbs to this height first, then you pick its square.` : `Pick a height before you use a flying card: it climbs there first, then you pick its square.` };
  }
  return chip;
}

/** The use's options with the chip's height on it — only for a card that flies its user, and only when the chip is armed. */
export function cardFlightOptions(power: CardFlightPower | null | undefined, chip: AltitudeChipModel): { flight?: { altitude: number } } {
  if (!power || !(power.ownFlight && power.ownFlight > 0) || !chip.show || !chip.armed) return {};
  return { flight: { altitude: chip.target } };
}
