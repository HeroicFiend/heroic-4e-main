/**
 * 0.8.363 (lane E) — a user's level 30 revenant druid, second round (ticket IAPhojSUNJHlNDe3jS7T).
 * What the 0.8.362 fix (e2-1129-revenant.test.ts) missed:
 *   (b) Death's Quickening's minor and Ghostly Vitality's minor were one deduplicated flag (`consciousDyingExtra:minor`),
 *       so the pair gave one move and ONE minor; and once Superior Will's save ended Unnatural Vitality's daze the feats'
 *       actions were dropped (the budget went back to 1/1/1).
 *   (a) the engine did roll Superior Will's save and end the daze (eleven drops in the run, every save a success at
 *       1d20+9); the seat's chip kept reading "Conscious · dazed" (client — EngineActorPanel.vue), which is what the user saw.
 *   (c) Quick Wild Shape ("You can use your wild shape power as a free action during your turn") was read by nothing.
 *
 * The hero's flags are the ones the seated hero carried in the run (setup.combatants[0].passives.features), with the feats'
 * own sentences compiled where the source name now matters; the hero's save bonuses against dazed: Coif of Focus +5, Focused
 * Mind +4. Card texts from the compendium (heroic4e.com/api, 2026-12-05): Death's Quickening ID_FMP_FEAT_1643, Ghostly
 * Vitality ID_FMP_FEAT_1693, Quick Wild Shape ID_FMP_FEAT_1045; Wild Shape ID_FMP_POWER_5032 as seated in the run.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/e-1205-revenant.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { powerActionSentence } from '../../src/combat/traitSentences.js';
import type { PowerDef } from '../../src/combat/types.js';
import { cell, encounter, evs, has, monster, pathTo, pc, power, runner, type Runner } from './harness.js';

const ABIL = { str: 0, con: 2, dex: 3, int: 0, wis: 4, cha: 1 };
const DEATHS_QUICKENING = 'If you drop to 0 or fewer hit points and choose to remain conscious due to Unnatural Vitality, you can take a minor action in addition to the standard action Unnatural Vitality allows.';
const GHOSTLY_VITALITY = 'If you drop to 0 or fewer hit points and choose to remain conscious due to Unnatural Vitality, you can take a move action and a minor action in addition to the standard action Unnatural Vitality allows. While you have 0 or fewer hit points, you gain insubstantial.';
const QUICK_WILD_SHAPE = 'You can use your wild shape power as a free action during your turn.';

function compiled(name: string, text: string, kind = 'feat') {
  return compileFeature({ id: name, name, kind, text } as never, { level: 30, abilities: ABIL } as never);
}

/** The hero's flags: the run's own list, the two feats' extra-action flags as 0.8.363 compiles them. */
function heroFlags(): string[] {
  const run = ['consciousWhileDying', 'startTurnSave:dazed', 'startTurnSave:stunned', 'firstTurnAdvantage', 'whileDyingCondition:insubstantial'];
  const feats = [...compiled("Death's Quickening", DEATHS_QUICKENING).features, ...compiled('Ghostly Vitality', GHOSTLY_VITALITY).features];
  return [...new Set([...run, ...feats])];
}
const HERO_SAVE_MODS = [
  { source: 'Coif of Focus (epic tier)', applies: 'save', type: 'item', value: 5, predicate: { kind: 'keyword', any: ['dazed', 'stunned'] } },
  { source: 'Focused Mind', applies: 'save', type: 'feat', value: 4, predicate: { kind: 'keyword', any: ['dazed', 'stunned'] } },
];

