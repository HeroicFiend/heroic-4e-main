/**
 * GAP HUNT (pass69) — probe group 6: short rests, extended rests, milestones
 * and the Proving Grounds' between-room recovery.
 *
 * Printed rules (fixtures/gap-healing-sources.json, retained compendium,
 * fetched 2026-09-11):
 *   "Healing Surges" (sheepy_glossary_glossary160, PHB p.293 / RC p.258):
 *     "A character can spend a limited number of healing surges per day. When
 *      the character takes an extended rest, his or her number of healing
 *      surges is replenished. After a short rest, the character can spend as
 *      many healing surges as desired outside combat."
 *   "Temporary Hit Points" (sheepy_glossary_glossary340): temporary hit points
 *     "last until they're reduced to 0 or until the creature takes a short rest
 *      or an extended rest."
 *   "Dying and Death" (sheepy_glossary_glossary341): three death-save strikes
 *     count only "before the adventurer takes a short or an extended rest".
 *   "Second wind" (sheepy_glossary_glossary334): once per encounter, "so he or
 *      she can take it again after a short or an extended rest".
 *
 * Action points after a rest are RC p.263: a short rest does NOT restore them;
 * an extended rest resets an adventurer to 1.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-healing-rests.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, monster, pc, power, runner, type Runner } from './harness.js';
import { restSurgeCommand, roomClearedCommands, type DelvePolicy } from '../../src/proving/hostLoop.js';
import { tierConfig } from '../../src/proving/budget.js';

const dailyBlast = () => power({
  id: 'pw-daily', name: 'Daily Blast', usage: { kind: 'daily' },
  attack: { vs: 'ac', bonus: 10, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
});
const encounterStrike = () => power({
  id: 'pw-enc', name: 'Encounter Strike', usage: { kind: 'encounter' },
  attack: { vs: 'ac', bonus: 10, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
});

function board(heroOver: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [dailyBlast(), encounterStrike()], ...heroOver }),
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
  ] }));
  r.start();
  return r;
}

const hurt = (r: Runner, id: string, amount: number) =>
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'damage', damage: { flat: amount, type: [] } } });

/** Spend both cards, take a beating, burn second wind, take a death strike. */
function spendEverything(r: Runner): void {
  r.d20(18); r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-daily', targetIds: ['orc'] });
  r.endTurn(); r.endTurn();
  r.d20(18); r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-enc', targetIds: ['orc'] });
  r.endTurn(); r.endTurn();
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'heal', tempHp: 6 }, label: 'temp' });
  hurt(r, 'hero', 26); // 31 -> 6 temp absorbs 6, 20 to hp -> 11
  r.do({ type: 'SecondWind', actorId: 'hero' });
  r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'victory' });
}

describe('pass69 probe 6 — short rest (RC p.263)', () => {
  it('a short rest gives back encounter powers, second wind, the strikes and clears temp hp — and leaves hit points and surges alone', () => {
    // DIRECT SETUP.
    const r = board();
    spendEverything(r);
    r.state.combatants['hero']!.status.deathFailures = 2;
    const hpBefore = r.at('hero').hp;
    const surgesBefore = r.at('hero').surges;
    r.do({ type: 'ShortRest', actorId: 'host' });
    const h = r.at('hero');
    assert.equal(h.powers.find(p => p.def.id === 'pw-enc')!.expended, false, 'encounter power is back');
    assert.equal(h.powers.find(p => p.def.id === 'pw-daily')!.expended, true, 'the daily stays spent');
    assert.equal(h.history.secondWindUsed, false);
    assert.equal(h.status.deathFailures, 0);
    assert.equal(h.tempHp, 0);
    assert.equal(h.hp, hpBefore, 'a short rest heals nothing by itself (RC: the character then SPENDS surges)');
    assert.equal(h.surges, surgesBefore, 'and refills no surges');
  });

  it('a short rest does not restore action points (RC p.263)', () => {
    // DIRECT SETUP.
    const r = board({ actionPoints: 1 });
    r.do({ type: 'SpendActionPoint', actorId: 'hero' });
    assert.equal(r.at('hero').actions.actionPoints, 0);
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'victory' });
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(r.at('hero').actions.actionPoints, 0, 'the spent point does not come back');
  });

  it('a rest is illegal in the middle of a fight', () => {
    // DIRECT SETUP.
    const r = board();
    const legality = r.check({ type: 'ShortRest', actorId: 'host' });
    assert.equal(legality.legal, false);
    assert.ok(legality.reasons.some(x => /cannot rest during combat/i.test(x)), legality.reasons.join('; '));
  });

  it('a hero left dying when the room clears is treated as stabilised by the rest', () => {
    // ADJUDICATION (engine choice, turns.ts shortRest): "A short rest with a
    // dying ally: they stay dying unless stabilized; RC says rest requires no
    // combat — treat as stabilized." RC does not spell out what a rest does to
    // a creature still dying; this records the engine's reading.
    const r = board();
    hurt(r, 'hero', 41); // -> -10, dying
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'retreat' });
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(r.at('hero').status.dying, true, 'still down');
    assert.equal(r.at('hero').status.stable, true, 'but no longer rolling toward death');
    assert.equal(r.at('hero').hp, -10, 'and a rest restores no hit points on its own');
  });
});

