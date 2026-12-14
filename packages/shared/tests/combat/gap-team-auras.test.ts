/**
 * pass69 gap hunt — PART A.9: auras and zones across a party.
 *
 * Printed rules:
 *  - Aura (RC p.??): an aura affects the creatures its text names, on the
 *    timing its text names. "Aura 1; any enemy that starts its turn in the
 *    aura takes 5 fire damage" touches enemies only, at turn start, once.
 *  - Gnome Arcanist (Monster Manual, level 3 controller — the retained
 *    statblock in this battery's fixtures): "Aura of Illusion (Illusion)
 *    aura 5; the gnome arcanist and all allies in the aura gain concealment."
 *    An ALLY-filtered aura: the party standing in it gains nothing.
 *  - Cloud of Daggers (Wizard Attack 1): "Any creature that enters the zone or
 *    starts its turn there takes force damage equal to your Wisdom modifier
 *    (minimum 1). A creature can take this damage only once per turn." — "any
 *    creature", so the party's own zone bites the party.
 *
 * Run: npx tsx --test packages/shared/tests/combat/gap-team-auras.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, arena, runner, evs } from './harness.js';
import { hero, pid, foeAura, foeMelee, gnomeArcanist } from './gap-team-party.js';

describe('gap-team A.9 — an enemy aura over the party', () => {
  /** Aura monster at (8,6) with aura 1. Fighter inside at (7,6); its own ally
   *  inside at (9,6); the Cleric well outside. */
  function auraBoard() {
    return encounter({
      battlefield: arena(18, 14),
      combatants: [
        hero('fighter', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 40 }),
        hero('cleric', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30 }),
        hero('rogue', { pos: { x: 7, y: 7, elev: 0 }, initiativeBonus: 25 }),
        foeAura('harrier', { pos: { x: 8, y: 6, elev: 0 }, initiativeBonus: 10, maxHp: 200, hp: 200 }),
        foeMelee('ally-of-the-aura', { pos: { x: 9, y: 6, elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 }),
      ],
    });
  }

  it('every hero inside the aura is ticked at the START of its own turn', () => {
    const r = runner(auraBoard()); r.start();
    const fighterHp = r.at('fighter').hp;
    const startEvents = r.log;
    assert.ok(evs(startEvents, 'AuraTicked').some(a => a.combatantId === 'fighter' && a.when === 'start'),
      `the Fighter starts the fight inside and is ticked at its turn start; saw ${JSON.stringify(evs(startEvents, 'AuraTicked'))}`);
    assert.ok(r.at('fighter').hp < fighterHp + 1, 'and it takes the printed damage');
    const rogueHpBefore = r.at('rogue').hp;
    r.endTurn(); // cleric
    r.endTurn(); // rogue's turn starts
    assert.equal(r.turn(), 'rogue');
    assert.ok(r.at('rogue').hp < rogueHpBefore, `the second hero inside is ticked on its own turn (hp ${rogueHpBefore} -> ${r.at('rogue').hp})`);
  });

  it('a hero OUTSIDE the aura is untouched', () => {
    const r = runner(auraBoard()); r.start();
    const clericHp = r.at('cleric').hp;
    r.endTurn();
    assert.equal(r.turn(), 'cleric');
    assert.equal(r.at('cleric').hp, clericHp, 'six squares away is not in an aura 1');
  });

  it('the aura is once per turn, not once per event', () => {
    const r = runner(auraBoard()); r.start();
    const ticks = evs(r.log, 'AuraTicked').filter(a => a.combatantId === 'fighter');
    assert.equal(ticks.length, 1, `one tick for the Fighter's turn start; saw ${JSON.stringify(ticks)}`);
  });

  it('the aura does NOT burn the monster\'s own ally standing in it (filter: enemy)', () => {
    const r = runner(auraBoard()); r.start();
    const allyHp = r.at('ally-of-the-aura').hp;
    r.untilTurn('ally-of-the-aura');
    assert.equal(r.at('ally-of-the-aura').hp, allyHp, 'an "any enemy" aura passes its own side by');
    assert.equal(evs(r.log, 'AuraTicked').some(a => a.combatantId === 'ally-of-the-aura'), false);
  });

  it('walking out of the aura stops the ticks', () => {
    const r = runner(auraBoard()); r.start();
    const hpAfterFirst = r.at('fighter').hp;
    r.do({ type: 'Move', actorId: 'fighter', path: [{ x: 6, y: 6 }, { x: 5, y: 6 }, { x: 4, y: 6 }], mode: 'walk' });
    r.endTurn();
    r.untilTurn('fighter');
    assert.equal(r.at('fighter').hp, hpAfterFirst, 'out of the aura, no second tick');
  });

  it('the retained Gnome Arcanist\'s ally-filtered aura gives the PARTY nothing', () => {
    const r = runner(encounter({
      battlefield: arena(18, 14),
      combatants: [
        hero('fighter', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 40 }),
        gnomeArcanist('gnome', { x: 8, y: 6 }),
      ],
    }));
    r.start();
    const aura = r.at('gnome').passives.auras[0];
    assert.ok(aura, `the compiled statblock carries an aura; passives were ${JSON.stringify(r.at('gnome').passives.auras)}`);
    assert.equal(aura.label, 'Aura of Illusion');
    assert.equal(aura.radius, 5);
    assert.equal(aura.effects.filter, 'ally', 'the printed text says "the gnome arcanist and all allies"');
    assert.equal(aura.effects.concealment, true);
    const hpBefore = r.at('fighter').hp;
    r.endTurn(); r.untilTurn('fighter');
    assert.equal(r.at('fighter').hp, hpBefore, 'an ally-filtered aura does nothing to the party');
    assert.equal(evs(r.log, 'AuraTicked').some(a => a.combatantId === 'fighter'), false,
      'and it never ticks on a hero');
  });
});

