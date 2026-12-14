/**
 * 0.8.370 (ticket IAUOuRYM) — a user's level 30 revenant, conscious at 0 hit points or fewer with Death's Quickening,
 * Ghostly Vitality and Superior Will: "Shift uses up all move actions instead of just one." The third report on what
 * that hero may do at 0 hit points or fewer (5HGIt2Ib in 0.8.362, IAPhojSU in 0.8.363: e2-1129-revenant.test.ts,
 * e-1205-revenant.test.ts).
 *
 * What was found:
 *  - The engine charged a shift ONE move action in every state tried (dazed 1/1/2 → 1/0/2; after Superior Will's save
 *    1/2/3 → 1/1/3), and the walk after it was legal. A shift's budget is its squares, so the move it paid for stayed
 *    open as `moveInProgress` with 0 squares left; the seat read that as THE move budget ("Move 0 left" on the hero
 *    card, every square of the next drag painted over budget). combat/view.ts now drops an open move with no squares
 *    left while another move action is in hand; the hero card's chip is engineUi `moveChip`
 *    (tests/unit/iauo-1214-move-chip.test.ts).
 *
 * Card text: heroic4e.com/api, 2026-12-14 — Death's Quickening (ID_FMP_FEAT_1643) and Ghostly Vitality (ID_FMP_FEAT_1693),
 * Dragon Magazine 376; Unnatural Vitality (ID_FMP_RACIAL_TRAIT_1868), Heroes of Shadow; Superior Will (ID_FMP_FEAT_3154),
 * Heroes of the Fallen Lands. The flags are compiled from the feats' sentences (compileFeature), as the seat does.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/iauo-1214-revenant-moves.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { view } from '../../src/combat/view.js';
import { cell, encounter, has, monster, pathTo, pc, power, runner, type Runner } from './harness.js';

const ABIL = { str: 0, con: 2, dex: 3, int: 0, wis: 4, cha: 1 };
const UNNATURAL_VITALITY = 'When you drop to 0 hit points or fewer and are subjected to the dying condition, you can choose to be dazed, instead of falling unconscious. You make death saving throws as normal, and if you fail one, you fall unconscious instead of being dazed.';
const DEATHS_QUICKENING = 'If you drop to 0 or fewer hit points and choose to remain conscious due to Unnatural Vitality, you can take a minor action in addition to the standard action Unnatural Vitality allows.';
const GHOSTLY_VITALITY = 'If you drop to 0 or fewer hit points and choose to remain conscious due to Unnatural Vitality, you can take a move action and a minor action in addition to the standard action Unnatural Vitality allows. While you have 0 or fewer hit points, you gain insubstantial.';
const SUPERIOR_WILL = 'if you are dazed or stunned, you can make a saving throw at the start of your turn to end that effect, even if the effect doesn\'t normally end on a save.';

const compiled = (name: string, text: string, kind = 'feat') => compileFeature({ id: name, name, kind, text } as never, { level: 30, abilities: ABIL } as never).features;
function flags(superiorWill: boolean): string[] {
  return [...new Set([
    ...compiled('Unnatural Vitality', UNNATURAL_VITALITY, 'racialTrait'),
    ...compiled("Death's Quickening", DEATHS_QUICKENING),
    ...compiled('Ghostly Vitality', GHOSTLY_VITALITY),
    ...(superiorWill ? compiled('Superior Will', SUPERIOR_WILL) : []),
  ])];
}

const nimbleStep = () => power({
  id: 'pw-step', name: 'Nimble Step', action: 'minor', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'shift', squares: 1, who: 'self' }],
} as never);
const secondWind = () => power({
  id: 'pw-rally', name: 'Rally', action: 'minor', area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'regainAction', action: 'move' }],
} as never);

function fight(features: string[]): Runner {
  const r = runner(encounter({
    combatants: [
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 10, maxHp: 400 }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, features, powers: [nimbleStep(), secondWind()] }),
    ],
    options: { autoWipe: true },
  }));
  r.start();
  return r;
}
const drop = (r: Runner) => r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 40, type: [] } } });
/** Dropped before its turn; `saves` = Superior Will's start-of-turn save ends Unnatural Vitality's daze. */
function dying(saves: boolean): Runner {
  const r = fight(flags(saves));
  drop(r);
  if (saves) r.d20(15);
  r.untilTurn('hero');
  assert.equal(r.at('hero').status.dyingConscious, true);
  assert.equal(has(r.at('hero'), 'dazed'), !saves);
  return r;
}
const budget = (r: Runner) => { const a = r.at('hero').actions; return [a.standard, a.move, a.minor]; };
const move = (r: Runner, mode: 'walk' | 'shift', from: [number, number], to: [number, number]) => {
  const out = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(...from), cell(...to)), mode });
  assert.equal(out.legality.legal, true, out.legality.reasons.join('; '));
  return out;
};
const seatActions = (r: Runner) => view(r.state, 'hero').combatants.find(c => c.id === 'hero')!.actions!;

