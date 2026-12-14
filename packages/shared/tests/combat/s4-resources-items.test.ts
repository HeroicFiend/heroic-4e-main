/**
 * Rules battery — Update 1, Session S4 (Phase 4): resources, usage, pools and
 * items on the bar, in the engine.
 *
 * Each row: one phrase family reaching the board — the item-daily budget
 * against milestones, a consumable's charges (spent for the run, never
 * refilled by a night's sleep), an oil applied to a weapon whose rider waits
 * for the next hit with it, the psionic pool paying for an augment tier that
 * REPLACES the base card's lines, the refunds a card prints ("reliable", "not
 * expended on a kill"), powers regained and extra uses granted, a cost the
 * subject may pay as a temporary card on its bar, a roll table, a skill check
 * inside a power, and the weapon properties the item data carries (versatile,
 * defensive, thrown, load).
 *
 * Contract: ENGINE-SEMANTICS.md §3.13 + the S4 section, and the S4 stage 1/2
 * contract in plans/proving-grounds/coverage/s4-notes.md.
 *
 * Run: npx tsx --test packages/shared/tests/combat/s4-resources-items.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import {
  arena, encounter, ev, evs, monster, pc, power, runner,
  type PowerDef, type Runner,
} from './harness.js';
import type { Effect, PcSetup, WeaponInfo } from '../../src/combat/index.js';
import { rangedBasicFromWeapon } from '../../src/combat/setup.js';
import { weaponPropertiesFrom } from '../../src/combat/compileItemPower.js';

const AB = { str: 18, con: 16, dex: 16, int: 10, wis: 12, cha: 20 };

/** Hero at (2,2) acting first, orc at (3,2) — the S3 duel, with the pools S4 adds. */
function duel(powers: PowerDef[], heroOver: Partial<PcSetup> = {}, orcOver: Partial<ReturnType<typeof monster>> = {}): Runner {
  const r = runner(encounter({
    combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, abilities: AB, powers, ...heroOver }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 }, ...orcOver }),
    ],
  }));
  r.start();
  return r;
}

/** A melee weapon attack that always hits (bonus +20 against AC 10). */
function strike(id: string, extra: Partial<PowerDef> = {}): PowerDef {
  return power({
    id, name: extra.name ?? 'Strike', keywords: extra.keywords ?? ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 20, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }],
    ...extra,
  });
}

/** A minor-action utility that applies its effects to the user. */
function selfUtility(id: string, name: string, effect: Effect[], extra: Partial<PowerDef> = {}): PowerDef {
  return power({ id, name, kind: 'utility', action: 'minor', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, effect, ...extra });
}

const damageEvents = (events: ReturnType<Runner['do']>) => evs(events, 'DamageApplied');

// ── Item powers, milestones and consumables ──────────────────────────────

describe('S4 — the item-daily budget and the milestone that refills it', () => {
  it('one item daily use before a milestone, a second after it', () => {
    // GIVEN a magic item's daily power on the bar.
    const bracers = selfUtility('pw-bracers', 'Bracers of Archery (power)', [{ kind: 'attackBonus', value: 2, duration: 'eont', who: 'self' }], { usage: { kind: 'itemDaily' } });
    const r = duel([bracers, strike('pw-swing')]);
    // WHEN the first use is made.
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-bracers' });
    assert.equal(r.at('hero').usage.itemDailiesUsed, 1);
    // THEN a second use is refused for want of budget…
    const again = r.check({ type: 'UsePower', actorId: 'hero', powerId: 'pw-bracers' });
    assert.equal(again.legal, false);
    assert.ok(again.reasons.some(x => /item daily/.test(x)), again.reasons.join('|'));
    // …until a milestone hands the party another use.
    r.do({ type: 'Milestone', actorId: 'host' });
    assert.equal(r.at('hero').usage.milestones, 1);
    // The card itself was expended; the item-daily BUDGET is what the milestone moves.
    assert.equal(r.at('hero').powers.find(p => p.def.id === 'pw-bracers')!.expended, true);
  });
});

