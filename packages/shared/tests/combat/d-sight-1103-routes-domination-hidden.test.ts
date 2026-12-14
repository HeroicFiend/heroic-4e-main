/**
 * 0.8.348 (lane D-SIGHT, items 3, 4 and 8) — a seat's drawn route, domination, hidden per observer.
 *
 *   3. A seat may draw a deliberately provoking route: a Move without `autoRoute`, and a power's walk answered with
 *      `ChooseMoveDestination.path` (0.8.341), walk the squares as drawn and provoke from them (the seat chose).
 *      `autoRoute` (every delve drag) still walks the quiet way round.
 *   4. Domination (RC p.230): the dominator chooses; a dominated creature cannot be made to attack itself (plan
 *      decision 2, Nov 3) — refused in the rule's words; the dominator may use only at-will powers.
 *   8. Hidden per observer (0.8.331): the viewing side's own hidden creature carries the enemies it is hidden from and the
 *      ones that see it (`ViewCombatant.status.hiddenFrom` / `seenBy`, `hiddenFromIds`) — the answer the display reads.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-sight-1103-routes-domination-hidden.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, mba, monster, monsterAttack, pc, power, runner, type Runner } from './harness.js';
import { view } from '../../src/combat/view.js';
import { hiddenFromIds } from '../../src/combat/conditions.js';
import type { Command, Decision } from '../../src/combat/types.js';

// ── 3. the drawn route ────────────────────────────────────────────────────

/** The hero at (2,5) walks to (6,5); the orc stands at (4,3). A route bent past it (y = 4) and the straight one along
 *  y = 5 cost the same; only the bent one leaves squares beside the orc. */
function route(): Runner {
  const r = runner(encounter({ battlefield: arena(12, 10), combatants: [
    pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, speed: 6, maxHp: 200 }),
    monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start();
  r.state.combatants.orc.status.alerted = true;
  return r;
}
const bent = [cell(3, 4), cell(4, 4), cell(5, 4), cell(6, 5)];

describe('D-SIGHT 3 — a drawn route is walked as drawn and provokes; a drag (autoRoute) walks the quiet way', () => {
  it('drawn square by square (no autoRoute): the bent route is walked and the orc swings', () => {
    const r = route();
    const res = r.do({ type: 'Move', actorId: 'hero', path: bent, mode: 'walk' });
    assert.ok(evs(res, 'OAProvoked').some(e => e.byId === 'orc'), 'the seat chose to walk past it');
    assert.deepEqual((r.at('hero').history.lastMovePath ?? []).slice(1).map(c => `${c.x},${c.y}`), bent.map(c => `${c.x},${c.y}`));
  });

  it('the same squares sent as a drag (autoRoute): the engine walks the quiet route instead', () => {
    const r = route();
    const res = r.do({ type: 'Move', actorId: 'hero', path: bent, mode: 'walk', autoRoute: true });
    assert.equal(evs(res, 'OAProvoked').length, 0);
    assert.deepEqual([r.at('hero').pos.x, r.at('hero').pos.y], [6, 5]);
  });

  it('a power\'s walk answered with a route (ChooseMoveDestination.path) walks that route and provokes from it', () => {
    const stride = power({ id: 'pw-stride', name: 'Bold Stride', action: 'move', effect: [{ kind: 'move', squares: 4, who: 'self' }] } as never);
    const r = runner(encounter({
      options: { mode: 'table' as const, exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: false },
      battlefield: arena(12, 10),
      combatants: [
        pc('hero', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 40, controller: 'player:a', powers: [stride, mba(8)], maxHp: 200 }),
        monster('orc', { pos: { x: 4, y: 3, elev: 0 }, initiativeBonus: 5 }),
      ],
    }));
    r.start();
    r.state.combatants.orc.status.alerted = true;
    const opened = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-stride' });
    const d = evs(opened, 'DecisionOpened').map(e => e.decision).find(x => x.kind === 'moveDestination') as Extract<Decision, { kind: 'moveDestination' }> | undefined;
    assert.ok(d, 'the walk asks the seat where');
    const res = r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d!.id, path: bent } as Command);
    const provoked = [...evs(res, 'OAProvoked'), ...r.state.pendingDecisions.filter(x => x.kind === 'opportunityAttack').map(x => ({ byId: x.forId }))];
    assert.ok(provoked.some(e => e.byId === 'orc') || evs(r.log, 'OAProvoked').some(e => e.byId === 'orc'), 'the route past the orc provokes it');
  });
});

// ── 4. domination ──────────────────────────────────────────────────────────

const slam = monsterAttack('Slam', 12, 'ac', '6', { id: 'slam', basic: 'melee' });
const stomp = monsterAttack('Stomp', 12, 'fort', '10', { id: 'stomp', usage: { kind: 'encounter' } });

/** The druid's seat dominates the beast (Charm Beast's hit); the goblin is the beast's own ally. */
function charmed(): Runner {
  const r = runner(encounter({
    battlefield: arena(16, 12),
    combatants: [
      pc('druid', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, controller: 'player:u' }),
      monster('beast', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 60, powers: [slam, stomp] }),
      monster('goblin', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 60 }),
    ],
    options: { autoPlayerReactions: false },
  }));
  r.start();
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'beast', effect: { kind: 'condition', condition: 'dominated', duration: 'saveEnds' }, sourceId: 'druid' });
  r.endTurn();
  return r;
}
const windowOf = (r: Runner) => r.state.pendingDecisions.find((d): d is Extract<Decision, { kind: 'dominatedAction' }> => d.kind === 'dominatedAction');

