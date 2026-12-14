/**
 * 0.8.307 — "charm beast had the charmed beast take a move that provokes automatically. not bad! eventually
 * would be nice to have it MBA itself or otherwise use its basics" (ticket 1K4AM2oxMO67L0ylrLUN).
 *
 * Charm Beast (ID_FMP_POWER_14511, Druid Attack 7) prints no movement at all — "Hit: The target is dominated
 * until the end of your next turn." What the reporter watched is the engine's DOMINATED handling. RC p.230:
 * "the dominator chooses a single action for the creature to take on the creature's turn: a standard, a move,
 * a minor, or a free action. The only powers and other game features that the dominator can make the creature
 * use are ones that can be used at will". So the walk was a legal pick — but it was the ONLY pick once no ally
 * stood in reach, and in the record (seq 884–896) Adrik Bronzeknuckle walked one square toward its friends,
 * provoked from the War Chanter and took 6.
 *
 * `dominatedStep` now offers the creature's basic attacks beside its at-will cards, and a CHARGE at the
 * nearest of its own allies (an at-will action, RC p.240) before it falls back to the stagger.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.307-dominated-basics.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, mba, monster, monsterAttack, pc, runner, type Command } from './harness.js';
import { monsterPlaybook, nextCommand, runBrainTurn } from '../../src/proving/brain.js';
import { heroPlaybookFor } from '../../src/proving/heroBot.js';
import { mulberry32 } from '../../src/proving/rng.js';
import type { Combatant } from '../../src/combat/types.js';

const big = () => arena(24, 18);
const playbookFor = (c: Combatant) => c.side === 'party' ? heroPlaybookFor(c) : monsterPlaybook(c.role);

function turn(r: ReturnType<typeof runner>, id: string, seed = 1) {
  r.untilTurn(id);
  const res = runBrainTurn(r.state, id, r.rng, mulberry32(seed), playbookFor);
  r.state = res.state;
  r.log.push(...res.events);
  return res;
}

/** A monster whose only attack is its printed basic — no "at-will attack power" of another shape. */
const dagger = monsterAttack('Dagger', 12, 'ac', '1d4+5', { id: 'power-0', basic: 'melee' });

describe('0.8.307 — a dominated creature swings its basics', () => {
  it('charges its own ally rather than walking toward it', () => {
    // GIVEN — the thrall, dominated, with its nearest ally six squares away
    const r = runner(encounter({ battlefield: big(), combatants: [
      pc('hero', { pos: { x: 3, y: 13, elev: 0 }, initiativeBonus: -5 }),
      monster('thrall', { pos: { x: 10, y: 13, elev: 0 }, initiativeBonus: 5, speed: 6, powers: [dagger] }),
      monster('buddy', { pos: { x: 17, y: 13, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'thrall', effect: { kind: 'condition', condition: 'dominated', duration: 'saveEnds' }, sourceId: 'hero' });
    // WHEN
    r.d20(20, 20);
    const res = turn(r, 'thrall');
    // THEN — a charge that ends in a swing at its own side, not a bare walk
    assert.equal(res.rejected, 0, JSON.stringify(res.commands.filter(c => !c.legal)));
    const types = res.commands.map(c => c.command.type);
    assert.ok(types.includes('Charge'), `expected a Charge, got ${types.join(' > ')}`);
    const attacks = evs(res.events, 'AttackResolved');
    assert.ok(attacks.some(a => a.attackerId === 'thrall' && a.targetId === 'buddy'),
      `attacks: ${attacks.map(a => `${a.attackerId}>${a.targetId}`).join(', ') || 'none'}`);
  });

  it('a dominated HERO uses its melee basic attack on the ally beside it', () => {
    // GIVEN — the old filter wanted an at-will attack CARD with a creature target line, which a synthesized
    // melee basic attack is not, so a dominated character had nothing to swing.
    const r = runner(encounter({ battlefield: big(), combatants: [
      pc('thrall', { pos: { x: 10, y: 13, elev: 0 }, initiativeBonus: 5, controller: 'brain', powers: [mba(12, '1d8+4', { id: 'pw-mba' })] }),
      pc('friend', { pos: { x: 11, y: 13, elev: 0 }, initiativeBonus: 4, controller: 'brain', maxHp: 60 }),
      monster('gazer', { pos: { x: 3, y: 13, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'thrall', effect: { kind: 'condition', condition: 'dominated', duration: 'saveEnds' }, sourceId: 'gazer' });
    // WHEN — the dominator's one pick
    const step = nextCommand(r.state, 'thrall', mulberry32(1));
    // THEN
    assert.ok(step, 'the dominated hero has an action');
    assert.equal(step!.command.type, 'Attack');
    assert.deepEqual((step!.command as Extract<Command, { type: 'Attack' }>).targetIds, ['friend']);
    assert.equal((step!.command as Extract<Command, { type: 'Attack' }>).powerId, 'pw-mba');
  });

  it('with nothing reachable at all it still staggers (the old fallback stands)', () => {
    const r = runner(encounter({ battlefield: big(), combatants: [
      pc('hero', { pos: { x: 3, y: 13, elev: 0 }, initiativeBonus: -5 }),
      monster('thrall', { pos: { x: 10, y: 13, elev: 0 }, initiativeBonus: 5, speed: 4, powers: [dagger] }),
      monster('buddy', { pos: { x: 22, y: 13, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'thrall', effect: { kind: 'condition', condition: 'dominated', duration: 'saveEnds' }, sourceId: 'hero' });
    const step = nextCommand(r.state, 'thrall', mulberry32(1));
    assert.equal(step?.command.type, 'Move');
  });
});