describe('S4 — consumables count charges, and a spent one is gone for the run', () => {
  const potion = (id: string, charges: number): PowerDef => selfUtility(id, 'Potion of Healing', [
    { kind: 'consume', what: 'potion', applyTo: 'self' },
    { kind: 'heal', amount: 10, who: 'self' },
  ], { usage: { kind: 'consumable', charges, consume: 'drink' } });

  it('a potion drunk spends its charge, heals, and says so', () => {
    const r = duel([potion('pw-potion', 1), strike('pw-swing')], { maxHp: 40, hp: 12 });
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-potion' });
    assert.equal(ev(events, 'Healed').amount, 10);
    assert.ok(evs(events, 'Note').some(n => /drinks Potion of Healing/.test(n.text)), 'the log says the potion was drunk');
    const inst = r.at('hero').powers.find(p => p.def.id === 'pw-potion')!;
    assert.equal(inst.usesLeft, 0);
    assert.equal(inst.expended, true);
  });

  it('a two-charge flask is used twice, and the second use expends it', () => {
    const r = duel([potion('pw-flask', 2), strike('pw-swing')], { maxHp: 60, hp: 12 });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-flask' });
    assert.equal(r.at('hero').powers[0].usesLeft, 1);
    assert.equal(r.at('hero').powers[0].expended, false);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-flask' });
    assert.equal(r.at('hero').powers[0].usesLeft, 0);
    assert.equal(r.at('hero').powers[0].expended, true);
  });

  it('an extended rest refills the day\'s powers but never the potion that was drunk', () => {
    const daily = strike('pw-daily', { name: 'Villain\'s Menace', usage: { kind: 'daily' } });
    const r = duel([potion('pw-potion', 1), daily], { maxHp: 40, hp: 12 });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-potion' });
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-daily', targetIds: ['orc'] });
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    // WHEN the party sleeps.
    r.do({ type: 'ExtendedRest', actorId: 'host' });
    // THEN the daily is back and the potion is not.
    assert.equal(r.at('hero').powers.find(p => p.def.id === 'pw-daily')!.expended, false);
    const p = r.at('hero').powers.find(x => x.def.id === 'pw-potion')!;
    assert.equal(p.expended, true);
    assert.equal(p.usesLeft, 0);
  });
});

describe('S4 — an oil applied to a weapon rides the next hit with it, once', () => {
  const whetstone = selfUtility('pw-stone', 'Augmenting Whetstone', [
    // The fix stage: the grammar names the riders on the consume itself; the engine no longer folds
    // whatever follows a consume (an Augmenting Whetstone's standing enhancement is not a next-hit rider).
    { kind: 'consume', what: 'oil', applyTo: 'weapon', riders: [{ kind: 'damage', damage: { dice: '1d6', type: ['fire'] }, who: 'target' }] },
  ], { usage: { kind: 'consumable', charges: 1, consume: 'apply' } });

  it('the rider lands on the first hit with the coated weapon and not on the second', () => {
    // GIVEN a whetstone applied to the hero's longsword.
    const r = duel([whetstone, strike('pw-swing')]);
    const applied = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-stone' });
    assert.ok(evs(applied, 'Note').some(n => /applies Augmenting Whetstone to Longsword/.test(n.text)));
    assert.ok(r.at('hero').conditions.some(c => c.data?.trigger?.filter?.weaponName?.includes('longsword')), 'the coating waits on the weapon');
    // WHEN the first swing hits.
    r.d20(15); r.die(8, 5); r.die(6, 4);
    const first = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-swing', targetIds: ['orc'] });
    // THEN the weapon damage and the coating's own packet both land.
    assert.equal(damageEvents(first).length, 2, 'the coating is a packet of its own on the hit');
    assert.deepEqual(damageEvents(first)[1].damageType, ['fire']);
    // WHEN a second swing hits later in the same encounter.
    r.endTurn(); r.untilTurn('hero');
    r.d20(15); r.die(8, 6);
    const second = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-swing', targetIds: ['orc'] });
    // THEN the coating is spent: one packet only.
    assert.equal(damageEvents(second).length, 1, 'the coating is gone after the hit it rode');
  });
});

