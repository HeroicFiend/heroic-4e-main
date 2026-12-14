/**
 * 0.8.348 — lane D-GRAMMAR item 1: leaving beast form costs Wild Shape's minor action (PHB2 p.83).
 *
 * Prod ID_FMP_POWER_5032 (Wild Shape, Druid Feature, Minor Action, At-Will, Personal):
 *   Effect: "You change from your humanoid form to beast form or vice versa. When you change from beast form back to your
 *   humanoid form, you can shift 1 square. …"  Special: "You can use this power once per round."
 *
 * The beast-form chip offered "End beast form" as a FREE action (`EndEffect` on a stance): no minor spent, no once-per-
 * round, no exit shift. The chip stays and is priced: it is a use of Wild Shape.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-grammar-1103-beast-form.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner, power, type Runner } from './harness.js';
import { view } from '../../src/combat/view.js';
import { inBeastForm } from '../../src/combat/conditions.js';
import { compileCard } from './d-grammar-1103-kit.js';

const WILD_SHAPE = compileCard({
  id: 'ID_FMP_POWER_5032', name: 'Wild Shape', usage: 'At-Will', action: 'Minor Action', attackType: 'Personal', keywords: 'Polymorph, Primal', className: 'Druid',
  Effect: "You change from your humanoid form to beast form or vice versa. When you change from beast form back to your humanoid form, you can shift 1 square. While you are in beast form, you can't use weapon or implement attack powers that lack the beast form keyword, although you can sustain such powers.",
  Special: 'You can use this power once per round.',
}).def;

const RAGE = power({ id: 'pw-rage', name: 'Test Stance', kind: 'utility', action: 'free', usage: { kind: 'atWill' }, keywords: ['stance'], area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'stance', label: 'test', modifiers: [], form: 'stance' }] });

function duel(): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [WILD_SHAPE, RAGE], maxHp: 60, className: 'druid' }),
    monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
  ] }));
  r.start();
  if (r.turn() !== 'hero') r.untilTurn('hero');
  return r;
}
const formOf = (r: Runner) => r.at('hero').conditions.find(x => x.kind === 'stance' && x.data?.form === 'form')!;

describe('D-GRAMMAR #1 — leaving beast form is a use of Wild Shape', () => {
  it('compiles the toggle with its exit shift and once per round', () => {
    const st = WILD_SHAPE.effect.find(e => e.kind === 'stance') as Extract<typeof WILD_SHAPE.effect[number], { kind: 'stance' }>;
    assert.equal(st.toggle, true);
    assert.equal(WILD_SHAPE.oncePerRound, true);
    assert.equal(st.onToggleExit?.[0]?.kind, 'shift');
  });

  it("the chip is priced at Wild Shape's minor action", () => {
    const r = duel();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: WILD_SHAPE.id });
    const chip = view(r.state, 'party').combatants.find(c => c.id === 'hero')!.conditions.find(x => x.kind === 'stance')!;
    assert.equal(chip.canEnd, 'minor');
  });

  it('cannot end the form in the round it was entered (once per round), and ending it next round spends the minor', () => {
    const r = duel();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: WILD_SHAPE.id });
    const same = r.check({ type: 'EndEffect', actorId: 'hero', effectId: formOf(r).id });
    assert.equal(same.legal, false, 'the minor is spent and Wild Shape is once per round');
    r.endTurn(); r.untilTurn('hero');
    const minorBefore = r.at('hero').actions.minor;
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: formOf(r).id });
    assert.equal(inBeastForm(r.at('hero')), false, 'the druid is back in humanoid form');
    assert.equal(r.at('hero').actions.minor, minorBefore - 1, 'the minor action was paid');
    const again = r.check({ type: 'UsePower', actorId: 'hero', powerId: WILD_SHAPE.id });
    assert.equal(again.legal, false, 'and Wild Shape is spent for the round');
  });

  it('a plain stance still ends for free', () => {
    const r = duel();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: RAGE.id });
    const chip = view(r.state, 'party').combatants.find(c => c.id === 'hero')!.conditions.find(x => x.kind === 'stance')!;
    assert.equal(chip.canEnd, 'free');
    const st = r.at('hero').conditions.find(x => x.kind === 'stance')!;
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: st.id });
    assert.equal(r.at('hero').conditions.some(x => x.kind === 'stance'), false);
  });
});
