/**
 * 0.8.342 — a dominated creature's attacks (lane attack-flow-1016; 0.8.333 tracker #9: "a dominated creature can
 * target itself with its basic attacks"; the 0.8.333 owed item "the brain's own dominated pick").
 *
 * RULES
 *   RC p.230 (Dominated): "The creature can't take actions voluntarily. Instead, the dominator chooses a single action for
 *     the creature to take on the creature's turn: a standard, a move, a minor, or a free action. The only powers and other
 *     game features that the dominator can make the creature use are ones that can be used at will, such as at-will
 *     powers. … In spite of this condition, the creature's allies remain its allies, and its enemies remain its enemies."
 *   A melee attack reaches the squares adjacent to the attacker (RC "Melee attacks"; "Adjacent squares"), and no creature
 *   is adjacent to itself; a "one creature" / "one enemy" target line names another creature — only a target line that
 *   names "you" includes the user.
 *
 * What changed: an attack aimed at its own user is refused in the target rule itself (`selfTargetRefusal`) with those
 * words — it was refused before only as "out of reach (distance 0)" or "not a legal target", which read like a range
 * problem; a command the dominator makes the creature take (`byDominator`) may use only an at-will power (the window and
 * the brain offered only those; the command itself now refuses anything else). The brain playing a monster dominator's
 * part already had the dominated hero swing at its own allies (0.8.307); these tests pin it for a hero dominated by a
 * monster's own attack in a delve whose seats answer their windows, with a melee and with a ranged hero.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.342-dominated-targets.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, mba, monster, monsterAttack, pc, power, rba, runner, longbow, type Command } from './harness.js';
import { monsterPlaybook, nextCommand, runBrainTurn } from '../../src/proving/brain.js';
import { heroPlaybookFor } from '../../src/proving/heroBot.js';
import { mulberry32 } from '../../src/proving/rng.js';
import type { Combatant, PowerDef } from '../../src/combat/types.js';

const playbookFor = (c: Combatant) => c.side === 'party' ? heroPlaybookFor(c) : monsterPlaybook(c.role);

/** The mind flayer's domination: "Hit: the target is dominated until the end of the flayer's next turn". */
const dominate = monsterAttack('Dominate', 30, 'will', '1d4', { id: 'dominate', area: { kind: 'ranged', range: 10 }, hit: [{ kind: 'condition', condition: 'dominated', duration: 'eont', who: 'target' } as never] });

const cleave = (): PowerDef => power({
  id: 'thrall-cleave', name: 'Cleave', keywords: ['weapon'], usage: { kind: 'atWill' }, area: { kind: 'melee', reach: 1, weapon: true },
  targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 10, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '1d8+4', type: [] } }],
});
const brute = (): PowerDef => power({
  id: 'thrall-brute', name: 'Brute Strike', keywords: ['weapon'], usage: { kind: 'daily' }, area: { kind: 'melee', reach: 1, weapon: true },
  targets: { count: 'one', filter: 'creature' }, attack: { vs: 'ac', bonus: 10, kind: 'melee', weapon: true }, hit: [{ kind: 'damage', damage: { dice: '3d8+4', type: [] } }],
});

/** The thrall (a seat's hero) and its friend; the flayer dominates the thrall on the flayer's turn. */
function field(opts: { friendAt?: { x: number; y: number }; ranged?: boolean } = {}) {
  const friendAt = opts.friendAt ?? { x: 6, y: 5 };
  const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
    monster('flayer', { pos: { x: 13, y: 5, elev: 0 }, initiativeBonus: 30, maxHp: 300, powers: [dominate] }),
    opts.ranged
      ? pc('thrall', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', weapon: longbow, powers: [mba(8, '1d4', { id: 'thrall-mba' }), rba(12, '1d10+4', { id: 'thrall-rba' })] })
      : pc('thrall', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', powers: [mba(12, '1d8+4', { id: 'thrall-mba' }), cleave(), brute()] }),
    pc('friend', { pos: { x: friendAt.x, y: friendAt.y, elev: 0 }, initiativeBonus: 5, controller: 'player:u2', maxHp: 80 }),
  ], options: { autoPlayerReactions: false } }));
  r.start();
  r.d20(19);
  r.do({ type: 'Attack', actorId: 'flayer', powerId: 'dominate', targetIds: ['thrall'] });
  r.endTurn();
  assert.equal(r.turn(), 'thrall');
  assert.ok(r.at('thrall').conditions.some(c => c.kind === 'dominated'));
  return r;
}

const attackOf = (cmd: Command | undefined) => cmd && cmd.type === 'Attack' ? cmd : null;

