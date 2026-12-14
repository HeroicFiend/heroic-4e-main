/**
 * The view publishes what Second Wind costs, so a seat does not have to guess.
 *
 * Ticket QTVL31rejeJQE7PVhzx9 — a bar that offers an action the engine will
 * refuse. The delve's action bar gates its verbs on the budget the view carries,
 * but Second Wind's cost is a property of the HERO, not of the verb: the engine
 * charges `secondWindCost(c)` = `c.passives.secondWindAction ?? 'standard'`
 * (engine/commands.ts), so an ordinary hero pays a standard action and a dwarf
 * with Dwarven Resilience pays a minor.
 *
 * A player's client has no engine and cannot read `Passives`, so before this the
 * bar had to guess — and no single guess is right for both populations. Guessing
 * "standard" greys a dwarf's Second Wind while it is still legal; guessing
 * "minor" lights an ordinary hero's while the engine refuses it, which is the
 * ticket's own symptom. `view.ts` publishes the engine's own computed cost on
 * own-side rows instead.
 *
 * The two populations are the battery's OWN party rather than hand-set passives:
 * the fixture Fighter is a dwarf and carries `secondWindAction: 'minor'`; the
 * Cleric carries none and so pays the printed standard action.
 *
 * Run: npx tsx --test packages/shared/tests/combat/second-wind-view-cost.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, arena, runner } from './harness.js';
import { hero, foeMelee, PARTY } from './gap-team-party.js';
import { view } from '../../src/combat/view.js';
import { secondWindCost } from '../../src/combat/engine/commands.js';

/** Two seats: the dwarf Fighter on alice's, the ordinary Cleric on bob's. */
function board() {
  return encounter({
    options: { mode: 'table' },
    battlefield: arena(12, 10),
    combatants: [
      hero('fighter', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, controller: 'player:alice' }),
      hero('cleric', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 20, controller: 'player:bob' }),
      foeMelee('a', { pos: { x: 8, y: 3, elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 }),
    ],
  });
}

const rowFor = (state: ReturnType<typeof runner>['state'], uid: string, id: string) =>
  view(state, uid).combatants.find(c => c.id === id);

describe('the seat is told what its own Second Wind costs', () => {
  it('the two populations are real: the fixture Fighter is a dwarf, the Cleric is not', () => {
    // If this ever stops being true the two cases below stop testing what they say they test.
    const setupOf = (seat: string) => PARTY.heroes.find(h => h.seatId === seat)!.setup;
    assert.equal(setupOf('fighter').secondWindAction, 'minor', 'the fixture Fighter carries Dwarven Resilience');
    assert.equal(setupOf('cleric').secondWindAction, undefined, 'the fixture Cleric carries no such feature');
  });

  it('an ordinary hero: the standard action the rules print', () => {
    const r = runner(board()); r.start();
    assert.equal(rowFor(r.state, 'bob', 'cleric')?.secondWindAction, 'standard');
  });

  it('a dwarf: the minor action Dwarven Resilience prints', () => {
    const r = runner(board()); r.start();
    assert.equal(rowFor(r.state, 'alice', 'fighter')?.secondWindAction, 'minor');
  });

  it('a feature that makes it free is published as free', () => {
    const r = runner(encounter({
      options: { mode: 'table' },
      battlefield: arena(12, 10),
      combatants: [
        hero('cleric', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, controller: 'player:alice', secondWindAction: 'free' }),
        foeMelee('a', { pos: { x: 8, y: 3, elev: 0 }, initiativeBonus: 5, maxHp: 200, hp: 200 }),
      ],
    }));
    r.start();
    assert.equal(rowFor(r.state, 'alice', 'cleric')?.secondWindAction, 'free');
  });

  it('the published value IS the engine’s own, for every row that carries it', () => {
    // One definition, not a copy: whatever the engine would charge is what the seat is told.
    const r = runner(board()); r.start();
    for (const uid of ['alice', 'bob']) {
      for (const row of view(r.state, uid).combatants) {
        if (row.secondWindAction == null) continue;
        assert.equal(row.secondWindAction, secondWindCost(r.state.combatants[row.id]),
          `${row.id} was told a cost the engine would not charge`);
      }
    }
  });

  it('it rides the same own-side gate as the action budget, and leaks to no one else', () => {
    // The field says something about a hero's build, so it goes exactly where `actions` goes and
    // no further. The redaction rules are otherwise untouched.
    const r = runner(board()); r.start();
    const alice = view(r.state, 'alice');
    const foe = alice.combatants.find(c => c.id === 'a');
    assert.ok(foe, 'the enemy is on the board');
    assert.equal(foe.secondWindAction, undefined, 'an enemy row must not carry it');
    assert.equal(foe.actions, undefined, 'and still carries no budget either — the gate is unchanged');
    for (const row of alice.combatants) {
      if (row.side !== 'party') continue;
      assert.ok(row.secondWindAction != null, `${row.id}: an own-side row carries the cost`);
      assert.ok(row.actions != null, `${row.id}: beside the budget it is spent from`);
    }
  });

  it('the cost the seat reads is the cost the engine charges', () => {
    // The whole point: what the bar gates on and what the engine would charge agree, and they
    // DIFFER between the two heroes — which is why a fixed client-side guess could not work.
    const r = runner(board()); r.start();
    for (const [uid, id, want] of [['alice', 'fighter', 'minor'], ['bob', 'cleric', 'standard']] as const) {
      assert.equal(rowFor(r.state, uid, id)?.secondWindAction, secondWindCost(r.state.combatants[id]));
      assert.equal(secondWindCost(r.state.combatants[id]), want);
    }
    assert.notEqual(
      rowFor(r.state, 'alice', 'fighter')?.secondWindAction,
      rowFor(r.state, 'bob', 'cleric')?.secondWindAction,
      'two heroes in one party disagree about the cost — no single default can serve both',
    );
  });
});
