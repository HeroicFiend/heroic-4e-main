// 0.8.367 lane N (RITQlUX3 — Thundering Armor): a Primary Target the card does not attack. The book prints
// Primary Target / Effect / Secondary Target / Attack / Hit: the primary target (you or an ally) gets the +1 AC, and the
// SECONDARY target is attacked. The delve read the plain Attack as the card's own attack on its own target: it attacked
// every enemy in the burst and gave each one the +1 AC.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compilePcPower, stageLinesFrom, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { arena, monster, pc, runner } from './harness.js';

// The production compendium's fields (ID_FMP_POWER_4199), keys as stored.
const F: Record<string, string> = {
  Hit: '1d8 + Intelligence modifier thunder damage, and you push the secondary target 1 square away from the primary target.',
  Attack: 'Intelligence vs. Fortitude',
  Effect: 'The primary target gains a +1 power bonus to AC until the end of your next turn.  Make an attack.',
  'Primary Target': 'You or one ally in burst',
  ' Secondary Target': 'One creature adjacent to the primary target in burst',
};

function input(): PcPowerInput {
  // The seat's reading (usePowerUsage + heroSetup): Target/Targets only, the stage lines from the fields.
  return {
    id: 'ID_FMP_POWER_4199', name: 'Thundering Armor', usage: 'At-Will', actionType: 'Standard action',
    attackType: 'Close burst 10', rangeLine: 'Close burst 10', keywords: ['arcane', 'implement', 'thunder'], className: 'Artificer',
    level: 1, target: null, attackLine: F.Attack, hitLine: F.Hit, missLine: null, effectLine: F.Effect,
    computedAttackBonus: 5, computedDamageExpression: '1d8+3', targetDefense: 'Fortitude', ...stageLinesFrom(F),
  };
}
const ctx = { level: 1, abilities: { str: 10, con: 10, dex: 10, int: 16, wis: 10, cha: 10 } } as never;

describe('Thundering Armor — the primary target gets the Effect, the secondary target is attacked', () => {
  it('compiles one attack on a creature, the +1 AC before it on you or an ally', () => {
    const { def, notAutomated } = compilePcPower(input(), ctx);
    assert.deepEqual(def.targets, { count: 'one', filter: 'creature', text: 'One creature adjacent to the primary target in burst' });
    assert.equal(def.attack?.vs, 'fort');
    assert.deepEqual(def.before, [{ kind: 'defenseBonus', value: 1, which: ['ac'], duration: 'eont', who: 'oneAllyOrSelfWithin10' }]);
    assert.deepEqual(def.effect, []);
    assert.ok(notAutomated.some(n => /adjacent to the primary target/.test(n)), 'the tie to the primary target is said');
  });

  it('in a delve, the enemy beside the ally is attacked and the ally is not; the AC bonus lands before the roll', () => {
    const { def } = compilePcPower(input(), ctx);
    const setup = {
      seed: 367, battlefield: arena(),
      options: { mode: 'delve' as const, exploration: false, autoRolls: { initiative: false }, autoPlayerReactions: true },
      combatants: [
        pc('artificer', { initiativeBonus: 30, powers: [def], pos: { x: 1, y: 1, elev: 0 } }),
        pc('ally', { initiativeBonus: 0, pos: { x: 5, y: 5, elev: 0 } }),
        monster('foe', { initiativeBonus: -1, pos: { x: 6, y: 5, elev: 0 }, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
      ],
    };
    const game = runner(createEncounter(structuredClone(setup)));
    game.start();
    game.d20(15).die(8, 4);
    game.do({ type: 'Attack', actorId: 'artificer', powerId: def.id, targetIds: ['foe'] });
    for (let i = 0; i < 4 && game.state.pendingDecisions.length; i++) {
      const d = game.state.pendingDecisions[0] as { kind: string; id: string; forId: string; candidates?: string[] };
      if (d.kind === 'chooseTarget') game.do({ type: 'ChooseTarget', actorId: d.forId, decisionId: d.id, targetId: d.candidates!.includes('ally') ? 'ally' : d.candidates![0] } as never);
      else break;
    }
    const rolls = game.log.map(e => e.body).filter((b): b is Extract<typeof b, { type: 'RollMade' }> => b.type === 'RollMade' && b.kind === 'd20');
    assert.deepEqual(rolls.map(r => r.label), ['Thundering Armor vs foe'], 'one attack roll, against the enemy');
    assert.ok(game.at('foe').hp < game.at('foe').maxHp, 'the enemy took the thunder damage');
    assert.equal(game.at('ally').hp, game.at('ally').maxHp, 'the ally is not attacked');
    // The +1 AC is on someone of the artificer's side (the engine's pick in a delve), never on the enemy, and it lands
    // before the attack is rolled (book order).
    const bonusAt = game.log.findIndex(e => e.body.type === 'ConditionApplied' && (e.body as { kind?: string }).kind === 'defenseBonus');
    const bonus = game.log[bonusAt]?.body as { targetId?: string } | undefined;
    assert.ok(bonus && ['artificer', 'ally'].includes(bonus.targetId!), 'the AC bonus went to the artificer or the ally');
    const firstRoll = game.log.findIndex(e => e.body.type === 'RollMade' && (e.body as { kind?: string }).kind === 'd20');
    assert.ok(bonusAt < firstRoll, 'the AC bonus lands before the attack roll');
  });
});
