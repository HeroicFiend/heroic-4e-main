/**
 * 0.8.317 (round 2) — a plain "moves" trigger answers every kind of movement.
 *
 * RC: any time a creature leaves a square to enter another it is moving — shifting, teleporting and being pushed are
 * all movement — which is why the cards that mean only the mover's own movement print "willingly". Round 1 made an
 * effect-line teleport of ANOTHER creature fire `moved` (with `movedBy`, refused by `willingOnly`); a push, pull or
 * slide fired only `forcedMoved`, and a shift or walk a power made, a Move-command teleport, a swap, a bull rush's
 * follow, a jump and a drag fired nothing. `fireMoved` (effects.ts) is now the one door; the payload says what kind
 * of movement it was, and the printed filters stay exact:
 *
 *   - "willingly" / "voluntarily" → `willingOnly`: never forced movement, never another creature's power;
 *   - "shifts" / "teleports" / "runs" / "walks" → `moveMode`: a push is none of them;
 *   - "You teleport an enemy …" (Dimensional Cleave) → the enemy's teleport made by the owner (`movedByMe`).
 *
 * Duration clocks ("until the target moves") are NOT changed — a push still does not end them (ENGINE-SEMANTICS,
 * S6: "a move of the creature's own, never one it was pushed into").
 *
 * Run: npx tsx --test packages/shared/tests/combat/fix-0.8.317-moves-forced.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { parseTriggerText } from '../../src/combat/triggerText.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import { arena, cell, encounter, evs, monster, pc, power, runner, type PowerDef } from './harness.js';
import type { EncounterEvent, TriggerDef } from '../../src/combat/types.js';

/** A no-action rider that marks its firing with 1 temp hp on its owner. */
function watcher(label: string, head: Omit<TriggerDef, 'then' | 'actionCost' | 'label' | 'auto'>): TriggerDef {
  return { ...head, then: { effects: [{ kind: 'heal', tempHp: 1, who: 'self' }] }, actionCost: 'none', label, auto: true };
}
const fired = (events: EncounterEvent[], label: string): number => evs(events, 'TriggerFired').filter(e => e.label === label).length;

const shove: PowerDef = power({
  id: 'pw-shove', name: 'Shove', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'fort', bonus: 20, kind: 'melee' }, hit: [{ kind: 'forcedMove', move: 'push', squares: 2, who: 'target' }],
});
const sidestep: PowerDef = power({
  id: 'pw-step', name: 'Sidestep', kind: 'utility', action: 'minor', area: { kind: 'personal' } as never,
  targets: { count: 'one', filter: 'self' }, effect: [{ kind: 'shift', squares: 2, who: 'self', destination: 'awayFromEnemies' }],
});
const blink: PowerDef = power({
  id: 'pw-blink', name: 'Blink Strike', kind: 'utility', action: 'minor', area: { kind: 'ranged', range: 10 },
  targets: { count: 'one', filter: 'enemy' }, effect: [{ kind: 'teleport', squares: 5, who: 'target', destination: 'adjacentToSelf' }],
});

/** hero (party) shoves the orc; the shaman (the orc's side) and the hero both carry watchers. */
function table(orcTriggers: TriggerDef[], heroTriggers: TriggerDef[] = []) {
  const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
    pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [shove, sidestep, blink] }),
    monster('orc', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 60 }),
    monster('shaman', { pos: { x: 9, y: 8, elev: 0 }, initiativeBonus: 4, maxHp: 60 }),
  ] }));
  r.state.combatants.shaman.passives.triggers.push(...orcTriggers);
  r.state.combatants.hero.passives.triggers.push(...heroTriggers);
  return r;
}

