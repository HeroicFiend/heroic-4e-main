/**
 * 0.8.351 — lane O-GRAMMAR-B item 2: the save / speed / initiative hand switches D-GRAMMAR (0.8.348) left noted. Texts are
 * the prod descriptions (heroic4e.com/api/entries/<id>, read 2026-11-05):
 *  - Fast Runner (ID_FMP_FEAT_6): "You gain a +2 bonus to speed when you charge or run."
 *  - Moving Perfection (ID_FMP_CLASS_FEATURE_2424): "You gain a +2 bonus to speed, and when you shift, you can shift 1 extra square."
 *  - Liberating Teleport (ID_FMP_FEAT_2651): "If you teleport on your turn, you gain a +2 feat bonus to saving throws at the end of that turn."
 *  - Saving Action (ID_FMP_CLASS_FEATURE_1770): "… If an effect was caused by a devil, you gain a +2 bonus to the saving throw against that effect."
 *  - Werewolf Level 5 Feature (ID_FMP_CLASS_FEATURE_4501): "… In addition, while wolf shape is active, you gain a +2 power bonus to speed."
 *  - Seasoned Veteran (ID_FMP_FEAT_3554): "You gain a +1 feat bonus to initiative checks and to saving throws against fear effects. …"
 *  - Earthsoul (ID_FMP_RACIAL_TRAIT_521): "You gain a +1 racial bonus to your Fortitude defense, a +1 racial bonus to saving throws, and the earthshock power."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-b-1105-hand-switches.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, power, runner } from './harness.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { evalPredicate, evaluateModifiers, selfEval } from '../../src/combat/modifiers.js';
import { speedFor } from '../../src/combat/engine/movement.js';
import type { Combatant, Modifier } from '../../src/combat/index.js';

const AB = { str: 12, con: 14, dex: 12, int: 14, wis: 18, cha: 10 };
const feat = (name: string, text: string, kind: 'feat' | 'classFeature' | 'racialTrait' = 'feat', hasBuilderRules = false) =>
  compileFeature({ id: name, name, kind, text, hasBuilderRules, level: 11 }, { level: 11, abilities: AB, className: null });
const mods = (name: string, text: string, kind: 'feat' | 'classFeature' | 'racialTrait' = 'feat', rules = false) => feat(name, text, kind, rules).modifiers;
const HAND = /is not added by the delve/;

const FAST_RUNNER = 'You gain a +2 bonus to speed when you charge or run.';
const MOVING_PERFECTION = 'You gain a +2 bonus to speed, and when you shift, you can shift 1 extra square.';
const LIBERATING = 'If you teleport on your turn, you gain a +2 feat bonus to saving throws at the end of that turn.';
const SAVING_ACTION = 'When you spend an action point to take an extra action, you also make a saving throw against each effect on you that a save can end. If an effect was caused by a devil, you gain a +2 bonus to the saving throw against that effect.';
const WEREWOLF = 'When interacting with wolves and similar creatures, you gain a +2 bonus to Bluff, Diplomacy, or Intimidate checks. In addition, while wolf shape is active, you gain a +2 power bonus to speed.';
const VETERAN = 'You gain a +1 feat bonus to initiative checks and to saving throws against fear effects. This bonus increases by 1 for each ally within 5 squares of you who also has this feat (maximum +5).';
const EARTHSOUL = 'You gain a +1 racial bonus to your Fortitude defense, a +1 racial bonus to saving throws, and the earthshock power.';

function hero(modifiers: Modifier[], over: Record<string, unknown> = {}) {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, speed: 6, modifiers, ...over } as never),
    monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
  ] }));
  r.start();
  return r;
}

describe('O-GRAMMAR-B #2 — the hand switches the engine can judge', () => {
  it('compiles each scope to a judged predicate, and nothing is left as a hand switch', () => {
    for (const [name, text, kind] of [['Fast Runner', FAST_RUNNER, 'feat'], ['Moving Perfection', MOVING_PERFECTION, 'classFeature'], ['Liberating Teleport', LIBERATING, 'feat'],
      ['Saving Action', SAVING_ACTION, 'classFeature'], ['Werewolf Level 5 Feature', WEREWOLF, 'classFeature'], ['Seasoned Veteran', VETERAN, 'feat'], ['Earthsoul', EARTHSOUL, 'racialTrait']] as const) {
      const cf = feat(name, text, kind);
      assert.ok(!(cf.notAutomated ?? []).some(n => HAND.test(n) && /(saving throw|speed|initiative) bonus/.test(n)), `${name}: ${JSON.stringify(cf.notAutomated)}`);
    }
    assert.deepEqual(mods('Fast Runner', FAST_RUNNER).find(m => m.applies === 'speed')?.predicate, { kind: 'moveMode', modes: ['charge', 'run'] });
    const mp = mods('Moving Perfection', MOVING_PERFECTION, 'classFeature');
    assert.deepEqual(mp.map(m => [m.applies, m.value, m.predicate.kind]), [['speed', 2, 'always'], ['shiftDistance', 1, 'always']]);
    assert.deepEqual(mods('Liberating Teleport', LIBERATING).find(m => m.applies === 'save')?.predicate, { kind: 'self.teleportedThisTurn' });
    assert.deepEqual(mods('Saving Action', SAVING_ACTION, 'classFeature').find(m => m.applies === 'save')?.predicate, { kind: 'target.creatureType', any: ['devil'] });
    assert.deepEqual(mods('Werewolf Level 5 Feature', WEREWOLF, 'classFeature').find(m => m.applies === 'speed')?.predicate, { kind: 'self.powerActive', power: 'wolf shape' });
    const vet = mods('Seasoned Veteran', VETERAN);
    assert.deepEqual(vet.find(m => m.applies === 'initiative')?.predicate, { kind: 'always' });
    assert.deepEqual(vet.find(m => m.applies === 'save')?.predicate, { kind: 'keyword', any: ['fear'] });
    assert.deepEqual(mods('Earthsoul', EARTHSOUL, 'racialTrait').find(m => m.applies === 'save')?.predicate, { kind: 'always' });
  });

  it('on a seat whose element carries rule nodes, an unconditional bonus is the builder\'s stamp — never counted twice', () => {
    assert.equal(mods('Earthsoul', EARTHSOUL, 'racialTrait', true).filter(m => m.applies === 'save').length, 0, 'Earthsoul\'s +1 saves: the stamp');
    const mp = mods('Moving Perfection', MOVING_PERFECTION, 'classFeature', true);
    assert.deepEqual(mp.map(m => m.applies), ['shiftDistance'], 'the +2 speed is the stamp\'s; the extra shift square is the grammar\'s');
    const vet = mods('Seasoned Veteran', VETERAN, 'feat', true);
    // 0.8.353 (O-GRAMMAR-E item 5) — moved by design: the "+1 per ally with this feat" modifiers are the grammar's (a count the
    // stamp never carries); the feat's own initiative +1 is still the stamp's.
    assert.deepEqual(vet.filter(m => !m.per).map(m => m.applies), ['save'], 'initiative +1 is the stamp\'s; the save against fear is the grammar\'s');
    assert.deepEqual(vet.filter(m => m.per === 'alliesWithFeature').map(m => m.applies), ['initiative', 'save']);
  });

  it('Fast Runner: +2 to a charge and a run, not a walk', () => {
    const r = hero(mods('Fast Runner', FAST_RUNNER));
    const c = r.at('hero');
    assert.equal(speedFor(c, 'walk'), 6);
    assert.equal(speedFor(c, 'walk', { charging: true }), 8);
    assert.equal(speedFor(c, 'run'), 10);
  });

  it('Moving Perfection: the move action\'s shift reaches 2 squares (not 3); a power\'s "shift 1 square" too', () => {
    const SIDESTEP = power({ name: 'Sidestep', action: 'minor', usage: { kind: 'encounter' }, targets: { count: 0, filter: 'creature' } as never, area: { kind: 'personal' } as never, effect: [{ kind: 'shift', squares: 1, who: 'self' }] });
    const r = hero(mods('Moving Perfection', MOVING_PERFECTION, 'classFeature'), { powers: [SIDESTEP], pos: { x: 5, y: 5, elev: 0 } });
    assert.equal(r.check({ type: 'Move', actorId: 'hero', mode: 'shift', path: [{ x: 6, y: 5 }, { x: 7, y: 5 }] } as never).legal, true);
    assert.equal(r.check({ type: 'Move', actorId: 'hero', mode: 'shift', path: [{ x: 6, y: 5 }, { x: 7, y: 5 }, { x: 8, y: 5 }] } as never).legal, false);
    const plain = hero([]);
    assert.equal(plain.check({ type: 'Move', actorId: 'hero', mode: 'shift', path: [{ x: 3, y: 2 }, { x: 4, y: 2 }] } as never).legal, false, 'without it a shift is one square');
    r.do({ type: 'UsePower', actorId: 'hero', powerId: SIDESTEP.id });
    const d = r.state.pendingDecisions.find(x => x.kind === 'moveDestination') as { candidates: Array<{ x: number; y: number }> } | undefined;
    const reach = d ? Math.max(...d.candidates.map(c => Math.max(Math.abs(c.x - 5), Math.abs(c.y - 5)))) : Math.max(Math.abs(r.at('hero').pos.x - 5), Math.abs(r.at('hero').pos.y - 5));
    assert.equal(reach, 2, 'the power\'s 1-square shift reaches 2');
  });

  it('Liberating Teleport: the bonus holds after a teleport on the owner\'s own turn, and not on the next turn before one', () => {
    const save = mods('Liberating Teleport', LIBERATING).find(m => m.applies === 'save')!;
    const TP = power({ name: 'Blink', action: 'move', usage: { kind: 'encounter' }, targets: { count: 0, filter: 'creature' } as never, area: { kind: 'personal' } as never, effect: [{ kind: 'teleport', squares: 3, who: 'self' }] });
    const r = hero([save], { powers: [TP] });
    const judge = () => evalPredicate(save.predicate, selfEval(r.at('hero'))).applies;
    assert.equal(judge(), false);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: TP.id });
    const d = r.state.pendingDecisions.find(x => x.kind === 'moveDestination') as { id: string; candidates: Array<{ x: number; y: number }> } | undefined;
    if (d) r.do({ type: 'ChooseMoveDestination', actorId: 'hero', decisionId: d.id, cell: d.candidates.find(c => c.x !== 2 || c.y !== 2)! } as never);
    assert.equal(judge(), true, 'teleported this turn');
    r.untilTurn('orc'); r.untilTurn('hero');
    assert.equal(judge(), false, 'a new turn: not yet');
  });

  it('Saving Action: +2 against an effect a devil caused, nothing against an orc\'s', () => {
    const save = mods('Saving Action', SAVING_ACTION, 'classFeature').find(m => m.applies === 'save')!;
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, modifiers: [save] } as never),
      monster('imp', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 0, creatureType: ['immortal', 'humanoid', 'devil'] } as never),
      monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    const vs = (src: string) => evaluateModifiers('save', { ...selfEval(r.at('hero')), state: r.state, target: r.at(src) } as never, undefined).total;
    assert.equal(vs('imp'), 2);
    assert.equal(vs('orc'), 0);
  });

  it('Werewolf: +2 speed while Wolf Shape is up', () => {
    const sp = mods('Werewolf Level 5 Feature', WEREWOLF, 'classFeature').find(m => m.applies === 'speed')!;
    const WOLF = power({ name: 'Wolf Shape', action: 'minor', usage: { kind: 'atWill' }, targets: { count: 0, filter: 'creature' } as never, area: { kind: 'personal' } as never,
      effect: [{ kind: 'stance', label: 'wolf', form: 'form', toggle: true, sourcePower: 'Wolf Shape', duration: 'encounter' } as never] });
    const r = hero([sp], { powers: [WOLF] });
    assert.equal(speedFor(r.at('hero'), 'walk'), 6);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: WOLF.id });
    assert.equal(speedFor(r.at('hero') as Combatant, 'walk'), 8);
  });
});
