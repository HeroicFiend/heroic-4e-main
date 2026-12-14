/**
 * Update 2 (A8): two small things the by-hand table and the delve share.
 *
 *  - The camera goes to your hero when its turn starts — unless the hero is already comfortably in view (a camera that
 *    jumps while you are looking at something else is worse than one that stays). `needsCentering` is that test.
 *  - "What just happened" stays readable: the result overlay goes after a few seconds; `lastResultLine` is the one line
 *    that stays on the map until the next roll or until it is closed.
 *
 * Pure. Tested in tests/unit/u2-table-qol.test.ts.
 */

/** Is a point (canvas pixels) outside the comfortable middle of a canvas? `margin` = the share of each side that
 *  counts as "the edge" (a hero half under a panel or at the rim is brought back; one in the middle is left). */
export function needsCentering(
  point: { x: number; y: number } | null | undefined,
  canvas: { width: number; height: number },
  margin = 0.14,
): boolean {
  if (!point || !(canvas.width > 0) || !(canvas.height > 0)) return false;
  const mx = canvas.width * margin; const my = canvas.height * margin;
  return point.x < mx || point.x > canvas.width - mx || point.y < my || point.y > canvas.height - my;
}

interface ResultTarget {
  tokenName: string;
  hit: boolean;
  attackRoll?: { isCritical?: boolean } | null;
  applyDamage?: number | null;
  damageRoll?: { total: number } | null;
}
interface ResultLike {
  powerName: string;
  attackBonus: number;
  defense: string;
  targets: ReadonlyArray<ResultTarget>;
}

/** "Sacred Flame (+7 vs Reflex): hit Goblin Archer for 9 · crit Orc for 18 · missed Kobold" */
export function lastResultLine(r: ResultLike | null | undefined): string {
  if (!r || !r.targets.length) return '';
  const sign = r.attackBonus >= 0 ? '+' : '−';
  const parts = r.targets.slice(0, 4).map(t => {
    const dmg = t.applyDamage ?? (t.hit ? t.damageRoll?.total ?? null : null);
    const verb = t.hit ? (t.attackRoll?.isCritical ? 'crit' : 'hit') : 'missed';
    return `${verb} ${t.tokenName}${dmg != null && dmg > 0 ? ` for ${dmg}` : ''}`;
  });
  const more = r.targets.length > 4 ? ` · and ${r.targets.length - 4} more` : '';
  return `${r.powerName} (${sign}${Math.abs(r.attackBonus)} vs ${r.defense}): ${parts.join(' · ')}${more}`;
}

/**
 * Update 2 (C3): the character of THIS seat whose turn it is at a by-hand table — null when no fight is running or
 * the turn is somebody else's (a monster, another player's character). `mine` is the seat's own list (the characters
 * it shared into the campaign, and those the DM granted it).
 */
export function seatTurnCharacter(
  encounter: { active?: boolean; turnIndex?: number; combatants?: ReadonlyArray<{ charId?: string | null }> } | null | undefined,
  mine: ReadonlyArray<string>,
): string | null {
  if (!encounter?.active) return null;
  const id = encounter.combatants?.[encounter.turnIndex ?? -1]?.charId;
  return id && mine.includes(id) ? id : null;
}

/**
 * 0.8.356: where the table's messages start — a little under the last of its bars (the top of the map's area, as
 * measured), and never above the two bars every table has (92 px), nor so low that a message would start in the
 * lower half of a short screen.
 */
export function toastTopUnder(areaTop: number | null | undefined, viewportHeight = 720): number {
  const floor = 92;
  if (areaTop == null || !Number.isFinite(areaTop)) return floor;
  const cap = Math.max(floor, Math.round(viewportHeight * 0.45));
  return Math.min(cap, Math.max(floor, Math.round(areaTop) + 8));
}

/**
 * 0.8.365 (lane TB, 0.8.363 leftover): the line the messages start under, past any button that must not be covered (a
 * phone's room card End my turn sits at the top of the map, and "your turn has just begun" — which carries its own End my
 * turn — lay over it for six seconds). Only a button in the top band counts (within `band` px of the area's top): one
 * further down is left alone rather than pushing the messages into the middle of the map.
 */
export function toastAreaTop(
  areaTop: number | null | undefined,
  avoid: ReadonlyArray<{ top: number; bottom: number }>,
  band = 200,
): number | null {
  if (areaTop == null || !Number.isFinite(areaTop)) return areaTop ?? null;
  let top = areaTop;
  for (const r of avoid) {
    if (r.bottom <= r.top || r.top > areaTop + band || r.bottom < areaTop) continue;
    top = Math.max(top, r.bottom);
  }
  return top;
}

export const FOLLOW_TURN_KEY = 'heroic4e_vtt_follow_my_turn';
/** A stored on/off read back: anything but '0' is on (the default). */
export function readFollowTurn(raw: string | null | undefined): boolean { return raw !== '0'; }
