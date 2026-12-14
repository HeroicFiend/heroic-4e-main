/**
 * 0.8.353 (B-HYB3 — OWED-0.8.351-after B-HYB2): the assassin poison sentences of Poison Use in the delve, and the
 * pre-0.8.351 recorded hybrid seats.
 *
 * PRINTED TEXT (prod compendium, 2026-11-06)
 *   Poison Use (Executioner) ID_FMP_CLASS_FEATURE_3538: "… The vial contains a single use of the poison, which expires if
 *     it isn't used before the start of your next extended rest. An item can benefit from the effects of only one
 *     assassin poison at a time. Only you can use your assassin poisons, and you are immune to the effects of the ones
 *     you create."
 *   Bloodroot Poison (heroic tier) ID_FMP_MAGIC_ITEM_10053: "Power (Consumable * Poison): Minor Action. You apply the
 *     poison to your melee weapon or one piece of your ammunition. During this encounter, the next creature you hit with
 *     a weapon attack using the poisoned item takes 6 extra poison damage, and it is dazed (save ends)."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/b-hyb3-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, Command, EncounterSetup, MonsterSetup, PcSetup, PowerDef } from '../../src/combat/types.js';
import { arena, dagger, evs, mba, monster, pc, power, runner, type Runner } from './harness.js';

const BLOODROOT = 'Power (Consumable * Poison): Minor Action. You apply the poison to your melee weapon or one piece of your ammunition. During this encounter, the next creature you hit with a weapon attack using the poisoned item takes 6 extra poison damage, and it is dazed (save ends).\rPower (Consumable * Poison): Minor Action. You pour the poison into a drink or onto a plate of food. The first creature to consume the food or drink within the next hour is dazed until the end of its next extended rest.';
const ABIL = { str: 10, con: 12, dex: 18, int: 10, wis: 10, cha: 14 } as Record<AbilityKey, number>;

/** The vial as the seat compiles it (the first block; the dinner-table block is not seated), `vials` charges. */
function vial(vials: number, assassin: boolean): PowerDef {
  const c = compileItem({ id: 'ID_FMP_MAGIC_ITEM_10053', name: 'Bloodroot Poison (heroic tier)', fields: { Power: BLOODROOT }, enhancement: 0, level: 1, slot: null, category: 'item', hasBuilderRules: false }, { level: 5, abilities: ABIL, weaponDieExpr: '1d4' });
  const def = { ...c.powers[0].def, id: 'vial' } as PowerDef;
  def.usage = { ...def.usage, charges: vials } as PowerDef['usage'];
  return assassin ? { ...def, assassinPoison: true } : def;
}

function board(vials: number, assassin: boolean): { r: Runner; setup: EncounterSetup } {
  const v = vial(vials, assassin);
  const combatants: Array<PcSetup | MonsterSetup> = [
    pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, weapon: dagger, className: 'executioner', abilities: ABIL,
      powers: [mba(9, '1d4+4'), v],
      consumables: [{ id: 'vial', name: 'Bloodroot Poison (heroic tier)', kind: 'other', amount: 0, uses: vials, ...(assassin ? { assassinPoison: true } : {}) }] }),
    pc('ally', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0 }),
    monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 400, defenses: { ac: 10, fortitude: 10, reflex: 10, will: 10 } }),
  ];
  const setup = {
    seed: 1106, battlefield: arena(12, 12), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
  } as EncounterSetup;
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}

const apply = (r: Runner) => r.tryDo({ type: 'UseItemPower', actorId: 'hero', powerId: 'vial', targetIds: ['hero'] } as Command);
const swing = (r: Runner) => {
  const mbaId = r.at('hero').powers.find(p => p.def.basic === 'melee')!.def.id;
  r.d20(15).die(4, 2);
  return r.do({ type: 'UsePower', actorId: 'hero', powerId: mbaId, targetIds: ['orc'] } as Command);
};
const poisonFired = (events: ReturnType<Runner['do']>) => evs(events, 'TriggerFired').filter(t => /Bloodroot/.test(t.label ?? ''));

function replayOk(b: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
  assert.deepEqual(rep.state, b.r.state);
  assert.equal(rep.rolls.used, rep.rolls.recorded);
}

