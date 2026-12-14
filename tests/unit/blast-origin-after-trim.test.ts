/**
 * A trimmed blast must still send the anchor it was AIMED at.
 *
 * The delve paints a close blast with the engine's own terrain rule, so the
 * highlighted squares are exactly the squares that will be hit
 * (`useVttTargeting.blastCellsFor` → `geometry.closeBlastCells`). Confirming it
 * then has to tell the engine WHERE the blast is, and `provingConfirmTemplate`
 * re-derived that origin as the top-left of the cells it had:
 *
 *     origin = cells.reduce((best, c) => c.y < best.y || (c.y === best.y && c.x < best.x) ? c : best)
 *
 * That is the anchor only while nothing has been trimmed. Trim the blast's top
 * or left squares — a wall, a door, anything that costs it line of effect — and
 * the top-left of what SURVIVES sits further in, toward the caster. The engine
 * rebuilds the whole N×N from the origin it is given
 * (`closeBlastCells(t, actor.pos, sizeCells, anchor, n)`), so the rebuilt square
 * lands displaced, and when the displacement reaches the caster's own square the
 * engine refuses it outright: **"blast overlaps the attacker"**. The seat sees a
 * warning, no attack is declared, and the use is not spent — which is what the
 * two-seat journey hit at step 4 (Fighter at (29,24), aim (27,18), receipt
 * local-data/pass69-two-seat/journey-2026-09-11T23-32-15-125Z).
 *
 * The fix carries the aimed anchor on the targeting state and sends that.
 */
import { describe, it } from 'node:test';
import { readFileSync } from 'node:fs';
import { strict as assert } from 'node:assert';
import { closeBlastCells, type Terrain } from '../../packages/shared/src/combat/geometry.js';
import { nearestCloseBlastPlacement } from '../../packages/shared/src/rules/rangeLine.js';

/** Open floor except for the squares named as blocked. */
function terrain(width: number, height: number, solid: Array<{ x: number; y: number }>): Terrain {
  return {
    blocked: new Set(solid.map(c => `${c.x},${c.y}`)),
    difficult: new Set(), hazard: new Set(),
    cover: new Set(), superiorCover: new Set(),
    concealment: new Set(), totalConcealment: new Set(),
    closedDoors: new Set(), doorCells: new Map(), walls: new Set(),
    sightBlockingZones: new Set(), difficultZones: new Set(),
    width, height,
  };
}

/** Exactly what `provingConfirmTemplate` does for a non-areaBurst template. */
function originFromCells(cells: Array<{ x: number; y: number }>): { x: number; y: number } {
  return cells.reduce((best, c) => (c.y < best.y || (c.y === best.y && c.x < best.x) ? c : best), cells[0]);
}

describe('a close blast keeps its aimed anchor through trimming', () => {
  const SIZE = 5;
  const caster = { x: 8, y: 8 };
  const fp = 1;

  // A wall along the blast's far row, so the squares that lose line of effect
  // are the ones AWAY from the caster and the survivors sit nearer to it.
  const wallRow = Array.from({ length: 20 }, (_, x) => ({ x, y: 3 }));
  const t = terrain(20, 20, wallRow);

  it('the anchor the aiming chose is legal, and its raw square never covers the caster', () => {
    const anchor = nearestCloseBlastPlacement(caster.x, caster.y, fp, SIZE, caster.x, caster.y - 6);
    assert.ok(anchor, 'the aiming offers a placement north of the caster');
    const placed = closeBlastCells(t, caster, fp, anchor!, SIZE);
    assert.equal(placed.legal, true, `the aimed anchor is a legal placement: ${placed.reason ?? ''}`);
    assert.ok(placed.cells.length > 0, 'and it covers something');
  });

  it('re-deriving the origin from the TRIMMED cells moves it, and the engine then refuses the blast', () => {
    const anchor = nearestCloseBlastPlacement(caster.x, caster.y, fp, SIZE, caster.x, caster.y - 6)!;
    const painted = closeBlastCells(t, caster, fp, anchor, SIZE);
    assert.equal(painted.legal, true);
    // Something was trimmed — otherwise this scenario proves nothing.
    assert.ok(painted.cells.length < SIZE * SIZE,
      `the wall must trim the blast for this to be the case under test (kept ${painted.cells.length} of ${SIZE * SIZE})`);

    const derived = originFromCells(painted.cells);
    assert.notDeepEqual(derived, { x: anchor.x, y: anchor.y },
      'the top-left of the surviving cells is NOT the anchor once trimming has happened');

    // The engine rebuilds the square from whatever origin it is handed.
    const rebuilt = closeBlastCells(t, caster, fp, derived, SIZE);
    assert.equal(rebuilt.legal, false, 'the displaced origin produces an illegal placement');
    assert.equal(rebuilt.reason, 'blast overlaps the attacker',
      'and the refusal is exactly the one the delve reported');
  });

  it('the shipped code sends the anchor: the state carries it and the confirm path prefers it', () => {
    const targeting = readFileSync(
      new URL('../../packages/client/src/composables/useVttTargeting.ts', import.meta.url), 'utf8');
    assert.match(targeting, /anchor: \{ x: number; y: number \} \| null;/,
      'TargetingState carries the aimed anchor');
    assert.match(targeting, /s\.anchor = \{ x: anchor\.x, y: anchor\.y \};/,
      'the close-blast branch records the placement it aimed at');

    const vtt = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
    assert.match(vtt, /origin = s\.anchor \?\? cells\.reduce\(/,
      'provingConfirmTemplate sends the anchor, falling back to the old derivation for forms that have none');
  });

  it('sending the aimed anchor instead is accepted, and covers the same squares', () => {
    const anchor = nearestCloseBlastPlacement(caster.x, caster.y, fp, SIZE, caster.x, caster.y - 6)!;
    const painted = closeBlastCells(t, caster, fp, anchor, SIZE);
    // This is the contract the fix must hold: the origin the seat sends is the
    // anchor, so the engine's own recomputation reproduces the painted cells.
    const resent = closeBlastCells(t, caster, fp, { x: anchor.x, y: anchor.y }, SIZE);
    assert.equal(resent.legal, true);
    assert.deepEqual(resent.cells, painted.cells,
      'the engine gathers exactly the squares the player was shown');
  });
});
