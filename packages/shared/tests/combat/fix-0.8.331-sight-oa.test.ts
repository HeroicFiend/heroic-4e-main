/**
 * 0.8.331 (lane sight-oa-1003) — a user's delve reports of Oct 2–3 (tracker 5q7iSrscb83CUyYVhOXR, tkcI0L0puFQabJEx7g7t):
 *   #2  "bianxy provoked with a ranged attack from within her cloud of darkness, she should have been invisible/can't
 *        provoke"
 *   #5  a Large creature partly inside a cloud got total concealment
 *   #3  "pathing avoidably provoked an OppAttk from a cyclops slaver (or it thinks it has threatening reach?)"
 *   #14 Harrowing Swarm Captain: no opportunity attack from the target of a bow or crossbow attack
 *   #4  "domination should give the option to move to a destination along a particular path"
 * and the 0.8.330 owed item: hidden as one flag per enemy.
 *
 * RULES
 *   RC p.246, Opportunity Attacks: "You must be able to see the enemy"; leaving a square adjacent to an enemy provokes;
 *     using a ranged or an area power provokes from adjacent enemies. Only a creature with threatening reach threatens
 *     beyond the adjacent squares.
 *   PHB p.273 / RC p.219, Line of Sight: trace a line from a corner of your space "to any part of the target's space".
 *   RC p.220, Obscured squares: a creature in a totally obscured square has total concealment.
 *   Cloud of Darkness (FRPG, drow racial): "The cloud blocks line of sight, squares within it are totally obscured, and
 *     creatures entirely within it are blinded until they exit. You are immune to these effects."
 *   Harrowing Swarm Captain (MP2): "When you are attacking with a bow or a crossbow and you have proficiency with that
 *     weapon, you gain the following two benefits. You do not provoke an opportunity attack from the target of your
 *     attack. …"
 *   Nimble Spellcaster: "When you use an area arcane power, you do not provoke opportunity attacks from the creatures you
 *     target with that power."
 *   RC p.230, Dominated: the dominator chooses the creature's single action (a walk's route is part of that choice).
 *   RC Stealth: hidden from the creatures whose passive Perception the check beat and from which you had cover or
 *     concealment; you stay hidden from a creature until you attack, lose cover or concealment from it, or it notices you.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.331-sight-oa.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, key, mba, monster, pc, rba, runner, type Runner } from './harness.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { buildTerrain } from '../../src/combat/geometry.js';
import { seesCreature } from '../../src/combat/modifiers.js';
import { dominatedRouteLabel } from '../../src/combat/engine/dominated.js';
import type { NoProvokeAttack, WeaponInfo, Zone } from '../../src/combat/types.js';

const CROSSBOW: WeaponInfo = { name: 'Crossbow', dieExpr: '1d8', groups: ['crossbow'], properties: [], ranged: { normal: 15, long: 30 }, twoHanded: true, enhancement: 0 };
const SLING: WeaponInfo = { name: 'Sling', dieExpr: '1d6', groups: ['sling'], properties: [], ranged: { normal: 10, long: 20 }, enhancement: 0 };

/** A Cloud of Darkness the drow made: sight-blocking, totally obscured, its maker exempt. */
function cloud(cells: string[], ownerId = 'drow'): Zone {
  return {
    id: 'zn-cloud', ownerId, label: 'Cloud of Darkness', cells,
    effects: { blocksSight: true, totalConcealment: true, exceptOwner: true },
    duration: { kind: 'untilEndOfOwnerNextTurn', ownerId },
  } as never;
}

function withZone(r: Runner, z: Zone): void {
  r.state = { ...r.state, zones: [...r.state.zones, z] };
}

/** x 4..6, y 3..5 — the drow stands at (6,5), its south-east corner; the guard at (7,5) is outside, next to her. */
const CLOUD_CELLS = [4, 5, 6].flatMap(x => [3, 4, 5].map(y => key(x, y)));

