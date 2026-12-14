/**
 * Rules battery — targeting geometry: reach and range, line of sight and
 * line of effect, area shapes, target counts, cover, concealment and
 * combat advantage (including flanking).
 * Contract: ENGINE-SEMANTICS.md (Line of sight …) + RC p.217–222.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, cell, encounter, ev, evs, key, longbow, monster, pc, power, runner,
  type Runner,
} from './harness.js';
import type { ConditionKind } from '../../src/combat/index.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

const reachPower = (reach: number) => power({
  id: `pw-reach${reach}`, name: `Reach ${reach} Strike`, keywords: ['weapon'],
  area: { kind: 'melee', reach }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
});

const rangedPower = (range: number, long?: number) => power({
  id: long ? 'pw-longshot' : 'pw-shortshot', name: long ? 'Long Shot' : 'Short Shot', keywords: ['weapon'],
  area: long ? { kind: 'ranged', range, long } : { kind: 'ranged', range },
  targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 8, kind: 'ranged', weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
});

const burstPower = (id: string, size: number, within: number, filter: 'enemy' | 'creature' = 'enemy') => power({
  id, name: 'Firestorm', keywords: ['implement', 'fire'],
  area: { kind: 'areaBurst', size, within }, targets: { count: 'each', filter },
  attack: { vs: 'ref', bonus: 6, kind: 'area', implement: true },
  hit: [{ kind: 'damage', damage: { dice: '1d6', type: ['fire'] } }],
});

describe('Reach and range (RC p.217)', () => {
  it('a melee reach 1 power cannot hit a target two squares away', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /reach|range/i);
  });

  it('a melee reach 2 power hits a target two squares away', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [reachPower(2)] }),
      monster('orc', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-reach2', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').targetId, 'orc');
  });

  it('a ranged power reaches exactly its normal range', () => {
    // GIVEN — range 5, target five squares away
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [rangedPower(5)] }),
      monster('orc', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shortshot', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
  });

  it('a ranged power without a long range cannot reach one square further', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [rangedPower(5)] }),
      monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-shortshot', targetIds: ['orc'] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /range/i);
  });

  it('long range is legal at −2 to the attack roll (RC p.219)', () => {
    // GIVEN — range 5 / long 10, target six squares away
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [rangedPower(5, 10)] }),
      monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-longshot', targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.terms.some(t => /long range/i.test(t.label) && t.value === -2), true);
  });
});

describe('Line of sight and line of effect (RC p.218)', () => {
  it('a solid wall between attacker and target blocks a ranged attack', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: arena(12, 12, { blocked: [key(5, 1), key(5, 2), key(5, 3), key(5, 4)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [rangedPower(10, 20)] }),
        monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const preview = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-longshot', targetIds: ['orc'] });
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-longshot', targetIds: ['orc'] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /line of sight|sight|see/i);
    assert.equal((preview.preview?.legalTargets ?? []).includes('orc'), false);
  });

  it('a closed door blocks line of sight', () => {
    // GIVEN — the only gap in the wall is a closed door
    const r = runner(encounter({
      battlefield: arena(12, 12, {
        blocked: [key(5, 1), key(5, 3), key(5, 4)],
        doors: [{ id: 'door-b', cells: [{ x: 5, y: 2 }], state: 'closed' }],
      }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [rangedPower(10, 20)] }),
        monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-longshot', targetIds: ['orc'] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /sight|see|door/i);
  });

  it('an opened door restores line of sight', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: arena(12, 12, {
        blocked: [key(5, 1), key(5, 3), key(5, 4)],
        doors: [{ id: 'door-c', cells: [{ x: 5, y: 2 }], state: 'closed' }],
      }),
      combatants: [
        pc('hero', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 10, powers: [rangedPower(10, 20)] }),
        monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    r.do({ type: 'OpenDoor', actorId: 'hero', doorId: 'door-c' });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-longshot', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').targetId, 'orc');
  });

  it('a burst covers only the cells with line of effect from its origin', () => {
    // GIVEN — a wall at x = 6, the burst centred on the near side
    const r = runner(encounter({
      battlefield: arena(12, 12, { blocked: [key(6, 4), key(6, 5), key(6, 6)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [burstPower('pw-burst2', 2, 10, 'creature')] }),
        monster('near', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 5 }),
        monster('behind', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-burst2', origin: cell(5, 5) });
    // THEN
    const declared = ev(events, 'AttackDeclared');
    const cells = declared.areaCells ?? [];
    assert.equal(cells.some(c => c.x === 7 && c.y === 5), false, 'cells behind the wall have no line of effect');
    assert.equal(cells.some(c => c.x === 6 && c.y === 5), false, 'the wall itself is not in the area');
    assert.equal(evs(events, 'AttackResolved').some(a => a.targetId === 'behind'), false);
    assert.equal(evs(events, 'AttackResolved').some(a => a.targetId === 'near'), true);
  });
});

describe('Area shapes (RC p.216)', () => {
  it('a close burst 1 excludes the attacker own square', () => {
    // GIVEN
    const burst = power({
      id: 'pw-cb1', name: 'Thunder Ring', keywords: ['implement'],
      area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'fort', bonus: 6, kind: 'close', implement: true },
      hit: [{ kind: 'damage', damage: { dice: '1d6', type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 10, powers: [burst] }),
      monster('orc', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-cb1' });
    // THEN
    const cells = ev(events, 'AttackDeclared').areaCells ?? [];
    assert.equal(cells.length, 8);
    assert.equal(cells.some(c => c.x === 4 && c.y === 4), false);
  });

  it('a close blast 3 is a 3x3 square anchored adjacent to the attacker', () => {
    // GIVEN
    const blast = power({
      id: 'pw-blast3', name: 'Dragon Breath', keywords: ['implement', 'fire'],
      area: { kind: 'closeBlast', size: 3 }, targets: { count: 'each', filter: 'creature' },
      attack: { vs: 'ref', bonus: 6, kind: 'close', implement: true },
      hit: [{ kind: 'damage', damage: { dice: '1d6', type: ['fire'] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 4, elev: 0 }, initiativeBonus: 10, powers: [blast] }),
      monster('orc', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN — origin is the blast's top-left cell, adjacent to the hero
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-blast3', origin: cell(3, 3) });
    // THEN
    const cells = ev(events, 'AttackDeclared').areaCells ?? [];
    assert.equal(cells.length, 9);
    assert.equal(cells.some(c => c.x === 2 && c.y === 4), false, 'never includes the attacker');
    assert.equal(cells.some(c => c.x === 3 && c.y === 3), true);
    assert.equal(cells.some(c => c.x === 5 && c.y === 5), true);
  });

  it('an area burst origin beyond its within range is illegal', () => {
    // GIVEN — burst 1 within 5
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [burstPower('pw-b15', 1, 5)] }),
      monster('orc', { pos: { x: 9, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-b15', origin: cell(9, 2) });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /range|within/i);
  });

  it('an area burst origin needs line of sight from the attacker', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: arena(12, 12, { blocked: [key(5, 1), key(5, 2), key(5, 3), key(5, 4)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [burstPower('pw-b110', 1, 10)] }),
        monster('orc', { pos: { x: 8, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-b110', origin: cell(8, 2) });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /sight|see/i);
  });
});

describe('Target counts (RC p.216)', () => {
  it('a two-target power accepts two targets', () => {
    // GIVEN
    const twin = power({
      id: 'pw-twin', name: 'Twin Strike', keywords: ['weapon'],
      area: { kind: 'ranged', range: 10 }, targets: { count: 'two', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 8, kind: 'ranged', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 4, type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [twin] }),
      monster('a', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('b', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 4 }),
      monster('c', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-twin', targetIds: ['a', 'b'] });
    // THEN
    assert.equal(evs(events, 'AttackResolved').length, 2);
  });

  it('a two-target power rejects three targets', () => {
    // GIVEN
    const twin = power({
      id: 'pw-twin2', name: 'Twin Strike', keywords: ['weapon'],
      area: { kind: 'ranged', range: 10 }, targets: { count: 'two', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 8, kind: 'ranged', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 4, type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [twin] }),
      monster('a', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('b', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 4 }),
      monster('c', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-twin2', targetIds: ['a', 'b', 'c'] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /target/i);
  });

  it('a one-target power rejects two targets', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('a', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 5 }),
      monster('b', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['a', 'b'] });
    // THEN
    assert.equal(res.legality.legal, false);
  });

  it('each enemy in a burst is targeted automatically and allies are spared', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 6, elev: 0 }, initiativeBonus: 10, powers: [burstPower('pw-eachenemy', 1, 10, 'enemy')] }),
      pc('ally', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 8 }),
      monster('a', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5 }),
      monster('b', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-eachenemy', origin: cell(6, 5) });
    // THEN
    const hit = evs(events, 'AttackResolved').map(a => a.targetId).sort();
    assert.deepEqual(hit, ['a', 'b']);
  });

  it('each creature in a burst catches allies too', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 6, elev: 0 }, initiativeBonus: 10, powers: [burstPower('pw-eachcreature', 1, 10, 'creature')] }),
      pc('ally', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 8 }),
      monster('a', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-eachcreature', origin: cell(5, 5) });
    // THEN
    const hit = evs(events, 'AttackResolved').map(a => a.targetId).sort();
    assert.deepEqual(hit, ['a', 'ally']);
  });

  it('attacksPerTarget rolls the attack twice against one target', () => {
    // GIVEN
    const double = power({
      id: 'pw-double', name: 'Double Cut', keywords: ['weapon'],
      area: { kind: 'melee', reach: 1, weapon: true },
      targets: { count: 'one', filter: 'enemy', attacksPerTarget: 2 },
      attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 4, type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [double] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(15, 16);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-double', targetIds: ['orc'] });
    // THEN
    const resolved = evs(events, 'AttackResolved');
    assert.equal(resolved.length, 2);
    assert.deepEqual(resolved.map(x => x.natural), [15, 16]);
  });

  it('a hidden enemy is not a legal target', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [rangedPower(10, 20)] }),
      monster('lurker', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, hidden: true }),
    ] }));
    r.start();
    // WHEN
    const preview = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-longshot', targetIds: ['lurker'] });
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-longshot', targetIds: ['lurker'] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.equal((preview.preview?.legalTargets ?? []).includes('lurker'), false);
  });
});

describe('Cover (RC p.219)', () => {
  it('a target in a cover square takes −2 off the attack', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: arena(12, 12, { cover: [key(6, 2)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [rangedPower(10, 20)] }),
        monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-longshot', targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.terms.some(t => /cover/i.test(t.label) && t.value === -2), true);
  });

  it('a target in a superior cover square takes −5 off the attack', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: arena(12, 12, { superiorCover: [key(6, 2)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [rangedPower(10, 20)] }),
        monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-longshot', targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.terms.some(t => /cover/i.test(t.label) && t.value === -5), true);
    assert.equal(r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-longshot', targetIds: ['orc'] }).preview?.perTarget?.[0].cover, 'superior');
  });

  it('a wall that blocks some corner lines gives geometric cover', () => {
    // GIVEN — a stub wall at x = 5 (y 6..8); the centre line to the target
    // is clear, but one of the four corner lines clips the wall (−2).
    const r = runner(encounter({
      battlefield: arena(12, 12, { blocked: [key(5, 6), key(5, 7), key(5, 8)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 8, elev: 0 }, initiativeBonus: 10, powers: [rangedPower(15, 20)] }),
        monster('orc', { pos: { x: 9, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    const preview = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-longshot', targetIds: ['orc'] });
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-longshot', targetIds: ['orc'] });
    // THEN
    assert.equal(preview.preview?.perTarget?.[0].cover, 'cover');
    assert.equal(ev(events, 'AttackResolved').terms.some(t => /cover/i.test(t.label) && t.value === -2), true);
  });

  it('an adjacent melee target gets no cover from its own square', () => {
    // GIVEN — the target stands in a painted cover cell, but melee is adjacent
    const r = runner(encounter({
      battlefield: arena(12, 12, { cover: [key(3, 2)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.terms.some(t => /cover/i.test(t.label)), false);
  });
});

describe('Concealment (RC p.220)', () => {
  it('a target in a concealment square takes −2 off the attack', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: arena(12, 12, { concealment: [key(6, 2)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [rangedPower(10, 20)] }),
        monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-longshot', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').terms.some(t => /conceal/i.test(t.label) && t.value === -2), true);
  });

  it('total concealment takes −5 off the attack', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: arena(12, 12, { totalConcealment: [key(6, 2)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [rangedPower(10, 20)] }),
        monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-longshot', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').terms.some(t => /conceal/i.test(t.label) && t.value === -5), true);
  });

  it('close and area attacks ignore concealment', () => {
    // GIVEN
    const r = runner(encounter({
      battlefield: arena(12, 12, { concealment: [key(6, 2)] }),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [burstPower('pw-bconceal', 1, 10)] }),
        monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-bconceal', origin: cell(6, 2) });
    // THEN
    assert.equal(ev(events, 'AttackResolved').terms.some(t => /conceal/i.test(t.label)), false);
  });

  it('a blinded attacker takes −5 on every attack (RC p.229)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'blinded', duration: 'encounter' } });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').terms.some(t => t.value === -5), true);
  });

  it('an invisible target imposes −5 on the attacker', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'invisible', duration: 'encounter' } });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').terms.some(t => t.value === -5), true);
  });

  it('an invisible attacker has combat advantage (RC p.220)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'invisible', duration: 'encounter' } });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, true);
  });
});

describe('Flanking (RC p.218)', () => {
  it('two melee allies on opposite orthogonal sides flank', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      pc('ally', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 8 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const preview = r.check({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.ca, true);
    assert.equal(res.terms.some(t => /combat advantage/i.test(t.label) && t.value === 2), true);
    assert.equal((preview.preview?.perTarget?.[0].caReasons ?? []).some(x => /flank/i.test(x)), true);
  });

  it('two melee allies on opposite diagonal corners flank', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      pc('ally', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 8 }),
      monster('orc', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, true);
  });

  it('allies that are not on opposite sides do not flank', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      pc('ally', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 8 }),
      monster('orc', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, false);
  });

  it('a dazed ally cannot flank (RC p.229)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      pc('ally', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 8 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', effect: { kind: 'condition', condition: 'dazed', duration: 'encounter' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, false);
  });

  it('an ally that cannot make a melee attack does not flank', () => {
    // GIVEN — the ally carries only a bow
    const bow = power({
      id: 'pw-onlybow', name: 'Bow Shot', keywords: ['weapon'], basic: 'ranged',
      area: { kind: 'ranged', range: 20, long: 40, weapon: true }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 8, kind: 'ranged', weapon: true },
      hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'dex', type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      pc('ally', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 8, powers: [bow], weapon: longbow }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, false);
  });

  it('an ally that is not adjacent to the target does not flank', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      pc('ally', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 8 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, false);
  });

  it('a large target is flanked from opposite sides of its footprint', () => {
    // GIVEN — the ogre occupies (4,4)…(5,5)
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 10 }),
      pc('ally', { pos: { x: 6, y: 4, elev: 0 }, initiativeBonus: 8 }),
      monster('ogre', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 0, size: 'large' }),
    ] }));
    r.start();
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['ogre'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, true);
  });
});

describe('Combat advantage from target conditions (RC p.218)', () => {
  for (const kind of ['dazed', 'stunned', 'helpless', 'restrained', 'surprised', 'unconscious', 'grantingAdvantage', 'running'] as ConditionKind[]) {
    it(`a ${kind} target grants combat advantage`, () => {
      // GIVEN
      const r = runner(encounter({ combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
      ] }));
      r.start();
      r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: kind, duration: 'encounter' } });
      // WHEN
      r.d20(10);
      const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
      // THEN
      const res = ev(events, 'AttackResolved');
      assert.equal(res.ca, true);
      assert.equal(res.terms.some(t => /combat advantage/i.test(t.label) && t.value === 2), true);
    });
  }

  it('a prone target grants combat advantage to melee attacks (RC p.232)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'knockProne' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: pid(r, 'hero'), targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.ca, true);
    assert.equal(res.terms.some(t => /combat advantage/i.test(t.label) && t.value === 2), true);
  });

  it('a prone target grants no combat advantage to a distant ranged attack', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [rangedPower(10, 20)] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'knockProne' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-longshot', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').ca, false);
  });

  it('a prone target gains +2 defence against a non-adjacent ranged attack (RC p.232)', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [rangedPower(10, 20)] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'knockProne' } });
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-longshot', targetIds: ['orc'] });
    // THEN
    const res = ev(events, 'AttackResolved');
    assert.equal(res.defenseTerms.some(t => /prone/i.test(t.label) && t.value === 2), true);
    assert.equal(res.defenseValue, 19);
  });
});