// ── Power points and augments ────────────────────────────────────────────

/** Dishearten-shaped: the base Hit line, and a 2-point tier that REPLACES it. */
function augmentable(id: string): PowerDef {
  return {
    ...strike(id, { name: 'Mind Thrust', keywords: ['psionic', 'implement', 'augmentable'], usage: { kind: 'atWill', pool: 'pp' } }),
    hit: [{ kind: 'damage', damage: { dice: '1d6', type: ['psychic'] } }],
    augments: [
      { cost: 1, hit: [{ kind: 'damage', damage: { dice: '2d6', type: ['psychic'] } }] },
      { cost: 2, hit: [{ kind: 'damage', damage: { dice: '3d6', type: ['psychic'] } }, { kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' }] },
    ],
  };
}

describe('S4 — the psionic pool pays for an augment, and the tier replaces the card', () => {
  it('augment 2 spends 2 power points and its Hit line is the one that resolves', () => {
    const r = duel([augmentable('pw-mind')], { powerPoints: 4 });
    assert.equal(r.at('hero').usage.pools?.pp, 4);
    r.d20(15); r.die(6, 4, 4, 4);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mind', targetIds: ['orc'], options: { augment: 2 } });
    assert.equal(ev(events, 'DamageApplied').amount, 12, '3d6 from the tier, not the base 1d6');
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'dazed'), 'the tier\'s own rider landed');
    assert.equal(r.at('hero').usage.pools?.pp, 2);
  });

  it('augment 0 is the base card and costs nothing', () => {
    const r = duel([augmentable('pw-mind')], { powerPoints: 4 });
    r.d20(15); r.die(6, 5);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mind', targetIds: ['orc'], options: { augment: 0 } });
    assert.equal(ev(events, 'DamageApplied').amount, 5, 'the base 1d6');
    assert.equal(r.at('hero').usage.pools?.pp, 4);
    assert.equal(r.at('hero').powers[0].expended, false, 'an augmentable at-will never expends');
  });

  it('an augment the pool cannot afford is refused before any roll', () => {
    // GIVEN a pool with a single point left.
    const r = duel([augmentable('pw-mind')], { powerPoints: 1 });
    r.d20(15); r.die(6, 3, 3);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-mind', targetIds: ['orc'], options: { augment: 1 } });
    assert.equal(r.at('hero').usage.pools?.pp, 0);
    r.endTurn(); r.untilTurn('hero');
    // WHEN the same 1-point augment is asked for with nothing in the pool.
    const leg = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-mind', targetIds: ['orc'], options: { augment: 1 } });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /costs 1; hero has 0/.test(x)), leg.reasons.join('|'));
    // …and the unaugmented card is still legal.
    assert.equal(r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-mind', targetIds: ['orc'] }).legal, true);
  });

  it('a cost the card does not print is refused', () => {
    const r = duel([augmentable('pw-mind')], { powerPoints: 9 });
    const leg = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-mind', targetIds: ['orc'], options: { augment: 6 } });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /no augment at 6 power points/.test(x)), leg.reasons.join('|'));
  });

  it('a short rest refills the pool to what the build carries; poolChange clamps at both ends', () => {
    // GIVEN a hero out of combat with a 4-point pool (rests are illegal in a fight).
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, abilities: AB, powerPoints: 4, powers: [augmentable('pw-mind')] }),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 } }),
    ] }));
    assert.equal(r.at('hero').usage.poolMax?.pp, 4);
    // WHEN more is spent than the pool holds.
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'poolChange', pool: 'pp', change: -9, who: 'self' } });
    assert.equal(r.at('hero').usage.pools?.pp, 0, 'a pool never goes below zero');
    // …and when more is regained than it can hold.
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'poolChange', pool: 'pp', change: 99, who: 'self' } });
    assert.equal(r.at('hero').usage.pools?.pp, 4, 'a pool never goes above its maximum');
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'poolChange', pool: 'pp', change: -3, who: 'self' } });
    assert.equal(r.at('hero').usage.pools?.pp, 1);
    // WHEN the party takes a short rest.
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(r.at('hero').usage.pools?.pp, 4, 'power points come back on a short rest');
  });
});