describe('B-HYB3: "An item can benefit from the effects of only one assassin poison at a time"', () => {
  it('a second assassin poison on the same dagger is refused, with the reason, while the first is unspent', () => {
    const b = board(2, true);
    const first = apply(b.r);
    assert.equal(first.legality.legal, true, first.legality.reasons.join('; '));
    b.r.endTurn(); b.r.untilTurn('hero');
    const leg = b.r.check({ type: 'UseItemPower', actorId: 'hero', powerId: 'vial', targetIds: ['hero'] } as Command);
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /only one assassin poison at a time/.test(x) && /Dagger already carries/.test(x)), leg.reasons.join(' | '));
    // The vial was not spent by the refusal.
    assert.equal(b.r.at('hero').consumables?.[0].uses, 1, 'one vial spent by the first application, none by the refusal');
    replayOk(b);
  });

  it('once the first is spent on a hit, the second vial goes on and fires on the next hit (it never fired before)', () => {
    const b = board(2, true);
    apply(b.r);
    const hit1 = swing(b.r);
    assert.equal(poisonFired(hit1).length, 1, 'the first coating rides the hit');
    b.r.endTurn(); b.r.untilTurn('hero');
    const again = apply(b.r);
    assert.equal(again.legality.legal, true, again.legality.reasons.join('; '));
    const hit2 = swing(b.r);
    assert.equal(poisonFired(hit2).length, 1, 'the second coating has its own receipt and rides the next hit');
    replayOk(b);
  });

  it('a bought poison (no recipe mark) is not held to the assassin rule', () => {
    const b = board(2, false);
    apply(b.r);
    b.r.endTurn(); b.r.untilTurn('hero');
    const leg = b.r.check({ type: 'UseItemPower', actorId: 'hero', powerId: 'vial', targetIds: ['hero'] } as Command);
    assert.ok(!leg.reasons.some(x => /assassin poison/.test(x)), leg.reasons.join(' | '));
  });
});

describe('B-HYB3: "Only you can use your assassin poisons"', () => {
  it('administering a vial to an adjacent ally is refused, with the reason', () => {
    const b = board(1, true);
    const leg = b.r.check({ type: 'DrinkPotion', actorId: 'hero', consumableId: 'vial', targetId: 'ally' } as Command);
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /only you can use your assassin poisons/.test(x)), leg.reasons.join(' | '));
  });

  it('drinking your own vial is refused too: it is applied with its card', () => {
    const b = board(1, true);
    const leg = b.r.check({ type: 'DrinkPotion', actorId: 'hero', consumableId: 'vial' } as Command);
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /apply it to your weapon with its card/.test(x)), leg.reasons.join(' | '));
  });
});

describe('B-HYB3 item 7: a seat recorded before 0.8.351 replays as recorded', () => {
  it('a hybrid executioner setup with no Attack Finesse trigger and no marked vial plays and replays unchanged', () => {
    // What a 0.8.350 seat recorded: the feature sentence was a NOTED line (no trigger), the recipe's daily-slot stand-in
    // was a bare card, no poison on the belt. The setup is recorded with the run, so nothing this release adds to the
    // seat (turn-damage triggers, vials, the assassin mark) reaches it on replay.
    const stand = power({ id: 'hpu5', name: 'Hybrid Poison Use 5', action: 'none' as PowerDef['action'], usage: { kind: 'daily' }, kind: 'utility', area: { kind: 'personal' } as PowerDef['area'], targets: { count: 'self' } as PowerDef['targets'] });
    const combatants: Array<PcSetup | MonsterSetup> = [
      pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, weapon: dagger, className: 'hybrid executioner|fighter', powers: [mba(9, '1d4+4'), stand] }),
      monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 400, defenses: { ac: 10, fortitude: 10, reflex: 10, will: 10 } }),
    ];
    const setup = {
      seed: 350, battlefield: arena(12, 12), combatants, objects: [],
      options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
    } as EncounterSetup;
    const r = runner(createEncounter(structuredClone(setup)));
    r.start();
    const hit = swing(r);
    assert.equal(evs(hit, 'TriggerFired').filter(t => /Attack Finesse/.test(t.label ?? '')).length, 0, 'no Attack Finesse on a seat that never had it');
    assert.ok(r.at('orc').hp < 400, 'the swing landed');
    assert.ok(!r.at('hero').consumables?.length, 'no vial on a recorded seat that had none');
    replayOk({ r, setup });
  });
});
