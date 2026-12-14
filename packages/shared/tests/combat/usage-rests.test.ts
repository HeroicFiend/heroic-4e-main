/**
 * Rules battery — power usage: at-will, encounter, daily, multi-use,
 * recharge, item dailies, consumables, Second Wind and the rests that
 * refill them.
 * Contract: ENGINE-SEMANTICS.md (Usage, rests, milestones, items).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  encounter, ev, evs, monster, noEv, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

function atk(id: string, name: string, usage: PowerDef['usage'], extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name, usage, keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat: 4, type: [] } }],
    ...extra,
  });
}

function duel(powers: PowerDef[], heroOver: Parameters<typeof pc>[1] = {}, orcOver: Parameters<typeof monster>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers, ...heroOver }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, ...orcOver }),
  ] }));
  r.start();
  return r;
}

describe('Power usage (RC p.244)', () => {
  it('an at-will power never expends', () => {
    // GIVEN
    const r = duel([atk('pw-aw', 'Cleave', { kind: 'atWill' })]);
    // WHEN
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-aw', targetIds: ['orc'] });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-aw', targetIds: ['orc'] });
    // THEN
    noEv(events, 'PowerExpended');
    assert.equal(r.at('hero').powers[0].expended, false);
  });

  it('an encounter power expends when used', () => {
    // GIVEN
    const r = duel([atk('pw-enc', 'Sure Strike', { kind: 'encounter' })]);
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-enc', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'PowerExpended').powerId, 'pw-enc');
    assert.equal(r.at('hero').powers[0].expended, true);
  });

  it('an expended encounter power cannot be used again', () => {
    // GIVEN
    const r = duel([atk('pw-enc2', 'Sure Strike', { kind: 'encounter' })]);
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-enc2', targetIds: ['orc'] });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-enc2', targetIds: ['orc'] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /expended|used/i);
  });

  it('a daily power expends when used', () => {
    // GIVEN
    const r = duel([atk('pw-daily', 'Villain Ender', { kind: 'daily' })]);
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-daily', targetIds: ['orc'] });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    // WHEN
    const res = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-daily', targetIds: ['orc'] });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.equal(r.at('hero').powers[0].expended, true);
  });

  it('an encounter power with two uses tracks usesLeft', () => {
    // GIVEN
    const r = duel([atk('pw-twouse', 'Twin Bolt', { kind: 'encounter', uses: 2 })]);
    assert.equal(r.at('hero').powers[0].usesLeft, 2);
    // WHEN
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-twouse', targetIds: ['orc'] });
    // THEN
    assert.equal(r.at('hero').powers[0].usesLeft, 1);
    assert.equal(r.at('hero').powers[0].expended, false);
    noEv(events, 'PowerExpended');
  });

  it('the second use of a two-use encounter power expends it', () => {
    // GIVEN
    const r = duel([atk('pw-twouse2', 'Twin Bolt', { kind: 'encounter', uses: 2 })]);
    r.d20(15, 15);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-twouse2', targetIds: ['orc'] });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    // WHEN
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-twouse2', targetIds: ['orc'] });
    // THEN
    assert.equal(ev(events, 'PowerExpended').powerId, 'pw-twouse2');
    assert.equal(r.at('hero').powers[0].usesLeft, 0);
    assert.equal(r.at('hero').powers[0].expended, true);
  });
});

describe('Recharge powers (MM p.7)', () => {
  function dragon(rechargeValue = 5): Runner {
    const breath = power({
      id: 'pw-breath', name: 'Breath Weapon', usage: { kind: 'recharge', value: rechargeValue },
      area: { kind: 'closeBlast', size: 3 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 8, kind: 'close' },
      hit: [{ kind: 'damage', damage: { flat: 8, type: ['acid'] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 200 }),
      monster('drake', {
        pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200,
        powers: [atk('pw-claw', 'Claw', { kind: 'atWill' }, { basic: 'melee' }), breath],
        expendedPowerIds: ['pw-breath'],
      }),
    ] }));
    r.start();
    return r;
  }

  it('a recharge 5 power comes back on a d6 roll of 5', () => {
    // GIVEN
    const r = dragon();
    // WHEN
    r.die(6, 5);
    const events = r.endTurn();
    // THEN
    assert.equal(evs(events, 'RollMade').some(x => x.kind === 'recharge'), true);
    const recharged = ev(events, 'PowerRecharged');
    assert.equal(recharged.powerId, 'pw-breath');
    assert.equal(recharged.reason, 'roll');
    assert.equal(r.at('drake').powers[1].expended, false);
  });

  it('a recharge 5 power comes back on a d6 roll of 6', () => {
    // GIVEN
    const r = dragon();
    // WHEN
    r.die(6, 6);
    const events = r.endTurn();
    // THEN
    assert.equal(ev(events, 'PowerRecharged').powerId, 'pw-breath');
  });

  it('a recharge 5 power stays expended on a d6 roll of 4', () => {
    // GIVEN
    const r = dragon();
    // WHEN
    r.die(6, 4);
    const events = r.endTurn();
    // THEN
    const failed = ev(events, 'RechargeFailed');
    assert.equal(failed.powerId, 'pw-breath');
    assert.equal(failed.natural, 4);
    assert.equal(failed.needed, 5);
    assert.equal(r.at('drake').powers[1].expended, true);
  });

  it('a rechargeOther effect brings a named power back and uses it at once', () => {
    // GIVEN — the bloodied-breath shape
    const breath = power({
      id: 'pw-bbreath', name: 'Breath Weapon', usage: { kind: 'recharge', value: 5 },
      area: { kind: 'closeBlast', size: 3 }, targets: { count: 'each', filter: 'enemy' },
      attack: { vs: 'ref', bonus: 20, kind: 'close' },
      hit: [{ kind: 'damage', damage: { flat: 8, type: ['acid'] } }],
    });
    const r = runner(encounter({ combatants: [
      pc('hero', {
        pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 200,
        powers: [atk('pw-hit', 'Big Hit', { kind: 'atWill' }, { hit: [{ kind: 'damage', damage: { flat: 60, type: [] } }] })],
      }),
      monster('drake', {
        pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 100,
        powers: [atk('pw-claw2', 'Claw', { kind: 'atWill' }, { basic: 'melee' }), breath],
        expendedPowerIds: ['pw-bbreath'],
        passives: {
          triggers: [{
            when: 'firstBloodied', who: 'self', actionCost: 'free', auto: true, label: 'Bloodied Breath',
            then: { effects: [{ kind: 'rechargeOther', powerName: 'Breath Weapon', use: true }] },
          }],
        },
      }),
    ] }));
    r.start();
    // WHEN
    r.d20(15, 15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-hit', targetIds: ['drake'] });
    // THEN
    assert.equal(ev(events, 'PowerRecharged').powerId, 'pw-bbreath');
    assert.equal(evs(events, 'PowerUsed').some(p => p.powerId === 'pw-bbreath'), true);
  });
});

describe('Item daily powers and milestones (RC p.259)', () => {
  const itemPower = (id: string, name: string) => power({
    id, name, usage: { kind: 'itemDaily' }, action: 'free',
    area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
    effect: [{ kind: 'heal', tempHp: 5, who: 'self' }],
  });

  it('an item daily power may be used once', () => {
    // GIVEN
    const r = duel([itemPower('pw-item-a', 'Cloak of Resistance'), itemPower('pw-item-b', 'Amulet of Warding')]);
    // WHEN
    const events = r.do({ type: 'UseItemPower', actorId: 'hero', powerId: 'pw-item-a' });
    // THEN
    assert.equal(ev(events, 'PowerExpended').powerId, 'pw-item-a');
    assert.equal(r.at('hero').usage.itemDailiesUsed, 1);
  });

  it('a second item daily power is illegal on the same budget', () => {
    // GIVEN
    const r = duel([itemPower('pw-item-c', 'Cloak of Resistance'), itemPower('pw-item-d', 'Amulet of Warding')]);
    r.do({ type: 'UseItemPower', actorId: 'hero', powerId: 'pw-item-c' });
    // WHEN
    const res = r.tryDo({ type: 'UseItemPower', actorId: 'hero', powerId: 'pw-item-d' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /item|daily|milestone/i);
  });

  it('a milestone grants another item daily use', () => {
    // GIVEN
    const r = duel([itemPower('pw-item-e', 'Cloak of Resistance'), itemPower('pw-item-f', 'Amulet of Warding')]);
    r.do({ type: 'UseItemPower', actorId: 'hero', powerId: 'pw-item-e' });
    // WHEN
    const milestone = r.do({ type: 'Milestone', actorId: 'host' });
    const res = r.tryDo({ type: 'UseItemPower', actorId: 'hero', powerId: 'pw-item-f' });
    // THEN
    assert.equal(ev(milestone, 'Milestone').count, 1);
    assert.equal(res.legality.legal, true);
  });

  it('a milestone also grants an action point', () => {
    // GIVEN
    const r = duel([itemPower('pw-item-g', 'Cloak of Resistance')], { actionPoints: 1 });
    // WHEN
    r.do({ type: 'Milestone', actorId: 'host' });
    // THEN
    assert.equal(r.at('hero').actions.actionPoints, 2);
  });
});

describe('Consumables (RC p.259)', () => {
  it('drinking a potion of healing spends a surge and heals its amount', () => {
    // GIVEN
    const r = duel([atk('pw-x', 'Strike', { kind: 'atWill' })], {
      maxHp: 31, hp: 10, surges: 11,
      consumables: [{ id: 'con-potion', name: 'Potion of Healing', kind: 'potionHealing', amount: 10, uses: 1, inHand: true /* 0.8.317 r2: RC p.244 potion in hand */ }],
    });
    // WHEN
    const events = r.do({ type: 'DrinkPotion', actorId: 'hero', consumableId: 'con-potion' });
    // THEN
    const used = ev(events, 'PotionUsed');
    assert.equal(used.name, 'Potion of Healing');
    assert.equal(used.hpAfter, 20);
    assert.equal(r.at('hero').surges, 10);
    assert.equal(r.at('hero').actions.minor, 0);
  });

  it('drinking a potion is illegal with no healing surges left', () => {
    // GIVEN
    const r = duel([atk('pw-y', 'Strike', { kind: 'atWill' })], {
      maxHp: 31, hp: 10, surges: 0,
      consumables: [{ id: 'con-potion2', name: 'Potion of Healing', kind: 'potionHealing', amount: 10, uses: 1, inHand: true /* 0.8.317 r2: RC p.244 potion in hand */ }],
    });
    // WHEN
    const res = r.tryDo({ type: 'DrinkPotion', actorId: 'hero', consumableId: 'con-potion2' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /surge/i);
  });

  it('a consumable with no uses left cannot be drunk again', () => {
    // GIVEN
    const r = duel([atk('pw-z', 'Strike', { kind: 'atWill' })], {
      maxHp: 31, hp: 10, surges: 11,
      consumables: [{ id: 'con-potion3', name: 'Potion of Healing', kind: 'potionHealing', amount: 10, uses: 1, inHand: true /* 0.8.317 r2: RC p.244 potion in hand */ }],
    });
    r.do({ type: 'DrinkPotion', actorId: 'hero', consumableId: 'con-potion3' });
    // WHEN
    const res = r.tryDo({ type: 'DrinkPotion', actorId: 'hero', consumableId: 'con-potion3' });
    // THEN
    assert.equal(res.legality.legal, false);
  });
});

