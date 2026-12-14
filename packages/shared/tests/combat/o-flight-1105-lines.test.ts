/**
 * 0.8.351 (O-FLIGHT) — the flying lines still noted after 0.8.348, read from their prod cards (Nov 5) and compiled in the
 * one grammar (flightText.ts, targetText.ts, the zone reader), with the engine rules they need:
 *
 *  - Stormhawk's Gambit: "A flying target crashes." → `drop` (DMG Crashing: falling while flying, fly speed slows it).
 *  - Ground the Foe (Miss): "The target is slowed and is clumsy while flying (save ends both)." → one save, −4 attack
 *    and defenses only while flying; its Aftereffect "slowed and cannot fly" now brings a flier down.
 *  - Crippling Spiral: "the target loses its fly speed (save ends)" → the `fly` restriction; a creature up in the air
 *    that cannot fly falls at once.
 *  - Skyrender (crit): "The target falls 10 squares. If it hits the ground, it is prone but takes no damage" → gentle drop.
 *  - Form of the Starmetal Warrior: "while any flying enemy is within 10 squares of you, its fly speed is 1" → aura cap.
 *  - Swarming Bats / Song of Sublime Snowfall: zone difficult terrain "for flying creatures" → fliers pay it too.
 *  - Primal Morass: "requires 2 extra squares of movement to enter. Creatures ignore this effect while flying."
 *  - Restless Dead: "One nonflying creature" → a flier is not a legal target.
 *  - Dustwalk: "you can fly (hover) at your speed. You have an altitude limit of 1 square."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-flight-1105-lines.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, mba, monster, pc, runner, type Runner } from './harness.js';
import type { Command, Effect, PcSetup, PowerDef, Speeds } from '../../src/combat/types.js';
import { parseEffectText, parseZoneText } from '../../src/combat/effectText.js';
import { targetPredicateFrom } from '../../src/combat/targetText.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { flySpeedOf } from '../../src/combat/engine/altitude.js';
import { buildTerrain, checkStep } from '../../src/combat/geometry.js';

function fight(birdSpeeds: Speeds, over: Partial<PcSetup> = {}): Runner {
  const r = runner(encounter({ battlefield: arena(14, 14), combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 300, ...over }),
    monster('bird', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 300, speeds: birdSpeeds, powers: [mba(5)] }),
  ] }));
  r.start();
  return r;
}
const apply = (r: Runner, id: string, effect: Effect): ReturnType<Runner['do']> =>
  r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: id, effect } as Command);
const prone = (r: Runner, id: string): boolean => r.at(id).conditions.some(c => c.kind === 'prone');

describe('O-FLIGHT lines — crash and gentle fall (the `drop` effect)', () => {
  it('"A flying target crashes" reads as a drop', () => {
    assert.deepEqual(parseEffectText('A flying target crashes.').effects, [{ kind: 'drop', who: 'target' }]);
  });

  it('a crash 8 up with fly 6: 2 squares counted — 1d10, prone; on the ground nothing happens', () => {
    const r = fight({ fly: 6 });
    r.state.combatants.bird.altitude = 8;
    r.die(10, 7);
    const events = apply(r, 'bird', { kind: 'drop', who: 'target' });
    const fell = evs(events, 'Fell').find(f => f.combatantId === 'bird')!;
    assert.equal(fell.squares, 8);
    assert.equal(fell.damage, 7);
    assert.ok(prone(r, 'bird'));
    const r2 = fight({ fly: 6 });
    const ground = apply(r2, 'bird', { kind: 'drop', who: 'target' });
    assert.equal(evs(ground, 'Fell').length, 0);
  });

  it('Skyrender\'s crit: "falls 10 squares. If it hits the ground, it is prone but takes no damage"', () => {
    const p = parseEffectText('The target falls 10 squares. If it hits the ground, it is prone but takes no damage from the fall.');
    assert.deepEqual(p.effects, [{ kind: 'drop', who: 'target', squares: 10, gentle: true }]);
    assert.deepEqual(p.notAutomated, []);
    const high = fight({ fly: 6 });
    high.state.combatants.bird.altitude = 14;
    apply(high, 'bird', p.effects[0]);
    assert.equal(high.at('bird').altitude, 4, '14 − 10');
    assert.equal(prone(high, 'bird'), false);
    const low = fight({ fly: 6 });
    low.state.combatants.bird.altitude = 6;
    const ev = apply(low, 'bird', p.effects[0]);
    assert.equal(low.at('bird').altitude ?? 0, 0);
    assert.ok(prone(low, 'bird'), 'reached the ground: prone');
    assert.equal(low.at('bird').hp, 300, 'no damage from the fall');
    assert.ok(evs(ev, 'Fell').some(f => f.damage === 0));
  });
});

describe('O-FLIGHT lines — losing flight', () => {
  it('"loses its fly speed (save ends)" is the fly restriction', () => {
    const p = parseEffectText('In addition, the target loses its fly speed (save ends).');
    assert.equal(p.notAutomated.length, 0);
    assert.ok(p.effects.some(e => e.kind === 'restrict' && e.forbids.includes('fly')));
  });

  it('a creature 5 up that cannot fly falls at once, the whole way (2d10, prone); its fly speed reads 0', () => {
    const r = fight({ fly: 8 });
    r.state.combatants.bird.altitude = 5;
    r.die(10, 4, 4);
    const events = apply(r, 'bird', { kind: 'restrict', forbids: ['fly'], text: 'loses its fly speed', duration: 'saveEnds', who: 'target' } as Effect);
    const fell = evs(events, 'Fell').find(f => f.combatantId === 'bird')!;
    assert.equal(fell.damage, 8, 'no wings: 5 squares → 2d10');
    assert.equal(r.at('bird').altitude ?? 0, 0);
    assert.equal(flySpeedOf(r.at('bird')), 0);
  });
});

describe('O-FLIGHT lines — clumsy while flying (Ground the Foe)', () => {
  it('one shared save: slowed, and −4 to attacks and defenses while flying', () => {
    const p = parseEffectText('Half damage. The target is slowed and is clumsy while flying (save ends both).');
    assert.deepEqual(p.notAutomated, []);
    const group = p.effects.find(e => e.kind === 'saveGroup') as Extract<Effect, { kind: 'saveGroup' }>;
    assert.deepEqual(group.conditions, ['slowed']);
    assert.deepEqual(group.effects!.map(e => (e as Extract<Effect, { kind: 'modifier' }>).modifier.applies).sort(), ['attack', 'defense']);
  });

  it('the −4 to AC counts while it is up in the air, not on the ground', () => {
    const defenseAgainst = (altitude: number): number => {
      const r = fight({ fly: 6 }, { powers: [mba(5)] });
      const group = parseEffectText('The target is slowed and is clumsy while flying (save ends both).').effects[0];
      apply(r, 'bird', group);
      if (altitude) r.state.combatants.bird.altitude = altitude;
      r.d20(10);
      const events = r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['bird'] } as Command);
      return evs(events, 'AttackResolved')[0]?.defenseValue ?? NaN;
    };
    const ground = defenseAgainst(0);
    const air = defenseAgainst(1);
    assert.ok(Number.isFinite(ground) && Number.isFinite(air), `attacks resolved (${ground}, ${air})`);
    assert.equal(ground - air, 4);
  });
});

describe('O-FLIGHT lines — Form of the Starmetal Warrior and Dustwalk', () => {
  it('the form\'s aura caps an enemy\'s fly speed at 1 inside 10 squares', () => {
    const p = parseEffectText('You assume the guardian form of the starmetal warrior until the end of the encounter. While you are in this form, you gain a +3 bonus to AC. In addition, while any flying enemy is within 10 squares of you, its fly speed is 1.');
    assert.deepEqual(p.notAutomated, []);
    const aura = p.effects.find(e => e.kind === 'aura') as Extract<Effect, { kind: 'aura' }>;
    assert.ok(aura);
    assert.equal(aura.radius, 10);
    const r = fight({ fly: 8 });
    assert.equal(flySpeedOf(r.at('bird')), 8);
    apply(r, 'hero', { ...aura, duration: 'encounter' } as Effect);
    if (flySpeedOf(r.at('bird')) !== 1) r.untilTurn('bird');
    assert.equal(flySpeedOf(r.at('bird')), 1);
    assert.equal(flySpeedOf(r.at('hero')), 0, 'its maker is no enemy of its own');
  });

  it('Dustwalk: a fly speed equal to the speed, hover, altitude limit 1', () => {
    const p = parseEffectText('Until the end of your next turn, you can fly (hover) at your speed. You have an altitude limit of 1 square. You have concealment while flying or hovering.');
    const fly = p.effects.find(e => e.kind === 'moveMode' && e.mode === 'fly') as Extract<Effect, { kind: 'moveMode' }>;
    assert.equal(fly.value, 'speed');
    assert.equal(fly.altitudeLimit, 1);
    assert.ok(p.effects.some(e => e.kind === 'moveMode' && e.mode === 'hover'));
    // 0.8.351 (O-FLIGHT-B): the concealment while flying is read now (o-flight-b-1105-lines.test.ts).
    assert.deepEqual(p.notAutomated, []);
    const r = fight({});
    r.do({ type: 'ApplyEffect', actorId: 'hero', targetId: 'hero', effect: { ...fly, who: 'self' } } as Command);
    assert.equal(flySpeedOf(r.at('hero')), 5);
    assert.equal(r.check({ type: 'ChangeAltitude', actorId: 'hero', altitude: 2 } as Command).legal, false, 'the altitude limit of 1 is a ceiling');
    r.do({ type: 'ChangeAltitude', actorId: 'hero', altitude: 1 } as Command);
    assert.equal(r.at('hero').altitude, 1);
  });
});

describe('O-FLIGHT lines — zones and fliers', () => {
  const zoneAt = (effects: Record<string, unknown>) => ({ id: 'z1', ownerId: 'hero', label: 'zone', cells: ['5,5', '6,5', '7,5'], effects, duration: { kind: 'untilEndOfEncounter' } });
  const costInto = (r: Runner, flying: boolean): number => {
    const t = buildTerrain(r.state.battlefield, r.state.zones);
    const bird = r.at('bird');
    bird.pos = { x: 4, y: 5, elev: 0 };
    return checkStep(r.state, t, bird, { x: 4, y: 5 }, { x: 5, y: 5 }, flying, true).cost;
  };

  it('the readers: "also difficult terrain for flying creatures", "also affects flying enemies", "2 extra squares"', () => {
    assert.equal(parseZoneText('The burst creates a zone of difficult terrain that lasts until the end of your next turn. The zone is also difficult terrain for flying creatures.')?.effects.aerial, true);
    const morass = parseZoneText('The burst creates a zone that lasts until the end of your next turn. Each square within the zone requires 2 extra squares of movement to enter. Creatures ignore this effect while flying.');
    assert.equal(morass?.effects.extraCost, 2);
    assert.deepEqual(morass?.notAutomated ?? [], []);
  });

  it('ordinary difficult zone: a walker pays 2, a flier 1; aerial: the flier pays 2 too; Primal Morass: walker 3, flier 1', () => {
    const r = fight({ fly: 6 });
    r.state.zones.push(zoneAt({ difficult: true }) as never);
    assert.equal(costInto(r, false), 2);
    assert.equal(costInto(r, true), 1);
    r.state.zones[0].effects = { difficult: true, aerial: true };
    assert.equal(costInto(r, true), 2);
    r.state.zones[0].effects = { difficult: true, extraCost: 2 };
    assert.equal(costInto(r, false), 3);
    assert.equal(costInto(r, true), 1);
  });
});

describe('O-FLIGHT lines — "One nonflying creature" (Restless Dead)', () => {
  it('the target line is a predicate: not flying', () => {
    assert.deepEqual(targetPredicateFrom('One nonflying creature'), { kind: 'not', p: { kind: 'target.flying' } });
    assert.deepEqual(targetPredicateFrom('One flying creature'), { kind: 'target.flying' });
  });

  it('a flier up in the air is refused; on the ground it is a legal target', () => {
    const c = compilePcPower({ id: 'restless', name: 'Restless Dead', level: 1, usage: 'At-Will', actionType: 'Standard Action',
      attackType: 'Ranged', rangeLine: 'Ranged 10', keywords: ['Arcane', 'Implement'], className: 'Wizard', target: 'One nonflying creature',
      attackLine: 'Intelligence vs. Reflex', hitLine: '1d8 + Intelligence modifier damage.', missLine: null, effectLine: null,
      computedAttackBonus: 5, computedDamageExpression: null, targetDefense: 'Reflex' } as never,
    { level: 1, abilities: { str: 10, con: 10, dex: 10, int: 18, wis: 10, cha: 10 }, weaponDieExpr: '1d8' });
    const r = fight({ fly: 6 }, { powers: [c.def as PowerDef] });
    r.state.combatants.bird.pos = { x: 6, y: 2, elev: 0 };
    r.state.combatants.bird.altitude = 2;
    const refused = r.check({ type: 'Attack', actorId: 'hero', powerId: c.def.id, targetIds: ['bird'] } as Command);
    assert.equal(refused.legal, false);
    delete r.state.combatants.bird.altitude;
    const ok = r.check({ type: 'Attack', actorId: 'hero', powerId: c.def.id, targetIds: ['bird'] } as Command);
    assert.equal(ok.legal, true, ok.reasons?.join('; '));
  });
});
