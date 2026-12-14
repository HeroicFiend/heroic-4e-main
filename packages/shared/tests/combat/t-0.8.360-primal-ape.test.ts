/**
 * 0.8.360 — (tracker L5OJ49qVyExG7gEQensG, "Moose"): Primal Ape, the last line of that ticket left by hand
 * in 0.8.359 ("Primal Ape's +2 speed when you charge is still yours to count") — and what reading it turned up.
 *
 *   Effect: Until you leave your current beast form or until the end of the encounter, your size increases to Large,
 *   you gain a climb speed of 6 and a +2 bonus to AC and Fortitude, and your melee attacks deal 2d6 extra damage. In
 *   addition, you gain a +2 bonus to speed when you charge.
 *
 *  1. "Until you leave your current beast form or …" was not a clock the grammar knew, so the clock list did not open
 *     the sentence: "your melee attacks deal 2d6 extra damage" was dealt ONCE, to the target, the moment the card was
 *     used, and never again. A druid leaves beast form by using wild shape again — the clock the Form-of dailies print.
 *  2. "In addition, you gain a +2 bonus …" had no clock of its own and was reported; it lasts as long as the sentence
 *     it is joined to.
 *
 * The card is its printed text, compiled.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/t-0.8.360-primal-ape.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, dagger, encounter, mba, monster, pc, power, runner, type Runner } from './harness.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { parseEffectText } from '../../src/combat/effectText.js';
import type { PowerDef } from '../../src/combat/index.js';
import { speedFor } from '../../src/combat/engine/movement.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import { addCondition } from '../../src/combat/engine/effects.js';

const AB = { str: 16, con: 14, dex: 20, int: 10, wis: 22, cha: 12 };
const EFFECT = 'Until you leave your current beast form or until the end of the encounter, your size increases to Large, you gain a climb speed of 6 and a +2 bonus to AC and Fortitude, and your melee attacks deal 2d6 extra damage. In addition, you gain a +2 bonus to speed when you charge.';
const WILD_SHAPE_CLOCK = { kind: 'untilEvent', event: 'usesPowerAgain', who: 'owner', powerName: 'wild shape', also: 'encounter' };

function card(name: string, fields: Record<string, string>, over: Partial<PcPowerInput> = {}): PcPowerInput {
  const pick = (n: string): string | null => (typeof fields[n] === 'string' && fields[n].trim() ? fields[n] : null);
  const attackLine = pick('Attack');
  return {
    id: `pw-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`, name, usage: 'Daily', usageRaw: 'Daily',
    actionType: 'Standard action', attackType: 'Melee touch', rangeLine: 'Melee touch', keywords: ['Beast Form', 'Implement', 'Primal', 'Thunder'],
    className: 'Druid', level: 25, target: pick('Target'), attackLine,
    hitLine: pick('Hit'), missLine: pick('Miss'), effectLine: pick('Effect'), triggerLine: null,
    specialLine: null, requirementLine: null, sustainLine: null,
    computedAttackBonus: attackLine ? 30 : null, computedDamageExpression: null, targetDefense: 'Fortitude', type: 'Attack',
    ...over,
  };
}
const compile = (p: PcPowerInput): PowerDef => compilePcPower(p, { level: 25, abilities: AB, weaponDieExpr: '1d6' }).def;
const PRIMAL_APE = compile(card('Primal Ape', {
  Target: 'One creature', Attack: 'Wisdom vs. Fortitude',
  Hit: '6d6 + Wisdom modifier thunder damage, and you push the target 3 squares.',
  Miss: 'Half damage, and you push the target 2 squares.',
  Effect: EFFECT,
}));
// Wild Shape (PHB2), as the druid uses it to leave the form: the at-will minor action the clock names.
const WILD_SHAPE: PowerDef = power({
  id: 'pw-wild-shape', name: 'Wild Shape', kind: 'utility', action: 'minor', usage: { kind: 'atWill' },
  keywords: ['polymorph', 'primal'], area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
  effect: [{ kind: 'stance', label: 'beast', modifiers: [], form: 'form' }],
});

function table(): Runner {
  const r = runner(encounter({
    battlefield: arena(14, 10),
    combatants: [
      pc('hero', { name: 'Moose', pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 20, level: 25, abilities: AB, speed: 6,
        powers: [mba(40, '1d6+5', { id: 'pw-mba' }), PRIMAL_APE, WILD_SHAPE], weapon: dagger }),
      monster('orc', { name: 'Orc', pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 900 }),
    ],
  }));
  r.start();
  assert.equal(r.turn(), 'hero');
  // A beast form card: the druid is in the form (Wild Shape, before the fight).
  const ctx = new Ctx(r.state, () => 1, () => {});
  addCondition(ctx, ctx.c('hero'), 'stance', 'permanent', { sourceId: 'hero', sourceLabel: 'beast', data: { form: 'form', beastForm: true } as never });
  return r;
}

describe('0.8.360 — Primal Ape, as read', () => {
  const read = parseEffectText(EFFECT, { who: 'effect', keywords: [], sourceLabel: 'Primal Ape' } as never);

  it('"until you leave your current beast form or until the end of the encounter" is the wild shape clock, then the encounter', () => {
    const durations = read.effects.map(e => (e as { duration?: unknown }).duration);
    assert.equal(durations.length, 4);
    for (const d of durations) assert.deepEqual(d, WILD_SHAPE_CLOCK);
  });

  it('the melee 2d6 is a lasting bonus to the user\'s melee damage — not damage dealt to the target on use', () => {
    assert.equal(read.effects.some(e => e.kind === 'damage'), false);
    const m = read.effects.find(e => e.kind === 'modifier' && (e as { modifier: { applies: string } }).modifier.applies === 'damage') as { modifier: Record<string, unknown>; who: string } | undefined;
    assert.ok(m, 'a damage modifier');
    assert.equal(m!.who, 'self');
    assert.equal(m!.modifier.dice, '2d6');
    assert.deepEqual(m!.modifier.predicate, { kind: 'attackType', any: ['melee'] });
  });

  it('"In addition, you gain a +2 bonus to speed when you charge" rides the same clock', () => {
    const m = read.effects.find(e => e.kind === 'modifier' && (e as { modifier: { applies: string } }).modifier.applies === 'speed') as { modifier: Record<string, unknown>; duration: unknown } | undefined;
    assert.ok(m, 'a speed modifier');
    assert.equal(m!.modifier.value, 2);
    assert.deepEqual(m!.modifier.predicate, { kind: 'charging' });
    assert.deepEqual(m!.duration, WILD_SHAPE_CLOCK);
  });

  it('the size is still not held (said, not dropped)', () => {
    assert.deepEqual(read.notAutomated, ['your size increases to Large and']);
  });

  it('a joined bonus with no clocked sentence before it is reported, as before', () => {
    const plain = parseEffectText('You push the target 1 square. In addition, you gain a +2 bonus to speed when you charge.', { who: 'effect', keywords: [], sourceLabel: 'X' } as never);
    assert.ok(plain.notAutomated.some(n => /In addition, you gain a \+2 bonus to speed when you charge/.test(n)));
    const own = parseEffectText('Until the end of your next turn, you gain a +2 power bonus to AC. In addition, you gain a +1 bonus to attack rolls until the end of the encounter.', { who: 'effect', keywords: [], sourceLabel: 'X' } as never);
    assert.deepEqual(own.effects.map(e => (e as { duration?: unknown }).duration), ['eont', 'encounter'], 'a clock of its own is kept');
  });

  it('"… or until you leave beast form" reads the same clock from the other end of the list', () => {
    const r = parseEffectText('You gain partial concealment until the end of your next turn or until you leave beast form.', { who: 'effect', keywords: [], sourceLabel: 'X' } as never);
    assert.deepEqual((r.effects[0] as { duration?: unknown }).duration, { kind: 'untilEvent', event: 'usesPowerAgain', who: 'owner', powerName: 'wild shape', also: 'eont' });
  });
});

describe('0.8.360 — Primal Ape, in play', () => {
  const use = (r: Runner, powerId: string, d20 = 15) => { r.d20(d20); return r.do({ type: 'UsePower', actorId: 'hero', powerId, targetIds: powerId === 'pw-wild-shape' ? [] : ['orc'] }); };

  it('using it: +2 speed on a charge (not on a walk), and the walk is what it was', () => {
    const r = table();
    assert.equal(speedFor(r.at('hero'), 'walk', { charging: true }), 6);
    use(r, PRIMAL_APE.id);
    assert.equal(speedFor(r.at('hero'), 'walk', { charging: true }), 8, 'speed 6 + 2 when charging');
    assert.equal(speedFor(r.at('hero'), 'walk'), 6, 'a walk is not a charge');
    assert.equal(speedFor(r.at('hero'), 'climb'), 6, 'climb speed 6');
  });

  it('the orc takes the card\'s own damage once — the 2d6 is not dealt to it on use', () => {
    const r = table();
    const before = r.at('orc').hp;
    r.die(6, ...Array(12).fill(1));
    use(r, PRIMAL_APE.id);
    // 6d6 at 1 each + Wisdom modifier (6): 12. The extra 2d6 would have made it 14.
    assert.equal(before - r.at('orc').hp, 12);
  });

  it('leaving beast form (wild shape again) ends it', () => {
    const r = table();
    use(r, PRIMAL_APE.id);
    assert.equal(speedFor(r.at('hero'), 'walk', { charging: true }), 8);
    use(r, 'pw-wild-shape');
    assert.equal(speedFor(r.at('hero'), 'walk', { charging: true }), 6);
    assert.equal(speedFor(r.at('hero'), 'climb'), 3, 'climb is half speed again');
  });
});