describe('pass69 probe 6b — extended rest and milestones', () => {
  it('an extended rest refills hit points, surges, dailies and item dailies, and sets action points back to 1', () => {
    // DIRECT SETUP. RC p.258 for the surges; RC p.263 for the point.
    const r = board({ actionPoints: 1, surges: 9 });
    spendEverything(r);
    r.state.combatants['hero']!.surges = 2;
    r.state.combatants['hero']!.actions.actionPoints = 0;
    r.state.combatants['hero']!.usage.itemDailiesUsed = 1;
    r.do({ type: 'ExtendedRest', actorId: 'host' });
    const h = r.at('hero');
    assert.equal(h.hp, h.maxHp);
    assert.equal(h.surges, 9, 'back to the day’s allowance');
    assert.equal(h.powers.find(p => p.def.id === 'pw-daily')!.expended, false);
    assert.equal(h.usage.itemDailiesUsed, 0);
    assert.equal(h.actions.actionPoints, 1);
    assert.equal(h.usage.milestones, 0);
  });

  it('an extended rest wakes a dying hero', () => {
    // DIRECT SETUP.
    const r = board();
    hurt(r, 'hero', 41);
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'retreat' });
    r.do({ type: 'ExtendedRest', actorId: 'host' });
    assert.equal(r.at('hero').status.dying, false);
    assert.equal(r.at('hero').hp, r.at('hero').maxHp);
  });

  it('a milestone hands each adventurer an action point and another item daily use', () => {
    // DIRECT SETUP.
    const r = board({ actionPoints: 1 });
    const before = r.at('hero').actions.actionPoints;
    r.do({ type: 'Milestone', actorId: 'host' });
    assert.equal(r.at('hero').actions.actionPoints, before + 1);
    assert.equal(r.at('hero').usage.milestones, 1);
    assert.equal(r.at('orc').actions.actionPoints, 0, 'a monster gets nothing');
  });

  it('the delve awards exactly one milestone across its three combat rooms (a milestone every two encounters)', () => {
    // PG WIRING, hostLoop.roomClearedCommands. Every tier is three combat
    // rooms (budget.ts roomDifficulties), so one milestone at room 2 is the
    // whole day's worth.
    const r = board();
    const policy: DelvePolicy = { tier: 'veteran', rooms: ['r1', 'r2', 'r3'], restsRemaining: 2, potionRooms: tierConfig('veteran').potionRooms };
    assert.equal(tierConfig('veteran').roomDifficulties.length, 3);
    const milestones = [1, 2, 3].flatMap(n => roomClearedCommands(r.state, policy, n)).filter(c => c.type === 'Milestone');
    assert.equal(milestones.length, 1);
  });

  it('a potion room hands every hero one Potion of Healing on the clear', () => {
    // PG WIRING.
    const r = board();
    const policy: DelvePolicy = { tier: 'veteran', rooms: ['r1', 'r2', 'r3'], restsRemaining: 2, potionRooms: [1, 2] };
    const grants = roomClearedCommands(r.state, policy, 1).filter(c => c.type === 'GrantItem');
    assert.equal(grants.length, 1);
    const g = grants[0] as Extract<typeof grants[number], { type: 'GrantItem' }>;
    assert.equal(g.consumable.kind, 'potionHealing');
    assert.equal(g.consumable.amount, 10);
    assert.equal(g.consumable.uses, 1);
    assert.equal(roomClearedCommands(r.state, policy, 3).filter(c => c.type === 'GrantItem').length, 0, 'room 3 is not a potion room on veteran');
  });
});

describe('pass69 probe 6c — who decides how many surges the rest spends', () => {
  it('the rest spends surges through the engine, one surge value at a time, up to 80% of maximum', () => {
    // NOTED-HONESTLY. RC p.258: "After a short rest, the character can spend as
    // many healing surges as desired outside combat." The ENGINE does not spend
    // any (ENGINE-SEMANTICS: "the engine's ShortRest restores powers and clears
    // conditions, it does not spend surges"); the PG HOST spends them with an
    // ApplyEffect heal per surge (hostLoop.restSurgeCommand), stopping at 80% of
    // maximum. A seat that wanted to hoard surges, or to top all the way up, is
    // not asked — the host's 80% is the whole policy.
    const r = board();
    hurt(r, 'hero', 25); // 31 -> 6
    const cmd = restSurgeCommand(r.state, 'hero');
    assert.ok(cmd, 'below 80% of maximum, the host spends one');
    r.do(cmd!);
    assert.equal(r.at('hero').hp, 13); // 6 + surge value 7
    r.do(restSurgeCommand(r.state, 'hero')!);
    assert.equal(r.at('hero').hp, 20);
    r.do(restSurgeCommand(r.state, 'hero')!);
    assert.equal(r.at('hero').hp, 27);
    assert.equal(restSurgeCommand(r.state, 'hero'), null, 'at or above floor(31 * 0.8) = 24 the host stops');
    assert.ok(r.at('hero').hp < r.at('hero').maxHp, 'so a rested hero does not start the next room at full');
  });

  it('the host never proposes a surge spend for a hero with no surges left', () => {
    // PG WIRING.
    const r = board({ surges: 0 });
    hurt(r, 'hero', 25);
    assert.equal(restSurgeCommand(r.state, 'hero'), null);
  });

  it('every rest heal the host issues is an engine command, so the log carries it', () => {
    // PG WIRING — the delve record is the engine's event stream.
    const r = board();
    hurt(r, 'hero', 25);
    const events = r.do(restSurgeCommand(r.state, 'hero')!);
    const healed = evs(events, 'Healed');
    assert.equal(healed.length, 1);
    assert.equal(healed[0].surgeSpent, true);
    assert.equal(healed[0].label, 'rest');
  });
});