const jab = () => power({
  id: 'pw-jab', name: 'Quick Jab', action: 'minor', keywords: ['weapon'],
  area: { kind: 'melee', reach: 1, weapon: true }, targets: { count: 'one', filter: 'enemy' },
  attack: { vs: 'ac', bonus: 8, kind: 'melee', weapon: true },
  hit: [{ kind: 'damage', damage: { flat: 2, type: [] } }],
});
/** Wild Shape as seated in the run, with the action Quick Wild Shape gives it (client heroSetup.ts `applyPowerActionChanges`). */
const wildShape = (action: PowerDef['action'] = 'minor', ownTurnOnly = false): PowerDef => ({
  id: 'ID_FMP_POWER_5032', name: 'Wild Shape', action, usage: { kind: 'atWill' }, keywords: ['polymorph', 'primal'], kind: 'feature',
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, hit: [], miss: [],
  effect: [{ kind: 'stance', label: 'beast', modifiers: [], form: 'form', toggle: true, onToggleExit: [{ kind: 'shift', squares: 1, who: 'self', optional: true, alwaysAsk: true }], sourcePower: 'Wild Shape' }],
  oncePerRound: true, className: 'druid', ...(ownTurnOnly ? { ownTurnOnly: true } : {}),
} as never);

function revenant(features: string[], over: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({
    combatants: [
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, maxHp: 400 }),
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, features, modifiers: HERO_SAVE_MODS as never, powers: [jab()], ...over }),
    ],
    options: { autoWipe: true },
  }));
  r.start();
  return r;
}
const drop = (r: Runner, amount = 33) => r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: amount, type: [] } } });
const budget = (r: Runner) => { const a = r.at('hero').actions; return [a.standard, a.move, a.minor]; };

describe("E item 1b — Death's Quickening + Ghostly Vitality together (IAPhojSU)", () => {
  it('each feat keeps its own flag: two minor flags and one move flag', () => {
    const f = heroFlags().filter(x => x.startsWith('consciousDyingExtra:'));
    assert.deepEqual(f.sort(), ["consciousDyingExtra:minor:Death's Quickening", 'consciousDyingExtra:minor:Ghostly Vitality', 'consciousDyingExtra:move:Ghostly Vitality']);
  });

  it('dazed and dying (the save failed): one standard, one move and two minor actions — four actions in all', () => {
    // Without the save feat, so the daze stays (the run's Superior Will always succeeded).
    const r = revenant(heroFlags().filter(f => !f.startsWith('startTurnSave:')));
    drop(r);
    r.untilTurn('hero');
    assert.equal(r.at('hero').status.dyingConscious, true);
    assert.equal(has(r.at('hero'), 'dazed'), true);
    assert.deepEqual(budget(r), [1, 1, 2]);
    r.d20(2, 2, 2);
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] }); // minor 1
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] }); // minor 2
    r.do({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] }); // the standard, traded down
    const mv = r.tryDo({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 4)), mode: 'walk' });
    assert.equal(mv.legality.legal, true, mv.legality.reasons.join('; '));
    r.do({ type: 'Move', actorId: 'hero', path: pathTo(cell(2, 2), cell(2, 4)), mode: 'walk' });
    assert.deepEqual(budget(r), [0, 0, 0]);
    const fifth = r.tryDo({ type: 'Attack', actorId: 'hero', powerId: 'pw-jab', targetIds: ['orc'] });
    assert.equal(fifth.legality.legal, false);
  });

  it('a hero seated before 0.8.363 (the sourceless flags) keeps what it had: one move and one minor', () => {
    const r = revenant(['consciousWhileDying', 'consciousDyingExtra:minor', 'consciousDyingExtra:move']);
    drop(r);
    r.untilTurn('hero');
    assert.deepEqual(budget(r), [1, 1, 1]);
  });
});

