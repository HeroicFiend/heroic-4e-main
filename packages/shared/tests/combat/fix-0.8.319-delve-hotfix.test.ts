/**
 * 0.8.319 — the delve hotfix lane (tracker reports from 0.8.318).
 *
 *  1. IeWqW2A9CkdMkO2xfczP: "I switched to a sling, but I couldn't make an attack
 *     because it said ranged basic attack isn't on my card." The seat synthesized a Ranged Basic Attack at Start only
 *     when the weapon then in hand had a ranged mode; Grabby started with a longsword. A hero's ranged basic attack is
 *     now seated whatever is held and bound to the hands (`PowerDef.weaponBound`, `bindRangedBasic`): re-bound on every
 *     swap, refused with the reason while no ranged or thrown weapon is held.
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.319-delve-hotfix.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, mba, monster, pc, rba, runner, type PowerDef, type Runner } from './harness.js';
import { view as viewFor } from '../../src/combat/view.js';
import { bindRangedBasic, rangedBasicRefusal } from '../../src/combat/setup.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import type { WeaponInfo } from '../../src/combat/types.js';

const LONGSWORD: WeaponInfo = { name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], properties: ['versatile'], enhancement: 0, proficiency: 3, reach: 1, ranged: null };
const SLING: WeaponInfo = { name: 'Sling', dieExpr: '1d6', groups: ['sling'], properties: ['load free'], enhancement: 1, proficiency: 2, reach: 1, ranged: { normal: 10, long: 20 }, load: 'free' };
const HANDAXE: WeaponInfo = { name: 'Handaxe', dieExpr: '1d6', groups: ['axe'], properties: ['off-hand', 'heavy thrown'], enhancement: 0, proficiency: 2, reach: 1, ranged: { normal: 5, long: 10 }, heavyThrown: true, offHand: true };
const DAGGER: WeaponInfo = { name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], properties: ['off-hand', 'light thrown'], enhancement: 0, proficiency: 3, reach: 1, ranged: { normal: 5, long: 10 }, lightThrown: true, offHand: true };

/** The card the seat makes when the sheet has none: 1[W] + Dexterity, bound to the hands (half level = 0 at 1st). */
function seatRba(): PowerDef {
  return rba(0, '1d6', { id: 'synth-rba', weaponBound: { base: 0 }, hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: 'dex', type: [] } }] });
}

function grabby(weapon: WeaponInfo | null, offHand: WeaponInfo | null = null): Runner {
  const hero = pc('grabby', {
    name: 'Grabby', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, weapon, offHand,
    abilities: { str: 18, con: 14, dex: 14, int: 10, wis: 12, cha: 8 },
    powers: [mba(7, '1d8+4', { id: 'synth-mba' }), seatRba()],
  });
  const r = runner(encounter({
    combatants: [hero, monster('orc', { name: 'Barovian Commoner', pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 })],
  }));
  // The seat binds the card at Start (heroSetup); the fixture does the same.
  const c = r.state.combatants.grabby;
  bindRangedBasic(c.powers.find(p => p.def.id === 'synth-rba')!.def, c.weapon, c.offHand, c.abilities);
  r.start();
  return r;
}

const rbaOf = (r: Runner): PowerDef => r.at('grabby').powers.find(p => p.def.id === 'synth-rba')!.def;
const attack = { type: 'Attack' as const, actorId: 'grabby', powerId: 'synth-rba', targetIds: ['orc'] };

