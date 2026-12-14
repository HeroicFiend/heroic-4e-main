/**
 * 0.8.348 — lane D-LEADERS: the action-point bodies the 0.8.331 lanes left wrong or noted.
 *
 * PRINTED TEXT (prod compendium, https://heroic4e.com/api/entries/<id>, read 2026-11-03)
 *   Torpid Action (Siphon 11, a8c5a6f4-1d53-4f32-9e5f-5a508cf47ae2): "When you spend an action point to make an attack and
 *     the attack hits, each enemy within 3 squares of you is slowed until the end of your next turn."
 *   Breaching Action (Breach Warden 11, 25364b0c-e2d4-4166-a305-0afcf761020c): "When you spend an action point to make an
 *     attack and this attack hits, each enemy you have marked takes damage equal to your Constitution modifier of a type
 *     matching the type you chose for your Elemental Breach class feature."
 *   Ghostwalker's Action (Ghostwalker 11, a7d8d9c6-1793-43ae-9c3d-c9e7b4e92365): "When you spend an action point to make an
 *     attack, any enemy granting combat advantage to you that is hit by that attack is weakened until the end of your next
 *     turn."
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-leaders-1103-action-point.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { compileFeature } from '../../src/combat/compileFeature.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import type { AbilityKey, EncounterSetup, MonsterSetup, PcSetup, TriggerDef } from '../../src/combat/types.js';
import { arena, evs, mba, monster, pc, power, runner, type EncounterEvent, type Runner } from './harness.js';

const AB: Record<AbilityKey, number> = { str: 18, con: 16, dex: 12, int: 10, wis: 12, cha: 10 };
const TORPID = 'When you spend an action point to make an attack and the attack hits, each enemy within 3 squares of you is slowed until the end of your next turn.';
const BREACHING = 'When you spend an action point to make an attack and this attack hits, each enemy you have marked takes damage equal to your Constitution modifier of a type matching the type you chose for your Elemental Breach class feature.';
const GHOSTWALKER = "When you spend an action point to make an attack, any enemy granting combat advantage to you that is hit by that attack is weakened until the end of your next turn.";

const feature = (name: string, text: string) => compileFeature({ id: name, name, kind: 'pathFeature', text, level: 11 } as never, { level: 11, abilities: AB, className: 'fighter' } as never);

function board(combatants: Array<PcSetup | MonsterSetup>, seed = 1103): { r: Runner; setup: EncounterSetup } {
  const setup = {
    seed, battlefield: arena(14, 14), combatants, objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
  } as EncounterSetup;
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}
function replayOk(b: { r: Runner; setup: EncounterSetup }): void {
  const rep = replayEvents(b.setup, b.r.log, b.r.state.rngLog);
  assert.deepEqual(rep.state, b.r.state);
}
const fired = (events: EncounterEvent[], label: string) => evs(events, 'TriggerFired').filter(t => t.label === label).length;
const stomp = () => power({ id: 'stomp', name: 'Stomp', area: { kind: 'closeBurst', size: 1 }, targets: { count: 'each', filter: 'enemy' }, attack: { vs: 'ref', bonus: 30, kind: 'close' }, hit: [{ kind: 'damage', damage: { flat: 1, type: [] } }] });
const tough = { maxHp: 200, defenses: { ac: 10, fort: 10, ref: 10, will: 10 } };

describe('D-LEADERS — Torpid Action: each enemy within 3 squares of the user is slowed, once per action-point attack', () => {
  it('compiles to the action point attack\'s hit, aimed at every enemy within 3 squares of the user, answered once per attack', () => {
    const c = feature('Torpid Action', TORPID);
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    const t = c.triggers[0];
    assert.equal(t.when, 'hit');
    assert.deepEqual(t.filter, { apAttack: true, oncePerAttack: true });
    assert.deepEqual(t.then.effects, [{ kind: 'condition', condition: 'slowed', duration: 'eont', who: 'eachEnemyWithin3' }]);
  });
  it('a burst action-point attack hitting two orcs slows all three orcs within 3 squares (the third untargeted), and never the user; the trigger fires once (replays)', () => {
    const b = board([
      pc('psion', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, level: 11, abilities: AB, triggers: feature('Torpid Action', TORPID).triggers, powers: [stomp(), mba(14, '1d8+4', { id: 'psion-mba' })] }),
      monster('orcA', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, ...tough }),
      monster('orcB', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, ...tough }),
      monster('orcC', { pos: { x: 8, y: 5, elev: 0 }, initiativeBonus: 0, ...tough }),
      monster('orcFar', { pos: { x: 11, y: 5, elev: 0 }, initiativeBonus: 0, ...tough }),
    ]);
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'psion', powerId: 'psion-mba', targetIds: ['orcA'] });
    b.r.do({ type: 'SpendActionPoint', actorId: 'psion' });
    b.r.d20(15, 15);
    const ev = b.r.do({ type: 'Attack', actorId: 'psion', powerId: 'stomp', targetIds: ['orcA', 'orcB'] });
    assert.equal(fired(ev, 'Torpid Action'), 1);
    for (const id of ['orcA', 'orcB', 'orcC']) assert.ok(b.r.at(id).conditions.some(c => c.kind === 'slowed'), `${id} slowed`);
    assert.ok(!b.r.at('orcFar').conditions.some(c => c.kind === 'slowed'), 'the orc 6 squares away is not');
    assert.ok(!b.r.at('psion').conditions.some(c => c.kind === 'slowed'), 'the user never slows himself');
    replayOk(b);
  });
  it('an attack the point did not buy slows nobody', () => {
    const b = board([
      pc('psion', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, level: 11, abilities: AB, triggers: feature('Torpid Action', TORPID).triggers, powers: [mba(14, '1d8+4', { id: 'psion-mba' })] }),
      monster('orcA', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, ...tough }),
    ]);
    b.r.d20(15);
    const ev = b.r.do({ type: 'Attack', actorId: 'psion', powerId: 'psion-mba', targetIds: ['orcA'] });
    assert.equal(fired(ev, 'Torpid Action'), 0);
    assert.ok(!b.r.at('orcA').conditions.some(c => c.kind === 'slowed'));
  });
});

describe('D-LEADERS — Breaching Action: each enemy the warden has marked takes his Constitution modifier', () => {
  // 0.8.351 (O-LEADERS): the breach TYPE is now applied — the damage carries Elemental Breach's choice (`typeFromChoice`).
  it('compiles to damage on each enemy marked by the user, once per action-point attack, of the Elemental Breach type', () => {
    const c = feature('Breaching Action', BREACHING);
    const t = c.triggers[0] as TriggerDef;
    assert.deepEqual(t.filter, { apAttack: true, oncePerAttack: true });
    assert.equal((t.then.effects![0] as { who?: string }).who, 'eachEnemyMarkedBySelf');
    assert.equal((t.then.effects![0] as { damage?: { typeFromChoice?: string } }).damage?.typeFromChoice, 'elementalBreach');
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
  });
  it('the marked orc (not the one hit) takes 3 damage once; the unmarked bystander takes none (replays)', () => {
    const challenge = power({ id: 'challenge', name: 'Challenge', action: 'minor', area: { kind: 'closeBurst', size: 3 }, targets: { count: 'one', filter: 'enemy' }, effect: [{ kind: 'mark', duration: 'eont', who: 'target' }] });
    const b = board([
      pc('warden', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, level: 11, abilities: AB, triggers: feature('Breaching Action', BREACHING).triggers, powers: [challenge, mba(14, '1d8+4', { id: 'warden-mba' })] }),
      monster('orcHit', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, ...tough }),
      monster('orcMarked', { pos: { x: 7, y: 7, elev: 0 }, initiativeBonus: 0, ...tough }),
      monster('orcBystander', { pos: { x: 4, y: 7, elev: 0 }, initiativeBonus: 0, ...tough }),
    ]);
    b.r.do({ type: 'Attack', actorId: 'warden', powerId: 'challenge', targetIds: ['orcMarked'] });
    assert.equal(b.r.at('orcMarked').marks.markedBy, 'warden');
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'warden', powerId: 'warden-mba', targetIds: ['orcHit'] });
    b.r.do({ type: 'SpendActionPoint', actorId: 'warden' });
    const hpMarked = b.r.at('orcMarked').hp;
    const hpBy = b.r.at('orcBystander').hp;
    b.r.d20(15);
    const ev = b.r.do({ type: 'Attack', actorId: 'warden', powerId: 'warden-mba', targetIds: ['orcHit'] });
    assert.equal(fired(ev, 'Breaching Action'), 1);
    assert.equal(b.r.at('orcMarked').hp, hpMarked - 3, 'Con 16 → 3');
    assert.equal(b.r.at('orcBystander').hp, hpBy);
    replayOk(b);
  });
});

describe("D-LEADERS — Ghostwalker's Action: only an enemy granting combat advantage is weakened", () => {
  it('the qualifier is the hit\'s combat advantage (`requiresCA`), not a note; the line is automated', () => {
    const c = feature("Ghostwalker's Action", GHOSTWALKER);
    assert.equal(c.verdict, 'automated', JSON.stringify(c.lines));
    assert.deepEqual(c.triggers[0].filter, { requiresCA: true, apAttack: true });
    assert.deepEqual(c.triggers[0].then.effects, [{ kind: 'condition', condition: 'weakened', duration: 'eont', who: 'target' }]);
  });
  it('a burst action-point attack hits a dazed orc (combat advantage) and an alert one: only the dazed orc is weakened (replays)', () => {
    const knock = power({ id: 'trip', name: 'Daze', action: 'minor', area: { kind: 'melee', reach: 1 }, targets: { count: 'one', filter: 'enemy' }, effect: [{ kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' }] });
    const b = board([
      pc('ghost', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 20, level: 11, abilities: AB, triggers: feature("Ghostwalker's Action", GHOSTWALKER).triggers, powers: [knock, stomp(), mba(14, '1d8+4', { id: 'ghost-mba' })] }),
      monster('orcDazed', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 0, ...tough }),
      monster('orcAlert', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, ...tough }),
    ]);
    b.r.do({ type: 'Attack', actorId: 'ghost', powerId: 'trip', targetIds: ['orcDazed'] });
    b.r.d20(15);
    b.r.do({ type: 'Attack', actorId: 'ghost', powerId: 'ghost-mba', targetIds: ['orcAlert'] });
    b.r.do({ type: 'SpendActionPoint', actorId: 'ghost' });
    b.r.d20(15, 15);
    b.r.do({ type: 'Attack', actorId: 'ghost', powerId: 'stomp', targetIds: ['orcDazed', 'orcAlert'] });
    assert.ok(b.r.at('orcDazed').conditions.some(c => c.kind === 'weakened'), 'the dazed orc granted combat advantage');
    assert.ok(!b.r.at('orcAlert').conditions.some(c => c.kind === 'weakened'), 'the alert orc did not');
    replayOk(b);
  });
});
