/**
 * 0.8.351 — lane O-GRAMMAR-A item 1: a form entered any other way ends by the same rule as a toggled one.
 *
 * Prod text (heroic4e.com/api/entries/<id>, read Nov 5):
 * - ID_FMP_POWER_9646 Sudden Bite (Druid Utility 2, Opportunity): "You use wild shape to change into beast form. You then make the
 *   opportunity attack." — the form is Wild Shape's (`sourcePower`), not a toggle, so its chip ended it FREE (0.8.348's gap).
 * - ID_FMP_POWER_5032 Wild Shape: the toggle (minor action, once per round, the exit shift).
 * - ID_FMP_POWER_16525 Bear Shape (Werebear Utility, Encounter, Minor): "You change from your humanoid form to a beast form-a
 *   bear-that lasts until the end of the encounter. Alternatively, you can end the form as a minor action and shift 1 square." —
 *   both sentences were notes; the shape entered nothing.
 * - ID_FMP_POWER_15871 Nightmare Form: "… until the end of the encounter or until you end the form as a minor action." — the clock
 *   carried the minor action but the stance chip ended it free.
 * - ID_FMP_POWER_14503 Form of the Sprinting Elk: "… or until you end the form as a free action." — free.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-a-1105-forms.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner, power, type Runner } from './harness.js';
import { view } from '../../src/combat/view.js';
import { inBeastForm } from '../../src/combat/conditions.js';
import type { Effect, PowerDef } from '../../src/combat/index.js';
import { compileCard } from './d-grammar-1103-kit.js';

const WILD_SHAPE = compileCard({
  id: 'ID_FMP_POWER_5032', name: 'Wild Shape', usage: 'At-Will', action: 'Minor Action', attackType: 'Personal', keywords: 'Polymorph, Primal', className: 'Druid',
  Effect: "You change from your humanoid form to beast form or vice versa. When you change from beast form back to your humanoid form, you can shift 1 square. While you are in beast form, you can't use weapon or implement attack powers that lack the beast form keyword, although you can sustain such powers.",
  Special: 'You can use this power once per round.',
}).def;
const SUDDEN_BITE = compileCard({
  id: 'ID_FMP_POWER_9646', name: 'Sudden Bite', usage: 'Encounter', action: 'Opportunity Action', attackType: 'Personal', keywords: 'Primal', className: 'Druid',
  Trigger: 'An enemy provokes an opportunity attack from you', Effect: 'You use wild shape to change into beast form. You then make the opportunity attack.',
}).def;
const BEAR = compileCard({
  id: 'ID_FMP_POWER_16525', name: 'Bear Shape', usage: 'Encounter', action: 'Minor Action', attackType: 'Personal', keywords: 'Polymorph',
  Effect: "You change from your humanoid form to a beast form-a bear-that lasts until the end of the encounter. Alternatively, you can end the form as a minor action and shift 1 square. While you are in beast form, you can't use weapon or implement attack powers that lack the beast form keyword, although you can sustain such powers.",
}).def;
const NIGHTMARE = compileCard({
  id: 'ID_FMP_POWER_15871', name: 'Nightmare Form', usage: 'Daily', action: 'Minor Action', attackType: 'Personal', keywords: 'Arcane, Polymorph',
  Effect: 'You assume the form of a Large nightmare until the end of the encounter or until you end the form as a minor action. While in this form, you have a speed of 8, a fly speed of 6, and resist 15 fire, and your equipment becomes part of the form. The only attacks you can make while in the form are melee basic attacks and the secondary power, which you can use only once.',
}).def;
const ELK = compileCard({
  id: 'ID_FMP_POWER_14503', name: 'Form of the Sprinting Elk', usage: 'Daily', action: 'Minor Action', attackType: 'Personal', keywords: 'Polymorph, Primal',
  Effect: 'You assume the form of the sprinting elk until you take an extended rest or until you end the form as a free action. While in this form, you gain a +4 bonus to speed, but you cannot attack, manipulate objects, or use any magic item powers. Also, your gear becomes part of the form and is inaccessible.',
}).def;

// Sudden Bite's own entry (its stance effect), as a minor-action card so the test can use it on the druid's turn.
const BITE_ENTRY = power({ id: 'bite-entry', name: 'Sudden Bite', kind: 'utility', action: 'minor', usage: { kind: 'encounter' }, area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: SUDDEN_BITE.effect.filter(e => e.kind === 'stance') as Effect[] });

function duel(powers: PowerDef[]): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers, maxHp: 60, className: 'druid' }),
    monster('orc', { pos: { x: 8, y: 8, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
  ] }));
  r.start();
  if (r.turn() !== 'hero') r.untilTurn('hero');
  return r;
}
const formOf = (r: Runner) => r.at('hero').conditions.find(x => x.kind === 'stance' && x.data?.form === 'form')!;
const chipOf = (r: Runner) => view(r.state, 'party').combatants.find(c => c.id === 'hero')!.conditions.find(x => x.kind === 'stance')!;

describe('O-GRAMMAR-A #1 — forms entered any other way end by the same rule', () => {
  it("Sudden Bite's beast form is Wild Shape's: the chip is Wild Shape's minor, and ending it is a use of Wild Shape", () => {
    const r = duel([WILD_SHAPE, BITE_ENTRY]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: BITE_ENTRY.id });
    assert.equal(inBeastForm(r.at('hero')), true);
    assert.equal(chipOf(r).canEnd, 'minor');
    r.endTurn(); r.untilTurn('hero');
    const minorBefore = r.at('hero').actions.minor;
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: formOf(r).id });
    assert.equal(inBeastForm(r.at('hero')), false);
    assert.equal(r.at('hero').actions.minor, minorBefore - 1, 'the minor action was paid');
    assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: WILD_SHAPE.id }).legal, false, 'Wild Shape is spent for the round');
  });

  it('Bear Shape enters the beast form, priced at a minor action, with the 1-square shift on the way out', () => {
    const st = BEAR.effect.find(e => e.kind === 'stance') as Extract<Effect, { kind: 'stance' }>;
    assert.equal(st.label, 'beast');
    assert.equal(st.beastForm, true);
    assert.deepEqual(st.duration, { kind: 'untilEvent', event: 'ends', who: 'owner', action: 'minor', also: 'encounter' });
    assert.equal(st.onToggleExit?.[0]?.kind, 'shift');
    const r = duel([BEAR]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: BEAR.id });
    assert.equal(inBeastForm(r.at('hero')), true);
    assert.equal(chipOf(r).canEnd, 'minor');
    r.endTurn(); r.untilTurn('hero');
    const minorBefore = r.at('hero').actions.minor;
    const evs = r.do({ type: 'EndEffect', actorId: 'hero', effectId: formOf(r).id });
    assert.equal(inBeastForm(r.at('hero')), false);
    assert.equal(r.at('hero').actions.minor, minorBefore - 1);
    const offered = r.state.pendingDecisions.length > 0 || evs.some(e => /shift/i.test(JSON.stringify(e.body)));
    assert.ok(offered, 'the exit shift is offered');
  });

  it('Nightmare Form ends at its printed minor action; the Sprinting Elk at its printed free action', () => {
    const r = duel([NIGHTMARE]);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: NIGHTMARE.id });
    assert.equal(chipOf(r).canEnd, 'minor');
    // Off its own turn the minor cannot be paid.
    r.endTurn();
    assert.equal(r.check({ type: 'EndEffect', actorId: 'hero', effectId: formOf(r).id }).legal, false, 'a minor action, on its own turn');
    r.untilTurn('hero');
    const minorBefore = r.at('hero').actions.minor;
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: formOf(r).id });
    assert.equal(r.at('hero').conditions.some(x => x.kind === 'stance'), false);
    assert.equal(r.at('hero').actions.minor, minorBefore - 1);

    const e = duel([ELK]);
    e.do({ type: 'UsePower', actorId: 'hero', powerId: ELK.id });
    assert.equal(chipOf(e).canEnd, 'free');
    e.do({ type: 'EndEffect', actorId: 'hero', effectId: formOf(e).id });
    assert.equal(e.at('hero').conditions.some(x => x.kind === 'stance'), false);
  });
});
