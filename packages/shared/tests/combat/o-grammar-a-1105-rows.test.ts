/**
 * 0.8.351 — lane O-GRAMMAR-A items 8 and 9: rows of rolled tables that were by hand.
 *
 * Prod text (heroic4e.com/api/entries/<id>, read Nov 5):
 * - ID_FMP_POWER_3202 Chaotic Defense (Sorcerer Utility 6, Daily, Minor): "Roll a d4 to determine the power's effect. 1: You gain
 *   temporary hit points equal to 2d6 + your Charisma modifier. 2: … +2 power bonus to all defenses until the end of the encounter.
 *   3: Until the end of the encounter, each creature that attacks you takes 2d6 damage. 4: You gain all three of the benefits
 *   described above." — row 1 gave 2 temporary hit points (the dice were a note) and row 4 was by hand.
 * - ID_FMP_POWER_16440 Alien Insight (Escaped Thrall Utility 6): row 3 "You gain a +2 power bonus to the number of squares you can
 *   pull, push, or slide creatures with attacks and effects before the end of your next turn." — by hand.
 * - ID_FMP_POWER_7999 Trumpet the Eight Dooms (Invoker Attack 25): rows 5 and 7 "… and it takes ongoing 10 damage and is slowed
 *   (save ends both)" — by hand (a push before a shared save).
 * - ID_FMP_POWER_16338 Elemental Cascade (Reforged Soul Attack 11): "Roll a d20. On a 10 or higher, you can repeat this attack
 *   once against a different target within range." — by hand.
 * - ID_FMP_POWER_4861 Persistent Frenzy (item 9): "On a 10 or higher, you retain the use of this power" — said, the use stayed spent.
 *   (Engine row in d-grammar-1103-roll-tables.test.ts.)
 * - ID_FMP_POWER_7445 Creation Secret: "Roll a d20. If you roll 10 or higher, the use of the daily power is not expended." — the
 *   "If you roll N or higher" spelling of a row; its trigger ("You use a magic item's daily power") is still not read.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-a-1105-rows.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner, power, mba } from './harness.js';
import type { Effect, PowerDef } from '../../src/combat/index.js';
import { compileCard } from './d-grammar-1103-kit.js';

type Table = Extract<Effect, { kind: 'rollTable' }>;
const tableOf = (list: Effect[]): Table => list.find(e => e.kind === 'rollTable') as Table;

const CHAOTIC = compileCard({
  id: 'ID_FMP_POWER_3202', name: 'Chaotic Defense', usage: 'Daily', action: 'Minor Action', attackType: 'Personal', keywords: 'Arcane',
  Effect: "Roll a d4 to determine the power's effect.\r1: You gain temporary hit points equal to 2d6 + your Charisma modifier.\r2: You gain a +2 power bonus to all defenses until the end of the encounter.\r3: Until the end of the encounter, each creature that attacks you takes 2d6 damage.\r4: You gain all three of the benefits described above.",
});
const ALIEN = compileCard({
  id: 'ID_FMP_POWER_16440', name: 'Alien Insight', usage: 'Daily', action: 'Minor Action', attackType: 'Personal', keywords: 'Augmentable, Psionic',
  Effect: "Roll a d4 to determine the power's effect.\r\t1. You gain an extra move action this turn.\r\t2. You gain a +2 power bonus to all defenses until the end of your next turn.\r\t3. You gain a +2 power bonus to the number of squares you can pull, push, or slide creatures with attacks and effects before the end of your next turn.\r\t4. You regain 2 power points.",
});
const TRUMPET = compileCard({
  id: 'ID_FMP_POWER_7999', name: 'Trumpet the Eight Dooms', usage: 'Daily', action: 'Standard action', attackType: 'Close blast 5', keywords: 'Divine, Implement, Thunder',
  Target: 'Each creature in blast', Attack: 'Wisdom vs. Fortitude', Miss: '6d6 + Wisdom modifier thunder damage.',
  Hit: '4d8 + Wisdom modifier thunder damage. Roll a d8 to determine an effect.\r1. The target takes ongoing 10 damage (save ends).\r2. You push the target 1 square, and it takes ongoing 10 damage (save ends).\r3. You push the target 2 squares, and it takes ongoing 10 damage (save ends).\r4. You push the target 3 squares, and it takes ongoing 10 damage (save ends).\r5. You push the target 3 squares, and it takes ongoing 10 damage and is slowed (save ends both).\r6. You push the target 3 squares and knock it prone, and it takes ongoing 10 damage (save ends).\r7. You push the target 3 squares, and it takes ongoing 10 damage and is dazed (save ends both).\r8. The target takes 2d8 extra thunder damage.',
});
const CASCADE = compileCard({
  id: 'ID_FMP_POWER_16338', name: 'Elemental Cascade', usage: 'Encounter', action: 'Standard Action', attackType: 'Melee 1 or Ranged 10', keywords: 'Elemental',
  Target: 'One creature', Attack: 'Highest ability modifier + 4 vs. Reflex', Hit: '2d10 + your highest ability modifier damage.', Miss: 'Half damage.',
  Effect: 'Roll a d20. On a 10 or higher, you can repeat this attack once against a different target within range.',
});
const CREATION = compileCard({
  id: 'ID_FMP_POWER_7445', name: 'Creation Secret', usage: 'Encounter', action: 'Free Action', attackType: 'Personal', keywords: 'Divine', Trigger: "You use a magic item's daily power",
  Effect: 'Roll a d20. If you roll 10 or higher, the use of the daily power is not expended.',
});

describe('O-GRAMMAR-A #8 — table rows the grammar now reads', () => {
  it('Chaotic Defense: row 1 rolls 2d6 + Cha temporary hit points; row 4 is rows 1–3; nothing noted', () => {
    const t = tableOf(CHAOTIC.def.effect);
    assert.deepEqual(t.rows[0].effects, [{ kind: 'heal', asTempHp: true, dice: '2d6', ability: 'cha', who: 'self' }]);
    assert.equal(t.rows[3].effects?.length, 3);
    assert.deepEqual(t.rows[3].effects!.map(e => e.kind), ['heal', 'defenseBonus', 'grantTrigger']);
    assert.deepEqual(CHAOTIC.notAutomated, []);
  });

  it('Chaotic Defense on a 4: the temporary hit points, the +2 to all defenses and the 2d6 to attackers all land', () => {
    const r = runner(encounter({ combatants: [
      pc('sorc', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [CHAOTIC.def], abilities: { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 18 } as never }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
    ] }));
    r.start();
    r.die(4, 4).die(6, 3, 4);
    r.do({ type: 'UsePower', actorId: 'sorc', powerId: CHAOTIC.def.id });
    assert.equal(r.at('sorc').tempHp, 3 + 4 + 4, '2d6 (3 + 4) + Cha 4');
    const kinds = r.at('sorc').conditions.map(c => c.kind);
    assert.ok(kinds.includes('defenseBonus'), JSON.stringify(kinds));
    assert.equal((r.at('sorc').conditions.find(c => c.kind === 'defenseBonus')!.data as { value?: number }).value, 2);
    assert.ok(r.at('sorc').grantedTriggers?.some(t => /Chaotic Defense/.test(t.label ?? '')) || r.at('sorc').conditions.some(c => /Chaotic Defense/.test(JSON.stringify(c.data ?? {})) && c.kind !== 'defenseBonus'), 'the 2d6-to-attackers trigger is granted');
    assert.ok(!r.log.some(e => e.body.type === 'NotAutomated'), 'nothing by hand');
  });

  it('Alien Insight row 3 is a timed +2 to forced-move distances, and a push the user makes goes 2 squares further', () => {
    const t = tableOf(ALIEN.def.effect);
    assert.deepEqual(t.rows[2].effects, [{ kind: 'modifier', who: 'self', duration: 'eont', modifier: { source: 'Alien Insight', applies: 'forcedDistance', type: 'power', value: 2 } }]);
    assert.deepEqual(ALIEN.notAutomated, []);
    const shove = power({ name: 'Shove', id: 'shove', attack: { bonus: 30, vs: 'ac' } as never, hit: [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'target' }] });
    const r = runner(encounter({ combatants: [
      pc('thrall', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [ALIEN.def, shove, mba(3)] }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
    ] }));
    r.start();
    r.die(4, 3);
    r.do({ type: 'UsePower', actorId: 'thrall', powerId: ALIEN.def.id });
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'thrall', powerId: 'shove', targetIds: ['orc'] });
    const dec = r.state.pendingDecisions[0];
    if (dec) {
      // A seat picks the push square: the farthest one offered is 3 squares out.
      const opts = (dec as unknown as { options?: Array<{ cell?: { x: number } }> }).options ?? [];
      const far = Math.max(...opts.map(o => o.cell?.x ?? 0));
      assert.equal(far, 6, JSON.stringify(dec).slice(0, 400));
    } else {
      assert.equal(r.at('orc').pos.x, 6, 'pushed 1 + 2 squares');
    }
  });

  it('Trumpet the Eight Dooms rows 5 and 7: the push, then the shared save of the ongoing damage and the condition', () => {
    const t = tableOf(TRUMPET.def.hit);
    for (const i of [4, 6]) {
      assert.deepEqual(t.rows[i].effects!.map(e => e.kind), ['forcedMove', 'saveGroup'], t.rows[i].text);
    }
    assert.ok(!TRUMPET.notAutomated.some(n => /save ends both/.test(n)), JSON.stringify(TRUMPET.notAutomated));
  });

  it('Elemental Cascade: on 10+ the attack is made once more against a different target', () => {
    const t = tableOf(CASCADE.def.effect);
    assert.deepEqual(t.rows, [{ min: 10, max: 20, text: 'you can repeat this attack once against a different target within range', effects: [{ kind: 'usePower', power: '$this', times: 1, who: 'newTarget' }] }]);
    assert.ok(!CASCADE.notAutomated.some(n => /repeat|within range/.test(n)), JSON.stringify(CASCADE.notAutomated));
  });
});

describe('O-GRAMMAR-A #9 — "retain the use" rows keep the use', () => {
  it('Creation Secret: "If you roll 10 or higher, …" is the table\'s row; the daily power that fired it is regained', () => {
    const t = tableOf(CREATION.def.effect);
    assert.deepEqual(t.rows, [{ min: 10, max: 20, text: 'the use of the daily power is not expended', effects: [{ kind: 'regainPower', which: 'triggering', who: 'self' }] }]);
    assert.equal(t.elseNothing, true);
  });

  it('a raging use of a retain-the-use power that rolls under 10 stays spent', () => {
    const frenzy = compileCard({
      id: 'ID_FMP_POWER_4861', name: 'Persistent Frenzy', usage: 'Encounter', action: 'Standard action', attackType: 'Close burst 1', keywords: 'Martial, Weapon, Primal',
      Target: 'Each creature in burst you can see', Attack: 'Strength vs. AC', Hit: '1[W] + Strength modifier damage.',
      Special: 'If you use this power while you are raging, roll a d20. On a 10 or higher, you retain the use of this power.',
    }).def as PowerDef;
    const rage = power({ id: 'pw-rage', name: 'Test Rage', kind: 'utility', action: 'minor', usage: { kind: 'atWill' }, keywords: ['rage'], area: { kind: 'personal' }, targets: { count: 'one', filter: 'self' },
      effect: [{ kind: 'stance', label: 'test rage', modifiers: [], form: 'rage' }] });
    const r = runner(encounter({ combatants: [
      pc('zerk', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [frenzy, rage], level: 11 }),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
    ] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'zerk', powerId: rage.id });
    r.d20(15).die(20, 9);
    r.do({ type: 'UsePower', actorId: 'zerk', powerId: frenzy.id });
    assert.equal(r.at('zerk').powers.find(p => p.def.id === frenzy.id)!.expended, true);
  });
});