// ── Refunds, regains and extra uses ──────────────────────────────────────

describe('S4 — the refunds a card prints, answered once the outcome is known', () => {
  const reliable = (id: string): PowerDef => ({
    ...strike(id, { name: 'Brute Strike', usage: { kind: 'daily', reliable: true } }),
    notExpended: 'allMiss',
    attack: { vs: 'ac', bonus: 0, kind: 'melee', weapon: true },
  });

  it('a reliable daily that misses everything is not expended', () => {
    const r = duel([reliable('pw-brute')], {}, { defenses: { ac: 40, fort: 10, ref: 10, will: 10 } });
    r.d20(3);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-brute', targetIds: ['orc'] });
    assert.equal(ev(events, 'AttackResolved').outcome, 'miss');
    assert.equal(ev(events, 'PowerRecharged').reason, 'notExpended');
    assert.equal(r.at('hero').powers[0].expended, false);
  });

  it('the same daily is spent when it hits', () => {
    const r = duel([reliable('pw-brute')], {}, { defenses: { ac: 5, fort: 10, ref: 10, will: 10 } });
    r.d20(18); r.die(8, 6);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-brute', targetIds: ['orc'] });
    assert.equal(ev(events, 'AttackResolved').outcome, 'hit');
    assert.equal(evs(events, 'PowerRecharged').length, 0);
    assert.equal(r.at('hero').powers[0].expended, true);
  });

  it('"if this attack drops a target to 0 hit points, the power is not expended" refunds on a kill', () => {
    // GIVEN Dreadtheft's rule on an encounter power, and a target it can drop.
    const dread: PowerDef = { ...strike('pw-dread', { name: 'Dreadtheft', usage: { kind: 'encounter' } }), notExpended: 'kill' };
    const r = duel([dread], {}, { maxHp: 4 });
    r.d20(15); r.die(8, 8);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-dread', targetIds: ['orc'] });
    assert.equal(ev(events, 'DamageApplied').dropped, true);
    assert.equal(ev(events, 'PowerRecharged').reason, 'notExpended');
    assert.equal(r.at('hero').powers[0].expended, false);
  });

  it('the same power stays spent when the target survives', () => {
    const dread: PowerDef = { ...strike('pw-dread', { name: 'Dreadtheft', usage: { kind: 'encounter' } }), notExpended: 'kill' };
    const r = duel([dread]);
    r.d20(15); r.die(8, 3);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-dread', targetIds: ['orc'] });
    assert.equal(evs(events, 'PowerRecharged').length, 0);
    assert.equal(r.at('hero').powers[0].expended, true);
  });

  it('a daily printed with two uses per day counts them down, and an extended rest refills both', () => {
    const twice: PowerDef = strike('pw-steed', { name: 'Call Celestial Steed', usage: { kind: 'daily', uses: 2 } });
    const r = duel([twice]);
    assert.equal(r.at('hero').powers[0].usesLeft, 2);
    r.d20(15); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-steed', targetIds: ['orc'] });
    assert.equal(r.at('hero').powers[0].usesLeft, 1);
    assert.equal(r.at('hero').powers[0].expended, false);
    r.endTurn(); r.untilTurn('hero');
    r.d20(15); r.die(8, 4);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-steed', targetIds: ['orc'] });
    assert.equal(r.at('hero').powers[0].expended, true);
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'manual' });
    r.do({ type: 'ExtendedRest', actorId: 'host' });
    assert.equal(r.at('hero').powers[0].usesLeft, 2);
    assert.equal(r.at('hero').powers[0].expended, false);
  });
});

