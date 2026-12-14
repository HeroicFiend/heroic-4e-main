/**
 * 0.8.318 (round 3) — height, past lane E2's first model.
 *
 *  - A zone reaches as far up and down as the area that made it (`Zone.band`): an area burst 1 on the ground reaches 1
 *    square up, so a creature flying 3 squares over it is not in it (no tick, no whileInside, no concealment state).
 *  - A painted cover square is a ground-level obstacle: it shelters a creature standing in it, not one in the air above.
 *    Walls and closed doors still block at every height — the maps carry no wall heights (documented, not modelled).
 *  - A flier that cannot hover must keep moving (RC p.208, Flying): aloft at the end of its turn having moved fewer than
 *    2 squares, it falls. A climb or a dive counts.
 *  - A potion comes out of the belt into a hand. With a second weapon or a heavy shield no hand is free: the draw is
 *    allowed and the log says so (the delve has no stow or drop command to free one).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.318-height.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, key, mba, monster, pc, power, rba, runner, longsword, dagger } from './harness.js';
import type { Command, PowerDef, ZoneEffects } from '../../src/combat/types.js';

function zonePower(id: string, effects: ZoneEffects): PowerDef {
  return power({
    id, name: 'Flame Field', usage: { kind: 'daily' }, keywords: ['zone', 'fire'],
    area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'enemy' },
    effect: [{ kind: 'zone', label: 'Flame Field', shape: { kind: 'areaBurst', size: 1, within: 10 }, duration: 'encounter', effects }],
  });
}

describe('0.8.318 (round 3) — a zone reaches as far up as its area', () => {
  it('a burst 1 zone on the ground: the flier 3 squares over it takes no tick; the one on the ground does', () => {
    const fire: ZoneEffects = { onStartTurn: [{ kind: 'damage', damage: { flat: 5, type: ['fire'] } }], filter: 'creature' };
    const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
      pc('mage', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [zonePower('pw-field', fire)] }),
      pc('bird', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 50, speeds: { fly: 6 }, powers: [mba(5)] }),
      pc('walker', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 50, powers: [mba(5)] }),
      monster('orc', { pos: { x: 11, y: 11, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    const made = r.do({ type: 'UsePower', actorId: 'mage', powerId: 'pw-field', origin: cell(6, 5) } as Command);
    assert.deepEqual(r.state.zones[0].band, { low: -1, high: 1 }, 'the burst reaches a square up and a square down');
    assert.ok(evs(made, 'ZoneCreated')[0].cells.includes(key(6, 5)));
    r.endTurn();
    assert.equal(r.turn(), 'bird');
    const hpBird = r.at('bird').hp;
    // The bird climbs 3 squares (that is its moving for the turn) and ends its turn up there.
    r.d20(1);
    r.do({ type: 'ChangeAltitude', actorId: 'bird', altitude: 3 } as Command);
    r.endTurn();
    const walkerHp = r.at('walker').hp;
    // The walker's turn start: it stands in the field.
    assert.ok(walkerHp < 50, 'the walker on the ground was burned at its turn start');
    r.untilTurn('bird');
    assert.equal(r.at('bird').altitude, 3);
    assert.equal(r.at('bird').hp, hpBird, 'nothing reached 3 squares up');
  });
});

describe('0.8.318 (round 3) — painted cover is on the ground', () => {
  it('a creature in a cover square has cover; flying above it, it has none', () => {
    const r = runner(encounter({ battlefield: arena(12, 12, { cover: [key(6, 5)] }), combatants: [
      pc('archer', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 30, powers: [rba(10, '1', { id: 'pw-shot' })] }),
      monster('harpy', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 80, speeds: { fly: 6 } }),
    ] }));
    r.start();
    r.d20(10);
    const onGround = r.do({ type: 'Attack', actorId: 'archer', powerId: 'pw-shot', targetIds: ['harpy'] } as Command);
    const terms = (evs(onGround, 'AttackResolved')[0].terms ?? []).map(t => t.label);
    assert.ok(terms.includes('cover'), `cover on the ground: ${terms.join(', ')}`);
    r.at('harpy').altitude = 2;
    r.at('archer').actions.standard = 1;
    r.d20(10);
    const aloft = r.do({ type: 'Attack', actorId: 'archer', powerId: 'pw-shot', targetIds: ['harpy'] } as Command);
    const terms2 = (evs(aloft, 'AttackResolved')[0].terms ?? []).map(t => t.label);
    assert.ok(!terms2.includes('cover'), `no cover 2 squares up: ${terms2.join(', ')}`);
  });
});

describe('0.8.318 (round 3) — a flier that cannot hover must keep moving', () => {
  function flier(hover: boolean) {
    const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
      pc('bird', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, maxHp: 60, speeds: { fly: 6, ...(hover ? { hover: true } : {}) } as never, powers: [mba(5)] }),
      monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    return r;
  }
  it('it climbed 2 squares this turn: it stays up', () => {
    const r = flier(false);
    r.do({ type: 'ChangeAltitude', actorId: 'bird', altitude: 2 } as Command);
    const end = r.endTurn();
    assert.equal(r.at('bird').altitude, 2);
    assert.equal(evs(end, 'Fell').length, 0);
  });
  // 0.8.348 (F-ALT): the keep-moving rule was the 2008 DMG's. The Rules Compendium (p.210, Remaining in the Air): "A
  // flying creature does not need to take any particular action to remain aloft" — it stays up (f-alt-1103-falling).
  it('next turn it stays put: 0.8.348 (RC p.210) — it stays up, no fall', () => {
    const r = flier(false);
    r.do({ type: 'ChangeAltitude', actorId: 'bird', altitude: 2 } as Command);
    r.untilTurn('orc');
    r.untilTurn('bird');
    const end = r.endTurn();
    assert.equal(evs(end, 'Fell').filter(f => f.combatantId === 'bird').length, 0);
    assert.equal(r.at('bird').altitude, 2);
  });
  it('one that hovers may hang there', () => {
    const r = flier(true);
    r.do({ type: 'ChangeAltitude', actorId: 'bird', altitude: 2 } as Command);
    r.untilTurn('orc');
    r.untilTurn('bird');
    r.endTurn();
    assert.equal(r.at('bird').altitude, 2);
  });
});

describe('0.8.318 (round 3) — a potion comes out into a hand', () => {
  // Orchestrator's call: with no stow or drop command in the delve, a draw with no hand free is ALLOWED and said —
  // never refused (a refusal would lock a sword-and-board or two-weapon hero out of potions altogether).
  const potion = { id: 'pot-1', name: 'Potion of Healing', kind: 'potionHealing', uses: 1, inHand: false } as never;
  function hero(over: Record<string, unknown>) {
    const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, maxHp: 60, consumables: [structuredClone(potion)], ...over } as never),
      monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    return r;
  }
  const noHand = (events: ReturnType<ReturnType<typeof hero>['do']>): boolean => evs(events, 'Note').some(n => /no hand free/.test(n.text));
  it('a sword and a dagger: the potion still comes out, and the log says no hand was free', () => {
    const r = hero({ weapon: longsword, offHand: dagger });
    const leg = r.check({ type: 'RetrieveItem', actorId: 'hero', consumableId: 'pot-1' } as Command);
    assert.equal(leg.legal, true, leg.reasons.join(' | '));
    const events = r.do({ type: 'RetrieveItem', actorId: 'hero', consumableId: 'pot-1' } as Command);
    assert.ok(noHand(events), 'noted');
    assert.equal((r.at('hero').consumables ?? [])[0]?.inHand, true, 'in hand');
  });
  it('a sword and a heavy shield: allowed and noted; a light shield\'s hand can hold it (no note)', () => {
    const heavy = hero({ weapon: longsword, shield: 'heavy' });
    assert.ok(noHand(heavy.do({ type: 'RetrieveItem', actorId: 'hero', consumableId: 'pot-1' } as Command)));
    const light = hero({ weapon: longsword, shield: 'light' });
    assert.ok(!noHand(light.do({ type: 'RetrieveItem', actorId: 'hero', consumableId: 'pot-1' } as Command)));
  });
  it('drinking straight off the belt with no hand free: drunk, and noted', () => {
    const r = hero({ weapon: longsword, offHand: dagger });
    const events = r.do({ type: 'DrinkPotion', actorId: 'hero', consumableId: 'pot-1', draw: true } as Command);
    assert.ok(noHand(events), 'noted');
    assert.equal((r.at('hero').consumables ?? [])[0]?.uses ?? 0, 0, 'drunk');
  });
  it('a sword alone: the potion comes out with nothing to note', () => {
    const r = hero({ weapon: longsword });
    assert.ok(!noHand(r.do({ type: 'RetrieveItem', actorId: 'hero', consumableId: 'pot-1' } as Command)));
  });
});
