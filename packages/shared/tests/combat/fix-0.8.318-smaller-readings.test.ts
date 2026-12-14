/**
 * 0.8.318 (round 3) — smaller readings.
 *
 *  - Black Flame Form: "Level 11: The resistance and damage increase to 10." REPLACED the whole Effect line from 11th
 *    level (no form, no resistance, no retaliation); it swaps the two numbers now.
 *  - A rolled distance: "push that creature 1d4 + 2 squares" (Cloak of Freezing Wind) was reported (the grammar would
 *    have pushed a flat 2); "pull each target 1d6 squares" (Call of the Plague) was not read. Both roll now.
 *  - Fetch: "Target: One creature adjacent to your beast companion" is a target rule, not a note.
 *  - Cosmic Vengeance: "cold, psychic, or radiant damage (your choice with each hit)" is a choice at each hit.
 *  - Shielding Element: "one damage type of the attack (one of the types noted above)" and "damage of that type" are
 *    one choice among the Requirement line's types.
 *  - Faulty Memory: the attitude bonus ("if the target is unfriendly … or hostile") is reported whole.
 * Card text: the production snapshot (2026-09-08).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/fix-0.8.318-smaller-readings.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import type { Effect, PowerDef } from '../../src/combat/index.js';
import { encounter, evs, mba, monster, pc, runner } from './harness.js';

interface Card { name: string; level: number | null; usage?: string; action?: string; range?: string; target?: string; attack?: string; hit?: string; effect?: string; requirement?: string; keywords?: string[] }
function compile(c: Card, level = c.level ?? 1): { def: PowerDef; notes: string[] } {
  const r = compilePcPower({
    id: `probe-${c.name.toLowerCase().replace(/[^a-z]+/g, '-')}`, name: c.name, level: c.level, usage: c.usage ?? 'Encounter', usageRaw: c.usage ?? 'Encounter',
    actionType: c.action ?? 'Standard action', attackType: c.range ?? 'Personal', rangeLine: c.range ?? 'Personal', keywords: c.keywords ?? [],
    className: null, target: c.target ?? null, attackLine: c.attack ?? null, hitLine: c.hit ?? null, missLine: null, effectLine: c.effect ?? null,
    triggerLine: null, requirementLine: c.requirement ?? null, computedAttackBonus: c.attack ? 8 : null, computedDamageExpression: null, targetDefense: c.attack ? 'AC' : null,
  } as never, { level, abilities: { str: 16, con: 14, dex: 16, int: 14, wis: 16, cha: 18 }, weaponDieExpr: '1d8' } as never);
  return { def: r.def, notes: r.notAutomated };
}
type Grant = Extract<Effect, { kind: 'grantTrigger' }>;
const grants = (list: Effect[]): Grant[] => list.filter((e): e is Grant => e.kind === 'grantTrigger');

const BLACK_FLAME: Card = { name: 'Black Flame Form', level: null, usage: 'Encounter', action: 'Minor action', keywords: ['Fire', 'Necrotic', 'Polymorph', 'Shadow'],
  effect: "You assume a dark, fiery form that lasts until you make an attack roll or until the end of your next turn. While in this form, you gain resist 5 to all damage, and any creature that hits you with a melee attack takes 5 fire and necrotic damage. When you assume this form, you can use your assassin's shroud power once as part of the same action. This use of assassin's shroud does not count against the limit on the number of times per round you can use that power.\r\tLevel 11: The resistance and damage increase to 10.\r\tLevel 21: The resistance and damage increase to 15." };
const FREEZING_WIND: Card = { name: 'Cloak of Freezing Wind', level: 12, usage: 'Daily', action: 'Minor action', keywords: ['Arcane', 'Cold'],
  effect: 'Until the end of the encounter, each creature that hits you with a melee attack takes 1d8 + your Charisma modifier cold damage, and you push that creature 1d4 + 2 squares.' };
const PLAGUE: Card = { name: 'Call of the Plague', level: 3, range: 'Close burst 5', target: 'Each creature in burst', attack: 'Intelligence vs. Fortitude', hit: 'You pull each target 1d6 squares.' };
const FETCH: Card = { name: 'Fetch', level: 7, range: 'Ranged weapon (beast 1)', target: 'One creature adjacent to your beast companion', attack: 'Strength vs. AC (thrown weapon)', hit: '2[W] + Strength modifier damage.' };
const COSMIC: Card = { name: 'Cosmic Vengeance', level: 29, usage: 'Daily', action: 'Minor action', keywords: ['Arcane', 'Cold', 'Psychic', 'Radiant'],
  effect: 'Until the end of the encounter, an enemy within 5 squares of you that hits you with an attack takes cold, psychic, or radiant damage (your choice with each hit) equal to your Charisma modifier. If that hit was also a critical hit, the enemy also takes ongoing 5 damage of the corresponding type (save ends).' };
const SHIELDING: Card = { name: 'Shielding Element', level: 12, usage: 'Encounter', action: 'Minor action',
  requirement: 'You must have hit an enemy with an acid, cold, fire, lightning, or thunder attack during this turn.',
  effect: 'Until the end of your next turn, you gain resist 10 to one damage type of the attack (one of the types noted above). In addition, any enemy that hits you with a melee attack before the end of your next turn takes 10 damage of that type.' };
const FAULTY: Card = { name: 'Faulty Memory', level: 6, range: 'Ranged 10', target: 'One creature that shares a language with you',
  effect: 'You make a Bluff check opposed by an Insight check that the target makes as a free action. The target gains a +5 bonus to Insight if the target is unfriendly to the character, or a +10 bonus if the target is hostile. If your check succeeds, you make the target doubt its memory and believe your version of events.' };

describe('0.8.318 (round 3) — smaller readings', () => {
  it('Black Flame Form at 15th and 25th level: the form stands, its numbers swapped', () => {
    for (const [lvl, n] of [[1, 5], [15, 10], [25, 15]] as const) {
      const { def } = compile(BLACK_FLAME, lvl);
      assert.ok(def.effect.some(e => e.kind === 'stance'), `level ${lvl}: the form`);
      assert.ok(def.effect.some(e => e.kind === 'resist' && e.value === n && e.type === 'all'), `level ${lvl}: resist ${n}`);
      const body = grants(def.effect)[0]?.trigger.then.effects ?? [];
      assert.ok(body.some(e => e.kind === 'damage' && e.damage.dice === String(n)), `level ${lvl}: ${n} fire and necrotic: ${JSON.stringify(body)}`);
    }
  });

  it('a rolled push distance is read and rolled: "1d4 + 2 squares", "1d6 squares"', () => {
    const { def, notes } = compile(FREEZING_WIND);
    assert.deepEqual(notes, []);
    const body = grants(def.effect)[0].trigger.then.effects ?? [];
    assert.deepEqual(body.find(e => e.kind === 'forcedMove'), { kind: 'forcedMove', move: 'push', squares: 2, dice: '1d4', who: 'target' });
    const plague = compile(PLAGUE);
    assert.deepEqual(plague.def.hit.find(e => e.kind === 'forcedMove'), { kind: 'forcedMove', move: 'pull', squares: 0, dice: '1d6', who: 'target' });
  });

  it('the engine rolls it: an orc that hits the wizard is pushed 1d4 + 2 squares (a 3 on the d4: 5)', () => {
    const def = { ...compile(FREEZING_WIND).def, id: 'pw-cloak' };
    const r = runner(encounter({ combatants: [
      pc('wiz', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 90, powers: [def] }),
      monster('orc', { pos: { x: 3, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, powers: [mba(30, '1', { id: 'orc-mba' })] }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'wiz', powerId: 'pw-cloak' } as never);
    r.endTurn();
    r.d20(15);
    r.die(8, 4);   // the 1d8 cold
    r.die(4, 3);   // the push distance
    const events = r.do({ type: 'Attack', actorId: 'orc', powerId: 'orc-mba', targetIds: ['wiz'] });
    assert.ok(evs(events, 'RollMade').some(m => /push distance/.test(m.label ?? '') && m.value === 3), 'the d4 is rolled and shown');
    assert.equal(r.at('orc').pos.x, 8, 'pushed 5 squares');
  });

  it('Fetch: "One creature adjacent to your beast companion" is the target rule', () => {
    const { def, notes } = compile(FETCH);
    assert.deepEqual(def.targets.predicate, { kind: 'target.adjacentToCompanion' });
    assert.ok(!notes.some(n => /Target restriction/.test(n)), notes.join(' | '));
  });

  it('Cosmic Vengeance: the type is chosen at each hit; the critical rider rides the pick (0.8.318 owed round — it was reported)', () => {
    const { def, notes } = compile(COSMIC);
    const body = grants(def.effect)[0].trigger.then.effects ?? [];
    const pick = body.find((e): e is Extract<Effect, { kind: 'choose' }> => e.kind === 'choose');
    assert.deepEqual(pick?.options?.map(o => o.label), ['cold damage', 'psychic damage', 'radiant damage']);
    assert.deepEqual(notes, []);
    assert.ok(pick!.options!.every(o => o.then.some(e => e.kind === 'when' && e.predicate.kind === 'triggeringCrit')));
  });

  it('Shielding Element: one choice among the Requirement line\'s types covers the resistance and the retaliation', () => {
    const { def, notes } = compile(SHIELDING);
    assert.deepEqual(notes, []);
    const pick = def.effect.find((e): e is Extract<Effect, { kind: 'choose' }> => e.kind === 'choose')!;
    assert.deepEqual(pick.options!.map(o => o.label), ['acid', 'cold', 'fire', 'lightning', 'thunder']);
    const fire = pick.options![2].then;
    assert.ok(fire.some(e => e.kind === 'resist' && e.type === 'fire' && e.value === 10));
    const ret = grants(fire)[0].trigger.then.effects ?? [];
    assert.ok(ret.some(e => e.kind === 'damage' && e.damage.type.join() === 'fire'), 'the retaliation is fire too');
  });

  it('Faulty Memory: the attitude bonus is reported whole', () => {
    const { notes } = compile(FAULTY);
    assert.ok(notes.includes('The target gains a +5 bonus to Insight if the target is unfriendly to the character, or a +10 bonus if the target is hostile'));
    assert.ok(!notes.includes('a +10 bonus if the target is hostile'), 'not in pieces');
  });
});
