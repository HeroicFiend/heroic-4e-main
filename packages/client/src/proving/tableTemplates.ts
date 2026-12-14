/**
 * 0.8.351 (V-TABLE-A, owed item 22): the DM's hand at an engine table, part two — pure reads, no dispatch.
 *
 *   Area cards     A DM-run monster's burst, blast or wall is placed on the map with the delve's own template flow
 *                  (`useVttTargeting`), not only aimed at a creature from the panel. `isTemplateCard` says which
 *                  cards get "Place on the map"; `dmTemplateCommand` turns the placed template into the exact
 *                  engine command (the origin rule and the counted-target pick are the seat's,
 *                  `provingConfirmTemplate`, read against the host's full state).
 *   Seat creatures A creature the DM handed to a player (controller `player:<uid>`, no owning hero) is played by that
 *                  player's seat; `seatCreatureBarGroups` puts its stat-block cards on the companion strip, since
 *                  the Powers bar is a character sheet's.
 */

import type { Cell, Combatant, Command, EncounterState, PlayerView } from '@heroic4e/shared/combat/types.js';
import { engineBarPowers, needsTemplate, type CompanionBarGroup } from '../components/proving/engineUi.js';
import { isSeatCreature } from '../composables/useEncounterClient.js';
import { dmViewRow, type ViewPowerRow } from './tableMonsters.js';

/** A card the DM places on the map (an area burst, a close blast, a wall, a close burst bigger than 1). */
export function isTemplateCard(p: Pick<ViewPowerRow, 'area'>): boolean {
  return needsTemplate(p.area ?? null);
}

/** What the template flow hands back on Confirm (a structural subset of `TargetingState`). */
export interface PlacedTemplate {
  cells: Cell[];
  wallCells: Cell[];
  anchor: Cell | null;
  selectedIds: string[];
}

/** The origin the engine rebuilds the area from — the seat's rule (`provingConfirmTemplate`): a burst's centre, a
 *  blast's AIMED anchor (never the top-left of what survived trimming), else the top-left-most placed square. */
export function templateOrigin(areaKind: string | null | undefined, placed: PlacedTemplate): Cell | null {
  const cells = placed.cells.length ? placed.cells : placed.wallCells;
  if (!cells.length) return null;
  if (areaKind === 'areaBurst') {
    const cx = Math.round(cells.reduce((sum, c) => sum + c.x, 0) / cells.length);
    const cy = Math.round(cells.reduce((sum, c) => sum + c.y, 0) / cells.length);
    return { x: cx, y: cy };
  }
  return placed.anchor ?? cells.reduce((best, c) => (c.y < best.y || (c.y === best.y && c.x < best.x) ? c : best), cells[0]);
}

const covers = (cells: Cell[], c: Combatant): boolean =>
  cells.some(cell => cell.x >= c.pos.x && cell.x < c.pos.x + c.sizeCells && cell.y >= c.pos.y && cell.y < c.pos.y + c.sizeCells);

/**
 * The engine command for a DM-run creature's placed template, or why it cannot be sent yet. A card whose target line
 * COUNTS creatures ("one creature in the burst") needs its pick: the chips the DM left on inside the template, else
 * the lone creature of the card's side inside it; more than the card takes is refused with the count.
 */
export function dmTemplateCommand(
  s: EncounterState, actorId: string, powerId: string, placed: PlacedTemplate,
): { command: Command } | { refusal: string } {
  const actor = s.combatants[actorId];
  const power = dmViewRow(s, actorId)?.powers?.find(p => p.id === powerId);
  if (!actor || !power) return { refusal: 'That card is not on the creature any more.' };
  const cells = placed.cells.length ? placed.cells : placed.wallCells;
  if (!cells.length) return { refusal: 'Place the template first.' };
  const origin = templateOrigin(power.area?.kind ?? null, placed);
  let targetIds: string[] | undefined;
  const counted = !!power.targets && power.targets.count !== 'each' && power.targets.filter !== 'self';
  if (counted) {
    const selfOk = power.targets?.filter === 'allyOrSelf';
    const living = (c: Combatant | undefined): c is Combatant => !!c && !c.status.dead && !c.status.removed && c.kind !== 'object';
    const inside = (id: string): boolean => { const c = s.combatants[id]; return living(c) && (selfOk || id !== actorId) && covers(cells, c); };
    const picked = placed.selectedIds.filter(inside);
    if (picked.length) targetIds = picked;
    else {
      const filter = power.targets?.filter;
      const wantsAlly = filter === 'ally' || selfOk;
      const lone = Object.values(s.combatants).filter(c => living(c) && inside(c.id)
        && (filter === 'creature' || (wantsAlly ? c.side === actor.side : c.side !== actor.side)));
      if (lone.length === 1) targetIds = [lone[0].id];
      // 0.8.353 (T-WALLS2): nobody the card could target in the squares and the card lays its zone or wall — placed with no
      // target (the engine takes it: attack.ts `emptyPlacement`).
      else if (lone.length === 0 && power.laysArea) targetIds = undefined;
      else return { refusal: `${power.name}: pick its target in the bar (${power.targets?.text ?? 'one creature'}), then confirm.` };
    }
    const cnt = power.targets?.count;
    const cap = typeof cnt === 'number' ? cnt : cnt === 'three' ? 3 : cnt === 'two' ? 2 : 1;
    if (targetIds && targetIds.length > cap) return { refusal: `${power.name} takes ${cap} target${cap === 1 ? '' : 's'} — switch the extra chips off in the bar, then confirm.` };
  }
  const type = power.kind === 'attack' ? 'Attack' : 'UsePower';
  const command = { type, actorId, powerId, ...(origin ? { origin } : {}), cells: cells.map(c => ({ x: c.x, y: c.y })), ...(targetIds ? { targetIds } : {}) } as Command;
  return { command };
}

/** The companion-strip groups for the creatures this seat plays on their own turns (`isSeatCreature`). */
export function seatCreatureBarGroups(v: Pick<PlayerView, 'combatants'>, myIds: ReadonlySet<string>): CompanionBarGroup[] {
  const out: CompanionBarGroup[] = [];
  for (const c of v.combatants) {
    if (!myIds.has(c.id) || !isSeatCreature(c) || c.wound === 'dead') continue;
    const powers = engineBarPowers(c.powers ?? []);
    if (!powers.length) continue;
    out.push({ combatantId: c.id, name: c.name, kind: 'yours', powers });
  }
  return out;
}
