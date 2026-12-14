/**
 * GAP HUNT (pass69) — probe group 4: dying, death saves, and what a fallen
 * creature is worth to the Proving Grounds.
 *
 * Printed rules, quoted from the retained compendium (fixtures/gap-healing-sources.json,
 * fetched 2026-09-11 from the read-only API):
 *
 *   "Dying and Death" (sheepy_glossary_glossary341, PHB / RC):
 *     "Dying: When an adventurer's hit points drop to 0 or fewer, he or she
 *      falls unconscious and is dying. Any additional damage he or she takes
 *      continues to reduce that current hit point total until the adventurer
 *      dies."
 *     "Death Saving Throw: When an adventurer is dying, make a saving throw at
 *      the end of that character's turn each round."
 *     "9 or Lower: The adventurer slips one step closer to death. If this
 *      result comes up three times before the adventurer takes a short or an
 *      extended rest, he or she dies."
 *     "10-19: No change."
 *     "20 or Higher: ... If the adventurer has at least one surge left and now
 *      spends it, he or she is considered to have 0 hit points, and then the
 *      healing surge restores hit points as normal. The adventurer is no
 *      longer dying, and he or she is conscious but still prone."
 *     "Death: When an adventurer takes damage that reduces his or her current
 *      hit points to his or her bloodied value expressed as a negative number,
 *      the adventurer dies."
 *
 * The bulk of this ground already has a regression battery in
 * packages/shared/tests/combat/death-dying.test.ts (dying/unconscious/prone,
 * the -5 defences, the three results of the save, three strikes, negative
 * bloodied, Stabilize, knock-outs, coup de grace). This file probes only what
 * that battery does NOT assert.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/gap-healing-dying.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, evs, minion, monster, noEv, pc, runner, type PowerDef, type Runner } from './harness.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { cardFromSource } from './gap-healing-sources.js';

const hurt = (r: Runner, id: string, amount: number) =>
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: id, effect: { kind: 'damage', damage: { flat: amount, type: [] } } });

/** The orc acts first, so a hero dropped on the orc's turn reaches its own
 *  turn (and its death save) on the very next turn. */
function orcFirst(heroOver: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({ combatants: [
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, ...heroOver }),
  ] }));
  r.start();
  return r;
}

describe('pass69 probe 4 — dying and death saves (PHB / RC "Dying and Death")', () => {
  it('a short rest wipes the death-save strikes ("three times before the adventurer takes a short or an extended rest")', () => {
    // DIRECT SETUP. Not covered by death-dying.test.ts.
    const r = orcFirst();
    hurt(r, 'hero', 35); // -> -4, dying
    r.untilTurn('hero'); r.d20(3); r.endTurn();     // strike 1
    r.untilTurn('hero'); r.d20(3); r.endTurn();     // strike 2
    assert.equal(r.at('hero').status.deathFailures, 2);
    r.do({ type: 'EndEncounter', actorId: 'host', outcome: 'retreat' });
    r.do({ type: 'ShortRest', actorId: 'host' });
    assert.equal(r.at('hero').status.deathFailures, 0);
    assert.equal(r.at('hero').status.dead, false);
  });

  it('a 20 with no surge left is "no change" — it is not a strike', () => {
    // DIRECT SETUP. death-dying.test.ts asserts the result; this guards that
    // the failure counter does NOT move (RC lists strikes only under "9 or Lower").
    const r = orcFirst({ surges: 0 });
    hurt(r, 'hero', 35);
    r.untilTurn('hero');
    r.d20(20);
    const events = r.endTurn();
    const save = ev(events, 'DeathSave');
    assert.equal(save.result, 'nothing');
    assert.equal(r.at('hero').status.deathFailures, 0);
    assert.equal(r.at('hero').status.dying, true);
    assert.equal(r.at('hero').hp, -4, 'no hit points appear from nowhere');
  });

  it('a 20 that does spend a surge leaves the hero conscious but still prone', () => {
    // DIRECT SETUP. RC: "no longer dying, and he or she is conscious but still prone".
    const r = orcFirst();
    hurt(r, 'hero', 35); // -> -4
    r.untilTurn('hero');
    r.d20(20);
    const events = r.endTurn();
    assert.equal(ev(events, 'DeathSave').result, 'surge');
    assert.equal(r.at('hero').hp, 7, 'counted from 0, not from -4');
    assert.equal(r.at('hero').status.dying, false);
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'prone'), true, 'still prone');
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'unconscious'), false);
  });

  it('additional damage keeps pushing a dying hero down toward the negative bloodied value', () => {
    // DIRECT SETUP. hero 31 max, bloodied 15 -> death at -15.
    const r = orcFirst();
    hurt(r, 'hero', 35); // -> -4
    hurt(r, 'hero', 5);  // -> -9
    assert.equal(r.at('hero').hp, -9);
    assert.equal(r.at('hero').status.dead, false);
    const events = hurt(r, 'hero', 6); // -> -15 = -bloodied
    assert.equal(ev(events, 'Died').reason, 'negativeBloodied');
  });

  it('a dying hero can take no commands of its own on its turn', () => {
    // DIRECT SETUP — the host loop has to end the turn for it.
    const r = orcFirst();
    hurt(r, 'hero', 35);
    r.untilTurn('hero');
    const atk = r.check({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['orc'] });
    assert.equal(atk.legal, false);
    assert.ok(atk.reasons.join('; ').length > 0, 'and it says why');
    const move = r.check({ type: 'Move', actorId: 'hero', path: [{ x: 2, y: 3 }], mode: 'walk' });
    assert.equal(move.legal, false);
  });

  it('a stabilised hero stops rolling death saves until it takes damage again', () => {
    // DIRECT SETUP — already covered in death-dying.test.ts; the addition here
    // is that the hero resumes saving after the damage clears `stable`.
    const r = orcFirst();
    hurt(r, 'hero', 35);
    r.at('hero'); // dying
    r.state.combatants['hero']!.status.stable = true;
    r.untilTurn('hero');
    noEv(r.endTurn(), 'DeathSave');
    hurt(r, 'hero', 2);
    assert.equal(r.at('hero').status.stable, false);
    r.untilTurn('hero');
    r.d20(12);
    assert.equal(ev(r.endTurn(), 'DeathSave').result, 'nothing');
  });

  it('the delve doctrine leaves a downed hero to its death saves: monsters do not finish it off outside Legend', () => {
    // NOTED-HONESTLY (PG doctrine, not a printed rule). brain.ts buildSituation:
    // "monsters leave a downed hero to their death saves ... unless the tier
    // allows a coup de grace (options.monstersCoupDeGrace, Legend only)"; the
    // client sets it from the tier (useDelveRun.ts: monstersCoupDeGrace:
    // pb.tier === 'legend'). RC itself says most monsters do not attack the
    // dying, so this is a defensible reading of the printed guidance.
    assert.equal(typeof encounter({ combatants: [pc('a'), monster('b')] }).options.monstersCoupDeGrace, 'undefined');
  });
});

