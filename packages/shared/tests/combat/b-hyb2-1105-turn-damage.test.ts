/**
 * 0.8.351 (B-HYB2 — OWED-1105 item 26): the hybrid striker's tier damage traced through the delve's damage math.
 *
 * PRINTED TEXT (prod compendium, 2026-11-05)
 *   Attack Finesse (Hybrid Executioner) ID_CDJ_CLASS_FEATURE_40004: "once per turn you can deal 1d8 extra damage on a basic
 *     attack, assassin attack power or assassin paragon path attack power with a weapon attack using a one-handed weapon,
 *     a garrote, a blowgun, or a shortbow. The extra damage increases to 2d8 at 11th level and 3d8 at 21st level."
 *   Its heroic tier element ID_ATTACK_FINESSE_HYBRID_HEROIC_TIER carries the rules (no text):
 *     textstring "one-hand,melee basic:damage" "+1d8" condition "once per turn (Attack Finesse)" … (the nine below).
 *   Attack Finesse (Executioner) ID_FMP_CLASS_FEATURE_3533: "once per turn you can deal 1d8 extra damage with a weapon
 *     attack using a one-handed weapon, a garrote, a blowgun, or a shortbow." — tier element "one-hand:damage" …
 *
 * The channels were never read: the feature's sentence was a NOTED line on every executioner's seat (the hybrid's even
 * "builder side"), so no hit carried the 1d8. Now: one hit trigger per (attack scope), every one keyed to the label, so
 * the dice land ONCE a turn, and only on the attacks and weapons the data names.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/b-hyb2-1105-turn-damage.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { turnDamageChannelsFrom, turnDamageTriggers } from '../../src/combat/turnDamageChannels.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { EncounterSetup, MonsterSetup, PcSetup, PowerDef, WeaponInfo } from '../../src/combat/types.js';
import { arena, dagger, evs, greataxe, mba, monster, pc, power, runner, type Runner } from './harness.js';

const ts = (name: string, value: string, extra: Record<string, string> = {}) =>
  ({ tag: 'textstring', attrs: { name, value, condition: 'once per turn (Attack Finesse)', ...extra } });

/** The prod rules of the two heroic tier elements, verbatim. */
const HYBRID_HEROIC = {
  name: 'Attack Finesse (Hybrid Executioner - Heroic)',
  rules: [
    ts('one-hand,melee basic:damage', '+1d8'), ts('one-hand,ranged basic:damage', '+1d8'),
    ts('Garrote,melee basic:damage', '+1d8'), ts('Blowgun,ranged basic:damage', '+1d8'), ts('Shortbow,ranged basic:damage', '+1d8'),
    ts('ID_FMP_CLASS_466,Garrote:damage', '+1d8'), ts('ID_FMP_CLASS_466,Blowgun:damage', '+1d8'),
    ts('ID_FMP_CLASS_466,Shortbow:damage', '+1d8'), ts('ID_FMP_CLASS_466,one-hand:damage', '+1d8'),
  ],
};
const FULL_HEROIC = {
  name: 'Attack Finesse (Executioner - Heroic)',
  rules: [
    ts('one-hand:damage', '+1d8'), ts('Garrote:damage', '+1d8'), ts('Blowgun:damage', '+1d8'), ts('Shortbow:damage', '+1d8'),
    ts('Kusari-gama:damage', '+1d8', { requires: 'Way of the Ninja' }),
  ],
};
const className = (id: string) => (id === 'ID_FMP_CLASS_466' ? 'Assassin' : null);

const garrote: WeaponInfo = { name: 'Garrote', dieExpr: '1d4', groups: ['unarmed'], properties: [], twoHanded: true };

const weaponPower = (name: string, cls: string, bonus = 8): PowerDef => power({
  id: name.toLowerCase().replace(/[^a-z]+/g, '-'), name, className: cls, keywords: ['weapon'], usage: { kind: 'atWill' },
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
  attack: { vs: 'ac', bonus, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { dice: '1d4+4', type: [] } }],
});

function board(hero: Partial<PcSetup>): { r: Runner; setup: EncounterSetup } {
  const combatants: Array<PcSetup | MonsterSetup> = [
    pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, ...hero }),
    monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 400, defenses: { ac: 10, fortitude: 10, reflex: 10, will: 10 } }),
  ];
  const setup = {
    seed: 1105, battlefield: arena(12, 12), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
  } as EncounterSetup;
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}

const finesse = (events: ReturnType<Runner['do']>) => evs(events, 'TriggerFired').filter(t => t.label === 'Attack Finesse');

function replayOk(b: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
  assert.deepEqual(rep.state, b.r.state);
  assert.equal(rep.rolls.used, rep.rolls.recorded);
}

