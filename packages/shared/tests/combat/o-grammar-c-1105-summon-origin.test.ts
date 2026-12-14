/**
 * 0.8.351 — lane O-GRAMMAR-C item 6: Summon Thought Servant's augmented command, and Furious Immolation's secondary burst.
 *
 * Prod text (heroic4e.com/api/entries/<id>, read Nov 5):
 * - ID_FMP_POWER_13311 Summon Thought Servant (Psion Attack 1, Daily, Minor, Ranged 10, Augment 1): Effect "You summon a Small
 *   thought servant in an unoccupied square within range. The servant has speed 8. You can give the servant the following special
 *   commands."; "Effect (Augment 1): As above, and you can give the thought servant the following additional command.";
 *   "Opportunity Action (Augment 1): Triggered when a dying ally adjacent to the servant starts its turn; targets the triggering
 *   ally; the servant makes a Heal check to stabilize the target or to allow the target to use his or her second wind." — the
 *   tier's command was dropped in SILENCE (O-GRAMMAR-B's report).
 * - ID_FMP_POWER_12558 Furious Immolation (Master of Flame Attack 20, Daily, Area burst 2 within 10): Effect "… Make a secondary
 *   attack as an area burst 4 with the same origin square."; Secondary Attack Intelligence vs. Fortitude, Target "Each creature in
 *   burst", Hit "You pull the target 2 squares toward the attack's origin square."; "Sustain Minor: The zone persists until the end
 *   of your next turn, and you repeat the secondary attack." — the secondary was centred on each primary target at size 2.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-c-1105-summon-origin.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, mba, monster, pc, runner } from './harness.js';
import type { Effect, PcPowerInput, PowerDef } from '../../src/combat/index.js';
import { compilePcPower } from '../../src/combat/compilePcPower.js';
import { ABILITIES, compileCard, inputOf } from './d-grammar-1103-kit.js';

function thoughtServant(): { def: PowerDef; notAutomated: string[] } {
  const input = {
    ...inputOf({ id: 'ID_FMP_POWER_13311', name: 'Summon Thought Servant', usage: 'Daily', action: 'Minor Action', attackType: 'Ranged 10', keywords: 'Augmentable, Implement, Psionic, Psychic, Summoning',
      Effect: 'You summon a Small thought servant in an unoccupied square within range. The servant has speed 8. You can give the servant the following special commands.' }),
    // The sheet's tier, as heroSetup.ts `augmentLinesFrom` passes it.
    augmentLines: [{ cost: 1, fields: { Effect: 'As above, and you can give the thought servant the following additional command.', 'Opportunity Action': 'Triggered when a dying ally adjacent to the servant starts its turn; targets the triggering ally; the servant makes a Heal check to stabilize the target or to allow the target to use his or her second wind.' } }],
  } as PcPowerInput;
  const cp = compilePcPower(input, { level: 1, abilities: ABILITIES, weaponDieExpr: '1d8', enduranceTrained: false });
  return { def: cp.def as PowerDef, notAutomated: cp.notAutomated ?? [] };
}
const summonIn = (list: Effect[] | undefined) => (list ?? []).find((e): e is Extract<Effect, { kind: 'summon' }> => e.kind === 'summon');

const IMMOLATION = compileCard({
  id: 'ID_FMP_POWER_12558', name: 'Furious Immolation', usage: 'Daily', action: 'Standard action', attackType: 'Area burst 2 within 10', keywords: 'Arcane, Fire, Implement, Zone',
  Target: 'Each creature in burst', Attack: 'Intelligence vs. Reflex', Hit: '3d6 + Intelligence modifier fire damage.', Miss: 'Half damage.',
  Effect: 'The burst creates a zone that lasts until the end of your next turn. Any creature that enters the zone or starts its turn there takes 15 fire damage. Make a secondary attack as an area burst 4 with the same origin square.',
  'Sustain Minor': 'The zone persists until the end of your next turn, and you repeat the secondary attack.',
  ' Secondary Attack': 'Intelligence vs. Fortitude', ' Secondary Target': 'Each creature in burst', ' Hit': "You pull the target 2 squares toward the attack's origin square.",
} as never, 20);

describe('O-GRAMMAR-C #6 — Summon Thought Servant\'s Augment 1 command', () => {
  it('compile: the unaugmented servant has no command; the Augment 1 servant has the First Aid command on a dying ally\'s turn', () => {
    const ts = thoughtServant();
    assert.deepEqual(ts.notAutomated, []);
    assert.deepEqual(summonIn(ts.def.effect)!.monster.powers, []);
    const aug = summonIn(ts.def.augments?.[0]?.effect)!;
    assert.equal(aug.monster.powers.length, 1);
    const cmd = aug.monster.powers[0];
    assert.equal(cmd.action, 'opportunity');
    assert.deepEqual([cmd.trigger?.when, cmd.trigger?.who, cmd.trigger?.filter], ['startOfTurn', 'ally', { adjacent: true, subjectDying: true }]);
    const choose = cmd.trigger!.then.effects![0] as Extract<Effect, { kind: 'choose' }>;
    assert.deepEqual(choose.options!.map(o => (o.then[0] as { mode?: string }).mode), ['stabilize', 'secondWind']);
  });

  it('in play: summoned at Augment 1 beside a dying ally, the servant stabilizes it when its turn starts; unaugmented, nothing', () => {
    for (const aug of [true, false]) {
      const ts = thoughtServant();
      const r = runner(encounter({ combatants: [
        pc('psion', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, maxHp: 40, powers: [ts.def, mba(5, '1d8', { id: 'mba-p' })], powerPoints: 2 } as never),
        pc('ally', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 20, maxHp: 40 }),
        monster('orc', { pos: { x: 11, y: 11, elev: 0 }, initiativeBonus: 0, maxHp: 60, controller: 'host' }),
      ] }));
      r.start();
      r.do({ type: 'UsePower', actorId: 'psion', powerId: ts.def.id, origin: cell(4, 2), ...(aug ? { options: { augment: 1 } } : {}) } as never);
      assert.ok(Object.values(r.state.combatants).some(c => c.ownerId === 'psion'), 'the servant is on the board');
      const ally = r.state.combatants.ally;
      ally.hp = -3; ally.status.dying = true;
      r.d20(18);
      r.untilTurn('ally');
      const stable = !r.at('ally').status.dying || !!(r.at('ally').status as { stable?: boolean }).stable;
      assert.equal(stable, aug, `augment ${aug}: ${JSON.stringify(r.log.map(e => e.body).filter(b => /TriggerFired|Note|Stabil/.test(b.type)).slice(-4))}`);
    }
  });
});

describe('O-GRAMMAR-C #6 — Furious Immolation\'s secondary burst', () => {
  it('compile: the secondary is an area burst 4 on the same origin square; the pull and the sustain read; nothing noted', () => {
    assert.deepEqual(IMMOLATION.def.secondary?.area, { kind: 'areaBurst', size: 4, within: 10, origin: 'sameOrigin' });
    assert.deepEqual(IMMOLATION.notAutomated, []);
    const zone = IMMOLATION.def.effect.find(e => e.kind === 'zone') as Extract<Effect, { kind: 'zone' }>;
    assert.equal(zone.onSustain?.[0]?.kind, 'secondaryAttack');
  });

  it('in play: one secondary at burst 4 from the primary\'s origin — the far orc is attacked and pulled 2 squares toward that square', () => {
    const def = { ...IMMOLATION.def, attack: { ...IMMOLATION.def.attack!, bonus: 40 }, secondary: { ...IMMOLATION.def.secondary!, attack: { ...IMMOLATION.def.secondary!.attack!, bonus: 40 } } } as PowerDef;
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 1, y: 6, elev: 0 }, initiativeBonus: 30, maxHp: 50, powers: [def] }),
      monster('near', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 300, controller: 'host' }),
      monster('far', { pos: { x: 10, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 300, controller: 'host' }),
    ] }));
    r.start();
    r.d20(15, 15, 15, 15, 15);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: def.id, origin: cell(6, 6) });
    const attacks = r.log.map(e => e.body).filter(b => b.type === 'AttackResolved') as Array<{ targetId: string; powerId: string }>;
    const secondary = attacks.filter(a => /secondary/.test(a.powerId));
    assert.equal(secondary.filter(a => a.targetId === 'far').length, 1, `far once: ${JSON.stringify(attacks)}`);
    assert.equal(secondary.filter(a => a.targetId === 'near').length, 1, 'near once — each creature in the burst');
    assert.equal(r.at('far').pos.x, 8, 'pulled 2 toward (6,6)');
    // The Sustain Minor repeats the secondary attack from the zone's centre.
    r.endTurn(); r.untilTurn('hero');
    const before = r.log.length;
    r.d20(15, 15);
    r.do({ type: 'Sustain', actorId: 'hero', effectId: r.state.zones[0].id });
    const again = r.log.slice(before).map(e => e.body).filter(b => b.type === 'AttackResolved') as Array<{ targetId: string; powerId: string }>;
    assert.ok(again.some(a => a.targetId === 'far' && /secondary/.test(a.powerId)), JSON.stringify(again));
  });
});