describe('0.8.319 #1 — the ranged basic attack follows the hands (IeWqW2A9CkdMkO2xfczP)', () => {
  it('with a longsword in hand the card is on the bar and refused with the reason', () => {
    const r = grabby(LONGSWORD);
    const leg = r.check(attack);
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /Ranged Basic Attack needs a ranged or thrown weapon in hand \(Longsword has no range\)/.test(x)), leg.reasons.join('; '));
    const card = viewFor(r.state, 'party').combatants.find(c => c.id === 'grabby')!.powers!.find(p => p.id === 'synth-rba')!;
    assert.equal(card.usable, false);
    assert.match(card.whyNot ?? '', /needs a ranged or thrown weapon in hand/);
  });

  it('drawing a sling binds it: the sling\'s range, Dexterity + proficiency + enhancement, the sling\'s die', () => {
    const r = grabby(LONGSWORD);
    r.do({ type: 'SwapWeapon', actorId: 'grabby', weapon: SLING, offHand: null });
    const card = rbaOf(r);
    assert.deepEqual(card.area, { kind: 'ranged', range: 10, long: 20, weapon: true });
    assert.equal(card.attack!.bonus, 0 + 2 + 2 + 1, 'half level 0 + Dex 14 (+2) + sling proficiency 2 + enhancement 1');
    r.d20(15);
    const events = r.do(attack);
    const dmg = evs(events, 'RollMade').find(e => e.kind === 'damage');
    assert.equal(dmg?.expr, '1d6+3', 'the sling\'s d6 + its +1 + Dex 2');
  });

  it('putting the sling away refuses it again, and the last binding is kept for the next draw', () => {
    const r = grabby(SLING);
    assert.equal(r.check(attack).legal, true);
    r.do({ type: 'SwapWeapon', actorId: 'grabby', weapon: LONGSWORD, offHand: null });
    assert.equal(r.check(attack).legal, false);
    assert.equal(rangedBasicRefusal(r.at('grabby'), rbaOf(r)), 'Ranged Basic Attack needs a ranged or thrown weapon in hand (Longsword has no range)');
  });

  it('a heavy thrown weapon throws off Strength at its own range (PH p.218)', () => {
    const r = grabby(HANDAXE);
    const card = rbaOf(r);
    assert.deepEqual(card.area, { kind: 'ranged', range: 5, long: 10, weapon: true });
    assert.equal(card.attack!.bonus, 0 + 4 + 2 + 0, 'Str 18 (+4) + handaxe proficiency 2');
    const hit = card.hit[0];
    assert.equal(hit.kind === 'damage' ? hit.damage.ability : null, 'str');
  });

  it('a thrown weapon in the OFF hand is the one thrown when the main hand has no range', () => {
    const r = grabby(LONGSWORD, DAGGER);
    const card = rbaOf(r);
    assert.equal(card.attack!.hand, 'offHand');
    assert.deepEqual(card.area, { kind: 'ranged', range: 5, long: 10, weapon: true });
    assert.equal(card.attack!.bonus, 0 + 2 + 3 + 0, 'Dex 14 (+2) + dagger proficiency 3');
    r.d20(15);
    const dmg = evs(r.do(attack), 'RollMade').find(e => e.kind === 'damage');
    assert.equal(dmg?.expr, '1d4+2', 'the dagger\'s d4 + Dex 2');
    // Drawing a sling into the main hand moves the card back to the main hand.
    r.endTurn(); r.untilTurn('grabby');
    r.do({ type: 'SwapWeapon', actorId: 'grabby', weapon: SLING, offHand: DAGGER });
    assert.equal(rbaOf(r).attack!.hand, undefined);
    assert.deepEqual(rbaOf(r).area, { kind: 'ranged', range: 10, long: 20, weapon: true });
  });

  it('a card without the binding (a monster\'s, a fixture\'s) is untouched by the hands', () => {
    const plain = rba(6, '1d10+3');
    assert.equal(rangedBasicRefusal({ weapon: LONGSWORD, offHand: null }, plain), null);
    bindRangedBasic(plain, SLING, null, { str: 10, con: 10, dex: 20, int: 10, wis: 10, cha: 10 });
    assert.equal(plain.attack!.bonus, 6);
  });
});

/**
 *  2. pqb5q6fXBCvLMpaQpLHJ: "Monster opening door next to me doesn't trigger my
 *     readied action to attack enemies that come within range?" Grabby readied Slash and Pummel on "an enemy comes into
 *     my reach" beside a shut door. The Kestrekel shifted up to the far side of the door — the ready went off at a
 *     creature it could not swing at through the door ("choose a target") and was lost — then opened the door and
 *     clawed him. The ready now waits for line of effect, and a door opening that puts an enemy into the reach sets it off.
 */