describe('S4 — powers regained and uses granted', () => {
  it('"you regain the use of this power" hands back the card it is printed on', () => {
    const oath: PowerDef = strike('pw-oath', {
      name: 'Oath of Enmity', usage: { kind: 'encounter' },
      hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }, { kind: 'regainPower', which: 'this', who: 'self' }],
    });
    const r = duel([oath]);
    r.d20(15); r.die(8, 5);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-oath', targetIds: ['orc'] });
    assert.equal(ev(events, 'PowerRecharged').reason, 'regained');
    assert.equal(r.at('hero').powers.find(p => p.def.id === 'pw-oath')!.expended, false);
  });

  it('"you regain a fighter encounter attack power you have used" takes the first spent card the filter matches', () => {
    const spent = strike('pw-steel', { name: 'Steel Serpent Strike', usage: { kind: 'encounter' }, className: 'fighter' });
    const wizardEnc = strike('pw-icy', { name: 'Icy Terrain', usage: { kind: 'encounter' }, className: 'wizard' });
    const recovery = selfUtility('pw-recovery', "Fighter's Recovery", [
      { kind: 'regainPower', which: 'any', usage: ['encounter'], powerKind: 'attack', className: 'fighter', who: 'self' },
    ], { usage: { kind: 'daily' } });
    const r = duel([wizardEnc, spent, recovery], { expendedPowerIds: ['pw-steel', 'pw-icy'] });
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-recovery' });
    const back = ev(events, 'PowerRecharged');
    assert.equal(back.powerId, 'pw-steel', 'the fighter card, not the wizard one');
    assert.ok(evs(events, 'Note').some(n => /regains Steel Serpent Strike/.test(n.text)), 'the log names which one came back');
    assert.equal(r.at('hero').powers.find(p => p.def.id === 'pw-icy')!.expended, true);
  });

  it('a regain with nothing to give back says so instead of doing nothing', () => {
    const recovery = selfUtility('pw-recovery', "Fighter's Recovery", [
      { kind: 'regainPower', which: 'any', usage: ['encounter'], who: 'self' },
    ], { usage: { kind: 'daily' } });
    const r = duel([recovery]);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-recovery' });
    assert.ok(evs(events, 'NotAutomated').some(n => /no spent power matches/.test(n.text)));
  });

  it('"gain one additional use of X for this encounter" adds a use to the named card', () => {
    const word = strike('pw-word', { name: 'Healing Word', usage: { kind: 'encounter', uses: 2 } });
    const star = selfUtility('pw-star', 'Star of Corellon', [
      { kind: 'extraUse', power: 'healing word', scope: 'encounter', who: 'self' },
    ], { usage: { kind: 'itemDaily' } });
    const r = duel([word, star]);
    assert.equal(r.at('hero').powers[0].usesLeft, 2);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-star' });
    assert.equal(r.at('hero').powers[0].usesLeft, 3);
  });
});

// ── Actions the sentence grants ──────────────────────────────────────────

describe('S4 — a cost the subject may pay is a temporary card on its bar', () => {
  const beacon = selfUtility('pw-beacon', 'Beacon of Penance', [{
    kind: 'grantedAction', action: 'minor', oncePerRound: true, who: 'self',
    duration: 'eont',
    effects: [{ kind: 'heal', amount: 10, who: 'self' }],
  }], { usage: { kind: 'daily' } });

  it('the granted card is on the bar, costs the minor it names, and is once per round', () => {
    const r = duel([beacon, strike('pw-swing')], { maxHp: 60, hp: 20 });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-beacon' });
    const granted = r.at('hero').powers.find(p => p.def.granted);
    assert.ok(granted, 'the option is a card on the bar');
    assert.equal(granted!.def.action, 'minor');
    // WHEN the hero pays the minor.
    const used = r.do({ type: 'UsePower', actorId: 'hero', powerId: granted!.def.id });
    assert.equal(ev(used, 'Healed').amount, 10);
    assert.equal(r.at('hero').actions.minor, 0);
    // THEN a second use this round is refused.
    const again = r.check({ type: 'UsePower', actorId: 'hero', powerId: granted!.def.id });
    assert.equal(again.legal, false);
    assert.ok(again.reasons.some(x => /only once per round/.test(x)), again.reasons.join('|'));
  });

  it('the card leaves the bar when its clock ends', () => {
    const r = duel([beacon, strike('pw-swing')], { maxHp: 60, hp: 20 });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-beacon' });
    const id = r.at('hero').powers.find(p => p.def.granted)!.def.id;
    // WHEN the clock ("until the end of your next turn") runs out.
    r.endTurn();          // the turn it was granted on
    r.untilTurn('hero');  // the "next turn" the clock names
    r.endTurn();
    // THEN nothing of it is left on the bar.
    assert.equal(r.at('hero').powers.some(p => p.def.id === id), false);
    assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: id }).legal, false);
  });
});

