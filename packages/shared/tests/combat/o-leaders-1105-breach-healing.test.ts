/**
 * 0.8.351 — O-LEADERS item 2 (the D-LEADERS leftovers): Elemental Breach and Breaching Action's damage type; Shared Healing
 * with another willing ally paying.
 *
 * PRINTED TEXT (prod compendium, read 2026-11-05)
 *   Elemental Breach (warden class feature, Dragon 383, 17962cea-21a4-44d6-8fa4-43e3ceffd131): "After each of your extended
 *     rests, choose a damage type from the following: acid, cold, fire, lightning, or thunder. The choice remains until you
 *     take your next extended rest, at which point you can choose the same damage type or replace it with another. Whenever
 *     you take damage of the type you chose or you score a critical hit using a warden attack power, each enemy marked by
 *     you takes damage of the chosen type equal to your Constitution modifier."
 *   Breaching Action (25364b0c-e2d4-4166-a305-0afcf761020c): "When you spend an action point to make an attack and this
 *     attack hits, each enemy you have marked takes damage equal to your Constitution modifier of a type matching the type
 *     you chose for your Elemental Breach class feature."
 *   Shared Healing (feat, Divine Power, d41724a5-3d96-4db4-970b-08192f5bd2ab): "When you use a power that allows an ally to
 *     spend a healing surge, you can instead have that ally regain hit points as if he or she had spent a healing surge, and
 *     you or another willing ally within 5 squares of you spends the healing surge instead."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-leaders-1105-breach-healing.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup, PowerDef } from '../../src/combat/types.js';
import { arena, evs, mba, monster, monsterAttack, pc, power, runner, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 16, con: 16, dex: 10, int: 16, wis: 14, cha: 16 };
const feature = (name: string, text: string, kind = 'classFeature') => compileFeature({ id: name, name, kind, text, level: 11 } as never, { level: 11, abilities: AB, className: 'warden' } as never);
const BREACH = 'After each of your extended rests, choose a damage type from the following: acid, cold, fire, lightning, or thunder. The choice remains until you take your next extended rest, at which point you can choose the same damage type or replace it with another. Whenever you take damage of the type you chose or you score a critical hit using a warden attack power, each enemy marked by you takes damage of the chosen type equal to your Constitution modifier.';
const BREACHING = 'When you spend an action point to make an attack and this attack hits, each enemy you have marked takes damage equal to your Constitution modifier of a type matching the type you chose for your Elemental Breach class feature.';
const SHARED = 'When you use a power that allows an ally to spend a healing surge, you can instead have that ally regain hit points as if he or she had spent a healing surge, and you or another willing ally within 5 squares of you spends the healing surge instead.';

function board(combatants: Array<PcSetup | MonsterSetup>, autoPlayerReactions = true): { r: Runner; setup: EncounterSetup } {
  const setup = {
    seed: 1105, battlefield: arena(14, 14), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions },
  } as EncounterSetup;
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}
function replayOk(b: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
  assert.deepEqual(rep.state, b.r.state);
}
const tough = { maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } };
const challenge = (): PowerDef => power({ id: 'challenge', name: 'Challenge', action: 'minor', area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'enemy' }, effect: [{ kind: 'mark', duration: 'encounter', who: 'target' }] });

describe('O-LEADERS — Elemental Breach: the type is chosen when the fight begins; taking that damage or a warden crit hits the marked enemies', () => {
  it('compiles to three triggers: the start-of-encounter choice, the damage-of-that-type answer, the warden crit answer', () => {
    const c = feature('Elemental Breach', BREACH);
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.deepEqual(c.triggers.map(t => t.when), ['startOfEncounter', 'takesDamage', 'crit']);
    assert.deepEqual(c.triggers[1].filter, { damageTypeChoice: 'elementalBreach' });
    assert.deepEqual(c.triggers[2].filter, { powerClass: ['warden'] });
    const choose = c.triggers[0].then.effects![0] as { kind: string; options: Array<{ label: string }> };
    assert.deepEqual(choose.options.map(o => o.label), ['acid', 'cold', 'fire', 'lightning', 'thunder']);
  });

  const field = (auto: boolean) => board([
    pc('warden', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, level: 11, abilities: AB, controller: 'player:u1', className: 'warden', triggers: feature('Elemental Breach', BREACH).triggers, powers: [challenge()] }),
    monster('marked', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, ...tough }),
    monster('burner', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 1, ...tough, powers: [monsterAttack('Acid Spit', 30, 'ac', '5', { id: 'spit', keywords: ['acid'] }), monsterAttack('Fire Spit', 30, 'ac', '5', { id: 'flame', keywords: ['fire'] })] }),
  ], auto);

  it('an automatic seat takes acid (said in the log); acid damage on the warden deals Con 3 acid to the enemy he marked, fire damage does not', () => {
    const b = field(true);
    assert.equal(b.r.at('warden').featureChoices?.elementalBreach, 'acid');
    b.r.do({ type: 'Attack', actorId: 'warden', powerId: 'challenge', targetIds: ['marked'] });
    b.r.untilTurn('burner');
    const before = b.r.at('marked').hp;
    b.r.d20(15);
    const ev = b.r.do({ type: 'Attack', actorId: 'burner', powerId: 'flame', targetIds: ['warden'] });
    assert.equal(b.r.at('marked').hp, before, 'fire is not the chosen type');
    assert.ok(!evs(ev, 'DamageApplied').some(d => d.targetId === 'marked'));
    b.r.endTurn();
    b.r.untilTurn('burner');
    b.r.d20(15);
    const ev2 = b.r.do({ type: 'Attack', actorId: 'burner', powerId: 'spit', targetIds: ['warden'] });
    const breach = evs(ev2, 'DamageApplied').find(d => d.targetId === 'marked');
    assert.ok(breach, JSON.stringify(evs(ev2, 'DamageApplied')));
    assert.equal(breach!.amount, 3);
    assert.deepEqual(breach!.damageType, ['acid']);
    replayOk(b);
  });

  it("a seat that can be asked picks the type in a window when the fight begins", () => {
    const b = field(false);
    const d = b.r.state.pendingDecisions.find(x => x.kind === 'chooseEffect' && x.forId === 'warden') as unknown as { id: string; options: Array<{ key: string; label: string }> };
    assert.ok(d, JSON.stringify(b.r.state.pendingDecisions.map(x => x.kind)));
    assert.deepEqual(d.options.map(o => o.label), ['acid', 'cold', 'fire', 'lightning', 'thunder']);
    b.r.do({ type: 'ChooseEffect', actorId: 'warden', decisionId: d.id, option: '2' });
    assert.equal(b.r.at('warden').featureChoices?.elementalBreach, 'fire');
  });
});

describe("O-LEADERS — Breaching Action deals the Elemental Breach type", () => {
  it('the marked orc takes the warden\'s Con modifier as FIRE damage when the action-point attack hits (Elemental Breach set to fire)', () => {
    const triggers = [...feature('Elemental Breach', BREACH).triggers, ...feature('Breaching Action', BREACHING, 'pathFeature').triggers];
    const b = board([
      pc('warden', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, level: 11, abilities: AB, controller: 'player:u1', className: 'warden', triggers, powers: [challenge(), mba(14, '1d8+4', { id: 'warden-mba' })] }),
      monster('orcHit', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, ...tough }),
      monster('orcMarked', { pos: { x: 7, y: 7, elev: 0 }, initiativeBonus: 0, ...tough }),
    ], false);
    const d = b.r.state.pendingDecisions.find(x => x.kind === 'chooseEffect')!;
    b.r.do({ type: 'ChooseEffect', actorId: 'warden', decisionId: d.id, option: '2' });
    b.r.do({ type: 'Attack', actorId: 'warden', powerId: 'challenge', targetIds: ['orcMarked'] });
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'warden', powerId: 'warden-mba', targetIds: ['orcHit'] });
    b.r.do({ type: 'SpendActionPoint', actorId: 'warden' });
    b.r.d20(15);
    const ev = b.r.do({ type: 'Attack', actorId: 'warden', powerId: 'warden-mba', targetIds: ['orcHit'] });
    const breach = evs(ev, 'DamageApplied').filter(x => x.targetId === 'orcMarked');
    assert.equal(breach.length, 1, JSON.stringify(evs(ev, 'DamageApplied')));
    assert.deepEqual(breach[0].damageType, ['fire']);
    assert.equal(breach[0].amount, 3);
  });
  it('with no choice made (no Elemental Breach on the sheet) the damage stays untyped, and the log says so', () => {
    const b = board([
      pc('warden', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, level: 11, abilities: AB, triggers: feature('Breaching Action', BREACHING, 'pathFeature').triggers, powers: [challenge(), mba(14, '1d8+4', { id: 'warden-mba' })] }),
      monster('orcHit', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, ...tough }),
      monster('orcMarked', { pos: { x: 7, y: 7, elev: 0 }, initiativeBonus: 0, ...tough }),
    ]);
    b.r.do({ type: 'Attack', actorId: 'warden', powerId: 'challenge', targetIds: ['orcMarked'] });
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'warden', powerId: 'warden-mba', targetIds: ['orcHit'] });
    b.r.do({ type: 'SpendActionPoint', actorId: 'warden' });
    b.r.d20(15);
    const ev = b.r.do({ type: 'Attack', actorId: 'warden', powerId: 'warden-mba', targetIds: ['orcHit'] });
    const breach = evs(ev, 'DamageApplied').find(x => x.targetId === 'orcMarked');
    assert.deepEqual(breach?.damageType, []);
    assert.ok(evs(ev, 'Note').some(n => /no elementalBreach damage type was chosen/.test((n as { text: string }).text)), 'said in the log');
    replayOk(b);
  });
});

describe('O-LEADERS — Shared Healing: you or another willing ally within 5 squares pays the surge', () => {
  const word = (): PowerDef => power({ id: 'word', name: 'Inspiring Word', action: 'minor', kind: 'utility', usage: { kind: 'encounter', uses: 2 }, keywords: ['healing', 'martial'],
    area: { kind: 'closeBurst', size: 5 }, targets: { count: 'one', filter: 'allyOrSelf' }, effect: [{ kind: 'heal', surge: true, dice: '1d6', who: 'target' }] });
  const party = () => board([
    pc('lord', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, controller: 'player:u1', surges: 8, powers: [word()], triggers: feature('Shared Healing', SHARED, 'feat').triggers }),
    pc('fighter', { pos: { x: 4, y: 2, elev: 0 }, initiativeBonus: 1, controller: 'player:u2', surges: 5, surgeValue: 7, hp: 10 }),
    pc('cleric', { pos: { x: 3, y: 4, elev: 0 }, initiativeBonus: 2, controller: 'player:u3', surges: 9 }),
    monster('orc', { pos: { x: 12, y: 12, elev: 0 }, initiativeBonus: 0 }),
  ], false);
  const offer = (b: { r: Runner }) => {
    b.r.die(6, 2);
    b.r.do({ type: 'Attack', actorId: 'lord', powerId: 'word', targetIds: ['fighter'] });
    const o = b.r.state.pendingDecisions.find(d => d.forId === 'lord' && d.kind === 'reaction') as unknown as { id: string; options: Array<{ powerId: string }> };
    assert.ok(o, JSON.stringify(b.r.state.pendingDecisions.map(d => `${d.kind}:${d.forId}`)));
    b.r.do({ type: 'React', actorId: 'lord', decisionId: o.id, powerId: o.options[0].powerId } as never);
    const pick = b.r.state.pendingDecisions.find(d => d.kind === 'chooseTarget' && d.forId === 'lord') as unknown as { id: string; candidates: string[] };
    assert.ok(pick, JSON.stringify(b.r.state.pendingDecisions.map(d => `${d.kind}:${d.forId}`)));
    return pick;
  };
  it('the warlord picks the cleric; the cleric\'s own seat is asked and agrees: the cleric is one surge down, the fighter keeps his', () => {
    const b = party();
    const pick = offer(b);
    assert.ok(pick.candidates.includes('lord') && pick.candidates.includes('cleric'), pick.candidates.join(','));
    b.r.do({ type: 'ChooseTarget', actorId: 'lord', decisionId: pick.id, targetId: 'cleric' });
    const consent = b.r.state.pendingDecisions.find(d => d.kind === 'chooseEffect') as unknown as { id: string; forId: string; options: Array<{ label: string }> };
    assert.equal(consent?.forId, 'cleric', 'the paying ally is asked at its own seat');
    b.r.do({ type: 'ChooseEffect', actorId: 'cleric', decisionId: consent.id, option: '0' });
    assert.equal(b.r.at('fighter').hp, 10 + 7 + 2);
    assert.equal(b.r.at('fighter').surges, 5);
    assert.equal(b.r.at('cleric').surges, 8);
    assert.equal(b.r.at('lord').surges, 8);
    replayOk(b);
  });
  it('the cleric declines: nobody pays for the fighter, who keeps the surge he spent spent', () => {
    const b = party();
    const pick = offer(b);
    b.r.do({ type: 'ChooseTarget', actorId: 'lord', decisionId: pick.id, targetId: 'cleric' });
    const consent = b.r.state.pendingDecisions.find(d => d.kind === 'chooseEffect')!;
    b.r.do({ type: 'ChooseEffect', actorId: 'cleric', decisionId: consent.id, option: '1' });
    assert.equal(b.r.at('fighter').surges, 4);
    assert.equal(b.r.at('cleric').surges, 9);
    assert.equal(b.r.at('lord').surges, 8);
  });
  it('the warlord picks himself: no second window (his seat already said yes); he is one surge down', () => {
    const b = party();
    const pick = offer(b);
    b.r.do({ type: 'ChooseTarget', actorId: 'lord', decisionId: pick.id, targetId: 'lord' });
    assert.equal(b.r.state.pendingDecisions.filter(d => d.kind === 'chooseEffect').length, 0);
    assert.equal(b.r.at('lord').surges, 7);
    assert.equal(b.r.at('fighter').surges, 5);
  });
});