describe('0.8.319 #2 — a readied "an enemy comes into my reach" and a door (pqb5q6fXBCvLMpaQpLHJ)', () => {
  const walls = (): Array<{ a: { x: number; y: number }; b: { x: number; y: number } }> => {
    const out = [];
    for (let y = 0; y < 12; y++) if (y !== 5) out.push({ a: { x: 5, y }, b: { x: 6, y } });
    return out;
  };
  const DOOR = { id: 'door', cells: [] as Array<{ x: number; y: number }>, edge: { a: { x: 5, y: 5 }, b: { x: 6, y: 5 } }, state: 'closed' as const };
  function doorway(kesAt: { x: number; y: number }, extra: Parameters<typeof monster>[1][] = []): Runner {
    const r = runner(encounter({
      battlefield: arena(12, 12, { walls: walls(), doors: [{ ...DOOR }] }),
      combatants: [
        pc('grabby', { name: 'Grabby', pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [mba(7, '1d8+4', { id: 'pw-slash', name: 'Slash and Pummel' })] }),
        monster('kes', { name: 'Kestrekel Carrion Eater', pos: { ...kesAt, elev: 0 }, initiativeBonus: 10, maxHp: 200 }),
        ...extra.map((o, i) => monster(`m${i}`, { initiativeBonus: 0, maxHp: 200, ...o })),
      ],
    }));
    r.start();
    r.do({ type: 'Ready', actorId: 'grabby', trigger: 'enemyEntersReach', powerId: 'pw-slash' } as never);
    r.endTurn();
    assert.equal(r.turn(), 'kes');
    return r;
  }

  it('stepping up behind the shut door does not spend the ready; opening the door sets it off', () => {
    const r = doorway({ x: 8, y: 5 });
    const step = r.do({ type: 'Move', actorId: 'kes', path: [{ x: 7, y: 5 }, { x: 6, y: 5 }] });
    assert.equal(evs(step, 'ReadiedTriggered').length, 0, 'no line of effect through the shut door');
    assert.ok(r.at('grabby').actions.readied, 'the ready is still held');
    r.d20(15);
    const open = r.do({ type: 'OpenDoor', actorId: 'kes', doorId: 'door' });
    assert.equal(evs(open, 'ReadiedTriggered').length, 1);
    assert.equal(r.at('grabby').actions.readied, null);
    const swing = evs(open, 'AttackDeclared').find(a => a.attackerId === 'grabby');
    assert.deepEqual(swing?.targetIds, ['kes']);
    // RC p.196: the readier moves to just before the creature whose door it was.
    assert.ok(r.state.order.indexOf('grabby') < r.state.order.indexOf('kes'));
  });

  it('an enemy already in reach with line of effect before the door opened is not the one it fires at', () => {
    // An enemy stood beside Grabby on his own side of the wall when he readied; the door opening changes nothing for it.
    const r = doorway({ x: 6, y: 5 }, [{ name: 'Goblin', pos: { x: 4, y: 5, elev: 0 } }]);
    r.d20(15);
    const open = r.do({ type: 'OpenDoor', actorId: 'kes', doorId: 'door' });
    assert.equal(evs(open, 'ReadiedTriggered').length, 1);
    assert.deepEqual(evs(open, 'AttackDeclared').find(a => a.attackerId === 'grabby')?.targetIds, ['kes']);
  });
});

/**
 *  3.5 JHJZx3oLKbH6ALC9KO4W (a level 25 dwarf paladin): "Unable to use any of the
 *     powers/abilities that let me pop up from zero." Mountainborn Tenacity ("Trigger: An attack drops you to 0 hit points
 *     or fewer", an immediate interrupt) compiled as the drop itself — fired once he was dying and unconscious, where no
 *     interrupt can be taken; it is the hit that would drop him now, the window Embers of Life uses. Return to the Living
 *     ("You regain 1 hit point and can spend four healing surges", no action) compiled to nothing: the singular "1 hit
 *     point" and a count of surges were not read. With a party of one the drop ended the delve before either could act.
 */
