/**
 * 0.8.348 (lane D-TRAITS) — the owed trait family. Built here: Vampiric Action's "+4 when you have temporary hit points
 * or more healing surges than usual", the Blood Apricot's absorbed branch at 0 surges. Checked still done (each pinned
 * where it was built — the asserts below only re-read the card through today's grammar): the beast companion's
 * secondary attacks (0.8.317 E1), retaliation sentences (coverage batch 3b), Nimble Strike's shift before or after
 * (S5), Centered Flurry's "1 square in any direction" (0.8.312).
 *
 * Card text: production API, 2026-11-03 — Vampiric Action 906d4559-376b-41c2-ba4d-54815e5c09df; Blood Apricot
 * 0dce859d-bda6-4b39-a0ee-dd2d7e02fc40; Lights Out 4348db54-5ba5-440e-a501-d535fbb7705a; Nimble Strike
 * f391f774-789a-4753-8946-16aae98326dd.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-traits-1103-owed.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { compileItem, type ItemInput } from '../../src/combat/compileItemPower.js';
import { compilePcPower, stageLinesFrom } from '../../src/combat/compilePcPower.js';
import { encounter, evs, mba, monster, pc, power, runner } from './harness.js';

const VAMPIRIC_ACTION = 'When you spend an action point to take an extra action, if you have temporary hit points or have more healing surges than your usual number of healing surges for the day, you gain a +4 power bonus to your next attack roll before the end of your turn.';

describe('D-TRAITS — Vampiric Action: +4 to the next attack roll after an action point, if you have temporary hit points or extra surges', () => {
  const c = compileFeature({ id: 'va', name: 'Vampiric Action', kind: 'classFeature', text: VAMPIRIC_ACTION } as never, { level: 11, abilities: { str: 12, con: 12, dex: 18, int: 10, wis: 10, cha: 16 } } as never);

  it('compiles to the action-point trigger gated on the owner\'s temporary hit points or extra surges', () => {
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    const [t] = c.triggers;
    assert.equal(t.when, 'spendActionPoint');
    assert.deepEqual(t.filter?.ownerIs, { kind: 'or', any: [{ kind: 'self.hasTempHp' }, { kind: 'self.extraSurges' }] });
  });

  function attackAfterAp(over: { tempHp?: number; extraSurge?: boolean }) {
    const strike = power({ id: 'strike', name: 'Test Strike', attack: { vs: 'ac', bonus: 5, kind: 'melee' }, hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }] });
    const r = runner(encounter({ combatants: [
      pc('vamp', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, surges: 2, triggers: c.triggers, features: ['bloodIsLife'], powers: [strike], actionPoints: 1 } as never),
      monster('orc', { pos: { x: 3, y: 2, elev: 0 }, maxHp: 100 }),
    ] }));
    r.start();
    if (over.tempHp) r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'vamp', effect: { kind: 'heal', tempHp: over.tempHp } });
    // Blood Drinker's surge: a vampire (Blood Is Life) holds it above the day's number.
    if (over.extraSurge) r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'vamp', effect: { kind: 'gainSurge', count: 1, who: 'target' } });
    r.do({ type: 'SpendActionPoint', actorId: 'vamp' });
    r.d20(10);
    const events = r.do({ type: 'Attack', actorId: 'vamp', powerId: 'strike', targetIds: ['orc'] });
    return evs(events, 'RollMade').find(e => e.kind === 'd20')!.value;
  }

  it('with temporary hit points: +4', () => assert.equal(attackAfterAp({ tempHp: 5 }), 10 + 5 + 4));
  it('with more surges than usual (3 of 2): +4', () => assert.equal(attackAfterAp({ extraSurge: true }), 10 + 5 + 4));
  it('with neither: no bonus', () => assert.equal(attackAfterAp({}), 10 + 5));
});

describe('D-TRAITS — Blood Apricot: the absorbed surge is the one the apricot spends', () => {
  const ITEM_CTX = { level: 10, abilities: { str: 16, con: 12, dex: 18, int: 10, wis: 12, cha: 16 }, weaponDieExpr: '1d8', className: 'bard' };
  const BLOOD_APRICOT = {
    id: 'it-blood-apricot', enhancement: null, level: 5, hasBuilderRules: true, name: 'Blood Apricot', category: 'item',
    fields: {
      Power: 'Utility Power (Daily): Standard Action. Effect: You lose a healing surge, bleeding onto the apricot, which absorbs your blood and the healing surge.\rUtility Power (Consumable • Healing): Minor Action. Effect: You eat the apricot. Unless the apricot has absorbed a healing surge in the past 12 hours, you lose a healing surge, and when you do, you regain only 2d8 hit points. If the apricot has absorbed a healing surge in the past 12 hours, you can instead spend a healing surge and regain an additional 2d8 hit points.',
      'Magic Item Type': 'Consumable',
    },
  } as ItemInput;

  it('bled with the last surge, eaten at 0 surges: the surge value and the additional 2d8 (it had healed nothing)', () => {
    const [absorb, eat] = compileItem(BLOOD_APRICOT, ITEM_CTX).powers.map((p, i) => ({ ...p.def, id: `apricot-${i}` }));
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, maxHp: 60, surges: 1, surgeValue: 15, powers: [mba(8), absorb, eat] }),
      monster('orc', { pos: { x: 10, y: 10, elev: 0 }, initiativeBonus: 1 }),
    ] }));
    r.start();
    r.do({ type: 'ApplyEffect', actorId: 'host', targetId: 'hero', effect: { kind: 'damage', damage: { flat: 50, type: [] } } });
    r.do({ type: 'UsePower', actorId: 'hero', powerId: absorb.id });
    assert.equal(r.at('hero').surges, 0);
    r.endTurn(); r.untilTurn('hero');
    r.die(8, 3, 5);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: eat.id });
    assert.equal(r.at('hero').hp, 10 + 15 + 3 + 5);
    assert.equal(r.at('hero').surges, 0);
  });
});

describe('D-TRAITS — owed items found already built (re-read through today\'s grammar)', () => {
  it('a beast companion\'s secondary attack compiles as the beast\'s swing (Lights Out; 0.8.317 E1)', () => {
    const f: Record<string, string> = { Hit: '1[W] + Strength modifier damage, and the target is blinded until the end of your next turn.', ' Hit': "1[B] + beast's Strength modifier damage, and the target is blinded until the end of your next turn.", ' Melee': 'beast 1', Effect: 'Make a secondary attack.', Keywords: 'Beast, Martial, Weapon', 'Action Type': 'Standard action', 'Attack Type': 'Melee weapon', 'Power Usage': 'Encounter', 'Primary Attack': 'Strength vs. AC', 'Primary Target': 'One creature', ' Secondary Attack': "Beast's attack bonus vs. AC", ' Secondary Target': 'One creature other than the primary target' };
    const r = compilePcPower({ id: 'lights-out', name: 'Lights Out', level: 17, usage: 'Encounter', usageRaw: 'Encounter', actionType: 'Standard action', attackType: 'Melee weapon', rangeLine: 'Melee weapon', keywords: ['Beast', 'Martial', 'Weapon'], className: 'Ranger', target: 'One creature', attackLine: 'Strength vs. AC', hitLine: f.Hit, missLine: null, effectLine: f.Effect, triggerLine: null, ...stageLinesFrom(f), computedAttackBonus: 10, computedDamageExpression: null, targetDefense: 'AC', type: 'Attack' } as never, { level: 17, abilities: { str: 18, con: 12, dex: 14, int: 10, wis: 18, cha: 10 }, weaponDieExpr: '1d8' } as never);
    assert.equal(r.def.secondary?.attack?.companion, 'beast');
    assert.deepEqual(r.notAutomated, []);
  });

  it('a retaliation sentence is a hit-me trigger ("Any enemy that hits you with a melee attack takes 5 fire damage")', () => {
    const c = compileFeature({ id: 'r', name: 'Retaliation', kind: 'itemProperty', text: 'Any enemy that hits you with a melee attack takes 5 fire damage.' } as never, { level: 5, abilities: { str: 10, con: 10, dex: 10, int: 10, wis: 10, cha: 10 } } as never);
    assert.equal(c.verdict, 'automated');
    assert.equal(c.triggers[0].when, 'hit');
    assert.equal(c.triggers[0].who, 'enemy');
  });

  it('Nimble Strike: "Shift 1 square before or after you attack" is the seat\'s before-or-after shift (S5)', () => {
    const r = compilePcPower({ id: 'ns', name: 'Nimble Strike', level: 1, usage: 'At-Will', usageRaw: 'At-Will', actionType: 'Standard action', attackType: 'Ranged weapon', rangeLine: 'Ranged weapon', keywords: ['Martial', 'Weapon'], className: 'Ranger', target: 'One creature', attackLine: 'Dexterity vs. AC', hitLine: '1[W] + Dexterity modifier damage.', missLine: null, effectLine: null, triggerLine: null, specialLine: 'Shift 1 square before or after you attack.', computedAttackBonus: 8, computedDamageExpression: '1d10+4', targetDefense: 'AC' } as never, { level: 1, abilities: { str: 10, con: 14, dex: 18, int: 10, wis: 14, cha: 10 } } as never);
    assert.deepEqual(r.def.effect, [{ kind: 'shift', squares: 1, who: 'self', timing: 'either' }]);
  });
});