describe('D-SIGHT 4 — the dominator\'s seat chooses; never at itself; at-will only', () => {
  it('the druid\'s window lists the beast\'s basic at the goblin and a walk — not its encounter power, never itself', () => {
    const r = charmed();
    const w = windowOf(r);
    assert.ok(w && w.forId === 'druid');
    assert.ok(w!.options.some(o => o.key === 'atk:slam:goblin'));
    assert.ok(!w!.options.some(o => o.key.startsWith('atk:stomp')), 'an encounter power is not the dominator\'s to use');
    assert.ok(!w!.options.some(o => o.key.endsWith(':beast')));
    assert.ok(w!.moveCells.length > 0);
  });

  it('decision 2: a pick that names the beast itself is refused — not a choice, and in the rule\'s words as a command', () => {
    const r = charmed();
    const w = windowOf(r)!;
    const pick = r.check({ type: 'ChooseDominatedAction', actorId: 'druid', decisionId: w.id, option: 'atk:slam:beast' } as Command);
    assert.equal(pick.legal, false);
    const forced = r.check({ type: 'Attack', actorId: 'beast', powerId: 'slam', targetIds: ['beast'], byDominator: true } as Command);
    assert.equal(forced.legal, false);
    assert.ok(forced.reasons.some(x => /beast cannot attack itself with Slam/.test(x)), forced.reasons.join(' | '));
    assert.ok(windowOf(r), 'the window stays open for another pick');
  });

  it('the 0.8.333 repro: a dominated hero\'s basic attack cannot target the hero itself', () => {
    const dominate = monsterAttack('Dominate', 30, 'will', '1d4', { id: 'dominate', area: { kind: 'ranged', range: 10 }, hit: [{ kind: 'condition', condition: 'dominated', duration: 'eont', who: 'target' } as never] });
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      monster('flayer', { pos: { x: 13, y: 5, elev: 0 }, initiativeBonus: 30, maxHp: 300, powers: [dominate] }),
      pc('thrall', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 10, controller: 'player:u1', powers: [mba(12, '1d8+4', { id: 'thrall-mba' })] }),
    ], options: { autoPlayerReactions: false } }));
    r.start();
    r.d20(19);
    r.do({ type: 'Attack', actorId: 'flayer', powerId: 'dominate', targetIds: ['thrall'] });
    r.endTurn();
    const self = r.check({ type: 'Attack', actorId: 'thrall', powerId: 'thrall-mba', targetIds: ['thrall'], byDominator: true } as Command);
    assert.equal(self.legal, false);
    assert.ok(self.reasons.some(x => /thrall cannot attack itself/.test(x)), self.reasons.join(' | '));
  });
});

// ── 8. hidden per observer, exposed ────────────────────────────────────────

function hiding(): Runner {
  const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
    pc('rogue', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 20 }),
    monster('ogreA', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 0 }),
    monster('ogreB', { pos: { x: 13, y: 5, elev: 0 }, initiativeBonus: 0 }),
    monster('lurk', { pos: { x: 14, y: 10, elev: 0 }, initiativeBonus: 0 }),
  ] }));
  r.start();
  for (const id of ['ogreA', 'ogreB']) r.state.combatants[id].status.seenBy = ['party', 'enemy'];
  r.state.combatants.lurk.status.seenBy = ['enemy'];
  const rogue = r.at('rogue');
  rogue.status.hidden = true;
  for (const id of ['ogreA', 'lurk']) rogue.conditions.push({ id: `h-${id}`, kind: 'hidden', sourceId: 'rogue', duration: { kind: 'permanent' }, appliedRound: 1, armed: true, data: { vsId: id, stealth: 17 } } as never);
  return r;
}

describe('D-SIGHT 8 — hidden per observer, in the state and in the party\'s view', () => {
  it('hiddenFromIds: the living creatures it is hidden from', () => {
    const r = hiding();
    assert.deepEqual(hiddenFromIds(r.state, r.at('rogue')), ['lurk', 'ogreA']);
    r.state.combatants.ogreA.status.dead = true;
    assert.deepEqual(hiddenFromIds(r.state, r.at('rogue')), ['lurk'], 'a dead observer\'s mark names nobody');
  });

  it('the party\'s view of its own rogue: hidden from ogreA, seen by ogreB — the lurker the party never saw is not named', () => {
    const r = hiding();
    const v = view(r.state, 'party').combatants.find(c => c.id === 'rogue')!;
    assert.equal(v.status.hidden, true);
    assert.deepEqual(v.status.hiddenFrom, ['ogreA']);
    assert.deepEqual(v.status.seenBy, ['ogreB']);
  });

  it('the enemy side sees the rogue (ogreB does) and — 0.8.349 (U-ROUTE) — which of ITS OWN creatures the rogue is hidden from; nothing when not hidden', () => {
    const r = hiding();
    const ev = view(r.state, 'enemy').combatants.find(c => c.id === 'rogue');
    assert.ok(ev, 'ogreB sees it, so the enemy side does');
    // Superseded 0.8.348 assertion (no per-observer fields for the other side): the other side's creature in the view
    // now names the viewing side's own creatures it is hidden from (the seat's Search button reads it).
    assert.deepEqual(ev!.status.hiddenFrom, ['lurk', 'ogreA']);
    assert.deepEqual(ev!.status.seenBy, ['ogreB']);
    r.at('rogue').status.hidden = false;
    r.at('rogue').conditions = r.at('rogue').conditions.filter(c => c.kind !== 'hidden');
    const pv = view(r.state, 'party').combatants.find(c => c.id === 'rogue')!;
    assert.equal(pv.status.hiddenFrom, undefined);
    assert.equal(pv.status.seenBy, undefined);
  });
});
