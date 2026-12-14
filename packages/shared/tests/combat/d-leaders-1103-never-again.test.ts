/**
 * 0.8.348 — lane D-LEADERS: Never Again ("you or an ally dies").
 *
 * PRINTED TEXT (prod compendium, read 2026-11-03)
 *   Never Again (Ceaseless Guardian 30 feature power, 993a75f4-75ee-4818-88e4-1080baef15a7): At-Will, No Action, Close
 *     burst 5. Trigger: "You or an ally in the burst dies." Target: "The triggering creature." Requirement: "You must have at
 *     least one healing surge." Effect: "You spend one or two healing surges but do not regain hit points for spending
 *     these healing surges. The target does not die, and the target regains hit points equal to his or her surge value for
 *     each healing surge you spent as a part of this power."
 * Before: the trigger answered an ally's death AFTER it landed and the effect healed the GUARDIAN with his own surges.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-leaders-1103-never-again.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup, PowerDef } from '../../src/combat/types.js';
import { arena, evs, monster, monsterAttack, pc, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 20, con: 20, dex: 12, int: 10, wis: 14, cha: 12 };
const neverAgain = (): PowerDef => compilePcPower({
  id: 'never-again', name: 'Never Again', usage: 'At-Will', actionType: 'No Action', attackType: 'Close burst 5', rangeLine: 'Close burst 5', keywords: ['Healing'],
  className: null, target: 'The triggering creature', attackLine: null, hitLine: null, missLine: null, type: 'Utility', level: 30,
  triggerLine: 'You or an ally in the burst dies', requirementLine: 'You must have at least one healing surge.',
  effectLine: 'You spend one or two healing surges but do not regain hit points for spending these healing surges. The target does not die, and the target regains hit points equal to his or her surge value for each healing surge you spent as a part of this power.',
  computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
} as unknown as PcPowerInput, { level: 30, abilities: AB } as never).def;

function board(guardian: Partial<PcSetup>, fighterAt = { x: 4, y: 2, elev: 0 }): { r: Runner; setup: EncounterSetup } {
  const combatants: Array<PcSetup | MonsterSetup> = [
    pc('guardian', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1, level: 30, surges: 3, surgeValue: 40, powers: [neverAgain()], ...guardian }),
    pc('fighter', { pos: fighterAt, initiativeBonus: 0, level: 30, maxHp: 40, hp: 1, surgeValue: 10, surges: 4 } as Partial<PcSetup>),
    monster('titan', { pos: { x: fighterAt.x + 1, y: fighterAt.y, elev: 0 }, initiativeBonus: 30, powers: [monsterAttack('Smash', 60, 'ac', '100', { basic: 'melee' })] }),
  ];
  const setup = {
    seed: 1103, battlefield: arena(14, 14), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
  } as EncounterSetup;
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}
const smash = (r: Runner) => {
  const atk = r.at('titan').powers[0].def.id;
  r.d20(15);
  return r.do({ type: 'Attack', actorId: 'titan', powerId: atk, targetIds: ['fighter'] });
};

describe('D-LEADERS — Never Again: the death within the burst does not land', () => {
  it('compiles to a death ward on the card (burst 5, up to two surges), no trigger, no self-heal', () => {
    const def = neverAgain();
    assert.deepEqual(def.preventsDeath, { range: 5, maxSurges: 2 });
    assert.equal(def.trigger, undefined);
    assert.deepEqual(def.effect, []);
    // 0.8.351 (O-LEADERS): the second surge is offered to the seat now (o-leaders-1105-fey-never.test.ts).
    assert.ok((def.notAutomated ?? []).some(n => /offers the second to your seat/.test(n)), JSON.stringify(def.notAutomated));
  });
  it('the titan smashes the fighter for 100 (dead at -20): the guardian spends a surge, the fighter does not die and stands at its surge value (replays)', () => {
    const b = board({});
    assert.equal(b.r.turn(), 'titan');
    const events = smash(b.r);
    assert.equal(evs(events, 'Died').length, 0, 'no death');
    assert.equal(b.r.at('fighter').status.dead, false);
    assert.equal(b.r.at('fighter').hp, 10, 'its own surge value, from 0');
    assert.equal(b.r.at('guardian').surges, 2, 'one surge spent');
    assert.equal(b.r.at('guardian').hp, b.r.at('guardian').maxHp, 'the guardian regains nothing');
    const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
    assert.deepEqual(rep.state, b.r.state);
  });
  it('no surge left, or the fighter beyond the burst: the fighter dies', () => {
    const empty = board({ surges: 0 });
    assert.equal(evs(smash(empty.r), 'Died').length, 1);
    const far = board({}, { x: 9, y: 2, elev: 0 });
    assert.equal(evs(smash(far.r), 'Died').length, 1);
    assert.equal(far.r.at('guardian').surges, 3);
  });
});