function drowField(): Runner {
  const r = runner(encounter({
    combatants: [
      pc('drow', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6, weapon: SLING, powers: [rba(9, '1d6+3'), mba(8)] }),
      monster('guard', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0 }),
      monster('mark', { pos: { x: 6, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ],
  }));
  r.start();
  return r;
}

describe('#2 — inside her own Cloud of Darkness the drow is seen by nobody, so she provokes nothing', () => {
  it('control: with no cloud, a ranged attack next to the guard provokes', () => {
    const r = drowField();
    r.d20(15, 3);
    const events = r.do({ type: 'Attack', actorId: 'drow', powerId: r.at('drow').powers[0].def.id, targetIds: ['mark'] });
    assert.equal(evs(events, 'OAProvoked').length, 1);
  });

  it('inside the cloud: the guard next to her cannot see her, and the shot provokes nothing (preview agrees)', () => {
    const r = drowField();
    withZone(r, cloud(CLOUD_CELLS));
    const t = buildTerrain(r.state.battlefield, r.state.zones);
    assert.equal(seesCreature(t, r.at('guard'), r.at('drow')), false, 'her square is totally obscured to the guard');
    assert.equal(seesCreature(t, r.at('drow'), r.at('guard')), true, '"You are immune to these effects": she sees out');
    const shot = { type: 'Attack' as const, actorId: 'drow', powerId: r.at('drow').powers[0].def.id, targetIds: ['mark'] };
    assert.deepEqual(r.check(shot).provokes, [], 'the preview names nobody');
    r.d20(15, 3);
    const events = r.do(shot);
    assert.equal(evs(events, 'OAProvoked').length, 0);
  });

  it('walking out past the guard: no opportunity attack for leaving the cloud square, one for leaving the first square it can see her in', () => {
    const r = drowField();
    withZone(r, cloud(CLOUD_CELLS));
    // (6,5) in the cloud → (6,6) outside it, still next to the guard → (6,7), away from it.
    const walk = { type: 'Move' as const, actorId: 'drow', path: [cell(6, 6), cell(6, 7)], mode: 'walk' as const };
    const leg = r.check(walk);
    assert.deepEqual(leg.provokes.map(p => [p.by, p.atStep]), [['guard', 1]], 'provoked leaving (6,6), not (6,5)');
    r.d20(3);
    const events = r.do(walk);
    assert.equal(evs(events, 'OAProvoked').length, 1);
  });
});

describe('#5 — a Large creature half inside a cloud is concealed only where it cannot be seen', () => {
  /** An ogre at (5,4): squares (5,4) (6,4) (5,5) (6,5). The archer shoots from (10,4). */
  function ogreField(cloudCells: string[]): Runner {
    const r = runner(encounter({
      battlefield: arena(14, 10),
      combatants: [
        pc('archer', { pos: { x: 10, y: 4, elev: 0 }, initiativeBonus: 20, weapon: SLING, powers: [rba(9, '1d6+3')] }),
        monster('ogre', { size: 'large', pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 80 }),
      ],
    }));
    r.start();
    withZone(r, cloud(cloudCells, 'nobody'));
    return r;
  }
  const concealmentTerms = (r: Runner): string[] => {
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'archer', powerId: r.at('archer').powers[0].def.id, targetIds: ['ogre'] });
    return evs(events, 'AttackResolved')[0].terms.map(x => x.label).filter(l => /concealment/.test(l));
  };

  it('the cloud covers only its west half: its east squares are in plain view — no concealment from the cloud', () => {
    const r = ogreField([key(4, 3), key(5, 3), key(4, 4), key(5, 4), key(4, 5), key(5, 5), key(4, 6), key(5, 6)]);
    assert.deepEqual(concealmentTerms(r), []);
  });

  it('the cloud covers all four squares: total concealment', () => {
    const r = ogreField([4, 5, 6].flatMap(x => [3, 4, 5, 6].map(y => key(x, y))));
    assert.deepEqual(concealmentTerms(r), ['total concealment']);
  });

  it('its clear half behind a wall the archer cannot see past, the other half in the cloud: still total', () => {
    const r = ogreField([key(5, 4), key(5, 5)]);
    // A pillar line at x = 7..8 hides the ogre's east squares from the archer; its west squares are in the cloud.
    r.state = { ...r.state, battlefield: { ...r.state.battlefield, blocked: [key(7, 3), key(7, 4), key(7, 5), key(7, 6), key(8, 3), key(8, 4), key(8, 5), key(8, 6)] } };
    const t = buildTerrain(r.state.battlefield, r.state.zones);
    assert.equal(seesCreature(t, r.at('archer'), r.at('ogre')), false);
  });
});

// ── #14 Harrowing Swarm Captain ──────────────────────────────────────────

const CAPTAIN = 'When you are attacking with a bow or a crossbow and you have proficiency with that weapon, you gain the following two benefits.\r'
  + 'You do not provoke an opportunity attack from the target of your attack.\r'
  + 'You can use a power associated with this feat as a ranged power instead of a melee power.';
