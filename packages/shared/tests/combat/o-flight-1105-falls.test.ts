/**
 * 0.8.351 (O-FLIGHT) — falls by the Rules Compendium (prod glossary, read Nov 5):
 *
 *  - Falling (RC p.209): "A creature takes 1d10 damage for each 10 feet it falls, to a maximum of 50d10. The creature
 *    falls prone when it lands, unless it somehow takes no damage from the fall." "Reducing Falling Damage: If a creature
 *    has training in Acrobatics, it can make a check to reduce the damage of a fall."
 *  - Acrobatics, Reduce Falling Damage (Trained only): "Free action … The amount of falling damage that the creature
 *    takes is reduced by one-half the check result (rounded down). If the falling damage is reduced to 0, the creature
 *    lands standing."
 *  - High-Altitude Falls: "such a creature falls 500 feet during its first turn of falling … If none of those actions
 *    expressly halts the fall, the creature falls 500 feet at the end of the turn." A flier "has one chance to halt the
 *    fall by making a DC 30 Athletics check … with a bonus to the check equal to the creature's fly speed. On a
 *    success, the creature falls 100 feet and then stops falling."
 *  - Flying (RC p.210): a flier "falls when it becomes unconscious" — and a dead one does not keep its height.
 *  - Slow Fall (feat) and Catstep Boots (item) — standing traits read from their printed sentences.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-flight-1105-falls.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, mba, monster, pc, runner, type Runner } from './harness.js';
import type { Command, PcSetup, Speeds } from '../../src/combat/types.js';
import { parseStandingTrait } from '../../src/combat/effectText.js';
import { fallDiceFor, trainedIn } from '../../src/combat/engine/falling.js';

function sky(speeds: Speeds, over: Partial<PcSetup> = {}): Runner {
  const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
    pc('bird', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, maxHp: 400, speeds, powers: [mba(5)], ...over }),
    monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 0, powers: [mba(5)] }),
  ] }));
  r.start();
  return r;
}
const alt = (r: Runner, id: string): number => r.at(id).altitude ?? 0;
const prone = (r: Runner, id: string): boolean => r.at(id).conditions.some(c => c.kind === 'prone');
const apply = (r: Runner, id: string, effect: unknown): ReturnType<Runner['do']> =>
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect } as Command);
const stun = (r: Runner, id = 'bird') => apply(r, id, { kind: 'condition', condition: 'stunned', duration: 'saveEnds' });

describe('O-FLIGHT falls — the damage dice (RC p.209)', () => {
  it('1d10 per 10 feet, rounded down, at most 50d10', () => {
    assert.equal(fallDiceFor(1), 0, 'a 5-foot drop deals nothing');
    assert.equal(fallDiceFor(2), 1);
    assert.equal(fallDiceFor(7), 3);
    assert.equal(fallDiceFor(100), 50);
    assert.equal(fallDiceFor(140), 50);
  });

  it('a 1-square pit (5 feet) deals no damage and leaves it standing; a 4-square pit rolls 2d10 and lays it prone', () => {
    for (const [depth, dice] of [[1, 0], [4, 2]] as const) {
      const bf = arena(12, 12);
      bf.fallDepth = { '4,3': depth };
      const r = runner(encounter({ battlefield: bf, combatants: [
        pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20, maxHp: 100 }),
        monster('orc', { pos: { x: 10, y: 10, elev: 0 } }),
      ] }));
      r.start();
      r.die(10, 5, 5);
      const events = r.do({ type: 'Move', actorId: 'hero', path: [{ x: 4, y: 3 }], mode: 'walk', acceptHazard: true } as Command);
      const fell = evs(events, 'Fell').find(f => f.combatantId === 'hero');
      assert.ok(fell, `the hero falls into the ${depth}-square pit`);
      assert.equal(fell!.damage, dice * 5);
      assert.equal(prone(r, 'hero'), dice > 0);
    }
  });
});

describe('O-FLIGHT falls — Acrobatics to reduce falling damage (trained only)', () => {
  it('trained: the check takes half its result off (Keira: 24 − ⌊21/2⌋ = 14), prone', () => {
    const r = sky({ fly: 0 }, { skills: { Acrobatics: 11 }, trainedSkills: ['Acrobatics'] });
    r.state.combatants.bird.altitude = 8; // 40 feet: 4d10
    r.state.combatants.bird.conditions.push({ id: 'lev', kind: 'hover', sourceId: null, duration: { kind: 'untilEndOfEncounter' }, appliedRound: 1, armed: true });
    r.die(10, 6, 6, 6, 6).d20(10);
    // The levitation ends: nothing holds it up, it falls at the end of its turn.
    r.state.combatants.bird.conditions = r.state.combatants.bird.conditions.filter(c => c.id !== 'lev');
    const events = r.endTurn();
    const fell = evs(events, 'Fell').find(f => f.combatantId === 'bird')!;
    assert.equal(fell.squares, 8);
    assert.equal(fell.damage, 14);
    assert.ok(evs(events, 'RollMade').some(x => x.kind === 'skill' && /Acrobatics/.test(x.label ?? '') && x.value === 21));
    assert.ok(prone(r, 'bird'));
    assert.equal(r.at('bird').hp, 400 - 14);
  });

  it('reduced to 0, it lands standing', () => {
    const r = sky({ fly: 1 }, { skills: { Acrobatics: 15 }, trainedSkills: ['Acrobatics'] });
    r.state.combatants.bird.altitude = 5; // knocked prone: 5 − fly 1 = 4 squares, 2d10
    r.die(10, 2, 3).d20(10);
    const events = apply(r, 'bird', { kind: 'knockProne' });
    const fell = evs(events, 'Fell').find(f => f.combatantId === 'bird')!;
    assert.equal(fell.damage, 0, '5 − ⌊25/2⌋ → 0');
    assert.equal(prone(r, 'bird'), false, 'RC: "If the falling damage is reduced to 0, the creature lands standing"');
  });

  it('a stunned creature cannot take the free action: no check', () => {
    const r = sky({ fly: 4 }, { skills: { Acrobatics: 15 }, trainedSkills: ['Acrobatics'] });
    r.state.combatants.bird.altitude = 4;
    r.die(10, 2, 3);
    const events = stun(r);
    assert.equal(evs(events, 'Fell').find(f => f.combatantId === 'bird')!.damage, 5);
    assert.ok(!evs(events, 'RollMade').some(x => x.kind === 'skill'));
  });

  it('untrained: no check, the whole damage', () => {
    const r = sky({ fly: 4 }, { skills: { Acrobatics: 15 } });
    r.state.combatants.bird.altitude = 4;
    r.die(10, 2, 3);
    const events = stun(r);
    assert.equal(evs(events, 'Fell').find(f => f.combatantId === 'bird')!.damage, 5);
    assert.ok(!evs(events, 'RollMade').some(x => x.kind === 'skill'));
  });

  it('training: a hero by its sheet, a monster by its Skills line', () => {
    const r = sky({ fly: 4 }, { trainedSkills: ['Acrobatics', 'Stealth'] });
    assert.equal(trainedIn(r.at('bird'), 'Acrobatics'), true);
    assert.equal(trainedIn(r.at('bird'), 'Athletics'), false);
    const orc = r.at('orc');
    orc.skills = { Acrobatics: 7 };
    assert.equal(trainedIn(orc, 'Acrobatics'), true);
    orc.skills = {};
    assert.equal(trainedIn(orc, 'Acrobatics'), false);
  });
});

describe('O-FLIGHT falls — Slow Fall and Catstep Boots', () => {
  it('the printed sentences are standing traits', () => {
    assert.equal(parseStandingTrait('When you fall, you reduce the falling damage you take by your Acrobatics check result instead of one-half your check result.'), 'slowFall');
    assert.equal(parseStandingTrait('When you fall or jump down, you take only half normal falling damage and always land on your feet.'), 'halfFallDamage');
  });

  it('Slow Fall: the whole check result comes off', () => {
    const r = sky({ fly: 4 }, { skills: { Acrobatics: 5 }, trainedSkills: ['Acrobatics'] });
    r.state.combatants.bird.passives.traits.push('slowFall');
    r.state.combatants.bird.altitude = 10; // knocked prone: 10 − fly 4 = 6 squares, 3d10
    r.die(10, 8, 8, 8).d20(10);
    const events = apply(r, 'bird', { kind: 'knockProne' });
    assert.equal(evs(events, 'Fell').find(f => f.combatantId === 'bird')!.damage, 24 - 15);
  });

  it('Catstep Boots: half the damage and it lands on its feet', () => {
    const r = sky({ fly: 4 });
    r.state.combatants.bird.passives.traits.push('halfFallDamage');
    r.state.combatants.bird.altitude = 6;
    r.die(10, 7, 7, 7);
    const events = stun(r);
    assert.equal(evs(events, 'Fell').find(f => f.combatantId === 'bird')!.damage, 10);
    assert.equal(prone(r, 'bird'), false);
  });
});

describe('O-FLIGHT falls — high-altitude falls (RC p.209)', () => {
  it('stunned 240 squares up: 100 now, 100 at the end of its turn, the last 40 the turn after — then 50d10, prone', () => {
    const r = sky({ fly: 0 });
    r.state.combatants.bird.altitude = 240;
    const first = stun(r);
    assert.equal(evs(first, 'Fell').length, 0, 'no landing yet');
    assert.equal(alt(r, 'bird'), 140);
    assert.ok(r.at('bird').falling, 'still falling');
    // The fall began on its own turn: that turn's 500 feet are already behind it.
    r.endTurn();
    assert.equal(alt(r, 'bird'), 140, 'the first turn of falling is the turn it began in');
    r.untilTurn('bird');
    r.die(10, ...Array(50).fill(1));
    const events = r.endTurn();
    assert.equal(alt(r, 'bird'), 40);
    assert.equal(evs(events, 'Fell').length, 0);
    r.untilTurn('bird');
    r.die(10, ...Array(50).fill(1));
    const land = r.endTurn();
    const fell = evs(land, 'Fell').find(f => f.combatantId === 'bird')!;
    assert.equal(fell.squares, 240);
    assert.equal(evs(land, 'RollMade').find(x => x.label === 'falling damage')?.expr, '50d10');
    assert.equal(alt(r, 'bird'), 0);
    assert.equal(r.at('bird').falling, undefined);
  });

  it('a flier knocked prone 150 up: DC 30 Athletics + its fly speed — a success drops it 20 squares and it flies on', () => {
    const r = sky({ fly: 8 }, { skills: { Athletics: 5 } });
    r.state.combatants.bird.altitude = 150;
    r.d20(17); // 17 + 5 + 8 = 30
    const events = apply(r, 'bird', { kind: 'knockProne' });
    assert.equal(alt(r, 'bird'), 130);
    assert.equal(r.at('bird').falling, undefined);
    assert.equal(prone(r, 'bird'), false, 'it never landed, so it is not prone');
    assert.ok(evs(events, 'RollMade').some(x => x.kind === 'skill' && /Athletics/.test(x.label ?? '')));
  });

  it('a failed check falls as normal; flying on its next turn halts the fall', () => {
    const r = sky({ fly: 8 }, { skills: { Athletics: 5 } });
    r.state.combatants.bird.altitude = 150;
    r.d20(2);
    apply(r, 'bird', { kind: 'knockProne' });
    assert.equal(alt(r, 'bird'), 50);
    assert.ok(r.at('bird').falling);
    assert.equal(prone(r, 'bird'), false, 'not prone in the air');
    r.endTurn();
    r.untilTurn('bird');
    r.do({ type: 'ChangeAltitude', actorId: 'bird', altitude: 52 } as Command);
    assert.equal(r.at('bird').falling, undefined, 'it flew: the fall is halted');
    const events = r.endTurn();
    assert.equal(evs(events, 'Fell').length, 0);
    assert.equal(alt(r, 'bird'), 52);
  });
});

describe('O-FLIGHT falls — a flier that drops', () => {
  it('a monster killed in the air: the body falls to the ground', () => {
    const r = runner(encounter({ battlefield: arena(12, 12), combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 20 }),
      monster('bat', { pos: { x: 9, y: 9, elev: 0 }, maxHp: 10, speeds: { fly: 6 } }),
    ] }));
    r.start();
    r.state.combatants.bat.altitude = 3;
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'bat', effect: { kind: 'damage', damage: { dice: '50', type: [] } } } as Command);
    assert.ok(r.at('bat').status.dead);
    assert.equal(alt(r, 'bat'), 0, 'no corpse hanging in the air');
    assert.ok(evs(events, 'Fell').some(f => f.combatantId === 'bat' && f.squares === 3 && f.damage === 0));
  });

  it('a hero knocked unconscious in the air falls (RC p.210)', () => {
    const r = sky({ fly: 6 });
    r.state.combatants.bird.altitude = 4;
    r.die(10, 3, 3);
    const events = apply(r, 'bird', { kind: 'condition', condition: 'unconscious', duration: 'saveEnds' });
    assert.ok(evs(events, 'Fell').some(f => f.combatantId === 'bird' && f.squares === 4));
    assert.equal(alt(r, 'bird'), 0);
  });
});
