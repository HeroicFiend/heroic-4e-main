/**
 * 0.8.370 (ticket IAUOuRYM) — "Shift uses up all move actions instead of just one", from a user's level 30 revenant
 * holding two move actions while conscious at 0 hit points or fewer (Ghostly Vitality + Superior Will).
 *
 * The engine charged the shift one move action; the hero card said otherwise. After a shift the engine keeps the move it
 * paid for open with 0 squares left, and the card's move chip read only that: "Move 0 left", with a second move action
 * in hand (and "Move 3 left" after a short walk, the second move action not shown). Here the whole delve seat path:
 * the hero built by the seat (heroSetup, the feats' own sentences compiled), the engine fight, the view the seat gets
 * (combat/view.ts) and the chip the hero card draws (engineUi `moveChip`). Engine side:
 * packages/shared/tests/combat/iauo-1214-revenant-moves.test.ts.
 *
 * Run: node --import tsx --test tests/unit/iauo-1214-move-chip.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { buildHeroSetup, type HeroStamp, type HeroSources } from '../../packages/client/src/proving/heroSetup.ts';
import { moveChip } from '../../packages/client/src/components/proving/engineUi.ts';
import { view } from '../../packages/shared/src/combat/view.ts';
import { cell, encounter, has, monster, pathTo, runner, type Runner } from '../../packages/shared/tests/combat/harness.ts';

// A made-up level 30 revenant druid (the numbers only need to survive the drop and pass the save).
const STAMP: HeroStamp = {
  maxHp: 200, surgesPerDay: 10, surgeValue: 50, speed: 6,
  abilities: { Str: 10, Con: 18, Dex: 14, Int: 10, Wis: 28, Cha: 12 },
  trainedSkills: [], initiative: 15, grantedPowers: [],
  defenses: { ac: 44, fortitude: 40, reflex: 42, will: 46 },
  savingThrowBonus: 0, attackRiders: [],
};
const seat = { id: 'hero', characterId: 'c-1', ownerUid: 'u1', pos: { x: 2, y: 2, elev: 0 }, controller: 'host' as const };
const feature = (name: string, text: string, kind: HeroSources['features'][number]['kind'] = 'feat') => ({ id: name, name, kind, text, hasBuilderRules: false });
// The sentences the seat compiles (heroic4e.com/api, 2026-12-14): Unnatural Vitality (Heroes of Shadow), Death's Quickening
// and Ghostly Vitality (Dragon Magazine 376), Superior Will's save (Heroes of the Fallen Lands).
const FEATURES = [
  feature('Unnatural Vitality', 'When you drop to 0 hit points or fewer and are subjected to the dying condition, you can choose to be dazed, instead of falling unconscious. You make death saving throws as normal, and if you fail one, you fall unconscious instead of being dazed.', 'racialTrait'),
  feature("Death's Quickening", 'If you drop to 0 or fewer hit points and choose to remain conscious due to Unnatural Vitality, you can take a minor action in addition to the standard action Unnatural Vitality allows.'),
  feature('Ghostly Vitality', 'If you drop to 0 or fewer hit points and choose to remain conscious due to Unnatural Vitality, you can take a move action and a minor action in addition to the standard action Unnatural Vitality allows. While you have 0 or fewer hit points, you gain insubstantial.'),
  feature('Superior Will', "In addition, if you are dazed or stunned, you can make a saving throw at the start of your turn to end that effect, even if the effect doesn't normally end on a save."),
];

function revenant(saves: boolean): Runner {
  const hero = buildHeroSetup({ name: 'Hero', level: 30, className: 'Druid', payload: { version: 3, level: 30, selectedPowers: {} } }, STAMP, new Map() as never, seat, { features: FEATURES, items: [] }).setup;
  const r = runner(encounter({ combatants: [hero, monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 40, maxHp: 400 })], options: { autoWipe: true } }));
  r.start();
  r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 210, type: [] } } });
  r.d20(saves ? 15 : 1); // Superior Will's save at the start of the turn
  r.untilTurn('hero');
  assert.equal(r.at('hero').status.dyingConscious, true);
  assert.equal(has(r.at('hero'), 'dazed'), !saves);
  return r;
}
/** What the delve seat puts on the hero card (VttPage `provingActorModel`): the view's budget, through `moveChip`. */
function chip(r: Runner) {
  const a = view(r.state, 'hero').combatants.find(c => c.id === 'hero')!.actions!;
  return moveChip({ move: a.move, moveRemaining: a.moveInProgress?.remaining ?? null }, 6);
}
const go = (r: Runner, mode: 'walk' | 'shift', from: [number, number], to: [number, number]) => {
  const out = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(...from), cell(...to)), mode, autoRoute: true } as never);
  assert.equal(out.legality.legal, true, out.legality.reasons.join('; '));
};

describe('IAUOuRYM — the hero card after a shift, through the delve seat', () => {
  it('the save ended the daze (two move actions): after a shift the card shows the move action left, not "Move 0 left"', () => {
    const r = revenant(true);
    assert.deepEqual(chip(r), { label: 'Move ×2', spent: false, title: 'Move actions remaining: 2 (speed 6)' });
    go(r, 'shift', [2, 2], [2, 3]);
    assert.deepEqual(chip(r), { label: 'Move', spent: false, title: 'Move actions remaining: 1 (speed 6)' });
    go(r, 'shift', [2, 3], [2, 4]);
    assert.equal(chip(r).spent, true);
  });

  it('after a short walk: the squares left AND the second move action', () => {
    const r = revenant(true);
    go(r, 'walk', [2, 2], [2, 4]);
    const c = chip(r);
    assert.equal(c.label, 'Move 4 left · +1');
    assert.equal(c.spent, false);
    assert.match(c.title, /4 squares left in this move \(speed 6\); 1 move action still to take this turn/);
  });

  it('still dazed (one move action): the shift spends it and the chip greys', () => {
    const r = revenant(false);
    go(r, 'shift', [2, 2], [2, 3]);
    assert.deepEqual(chip(r), { label: 'Move', spent: true, title: 'Move actions remaining: 0 (speed 6)' });
  });
});

describe('IAUOuRYM — moveChip on its own', () => {
  it('an ordinary hero: walk part-way, squares left and no second move', () => {
    assert.deepEqual(moveChip({ move: 0, moveRemaining: 2 }, 6), { label: 'Move 2 left', spent: false, title: '2 squares left in this move (speed 6)' });
  });
  it('a move with 0 squares left is no open move', () => {
    assert.equal(moveChip({ move: 0, moveRemaining: 0 }, 6).spent, true);
    assert.equal(moveChip({ move: 1, moveRemaining: 0 }, 6).label, 'Move');
  });
});
