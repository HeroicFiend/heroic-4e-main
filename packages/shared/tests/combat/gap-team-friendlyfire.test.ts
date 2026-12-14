/**
 * pass69 gap hunt — PART A.4 and A.5: the controller's area powers over a
 * party, and ally-only / self targeting.
 *
 * Printed rules (the retained rows this fixture compiled):
 *  - Burning Hands (Wizard Attack 1, PHB p.157): "Encounter * Arcane,
 *    Evocation, Fire, Implement. Standard Action. Close blast 5. Target: Each
 *    creature in the blast. Attack: Intelligence vs. Reflex. Hit: 2d6 +
 *    Intelligence modifier fire damage. Miss: Half damage." — "each creature"
 *    includes allies (RC p.273: a power hits everything its target line names).
 *  - Arc Lightning (Wizard Attack 1, PHB Heroes of the Fallen Lands):
 *    "Standard Action. Ranged 20. Target: One or two creatures." Two targets
 *    means two different creatures (RC p.272: "you can't target the same
 *    creature twice with a single attack unless the power says otherwise").
 *  - Cloud of Daggers (Wizard Attack 1): "Area 1 square within 10 squares.
 *    Target: Each creature in square." Effect: "The power's area becomes a
 *    zone ... Any creature that enters the zone or starts its turn there takes
 *    force damage equal to your Wisdom modifier."
 *  - Flaming Sphere (Wizard Attack 1, PHB p.159): "Any creature that STARTS
 *    its turn adjacent to the sphere takes 1d4 + Intelligence modifier fire
 *    damage." — starts, not ends; and "any creature", so allies too.
 *  - Divine Glow's "Each ally in the blast" and Healing Word's "You or one
 *    ally in the burst" are the ally-only controls.
 *
 * Run: npx tsx --test packages/shared/tests/combat/gap-team-friendlyfire.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, arena, runner, evs } from './harness.js';
import { hero, pid, heroPower, foeMelee } from './gap-team-party.js';

/** Wizard at (4,7) with the party around it and one foe to the east. */
function board(over: { fighter?: { x: number; y: number }; foe?: { x: number; y: number }; foe2?: { x: number; y: number } } = {}) {
  const combatants = [
    hero('wizard', { pos: { x: 4, y: 7, elev: 0 }, initiativeBonus: 30 }),
    hero('fighter', { pos: { ...(over.fighter ?? { x: 6, y: 8 }), elev: 0 }, initiativeBonus: 25 }),
    hero('cleric', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20 }),
    foeMelee('foe', { pos: { ...(over.foe ?? { x: 8, y: 8 }), elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 }),
  ];
  if (over.foe2) combatants.push(foeMelee('foe2', { pos: { ...over.foe2, elev: 0 }, initiativeBonus: 4, maxHp: 200, hp: 200 }));
  return encounter({ battlefield: arena(20, 16), combatants });
}

