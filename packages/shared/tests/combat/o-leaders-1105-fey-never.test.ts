/**
 * 0.8.351 — O-LEADERS item 2: Fey Command's square when the ally's seat can't be asked; Never Again's second surge, the
 * seat prompt and the failed death saves; Strength in Numbers stacking with another aura's save bonus.
 *
 * PRINTED TEXT (prod compendium, read 2026-11-05)
 *   Fey Command (feat, Martial Power, 46e076de-556c-4c81-93c5-4518bb6fac4e): "When an ally you can see spends an action point
 *     to make an attack, the ally can teleport 1 square before or after the attack."
 *   Never Again (Ceaseless Guardian feature power, 993a75f4-75ee-4818-88e4-1080baef15a7): No Action, At-Will, Close burst 5;
 *     Requirement: "You must have at least one healing surge."; Trigger: "You or an ally in the burst dies"; Target: "The
 *     triggering creature"; Effect: "You spend one or two healing surges but do not regain hit points for spending these
 *     healing surges. The target does not die, and the target regains hit points equal to his or her surge value for each
 *     healing surge you spent as a part of this power."
 *   Strength in Numbers (Gatekeeper class feature, 29a2c791-ea58-4745-b464-913d3d0e77e9): "You and any ally adjacent to you
 *     gain a bonus to saving throws equal to the number of allies adjacent to you."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-leaders-1105-fey-never.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { compilePcPower, type PcPowerInput } from '../../src/combat/compilePcPower.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { Ctx } from '../../src/combat/engine/ctx.js';
import { zoneSaveBonusFor } from '../../src/combat/engine/effects.js';
import type { AbilityKey, AuraDef, EncounterSetup, MonsterSetup, PcSetup, PowerDef } from '../../src/combat/types.js';
import { arena, encounter, evs, mba, monster, monsterAttack, pc, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 14, dex: 10, int: 16, wis: 12, cha: 16 };
const FEY = 'When an ally you can see spends an action point to make an attack, the ally can teleport 1 square before or after the attack.';

describe("O-LEADERS — Fey Command: the ally's seat not asked → the engine places the teleport as the brain would (noted)", () => {
  const fey = () => compileFeature({ id: 'fc', name: 'Fey Command', kind: 'feat', text: FEY, level: 11 } as never, { level: 11, abilities: AB, className: 'warlord' } as never);
  it('the line stays noted and says the engine places it', () => {
    const c = fey();
    assert.equal(c.verdict, 'noted');
    assert.ok(c.lines.some(l => /engine places it as the brain would/.test(l.note ?? '')), JSON.stringify(c.lines));
  });
  it('a fighter beside the orc (not flanking) spends a point to swing at it: it teleports into the square that flanks the orc with the cleric', () => {
    const r = runner(encounter({ combatants: [
      pc('fighter', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 30, level: 11, powers: [mba(20, '1d8+4', { id: 'f-mba' })] }),
      pc('lord', { className: 'warlord', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, level: 11, abilities: AB, triggers: fey().triggers }),
      pc('cleric', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 5, level: 11 }),
      monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    const ev = r.do({ type: 'SpendActionPoint', actorId: 'fighter' });
    r.d20(15);
    const ev2 = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'f-mba', targetIds: ['orc'] });
    const all = [...ev, ...ev2];
    assert.equal(evs(all, 'TriggerFired').filter(t => t.label === 'Fey Command').length, 1);
    assert.deepEqual({ x: r.at('fighter').pos.x, y: r.at('fighter').pos.y }, { x: 6, y: 5 });
    assert.ok(evs(all, 'Note').some(n => /the engine placed it, the ally's seat was not asked/.test(n.text)), JSON.stringify(evs(all, 'Note').map(n => n.text)));
  });
  it('a fighter already flanking stays where it stands', () => {
    const r = runner(encounter({ combatants: [
      pc('fighter', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 30, level: 11, powers: [mba(20, '1d8+4', { id: 'f-mba' })] }),
      pc('lord', { className: 'warlord', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 10, level: 11, abilities: AB, triggers: fey().triggers }),
      pc('cleric', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 5, level: 11 }),
      monster('orc', { pos: { x: 7, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } }),
    ] }));
    r.start();
    r.do({ type: 'SpendActionPoint', actorId: 'fighter' });
    r.d20(15);
    const ev = r.do({ type: 'Attack', actorId: 'fighter', powerId: 'f-mba', targetIds: ['orc'] });
    assert.deepEqual({ x: r.at('fighter').pos.x, y: r.at('fighter').pos.y }, { x: 6, y: 5 });
    assert.ok(evs(ev, 'Note').some(n => /fighter stays put/.test(n.text)));
  });
});

// ── Never Again ────────────────────────────────────────────────────────────────────────────────────────────────────

const GAB: Record<AbilityKey, number> = { str: 20, con: 20, dex: 12, int: 10, wis: 14, cha: 12 };
const neverAgain = (): PowerDef => compilePcPower({
  id: 'never-again', name: 'Never Again', usage: 'At-Will', actionType: 'No Action', attackType: 'Close burst 5', rangeLine: 'Close burst 5', keywords: ['Healing'],
  className: null, target: 'The triggering creature', attackLine: null, hitLine: null, missLine: null, type: 'Utility', level: 30,
  triggerLine: 'You or an ally in the burst dies', requirementLine: 'You must have at least one healing surge.',
  effectLine: 'You spend one or two healing surges but do not regain hit points for spending these healing surges. The target does not die, and the target regains hit points equal to his or her surge value for each healing surge you spent as a part of this power.',
  computedAttackBonus: null, computedDamageExpression: null, targetDefense: null,
} as unknown as PcPowerInput, { level: 30, abilities: GAB } as never).def;

function guardianBoard(auto: boolean, fighter: Partial<PcSetup> = {}): { r: Runner; setup: EncounterSetup } {
  const combatants: Array<PcSetup | MonsterSetup> = [
    pc('guardian', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 1, level: 30, controller: 'player:u1', surges: 3, surgeValue: 40, powers: [neverAgain()] }),
    pc('fighter', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 0, level: 30, controller: 'player:u2', maxHp: 40, hp: 1, surgeValue: 10, surges: 4, ...fighter } as Partial<PcSetup>),
    monster('titan', { pos: { x: 5, y: 2, elev: 0 }, initiativeBonus: 30, powers: [monsterAttack('Smash', 60, 'ac', '100', { basic: 'melee' })] }),
  ];
  const setup = {
    seed: 1105, battlefield: arena(14, 14), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: auto },
  } as EncounterSetup;
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}
const smash = (r: Runner) => { r.d20(15); return r.do({ type: 'Attack', actorId: 'titan', powerId: r.at('titan').powers[0].def.id, targetIds: ['fighter'] }); };

describe('O-LEADERS — Never Again: the second surge is the seat\'s; failed death saves are cleared', () => {
  it('a seat that can be asked: the death is stopped with one surge, then the window offers the second — taken, the fighter stands at 20 (replays)', () => {
    const b = guardianBoard(false);
    smash(b.r);
    assert.equal(b.r.at('fighter').status.dead, false);
    assert.equal(b.r.at('fighter').hp, 10);
    const d = b.r.state.pendingDecisions.find(x => x.kind === 'chooseEffect' && x.forId === 'guardian') as unknown as { id: string; options: Array<{ label: string }> };
    assert.ok(d, JSON.stringify(b.r.state.pendingDecisions.map(x => `${x.kind}:${x.forId}`)));
    assert.match(d.options[1].label, /second healing surge: fighter regains 10/);
    b.r.do({ type: 'ChooseEffect', actorId: 'guardian', decisionId: d.id, option: '1' });
    assert.equal(b.r.at('fighter').hp, 20, 'two surge values');
    assert.equal(b.r.at('guardian').surges, 1, 'two surges spent');
    assert.equal(b.r.at('guardian').hp, b.r.at('guardian').maxHp, 'the guardian regains nothing');
    const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
    assert.deepEqual(rep.state, b.r.state);
  });
  it('the seat keeps one: one surge, 10 hit points; an automatic seat keeps one without a window', () => {
    const b = guardianBoard(false);
    smash(b.r);
    const d = b.r.state.pendingDecisions.find(x => x.kind === 'chooseEffect')!;
    b.r.do({ type: 'ChooseEffect', actorId: 'guardian', decisionId: d.id, option: '0' });
    assert.equal(b.r.at('fighter').hp, 10);
    assert.equal(b.r.at('guardian').surges, 2);
    const a = guardianBoard(true);
    smash(a.r);
    assert.equal(a.r.state.pendingDecisions.filter(x => x.kind === 'chooseEffect').length, 0);
    assert.equal(a.r.at('fighter').hp, 10);
    assert.equal(a.r.at('guardian').surges, 2);
  });
  it('a dying fighter with two failed death saves fails the third: Never Again stops the death and the failures are cleared', () => {
    const b = guardianBoard(true, { hp: -5 });
    const f = b.r.at('fighter');
    f.status.dying = true;
    f.status.deathFailures = 2;
    b.r.untilTurn('fighter');
    // The fighter's death save at the start... is rolled at the END of its turn (RC): roll a 2.
    b.r.d20(2);
    const ev = b.r.endTurn();
    assert.ok(evs(ev, 'DeathSave').some(d => d.result === 'fail'), JSON.stringify(evs(ev, 'DeathSave')));
    assert.equal(evs(ev, 'Died').length, 0);
    assert.equal(b.r.at('fighter').status.dead, false);
    assert.equal(b.r.at('fighter').status.deathFailures, 0);
    assert.ok(evs(ev, 'Note').some(n => /failed death saving throws are cleared/.test(n.text)));
  });
});

// ── Strength in Numbers stacks ─────────────────────────────────────────────────────────────────────────────────────

describe('O-LEADERS — Strength in Numbers stacks with another aura\'s save bonus (untyped, a different named element)', () => {
  const SIN = 'You and any ally adjacent to you gain a bonus to saving throws equal to the number of allies adjacent to you.';
  const sin = (): AuraDef[] => compileFeature({ id: 'sin', name: 'Strength in Numbers', kind: 'pathFeature', text: SIN, level: 11 } as never, { level: 11, abilities: AB, className: 'paladin' } as never).auras;
  const other: AuraDef = { id: 'banner', label: 'Banner', radius: 2, effects: { filter: 'ally', saveBonus: 2 }, occupancyKind: 'standing', text: 'allies within 2 gain a +2 bonus to saving throws' };
  const state = (gateAuras: AuraDef[], cleric: AuraDef[], second: AuraDef[] = []) => createEncounter({ seed: 1, battlefield: arena(12, 12), objects: [], options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: true }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
    combatants: [
      pc('gate', { pos: { x: 5, y: 5, elev: 0 }, auras: gateAuras }),
      pc('left', { pos: { x: 4, y: 5, elev: 0 }, auras: second }),
      pc('right', { pos: { x: 6, y: 6, elev: 0 }, auras: cleric }),
      monster('orc', { pos: { x: 10, y: 10, elev: 0 } }),
    ] } as EncounterSetup);
  it('two allies beside the gatekeeper (+2) inside a +2 banner aura: +4, not 2', () => {
    const s = state(sin(), [other]);
    const ctx = new Ctx(s, (() => 1) as never, 0);
    assert.equal(zoneSaveBonusFor(ctx, s.combatants.gate), 4);
    assert.equal(zoneSaveBonusFor(ctx, s.combatants.left), 4);
  });
  it('two gatekeepers side by side: the same named element — the higher count, never the sum', () => {
    const s = state(sin(), [], sin());
    const ctx = new Ctx(s, (() => 1) as never, 0);
    // gate has left + right adjacent (2); left has gate adjacent (1): gate's own +2, not 2 + 1.
    assert.equal(zoneSaveBonusFor(ctx, s.combatants.gate), 2);
  });
});
