/**
 * 0.8.318 (round 3) — a seat places its own readied area attack and its granted free area use.
 *
 * 0.8.317 (E1) gave the seat the placement of an area response it answered in a reaction window (`areaAnchor` with
 * `pendingUse`, the engine's placement as the first option and the timeout). A READIED blast or burst, and a free use
 * of one another effect grants ("… can use <blast> as a free action"), were still placed by the engine alone. Both open
 * the same window now — for a seat in table mode or with player reactions not automatic; an automatic seat, a brain and
 * a timeout keep the engine's placement.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.318-area-placement.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, evs, monster, pathTo, pc, power, runner, type PowerDef } from './harness.js';
import type { Command, Decision } from '../../src/combat/types.js';

/** A close blast 3 against Reflex, each creature, 5 damage. */
function blast(id: string): PowerDef {
  return power({
    id, name: 'Sweeping Flame', action: 'standard', keywords: ['arcane', 'fire', 'implement'],
    area: { kind: 'closeBlast', size: 3 }, targets: { count: 'each', filter: 'enemy' },
    attack: { vs: 'ref', bonus: 30, kind: 'close' }, hit: [{ kind: 'damage', damage: { flat: 5, type: ['fire'] } }],
  });
}

function table(auto: boolean, extra: PowerDef[] = [], gobAt = { x: 6, y: 8 }) {
  const b = blast('pw-blast');
  const r = runner(encounter({
    battlefield: arena(14, 14),
    combatants: [
      pc('mage', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 80, powers: [b, ...extra], controller: 'player:m' }),
      monster('orc', { pos: { x: 9, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 200, speed: 6, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      monster('gob', { pos: { ...gobAt, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ],
    options: { autoPlayerReactions: auto },
  }));
  r.start();
  return r;
}
const anchorOf = (events: ReturnType<ReturnType<typeof table>['do']>) =>
  evs(events, 'DecisionOpened').map(e => e.decision).find(d => d.kind === 'areaAnchor') as Extract<Decision, { kind: 'areaAnchor' }> | undefined;

describe('0.8.318 (round 3) — a readied blast is placed by its seat', () => {
  it('the readied blast goes off: the seat is asked where it falls, and nothing is rolled until it answers', () => {
    const r = table(false);
    r.do({ type: 'Ready', actorId: 'mage', trigger: 'enemyMoves', powerId: 'pw-blast' } as Command);
    r.endTurn();
    assert.equal(r.turn(), 'orc');
    const events = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(9, 5), cell(5, 5)), mode: 'walk' });
    assert.equal(evs(events, 'ReadiedTriggered').length, 1);
    const d = anchorOf(events);
    assert.ok(d, 'a placement window');
    assert.equal(d!.forId, 'mage');
    assert.equal(d!.pendingUse?.power.id, 'pw-blast');
    assert.equal(d!.pendingUse?.noProvoke, true, 'a readied use keeps its own flags');
    assert.equal(evs(events, 'AttackDeclared').filter(a => a.attackerId === 'mage').length, 0, 'not placed by the engine');
    const opt = d!.options[d!.options.length - 1];
    r.d20(15, 15);
    const after = r.do({ type: 'ChooseAreaAnchor', actorId: 'mage', decisionId: d!.id, cell: opt.cell } as Command);
    assert.ok(evs(after, 'AttackDeclared').some(a => a.attackerId === 'mage'), 'the blast is made where the seat put it');
  });

  it('an automatic seat keeps the engine\'s placement (no window)', () => {
    const r = table(true);
    r.do({ type: 'Ready', actorId: 'mage', trigger: 'enemyMoves', powerId: 'pw-blast' } as Command);
    r.endTurn();
    r.d20(15, 15);
    const events = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(9, 5), cell(5, 5)), mode: 'walk' });
    assert.equal(anchorOf(events), undefined);
    assert.ok(evs(events, 'AttackDeclared').some(a => a.attackerId === 'mage'), 'made at once, as before');
  });

  it('set off by an ally\'s push in the middle of its swing: the swing is parked behind the window and finishes after', () => {
    const shove = power({
      id: 'pw-shove', name: 'Shove', keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }, { kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }],
    });
    const b = blast('pw-blast');
    const r = runner(encounter({
      battlefield: arena(14, 14),
      combatants: [
        pc('mage', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 80, powers: [b], controller: 'player:m' }),
        pc('fighter', { pos: { x: 4, y: 6, elev: 0 }, initiativeBonus: 15, maxHp: 80, powers: [shove], controller: 'brain' }),
        // Pushed from (5,5) to (6,5): still inside a blast 3 from the mage.
        monster('orc', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 1, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ],
      options: { autoPlayerReactions: false },
    }));
    r.start();
    r.do({ type: 'Ready', actorId: 'mage', trigger: 'enemyMoves', powerId: 'pw-blast' } as Command);
    r.endTurn();
    assert.equal(r.turn(), 'fighter');
    r.d20(18);
    const events = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'pw-shove', targetIds: ['orc'] } as Command);
    const d = anchorOf(events);
    assert.ok(d, 'the readied blast asks for its placement');
    const sus = r.state.suspended;
    assert.ok(sus && sus.kind === 'attack' && sus.decisionIds.includes(d!.id), 'the fighter\'s attack waits for the answer');
    r.d20(15);
    const after = r.do({ type: 'ChooseAreaAnchor', actorId: 'mage', decisionId: d!.id, cell: d!.options[0].cell } as Command);
    assert.ok(evs(after, 'AttackDeclared').some(a => a.attackerId === 'mage'), 'the blast is made');
    assert.equal(r.state.suspended, null, 'the fighter\'s attack finished after it');
    assert.equal(r.turn(), 'fighter');
  });

  it('a lapsed window takes the engine\'s placement', () => {
    const r = table(false);
    r.do({ type: 'Ready', actorId: 'mage', trigger: 'enemyMoves', powerId: 'pw-blast' } as Command);
    r.endTurn();
    const events = r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(9, 5), cell(5, 5)), mode: 'walk' });
    const d = anchorOf(events)!;
    r.d20(15, 15);
    const after = r.do({ type: 'ResolveDecision', actorId: 'host', decisionId: d.id, choice: 'default' } as Command);
    assert.ok(evs(after, 'AttackDeclared').some(a => a.attackerId === 'mage'), 'made on the engine\'s own placement');
  });
});

