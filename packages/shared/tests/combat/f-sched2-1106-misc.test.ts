/**
 * 0.8.353 (F-SCHED2 — F-MISC's owed items): the DM's misc number on a MONSTER's attack, the public log's "by hand"
 * for an enemy attacker, and the enemy misc defence kept from a side that cannot see the creature.
 * Run: node --import tsx --test packages/shared/tests/combat/f-sched2-1106-misc.test.ts
 *
 * The engine side needs nothing new: `AttackOptions.miscAttack` / `miscDamage` already ride any Attack / UsePower /
 * Charge (0.8.351). What is new is that an engine-played monster's command carries them (the host tab adds the DM's
 * numbers to the brain's command — client miscUi.brainMiscCommand), and the public row shows them.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, ev, evs, monster, monsterAttack, pc, power, runner, type Runner } from './harness.js';
import { createEncounter, combatLogFromEvents, redactEventsForSide, replay, view } from '../../src/combat/index.js';
import type { Command, EncounterSetup, EncounterState, PowerDef } from '../../src/combat/types.js';
import { nextCommand, monsterPlaybook } from '../../src/proving/brain.js';
import { mulberry32 } from '../../src/proving/rng.js';

function strike(): PowerDef {
  return power({
    id: 'pw-strike', name: 'Test Strike', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true },
    targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 6, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat: 5, type: [] } }],
  });
}
const CLAW = monsterAttack('Claw', 5, 'ac', '1d6', { id: 'pw-claw', targets: { count: 'one', filter: 'enemy' } });

function setupOf(): EncounterSetup {
  return {
    battlefield: arena(),
    combatants: [
      pc('hero', { name: 'Borin', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u1', powers: [strike()], defenses: { ac: 18, fort: 15, ref: 14, will: 13 } }),
      monster('orc', { name: 'Orc', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 80, powers: [CLAW] }),
    ],
    objects: [],
    options: {
      mode: 'delve', exploration: false,
      autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false },
      knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: false,
    },
  };
}
function started(): Runner {
  const r = runner(createEncounter(setupOf()));
  r.do({ type: 'StartEncounter', actorId: 'host' });
  r.untilTurn('orc');
  return r;
}
/** The same state with the orc unseen by the party (a creature behind a wall / invisible). */
function unseenOrc(s: EncounterState): EncounterState {
  const out = structuredClone(s);
  out.combatants.orc.status.seenBy = out.combatants.orc.status.seenBy.filter(x => x !== 'party');
  return out;
}

describe('F-SCHED2 (F-MISC owed): the DM\'s misc number on a monster\'s attack', () => {
  it('a brain-planned attack carrying miscAttack / miscDamage rolls them as "by hand" terms', () => {
    const r = started();
    // What the host does: the brain plans the swing, the host adds the DM's numbers (miscUi.brainMiscCommand).
    const step = nextCommand(r.state, 'orc', mulberry32(7), { playbook: monsterPlaybook('soldier') });
    assert.ok(step && (step.command.type === 'Attack' || step.command.type === 'UsePower'), JSON.stringify(step?.command));
    const cmd = { ...step!.command, options: { ...((step!.command as { options?: object }).options ?? {}), miscAttack: 3, miscDamage: 2 } };
    r.d20(10).die(6, 4);
    const events = r.do(cmd as never);
    const res = ev(events, 'AttackResolved');
    assert.equal(res.total, 18, '10 + 5 + 3 by hand vs AC 18');
    assert.equal(res.outcome, 'hit');
    assert.ok(res.terms.some(t => t.label === 'by hand' && t.value === 3), JSON.stringify(res.terms));
    assert.equal(ev(events, 'DamageApplied').amount, 6, '1d6 [4] + 2 by hand');
  });

  it('the public row shows "by hand +3" for a SEEN enemy attacker; the total stays DM math', () => {
    const r = started();
    r.d20(10).die(6, 4);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-claw', targetIds: ['hero'], options: { miscAttack: 3 } });
    const drafts = combatLogFromEvents(r.state, events, { side: 'party' });
    const entry = drafts.find(d => d.entry.kind === 'power')!;
    const row = entry.entry.targets![0];
    assert.equal(row.byHand, 'by hand +3');
    assert.equal((row as { total?: number }).total, undefined, 'no attack total on the public row');
    assert.ok(!JSON.stringify(entry.entry).includes('"total":18'), 'the attack total is not published');
  });

  it('an UNSEEN enemy attacker keeps its by-hand number off the public row', () => {
    const r = started();
    r.d20(10).die(6, 4);
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'pw-claw', targetIds: ['hero'], options: { miscAttack: 3 } });
    const drafts = combatLogFromEvents(unseenOrc(r.state), events, { side: 'party' });
    const rows = drafts.flatMap(d => d.entry.targets ?? []);
    assert.ok(rows.length > 0, 'the hero\'s row is still there');
    assert.ok(rows.every(t => !t.byHand), JSON.stringify(rows));
  });

  it('a record whose monster command carries the numbers replays bit for bit', () => {
    const setup = setupOf();
    const r = runner(createEncounter(setup));
    const cmds: Command[] = [];
    const push = (c: Command): void => { cmds.push(c); r.do(c); };
    push({ type: 'StartEncounter', actorId: 'host' });
    assert.equal(r.state.order[r.state.turnIndex], 'orc', 'the orc acts first');
    r.d20(10).die(6, 4);
    push({ type: 'Attack', actorId: 'orc', powerId: 'pw-claw', targetIds: ['hero'], options: { miscAttack: 3, miscDamage: 2 } });
    push({ type: 'EndTurn', actorId: 'orc' });
    const replayed = replay(setup, cmds, r.state.rngLog);
    assert.deepEqual(replayed.rejected, []);
    assert.deepStrictEqual(replayed.state, r.state);
    assert.ok(r.at('hero').hp < r.at('hero').maxHp);
  });
});

describe('F-SCHED2 (F-MISC owed): the enemy misc defence is redacted for a side that cannot see the creature', () => {
  it('seen: the party gets the MiscDefenseSet and its command; unseen: neither', () => {
    const r = started();
    const events = r.do({ type: 'SetMiscDefense', actorId: 'host', targetId: 'orc', misc: { ac: 2 } });
    const seen = redactEventsForSide(r.state, events, 'party');
    assert.ok(seen.some(e => e.body.type === 'MiscDefenseSet'), 'a seen orc: the line is the table\'s');
    const hidden = redactEventsForSide(unseenOrc(r.state), events, 'party');
    assert.equal(hidden.filter(e => e.body.type === 'MiscDefenseSet').length, 0, 'the MiscDefenseSet is dropped');
    assert.equal(hidden.filter(e => e.body.type === 'CommandExecuted' && JSON.stringify(e.body).includes('SetMiscDefense')).length, 0, 'and the command that carried it');
    assert.equal(evs(hidden, 'MiscDefenseSet').length, 0);
  });

  it('the party view never carries an enemy\'s misc defence (own side only); the enemy side sees its own', () => {
    const r = started();
    r.do({ type: 'SetMiscDefense', actorId: 'host', targetId: 'orc', misc: { ac: 2, will: -1 } });
    const pv = view(r.state, 'party');
    const orc = pv.combatants.find(c => c.id === 'orc');
    assert.equal((orc as { miscDefense?: unknown } | undefined)?.miscDefense, undefined);
    const ev2 = view(r.state, 'enemy');
    assert.deepEqual(ev2.combatants.find(c => c.id === 'orc')?.miscDefense, { ac: 2, will: -1 });
  });
});
