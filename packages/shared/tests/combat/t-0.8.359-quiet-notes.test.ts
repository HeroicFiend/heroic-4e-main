/**
 * 0.8.359 — a user's run: every press of Wild Shape wrote eleven "Not automated for Moose L25:
 * …" lines to the fight's log — "The beast form is your size, resembles a natural beast or a fey beast", "normally
 * doesn't change your game statistics", "You can't use weapon or implement attack powers that lack the beast form
 * keyword" (which the engine enforces) … Ten of the eleven are notes the residual policy already reads as having no
 * play effect (families.ts: a restated rule, a change of form the delve does not model); the sheet and the coverage
 * audit have said so since the playable-notes work. The fight's fail-loud channel repeated them anyway.
 *
 * A used card now says only the notes that leave something to do by hand. The card keeps every note.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-0.8.359-quiet-notes.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, evs, monster, pc, runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { isNoPlayEffect, noteFamilyOf } from '../../src/combat/families.js';
import { inBeastForm } from '../../src/combat/conditions.js';
import { describeEvents } from '../../src/combat/describe.js';

const AB = { str: 10, con: 14, dex: 14, int: 10, wis: 20, cha: 10 };
// The printed card (compendium, ID_FMP_POWER_5032).
const WILD_SHAPE_EFFECT = 'You change from your humanoid form to beast form or vice versa. When you change from beast form back to your humanoid form, you can shift 1 square. While you are in beast form, you can\'t use weapon or implement attack powers that lack the beast form keyword, although you can sustain such powers.\r\tYou choose a specific form whenever you use wild shape to change into beast form. The beast form is your size, resembles a natural beast or a fey beast, and normally doesn\'t change your game statistics. Your equipment becomes part of your beast form, but you drop anything you are holding, except implements you can use. You continue to gain the benefits of the equipment you wear, except a shield.\r\tYou can use the properties and the powers of implements as well as magic items that you wear, but not the properties or the powers of weapons or the powers of wondrous items. While equipment is part of your beast form, it cannot be removed, and anything in a container that is part of your beast form is inaccessible.';
const input: PcPowerInput = {
  id: 'pw-wild-shape', name: 'Wild Shape', usage: 'At-Will', usageRaw: 'At-Will', actionType: 'Minor Action', attackType: 'Personal', rangeLine: 'Personal',
  keywords: ['Polymorph', 'Primal'], className: 'Druid', level: 1, target: null, attackLine: null, hitLine: null, missLine: null,
  effectLine: WILD_SHAPE_EFFECT, triggerLine: null, specialLine: 'You can use this power once per round.', requirementLine: null, sustainLine: null,
  computedAttackBonus: null, computedDamageExpression: null, targetDefense: null, type: 'Feature',
} as PcPowerInput;
const WILD_SHAPE = compilePcPower(input, { level: 25, abilities: AB, weaponDieExpr: '1d6' }).def;

describe('0.8.359 — a used card says only what is left to do by hand', () => {
  it('Wild Shape, as compiled: the form toggle, and eleven notes of which ten have no play effect', () => {
    assert.equal(WILD_SHAPE.effect.some(e => e.kind === 'stance'), true, 'the form is what the card does');
    const notes = WILD_SHAPE.notAutomated ?? [];
    assert.equal(notes.length, 11);
    const loud = notes.filter(n => !isNoPlayEffect(noteFamilyOf(n)));
    assert.deepEqual(loud, ['not the properties or the powers of weapons or the powers of wondrous items']);
  });

  it('pressed in a fight: one line, not eleven', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { name: 'Moose', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, level: 25, abilities: AB, powers: [WILD_SHAPE] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    const events = r.do({ type: 'UsePower', actorId: 'hero', powerId: WILD_SHAPE.id, targetIds: ['hero'] });
    const said = evs(events, 'NotAutomated').map(e => e.text);
    assert.deepEqual(said, ['not the properties or the powers of weapons or the powers of wondrous items']);
    assert.equal(inBeastForm(r.at('hero')), true, 'and the druid is in beast form');
    const lines = describeEvents(r.state, events).map(l => l.text).filter(t => /^Not automated/.test(t));
    assert.equal(lines.length, 1, lines.join(' | '));
  });

  it('a note that leaves something by hand is still said, every time', () => {
    const card = { ...WILD_SHAPE, id: 'pw-x', name: 'Odd Card', notAutomated: ['the target cannot teleport until the end of your next turn', 'half damage on a miss'] };
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [card] }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0 }),
    ] }));
    r.start();
    const said = evs(r.do({ type: 'UsePower', actorId: 'hero', powerId: 'pw-x', targetIds: ['hero'] }), 'NotAutomated').map(e => e.text);
    assert.deepEqual(said, ['the target cannot teleport until the end of your next turn'], '"half damage on a miss" restates a rule the engine plays');
  });
});