describe('0.8.318 (round 3) — a granted free use of a blast is placed by its seat', () => {
  it('"… and you can use Sweeping Flame as a free action": the hit parks behind the placement window', () => {
    const giver = power({
      id: 'pw-giver', name: 'Kindling Strike', keywords: ['weapon'], area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'creature' },
      attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: true },
      hit: [{ kind: 'damage', damage: { flat: 3, type: [] } }, { kind: 'usePower', power: 'pw-blast', who: 'target' } as never],
    });
    const r = table(false, [giver], { x: 4, y: 5 });   // the goblin beside the mage for the melee strike
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'mage', powerId: 'pw-giver', targetIds: ['gob'] });
    const d = anchorOf(events);
    assert.ok(d, 'a placement window for the granted blast');
    assert.equal(d!.pendingUse?.power.id, 'pw-blast');
    assert.equal(evs(events, 'AttackDeclared').filter(a => a.attackerId === 'mage').length, 1, 'only the strike so far');
    r.d20(15, 15);
    const after = r.do({ type: 'ChooseAreaAnchor', actorId: 'mage', decisionId: d!.id, cell: d!.options[0].cell } as Command);
    assert.ok(evs(after, 'AttackDeclared').some(a => a.attackerId === 'mage'), 'the granted blast is made');
    assert.equal(r.state.suspended, null, 'the strike finished after it');
  });
});
