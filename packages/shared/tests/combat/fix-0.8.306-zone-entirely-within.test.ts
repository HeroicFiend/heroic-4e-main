/**
 * 0.8.306 — "entirely within" a zone, for creatures larger than Medium.
 *
 * Cloud of Darkness (FRPG p.140, the drow racial): "The cloud blocks line of sight for all creatures except
 * you. Any creature entirely within the cloud (except you) is blinded until it exits." The engine's occupancy
 * test was any-cell-inside, so a Large creature with ONE square in the cloud was blinded by a card that says
 * it is not. `ZoneEffects.occupancy` ('any' by default, 'entire' when the card prints the word) is read once
 * by `parseZoneText` and judged by `insideZone`, which every zone rule now asks.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.306-zone-entirely-within.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, has, monster, pc, power, runner } from './harness.js';
import { parseZoneText } from '../../src/combat/effectText.js';
import type { PowerDef, ZoneEffects } from '../../src/combat/index.js';

/** A 3×3 zone at the origin the caster names, blinding whoever the occupancy rule puts inside. */
function cloud(id: string, occupancy: ZoneEffects['occupancy']): PowerDef {
  return power({
    id, name: 'Cloud of Darkness', usage: { kind: 'encounter' }, keywords: ['zone'],
    area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 0 },
    effect: [{
      kind: 'zone', label: 'Cloud of Darkness', shape: { kind: 'areaBurst', size: 1, within: 10 }, duration: 'encounter',
      effects: {
        filter: 'creature',
        ...(occupancy ? { occupancy } : {}),
        whileInside: [{ kind: 'condition', condition: 'blinded', duration: 'encounter' }],
      },
    }],
  });
}

describe('0.8.306 — the printed "entirely within" reaches the compiled zone', () => {
  it("Cloud of Darkness's own sentence compiles to occupancy 'entire'", () => {
    const z = parseZoneText('The cloud blocks line of sight for all creatures except you. Any creature entirely within the cloud is blinded until it exits. You are immune to these effects.');
    assert.equal(z.effects.occupancy, 'entire');
    assert.ok((z.effects.whileInside ?? []).some(e => e.kind === 'condition' && e.condition === 'blinded'), JSON.stringify(z.effects));
  });

  it('a zone that does not print the word keeps the any-cell reading', () => {
    const z = parseZoneText('Any creature within the zone is slowed while it remains in the zone.');
    assert.equal(z.effects.occupancy, undefined);
  });

  it('a placement clause elsewhere is not mistaken for it', () => {
    // "the burst must be entirely within 10 squares of you" is a rule about where the area may be put; it is
    // not the creature's footprint, and it never reaches the zone body anyway.
    const z = parseZoneText('The burst must be entirely within 10 squares of you. Any creature in the zone takes 5 fire damage at the start of its turn.');
    assert.equal(z.effects.occupancy, undefined);
  });
});

describe('0.8.306 — an "entire" zone counts the whole footprint', () => {
  /** The cloud lands on (6,5); with burst 1 that is the square block (5,4)–(7,6). */
  const build = (occupancy: ZoneEffects['occupancy'], ogrePos: { x: number; y: number }, size: 'medium' | 'large') =>
    runner(encounter({ combatants: [
      pc('hero', { pos: { x: 1, y: 1, elev: 0 }, initiativeBonus: 10, powers: [cloud('pw-cloud', occupancy)] }),
      monster('ogre', { pos: { ...ogrePos, elev: 0 }, initiativeBonus: 0, size, maxHp: 90 }),
    ] }));

  it('a Large creature with one square in the cloud is not blinded', () => {
    // GIVEN a Large ogre at (7,6): its 2×2 footprint is (7,6),(8,6),(7,7),(8,7) — only (7,6) is cloud.
    const r = build('entire', { x: 7, y: 6 }, 'large');
    r.start();
    // WHEN
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-cloud', origin: cell(6, 5) });
    // THEN
    assert.equal(has(r.at('ogre'), 'blinded'), false, 'straddling the edge is not "entirely within"');
  });

  it('the same Large creature fully inside it is blinded', () => {
    // A burst 1 is 3×3; a 2×2 footprint at (5,4) is (5,4),(6,4),(5,5),(6,5) — all cloud.
    const r = build('entire', { x: 5, y: 4 }, 'large');
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-cloud', origin: cell(6, 5) });
    assert.equal(has(r.at('ogre'), 'blinded'), true);
  });

  it('a Medium creature is unchanged — one square answers both readings', () => {
    const r = build('entire', { x: 7, y: 6 }, 'medium');
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-cloud', origin: cell(6, 5) });
    assert.equal(has(r.at('ogre'), 'blinded'), true);
  });

  it("an 'any' zone is untouched: the same Large creature straddling the edge is blinded", () => {
    const r = build(undefined, { x: 7, y: 6 }, 'large');
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-cloud', origin: cell(6, 5) });
    assert.equal(has(r.at('ogre'), 'blinded'), true, 'the default reading is what every other card has');
  });

  it('the clock still ends when the creature leaves an "entire" zone', () => {
    const r = build('entire', { x: 5, y: 4 }, 'large');
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-cloud', origin: cell(6, 5) });
    assert.equal(has(r.at('ogre'), 'blinded'), true);
    r.endTurn();
    // Walking east until part of the 2×2 body is outside the 3×3 cloud — no longer entirely within.
    r.do({ type: 'Move', actorId: 'ogre', path: [cell(6, 4), cell(7, 4)], mode: 'walk' });
    assert.equal(has(r.at('ogre'), 'blinded'), false);
  });
});
