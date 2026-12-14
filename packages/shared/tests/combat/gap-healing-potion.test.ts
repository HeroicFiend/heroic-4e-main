/**
 * GAP HUNT (pass69) — probe group 5: the Potion of Healing and the PG loot wiring.
 *
 * SOURCE-BACKED card (fixtures/gap-healing-sources.json, fetched 2026-09-11 from
 * the read-only API): Potion of Healing (heroic tier), ID_FMP_MAGIC_ITEM_1138,
 * PHB level 5, 50 gp. Printed Power line, verbatim:
 *
 *   "Power (Consumable - Healing): Minor Action. Drink this potion and spend a
 *    healing surge. Instead of the hit points you would normally regain, you
 *    regain 10 hit points."
 *
 * The Proving Grounds hands one to every hero when a potion room is cleared
 * (hostLoop.ts roomClearedCommands -> GrantItem { kind: 'potionHealing',
 * amount: 10, uses: 1 }); the seat's bar offers "Drink potion" with the hint
 * "Minor action: spend a surge to regain 10 hp." (VttPage.vue).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-healing-potion.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, evs, monster, pc, runner, type Runner, type TriggerDef } from './harness.js';
import { source } from './gap-healing-sources.js';

const POTION_TEXT: string = source('ID_FMP_MAGIC_ITEM_1138').fields['Power'];

/** The consumable the PG grants, shaped as hostLoop.ts shapes it — EXCEPT that it is already in hand. 0.8.317 (round
 *  2): RC p.244 "Requires Potion in Hand"; hostLoop grants the potion onto the BELT (no `inHand`), which is right, and
 *  a drink straight off the belt pays a minor action to take it out first (`draw`, pinned in
 *  fix-0.8.317-potion-in-hand.test.ts and fix-0.8.317-e2-review.test.ts). This file pins the drink itself, so its
 *  potion starts in hand and the action accounting below is the drink's alone. */
const POTION = { id: 'potion-r1', name: 'Potion of Healing', kind: 'potionHealing' as const, amount: 10, uses: 1, inHand: true };

function board(heroOver: Parameters<typeof pc>[1] = {}, extra: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, ...heroOver }),
    pc('ally', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 15, ...extra }),
    monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
  ] }));
  r.start();
  return r;
}

const grant = (r: Runner, id: string, over: Partial<typeof POTION> = {}) =>
  r.do({ type: 'GrantItem', actorId: 'host', targetId: id, consumable: { ...POTION, ...over } });
const hurt = (r: Runner, id: string, amount: number) =>
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'damage', damage: { flat: amount, type: [] } } });