describe('IAUOuRYM — a shift is one move action (engine)', () => {
  it('after Superior Will\'s save (1 / 2 / 3): shift, then shift again — one move action each', () => {
    const r = dying(true);
    assert.deepEqual(budget(r), [1, 2, 3]);
    move(r, 'shift', [2, 2], [2, 3]);
    assert.deepEqual(budget(r), [1, 1, 3]);
    move(r, 'shift', [2, 3], [2, 4]);
    assert.deepEqual(budget(r), [1, 0, 3]);
  });

  it('after the save: shift then walk, and walk then shift — the second move pays the second move action, not the standard', () => {
    const a = dying(true);
    move(a, 'shift', [2, 2], [2, 3]);
    move(a, 'walk', [2, 3], [2, 6]);
    assert.deepEqual(budget(a), [1, 0, 3]);
    const b = dying(true);
    move(b, 'walk', [2, 2], [2, 4]);
    move(b, 'shift', [2, 4], [2, 5]);
    assert.deepEqual(budget(b), [1, 0, 3]);
  });

  it('still dazed (1 / 1 / 2): a shift spends the one move action; the next shift is the standard traded down', () => {
    const r = dying(false);
    assert.deepEqual(budget(r), [1, 1, 2]);
    move(r, 'shift', [2, 2], [2, 3]);
    assert.deepEqual(budget(r), [1, 0, 2]);
    move(r, 'shift', [2, 3], [2, 4]);
    assert.deepEqual(budget(r), [0, 0, 2]);
  });

  it('a shift a power grants costs the power\'s action, no move action', () => {
    const r = dying(true);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-step', targetIds: ['hero'] } as never);
    assert.deepEqual(budget(r), [1, 2, 2]);
    assert.equal(r.at('hero').actions.moveInProgress, null);
  });
});

describe('IAUOuRYM — the seat sees the second move action (combat/view.ts)', () => {
  it('after a shift with a move action left: no open move in the view, one move action', () => {
    const r = dying(true);
    move(r, 'shift', [2, 2], [2, 3]);
    assert.equal(r.at('hero').actions.moveInProgress?.remaining, 0, 'the engine keeps the paid shift');
    const a = seatActions(r);
    assert.equal(a.moveInProgress, null, 'a move with no squares left is not in progress for the seat');
    assert.equal(a.move, 1);
  });

  it('after a short walk: the open move keeps its squares, and the second move action is still counted', () => {
    const r = dying(true);
    move(r, 'walk', [2, 2], [2, 4]);
    const a = seatActions(r);
    assert.equal(a.moveInProgress?.remaining, 3); // speed 5, two walked
    assert.equal(a.move, 1);
  });

  it('a hero with no revenant feats who gains a move action from a card: shift, and the view still shows the gained move', () => {
    const r = fight([]);
    r.untilTurn('hero');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-rally', targetIds: ['hero'] } as never);
    assert.deepEqual(budget(r), [1, 2, 0]);
    move(r, 'shift', [2, 2], [2, 3]);
    assert.deepEqual(budget(r), [1, 1, 0]);
    assert.equal(seatActions(r).moveInProgress, null);
    move(r, 'walk', [2, 3], [2, 6]);
    assert.deepEqual(budget(r), [1, 0, 0]);
  });

  it('with no move action left the spent move stays in the view: the next drag would cost the standard action', () => {
    // An ordinary hero after a shift, and the dazed revenant after its one move action: the drag preview keeps
    // painting the next drag over budget (a guest seat has no engine of its own to ask).
    const plain = fight([]);
    plain.untilTurn('hero');
    move(plain, 'shift', [2, 2], [2, 3]);
    assert.deepEqual(budget(plain), [1, 0, 1]);
    assert.equal(seatActions(plain).moveInProgress?.remaining, 0);
    const dazed = dying(false);
    move(dazed, 'shift', [2, 2], [2, 3]);
    assert.deepEqual(budget(dazed), [1, 0, 2]);
    assert.equal(seatActions(dazed).moveInProgress?.remaining, 0);
  });
});