const SCOUT = 'When you are attacking with a bow or a crossbow and you have proficiency with that weapon, you gain the following two benefits.\r'
  + 'You do not provoke an opportunity attack from the target of your attack.\r'
  + 'When you use a power associated with this feat, you can use your bow or crossbow instead of a thrown weapon. If you do so, you use Dexterity instead of Strength for attack rolls and damage rolls.';
const NIMBLE = 'When you use an area arcane power, you do not provoke opportunity attacks from the creatures you target with that power.';

function feat(name: string, text: string): ReturnType<typeof compileFeature> {
  return compileFeature({ id: name, name, kind: 'feat', text, hasBuilderRules: false, level: 11, owner: null } as never,
    { level: 11, abilities: { str: 14, con: 12, dex: 16, int: 10, wis: 10, cha: 16 } } as never);
}

describe('#14 — "You do not provoke an opportunity attack from the target of your attack"', () => {
  it('the Captain and the Scout read the sentence under their bow-or-crossbow head; Nimble Spellcaster under its own', () => {
    for (const [name, text] of [['Harrowing Swarm Captain', CAPTAIN], ['Harrowing Swarm Scout', SCOUT]]) {
      const np = feat(name, text).noProvokeAttacks ?? [];
      assert.equal(np.length, 1, name);
      assert.equal(np[0].fromTargets, true);
      assert.deepEqual(np[0].kinds, ['ranged', 'area']);
      assert.deepEqual(np[0].predicate, { kind: 'weaponGroup', any: ['bow', 'crossbow'] });
    }
    const nimble = feat('Nimble Spellcaster', NIMBLE);
    assert.deepEqual(nimble.noProvokeAttacks, [{ source: 'Nimble Spellcaster', kinds: ['area'], predicate: { kind: 'keyword', any: ['arcane'] }, fromTargets: true }]);
  });

  function warlord(weapon: WeaponInfo, np: NoProvokeAttack[]): Runner {
    const r = runner(encounter({
      combatants: [
        pc('warlord', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 20, className: 'warlord', weapon, powers: [rba(9, '1d8+3'), mba(8)], noProvokeAttacks: np } as never),
        monster('mark', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0 }),
        monster('guard', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    return r;
  }
  const shoot = (r: Runner) => {
    const cmd = { type: 'Attack' as const, actorId: 'warlord', powerId: r.at('warlord').powers[0].def.id, targetIds: ['mark'] };
    const preview = r.check(cmd).provokes.map(p => p.by).sort();
    r.d20(15, 3, 3);
    return { preview, takers: evs(r.do(cmd), 'OAProvoked').map(e => e.byId).sort() };
  };

  it('with a crossbow: the target takes no opportunity attack, the other adjacent enemy does', () => {
    const np = feat('Harrowing Swarm Captain', CAPTAIN).noProvokeAttacks ?? [];
    assert.deepEqual(shoot(warlord(CROSSBOW, np)), { preview: ['guard'], takers: ['guard'] });
  });

  it('with a sling the feat says nothing: both adjacent enemies swing', () => {
    const np = feat('Harrowing Swarm Captain', CAPTAIN).noProvokeAttacks ?? [];
    assert.deepEqual(shoot(warlord(SLING, np)), { preview: ['guard', 'mark'], takers: ['guard', 'mark'] });
  });
});

// ── #3 the cyclops's reach, and the route a drag walks ───────────────────

describe('#3 — a reach-2 monster without Threatening Reach threatens only adjacent squares; a dragged walk takes the quiet route', () => {
  /** A Large spear-wielding cyclops (reach 2) at (5,2)–(6,3); the hero walks east along y = 5, two squares from it. */
  function cyclops(traits: string[] = []): Runner {
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6 }),
        monster('cyclops', { size: 'large', reach: 2, pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 120, passives: { traits } } as never),
      ],
    }));
    r.start();
    return r;
  }
  const walkPast = { type: 'Move' as const, actorId: 'hero', path: [cell(4, 5), cell(5, 5), cell(6, 5), cell(7, 5), cell(8, 5)], mode: 'walk' as const };

  it('RC p.246: with reach 2 and no Threatening Reach, walking through its reach provokes nothing', () => {
    const r = cyclops();
    assert.deepEqual(r.check(walkPast).provokes, []);
    assert.equal(evs(r.do(walkPast), 'OAProvoked').length, 0);
  });

  it('the same cyclops WITH Threatening Reach takes its opportunity attack', () => {
    const r = cyclops(['threateningReach']);
    assert.deepEqual(r.check(walkPast).provokes.map(p => p.by), ['cyclops']);
  });

  /** The hero at (2,5) drags to (6,5); the orc stands at (4,3). The drawn route bends up past it (y = 4), the straight
   *  route along y = 5 is as long and passes no square next to it. */
  function quiet(): Runner {
    const r = runner(encounter({
      combatants: [
        pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6 }),
        monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    return r;
  }
  const drawn = [cell(3, 4), cell(4, 4), cell(5, 4), cell(6, 5)];

  it('a path drawn square by square is walked as drawn, and provokes', () => {
    const r = quiet();
    // The preview names the orc too: the basic attack is judged against the square the hero LEAVES (3,4), not the one it
    // stands in now (it used to refuse every opportunity attack beyond the start square's reach, and named nobody).
    assert.deepEqual(r.check({ type: 'Move', actorId: 'hero', path: drawn, mode: 'walk' }).provokes.map(p => [p.by, p.atStep]), [['orc', 1]]);
    r.d20(3);
    const events = r.do({ type: 'Move', actorId: 'hero', path: drawn, mode: 'walk' });
    assert.equal(evs(events, 'OAProvoked').length, 1);
  });

  it('a drag (autoRoute) to the same square walks the equally short route that provokes nothing', () => {
    const r = quiet();
    const cmd = { type: 'Move' as const, actorId: 'hero', path: drawn, mode: 'walk' as const, autoRoute: true };
    const leg = r.check(cmd);
    assert.equal(leg.legal, true, leg.reasons.join('; '));
    assert.deepEqual(leg.provokes, []);
    assert.equal(leg.cost.squares, 4, 'no longer than the drawn route');
    const events = r.do(cmd);
    assert.equal(evs(events, 'OAProvoked').length, 0);
    assert.deepEqual(r.at('hero').pos, { x: 6, y: 5, elev: 0 });
  });

  it('when every route of that cost provokes, the drag keeps its drawn path', () => {
    const r = quiet();
    // Starting beside the orc at (5,4): every route away leaves a square next to it.
    r.state.combatants.hero.pos = { x: 5, y: 4, elev: 0 };
    const path = [cell(6, 4), cell(7, 4)];
    const cmd = { type: 'Move' as const, actorId: 'hero', path, mode: 'walk' as const, autoRoute: true };
    assert.deepEqual(r.check(cmd).provokes.map(p => p.by), ['orc']);
    r.d20(3);
    const moved = evs(r.do(cmd), 'Moved')[0];
    assert.deepEqual(moved.path, path, 'the drawn path, as drawn');
  });
});

