/**
 * 0.8.351 — lane T-RULES (plans/proving-grounds/EVERYTHING-RELEASE-1105.md §1 cluster 3, §3 decisions 3 and 4).
 *
 * A user's veteran L1 delve (run 7hxB02…, room 3), two tickets:
 *
 * RvySxgftasNTOHPjU8r7 — "Doesn't seem like 'stabilize' actually works on dying characters." The record shows the warlord's
 *   Stabilize WORKED (Heal 24 vs DC 15, `Stabilized`, no death save on the fighter's next turn). Nothing on the table said
 *   so until that turn. The engine half here is that every outcome is said out loud: a success says what it means, a failed
 *   check says it failed (the older `Stabilize` verb used to spend the standard in silence), damage that ends the stable
 *   state says the death saves are back, and a power or item that stabilizes has an effect (`stabilize`) for the by-hand
 *   floor. Heal skill, First Aid (prod glossary "Heal"): "Stabilize the Dying (DC 15): If the subject is dying, the subject
 *   stops making death saving throws until it takes damage. Being stabilized does not change the subject's current hit
 *   point total."
 *
 * Bc4CnzHU9Ugt7mFc48mX — "Iron Circle Enforcer completes charge even though knocked prone by Phantom Chasm." The record:
 *   the Enforcer had stood up at its previous turn; in round 3 the brain walked it two squares AWAY from Bledo and charged
 *   back into a square of Phantom Chasm's zone (prod card: "Any enemy that enters the zone falls prone"), fell prone there,
 *   and still made the charge attack. Not a charge from prone and not an interrupt — the zone's own entry tick on the last
 *   step. A charge knocked prone on its way now ends with no attack; the brain no longer plans a charge or a walk THROUGH
 *   such a square, and a creature whose own move ended prone keeps its standard for the attack it came for.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-rules-1105.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, ev, evs, has, monster, monsterAttack, noEv, pc, power, runner, type Runner } from './harness.js';
import type { PowerDef, ZoneEffects } from '../../src/combat/index.js';
import { monsterPlaybook, nextCommand, runBrainTurn } from '../../src/proving/brain.js';
import { heroPlaybookFor } from '../../src/proving/heroBot.js';
import { mulberry32 } from '../../src/proving/rng.js';
import { proneOnEntryCells } from '../../src/proving/brainProneZones.js';
import type { Combatant } from '../../src/combat/types.js';

const playbookFor = (c: Combatant) => (c.side === 'party' ? heroPlaybookFor(c) : monsterPlaybook(c.role));

// ── Stabilize ────────────────────────────────────────────────────────────

/** A medic beside a dying hero; an orc far off. The medic acts first. */
function dyingWard(heal = 5): Runner {
  const r = runner(encounter({ combatants: [
    pc('medic', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 10, skills: { Heal: heal } }),
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1 }),
    monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
  ] }));
  r.start();
  r.do({ type: 'SetHp', actorId: 'host', targetId: 'hero', hp: -2 });
  assert.equal(r.at('hero').status.dying, true, 'the hero is dying');
  return r;
}
const notes = (events: ReturnType<Runner['do']>): string[] => evs(events, 'Note').map(n => n.text);

