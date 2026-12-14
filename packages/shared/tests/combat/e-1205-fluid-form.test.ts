/**
 * 0.8.363 (lane E) — a user's Formless Predator "Moose" (ticket NXh6logEM16WqX4exFBW):
 * "moose was unable to use magic stones in beast form". Fluid Form: "Choose a 1st-level at-will attack power that you
 * know. That power gains the beast form keyword while you are in beast form." The seat marks the pick's keyword
 * "Beast Form (in beast form)" (client selectKeywordGrants.ts); the compiler keeps it in `PowerDef.keywordsInBeastForm`;
 * the beast-form gate and the keyword predicate read it through `powerKeywordsOf` while the user is in beast form.
 * Magic Stones (ID_FMP_POWER_14498) as seated in the user's run; Wild Shape (ID_FMP_POWER_5032) as seated in the run.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/e-1205-fluid-form.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { powerKeywordsOf } from '../../src/combat/conditions.js';
import type { PowerDef } from '../../src/combat/types.js';
import { encounter, evs, monster, pc, runner, type Runner } from './harness.js';

const magicStones = (inForm: boolean): PowerDef => ({
  id: 'b57b4c33-9f71-4f1b-b7f6-27af50db9452', name: 'Magic Stones', action: 'standard', usage: { kind: 'atWill' }, keywords: ['implement', 'primal'],
  ...(inForm ? { keywordsInBeastForm: ['beast form'] } : {}),
  kind: 'attack', area: { kind: 'ranged', range: 10 }, targets: { count: 'three', filter: 'creature' },
  attack: { vs: 'ref', bonus: 19, kind: 'ranged', implement: true },
  hit: [{ kind: 'damage', damage: { dice: '1d4+11', type: [] } }], miss: [], effect: [], className: 'druid',
} as never);
const wildShape = (): PowerDef => ({
  id: 'ID_FMP_POWER_5032', name: 'Wild Shape', action: 'minor', usage: { kind: 'atWill' }, keywords: ['polymorph', 'primal'], kind: 'feature',
  area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' }, hit: [], miss: [],
  effect: [{ kind: 'stance', label: 'beast', modifiers: [], form: 'form', toggle: true, sourcePower: 'Wild Shape' }],
  oncePerRound: true, className: 'druid',
} as never);

function moose(inForm: boolean, extra: Parameters<typeof pc>[1] = {}): Runner {
  const r = runner(encounter({
    combatants: [
      monster('leg', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: -10, maxHp: 300 }),
      pc('moose', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, powers: [wildShape(), magicStones(inForm)], ...extra }),
    ],
  }));
  r.start();
  r.untilTurn('moose');
  return r;
}
const stones = (r: Runner) => r.tryDo({ type: 'Attack', actorId: 'moose', powerId: 'b57b4c33-9f71-4f1b-b7f6-27af50db9452', targetIds: ['leg'] });
const shape = (r: Runner) => r.do({ type: 'UsePower', actorId: 'moose', powerId: 'ID_FMP_POWER_5032', targetIds: ['moose'] } as never);

describe('E item 2 — Fluid Form: the chosen power has the beast form keyword in beast form (NXh6logE)', () => {
  it('the compiler keeps "(in beast form)" out of the keywords and in keywordsInBeastForm', () => {
    const { def } = compilePcPower({
      id: 'ms', name: 'Magic Stones', type: 'Attack', usageRaw: 'At-Will', actionType: 'Standard', keywords: ['Implement', 'Primal', 'Beast Form (in beast form)'],
      attackType: 'Ranged 10', target: 'One, two, or three creatures', attackLine: 'Wisdom vs. Reflex', hitLine: '1d4 + Wisdom modifier damage, and you can push the target 1 square.', className: 'Druid',
    } as never, { level: 16, abilities: { str: 10, con: 14, dex: 14, int: 10, wis: 22, cha: 10 } } as never);
    assert.deepEqual(def.keywords, ['implement', 'primal']);
    assert.deepEqual(def.keywordsInBeastForm, ['beast form']);
  });

  it('in beast form, Magic Stones is no longer refused', () => {
    const r = moose(true);
    shape(r);
    const out = stones(r);
    assert.equal(out.legality.legal, true, out.legality.reasons.join('; '));
    assert.ok(powerKeywordsOf(r.at('moose'), magicStones(true)).includes('beast form'));
  });

  it('without Fluid Form, Magic Stones is still refused in beast form (the printed Wild Shape rule)', () => {
    const r = moose(false);
    shape(r);
    const out = stones(r);
    assert.equal(out.legality.legal, false);
    assert.match(out.legality.reasons.join(' | '), /cannot be used in beast form/);
  });

  it('out of beast form it is the ordinary card: usable, not "requires beast form", no beast form keyword', () => {
    const r = moose(true);
    const out = stones(r);
    assert.equal(out.legality.legal, true, out.legality.reasons.join('; '));
    assert.deepEqual(powerKeywordsOf(r.at('moose'), magicStones(true)), ['implement', 'primal']);
  });

  it('a bonus to beast form powers counts on the pick in beast form only', () => {
    const mod = { source: 'Beast form bonus', applies: 'attack', type: 'untyped', value: 2, predicate: { kind: 'keyword', any: ['beast form'] } };
    const out = moose(true, { modifiers: [mod] as never });
    out.d20(10);
    const ev1 = out.do({ type: 'Attack', actorId: 'moose', powerId: 'b57b4c33-9f71-4f1b-b7f6-27af50db9452', targetIds: ['leg'] });
    const roll1 = evs(ev1, 'AttackResolved')[0];
    const r2 = moose(true, { modifiers: [mod] as never });
    shape(r2);
    r2.d20(10);
    const ev2 = r2.do({ type: 'Attack', actorId: 'moose', powerId: 'b57b4c33-9f71-4f1b-b7f6-27af50db9452', targetIds: ['leg'] });
    const roll2 = evs(ev2, 'AttackResolved')[0];
    assert.ok(roll1?.total != null && roll2?.total != null, 'both attacks rolled');
    assert.equal(roll2!.total! - roll1!.total!, 2);
  });
});