describe('E item 1a — Superior Will against Unnatural Vitality\'s daze, with the hero\'s +9 (IAPhojSU)', () => {
  it('a natural 1 still saves (1 + 5 + 4 = 10): the daze ends at the start of the turn, the turn is 1 standard / 2 move / 3 minor', () => {
    const r = revenant(heroFlags());
    drop(r);
    assert.equal(has(r.at('hero'), 'dazed'), true);
    r.d20(1);
    const events = r.untilTurn('hero');
    const save = evs(events, 'SaveRolled').find(e => e.kind === 'dazed');
    assert.ok(save, 'the start-of-turn save is rolled');
    assert.equal(save!.total, 10);
    assert.equal(save!.success, true);
    assert.equal(has(r.at('hero'), 'dazed'), false);
    assert.equal(r.at('hero').status.dyingConscious, true);
    assert.deepEqual(budget(r), [1, 2, 3]);
  });

  it('undazed and dying on the next turn too (the daze does not come back by itself): 1 / 2 / 3 again', () => {
    const r = revenant(heroFlags());
    drop(r);
    r.d20(1);
    r.untilTurn('hero');
    r.d20(15); // the death save
    r.endTurn();
    r.untilTurn('hero');
    assert.equal(r.at('hero').status.dyingConscious, true);
    assert.equal(has(r.at('hero'), 'dazed'), false);
    assert.deepEqual(budget(r), [1, 2, 3]);
  });

  it('an enemy\'s daze on top still limits the turn to one action (the feats add to Unnatural Vitality\'s daze only)', () => {
    const r = revenant(heroFlags().filter(f => !f.startsWith('startTurnSave:')));
    drop(r);
    r.do({ type: 'ApplyEffect', actorId: 'orc', targetId: 'hero', effect: { kind: 'condition', condition: 'dazed', duration: 'saveEnds' } });
    r.untilTurn('hero');
    assert.deepEqual(budget(r), [1, 0, 0]);
  });

  it('a revenant with neither feat that saves: the ordinary 1 / 1 / 1', () => {
    const r = revenant(['consciousWhileDying', 'startTurnSave:dazed']);
    drop(r);
    r.d20(1);
    r.untilTurn('hero');
    assert.deepEqual(budget(r), [1, 1, 1]);
  });
});

describe('E item 1c — Quick Wild Shape: Wild Shape as a free action during your turn, both ways (IAPhojSU)', () => {
  it('the sentence compiles to a change of the named card\'s action, on the owner\'s turn only', () => {
    const q = compiled('Quick Wild Shape', QUICK_WILD_SHAPE);
    assert.equal(q.verdict, 'automated', JSON.stringify(q.lines));
    assert.deepEqual(q.powerActions, [{ power: 'wild shape', action: 'free', ownTurnOnly: true, source: 'Quick Wild Shape' }]);
    // Conditioned sentences stay with the trigger grammar; second wind keeps its own slot.
    assert.equal(powerActionSentence('If you reduce the target of your oath of enmity to 0 hit points or fewer, you can use your oath of enmity power as a free action against a target adjacent to you.', 'x'), null);
    assert.equal(powerActionSentence('You can use your second wind as a free action.', 'x'), null);
    assert.deepEqual(powerActionSentence('You can use your fey step racial power as a minor action.', 'x'), { power: 'fey step', action: 'minor', source: 'x' });
  });

  it('entering beast form costs no action on his turn; leaving it next turn costs none either', () => {
    const r = revenant([], { powers: [jab(), wildShape('free', true)] });
    r.untilTurn('hero');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'ID_FMP_POWER_5032', targetIds: ['hero'] } as never);
    const form = r.at('hero').conditions.find(c => c.kind === 'stance' && c.sourceLabel === 'beast');
    assert.ok(form, 'in beast form');
    assert.deepEqual(budget(r), [1, 1, 1], 'no action spent');
    r.endTurn();
    r.untilTurn('hero');
    const out = r.tryDo({ type: 'EndEffect', actorId: 'hero', effectId: form!.id } as never);
    assert.equal(out.legality.legal, true, out.legality.reasons.join('; '));
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'stance' && c.sourceLabel === 'beast'), false, 'back in humanoid form');
    assert.deepEqual(budget(r), [1, 1, 1], 'no action spent leaving');
  });

  it('not on another creature\'s turn ("during your turn")', () => {
    const r = revenant([], { powers: [jab(), wildShape('free', true)] });
    // The orc's turn comes first.
    assert.notEqual(r.state.turn?.combatantId ?? null, 'hero');
    const off = r.tryDo({ type: 'UsePower', actorId: 'hero', powerId: 'ID_FMP_POWER_5032', targetIds: ['hero'] } as never);
    assert.equal(off.legality.legal, false);
  });

  it('without the feat Wild Shape is still a minor action each way (unchanged)', () => {
    const r = revenant([], { powers: [jab(), wildShape()] });
    r.untilTurn('hero');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'ID_FMP_POWER_5032', targetIds: ['hero'] } as never);
    assert.deepEqual(budget(r), [1, 1, 0]);
  });
});
