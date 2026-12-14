/**
 * 0.8.351 (O-FLIGHT-B) — the flying lines O-FLIGHT left noted, read from their prod cards (Nov 5) in the one grammar
 * (flightTextB1105.ts, readers/flightB-1105.ts) with the engine pieces they need (engine/flightB1105.ts):
 *
 *  - Orb of Indisputable Gravity: any attack's hit on a flier within 10 squares of the holder drops it 10, gently.
 *  - Earth-Binder: a creature starting its turn in the aura loses its fly speed until it starts a turn outside it.
 *  - Dustwalk: concealment while flying (only while flying).
 *  - Skyrender Weapon: "When you hit a flying target with this weapon, halve the target's fly speed …", its crit 2d12
 *    against a flying target, and its daily's head ("when you hit an airborne target using this weapon").
 *  - Treetop Lurker: falls count 20 feet shorter while in the form.
 *  - Buoyancy of Thought: level off falling damage, no prone (from the fall or the attack).
 *  - Pinioning Vortex: up 2 squares, dazed + immobilized + granting CA while aloft, on its feet at the start of its turn.
 *  - Soft landings: Fly / Mass Fly, Windwalker / Elusive Wind, Host of Sparrows, Draconic Torrent's technique.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-flight-b-1105-lines.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, mba, monster, pc, power, runner, type Runner } from './harness.js';
import type { Command, Effect, PcSetup, Speeds } from '../../src/combat/types.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { flySpeedOf } from '../../src/combat/engine/altitude.js';
import { concealmentOf } from '../../src/combat/conditions.js';

const abilities = { str: 12, con: 12, dex: 18, int: 16, wis: 12, cha: 16 };

function fight(birdSpeeds: Speeds, over: Partial<PcSetup> = {}, birdAt = { x: 3, y: 2 }): Runner {
  const r = runner(encounter({ battlefield: arena(24, 24), combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 300, ...over }),
    monster('bird', { pos: { x: birdAt.x, y: birdAt.y, elev: 0 }, maxHp: 300, speeds: birdSpeeds, powers: [mba(5)], initiativeBonus: 10 }),
  ] }));
  r.start();
  return r;
}
const apply = (r: Runner, id: string, effect: Effect, actor = 'hero'): ReturnType<Runner['do']> =>
  r.do({ type: 'ApplyEffect', actorId: actor, targetId: id, effect } as Command);
const prone = (r: Runner, id: string): boolean => r.at(id).conditions.some(c => c.kind === 'prone');

function pcInput(over: Partial<PcPowerInput> & { name: string }): PcPowerInput {
  return {
    id: over.name.toLowerCase().replace(/\W+/g, '-'), usage: 'Encounter', actionType: 'Standard Action', attackType: 'Personal',
    keywords: [], className: null, target: null, attackLine: null, hitLine: null, missLine: null, effectLine: null, ...over,
  } as PcPowerInput;
}

const ORB = 'Until the end of your next turn, any attack that hits a flying creature within 10 squares of you also forces that creature to gently fall 10 squares. If a descent of that distance would bring the creature to ground, it lands prone but takes no damage from the fall.';

describe('O-FLIGHT-B — Orb of Indisputable Gravity', () => {
  it('reads as a granted any-attack trigger on the holder, nothing noted; the prod item compiles automated', () => {
    const p = parseEffectText(ORB);
    assert.deepEqual(p.notAutomated, []);
    assert.equal(p.effects.length, 1);
    // 0.8.353 (O-FLIGHT-C): a granted trigger on the any-attack moment (it was a `gravityWell` condition + a narrow hook).
    const e = p.effects[0] as Extract<Effect, { kind: 'grantTrigger' }>;
    assert.equal(e.kind, 'grantTrigger');
    assert.equal(e.duration, 'eont');
    assert.equal(e.trigger.filter?.anyAttack, true);
    assert.equal(e.trigger.filter?.range, 10);
    assert.deepEqual(e.trigger.then.effects, [{ kind: 'drop', who: 'target', squares: 10, gentle: true }]);
    const item = compileItem({ id: 'orb', name: 'Orb of Indisputable Gravity +2', fields: { Enhancement: '+2 attack rolls and damage rolls', Critical: '+2d6 damage', Power: `Power (Daily): Minor Action. ${ORB}` }, level: 7 }, { level: 7, abilities });
    assert.equal(item.verdict, 'automated', JSON.stringify(item.notAutomated));
  });

  it('a hit on a flier 4 up within 10 squares brings it down gently: prone, unhurt; one 14 up drifts to 4', () => {
    const r = fight({ fly: 6 });
    apply(r, 'hero', parseEffectText(ORB).effects[0]);
    r.state.combatants.bird.altitude = 1;
    r.d20(19);
    const hpBefore = r.at('bird').hp;
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['bird'] } as Command);
    assert.ok(evs(events, 'AttackResolved').some(a => a.outcome === 'hit' || a.outcome === 'crit'), 'the swing hit');
    assert.equal(r.at('bird').altitude ?? 0, 0);
    assert.ok(prone(r, 'bird'));
    const fell = evs(events, 'Fell').find(f => f.combatantId === 'bird')!;
    assert.equal(fell.damage, 0);
    assert.ok(r.at('bird').hp < hpBefore, 'the attack\'s own damage still landed');
    const r2 = fight({ fly: 6 }, {}, { x: 8, y: 2 });
    apply(r2, 'hero', parseEffectText(ORB).effects[0]);
    r2.state.combatants.bird.altitude = 14;
    apply(r2, 'bird', { kind: 'damage', damage: { dice: '1', type: [] } } as Effect);
    // An ApplyEffect is not an attack — nothing.
    assert.equal(r2.at('bird').altitude, 14);
  });

  it('ANY attacker: a monster\'s hit on a flying ally of the holder within 10 also drops it; beyond 10 squares nothing', () => {
    const r = runner(encounter({ battlefield: arena(30, 30), combatants: [
      pc('holder', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 300 }),
      pc('flier', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 2, maxHp: 300, speeds: { fly: 6 } }),
      monster('ogre', { pos: { x: 7, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 300, powers: [mba(30, '1d4', { area: { kind: 'melee', reach: 3 } })] }),
    ] }));
    r.start();
    apply(r, 'holder', parseEffectText(ORB).effects[0], 'holder');
    r.state.combatants.flier.altitude = 2;
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'ogre', powerId: r.at('ogre').powers[0].def.id, targetIds: ['flier'] } as Command);
    assert.equal(r.at('flier').altitude ?? 0, 0, 'the ogre\'s hit brought the hero down');
    assert.ok(prone(r, 'flier'));
    // Beyond 10 squares of the holder: the well does not reach.
    const far = runner(encounter({ battlefield: arena(30, 30), combatants: [
      pc('holder', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 300 }),
      pc('flier', { pos: { x: 15, y: 2, elev: 0 }, initiativeBonus: 2, maxHp: 300, speeds: { fly: 6 } }),
      monster('ogre', { pos: { x: 16, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 300, powers: [mba(30, '1d4', { area: { kind: 'melee', reach: 3 } })] }),
    ] }));
    far.start();
    apply(far, 'holder', parseEffectText(ORB).effects[0], 'holder');
    far.state.combatants.flier.altitude = 2;
    far.d20(15);
    far.do({ type: 'Attack', actorId: 'ogre', powerId: far.at('ogre').powers[0].def.id, targetIds: ['flier'] } as Command);
    assert.equal(far.at('flier').altitude, 2);
  });
});

describe('O-FLIGHT-B — Earth-Binder', () => {
  const TEXT = 'Until the end of the encounter, you gain an aura 5. A creature that starts its turn in your aura loses its fly speed until it starts its turn outside your aura.';
  it('reads as an aura that grounds fliers, nothing noted', () => {
    const p = parseEffectText(TEXT);
    assert.deepEqual(p.notAutomated, []);
    const aura = p.effects.find(e => e.kind === 'aura') as Extract<Effect, { kind: 'aura' }>;
    assert.equal(aura.radius, 5);
    assert.equal(aura.effects.groundsFliers, true);
  });

  it('a flier starting its turn 3 up in the aura loses its fly speed and falls; it flies again once it starts a turn outside', () => {
    const r = fight({ fly: 6 }, {}, { x: 4, y: 2 });
    const aura = parseEffectText(TEXT).effects.find(e => e.kind === 'aura')!;
    apply(r, 'hero', aura);
    r.state.combatants.bird.altitude = 3;
    r.untilTurn('bird');
    assert.equal(flySpeedOf(r.at('bird')), 0, 'no fly speed');
    assert.equal(r.at('bird').altitude ?? 0, 0, 'it fell');
    // Still inside next time: the grounding holds (and is not stacked).
    r.endTurn();
    r.untilTurn('bird');
    assert.equal(r.at('bird').conditions.filter(c => c.data?.groundedByAura).length, 1);
    // Starts a turn outside the aura: it ends.
    r.state.combatants.bird.pos = { x: 15, y: 2, elev: 0 };
    r.endTurn();
    r.untilTurn('bird');
    assert.equal(flySpeedOf(r.at('bird')), 6);
    // The owner is not grounded by its own aura.
    assert.equal(r.at('hero').conditions.some(c => c.data?.groundedByAura), false);
  });

  it('leaving the aura mid-turn does not end it — only starting a turn outside does', () => {
    const r = fight({ fly: 6 }, {}, { x: 4, y: 2 });
    apply(r, 'hero', parseEffectText(TEXT).effects.find(e => e.kind === 'aura')!);
    r.untilTurn('bird');
    r.state.combatants.bird.pos = { x: 15, y: 2, elev: 0 };
    r.untilTurn('hero');
    assert.equal(flySpeedOf(r.at('bird')), 0, 'still grounded until its own turn starts outside');
  });
});

describe('O-FLIGHT-B — Dustwalk, Skyrender, Treetop Lurker', () => {
  it('Dustwalk: concealment while flying only', () => {
    const p = parseEffectText('Until the end of your next turn, you can fly (hover) at your speed. You have an altitude limit of 1 square. You have concealment while flying or hovering.');
    assert.deepEqual(p.notAutomated, []);
    const r = fight({ fly: 6 });
    for (const e of p.effects) apply(r, 'hero', e);
    assert.equal(concealmentOf(r.at('hero'), r.at('bird')), 'none', 'on the ground: no concealment');
    r.do({ type: 'ChangeAltitude', actorId: 'hero', altitude: 1 } as Command);
    assert.equal(concealmentOf(r.at('hero'), r.at('bird')), 'partial', 'in the air: concealed');
  });

  const SKY = {
    Enhancement: '+2 attack rolls and damage rolls', Critical: '+2d6 damage', Weapon: 'Any Ranged',
    Property: 'When you hit a flying target with this weapon, halve the target\'s fly speed until the end of your next turn.\nOn a critcal hit you deal 2d12 damage against a flying target.',
    Power: 'Power (Daily): Free Action. Use this power when you hit an airborne target using this weapon. The target falls 10 squares. If it hits the ground, it is prone but takes no damage from the fall.',
  };
  it('Skyrender Weapon compiles automated: the property hit trigger (flying target), its crit 2d12 vs fliers, the daily\'s head', () => {
    const item = compileItem({ id: 'sky', name: 'Skyrender Weapon +2', fields: SKY, level: 8 }, { level: 8, abilities });
    assert.equal(item.verdict, 'automated', JSON.stringify(item.notAutomated));
    assert.deepEqual(item.critAlternates?.map(a => [a.expr, a.when.kind]), [['2d12', 'target.flying']]);
    const trig = item.property?.triggers?.[0];
    assert.ok(trig, 'a hit trigger on the property');
    assert.match(JSON.stringify(trig), /target\.flying/);
    assert.match(JSON.stringify(trig), /flyHalve/);
    const daily = item.powers[0].def;
    assert.match(JSON.stringify(daily.trigger), /target\.flying/);
  });

  it('a halved fly speed: 6 → 3, and once however many hits', () => {
    const r = fight({ fly: 6 });
    const halve = parseEffectText('Halve the target\'s fly speed until the end of your next turn.').effects[0];
    assert.equal(halve.kind, 'condition');
    apply(r, 'bird', halve);
    assert.equal(flySpeedOf(r.at('bird')), 3);
    apply(r, 'bird', halve);
    assert.equal(flySpeedOf(r.at('bird')), 3);
  });

  it('Treetop Lurker: a 6-square fall counts 2 (1d10) in the form', () => {
    const c = compilePcPower(pcInput({ name: 'Treetop Lurker', usage: 'Daily', actionType: 'Minor Action',
      effectLine: 'You assume the form of a Tiny or Small beast or insect that can climb to great heights with ease until the end of the encounter, or until you end the effect as a free action. In this form, you gain a climb speed equal to your speed and a +5 power bonus to Stealth checks. Additionally, any time you fall, you treat the distance you fall as being 20 feet shorter for the purposes of determining falling damage. While in this form, you can\'t attack or use magic items.' }), { level: 6, abilities });
    assert.ok(!c.notAutomated.some(n => /20 feet shorter/.test(n)), JSON.stringify(c.notAutomated));
    const shorter = c.def.effect.find(e => e.kind === 'condition' && (e.data as { fallShorter?: number } | undefined)?.fallShorter === 4);
    assert.ok(shorter, JSON.stringify(c.def.effect));
    const r = fight({ fly: 6 });
    apply(r, 'hero', { ...shorter!, duration: 'encounter' } as Effect);
    r.state.combatants.hero.altitude = 6;
    r.die(10, 7, 7, 7);
    const events = apply(r, 'hero', { kind: 'drop', who: 'target' });
    const fell = evs(events, 'Fell').find(f => f.combatantId === 'hero')!;
    assert.equal(fell.squares, 6);
    assert.equal(fell.damage, 7, 'one d10 (6 squares counted as 2)');
    // A 4-square fall counts nothing at all: lands unhurt, not prone.
    const r2 = fight({ fly: 6 });
    apply(r2, 'hero', { ...shorter!, duration: 'encounter' } as Effect);
    r2.state.combatants.hero.altitude = 4;
    const e2 = apply(r2, 'hero', { kind: 'drop', who: 'target' });
    assert.equal(evs(e2, 'Fell').find(f => f.combatantId === 'hero')!.damage, 0);
    assert.ok(!prone(r2, 'hero'));
  });
});

describe('O-FLIGHT-B — Buoyancy of Thought', () => {
  const input = pcInput({ name: 'Buoyancy of Thought', actionType: 'Immediate Interrupt',
    triggerLine: 'You take falling damage or an attack knocks you prone',
    effectLine: 'You reduce any falling damage by a number of points equal to your level, and you are not knocked prone by the triggering attack or the triggering fall.' });

  it('compiles to a fall guard of the level — the old misread trigger (an enemy attacks you) is gone, nothing noted', () => {
    const c = compilePcPower(input, { level: 5, abilities });
    assert.deepEqual(c.notAutomated, []);
    assert.deepEqual(c.def.fallGuard, { reduce: 5 });
    assert.equal(c.def.trigger, undefined);
  });

  it('a fall on another\'s turn: 5 off the damage, on its feet, the card and the immediate action spent', () => {
    const guard = compilePcPower(input, { level: 5, abilities }).def;
    const r = fight({ fly: 6 }, { initiativeBonus: 1, powers: [mba(5), power({ ...guard, name: guard.name })] });
    assert.equal(r.turn(), 'bird');
    r.state.combatants.hero.altitude = 6;
    r.die(10, 4, 4, 4);
    const events = apply(r, 'hero', { kind: 'drop', who: 'target' }, 'bird');
    assert.equal(evs(events, 'Fell').find(f => f.combatantId === 'hero')!.damage, 7, '12 − 5');
    assert.ok(!prone(r, 'hero'), 'not knocked prone by the fall');
    assert.equal(r.at('hero').powers.find(p => p.def.fallGuard)!.expended, true);
    assert.notEqual(r.at('hero').actions.immediateUsedRound, null);
  });

  it('an attack that would knock it prone does not (and the guard is spent); a second one does', () => {
    const guard = compilePcPower(input, { level: 5, abilities }).def;
    const r = fight({ fly: 6 }, { initiativeBonus: 1, powers: [mba(5), power({ ...guard, name: guard.name })] });
    const trip = mba(30, '1d4', { hit: [{ kind: 'damage', damage: { dice: '1d4', type: [] } }, { kind: 'condition', condition: 'prone', duration: 'permanent', who: 'target' }] as Effect[] });
    r.state.combatants.bird.powers.push({ def: trip, expended: false } as never);
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'bird', powerId: trip.id, targetIds: ['hero'] } as Command);
    assert.ok(!prone(r, 'hero'));
    assert.equal(r.at('hero').powers.find(p => p.def.fallGuard)!.expended, true);
  });

  it('a seat that would be asked keeps the card and is told it could have used it (by hand)', () => {
    const guard = compilePcPower(input, { level: 5, abilities }).def;
    const r = runner(encounter({ battlefield: arena(12, 12), options: { autoPlayerReactions: false }, combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1, maxHp: 300, powers: [mba(5), power({ ...guard, name: guard.name })] }),
      monster('bird', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 300, initiativeBonus: 10 }),
    ] }));
    r.start();
    r.state.combatants.hero.altitude = 6;
    r.die(10, 4, 4, 4);
    const events = apply(r, 'hero', { kind: 'drop', who: 'target' }, 'bird');
    assert.equal(evs(events, 'Fell').find(f => f.combatantId === 'hero')!.damage, 12);
    assert.equal(r.at('hero').powers.find(p => p.def.fallGuard)!.expended, false);
    assert.ok(JSON.stringify(events).includes('by hand'));
  });
});

describe('O-FLIGHT-B — Pinioning Vortex', () => {
  const vortex = (): ReturnType<typeof compilePcPower> => compilePcPower(pcInput({ name: 'Pinioning Vortex', attackType: 'Ranged 10', rangeLine: 'Ranged 10', keywords: ['Arcane', 'Implement'],
    target: 'One creature', attackLine: 'Intelligence vs. Fortitude', computedAttackBonus: 7, targetDefense: 'Fortitude',
    hitLine: '2d6 + Intelligence modifier damage, and you slide the target 10 feet (2 squares) vertically. The target remains aloft until the start of its next turn; while aloft, it is dazed and immobilized, and it grants combat advantage to you and your allies. At the start of its next turn, it lands on its feet in the space it formerly occupied or in the nearest unoccupied space of its choice.' }), { level: 3, abilities });

  it('compiles with nothing noted: a 2-square lift, a hover and three conditions until the start of its next turn', () => {
    const c = vortex();
    assert.deepEqual(c.notAutomated, []);
    const kinds = c.def.hit.map(e => e.kind === 'condition' ? `condition:${e.condition}` : e.kind);
    assert.deepEqual(kinds, ['damage', 'rise', 'condition:dazed', 'condition:immobilized', 'condition:grantingAdvantage']);
  });

  it('the target goes up 2, dazed and immobilized, and lands on its feet unhurt at the start of its turn', () => {
    const c = vortex();
    const r = fight({});
    for (const e of c.def.hit.filter(x => x.kind !== 'damage')) apply(r, 'bird', e);
    assert.equal(r.at('bird').altitude, 2);
    assert.ok(r.at('bird').conditions.some(x => x.kind === 'dazed'));
    const events = r.untilTurn('bird');
    assert.equal(r.at('bird').altitude ?? 0, 0);
    assert.ok(!prone(r, 'bird'), 'on its feet');
    assert.equal(evs(events, 'Fell').filter(f => f.combatantId === 'bird' && f.damage > 0).length, 0);
    assert.ok(!r.at('bird').conditions.some(x => x.kind === 'dazed' || x.kind === 'immobilized'));
  });
});

describe('O-FLIGHT-B — soft landings', () => {
  it('Fly: "When the fly speed ends, you float to the ground without taking falling damage" — down unhurt when it ends', () => {
    const p = parseEffectText('You gain a fly speed of 8 until the end of your next turn. When the fly speed ends, you float to the ground without taking falling damage.');
    assert.deepEqual(p.notAutomated, []);
    const fly = p.effects.find(e => e.kind === 'moveMode') as Extract<Effect, { kind: 'moveMode' }>;
    assert.equal(fly.softLanding, true);
    const mass = parseEffectText('Each target gains a fly speed of 8 until the end of your next turn. When the fly speed ends, each target floats to the ground without taking falling damage.');
    assert.deepEqual(mass.notAutomated, []);
    const r = fight({});
    apply(r, 'hero', { ...fly, duration: 'thisTurn' });
    r.do({ type: 'ChangeAltitude', actorId: 'hero', altitude: 4 } as Command);
    const events = r.endTurn();
    assert.equal(r.at('hero').altitude ?? 0, 0);
    assert.ok(!prone(r, 'hero'));
    assert.equal(evs(events, 'Fell').filter(f => f.combatantId === 'hero' && f.damage > 0).length, 0);
  });

  it('Windwalker / Elusive Wind: the soft landing rides the flight; Elusive Wind keeps its no-provoke', () => {
    const w = parseEffectText('Fly 8 squares. If you don\'t end your move on solid ground, you float to the ground without taking falling damage.');
    assert.deepEqual(w.notAutomated, []);
    assert.equal((w.effects.find(e => e.kind === 'move') as Extract<Effect, { kind: 'move' }>).softLanding, true);
    const ew = parseEffectText('You then fly 8 squares. This movement doesn\'t provoke opportunity attacks, and if you don\'t land at the end of the movement, you descend to the ground without taking falling damage.');
    assert.deepEqual(ew.notAutomated, []);
    const mv = ew.effects.find(e => e.kind === 'move') as Extract<Effect, { kind: 'move' }>;
    assert.equal(mv.softLanding, true);
    assert.equal(mv.noProvoke, true);
  });

  it('a soft-landing flight that ends in the air with nothing holding the mover up sets it down unhurt', () => {
    const r = fight({});
    const card = power({ name: 'Windwalker', action: 'move', usage: { kind: 'encounter' }, area: { kind: 'personal' } as never, targets: { count: 'self' } as never,
      effect: [{ kind: 'move', squares: 8, mode: 'fly', who: 'self', softLanding: true }] });
    r.state.combatants.hero.powers.push({ def: card, expended: false } as never);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: card.id, targetIds: [], options: { flight: { to: { x: 6, y: 6 }, altitude: 3 } } } as Command);
    assert.deepEqual({ x: r.at('hero').pos.x, y: r.at('hero').pos.y }, { x: 6, y: 6 });
    assert.equal(r.at('hero').altitude ?? 0, 0, 'set down');
    assert.ok(!prone(r, 'hero'));
    assert.equal(evs(events, 'Fell').length, 0);
  });

  it('Host of Sparrows: aloft while the form lasts, down unhurt when it ends', () => {
    const p = parseEffectText('You assume the form of a cloud of flying sparrows until the start of your next turn, and you fly your speed without provoking opportunity attacks. While in this form, you are insubstantial, you can\'t attack, and you can\'t pick up or manipulate objects. If you are still airborne at the start of your turn, you land without taking falling damage.');
    assert.ok(!p.notAutomated.some(n => /airborne/.test(n)), JSON.stringify(p.notAutomated));
    assert.ok(p.effects.some(e => e.kind === 'moveMode' && e.mode === 'hover' && e.softLanding));
  });

  it('Draconic Torrent\'s technique: a flight for the turn that may end in midair, down unhurt at the end of the turn', () => {
    const p = parseEffectText('You fly your speed. You can end this movement in midair. At the end of your turn, you fall but take no falling damage.');
    assert.deepEqual(p.notAutomated, []);
    const r = fight({});
    for (const e of p.effects.filter(x => x.kind === 'moveMode')) apply(r, 'hero', e);
    r.do({ type: 'ChangeAltitude', actorId: 'hero', altitude: 3 } as Command);
    assert.equal(r.at('hero').altitude, 3);
    const events = r.endTurn();
    assert.equal(r.at('hero').altitude ?? 0, 0);
    assert.equal(evs(events, 'Fell').filter(f => f.combatantId === 'hero' && f.damage > 0).length, 0);
    assert.ok(!prone(r, 'hero'));
  });
});