describe('0.8.351 T-RULES — Stabilize says what it did (RvySxgftasNTOHPjU8r7)', () => {
  it('a successful Stabilize logs the stable state and its meaning; the hero then rolls no death save', () => {
    const r = dyingWard(5);
    r.d20(19); // the record's roll: 19 + 5 = 24
    const events = r.do({ type: 'Stabilize', actorId: 'medic', targetId: 'hero' });
    assert.equal(ev(events, 'Stabilized').byId, 'medic');
    assert.ok(notes(events).some(t => /makes no more death saving throws until it takes damage/.test(t) && /-2 hit points/.test(t)), notes(events).join(' | '));
    assert.equal(r.at('hero').hp, -2, 'being stabilized does not change the current hit point total');
    assert.equal(r.at('medic').actions.standard, 0, 'a standard action');
    const hisTurn = r.untilTurn('hero');
    void hisTurn;
    const end = r.endTurn();
    noEv(end, 'DeathSave');
  });

  it('a failed check says so (it used to spend the standard action in silence) and the death saves go on', () => {
    const r = dyingWard(5);
    r.d20(9); // 14 vs DC 15
    const events = r.do({ type: 'Stabilize', actorId: 'medic', targetId: 'hero' });
    noEv(events, 'Stabilized');
    assert.ok(notes(events).some(t => /does not stabilize hero \(Heal 14 vs DC 15\)/.test(t)), notes(events).join(' | '));
    assert.equal(r.at('hero').status.stable, false);
    r.untilTurn('hero');
    r.d20(12);
    assert.equal(evs(r.endTurn(), 'DeathSave').length, 1, 'the dying hero still rolls');
  });

  it('a stable hero is not rolled for again (the First Aid verb\'s refusal, now on the older verb too)', () => {
    const r = dyingWard(5);
    r.d20(15);
    r.do({ type: 'Stabilize', actorId: 'medic', targetId: 'hero' });
    r.at('medic').actions.standard = 1;
    const leg = r.check({ type: 'Stabilize', actorId: 'medic', targetId: 'hero' });
    assert.equal(leg.legal, false);
    assert.ok(leg.reasons.some(x => /already stable/.test(x)), leg.reasons.join('; '));
  });

  it('damage ends the stable state out loud, and the next turn rolls a death save', () => {
    const r = dyingWard(5);
    r.d20(15);
    r.do({ type: 'Stabilize', actorId: 'medic', targetId: 'hero' });
    const hit = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 2, type: [] } } });
    assert.equal(r.at('hero').status.stable, false);
    assert.ok(notes(hit).some(t => /no longer stable — death saving throws resume/.test(t)), notes(hit).join(' | '));
    r.untilTurn('hero');
    r.d20(12);
    assert.equal(evs(r.endTurn(), 'DeathSave').length, 1);
  });

  it('the `stabilize` effect (a power or item that says so, or by hand) stabilizes without a check', () => {
    const r = dyingWard(0);
    const events = r.do({ type: 'ApplyEffect', actorId: 'medic', sourceId: 'medic', targetId: 'hero', effect: { kind: 'stabilize', who: 'target' }, label: 'by hand: River of Life Gloves' });
    assert.equal(ev(events, 'Stabilized').byId, 'medic');
    noEv(events, 'RollMade');
    assert.equal(r.at('hero').status.stable, true);
    assert.equal(r.at('medic').actions.standard, 1, 'by hand charges no action');
  });

  it('the effect on a creature that is not dying is noted and changes nothing', () => {
    const r = dyingWard(0);
    const events = r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'medic', effect: { kind: 'stabilize', who: 'target' } });
    noEv(events, 'Stabilized');
    assert.ok(notes(events).some(t => /medic is not dying/.test(t)), notes(events).join(' | '));
    assert.equal(r.at('medic').status.stable, false);
  });
});

// ── Prone and the charge ─────────────────────────────────────────────────

/** Phantom Chasm's zone, as the grammar reads its Effect line: "Any enemy that enters the zone falls prone." */
function chasm(id = 'pw-chasm'): PowerDef {
  const effects: ZoneEffects = { onEnter: [{ kind: 'knockProne' }], filter: 'enemy' };
  return power({
    id, name: 'Phantom Chasm', usage: { kind: 'daily' }, keywords: ['arcane', 'illusion', 'implement', 'psychic', 'zone'],
    area: { kind: 'areaBurst', size: 1, within: 10 }, targets: { count: 'each', filter: 'enemy' },
    effect: [{ kind: 'zone', label: 'Phantom Chasm', shape: { kind: 'areaBurst', size: 1, within: 10 }, duration: 'encounter', effects }],
  });
}
const flail = monsterAttack('Heavy Flail', 7, 'ac', '2d6+6', { basic: 'melee' });

/**
 * The reporter's room in miniature: the wizard lays the chasm centred on the warlord (every square beside him is a
 * chasm square), the Enforcer stands two squares off. Wizard first, warlord next, Enforcer last.
 */