describe('B-HYB2: the channels read off the prod tier rules', () => {
  it('the hybrid\'s nine alternatives become three triggers — melee basic, ranged basic, assassin powers — one receipt', () => {
    const ch = turnDamageChannelsFrom([HYBRID_HEROIC], className, () => false);
    assert.equal(ch.length, 9);
    const trig = turnDamageTriggers(ch);
    assert.equal(trig.length, 3);
    assert.deepEqual(trig.map(t => [t.filter?.basic ?? null, t.filter?.powerClass ?? null, t.filter?.weaponOneHanded ?? false, t.filter?.weaponName ?? []]), [
      ['melee', null, true, ['garrote']],
      ['ranged', null, true, ['blowgun', 'shortbow']],
      [null, ['assassin'], true, ['garrote', 'blowgun', 'shortbow']],
    ]);
    assert.ok(trig.every(t => t.feature === 'turnDamage:attack finesse' && t.filter?.oncePerTurn && t.then.extraDamage?.dice === '1d8'));
  });
  it('the full executioner\'s rules are one trigger (any weapon attack); Kusari-gama waits for Way of the Ninja', () => {
    const without = turnDamageTriggers(turnDamageChannelsFrom([FULL_HEROIC], className, () => false));
    assert.equal(without.length, 1);
    assert.deepEqual(without[0].filter?.weaponName, ['garrote', 'blowgun', 'shortbow']);
    assert.equal(without[0].filter?.basic, undefined);
    const ninja = turnDamageTriggers(turnDamageChannelsFrom([FULL_HEROIC], className, req => req === 'Way of the Ninja'));
    assert.deepEqual(ninja[0].filter?.weaponName, ['garrote', 'blowgun', 'shortbow', 'kusari-gama']);
  });
  it('an alternative with an atom it cannot read (an unknown class id, a keyword) is dropped, never widened', () => {
    assert.equal(turnDamageChannelsFrom([{ name: 'x', rules: [ts('ID_FMP_CLASS_9999,one-hand:damage', '+1d8')] }], className, () => true).length, 0);
    assert.equal(turnDamageChannelsFrom([{ name: 'x', rules: [ts('fire,one-hand:damage', '+1d8')] }], className, () => true).length, 0);
    assert.equal(turnDamageChannelsFrom([{ name: 'x', rules: [{ tag: 'textstring', attrs: { name: 'one-hand:damage', value: '+1d8' } }] }], className, () => true).length, 0, 'no "once per turn (…)" — not this reader\'s');
  });
});

describe('B-HYB2: a hybrid executioner\'s Attack Finesse in the delve — once a turn, on the right attack', () => {
  const hybridTriggers = () => turnDamageTriggers(turnDamageChannelsFrom([HYBRID_HEROIC], className, () => false));
  const powers = () => [mba(8, '1d4+4', { id: 'mba' }), weaponPower('Quick Lunge', 'Assassin'), weaponPower('Cleave', 'Fighter')];

  it('a melee basic attack with a dagger lands the 1d8 once; a second hit the same turn (an action point) does not (replays)', () => {
    const b = board({ className: 'hybrid', weapon: dagger, powers: powers(), triggers: hybridTriggers() });
    assert.equal(b.r.turn(), 'hero');
    b.r.d20(15);
    const first = b.r.do({ type: 'Attack', actorId: 'hero', powerId: 'mba', targetIds: ['orc'] });
    assert.equal(finesse(first).length, 1, 'Attack Finesse on the first hit');
    const hp1 = b.r.at('orc').hp;
    b.r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    b.r.d20(15);
    const second = b.r.do({ type: 'Attack', actorId: 'hero', powerId: 'mba', targetIds: ['orc'] });
    assert.equal(evs(second, 'AttackResolved')[0]?.outcome === 'hit' || evs(second, 'AttackResolved')[0]?.outcome === 'crit', true);
    assert.equal(finesse(second).length, 0, 'not twice in one turn');
    assert.ok(b.r.at('orc').hp < hp1);
    replayOk(b);
  });

  it('the extra die is rolled into the hit: queued 8 on the d8 adds 8 to the damage', () => {
    const run = (withFinesse: boolean) => {
      const b = board({ className: 'hybrid', weapon: dagger, powers: [mba(8, '1d4+4', { id: 'mba' })], triggers: withFinesse ? hybridTriggers() : [] });
      b.r.d20(15).die(4, 2).die(8, 8);
      b.r.do({ type: 'Attack', actorId: 'hero', powerId: 'mba', targetIds: ['orc'] });
      return 400 - b.r.at('orc').hp;
    };
    assert.equal(run(true) - run(false), 8);
  });

  it('a Fighter power swung with the same dagger gets nothing — the hybrid\'s Attack Finesse is basic attacks and assassin powers', () => {
    const b = board({ className: 'hybrid', weapon: dagger, powers: powers(), triggers: hybridTriggers() });
    b.r.d20(15);
    const ev = b.r.do({ type: 'Attack', actorId: 'hero', powerId: powers()[2].id, targetIds: ['orc'] });
    assert.equal(finesse(ev).length, 0);
  });

  it('an assassin power with the dagger gets it', () => {
    const b = board({ className: 'hybrid', weapon: dagger, powers: powers(), triggers: hybridTriggers() });
    b.r.d20(15);
    const ev = b.r.do({ type: 'Attack', actorId: 'hero', powerId: powers()[1].id, targetIds: ['orc'] });
    assert.equal(finesse(ev).length, 1);
  });

  it('a melee basic attack with a two-handed greataxe gets nothing; with a garrote (two-handed, but named) it does', () => {
    const axe = board({ className: 'hybrid', weapon: greataxe, powers: [mba(8, '1d12+4', { id: 'mba' })], triggers: hybridTriggers() });
    axe.r.d20(15);
    assert.equal(finesse(axe.r.do({ type: 'Attack', actorId: 'hero', powerId: 'mba', targetIds: ['orc'] })).length, 0);
    const g = board({ className: 'hybrid', weapon: garrote, powers: [mba(8, '1d4+4', { id: 'mba' })], triggers: hybridTriggers() });
    g.r.d20(15);
    assert.equal(finesse(g.r.do({ type: 'Attack', actorId: 'hero', powerId: 'mba', targetIds: ['orc'] })).length, 1);
  });

  it('the full executioner\'s Attack Finesse rides ANY weapon power with a one-handed weapon (the Fighter-class card too)', () => {
    const full = turnDamageTriggers(turnDamageChannelsFrom([FULL_HEROIC], className, () => false));
    const b = board({ className: 'executioner', weapon: dagger, powers: powers(), triggers: full });
    b.r.d20(15);
    assert.equal(finesse(b.r.do({ type: 'Attack', actorId: 'hero', powerId: powers()[2].id, targetIds: ['orc'] })).length, 1);
  });
});