describe('Second Wind (RC p.246)', () => {
  it('Second Wind spends a surge and heals the surge value', () => {
    // GIVEN — surge value 7
    const r = duel([atk('pw-sw', 'Strike', { kind: 'atWill' })], { maxHp: 31, hp: 10, surges: 11 });
    // WHEN
    const events = r.do({ type: 'SecondWind', actorId: 'hero' });
    // THEN
    const sw = ev(events, 'SecondWind');
    assert.equal(sw.amount, 7);
    assert.equal(sw.hpAfter, 17);
    assert.equal(r.at('hero').surges, 10);
    assert.equal(r.at('hero').history.secondWindUsed, true);
  });

  it('Second Wind may be used only once per encounter', () => {
    // GIVEN
    const r = duel([atk('pw-sw2', 'Strike', { kind: 'atWill' })], { maxHp: 31, hp: 10, surges: 11 });
    r.do({ type: 'SecondWind', actorId: 'hero' });
    r.endTurn();
    r.untilTurn('hero');
    // WHEN
    const res = r.tryDo({ type: 'SecondWind', actorId: 'hero' });
    // THEN
    assert.equal(res.legality.legal, false);
    assert.match(res.legality.reasons.join(' | '), /once|encounter|already/i);
  });

  it('a short rest makes Second Wind available again', () => {
    // GIVEN
    const r = duel([atk('pw-sw3', 'Strike', { kind: 'atWill' })], { maxHp: 31, hp: 10, surges: 11 });
    r.do({ type: 'SecondWind', actorId: 'hero' });
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    // WHEN
    r.do({ type: 'ShortRest', actorId: 'host' });
    // THEN
    assert.equal(r.at('hero').history.secondWindUsed, false);
  });
});