describe('gap-team A.4 — the controller over a party', () => {
  it('Burning Hands ("Each creature in the blast") includes the Fighter standing in it', () => {
    const r = runner(board({ fighter: { x: 6, y: 8 } })); r.start();
    const p = r.check({ type: 'Attack', actorId: 'wizard', powerId: pid('wizard', 'Burning Hands'), origin: { x: 5, y: 7 } });
    assert.equal(p.legal, true, `reasons: ${p.reasons.join('; ')}`);
    assert.ok(p.preview?.legalTargets?.includes('fighter'),
      `the ally inside a "each creature" blast is a target; targets were ${JSON.stringify(p.preview?.legalTargets)}`);
    r.d20(20, 20); r.die(6, 5, 5, 5, 5);
    const events = r.do({ type: 'Attack', actorId: 'wizard', powerId: pid('wizard', 'Burning Hands'), origin: { x: 5, y: 7 } });
    const hurt = evs(events, 'DamageApplied').map(d => d.targetId);
    assert.ok(hurt.includes('fighter'), `the Fighter takes the fire; damaged: ${JSON.stringify(hurt)}`);
    assert.ok(hurt.includes('foe'), 'and so does the enemy');
  });

  it('NEGATIVE CONTROL: the Wizard itself is never in its own close blast', () => {
    const r = runner(board({ fighter: { x: 6, y: 8 } })); r.start();
    const p = r.check({ type: 'Attack', actorId: 'wizard', powerId: pid('wizard', 'Burning Hands'), origin: { x: 5, y: 7 } });
    assert.equal(p.preview?.legalTargets?.includes('wizard'), false, 'the origin of a close blast is not in it');
  });

  it('NEGATIVE CONTROL: an ally outside the blast is untouched', () => {
    const r = runner(board({ fighter: { x: 6, y: 8 } })); r.start();
    r.d20(20, 20); r.die(6, 5, 5, 5, 5);
    const events = r.do({ type: 'Attack', actorId: 'wizard', powerId: pid('wizard', 'Burning Hands'), origin: { x: 5, y: 7 } });
    assert.equal(evs(events, 'DamageApplied').some(d => d.targetId === 'cleric'), false, 'the Cleric at (3,3) is nowhere near it');
  });

  it('Arc Lightning resolves ONE attack when the same creature is named twice — no doubled damage', () => {
    const r = runner(board({ foe: { x: 8, y: 7 }, foe2: { x: 9, y: 7 } })); r.start();
    const two = r.check({ type: 'Attack', actorId: 'wizard', powerId: pid('wizard', 'Arc Lightning'), targetIds: ['foe', 'foe2'] });
    assert.equal(two.legal, true, `two distinct creatures is the printed target line; reasons: ${two.reasons.join('; ')}`);
    r.d20(20, 20); r.die(6, 3, 3, 3, 3);
    const events = r.do({ type: 'Attack', actorId: 'wizard', powerId: pid('wizard', 'Arc Lightning'), targetIds: ['foe', 'foe'] });
    // RC p.272: "you can't target the same creature twice with a single attack".
    // The engine collapses the duplicate rather than rolling twice, so the rule
    // holds where it matters — at the damage.
    assert.deepEqual(evs(events, 'AttackResolved').map(a => a.targetId), ['foe'], 'one resolution, not two');
    assert.equal(evs(events, 'DamageApplied').filter(d => d.targetId === 'foe').length, 1, 'one damage packet');
  });

  // NOTED-HONESTLY: `propose` ACCEPTS the duplicate rather than refusing it. The
  // resolution above is right, so no damage is doubled; but a seat that sends
  // ['foe','foe'] is told the command is legal and then silently gets one attack.
  it('NOTED: propose() accepts a duplicated Arc Lightning target instead of refusing it', () => {
    const r = runner(board({ foe: { x: 8, y: 7 }, foe2: { x: 9, y: 7 } })); r.start();
    const same = r.check({ type: 'Attack', actorId: 'wizard', powerId: pid('wizard', 'Arc Lightning'), targetIds: ['foe', 'foe'] });
    assert.equal(same.legal, true, 'observed: the duplicate is accepted');
    assert.deepEqual(same.preview?.perTarget?.map(t => t.targetId), ['foe'],
      'the preview already shows one target, so the seat is not misled about the outcome');
  });

  it('Arc Lightning may name an ALLY as one of its two targets ("creatures", not "enemies")', () => {
    const r = runner(board({ fighter: { x: 6, y: 7 }, foe: { x: 8, y: 7 } })); r.start();
    const p = r.check({ type: 'Attack', actorId: 'wizard', powerId: pid('wizard', 'Arc Lightning'), targetIds: ['foe', 'fighter'] });
    assert.equal(p.legal, true, `"one or two creatures" does not exclude allies; reasons: ${p.reasons.join('; ')}`);
  });

  it('Cloud of Daggers ("Each creature in square") catches an ally sharing the square', () => {
    const r = runner(board({ fighter: { x: 7, y: 7 }, foe: { x: 8, y: 7 } })); r.start();
    const p = r.check({ type: 'Attack', actorId: 'wizard', powerId: pid('wizard', 'Cloud of Daggers'), origin: { x: 7, y: 7 } });
    assert.equal(p.legal, true, `reasons: ${p.reasons.join('; ')}`);
    assert.ok(p.preview?.legalTargets?.includes('fighter'),
      `an ally in the square is a target; got ${JSON.stringify(p.preview?.legalTargets)}`);
  });

  it('Flaming Sphere\'s printed clock is "starts its turn adjacent" — the compiled aura ticks at turn START', () => {
    const sphere = heroPower('wizard', 'Flaming Sphere');
    const conjure = (sphere.before ?? []).find(e => e.kind === 'conjure');
    assert.ok(conjure, 'Flaming Sphere conjures');
    const aura = (conjure as { aura?: { radius: number; effects: Record<string, unknown> } }).aura;
    assert.ok(aura, 'the conjuration carries an aura');
    assert.equal(aura.radius, 1, 'adjacent');
    assert.ok(Array.isArray(aura.effects.onStartTurn) && (aura.effects.onStartTurn as unknown[]).length,
      'the damage is on turn START, matching the printed "starts its turn adjacent"');
    assert.equal(aura.effects.onEndTurn, undefined, 'and not on turn end');
    assert.equal(aura.effects.filter, 'creature', '"any creature" — allies included');
    assert.match(sphere.text?.effect ?? '', /starts its turn adjacent to the sphere/i);
  });

  it('Flaming Sphere burns an ALLY that starts its turn adjacent ("any creature")', () => {
    // Sphere at (8,7): the foe at (9,7) is the printed "one creature adjacent
    // to the flaming sphere"; the Fighter at (7,7) is adjacent on the other side.
    const r = runner(board({ fighter: { x: 7, y: 7 }, foe: { x: 9, y: 7 } })); r.start();
    r.d20(20); r.die(6, 3, 3);
    r.do({ type: 'Attack', actorId: 'wizard', powerId: pid('wizard', 'Flaming Sphere'), origin: { x: 8, y: 7 }, targetIds: ['foe'] });
    const cj = r.state.conjurations[0];
    assert.ok(cj, `the sphere is on the board; state had ${r.state.conjurations.length} conjurations`);
    assert.deepEqual(cj.cells, ['8,7'], 'the sphere stands where the Wizard put it');
    const hpBefore = r.at('fighter').hp;
    r.die(4, 2);
    const turnEvents = r.endTurn();
    assert.equal(r.turn(), 'fighter', 'the Fighter is up');
    const ticks = evs(turnEvents, 'ZoneTicked');
    assert.ok(ticks.some(t => t.combatantId === 'fighter' && t.when === 'start'),
      `the ally is ticked at the START of its turn; ticks were ${JSON.stringify(ticks)}`);
    assert.ok(r.at('fighter').hp < hpBefore,
      `an ally that starts its turn adjacent to the sphere takes the printed damage (hp ${hpBefore} -> ${r.at('fighter').hp})`);
  });

  it('NEGATIVE CONTROL: a creature that is NOT adjacent to the sphere at its turn start takes nothing', () => {
    const r = runner(board({ fighter: { x: 4, y: 12 }, foe: { x: 9, y: 7 } })); r.start();
    r.d20(20); r.die(6, 3, 3);
    r.do({ type: 'Attack', actorId: 'wizard', powerId: pid('wizard', 'Flaming Sphere'), origin: { x: 8, y: 7 }, targetIds: ['foe'] });
    const hpBefore = r.at('fighter').hp;
    r.endTurn();
    assert.equal(r.at('fighter').hp, hpBefore, 'five squares away is not adjacent');
  });
});