// ── Roll tables and skill checks inside a power ──────────────────────────

describe('S4 — a roll table and a skill check resolved inside a power', () => {
  it('the die is rolled, the row is logged and its effects apply', () => {
    const cosmos = selfUtility('pw-cosmos', 'Cosmos Call', [{
      kind: 'rollTable', die: '1d6', who: 'self',
      rows: [
        { min: 1, max: 2, text: 'You gain 5 temporary hit points.', effects: [{ kind: 'heal', tempHp: 5, who: 'self' }] },
        { min: 3, max: 4, text: 'You gain a +2 bonus to AC until the end of your next turn.', effects: [{ kind: 'defenseBonus', value: 2, which: ['ac'], duration: 'eont', who: 'self' }] },
        { min: 5, max: 6, text: 'You regain 5 hit points.', effects: [{ kind: 'heal', amount: 5, who: 'self' }] },
      ],
    }]);
    const r = duel([cosmos], { maxHp: 40, hp: 20 });
    r.die(6, 3);
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-cosmos' });
    assert.ok(evs(events, 'Note').some(n => /1d6 rolled 3: You gain a \+2 bonus to AC/.test(n.text)), 'the printed row is in the log');
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'defenseBonus'), 'the row it rolled is the row that applied');
  });

  it('a DC the check beats applies the success branch; one it misses applies the failure branch', () => {
    const gaze = power({
      id: 'pw-gaze', name: 'Hellish Gaze', kind: 'attack',
      area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'enemy' },
      effect: [{
        kind: 'skillCheck', skill: 'Intimidate', dc: 15, who: 'self',
        success: [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }],
        failure: [{ kind: 'condition', condition: 'slowed', duration: 'eont', who: 'self' }],
      }],
    });
    // GIVEN a hero whose Intimidate is +10: a 5 beats DC 15, a 4 does not.
    const hero = { skills: { Intimidate: 10 } };
    const win = duel([gaze], hero, { pos: { x: 5, y: 2, elev: 0 } });
    win.d20(5);
    const okEvents = win.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-gaze', targetIds: ['orc'] });
    const check = ev(okEvents, 'SkillChecked');
    assert.equal(check.dc, 15);
    assert.equal(check.success, true);
    assert.equal(ev(okEvents, 'ForcedMoved').squares, 1);

    const lose = duel([gaze], hero, { pos: { x: 5, y: 2, elev: 0 } });
    lose.d20(4);
    const failEvents = lose.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-gaze', targetIds: ['orc'] });
    assert.equal(ev(failEvents, 'SkillChecked').success, false);
    assert.equal(evs(failEvents, 'ForcedMoved').length, 0);
    assert.ok(lose.at('hero').conditions.some(c => c.kind === 'slowed'), 'the failure branch is the one that applied');
  });
});

// ── Weapon properties from the item data ─────────────────────────────────

const VERSATILE_LONGSWORD: WeaponInfo = {
  name: 'Longsword', dieExpr: '1d8', groups: ['heavy blade'], enhancement: 0,
  ...weaponPropertiesFrom({ Properties: 'Versatile', 'Hands Required': 'One-handed', Damage: '1d8' }),
};
const DEFENSIVE_PARRYING_DAGGER: WeaponInfo = {
  name: 'Parrying Dagger', dieExpr: '1d4', groups: ['light blade'], enhancement: 0,
  ...weaponPropertiesFrom({ Properties: 'Off-hand, Defensive', 'Hands Required': 'One-handed' }),
};
const THROWN_DAGGER: WeaponInfo = {
  name: 'Dagger', dieExpr: '1d4', groups: ['light blade'], enhancement: 0,
  ...weaponPropertiesFrom({ Properties: 'Light thrown, Off-hand', Range: '5/10', 'Hands Required': 'One-handed' }),
};
const HAND_CROSSBOW: WeaponInfo = {
  name: 'Hand Crossbow', dieExpr: '1d6', groups: ['crossbow'], enhancement: 0,
  ...weaponPropertiesFrom({ Properties: 'Load minor', Range: '10/20', 'Hands Required': 'One-handed' }),
};
const HEAVY_SHIELD: WeaponInfo = { name: 'Heavy Shield', dieExpr: '', groups: [], properties: [], shield: true };