describe('pass69 probe 4b — minions and a printed "Miss: Half damage" area power', () => {
  /** SOURCE-BACKED: Fireball, ID_FMP_POWER_1553 (PHB, Wizard Attack 5),
   *  compiled through compilePcPower from its retained printed fields.
   *  Printed: "Attack Type: Area burst 3 within 20 squares",
   *  "Target: Each creature in the burst", "Hit: 4d6 + Intelligence modifier
   *  fire damage.", "Miss: Half damage." */
  function fireball(): PowerDef {
    const compiled = compilePcPower(cardFromSource('ID_FMP_POWER_1553', {
      className: 'Wizard', computedAttackBonus: 5, computedDamageExpression: '4d6+5', targetDefense: 'Reflex',
    }), { primaryAbility: 'int', abilities: { str: 10, con: 13, dex: 14, int: 20, wis: 16, cha: 11 }, level: 5 } as never);
    return compiled.def;
  }

  it('the printed card compiles to an area burst 3 within 20 with half damage on a miss', () => {
    const p = fireball();
    assert.equal(p.area.kind, 'areaBurst');
    assert.equal(p.area.size, 3);
    assert.equal(p.area.within, 20);
    assert.equal(p.targets.filter, 'creature');
    const dmg = p.hit[0] as Extract<typeof p.hit[number], { kind: 'damage' }>;
    assert.equal(dmg.damage.halfOnMiss, true, 'the printed "Miss: Half damage." became the engine flag');
  });

  it('a minion takes NO damage from a miss that deals half damage, while a standard monster takes half', () => {
    // SOURCE-BACKED power, direct-setup bodies. RC minion rule: a minion takes
    // no damage from an attack that misses it, even one that deals half damage
    // on a miss.
    const r = runner(encounter({ combatants: [
      pc('wiz', { pos: { x: 1, y: 1, elev: 0 }, className: 'wizard', level: 5, initiativeBonus: 20,
        abilities: { str: 10, con: 13, dex: 14, int: 20, wis: 16, cha: 11 }, powers: [fireball()] }),
      minion('mook', { pos: { x: 7, y: 3, elev: 0 }, initiativeBonus: 0 }),
      monster('orc', { pos: { x: 8, y: 3, elev: 0 }, initiativeBonus: 1 }),
    ] }));
    r.start();
    assert.equal(r.turn(), 'wiz');
    r.d20(4, 4);              // both attack rolls miss (4 + 5 = 9 vs Reflex 13)
    r.die(6, 2, 2, 2, 2);     // 4d6 = 8, +5 = 13; half = 6
    const events = r.do({ type: 'Attack', actorId: 'wiz', powerId: r.at('wiz').powers[0].def.id, origin: { x: 7, y: 3 } });
    const resolved = evs(events, 'AttackResolved');
    assert.equal(resolved.length, 2);
    assert.ok(resolved.every(x => x.outcome === 'miss'), 'both misses');
    const dmg = evs(events, 'DamageApplied');
    const onOrc = dmg.find(d => d.targetId === 'orc');
    assert.ok(onOrc && onOrc.amount > 0, 'the standard monster takes the half damage');
    assert.equal(onOrc!.amount, 6);
    const onMook = dmg.find(d => d.targetId === 'mook');
    assert.ok(!onMook || onMook.amount === 0, 'the minion takes nothing from a miss');
    assert.equal(r.at('mook').status.dead, false, 'and it is still standing');
  });

  it('a minion dies to any damage the same area power actually lands', () => {
    // SOURCE-BACKED power.
    const r = runner(encounter({ combatants: [
      pc('wiz', { pos: { x: 1, y: 1, elev: 0 }, className: 'wizard', level: 5, initiativeBonus: 20,
        abilities: { str: 10, con: 13, dex: 14, int: 20, wis: 16, cha: 11 }, powers: [fireball()] }),
      minion('mook', { pos: { x: 7, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.d20(18);
    r.die(6, 1, 1, 1, 1);
    const events = r.do({ type: 'Attack', actorId: 'wiz', powerId: r.at('wiz').powers[0].def.id, origin: { x: 7, y: 3 } });
    assert.equal(ev(events, 'Died').reason, 'minion');
  });
});