function chasmRoom(enforcerAt = { x: 8, y: 7 }, chasmAt = cell(6, 5)): Runner {
  const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
    // The wizard out of the Enforcer's charge (speed 6), so Bledo is the one in reach, as in the record.
    pc('wizo', { pos: { x: 0, y: 11, elev: 0 }, initiativeBonus: 20, powers: [chasm()] }),
    pc('bledo', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 15, maxHp: 60 }),
    monster('enforcer', { name: 'Iron Circle Enforcer', pos: { ...enforcerAt, elev: 0 }, initiativeBonus: 0, maxHp: 90, speed: 6, powers: [flail] }),
  ] }));
  r.start();
  r.do({ type: 'UsePower', actorId: 'wizo', powerId: 'pw-chasm', origin: chasmAt });
  r.untilTurn('enforcer');
  return r;
}

describe('0.8.351 T-RULES — a charge knocked prone on its way makes no attack (Bc4CnzHU9Ugt7mFc48mX)', () => {
  it('the record\'s case: the charge lands on a chasm square beside its target, falls prone there, and does not swing', () => {
    const r = chasmRoom({ x: 9, y: 5 });
    const events = r.do({ type: 'Charge', actorId: 'enforcer', targetId: 'bledo', path: [cell(8, 5), cell(7, 5)] });
    assert.ok(evs(events, 'ConditionApplied').some(c => c.kind === 'prone' && c.targetId === 'enforcer'), 'the chasm knocks it down');
    assert.equal(has(r.at('enforcer'), 'prone'), true);
    noEv(events, 'AttackDeclared');
    assert.ok(notes(events).some(t => /knocked prone during the charge — the charge ends there with no attack/.test(t)), notes(events).join(' | '));
    assert.equal(r.at('enforcer').actions.standard, 0, 'the standard action stays spent, as for any charge stopped short');
    assert.equal(r.at('bledo').hp, 60, 'Bledo takes nothing');
    assert.equal(has(r.at('enforcer'), 'charging'), false, 'the charge is over');
  });

  it('knocked prone mid-move, the charger stops in the square where it fell (and makes no attack)', () => {
    // The chasm sits between the Enforcer and Bledo; the charge's lane runs through it.
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      pc('wizo', { pos: { x: 2, y: 9, elev: 0 }, initiativeBonus: 20, powers: [chasm()] }),
      pc('bledo', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 15, maxHp: 60 }),
      monster('enforcer', { pos: { x: 11, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 90, speed: 6, powers: [flail] }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'wizo', powerId: 'pw-chasm', origin: cell(8, 5) }); // squares x 7–9
    r.untilTurn('enforcer');
    const events = r.do({ type: 'Charge', actorId: 'enforcer', targetId: 'bledo', path: [cell(10, 5), cell(9, 5), cell(8, 5), cell(7, 5), cell(6, 5)] });
    const moved = ev(events, 'Moved');
    assert.deepEqual({ x: moved.to.x, y: moved.to.y }, { x: 9, y: 5 }, 'it stops on the first chasm square');
    assert.equal(moved.interrupted, true);
    noEv(events, 'AttackDeclared');
    assert.ok(notes(events).some(t => /knocked prone during the charge/.test(t)), notes(events).join(' | '));
  });

  it('a walk that steps into the chasm stops where it fell prone', () => {
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      pc('wizo', { pos: { x: 2, y: 9, elev: 0 }, initiativeBonus: 20, powers: [chasm()] }),
      monster('enforcer', { pos: { x: 11, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 90, speed: 6, powers: [flail] }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'wizo', powerId: 'pw-chasm', origin: cell(8, 5) });
    r.untilTurn('enforcer');
    const events = r.do({ type: 'Move', actorId: 'enforcer', path: [cell(10, 5), cell(9, 5), cell(8, 5), cell(7, 5), cell(6, 5)], mode: 'walk' });
    assert.deepEqual({ x: r.at('enforcer').pos.x, y: r.at('enforcer').pos.y }, { x: 9, y: 5 });
    assert.equal(ev(events, 'Moved').interrupted, true);
  });

  it('a prone hero cannot charge, walk, run or shift — only crawl (or stand up first)', () => {
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      pc('bledo', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 15 }),
      monster('orc', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 90 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'bledo', effect: { kind: 'knockProne' } });
    const charge = r.check({ type: 'Charge', actorId: 'bledo', targetId: 'orc', path: [cell(4, 5), cell(5, 5), cell(6, 5), cell(7, 5)] });
    assert.equal(charge.legal, false);
    assert.ok(charge.reasons.some(x => /prone creature cannot charge/.test(x)), charge.reasons.join('; '));
    for (const mode of ['walk', 'run', 'shift'] as const) {
      const leg = r.check({ type: 'Move', actorId: 'bledo', path: [cell(4, 5)], mode });
      assert.equal(leg.legal, false, `${mode} while prone`);
    }
    assert.equal(r.check({ type: 'Move', actorId: 'bledo', path: [cell(4, 5)], mode: 'crawl' }).legal, true, 'crawling is how a prone creature moves');
    r.do({ type: 'StandUp', actorId: 'bledo' });
    assert.equal(r.check({ type: 'Move', actorId: 'bledo', path: [cell(4, 5)], mode: 'walk' }).legal, true, 'standing up (a move action) frees the walk');
  });
});

