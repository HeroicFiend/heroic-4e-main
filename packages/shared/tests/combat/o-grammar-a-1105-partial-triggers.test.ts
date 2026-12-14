/**
 * 0.8.351 — lane O-GRAMMAR-A item 3: a trigger whose body was read only in part no longer spends its use by itself.
 *
 * Prod text (heroic4e.com/api/entries/<id>, read Nov 5):
 * - ID_FMP_POWER_1162 No Surrender (Fighter Utility 22, Daily, No Action): Trigger "You drop to 0 hit points or fewer"; Effect "You
 *   regain enough hit points to bring you to half your maximum hit points. However, you take a –2 penalty to attack rolls until
 *   the end of the encounter." — 0.8.348 applied the −2, spent the daily and said the heal by hand. The heal is read now: the
 *   body is whole and the card fires.
 * - ID_FMP_POWER_7412 Laugh it Off (Barbarian Utility 6, Encounter, Immediate Interrupt): Trigger "You are hit by an enemy's
 *   attack."; Effect "Reduce the triggering attack's damage by an amount equal to your Constitution modifier. You gain a +2 power
 *   bonus to your next attack roll and damage roll against the triggering enemy made before the end of your next turn." — the
 *   reduction is read, the +2 is not. In play the seat is offered it and chooses; the autopilot takes it, the rest said.
 * - The generic shape — a card nobody is ever asked about (no action, not an offer) that would spend a use — is held: said,
 *   not fired, its use kept. No printed card is in that shape once No Surrender reads whole (corpus:
 *   scripts/qa-tmp/o-grammar-a-partial-triggers.mjs), so the row uses Laugh it Off's compiled card as a no-action one.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-a-1105-partial-triggers.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, mba, monster, pc, runner, monsterAttack, type Runner } from './harness.js';
import type { EncounterSetup, PowerDef } from '../../src/combat/index.js';
import { createEncounter } from '../../src/combat/setup.js';
import { replayEvents } from '../../src/combat/replay.js';
import { compileCard } from './d-grammar-1103-kit.js';
import { partialTriggerNotes } from '../../src/combat/oGrammarA.js';

const NO_SURRENDER = compileCard({
  id: 'ID_FMP_POWER_1162', name: 'No Surrender', usage: 'Daily', action: 'No Action', attackType: 'Personal', keywords: 'Healing, Martial',
  Trigger: 'You drop to 0 hit points or fewer',
  Effect: 'You regain enough hit points to bring you to half your maximum hit points. However, you take a –2 penalty to attack rolls until the end of the encounter.',
});
const LAUGH = compileCard({
  id: 'ID_FMP_POWER_7412', name: 'Laugh it Off', usage: 'Encounter', action: 'Immediate Interrupt', attackType: 'Personal', keywords: 'Primal',
  Trigger: "You are hit by an enemy's attack.",
  Effect: "Reduce the triggering attack's damage by an amount equal to your Constitution modifier. You gain a +2 power bonus to your next attack roll and damage roll against the triggering enemy made before the end of your next turn.",
});

function board(p: PowerDef, auto: boolean): { r: Runner; setup: EncounterSetup } {
  const setup: EncounterSetup = {
    seed: 11, battlefield: arena(12, 12), objects: [],
    options: { mode: 'delve', exploration: false, autoPlayerReactions: auto, autoRolls: { initiative: false, deathSaves: true } },
    combatants: [
      pc('hero', { initiativeBonus: 0, pos: { x: 3, y: 3, elev: 0 }, maxHp: 40, powers: [mba(3, '1d8', { id: 'mba-h' }), { ...p, notAutomated: p.notAutomated }] }),
      monster('orc', { initiativeBonus: 30, maxHp: 80, pos: { x: 4, y: 3, elev: 0 }, powers: [monsterAttack('Club', 30, 'ac' as never, '1d6+50', { id: 'club' })] }),
      monster('gob', { initiativeBonus: 1, maxHp: 30, pos: { x: 10, y: 10, elev: 0 } }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}
const notes = (r: Runner) => r.log.flatMap(e => e.body.type === 'NotAutomated' ? [e.body.text] : []);
const spent = (r: Runner, id: string) => r.at('hero').powers.find(x => x.def.id === id)!.expended;

describe('O-GRAMMAR-A #3 — a partly read trigger does not spend its use by itself', () => {
  it('No Surrender reads whole now (the heal up to the bloodied value, then the −2); nothing noted', () => {
    assert.deepEqual(NO_SURRENDER.notAutomated, []);
    const kinds = (NO_SURRENDER.def.trigger?.then.effects ?? []).map(e => e.kind);
    assert.ok(kinds.includes('heal') && kinds.includes('attackPenalty'), JSON.stringify(kinds));
    assert.deepEqual(partialTriggerNotes(NO_SURRENDER.def), []);
  });

  it('No Surrender in play: dropped by the orc, the fighter stands at her bloodied value with the −2; replay matches', () => {
    const { r, setup } = board(NO_SURRENDER.def, true);
    if (r.turn() !== 'orc') r.untilTurn('orc');
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'orc', powerId: 'club', targetIds: ['hero'] });
    assert.equal(r.at('hero').hp, r.at('hero').bloodiedValue, `hp ${r.at('hero').hp}`);
    assert.ok(r.at('hero').conditions.some(c => c.kind === 'attackPenalty'));
    assert.equal(spent(r, NO_SURRENDER.def.id), true);
    const rep = replayEvents(setup, r.log, r.state.rngLog);
    assert.deepEqual(rep.state, r.state);
  });

  it('a partly read card nobody is asked about (no action, no offer): said, not fired, its use kept', () => {
    assert.ok(partialTriggerNotes(LAUGH.def).length > 0, JSON.stringify(LAUGH.notAutomated));
    const silent = { ...LAUGH.def, trigger: { ...LAUGH.def.trigger!, actionCost: 'none' as const, offer: undefined } } as PowerDef;
    const { r } = board(silent, false);
    if (r.turn() !== 'orc') r.untilTurn('orc');
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'orc', powerId: 'club', targetIds: ['hero'] });
    assert.equal(spent(r, LAUGH.def.id), false, 'the use is kept');
    assert.ok(!r.log.some(e => e.body.type === 'TriggerFired' && (e.body as { label?: string }).label === 'Laugh it Off'));
    assert.ok(notes(r).some(t => /^Laugh it Off: its trigger happened .*only part of its effect.*the use is not spent/.test(t)), JSON.stringify(notes(r)));
  });

  it('Laugh it Off with automatic reactions: the autopilot takes it and the rest is said', () => {
    const { r } = board(LAUGH.def, true);
    if (r.turn() !== 'orc') r.untilTurn('orc');
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'orc', powerId: 'club', targetIds: ['hero'] });
    assert.equal(spent(r, LAUGH.def.id), true);
    assert.ok(notes(r).some(t => /^Laugh it Off: by hand — /.test(t)), JSON.stringify(notes(r)));
  });

  it('Laugh it Off with a seat to ask: the window opens (the player chooses to spend it on the part the engine does)', () => {
    const { r } = board(LAUGH.def, false);
    if (r.turn() !== 'orc') r.untilTurn('orc');
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'orc', powerId: 'club', targetIds: ['hero'] });
    const win = r.state.pendingDecisions.find(d => d.forId === 'hero');
    assert.ok(win, 'a reaction window for the seat');
    assert.equal(spent(r, LAUGH.def.id), false);
  });
});
