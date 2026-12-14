/**
 * Rules battery — zones, conjurations, summons and encounter objects
 * (wards and traps).
 * Contract: ENGINE-SEMANTICS.md (Auras, zones, conjurations, summons,
 * sustain) + RC p.216 zones.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  cell, encounter, ev, evs, has, key, monster, noEv, pathTo, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';
import type { ConditionKind, Effect, EncounterObject, ZoneEffects } from '../../src/combat/index.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

function zonePower(id: string, effects: ZoneEffects, duration: 'encounter' | 'sustainMinor' | 'eont' = 'encounter'): PowerDef {
  return power({
    id, name: 'Flame Field', usage: { kind: 'daily' }, keywords: ['zone', 'fire'],
    area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'enemy' },
    sustain: duration === 'sustainMinor' ? 'minor' : undefined,
    effect: [{ kind: 'zone', label: 'Flame Field', shape: { kind: 'areaBurst', size: 1, within: 10 }, duration, effects }],
  });
}

function meleeAtk(id: string, name: string, flat: number, extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name, keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat, type: [] } }],
    ...extra,
  });
}

describe('Zone creation (RC p.216)', () => {
  it('a zone effect creates a zone over the burst cells', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [zonePower('pw-z1', { onStartTurn: [{ kind: 'damage', damage: { flat: 5, type: ['fire'] } }], filter: 'enemy' })] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z1', origin: cell(6, 5) });
    // THEN
    const created = ev(events, 'ZoneCreated');
    assert.equal(created.ownerId, 'hero');
    assert.equal(created.label, 'Flame Field');
    assert.equal(created.cells.length, 9);
    assert.equal(created.cells.includes(key(6, 5)), true);
    assert.equal(created.cells.includes(key(7, 6)), true);
    assert.equal(r.state.zones.length, 1);
  });

  it('a zone applies its enter effect once per turn', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [zonePower('pw-z2', { onEnter: [{ kind: 'damage', damage: { flat: 5, type: ['fire'] } }], filter: 'enemy' })] }),
      monster('orc', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 0, speed: 8, maxHp: 60 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z2', origin: cell(6, 5) });
    r.endTurn();
    // WHEN — the orc steps in, out and back in on one turn
    const events = r.do({ type: 'Move', actorId: 'orc', path: [cell(8, 5), cell(7, 5), cell(8, 5), cell(7, 5)], mode: 'walk' });
    // THEN
    assert.equal(evs(events, 'ZoneEntered').length, 1);
    assert.equal(r.at('orc').hp, 55);
  });

  it('a zone applies its start-of-turn effect to a creature inside it', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [zonePower('pw-z3', { onStartTurn: [{ kind: 'damage', damage: { flat: 5, type: ['fire'] } }], filter: 'enemy' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z3', origin: cell(6, 5) });
    // WHEN
    const events = r.endTurn();
    // THEN
    const ticked = evs(events, 'ZoneTicked').find(t => t.when === 'start');
    assert.ok(ticked, 'the zone ticked at the start of the turn');
    assert.equal(ticked.combatantId, 'orc');
  });

  it('a zone applies its end-of-turn effect to a creature inside it', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [zonePower('pw-z4', { onEndTurn: [{ kind: 'damage', damage: { flat: 5, type: ['fire'] } }], filter: 'enemy' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    r.d20(15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z4', origin: cell(6, 5) });
    r.endTurn();
    // WHEN
    const events = r.endTurn();
    // THEN
    assert.equal(evs(events, 'ZoneTicked').some(t => t.when === 'end' && t.combatantId === 'orc'), true);
  });

  it('a zone attack penalty applies to creatures inside it', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 60, powers: [zonePower('pw-z5', { attackPenalty: 2, filter: 'enemy' })] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z5', origin: cell(6, 5) });
    r.endTurn();
    // WHEN — the orc attacks from inside the zone
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: pid(r, 'orc'), targetIds: ['hero'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').terms.some(t => t.value === -2), true);
  });

  it('a zone that grants concealment gives its occupants −2 against attackers', () => {
    // GIVEN
    const shot = power({
      id: 'pw-zshot', name: 'Shot', keywords: ['weapon'],
      area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 8, kind: 'ranged', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 4, type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [zonePower('pw-z6', { concealment: true, filter: 'creature' }), shot] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z6', origin: cell(6, 5) });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-zshot', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').terms.some(t => /conceal/i.test(t.label) && t.value === -2), true);
  });

  it('a difficult-terrain zone costs an extra square to enter', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, powers: [zonePower('pw-z7', { difficult: true, filter: 'creature' })] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z7', origin: cell(5, 5) });
    // WHEN — a three-square path whose last two squares are inside the zone
    const preview = r.check({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 5), cell(5, 5)), mode: 'walk' });
    // THEN
    assert.equal(preview.cost.squares, 5);
  });

  it('a sight-blocking zone breaks line of sight through it', () => {
    // GIVEN
    const shot = power({
      id: 'pw-zshot2', name: 'Shot', keywords: ['weapon'],
      area: { kind: 'ranged', range: 20 }, targets: { count: 'one', filter: 'enemy' },
      attack: { vs: 'ac', bonus: 8, kind: 'ranged', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 4, type: [] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [zonePower('pw-z8', { blocksSight: true, filter: 'creature' }), shot] }),
      monster('orc', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z8', origin: cell(6, 5) });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-zshot2', targetIds: ['orc'] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /sight|see/i);
  });

  it('an enemy-only zone leaves allies alone', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [zonePower('pw-z9', { onStartTurn: [{ kind: 'damage', damage: { flat: 5, type: ['fire'] } }], filter: 'enemy' })] }),
      pc('ally', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 31 }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z9', origin: cell(6, 5) });
    // WHEN
    const events = r.endTurn();
    // THEN
    noEv(events, 'ZoneTicked');
    assert.equal(r.at('ally').hp, 31);
  });

  it('Sustain with moveTo re-centres the zone', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [zonePower('pw-z10', { onStartTurn: [{ kind: 'damage', damage: { flat: 5, type: ['fire'] } }], filter: 'enemy' }, 'sustainMinor')] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z10', origin: cell(5, 5) });
    const zoneId = r.state.zones[0].id;
    r.endTurn();
    r.untilTurn('hero');
    // WHEN
    const events = r.do({ type: 'Sustain', actorId: 'hero', effectId: zoneId, moveTo: cell(6, 5) });
    // THEN
    const moved = ev(events, 'ZoneMoved');
    assert.equal(moved.zoneId, zoneId);
    assert.equal(moved.cells.includes(key(6, 5)), true);
    assert.equal(moved.cells.includes(key(4, 5)), false);
  });

  it('a zone that lasts until the end of the owner next turn expires there', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [zonePower('pw-z11', { onStartTurn: [{ kind: 'damage', damage: { flat: 5, type: ['fire'] } }], filter: 'enemy' }, 'eont')] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z11', origin: cell(5, 5) });
    // WHEN
    r.endTurn();                                     // the hero's own turn ends: not armed yet
    assert.equal(r.state.zones.length, 1);
    r.untilTurn('hero');
    const events = r.endTurn();
    // THEN
    assert.equal(evs(events, 'ZoneEnded').length, 1);
    assert.equal(r.state.zones.length, 0);
  });

  it('zones are cleaned up when the encounter ends', () => {
    // GIVEN
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [zonePower('pw-z12', { onStartTurn: [{ kind: 'damage', damage: { flat: 5, type: ['fire'] } }], filter: 'enemy' }), meleeAtk('pw-zkill', 'Kill', 40)] }),
      monster('orc', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z12', origin: cell(6, 5) });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-zkill', targetIds: ['orc'] });
    // THEN
    assert.equal(evs(events, 'ZoneEnded').length, 1);
    assert.equal(r.state.zones.length, 0);
  });
});

describe('Conjurations and summons (RC p.216)', () => {
  it('a conjuration effect creates a conjuration owned by its caster', () => {
    // GIVEN
    const sphere = power({
      id: 'pw-sphere', name: 'Flaming Sphere', usage: { kind: 'daily' }, keywords: ['conjuration', 'fire'],
      area: { kind: 'areaBurst', size: 0, within: 10 }, targets: { count: 'one', filter: 'creature' },
      sustain: 'minor',
      effect: [{ kind: 'conjure', label: 'Flaming Sphere', shape: { kind: 'areaBurst', size: 0, within: 10 }, duration: 'sustainMinor' }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [sphere] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-sphere', origin: cell(5, 5) });
    // THEN
    const conjured = ev(events, 'Conjured');
    assert.equal(conjured.ownerId, 'hero');
    assert.equal(conjured.label, 'Flaming Sphere');
    assert.equal(r.state.conjurations.length, 1);
  });

  it('a conjuration expires with its duration', () => {
    // GIVEN
    const wall = power({
      id: 'pw-wallfire', name: 'Wall of Fire', usage: { kind: 'daily' }, keywords: ['conjuration', 'fire'],
      area: { kind: 'areaBurst', size: 0, within: 10 }, targets: { count: 'one', filter: 'creature' },
      effect: [{ kind: 'conjure', label: 'Wall of Fire', shape: { kind: 'areaBurst', size: 0, within: 10 }, duration: 'eont' }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [wall] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-wallfire', origin: cell(5, 5) });
    // WHEN
    r.endTurn();
    r.untilTurn('hero');
    const events = r.endTurn();
    // THEN
    assert.equal(evs(events, 'ConjurationEnded').length, 1);
    assert.equal(r.state.conjurations.length, 0);
  });

  it('a summon joins the encounter on its summoner side', () => {
    // GIVEN
    const summonPower = power({
      id: 'pw-summon', name: 'Summon Elemental', usage: { kind: 'daily' }, keywords: ['summoning'],
      area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'creature' },
      effect: [{
        kind: 'summon', label: 'Fire Elemental', duration: 'encounter',
        monster: monster('elemental-1', { name: 'Fire Elemental', pos: { x: 4, y: 5, elev: 0 }, side: 'party', controller: 'host', maxHp: 20, powers: [meleeAtk('pw-slam-el', 'Slam', 6, { basic: 'melee' })] }),
      }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [summonPower] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    // WHEN
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon', origin: cell(4, 5) });
    // THEN
    const summoned = ev(events, 'Summoned');
    assert.equal(summoned.ownerId, 'hero');
    assert.equal(summoned.label, 'Fire Elemental');
    const pet = r.at(summoned.combatantId);
    assert.equal(pet.side, 'party');
    assert.equal(pet.ownerId, 'hero');
  });

  it('a summon attack spends its summoner standard action', () => {
    // GIVEN
    const summonPower = power({
      id: 'pw-summon2', name: 'Summon Elemental', action: 'minor', usage: { kind: 'daily' }, keywords: ['summoning'],
      area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'creature' },
      effect: [{
        kind: 'summon', label: 'Fire Elemental', duration: 'encounter',
        monster: monster('elemental-2', { pos: { x: 8, y: 5, elev: 0 }, side: 'party', controller: 'host', maxHp: 20, powers: [meleeAtk('pw-slam-el2', 'Slam', 6, { basic: 'melee' })] }),
      }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 10, powers: [summonPower] }),
      monster('orc', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    const summoned = ev(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-summon2', origin: cell(8, 5) }), 'Summoned');
    // WHEN
    r.d20(15);
    r.do({ type: 'Attack', actorId: summoned.combatantId, powerId: 'pw-slam-el2', targetIds: ['orc'] });
    // THEN
    assert.equal(r.at('hero').actions.standard, 0);
  });
});

describe('Encounter objects: wards', () => {
  const ward = (): EncounterObject => ({
    id: 'obj-ward', kind: 'ward', label: 'Dread Ward', cells: [{ x: 5, y: 5 }], hidden: false,
    buff: { attack: 1, side: 'enemy' }, hp: 10, maxHp: 10,
    defenses: { ac: 5, fort: 5, ref: 5, will: 5 },
  });

  it('a ward buffs the attacks of the side it favours', () => {
    // GIVEN
    const r = runner(encounter({
      objects: [ward()],
      combatants: [
        monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-orcslam', 'Slam', 4, { attack: { vs: 'ac', bonus: 6, kind: 'melee' } })] }),
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
      ],
    }));
    r.start();
    // WHEN
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orcslam', targetIds: ['hero'] });
    // THEN
    assert.equal(ev(events, 'AttackResolved').total, 17);
  });

  it('destroying the ward removes its buff', () => {
    // GIVEN
    const r = runner(encounter({
      objects: [ward()],
      combatants: [
        pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10, powers: [meleeAtk('pw-smash', 'Smash', 20)] }),
        monster('orc', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 0, powers: [meleeAtk('pw-orcslam2', 'Slam', 4, { attack: { vs: 'ac', bonus: 6, kind: 'melee' } })] }),
      ],
    }));
    r.start();
    // WHEN
    r.d20(15);
    const smash = r.do({ type: 'AttackObject', actorId: 'hero', powerId: 'pw-smash', objectId: 'obj-ward' });
    r.endTurn();
    r.d20(10);
    const attack = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-orcslam2', targetIds: ['hero'] });
    // THEN
    const damaged = ev(smash, 'ObjectDamaged');
    assert.equal(damaged.objectId, 'obj-ward');
    assert.equal(damaged.destroyed, true);
    assert.equal(ev(attack, 'AttackResolved').total, 16);
  });
});

describe('Encounter objects: traps', () => {
  const plate = (): EncounterObject => ({
    id: 'obj-trap', kind: 'trap', label: 'Spike Plate', cells: [{ x: 5, y: 5 }], hidden: false,
    trap: {
      power: power({
        id: 'pw-spikes', name: 'Spikes', area: { kind: 'closeBurst', size: 0 }, targets: { count: 'each', filter: 'creature' },
        attack: { vs: 'ref', bonus: 8, kind: 'close' }, hit: [{ kind: 'damage', damage: { flat: 6, type: [] } }],
      }),
      trigger: 'plate', disarmDc: 15, disarmSkill: 'Thievery', armed: true,
    },
  });

  it('stepping on a pressure plate springs the trap', () => {
    // GIVEN
    const r = runner(encounter({
      objects: [plate()],
      combatants: [
        pc('hero', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, maxHp: 60 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(3, 5), cell(5, 5)), mode: 'walk' });
    // THEN
    const sprung = ev(events, 'TrapSprung');
    assert.equal(sprung.objectId, 'obj-trap');
    assert.equal(sprung.targetIds.includes('hero'), true);
    assert.equal(evs(events, 'AttackDeclared').some(a => a.powerName === 'Spikes'), true);
  });

  it('DisarmTrap beats the disarm DC with Thievery', () => {
    // GIVEN — Thievery +5 against DC 15
    const r = runner(encounter({
      objects: [plate()],
      combatants: [
        pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10, skills: { Thievery: 5 } }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    r.d20(12);
    const events = r.do({ type: 'DisarmTrap', actorId: 'hero', objectId: 'obj-trap' });
    // THEN
    const disarmed = ev(events, 'TrapDisarmed');
    assert.equal(disarmed.dc, 15);
    assert.equal(disarmed.total, 17);
    assert.equal(disarmed.success, true);
  });

  it('a disarmed trap no longer springs', () => {
    // GIVEN
    const r = runner(encounter({
      objects: [plate()],
      combatants: [
        pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10, speed: 6, skills: { Thievery: 5 }, maxHp: 60 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    r.d20(12);
    r.do({ type: 'DisarmTrap', actorId: 'hero', objectId: 'obj-trap' });
    // WHEN
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(5, 5)], mode: 'walk' });
    // THEN
    noEv(events, 'TrapSprung');
  });

  it('a failed disarm leaves the trap armed', () => {
    // GIVEN
    const r = runner(encounter({
      objects: [plate()],
      combatants: [
        pc('hero', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 10, skills: { Thievery: 0 } }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    r.d20(3);
    const events = r.do({ type: 'DisarmTrap', actorId: 'hero', objectId: 'obj-trap' });
    // THEN
    assert.equal(ev(events, 'TrapDisarmed').success, false);
    assert.equal(r.state.objects['obj-trap'].trap?.armed, true);
  });

  it('the host may spring a trap directly', () => {
    // GIVEN
    const r = runner(encounter({
      objects: [plate()],
      combatants: [
        pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 60 }),
        monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
      ],
    }));
    r.start();
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'SpringTrap', actorId: 'host', objectId: 'obj-trap', targetIds: ['hero'] });
    // THEN
    assert.equal(ev(events, 'TrapSprung').objectId, 'obj-trap');
    assert.equal(evs(events, 'DamageApplied').some(d => d.targetId === 'hero' && d.amount === 6), true);
  });
});

// ── Update 1, S6: auras granted for a clock, what a creature has while inside, zones that follow ──────────

/** Hero at (2,2) acting first, an ally at (7,7), an orc adjacent at (3,2); overrides win. */
function s6Board(powers: PowerDef[] = [], opts: { orcAt?: { x: number; y: number }; allyAt?: { x: number; y: number } } = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 60, speed: 6, powers }),
    pc('ally', { pos: { ...(opts.allyAt ?? { x: 7, y: 7 }), elev: 0 }, initiativeBonus: 5, maxHp: 60, speed: 6 }),
    monster('orc', { pos: { ...(opts.orcAt ?? { x: 3, y: 2 }), elev: 0 }, initiativeBonus: 0, maxHp: 60, speed: 6 }),
  ] }));
  r.start();
  return r;
}

