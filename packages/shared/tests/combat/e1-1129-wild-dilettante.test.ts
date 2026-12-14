/**
 * Lane E1 (after 0.8.361) — tracker UtnQLLbf item 4 ("Stamp", hybrid druid/fighter
 * half-elf L25): "it doesn't know Wild Dilettante lets me cast hand of radiance in beast form".
 *
 * Wild Dilettante (ID_FMP_FEAT_2880): "You can choose to treat the power you selected for your Dilettante racial trait as
 * though it has the beast form keyword." Hand of Radiance is an implement power (Divine, Implement, Radiant): in beast form
 * the engine refused it ("cannot be used in beast form"). The seat now adds "Beast Form (optional)" to the Dilettante pick
 * (client proving/selectKeywordGrants.ts); the compiler makes it the card's keyword without binding the card to it.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/e1-1129-wild-dilettante.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, mba, monster, pc, runner, type Runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import type { AbilityKey, PowerDef } from '../../src/combat/index.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import { addCondition } from '../../src/combat/engine/effects.js';

const AB = { str: 16, con: 12, dex: 14, int: 10, wis: 22, cha: 12 } as Record<AbilityKey, number>;
function hand(keywords: string[]): PowerDef {
  return compilePcPower({
    id: 'ID_FMP_POWER_7151', name: 'Hand of Radiance', usage: 'At-Will', usageRaw: 'At-Will', actionType: 'Standard action', attackType: 'Ranged 10',
    rangeLine: 'Ranged 10', keywords, className: 'Invoker', level: 1, target: 'One, two, or three creatures', attackLine: 'Wisdom vs. Reflex',
    hitLine: '1d4 + Wisdom modifier radiant damage.', missLine: null, effectLine: null, triggerLine: null, specialLine: null, requirementLine: null,
    sustainLine: null, computedAttackBonus: 30, computedDamageExpression: '1d4+6', targetDefense: 'Reflex', type: 'Attack',
  } as PcPowerInput, { level: 25, abilities: AB } as never).def;
}
const PLAIN = hand(['Divine', 'Implement', 'Radiant']);
const WILD = hand(['Divine', 'Implement', 'Radiant', 'Beast Form (optional)']);

function table(card: PowerDef, beast: boolean): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { name: 'Stamp', pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, level: 25, abilities: AB, maxHp: 150, powers: [card, mba(30, '1d8+5', { id: 'mba-h' })] }),
    monster('orc', { name: 'Orc', pos: { x: 7, y: 3, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
  ] }));
  r.start();
  if (beast) {
    const ctx = new Ctx(r.state, () => 1, () => {});
    addCondition(ctx, ctx.c('hero'), 'stance', 'permanent', { sourceId: 'hero', sourceLabel: 'beast', data: { form: 'form', beastForm: true } as never });
  }
  return r;
}

describe('E1 — Wild Dilettante: the Dilettante pick treated as beast form', () => {
  it('compiled: beast form is the card\'s keyword, and an optional one', () => {
    assert.ok(WILD.keywords.includes('beast form'));
    assert.deepEqual(WILD.optionalKeywords, ['beast form']);
    assert.equal(PLAIN.optionalKeywords, undefined);
  });

  it('in beast form: refused without the feat, used with it', () => {
    const plain = table(PLAIN, true);
    const refused = plain.tryDo({ type: 'UsePower', actorId: 'hero', powerId: PLAIN.id, targetIds: ['orc'] });
    assert.ok(refused.legality.reasons.some(x => /cannot be used in beast form/.test(x)), JSON.stringify(refused.legality));
    const wild = table(WILD, true);
    wild.d20(15);
    const ok = wild.tryDo({ type: 'UsePower', actorId: 'hero', powerId: WILD.id, targetIds: ['orc'] });
    assert.equal(ok.legality.legal, true, JSON.stringify(ok.legality.reasons));
  });

  it('out of beast form: still usable (the keyword is a choice, not a requirement)', () => {
    const wild = table(WILD, false);
    wild.d20(15);
    const ok = wild.tryDo({ type: 'UsePower', actorId: 'hero', powerId: WILD.id, targetIds: ['orc'] });
    assert.equal(ok.legality.legal, true, JSON.stringify(ok.legality.reasons));
  });
});