describe('Rests refill usage', () => {
  it('a short rest restores encounter powers but not dailies', () => {
    // GIVEN
    const r = duel([
      atk('pw-rest-enc', 'Sure Strike', { kind: 'encounter' }),
      atk('pw-rest-daily', 'Villain Ender', { kind: 'daily' }),
    ], { expendedPowerIds: ['pw-rest-enc', 'pw-rest-daily'] });
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    // WHEN
    r.do({ type: 'ShortRest', actorId: 'host' });
    // THEN
    assert.equal(r.at('hero').powers[0].expended, false);
    assert.equal(r.at('hero').powers[1].expended, true);
  });

  it('an extended rest restores daily powers too', () => {
    // GIVEN
    const r = duel([
      atk('pw-rest-enc2', 'Sure Strike', { kind: 'encounter' }),
      atk('pw-rest-daily2', 'Villain Ender', { kind: 'daily' }),
    ], { expendedPowerIds: ['pw-rest-enc2', 'pw-rest-daily2'] });
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    // WHEN
    r.do({ type: 'ExtendedRest', actorId: 'host' });
    // THEN
    assert.equal(r.at('hero').powers[0].expended, false);
    assert.equal(r.at('hero').powers[1].expended, false);
  });

  it('an extended rest resets action points to one (RC p.259)', () => {
    // GIVEN
    const r = duel([atk('pw-ap', 'Strike', { kind: 'atWill' })], { actionPoints: 1 });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    // WHEN
    r.do({ type: 'ExtendedRest', actorId: 'host' });
    // THEN
    assert.equal(r.at('hero').actions.actionPoints, 1);
    assert.equal(r.at('hero').actions.apUsedThisEncounter, false);
  });
});