describe('pass69 probe 5 — Potion of Healing (ID_FMP_MAGIC_ITEM_1138, PHB level 5)', () => {
  it('the retained printed text is the one the engine is being held to', () => {
    assert.match(POTION_TEXT, /Minor Action/i);
    assert.match(POTION_TEXT, /spend a healing surge/i);
    assert.match(POTION_TEXT, /you regain 10 hit points/i);
  });

  it('drinking it is a minor action that spends a surge and restores exactly 10, not the surge value', () => {
    // SOURCE-BACKED card text, PG loot wiring. hero surge value is 7; the
    // printed card overrides it with a flat 10.
    const r = board();
    hurt(r, 'hero', 20); // 31 -> 11
    grant(r, 'hero');
    const before = r.at('hero').surges;
    const legality = r.check({ type: 'DrinkPotion', actorId: 'hero', consumableId: POTION.id });
    assert.equal(legality.legal, true);
    assert.equal(legality.cost.action, 'minor');
    const events = r.do({ type: 'DrinkPotion', actorId: 'hero', consumableId: POTION.id });
    const healed = ev(events, 'Healed');
    assert.equal(healed.amount, 10, 'the printed 10, not the surge value 7');
    assert.equal(healed.surgeSpent, true);
    assert.equal(r.at('hero').hp, 21);
    assert.equal(r.at('hero').surges, before - 1);
    assert.equal(r.at('hero').actions.minor, 0);
    assert.equal(r.at('hero').actions.standard, 1, 'the standard action is untouched');
  });

  it('the potion is consumed: the second sip is refused', () => {
    const r = board();
    hurt(r, 'hero', 20);
    grant(r, 'hero');
    r.do({ type: 'DrinkPotion', actorId: 'hero', consumableId: POTION.id });
    const legality = r.check({ type: 'DrinkPotion', actorId: 'hero', consumableId: POTION.id });
    assert.equal(legality.legal, false);
    assert.ok(legality.reasons.some(x => /no such potion/i.test(x)), legality.reasons.join('; '));
  });

  it('with no surge to spend the potion is refused, and the refusal says why', () => {
    // The printed card requires the surge ("Drink this potion AND spend a
    // healing surge"); with none there is no use to make of it.
    const r = board({ surges: 0 });
    hurt(r, 'hero', 20);
    grant(r, 'hero');
    const legality = r.check({ type: 'DrinkPotion', actorId: 'hero', consumableId: POTION.id });
    assert.equal(legality.legal, false);
    assert.ok(legality.reasons.some(x => /no healing surge to spend/i.test(x)), legality.reasons.join('; '));
    assert.equal(r.at('hero').consumables?.[0].uses, 1, 'and the potion is not consumed');
  });

  it('a potion poured down a dying ally counts from 0 and wakes it', () => {
    const r = board({}, {});
    hurt(r, 'ally', 41); // -> -10, dying
    grant(r, 'hero');
    const events = r.do({ type: 'DrinkPotion', actorId: 'hero', consumableId: POTION.id, targetId: 'ally' });
    assert.equal(ev(events, 'Healed').amount, 10);
    assert.equal(r.at('ally').hp, 10, 'from 0, not from -10');
    assert.equal(r.at('ally').status.dying, false);
  });

  it('the surge a potion costs comes off the DRINKER, not the hero holding it', () => {
    const r = board({ surges: 5 }, { surges: 3 });
    hurt(r, 'ally', 20);
    grant(r, 'hero');
    r.do({ type: 'DrinkPotion', actorId: 'hero', consumableId: POTION.id, targetId: 'ally' });
    assert.equal(r.at('hero').surges, 5, 'the pourer pays nothing');
    assert.equal(r.at('ally').surges, 2);
  });

  it('a dying hero cannot drink its own potion, and the refusal says why', () => {
    // The printed card costs the drinker a minor action; an unconscious
    // creature has none. The seat is told, not silently ignored.
    const r = board();
    grant(r, 'hero');
    hurt(r, 'hero', 41); // -> -10, dying
    const legality = r.check({ type: 'DrinkPotion', actorId: 'hero', consumableId: POTION.id });
    assert.equal(legality.legal, false);
    assert.ok(legality.reasons.some(x => /dying and cannot act/i.test(x)), legality.reasons.join('; '));
  });

  it('pouring a potion into an adjacent ally is the printed standard action', () => {
    // 0.8.307 ("is there a way to give my ally a potion?"): this used to cost a minor, recorded here
    // as a generous adjudication. It is a printed rule after all — RC, Manipulating Objects: "Administer a
    // Potion ✦ Action: Standard action. The creature must be adjacent to whoever is administering the potion
    // and must be either helpless or willing." Drinking your own is still the minor the card prints.
    const r = board();
    hurt(r, 'ally', 41);
    grant(r, 'hero');
    const legality = r.check({ type: 'DrinkPotion', actorId: 'hero', consumableId: POTION.id, targetId: 'ally' });
    assert.equal(legality.legal, true, legality.reasons.join('; '));
    assert.equal(legality.cost.action, 'standard', "and it costs the pourer's standard action");
    const own = r.check({ type: 'DrinkPotion', actorId: 'hero', consumableId: POTION.id });
    assert.equal(own.cost.action, 'minor', 'drinking it yourself stays a minor');
  });

  it('a potion cannot be poured into a non-adjacent ally', () => {
    const r = board({}, { pos: { x: 9, y: 2, elev: 0 } });
    hurt(r, 'ally', 20);
    grant(r, 'hero');
    const legality = r.check({ type: 'DrinkPotion', actorId: 'hero', consumableId: POTION.id, targetId: 'ally' });
    assert.equal(legality.legal, false);
    assert.ok(legality.reasons.some(x => /adjacent/i.test(x)), legality.reasons.join('; '));
  });

  it('drinking a potion is spending a healing surge, and features keyed on that fire', () => {
    // ENGINE-SEMANTICS (Session S8b) states the contract this probe holds the
    // engine to: "Spending a healing surge is an event. TriggerWhen +=
    // spentHealingSurge — fired from `heal` after the surge is deducted
    // (second wind, a healing power, A POTION, a consumable)".
    // OBSERVED: commands.ts case 'DrinkPotion' (the executor) decrements
    // target.surges, sets target.hp and emits Healed by hand; it never calls
    // heal(), so fireTriggers('spentHealingSurge'), fireDurationEvent
    // ('spendsSurge') and onSurgeSpent (zone/aura onSurge) are all skipped.
    // The identical surge spent by Second Wind DOES fire them (proved in
    // s8b-long-tail.test.ts).
    const t: TriggerDef = {
      when: 'spentHealingSurge', who: 'self', actionCost: 'none', auto: true,
      label: 'Undying Wind', feature: 'undyingWind',
      then: { effects: [{ kind: 'heal', amount: 5, who: 'self' }] },
    };
    const r = board({ triggers: [t] });
    hurt(r, 'hero', 25); // -> 6
    grant(r, 'hero');
    const events = r.do({ type: 'DrinkPotion', actorId: 'hero', consumableId: POTION.id });
    const healed = evs(events, 'Healed');
    assert.equal(healed.length, 2, 'the potion heals 10 and the feature adds its 5');
    assert.equal(r.at('hero').hp, 21);
  });

  it('a creature that cannot regain hit points regains none from a potion either', () => {
    // RC: "cannot regain hit points (save ends)" denies healing from any
    // source; the surge is still spent. heal() honours the `noHealing`
    // condition (effects.ts: `const blocked = has(target, 'noHealing')`).
    // OBSERVED: DrinkPotion never consults it — the hero regains the full 10.
    const r = board();
    hurt(r, 'hero', 25); // -> 6
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'condition', condition: 'noHealing', duration: 'encounter' } });
    grant(r, 'hero');
    const events = r.do({ type: 'DrinkPotion', actorId: 'hero', consumableId: POTION.id });
    assert.equal(r.at('hero').hp, 6, 'no hit points come back while healing is denied');
    assert.equal(r.at('hero').surges, 10, 'but the surge is still spent');
    // CORRECTED (pass69 healing GAP-3): the probe expected NO Healed event.
    // The engine records the surge spend IN that event — `heal()` emits
    // `Healed { amount: 0, surgeSpent: true }` whenever a surge left the sheet,
    // healed or not — so a blocked heal that emitted nothing would drop the
    // surge from the log. Second Wind under the same condition behaves
    // identically (verified: hp 6 -> 6, surges 11 -> 10, one
    // `Healed { amount: 0, surgeSpent: true, label: 'Second Wind' }`), and
    // matching Second Wind is the point of routing the potion through heal().
    // The claim this line stands for — that no hit points came back — is
    // asserted on the event itself rather than on its absence, which also pins
    // the surge record that used to be missing entirely.
    const healed = ev(events, 'Healed');
    assert.equal(healed.amount, 0, 'the Healed event records the surge, not hit points');
    assert.equal(healed.surgeSpent, true);
    assert.equal(healed.hpAfter, 6);
  });

  it('a temp-hp potion keeps the higher pool and spends no surge', () => {
    // The other consumable kind the engine carries (`potionTempHp`). No PG loot
    // table hands one out at heroic tier today; this guards the branch.
    const r = board();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', tempHp: 8 }, label: 'temp' });
    grant(r, 'hero', { id: 'elixir', name: 'Elixir of Fortitude', kind: 'potionTempHp' as never, amount: 5 });
    const before = r.at('hero').surges;
    r.do({ type: 'DrinkPotion', actorId: 'hero', consumableId: 'elixir' });
    assert.equal(r.at('hero').tempHp, 8, 'the smaller grant does not add');
    assert.equal(r.at('hero').surges, before, 'and no surge is spent');
  });
});