describe('0.8.317 (round 2) — forced movement is movement', () => {
  it('a push of its ally answers "an ally within 5 squares of you moves" (Shared Momentum\'s head)', () => {
    const r = table([watcher('Momentum', parseTriggerText('An ally within 5 squares of you moves or shifts')!)]);
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shove', targetIds: ['orc'] });
    assert.ok(evs(events, 'ForcedMoved').length === 1, 'the orc was pushed');
    assert.equal(fired(events, 'Momentum'), 1, 'the push is a move');
  });

  it('the same push does NOT answer "moves willingly" (Go with the Flow)', () => {
    const r = table([watcher('Flow', parseTriggerText('An ally within 5 squares of you that you can see moves willingly.')!)]);
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-shove', targetIds: ['orc'] });
    assert.equal(fired(events, 'Flow'), 0);
  });

  it('a push is not a shift: "whenever you shift" stays quiet; a shift a power makes answers it', () => {
    // Review (0.8.317 round 2): the title promised a push and the body never pushed — it pushes now.
    const shiftWatch = watcher('ShiftWatch', parseTriggerText('Whenever you shift')!);
    const pushed = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('brute', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [shove] }),
      pc('hero', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5 }),
    ] }));
    pushed.state.combatants.hero.passives.triggers.push(shiftWatch);
    pushed.start();
    pushed.d20(15);
    const push = pushed.do({ type: 'Attack', actorId: 'brute', powerId: 'pw-shove', targetIds: ['hero'] });
    assert.ok(evs(push, 'ForcedMoved').length === 1, 'the hero was pushed');
    assert.equal(fired(push, 'ShiftWatch'), 0, 'a push is not a shift');
    const r = table([], [shiftWatch]);
    r.start();
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-step' });
    assert.equal(fired(events, 'ShiftWatch'), 1, 'Sidestep\'s shift is a shift (it fired nothing before)');
  });

  it('the owner\'s own "whenever you move" answers being pushed, and "using a move action" does not', () => {
    const anyMove = watcher('AnyMove', parseTriggerText('Whenever you move')!);
    const moveAction = watcher('MoveAction', parseTriggerText('When you move using a move action')!);
    const r = runner(encounter({ battlefield: arena(16, 16), combatants: [
      monster('brute', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, powers: [shove] }),
      pc('hero', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 5 }),
    ] }));
    r.state.combatants.hero.passives.triggers.push(anyMove, moveAction);
    r.start();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'brute', powerId: 'pw-shove', targetIds: ['hero'] });
    assert.equal(fired(events, 'AnyMove'), 1);
    assert.equal(fired(events, 'MoveAction'), 0);
  });

  it('a Move-command teleport answers "whenever you teleport"', () => {
    const tp = watcher('TeleportWatch', parseTriggerText('Whenever you teleport')!);
    const r = table([], [tp]);
    r.start();
    const events = r.do({ type: 'Move', actorId: 'hero', path: [cell(8, 8)], mode: 'teleport' });
    assert.ok(evs(events, 'Teleported').length === 1);
    assert.equal(fired(events, 'TeleportWatch'), 1, 'it fired only for an effect-line teleport before');
  });

  it('Dimensional Cleave answers the enemy the owner teleported beside it, not the owner\'s own teleport', () => {
    const t = parseTriggerText('You teleport an enemy to a square adjacent to you on your turn.')!;
    assert.equal(t.when, 'moved');
    assert.equal(t.who, 'enemy');
    assert.deepEqual(t.filter?.moveMode, ['teleport']);
    assert.equal(t.filter?.movedByMe, true);
    // Review: "TO a square adjacent to you" is where the teleport ENDED (`endAdjacent`); a plain `adjacent` on a move
    // head is where it began.
    assert.equal(t.filter?.endAdjacent, true);
    assert.equal(t.filter?.adjacent, undefined);
    assert.equal(t.filter?.ownTurn, true);
    const r = table([], [watcher('Cleave', t)]);
    r.start();
    r.at('orc').pos = { x: 10, y: 5, elev: 0 };
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-blink', targetIds: ['orc'] });
    assert.ok(evs(events, 'Teleported').some(e => e.combatantId === 'orc'), 'the orc was teleported');
    assert.equal(fired(events, 'Cleave'), 1);
    const own = r.do({ type: 'Move', actorId: 'hero', path: [cell(3, 3)], mode: 'teleport' });
    assert.ok(evs(own, 'Teleported').length === 1);
    assert.equal(fired(own, 'Cleave'), 0, 'the owner\'s own teleport is not "you teleport an enemy"');
  });
});

describe('0.8.317 (round 2) — the grammar keeps the qualifiers exact', () => {
  it('Snagging Grip is the owner being moved by an adjacent enemy', () => {
    const t = parseTriggerText('An enemy adjacent to you knocks you prone or forces you to move');
    assert.equal(t?.when, 'forcedMoved');
    assert.equal(t?.who, 'self');
    assert.equal(t?.filter?.adjacent, true);
    assert.equal(t?.filter?.byEnemy, true, 'review: the pusher is an enemy');
  });

  it('"willingly" / "voluntarily" on the adjacency heads carries willingOnly', () => {
    assert.equal(parseTriggerText('An enemy willingly enters a square adjacent to you.')?.filter?.willingOnly, true);
    assert.equal(parseTriggerText('An enemy adjacent to you willingly moves away from you.')?.filter?.willingOnly, true);
    assert.equal(parseTriggerText('An enemy enters a square adjacent to you.')?.filter?.willingOnly, undefined);
  });

  it('a target-carried "the first time it moves willingly" keeps its adverb', () => {
    const out = parseEffectText('The first time the target moves willingly before the end of your next turn, it takes 5 damage.', { actorName: 'Hero' } as never);
    const grant = out.effects.find(e => e.kind === 'grantTrigger');
    assert.ok(grant && grant.kind === 'grantTrigger', JSON.stringify(out));
    assert.equal(grant.trigger.when, 'moved');
    assert.equal(grant.trigger.filter?.willingOnly, true);
    const plain = parseEffectText('The first time the target moves before the end of your next turn, it takes 5 damage.', { actorName: 'Hero' } as never);
    const g2 = plain.effects.find(e => e.kind === 'grantTrigger');
    assert.ok(g2 && g2.kind === 'grantTrigger');
    assert.equal(g2.trigger.filter?.willingOnly, undefined);
  });
});