describe('gap-team A.5 — ally-only and self targeting', () => {
  it('"You or one ally in the burst": the Cleric may name itself', () => {
    const r = runner(board()); r.start();
    r.untilTurn('cleric');
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'cleric', hp: 5 });
    const p = r.check({ type: 'UsePower', actorId: 'cleric', powerId: pid('cleric', 'Healing Word'), targetIds: ['cleric'] });
    assert.equal(p.legal, true, `"you or one ally" includes you; reasons: ${p.reasons.join('; ')}`);
  });

  it('"One creature" may be an ally — the Rogue\'s Sly Flourish is not enemy-only', () => {
    const sly = heroPower('rogue', 'Sly Flourish');
    assert.equal(sly.targets.filter, 'creature', 'the printed target line is "One creature"');
    const r = runner(encounter({
      battlefield: arena(16, 12),
      combatants: [
        hero('rogue', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30 }),
        hero('fighter', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20 }),
        foeMelee('foe', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 5 }),
      ],
    }));
    r.start();
    const p = r.check({ type: 'Attack', actorId: 'rogue', powerId: pid('rogue', 'Sly Flourish'), targetIds: ['fighter'] });
    assert.equal(p.legal, true, `"one creature" does not exclude an ally; reasons: ${p.reasons.join('; ')}`);
  });

  it('an ally-filtered effect never lands on an enemy: Blessing of Battle\'s resistance goes to the party side only', () => {
    const r = runner(encounter({
      battlefield: arena(16, 12),
      combatants: [
        hero('cleric', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30 }),
        hero('fighter', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 20 }),
        foeMelee('foe', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 }),
      ],
    }));
    r.start();
    r.d20(20); r.die(8, 4);
    const events = r.do({ type: 'Attack', actorId: 'cleric', powerId: pid('cleric', 'Blessing of Battle'), targetIds: ['foe'] });
    const resisted = evs(events, 'ConditionApplied').filter(c => c.kind === 'resist').map(c => c.targetId);
    assert.equal(resisted.includes('foe'), false, `"you or one ally within 5 squares" never reaches the enemy; got ${JSON.stringify(resisted)}`);
    assert.ok(resisted.length > 0, `somebody on the party side gains it; got ${JSON.stringify(resisted)}`);
  });
});