describe('0.8.319 #3.5 — the powers that pick a hero up from 0 (JHJZx3oLKbH6ALC9KO4W)', () => {
  const CTX = { level: 25, abilities: { str: 26, con: 18, dex: 14, int: 10, wis: 20, cha: 12 } } as never;
  const card = (over: Record<string, unknown>) => compilePcPower({
    usageRaw: null, className: 'paladin', level: 22, computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
    type: 'Utility', attackLine: null, hitLine: null, missLine: null, specialLine: null, requirementLine: null, sustainLine: null,
    target: null, attackType: 'Personal', rangeLine: 'Personal', ...over,
  } as never, CTX);
  const tenacity = () => card({ id: 'pw-mt', name: 'Mountainborn Tenacity', usage: 'Daily', actionType: 'Immediate Interrupt', keywords: ['Healing'],
    effectLine: 'You can spend a healing surge. Until the end of your next turn, you gain resistance to all damage equal to twice your Constitution modifier.',
    triggerLine: 'An attack drops you to 0 hit points or fewer.' });
  const living = () => card({ id: 'pw-rtl', name: 'Return to the Living', usage: 'Daily', actionType: 'No Action', keywords: ['Divine', 'Healing'],
    effectLine: 'You regain 1 hit point and can spend four healing surges.', triggerLine: 'You drop to 0 hit points or fewer and do not die' });
  function paladin(powers: PowerDef[]): Runner {
    const r = runner(encounter({
      combatants: [
        pc('mor', { name: 'Mor Diggums', level: 25, pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 192, surges: 10, surgeValue: 48, powers: [mba(30, '1d12+14', { id: 'pw-mba' }), ...powers] }),
        monster('blades', { name: 'Whirling Blades', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 500, powers: [mba(40, '35', { id: 'blades-hit' })] }),
      ],
      options: { autoWipe: true },
    }));
    r.start();
    r.do({ type: 'SetHp', actorId: 'host', targetId: 'mor', hp: 20 });
    return r;
  }

  it('Mountainborn Tenacity is the hit that would drop him, and he stands', () => {
    const { def, notAutomated } = tenacity();
    assert.deepEqual([def.trigger?.when, def.trigger?.who, def.trigger?.filter?.wouldDrop, def.trigger?.actionCost], ['hit', 'enemy', true, 'immediateInterrupt']);
    assert.deepEqual(notAutomated, []);
    const r = paladin([def]);
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'blades', powerId: 'blades-hit', targetIds: ['mor'] });
    assert.ok(evs(events, 'TriggerFired').some(t => t.label === 'Mountainborn Tenacity'));
    assert.equal(evs(events, 'Dying').length, 0, 'the surge and the resistance land before the damage');
    assert.equal(r.at('mor').hp, 20 + 48 - (35 - 8), '20 + a surge − (35 − resist 8)');
    assert.notEqual(r.state.phase, 'ended');
  });

  it('Return to the Living picks him up when he drops, and the delve goes on', () => {
    const { def, notAutomated } = living();
    assert.deepEqual(notAutomated, [], 'the whole Effect line is read');
    assert.deepEqual(def.trigger?.then.effects?.map(e => e.kind === 'heal' ? [e.amount ?? null, e.surge ?? false, e.surgeCount ?? 1] : e.kind), [[1, false, 1], [null, true, 4]]);
    const r = paladin([def]);
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'blades', powerId: 'blades-hit', targetIds: ['mor'] });
    assert.equal(evs(events, 'Dying').length, 1, 'he drops first — the trigger is the drop');
    assert.ok(evs(events, 'TriggerFired').some(t => t.label === 'Return to the Living'));
    assert.equal(r.at('mor').status.dying, false);
    assert.equal(r.at('mor').surges, 6, 'four surges spent');
    assert.equal(r.at('mor').hp, Math.min(192, 1 + 4 * 48));
    assert.notEqual(r.state.phase, 'ended', 'a party of one that got back up has not fallen');
  });
});