/** A minor-action card that puts an aura on its user ("You activate an aura N that lasts until…"). */
function auraCard(id: string, name: string, radius: number, effects: ZoneEffects, duration: Extract<Effect, { kind: 'aura' }>['duration'] = 'eont', over: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name, kind: 'utility', action: 'minor', usage: { kind: 'daily' },
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    effect: [{ kind: 'aura', radius, duration, label: name, effects }],
    ...over,
  });
}

/** A zone card: burst 1 within 10, the zone's own fields passed through. */
function zoneCard(id: string, name: string, effects: ZoneEffects, extra: Partial<Extract<Effect, { kind: 'zone' }>> = {}, over: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name, kind: 'utility', usage: { kind: 'daily' }, keywords: ['zone'],
    area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'creature' },
    effect: [{ kind: 'zone', label: name, shape: { kind: 'areaBurst', size: 1, within: 10 }, duration: 'encounter', effects, ...extra }],
    ...over,
  });
}

/** The clock a condition rides, as one word — a `while` clock reports its state ("while inZone"). */
function clockOf(r: Runner, id: string, kind: ConditionKind): string {
  const d = r.at(id).conditions.find(x => x.kind === kind)!.duration;
  return d.kind === 'while' ? `while ${d.state}` : d.kind;
}

describe('S6 — auras granted and what a creature has while inside; zones that follow and are dismissed', () => {
  it('an aura granted by an effect goes up on its owner, and the end of its next turn takes it down', () => {
    // GIVEN "You activate an aura 1 that lasts until the end of your next turn."
    const r = s6Board([auraCard('pw-au1', 'Blade Ward', 1, { grantCA: true, filter: 'enemy' }, 'eont')]);
    // WHEN
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-au1' });
    // THEN
    const up = ev(events, 'AuraActivated');
    assert.equal(up.label, 'Blade Ward');
    assert.equal(up.radius, 1);
    assert.equal(has(r.at('hero'), 'aura'), true);
    assert.equal(r.at('hero').passives.auras.length, 1);
    // AND the clock takes the aura down at the end of the owner's next turn.
    r.endTurn();
    r.untilTurn('hero');
    const gone = r.endTurn();
    assert.equal(ev(gone, 'AuraEnded').label, 'Blade Ward');
    assert.equal(has(r.at('hero'), 'aura'), false);
    assert.equal(r.at('hero').passives.auras.length, 0);
  });

  it('"you and your allies gain a +2 power bonus to AC while in the aura": the owner and an ally that walks in, never an enemy inside', () => {
    // GIVEN
    const bonus: Effect = { kind: 'modifier', modifier: { source: 'Shielding Aura', applies: 'defense', type: 'power', value: 2, defenses: ['ac'] }, duration: 'encounter' };
    const r = s6Board([auraCard('pw-au2', 'Shielding Aura', 1, { whileInside: [bonus], filters: { whileInside: 'allyOrSelf' }, filter: 'allyOrSelf' }, 'encounter')]);
    // WHEN
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-au2' });
    // THEN the owner stands in its own aura, on the aura's own clock.
    assert.equal(has(r.at('hero'), 'modifier'), true);
    assert.equal(clockOf(r, 'hero', 'modifier'), 'while inZone');
    assert.equal(has(r.at('orc'), 'modifier'), false, 'an enemy inside gets nothing');
    // AND an ally that walks in gets it. (S6 orchestrator: the engine lands a `whileInside` effect whose default
    // subject is the actor — modifier / resist / defenseBonus — on the aura's OWNER instead of the creature
    // inside, with the inside creature's id only in the clock. The row asserts the contract and fails.)
    r.endTurn();
    r.do({ type: 'Move', actorId: 'ally', path: pathTo(cell(7, 7), cell(3, 3)), mode: 'walk' });
    assert.equal(has(r.at('ally'), 'modifier'), true);
  });

  it('"any ally in the aura gains resist 5 fire": the fire is 5 lighter inside and full outside', () => {
    // GIVEN
    const r = s6Board([auraCard('pw-au3', 'Ember Ward', 2, { whileInside: [{ kind: 'resist', value: 5, type: 'fire', duration: 'encounter' }], filters: { whileInside: 'ally' }, filter: 'ally' }, 'encounter')], { allyAt: { x: 4, y: 2 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-au3' });
    // (S6 orchestrator: same defect as the row above — the resist lands on the hero, not on the ally inside.)
    assert.equal(has(r.at('ally'), 'resist'), true, 'the ally stands in the aura');
    // WHEN
    const inside = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', effect: { kind: 'damage', damage: { flat: 12, type: ['fire'] } } });
    // THEN
    assert.equal(ev(inside, 'DamageApplied').amount, 7);
    // AND out of the aura the same fire lands in full.
    r.endTurn();
    r.do({ type: 'Move', actorId: 'ally', path: pathTo(cell(4, 2), cell(8, 2)), mode: 'walk' });
    assert.equal(has(r.at('ally'), 'resist'), false);
    const outside = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'ally', effect: { kind: 'damage', damage: { flat: 12, type: ['fire'] } } });
    assert.equal(ev(outside, 'DamageApplied').amount, 12);
  });

  it('"any enemy that ends its turn in the aura takes 5 fire damage" ticks at that turn\'s end', () => {
    // GIVEN the Flowing Magma shape.
    const r = s6Board([auraCard('pw-au4', 'Flowing Magma', 1, { onEndTurn: [{ kind: 'damage', damage: { flat: 5, type: ['fire'] } }], filter: 'enemy' }, 'encounter')]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-au4' });
    const before = r.at('orc').hp;
    // WHEN the orc's turn ends inside the aura.
    r.untilTurn('orc');
    const events = r.endTurn();
    // THEN
    const ticked = ev(events, 'AuraTicked');
    assert.equal(ticked.when, 'end');
    assert.equal(ticked.combatantId, 'orc');
    assert.equal(r.at('orc').hp, before - 5);
  });

  it('an aura granted under a stance ("lasts as long as the form does") comes down when the owner ends the stance', () => {
    // GIVEN
    const r = s6Board([power({
      id: 'pw-au5', name: 'Aspect of the Wolf', kind: 'utility', action: 'minor', usage: { kind: 'daily' }, keywords: ['primal', 'stance'],
      area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [
        { kind: 'stance', label: 'aspect of the wolf', modifiers: [], form: 'stance' },
        { kind: 'aura', radius: 1, duration: 'stance', label: 'Wolf Aura', effects: { grantCA: true, filter: 'enemy' } },
      ],
    })]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-au5' });
    assert.equal(r.at('hero').passives.auras.length, 1);
    // WHEN the owner ends the stance.
    const stance = r.at('hero').conditions.find(x => x.kind === 'stance')!;
    const ended = r.do({ type: 'EndEffect', actorId: 'hero', effectId: stance.id });
    // THEN
    assert.equal(ev(ended, 'AuraEnded').label, 'Wolf Aura');
    assert.equal(r.at('hero').passives.auras.length, 0);
    assert.equal(has(r.at('hero'), 'aura'), false);
  });

  it('"you and your allies have cover while within the zone": the owner and an ally inside, never an enemy; leaving ends it', () => {
    // GIVEN
    const r = s6Board([zoneCard('pw-z-cov', 'Sheltering Mist', { whileInside: [{ kind: 'condition', condition: 'cover', duration: 'encounter' }], filters: { whileInside: 'allyOrSelf' }, filter: 'allyOrSelf' })], { allyAt: { x: 3, y: 3 } });
    // WHEN
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z-cov', origin: cell(2, 2) });
    // THEN
    assert.equal(has(r.at('hero'), 'cover'), true, 'the owner stands in its own zone');
    assert.equal(has(r.at('ally'), 'cover'), true);
    assert.equal(has(r.at('orc'), 'cover'), false, 'an enemy inside gets nothing');
    // AND the ally that walks out loses it, with the reason the engine gives.
    r.endTurn();
    const out = r.do({ type: 'Move', actorId: 'ally', path: pathTo(cell(3, 3), cell(6, 6)), mode: 'walk' });
    assert.ok(evs(out, 'ConditionEnded').some(e => e.kind === 'cover' && e.reason === 'leftZone'));
    assert.equal(has(r.at('ally'), 'cover'), false);
    assert.equal(has(r.at('hero'), 'cover'), true, 'the owner is still inside');
  });

  it('"enemies in the zone cannot regain hit points": a heal inside restores nothing, outside it lands', () => {
    // GIVEN
    const r = s6Board([zoneCard('pw-z-nh', 'Grave Mist', { whileInside: [{ kind: 'condition', condition: 'noHealing', duration: 'encounter' }], filters: { whileInside: 'enemy' }, filter: 'enemy' })], { orcAt: { x: 5, y: 5 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z-nh', origin: cell(5, 5) });
    assert.equal(has(r.at('orc'), 'noHealing'), true);
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'orc', hp: 20 });
    // WHEN
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'heal', amount: 10, who: 'target' } });
    // THEN
    assert.equal(r.at('orc').hp, 20, 'no hit points while inside');
    // AND outside the zone the same heal lands.
    r.untilTurn('orc');
    r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(5, 5), cell(9, 5)), mode: 'walk' });
    assert.equal(has(r.at('orc'), 'noHealing'), false);
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'heal', amount: 10, who: 'target' } });
    assert.equal(r.at('orc').hp, 30);
  });

  it('"creatures in the zone are blinded" blinds everyone inside, the owner included', () => {
    // GIVEN
    const r = s6Board([zoneCard('pw-z-bl', 'Cloud of Darkness', { whileInside: [{ kind: 'condition', condition: 'blinded', duration: 'encounter' }], filters: { whileInside: 'creature' }, filter: 'creature' })], { allyAt: { x: 1, y: 1 } });
    // WHEN
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z-bl', origin: cell(2, 2) });
    // THEN
    assert.equal(has(r.at('hero'), 'blinded'), true, 'the owner is not spared');
    assert.equal(has(r.at('ally'), 'blinded'), true);
    assert.equal(has(r.at('orc'), 'blinded'), true);
  });

  it('"the zone moves with you, remaining centered on you": it re-centres on the owner\'s new square and a creature left behind loses the rider', () => {
    // GIVEN
    const r = s6Board([zoneCard('pw-z-fol', 'Cloak of Shadow', { whileInside: [{ kind: 'condition', condition: 'concealed', duration: 'encounter' }], filters: { whileInside: 'creature' }, filter: 'creature' }, { follows: 'self' })]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z-fol', origin: cell(2, 2) });
    assert.equal(has(r.at('orc'), 'concealed'), true, 'the adjacent orc starts inside');
    // WHEN the owner walks four squares.
    const moved = r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 6)), mode: 'walk' });
    // THEN
    const z = r.state.zones[0];
    assert.equal(ev(moved, 'ZoneMoved').zoneId, z.id);
    assert.equal(z.cells.includes(key(2, 6)), true);
    assert.equal(z.cells.includes(key(2, 2)), false);
    assert.equal(has(r.at('hero'), 'concealed'), true);
    assert.equal(has(r.at('orc'), 'concealed'), false, 'the zone left it behind');
  });

  it("a zone that follows the power's target moves with the target", () => {
    // GIVEN "the zone remains centered on the target"
    const r = s6Board([power({
      id: 'pw-z-tgt', name: 'Clinging Fog', kind: 'utility', usage: { kind: 'daily' }, keywords: ['zone'],
      area: { kind: 'ranged', range: 10 }, targets: { count: 'one', filter: 'enemy' },
      effect: [{ kind: 'zone', label: 'Clinging Fog', shape: { kind: 'areaBurst', size: 1, within: 10 }, duration: 'encounter', follows: 'target', effects: { whileInside: [{ kind: 'condition', condition: 'blinded', duration: 'encounter' }], filters: { whileInside: 'creature' }, filter: 'creature' } }],
    })], { orcAt: { x: 6, y: 6 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z-tgt', targetIds: ['orc'], origin: cell(6, 6) });
    assert.equal(r.state.zones[0].follows, 'orc');
    assert.equal(has(r.at('orc'), 'blinded'), true);
    // WHEN the target moves.
    r.untilTurn('orc');
    const moved = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(6, 6), cell(9, 6)), mode: 'walk' });
    // THEN
    const z = r.state.zones[0];
    assert.equal(ev(moved, 'ZoneMoved').zoneId, z.id);
    assert.equal(z.cells.includes(key(9, 6)), true);
    assert.equal(z.cells.includes(key(6, 6)), false);
    assert.equal(has(r.at('orc'), 'blinded'), true, 'the zone came along');
  });

  it("\"You can end the zone as a minor action\": the owner ends it on its own turn at that cost, not on another's, and never a zone the card does not let go", () => {
    // GIVEN
    const r = s6Board([
      zoneCard('pw-z-end', 'Binding Circle', { attackPenalty: 2, filter: 'enemy' }, { endAs: 'minor' }),
      zoneCard('pw-z-keep', 'Stubborn Circle', { attackPenalty: 2, filter: 'enemy' }),
    ]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z-end', origin: cell(5, 5) });
    const zid = r.state.zones[0].id;
    // WHEN it is not the owner's turn.
    r.endTurn();
    assert.equal(r.check({ type: 'EndEffect', actorId: 'hero', effectId: zid }).legal, false, "not the hero's turn");
    // THEN back on its own turn, at the printed cost.
    r.untilTurn('hero');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z-keep', origin: cell(8, 8) });
    const keepId = r.state.zones.find(z => z.label === 'Stubborn Circle')!.id;
    assert.equal(r.check({ type: 'EndEffect', actorId: 'hero', effectId: keepId }).legal, false, 'that card prints no dismissal');
    assert.equal(r.at('hero').actions.minor, 1);
    const ended = r.do({ type: 'EndEffect', actorId: 'hero', effectId: zid });
    assert.equal(ev(ended, 'ZoneEnded').reason, 'ended');
    assert.equal(r.at('hero').actions.minor, 0, 'the minor action was spent');
    assert.equal(r.state.zones.some(z => z.id === zid), false);
  });

  it('a zone that lasts "until the end of the encounter or until you attack" ends on the owner\'s attack', () => {
    // GIVEN
    const r = s6Board([
      zoneCard('pw-z-ev', 'Veil of Stillness', { concealment: true, filter: 'allyOrSelf' }, { duration: { kind: 'untilEvent', event: 'attacks', who: 'owner', also: 'encounter' } }, { action: 'minor' }),
      meleeAtk('pw-z-swing', 'Swing', 5),
    ]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z-ev', origin: cell(2, 2) });
    assert.equal(r.state.zones.length, 1);
    // WHEN
    r.d20(15);
    const swing = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-z-swing', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(swing, 'ZoneEnded').reason, 'event');
    assert.equal(r.state.zones.length, 0);
  });

  it('ending the zone ends what everyone inside had while inside', () => {
    // GIVEN
    const r = s6Board([zoneCard('pw-z-all', 'Choking Cloud', { whileInside: [{ kind: 'condition', condition: 'cannotShift', duration: 'encounter' }], filters: { whileInside: 'creature' }, filter: 'creature' }, { endAs: 'free' })], { allyAt: { x: 1, y: 2 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z-all', origin: cell(2, 2) });
    for (const id of ['hero', 'ally', 'orc']) assert.equal(has(r.at(id), 'cannotShift'), true, id);
    // WHEN
    const ended = r.do({ type: 'EndEffect', actorId: 'hero', effectId: r.state.zones[0].id });
    // THEN
    assert.equal(ev(ended, 'ZoneEnded').reason, 'ended');
    for (const id of ['hero', 'ally', 'orc']) assert.equal(has(r.at(id), 'cannotShift'), false, id);
  });

  it('a creature already standing there gets the rider the moment the zone is created', () => {
    // GIVEN the orc already in the square the burst will cover.
    const r = s6Board([zoneCard('pw-z-sync', 'Sudden Briars', { whileInside: [{ kind: 'condition', condition: 'immobilized', duration: 'encounter' }], filters: { whileInside: 'enemy' }, filter: 'enemy' })], { orcAt: { x: 6, y: 6 } });
    // WHEN
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z-sync', origin: cell(6, 6) });
    // THEN — at creation, not on its next move.
    assert.ok(evs(events, 'ConditionApplied').some(e => e.targetId === 'orc' && e.kind === 'immobilized'));
    assert.equal(has(r.at('orc'), 'immobilized'), true);
    assert.equal(clockOf(r, 'orc', 'immobilized'), 'while inZone');
  });

  it('two overlapping zones each give their own rider; leaving one keeps the other', () => {
    // GIVEN
    const r = s6Board([
      zoneCard('pw-z-o1', 'Frost Ring', { whileInside: [{ kind: 'condition', condition: 'slowed', duration: 'encounter' }], filters: { whileInside: 'enemy' }, filter: 'enemy' }),
      zoneCard('pw-z-o2', 'Shadow Ring', { whileInside: [{ kind: 'condition', condition: 'blinded', duration: 'encounter' }], filters: { whileInside: 'enemy' }, filter: 'enemy' }, {}, { action: 'minor' }),
    ], { orcAt: { x: 5, y: 5 } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z-o1', origin: cell(5, 5) });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-z-o2', origin: cell(6, 5) });
    assert.equal(has(r.at('orc'), 'slowed'), true);
    assert.equal(has(r.at('orc'), 'blinded'), true);
    // WHEN the orc steps out of the first ring only.
    r.untilTurn('orc');
    r.do({ type: 'Move', actorId: 'orc', path: [cell(6, 5), cell(7, 5)], mode: 'walk' });
    // THEN
    assert.equal(has(r.at('orc'), 'slowed'), false, 'out of the Frost Ring');
    assert.equal(has(r.at('orc'), 'blinded'), true, 'still in the Shadow Ring');
  });
});