describe('0.8.351 T-RULES — the brain and prone (decision 3)', () => {
  it('a prone monster with its move action stands first, then acts', () => {
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      pc('bledo', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 15, maxHp: 60 }),
      monster('enforcer', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 90, powers: [flail] }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'enforcer', effect: { kind: 'knockProne' } });
    r.untilTurn('enforcer');
    const first = nextCommand(r.state, 'enforcer', mulberry32(3), { playbook: monsterPlaybook('soldier') });
    assert.equal(first?.command.type, 'StandUp', first?.rationale);
    const res = runBrainTurn(r.state, 'enforcer', r.rng, mulberry32(3), playbookFor);
    const kinds = res.commands.map(c => c.command.type);
    assert.equal(kinds[0], 'StandUp');
    assert.ok(kinds.includes('Attack'), `it swings after standing: ${kinds.join(' > ')}`);
  });

  it('knows the chasm squares that would knock it down (and not those it already stands in)', () => {
    const r = chasmRoom();
    const cells = proneOnEntryCells(r.state, r.at('enforcer'));
    assert.equal(cells.size, 9);
    assert.ok(cells.has('7,6') && cells.has('6,5'));
    assert.equal(proneOnEntryCells(r.state, r.at('bledo')).size, 0, 'the zone knocks down enemies only');
  });

  it('the reporter\'s room: no charge into the chasm; it steps in, falls prone, and still swings with its standard', () => {
    const r = chasmRoom();
    const res = runBrainTurn(r.state, 'enforcer', r.rng, mulberry32(3), playbookFor);
    const kinds = res.commands.map(c => c.command.type);
    // In the record it walked two squares away and charged back into the chasm square beside Bledo.
    assert.equal(kinds.includes('Charge'), false, `no charge into a square that knocks it prone: ${kinds.join(' > ')}`);
    // It walked (or shifted) into a chasm square beside Bledo, fell prone there, and attacked prone (−2) with the
    // standard it kept — it did not spend the standard standing back up.
    const attack = kinds.indexOf('Attack');
    assert.ok(attack > 0, `it attacks after its move: ${kinds.join(' > ')}`);
    assert.equal(kinds.slice(0, attack).includes('StandUp'), false, `it did not stand with the standard first: ${kinds.join(' > ')}`);
  });

  it('a charge leg never steps into a chasm square on the way (the lane goes round it when one exists)', () => {
    // Bledo outside the chasm; the straight lane from the Enforcer crosses it, a lane round it exists.
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      pc('wizo', { pos: { x: 2, y: 10, elev: 0 }, initiativeBonus: 20, powers: [chasm()] }),
      pc('bledo', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 15, maxHp: 60 }),
      monster('enforcer', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 90, speed: 6, powers: [flail] }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'wizo', powerId: 'pw-chasm', origin: cell(7, 5) }); // squares x 6–8, y 4–6
    r.untilTurn('enforcer');
    const zone = proneOnEntryCells(r.state, r.at('enforcer'));
    const res = runBrainTurn(r.state, 'enforcer', r.rng, mulberry32(3), playbookFor);
    for (const c of res.commands) {
      if (c.command.type !== 'Charge') continue;
      assert.equal(c.command.path.some(p => zone.has(`${p.x},${p.y}`)), false, `the charge lane enters the chasm: ${JSON.stringify(c.command.path)}`);
    }
    // Whatever it chose, it did not swing while prone from a charge.
    assert.equal(res.events.some(e => e.body.type === 'Note' && /knocked prone during the charge/.test(e.body.text)), false);
  });
});
