/**
 * 0.8.348 — lane D-GRAMMAR item 9 (0.8.330 owed): save / speed / initiative bonuses whose scope the feature grammar left
 * as a hand switch nobody flips. Since 0.8.331 they are dropped to a note; a scope the engine can judge where the bonus is
 * rolled is now that predicate, and the bonus applies. Feat texts are the prod descriptions (local mirror = prod for these).
 *
 *  - Stubborn Survivor: "You gain a +2 bonus to saving throws whenever you have no action points remaining."
 *  - Psionic Fortune: "While you have at least 1 power point, you gain a +1 feat bonus to saving throws. …"
 *  - Eager Advance: "You gain a +4 feat bonus to speed on your first turn during an encounter."
 *  - Mark of Storm: "… You gain a +1 bonus to speed when flying. …"
 *  - Tenacity for Living: "You gain a +4 feat bonus to saving throws against ongoing fire damage and ongoing necrotic damage."
 *  - Unicorn's Blood: "You gain a +2 bonus to saving throws against disease exposure and poison effects."
 *  - Dispater's Iron Discipline: "… when you make a saving throw to end an effect that stuns, dominates, or dazes you, you
 *    gain a bonus to your saving throw equal to your Charisma or Intelligence modifier."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-grammar-1103-standing-bonuses.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner } from './harness.js';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { evaluateModifiers, selfEval } from '../../src/combat/modifiers.js';
import { speedFor } from '../../src/combat/engine/movement.js';
import type { Combatant, Modifier } from '../../src/combat/index.js';

const AB = { str: 12, con: 14, dex: 12, int: 14, wis: 18, cha: 10 };
const feat = (name: string, text: string) => compileFeature({ id: name, name, kind: 'feat', text, hasBuilderRules: false, level: 11 }, { level: 11, abilities: AB, className: null });
const mods = (name: string, text: string, kind: Modifier['applies']) => feat(name, text).modifiers.filter(m => m.applies === kind);

function hero(modifiers: Modifier[], over: Record<string, unknown> = {}) {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, speed: 6, modifiers, ...over } as never),
    monster('orc', { pos: { x: 9, y: 9, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
  ] }));
  r.start();
  return r;
}
const saveBonus = (c: Combatant, keywords: string[] = []) => evaluateModifiers('save', { ...selfEval(c), effectKeywords: keywords } as never, undefined).total;

describe('D-GRAMMAR #9 — standing save / speed bonuses the engine can judge at the roll apply', () => {
  it('compiles the readable scopes to judged predicates', () => {
    assert.deepEqual(mods('Stubborn Survivor', 'You gain a +2 bonus to saving throws whenever you have no action points remaining.', 'save')[0].predicate, { kind: 'self.resource', what: 'actionPoints', max: 0 });
    assert.deepEqual(mods('Psionic Fortune', 'While you have at least 1 power point, you gain a +1 feat bonus to saving throws.', 'save')[0].predicate, { kind: 'self.resource', what: 'powerPoints', min: 1 });
    assert.deepEqual(mods('Eager Advance', 'You gain a +4 feat bonus to speed on your first turn during an encounter.', 'speed')[0].predicate, { kind: 'self.firstTurn' });
    assert.deepEqual(mods('Mark of Storm', 'You gain a +1 bonus to speed when flying.', 'speed')[0].predicate, { kind: 'self.flying' });
    assert.deepEqual(mods("Unicorn's Blood", 'You gain a +2 bonus to saving throws against disease exposure and poison effects.', 'save')[0].predicate, { kind: 'keyword', any: ['disease', 'poison'] });
    const ten = mods('Tenacity for Living', 'You gain a +4 feat bonus to saving throws against ongoing fire damage and ongoing necrotic damage.', 'save')[0].predicate;
    assert.equal(ten.kind, 'or', 'either kind of ongoing damage, not both at once');
  });

  it("Dispater's Iron Discipline: the bonus (its ability modifier) on saves to end a stun, domination or daze", () => {
    const f = feat("Dispater's Iron Discipline", "You gain a +2 feat bonus to your Will defense. In addition, when you make a saving throw to end an effect that stuns, dominates, or dazes you, you gain a bonus to your saving throw equal to your Charisma or Intelligence modifier.");
    const save = f.modifiers.filter(m => m.applies === 'save');
    assert.equal(save.length, 1);
    assert.equal(save[0].value, 2, 'Intelligence 14');
    assert.deepEqual(save[0].predicate, { kind: 'keyword', any: ['stunned', 'dominated', 'dazed'] });
  });

  it('Stubborn Survivor: +2 to saves with no action points left, nothing with one', () => {
    const r = hero(mods('Stubborn Survivor', 'You gain a +2 bonus to saving throws whenever you have no action points remaining.', 'save'));
    assert.equal(saveBonus(r.at('hero')), 0, 'one action point left');
    r.at('hero').actions.actionPoints = 0;
    assert.equal(saveBonus(r.at('hero')), 2);
  });

  it('Tenacity for Living: +4 against ongoing fire, and against ongoing necrotic, not against a daze', () => {
    const r = hero(mods('Tenacity for Living', 'You gain a +4 feat bonus to saving throws against ongoing fire damage and ongoing necrotic damage.', 'save'));
    assert.equal(saveBonus(r.at('hero'), ['ongoing', 'fire']), 4);
    assert.equal(saveBonus(r.at('hero'), ['ongoing', 'necrotic']), 4);
    assert.equal(saveBonus(r.at('hero'), ['dazed']), 0);
  });

  it('Eager Advance: +4 speed on the first turn only; Mark of Storm: +1 aloft only', () => {
    const r = hero(mods('Eager Advance', 'You gain a +4 feat bonus to speed on your first turn during an encounter.', 'speed'));
    assert.equal(r.turn(), 'hero');
    assert.equal(speedFor(r.at('hero'), 'walk'), 10, 'first turn');
    r.untilTurn('orc'); r.untilTurn('hero');
    assert.equal(speedFor(r.at('hero'), 'walk'), 6, 'second turn');
    const s = hero(mods('Mark of Storm', 'You gain a +1 bonus to speed when flying.', 'speed'));
    assert.equal(speedFor(s.at('hero'), 'walk'), 6);
    s.at('hero').altitude = 2;
    assert.equal(speedFor(s.at('hero'), 'walk'), 7);
  });
});