describe('0.8.342 #2 an attack never targets its own user (the target rule, with the rule\'s words)', () => {
  it('a hero\'s own melee and ranged basic attacks at itself are refused, saying why', () => {
    const r = runner(encounter({ battlefield: arena(10, 10), combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', powers: [mba(8, '1d8+4', { id: 'h-mba' }), rba(8, '1d10', { id: 'h-rba' })] }),
      monster('orc', { pos: { x: 6, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    const melee = r.check({ type: 'Attack', actorId: 'hero', powerId: 'h-mba', targetIds: ['hero'] });
    assert.equal(melee.legal, false);
    assert.ok(melee.reasons.some(x => /cannot attack itself with Melee Basic Attack: a melee attack reaches adjacent squares, and no creature is adjacent to itself/.test(x)), melee.reasons.join(' | '));
    const ranged = r.check({ type: 'Attack', actorId: 'hero', powerId: 'h-rba', targetIds: ['hero'] });
    assert.equal(ranged.legal, false);
    assert.ok(ranged.reasons.some(x => /cannot attack itself with Ranged Basic Attack/.test(x)), ranged.reasons.join(' | '));
  });

  it('the dominator cannot make the thrall attack itself either', () => {
    const r = field();
    const self = r.check({ type: 'Attack', actorId: 'thrall', powerId: 'thrall-mba', targetIds: ['thrall'], byDominator: true } as Command);
    assert.equal(self.legal, false);
    assert.ok(self.reasons.some(x => /cannot attack itself/.test(x)), self.reasons.join(' | '));
    // …nor list itself as a legal target for the card.
    const preview = r.check({ type: 'Attack', actorId: 'thrall', powerId: 'thrall-mba', targetIds: [], byDominator: true } as Command);
    assert.ok(!(preview.preview?.legalTargets ?? []).includes('thrall'));
  });

  it('a card whose target line names "you" is untouched (a personal or ally-or-self card still reaches its user)', () => {
    const r = runner(encounter({ battlefield: arena(10, 10), combatants: [
      pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', powers: [power({
        id: 'h-bless', name: 'Bolstering Strike', area: { kind: 'ranged', range: 5 }, targets: { count: 'one', filter: 'allyOrSelf' },
        attack: { vs: 'will', bonus: 0, kind: 'ranged' }, hit: [{ kind: 'heal', amount: 5, who: 'target' } as never],
      })] }),
      monster('orc', { pos: { x: 8, y: 3, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    const own = r.check({ type: 'Attack', actorId: 'hero', powerId: 'h-bless', targetIds: ['hero'] });
    assert.ok(!own.reasons.some(x => /cannot attack itself/.test(x)), own.reasons.join(' | '));
  });
});

describe('0.8.342 #2 the dominator makes the creature use an at-will power only (RC p.230)', () => {
  it('a daily power in the dominated hero\'s name is refused; its at-will and its basic attack are not', () => {
    const r = field();
    const daily = r.check({ type: 'Attack', actorId: 'thrall', powerId: 'thrall-brute', targetIds: ['friend'], byDominator: true } as Command);
    assert.equal(daily.legal, false);
    assert.ok(daily.reasons.some(x => /only an at-will power, and Brute Strike is not one/.test(x)), daily.reasons.join(' | '));
    assert.equal(r.check({ type: 'Attack', actorId: 'thrall', powerId: 'thrall-cleave', targetIds: ['friend'], byDominator: true } as Command).legal, true);
    assert.equal(r.check({ type: 'Attack', actorId: 'thrall', powerId: 'thrall-mba', targetIds: ['friend'], byDominator: true } as Command).legal, true);
  });
});

describe('0.8.342 #2 a hero a monster dominates is played by the brain into an at-will attack on its own ally', () => {
  it('melee: the ally beside it is attacked with an at-will (never the thrall itself), and the turn ends', () => {
    const r = field();
    const step = nextCommand(r.state, 'thrall', mulberry32(1), { playbook: playbookFor(r.at('thrall')) });
    const atk = attackOf(step?.command);
    assert.ok(atk, `an attack: ${JSON.stringify(step)}`);
    assert.deepEqual(atk!.targetIds, ['friend']);
    assert.ok(['thrall-mba', 'thrall-cleave'].includes(atk!.powerId), atk!.powerId);
    r.d20(15);
    const res = runBrainTurn(r.state, 'thrall', r.rng, mulberry32(1), playbookFor);
    assert.equal(res.rejected, 0, JSON.stringify(res.commands.filter(c => !c.legal)));
    const swings = evs(res.events, 'AttackResolved');
    assert.ok(swings.some(a => a.attackerId === 'thrall' && a.targetId === 'friend'), JSON.stringify(swings.map(a => `${a.attackerId}>${a.targetId}`)));
    assert.ok(!swings.some(a => a.targetId === 'thrall'));
  });

  it('ranged: an archer shoots the ally four squares away', () => {
    const r = field({ ranged: true, friendAt: { x: 9, y: 5 } });
    const step = nextCommand(r.state, 'thrall', mulberry32(1), { playbook: playbookFor(r.at('thrall')) });
    const atk = attackOf(step?.command);
    assert.ok(atk, `an attack: ${JSON.stringify(step)}`);
    assert.deepEqual([atk!.powerId, atk!.targetIds], ['thrall-rba', ['friend']]);
  });

  it('with no ally in reach it charges the ally (an at-will action) or, with no charge route, walks toward it — as before', () => {
    const r = field({ friendAt: { x: 14, y: 10 } });
    const step = nextCommand(r.state, 'thrall', mulberry32(1), { playbook: playbookFor(r.at('thrall')) });
    assert.ok(step && (step.command.type === 'Charge' || step.command.type === 'Move'), JSON.stringify(step));
    if (step!.command.type === 'Charge') assert.equal(step!.command.targetId, 'friend');
  });
});
