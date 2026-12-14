/**
 * 0.8.348 (lane D-TRAITS) — a user's L12 runepriest/druid (ticket GtGarLP8tZItqOh86twy):
 *  (a) Serene Blade's temporary hit points when an enemy's attack damages you were never given ("Once per round
 *      immediately after …" was not read as a trigger head; the 11th/21st-level amounts were not read either);
 *  (b) Ruthless Killer offered no immobilize in place of Grasping Claws' slow;
 *  (c) the Claw Gloves' 1d10 on beast-form melee attacks against an enemy granting combat advantage never applied.
 *
 * Card text: production API, 2026-11-03 — Serene Blade bfc808be-e586-441d-88c8-6bcfd4a8aae1; Ruthless Killer
 * 0977d9ee-ecfb-4cab-b642-0aaaf97a67f9; Grasping Claws a7a832a7-16f2-4a7c-9886-2b0594185fda; Claw Gloves (heroic tier)
 * 4492e481-4a50-44dc-9132-7ee90341855c.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-traits-1103-runepriest-druid.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { compileItem } from '../../src/combat/compileItemPower.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { conditionSwapFrom, swapHitCondition } from '../../src/combat/traitSentences.js';
import { encounter, evs, has, monster, monsterAttack, pc, runner } from './harness.js';

const SERENE_BLADE = 'You gain proficiency with all one-handed and two-handed military heavy blades. While you are not wearing heavy armor, you can use your Wisdom modifier in place of your Dexterity or Intelligence modifier to determine your AC. Once per round immediately after an enemy deals damage to you with an attack, you gain temporary hit points equal to your Wisdom modifier. The number of temporary hit points increases to 5 + your Wisdom modifier at 11th level and 10 + your Wisdom modifier at 21st level.';
const RUTHLESS_KILLER = 'When you hit a target with the grasping claws power, instead of slowing the target you can instead choose for the target to be immobilized until the end of your next turn. If you are ever not adjacent to the target, the immobilized effect ends.';
const GRASPING_CLAWS_HIT = '1d8 + Wisdom modifier damage, and the target is slowed until the end of your next turn. Level 21: 2d8 + Wisdom modifier damage.';
const CLAW_GLOVES_PROPERTY = "When you're in beast form and an enemy grants combat advantage to you, your melee attacks deal 1d10 extra damage against that enemy.";

const ABILITIES = { str: 10, con: 14, dex: 12, int: 10, wis: 18, cha: 10 }; // Wis +4

function sereneBlade(level: number) {
  return compileFeature({ id: 'sb', name: 'Serene Blade', kind: 'classFeature', text: SERENE_BLADE } as never, { level, abilities: ABILITIES, className: 'runepriest' } as never);
}

function graspingClaws(hitLine: string, name = 'Grasping Claws') {
  return compilePcPower({
    id: name.toLowerCase().replace(/[^a-z]+/g, '-'), name, level: 1, usage: 'At-Will', usageRaw: 'At-Will', actionType: 'Standard action',
    attackType: 'Melee touch', rangeLine: 'Melee touch', keywords: ['Beast Form', 'Implement', 'Primal'], className: 'Druid', target: 'One creature',
    attackLine: 'Wisdom vs. Reflex', hitLine, missLine: null, effectLine: null, triggerLine: null,
    computedAttackBonus: 20, computedDamageExpression: null, targetDefense: 'Reflex',
  } as never, { level: 12, abilities: ABILITIES } as never).def;
}

describe('D-TRAITS — Serene Blade (runepriest): temporary hit points when an enemy\'s attack damages you', () => {
  it('compiles to a once-per-round trigger on damage from an enemy\'s attack, the amount by tier', () => {
    for (const [level, amount] of [[1, 4], [12, 9], [21, 14]] as const) {
      const c = sereneBlade(level);
      const t = c.triggers.find(x => x.label === 'Serene Blade');
      assert.ok(t, `level ${level}: no trigger (${JSON.stringify(c.lines.map(l => l.note))})`);
      assert.equal(t!.when, 'takesDamage');
      assert.deepEqual(t!.filter, { byEnemy: true, fromAttack: true, oncePerRound: true });
      assert.deepEqual(t!.then.effects, [{ kind: 'heal', tempHp: amount, who: 'self' }]);
    }
    assert.equal(sereneBlade(12).lines.filter(l => l.verdict === 'noted').length, 0);
  });

  it('in play: the first damaging hit of the round gives the temporary hit points, the second does not', () => {
    const triggers = sereneBlade(12).triggers;
    const r = runner(encounter({ combatants: [
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10, powers: [monsterAttack('Slam', 30, 'ac', '5', { basic: 'melee' })] }),
      monster('orc2', { pos: { x: 2, y: 3, elev: 0 }, initiativeBonus: 9, powers: [monsterAttack('Slam', 30, 'ac', '5', { basic: 'melee' })] }),
      pc('rune', { pos: { x: 2, y: 2, elev: 0 }, level: 12, maxHp: 100, triggers } as never),
    ] }));
    r.start();
    const slam = r.at('orc').powers[0].def.id;
    r.d20(15);
    r.do({ type: 'Attack', actorId: 'orc', powerId: slam, targetIds: ['rune'] });
    assert.equal(r.at('rune').tempHp, 9);
    // The temporary hit points soak the next hit (the second orc's, same round); the round's use is spent.
    r.endTurn();
    r.d20(15);
    const events = r.do({ type: 'Attack', actorId: 'orc2', powerId: r.at('orc2').powers[0].def.id, targetIds: ['rune'] });
    assert.equal(evs(events, 'TriggerFired').filter(e => e.label === 'Serene Blade').length, 0);
    assert.equal(r.at('rune').tempHp, 4);
  });
});

describe('D-TRAITS — Ruthless Killer on Grasping Claws: immobilized instead of slowed', () => {
  it('the feat reads as a condition swap on the named card; its two sentences are automated', () => {
    const sw = conditionSwapFrom(RUTHLESS_KILLER, 'Ruthless Killer');
    assert.deepEqual(sw, { source: 'Ruthless Killer', power: 'grasping claws', from: 'slowed', to: 'immobilized', until: 'until the end of your next turn', adjacentEnds: true });
    const c = compileFeature({ id: 'rk', name: 'Ruthless Killer', kind: 'feat', text: RUTHLESS_KILLER } as never, { level: 12, abilities: ABILITIES } as never);
    assert.equal(c.verdict, 'automated');
    assert.equal(swapHitCondition(GRASPING_CLAWS_HIT, sw!), '1d8 + Wisdom modifier damage, and the target is immobilized until the end of your next turn or until you are not adjacent to it. Level 21: 2d8 + Wisdom modifier damage.');
  });

  it('the second card immobilizes; the immobilize ends when the druid is no longer adjacent', () => {
    const sw = conditionSwapFrom(RUTHLESS_KILLER, 'Ruthless Killer')!;
    const alt = graspingClaws(swapHitCondition(GRASPING_CLAWS_HIT, sw)!, 'Grasping Claws (Ruthless Killer)');
    assert.deepEqual(alt.hit.find(e => e.kind === 'condition'), { kind: 'condition', condition: 'immobilized', duration: { kind: 'while', state: 'adjacentTo', who: 'subject', also: 'eont' }, who: 'target' });
    const r = runner(encounter({ combatants: [
      pc('druid', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, level: 12, powers: [alt] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 200 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'druid', effect: { kind: 'stance', label: 'beast', form: 'form', beastForm: true, modifiers: [] } } as never);
    r.d20(18);
    r.do({ type: 'Attack', actorId: 'druid', powerId: alt.id, targetIds: ['orc'] });
    assert.equal(has(r.at('orc'), 'immobilized'), true);
    assert.equal(has(r.at('orc'), 'slowed'), false);
    r.do({ type: 'Move', actorId: 'druid', mode: 'shift', path: [{ x: 1, y: 2 }] } as never);
    assert.equal(has(r.at('orc'), 'immobilized'), false);
  });

  it('the printed card still slows', () => {
    const plain = graspingClaws(GRASPING_CLAWS_HIT);
    assert.equal((plain.hit.find(e => e.kind === 'condition') as { condition: string }).condition, 'slowed');
  });
});

describe('D-TRAITS — Claw Gloves: 1d10 on beast-form melee attacks against an enemy granting combat advantage', () => {
  const gloves = compileItem({ id: 'cg', name: 'Claw Gloves (heroic tier)', fields: { Property: CLAW_GLOVES_PROPERTY, 'Item Slot': 'Hands' } } as never, { level: 12, abilities: ABILITIES } as never);

  it('the property compiles to a damage modifier scoped by beast form, melee and combat advantage', () => {
    const mods = gloves.property?.modifiers ?? [];
    assert.equal(mods.length, 1, JSON.stringify(gloves.lines));
    assert.equal(mods[0].dice, '1d10');
  });

  function run(beast: boolean, ca: boolean) {
    const claws = graspingClaws('1d8 + Wisdom modifier damage.');
    // Out of beast form the druid swings a card without the Beast Form keyword (Grasping Claws itself needs the form).
    if (!beast) claws.keywords = claws.keywords.filter(k => k !== 'beast form');
    const r = runner(encounter({ combatants: [
      pc('druid', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, level: 12, powers: [claws], modifiers: gloves.property!.modifiers } as never),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 200 }),
    ] }));
    r.start();
    if (beast) r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'druid', effect: { kind: 'stance', label: 'beast', form: 'form', beastForm: true, modifiers: [] } } as never);
    if (ca) r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'orc', effect: { kind: 'condition', condition: 'dazed', duration: 'eont' } } as never);
    r.d20(18).die(8, 5).die(10, 7);
    const events = r.do({ type: 'Attack', actorId: 'druid', powerId: claws.id, targetIds: ['orc'] });
    return evs(events, 'DamageApplied').filter(e => e.targetId === 'orc').reduce((n, e) => n + e.amount, 0);
  }

  // The seat's Wisdom is the harness hero's (12, +1): 1d8 (5) + 1, and the gloves' 1d10 (7).
  it('in beast form against a dazed (combat-advantage-granting) enemy: 5 + 1 + 7', () => {
    assert.equal(run(true, true), 13);
  });
  it('not in beast form, or no combat advantage: no extra die', () => {
    assert.equal(run(false, true), 6);
    assert.equal(run(true, false), 6);
  });
});