describe('gap-team A.9 — the party\'s own zone over the party', () => {
  function zoneBoard() {
    return encounter({
      battlefield: arena(18, 14),
      combatants: [
        hero('wizard', { pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 40 }),
        hero('fighter', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 30 }),
        foeMelee('foe', { pos: { x: 9, y: 6, elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 }),
      ],
    });
  }

  it('Cloud of Daggers ("any creature that enters the zone") bites an ALLY that walks in', () => {
    const r = runner(zoneBoard()); r.start();
    r.d20(2);
    r.do({ type: 'Attack', actorId: 'wizard', powerId: pid('wizard', 'Cloud of Daggers'), origin: { x: 8, y: 6 } });
    const zone = r.state.zones[0];
    assert.ok(zone, `the zone is on the board; state had ${JSON.stringify(r.state.zones)}`);
    r.endTurn();
    assert.equal(r.turn(), 'fighter');
    const hpBefore = r.at('fighter').hp;
    const events = r.do({ type: 'Move', actorId: 'fighter', path: [{ x: 7, y: 6 }, { x: 8, y: 6 }], mode: 'walk' });
    assert.ok(evs(events, 'ZoneTicked').some(z => z.combatantId === 'fighter' && z.when === 'enter'),
      `the ally entering its own party's zone is ticked; saw ${JSON.stringify(evs(events, 'ZoneTicked'))}`);
    assert.ok(r.at('fighter').hp < hpBefore, `and takes the damage (hp ${hpBefore} -> ${r.at('fighter').hp})`);
  });

  it('a creature takes the zone damage only ONCE per turn (the printed limit)', () => {
    const r = runner(zoneBoard()); r.start();
    r.d20(2);
    r.do({ type: 'Attack', actorId: 'wizard', powerId: pid('wizard', 'Cloud of Daggers'), origin: { x: 8, y: 6 } });
    r.endTurn();
    const hpBefore = r.at('fighter').hp;
    // In and out and back in, inside one turn.
    r.do({ type: 'Move', actorId: 'fighter', path: [{ x: 7, y: 6 }, { x: 8, y: 6 }, { x: 7, y: 6 }, { x: 8, y: 6 }], mode: 'walk' });
    const lost = hpBefore - r.at('fighter').hp;
    const ticks = evs(r.log, 'ZoneTicked').filter(z => z.combatantId === 'fighter');
    assert.equal(ticks.length, 1, `one tick per turn, whatever the footwork; saw ${JSON.stringify(ticks)}`);
    assert.ok(lost > 0 && lost <= 4, `and one packet of damage, not two (lost ${lost})`);
  });

  it('NEGATIVE CONTROL: a hero that never enters the zone takes nothing', () => {
    const r = runner(zoneBoard()); r.start();
    r.d20(2);
    r.do({ type: 'Attack', actorId: 'wizard', powerId: pid('wizard', 'Cloud of Daggers'), origin: { x: 8, y: 6 } });
    const hpBefore = r.at('wizard').hp;
    r.endTurn(); r.untilTurn('wizard');
    assert.equal(r.at('wizard').hp, hpBefore, 'the Wizard stayed at (4,6)');
  });
});