// ── #4 the dominator names the walk's route ──────────────────────────────

describe('#4 — the dominator chooses the route of the dominated creature\'s walk (RC p.230)', () => {
  /** The druid's seat dominates the beast at (6,5); the fighter (the beast's enemy) stands at (8,3). A walk to (10,5)
   *  along y = 5 passes no square beside the fighter; the same-length walk along y = 4 leaves three. */
  function dominated(): Runner {
    const r = runner(encounter({
      battlefield: arena(16, 12),
      combatants: [
        pc('druid', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, controller: 'player:u' }),
        monster('beast', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 60 }),
        pc('fighter', { pos: { x: 8, y: 3, elev: 0 }, initiativeBonus: 5, controller: 'brain' }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'beast', effect: { kind: 'condition', condition: 'dominated', duration: 'saveEnds' }, sourceId: 'druid' });
    r.endTurn();
    return r;
  }
  const windowOf = (r: Runner) => r.state.pendingDecisions.find((d): d is Extract<typeof d, { kind: 'dominatedAction' }> => d.kind === 'dominatedAction')!;

  it('the window lists the routes to a square that provoke different creatures, the quiet one first', () => {
    const r = dominated();
    const w = windowOf(r);
    const entry = w.moveRoutes?.find(x => x.cell.x === 10 && x.cell.y === 5);
    assert.ok(entry, 'routes listed for (10,5)');
    assert.deepEqual(entry!.routes.map(x => x.provokes), [[], ['fighter']]);
    // fix-engine-1003 (review #6): the window carries the provokers, not the label; the route is named by them.
    assert.deepEqual(entry!.routes.map(x => dominatedRouteLabel(x, id => r.at(id).name)), ['Provokes no opportunity attack', 'Past fighter (provokes)']);
  });

  it('the dominator names the provoking route: the beast walks past the fighter, who swings', () => {
    const r = dominated();
    const w = windowOf(r);
    r.d20(15);
    const events = r.do({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'move', cell: cell(10, 5), route: 1 });
    assert.deepEqual(evs(events, 'OAProvoked').map(e => e.byId), ['fighter']);
    assert.deepEqual({ x: r.at('beast').pos.x, y: r.at('beast').pos.y }, { x: 10, y: 5 });
  });

  it('naming no route walks the one that provokes nobody (the default)', () => {
    const r = dominated();
    const w = windowOf(r);
    const events = r.do({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'move', cell: cell(10, 5) });
    assert.equal(evs(events, 'OAProvoked').length, 0);
    assert.deepEqual({ x: r.at('beast').pos.x, y: r.at('beast').pos.y }, { x: 10, y: 5 });
  });

  it('a route index the window does not list is refused, and the window stays open', () => {
    const r = dominated();
    const w = windowOf(r);
    const res = r.tryDo({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'move', cell: cell(10, 5), route: 7 });
    assert.equal(res.legality.legal, false);
    assert.ok(windowOf(r));
  });
});

// ── owed since 0.8.330: hidden, one flag per enemy ───────────────────────

describe('hidden per enemy (RC Stealth) — the check is judged against each enemy, and each one can find the hider', () => {
  /** Total concealment at (3,2) (0.8.340: becoming hidden needs total concealment or superior cover — RC p.152).
   *  Orc A watches from (8,2); orc C stands at (3,8) behind a wall (y = 5, x 1–5). */
  function stealth(): Runner {
    const r = runner(encounter({
      battlefield: arena(12, 12, { totalConcealment: [key(3, 2)], blocked: [1, 2, 3, 4, 5].map(x => key(x, 5)) }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, skills: { Stealth: 10 } as never, speed: 6 }),
        monster('orcA', { name: 'Orc A', pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0, perception: 10 } as never),
        monster('orcC', { name: 'Orc C', pos: { x: 3, y: 8, elev: 0 }, initiativeBonus: 0, perception: 10 } as never),
      ],
    }));
    r.start();
    r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 2)], mode: 'walk' });
    return r;
  }
  const hiddenFromIds = (r: Runner): string[] => r.at('hero').conditions.filter(x => x.kind === 'hidden').map(x => String(x.data?.vsId)).sort();
  const refusedAsHidden = (r: Runner, by: string): boolean => r.check({ type: 'Attack', actorId: by, powerId: r.at(by).powers[0].def.id, targetIds: ['hero'] }).reasons.some(x => /is hidden/.test(x));

  it('a check that beats both passive Perceptions hides it from each, one condition per enemy', () => {
    const r = stealth();
    r.d20(15);
    const events = r.do({ type: 'Hide', actorId: 'hero' });
    assert.equal(evs(events, 'SkillChecked')[0].success, true);
    assert.deepEqual(hiddenFromIds(r), ['orcA', 'orcC']);
    assert.equal(r.at('hero').status.hidden, true);
  });

  it('stepping out of the concealment into Orc A\'s plain view: found by A, still hidden from C behind the wall', () => {
    const r = stealth();
    r.d20(15);
    r.do({ type: 'Hide', actorId: 'hero' });
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(4, 2)], mode: 'walk' });
    assert.equal(evs(events, 'Revealed').length, 0, 'not revealed outright');
    assert.deepEqual(hiddenFromIds(r), ['orcC']);
    assert.equal(r.at('hero').status.hidden, true, 'hidden from at least one living enemy');
    assert.equal(refusedAsHidden(r, 'orcA'), false, 'Orc A may target it');
    assert.equal(refusedAsHidden(r, 'orcC'), true, 'Orc C may not');
  });

  it('a check between the two passive Perceptions hides it only from the one it beat', () => {
    const r = stealth();
    r.state.combatants.orcC.perception = 20;   // passive 30
    r.d20(15);                                  // 25: beats Orc A's 20, not Orc C's 30
    r.do({ type: 'Hide', actorId: 'hero' });
    assert.deepEqual(hiddenFromIds(r), ['orcA']);
    assert.equal(refusedAsHidden(r, 'orcC'), false);
  });

  it('attacking still gives it away to everyone (RC "Don\'t Attack")', () => {
    const r = stealth();
    r.d20(15);
    r.do({ type: 'Hide', actorId: 'hero' });
    r.state.combatants.orcA.pos = { x: 4, y: 2, elev: 0 };
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orcA'] });
    assert.deepEqual(evs(events, 'Revealed').map(e => e.reason), ['attacked']);
    assert.deepEqual(hiddenFromIds(r), []);
    assert.equal(r.at('hero').status.hidden, false);
  });
});