describe('S4 — versatile, defensive, thrown and load, read off the item data', () => {
  it('a versatile weapon deals +1 damage with the other hand empty, and nothing extra with a shield', () => {
    assert.equal(VERSATILE_LONGSWORD.versatile, true);
    const twoHands = duel([strike('pw-swing')], { weapon: VERSATILE_LONGSWORD, offHand: null });
    twoHands.d20(15); twoHands.die(8, 5);
    const withBoth = twoHands.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-swing', targetIds: ['orc'] });
    assert.equal(ev(withBoth, 'DamageApplied').amount, 6, '1d8 (5) + 1 for the second hand');

    const shielded = duel([strike('pw-swing2')], { weapon: VERSATILE_LONGSWORD, offHand: HEAVY_SHIELD, shield: 'heavy' });
    shielded.d20(15); shielded.die(8, 5);
    const withShield = shielded.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-swing2', targetIds: ['orc'] });
    assert.equal(ev(withShield, 'DamageApplied').amount, 5, 'a hand on a shield is not a hand on the hilt');
  });

  it('a defensive weapon in the other hand is +1 AC; a shield there is not', () => {
    assert.equal(DEFENSIVE_PARRYING_DAGGER.defensive, true);
    const paired = duel([strike('pw-a')], { weapon: VERSATILE_LONGSWORD, offHand: DEFENSIVE_PARRYING_DAGGER });
    const acWith = paired.at('hero');
    assert.ok((acWith.modifiers ?? []).some(m => m.source === 'Parrying Dagger (defensive)' && m.value === 1 && m.defenses?.includes('ac')), JSON.stringify(acWith.modifiers));

    const shielded = duel([strike('pw-b')], { weapon: DEFENSIVE_PARRYING_DAGGER, offHand: HEAVY_SHIELD, shield: 'heavy' });
    assert.equal((shielded.at('hero').modifiers ?? []).some(m => /defensive/.test(m.source)), false, 'a shield is not another weapon');
  });

  it('the +1 reaches the defence the attack is measured against', () => {
    const r = duel([strike('pw-a')], { weapon: VERSATILE_LONGSWORD, offHand: DEFENSIVE_PARRYING_DAGGER, defenses: { ac: 18, fort: 16, ref: 13, will: 12 } });
    r.untilTurn('orc');
    r.d20(10); r.die(8, 3);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
    const resolved = ev(events, 'AttackResolved');
    assert.equal(resolved.defenseValue, 19);
    assert.ok(resolved.defenseTerms?.some(t => /defensive/.test(t.label)), JSON.stringify(resolved.defenseTerms));
  });

  it('0.8.318: a builder seat\'s AC already carries the +1, so the engine does not add it again', () => {
    // Fighter_Assassin_21's loadout: the sheet (and the offline Character Builder) say AC 38 with the dagger's +1.
    const r = duel([strike('pw-a')], { weapon: VERSATILE_LONGSWORD, offHand: DEFENSIVE_PARRYING_DAGGER, defenses: { ac: 38, fort: 16, ref: 13, will: 12 }, defensesIncludeLoadout: true });
    assert.equal((r.at('hero').modifiers ?? []).some(m => /defensive/.test(m.source)), false);
    r.untilTurn('orc');
    r.d20(10); r.die(8, 3);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: r.at('orc').powers[0].def.id, targetIds: ['hero'] });
    assert.equal(ev(events, 'AttackResolved').defenseValue, 38);
  });

  it('a light thrown dagger has a ranged basic attack at its printed 5/10, off Dexterity', () => {
    // GIVEN the item's own data.
    assert.equal(THROWN_DAGGER.lightThrown, true);
    assert.deepEqual(THROWN_DAGGER.ranged, { normal: 5, long: 10 });
    const mode = rangedBasicFromWeapon(THROWN_DAGGER);
    assert.deepEqual(mode, { range: 5, long: 10, ability: 'dex' });
    // WHEN the throw the stamp builds from that is made at 5 squares.
    const rba = power({
      id: 'pw-throw', name: 'Ranged Basic Attack', keywords: ['weapon'], basic: 'ranged',
      area: { kind: 'ranged', range: mode!.range, long: mode!.long, weapon: true },
      targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 20, kind: 'ranged', weapon: true },
      hit: [{ kind: 'damage', damage: { weaponDice: 1, ability: mode!.ability, type: [] } }],
    });
    const r = duel([rba], { weapon: THROWN_DAGGER }, { pos: { x: 7, y: 2, elev: 0 } });
    r.d20(15); r.die(4, 3);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-throw', targetIds: ['orc'] });
    assert.equal(ev(events, 'DamageApplied').amount, 3 + 3, '1d4 + the Dexterity modifier (16 → +3)');
    // THEN past the printed long range there is no throw at all.
    const far = runner(encounter({
      battlefield: arena(24, 8),
      combatants: [
        pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, abilities: AB, powers: [rba], weapon: THROWN_DAGGER }),
        monster('orc', { pos: { x: 15, y: 2, elev: 0 }, initiativeBonus: 0, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ],
    }));
    far.start();
    const leg = far.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-throw', targetIds: ['orc'] });
    assert.equal(leg.legal, false, '13 squares is past the dagger\'s 5/10');
  });

  it('a load-minor weapon spends the minor to reload, and cannot shoot without one', () => {
    assert.equal(HAND_CROSSBOW.load, 'minor');
    const shot = power({
      id: 'pw-shot', name: 'Crossbow Shot', keywords: ['weapon'], basic: 'ranged',
      area: { kind: 'ranged', range: 10, long: 20, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 20, kind: 'ranged', weapon: true },
      hit: [{ kind: 'damage', damage: { weaponDice: 1, type: [] } }],
    });
    const minorSink = selfUtility('pw-minor', 'Inspiring Word', [{ kind: 'heal', amount: 1, who: 'self' }], { usage: { kind: 'atWill' } });
    const r = duel([shot, minorSink], { weapon: HAND_CROSSBOW }, { pos: { x: 7, y: 2, elev: 0 } });
    r.d20(15); r.die(6, 4);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot', targetIds: ['orc'] });
    assert.ok(evs(events, 'Note').some(n => /reloads the Hand Crossbow/.test(n.text)));
    assert.equal(r.at('hero').actions.minor, 0, 'the reload spent the minor');

    // GIVEN the same hero with nothing left that a reload could be paid out of (the minor spent, and the
    // move already downgraded into a second one — only the standard the shot itself costs remains).
    const r2 = duel([shot, minorSink], { weapon: HAND_CROSSBOW }, { pos: { x: 7, y: 2, elev: 0 } });
    r2.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-minor' });
    r2.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-minor' });
    const leg = r2.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-shot', targetIds: ['orc'] });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /needs a minor action to reload/.test(x)), leg.reasons.join('|'));
  });
});

// ── The usage word itself ────────────────────────────────────────────────

describe('S4 — a card the compendium retired', () => {
  it('a "Removed" power is never usable, whatever else is true of it', () => {
    const gone = strike('pw-gone', { name: 'Magic Weapon (Removed)', usage: { kind: 'removed', reason: 'errata' } });
    const r = duel([gone]);
    const leg = r.check({ type: 'Attack', actorId: 'hero', powerId: 'pw-gone', targetIds: ['orc'] });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /removed by errata/.test(x)), leg.reasons.join('|'));
  });
});
