/**
 * 0.8.351 — lane O-GRAMMAR-C item 2: a partly read trigger's OFFER says which part is by hand before it is taken.
 *
 * Prod text (heroic4e.com/api/entries/ID_FMP_POWER_7412, read Nov 5) — Laugh it Off (Barbarian Utility 6, Encounter, Immediate
 * Interrupt): Trigger "You are hit by an enemy's attack."; Effect "Reduce the triggering attack's damage by an amount equal to your
 * Constitution modifier. You gain a +2 power bonus to your next attack roll and damage roll against the triggering enemy made
 * before the end of your next turn." — the reduction is read, the +2 is not. O-GRAMMAR-A said the rest only once the seat had
 * taken the card (and spent it); the window option now carries the noted clauses (`WindowOption.byHand`).
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-c-1105-offer-by-hand.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, mba, monster, pc, runner, monsterAttack, type Runner } from './harness.js';
import type { EncounterSetup, PowerDef } from '../../src/combat/index.js';
import { createEncounter } from '../../src/combat/setup.js';
import { compileCard } from './d-grammar-1103-kit.js';
import { partialTriggerNotes } from '../../src/combat/oGrammarA.js';

const LAUGH = compileCard({
  id: 'ID_FMP_POWER_7412', name: 'Laugh it Off', usage: 'Encounter', action: 'Immediate Interrupt', attackType: 'Personal', keywords: 'Primal',
  Trigger: "You are hit by an enemy's attack.",
  Effect: "Reduce the triggering attack's damage by an amount equal to your Constitution modifier. You gain a +2 power bonus to your next attack roll and damage roll against the triggering enemy made before the end of your next turn.",
});
// A card that reads whole: nothing by hand on its offer.
const WHOLE = compileCard({
  id: 'ID_TEST_WHOLE_INTERRUPT', name: 'Iron Shrug', usage: 'Encounter', action: 'Immediate Interrupt', attackType: 'Personal', keywords: 'Martial',
  Trigger: "You are hit by an enemy's attack.",
  Effect: "Reduce the triggering attack's damage by an amount equal to your Constitution modifier.",
});

function board(p: PowerDef): Runner {
  const setup: EncounterSetup = {
    seed: 11, battlefield: arena(12, 12), objects: [],
    options: { mode: 'delve', exploration: false, autoPlayerReactions: false, autoRolls: { initiative: false, deathSaves: true } },
    combatants: [
      pc('hero', { initiativeBonus: 0, pos: { x: 3, y: 3, elev: 0 }, maxHp: 40, powers: [mba(3, '1d8', { id: 'mba-h' }), p] }),
      monster('orc', { initiativeBonus: 30, maxHp: 80, pos: { x: 4, y: 3, elev: 0 }, controller: 'host', powers: [monsterAttack('Club', 30, 'ac' as never, '1d6+5', { id: 'club' })] }),
    ],
  };
  const r = runner(createEncounter(structuredClone(setup)));
  r.start();
  if (r.turn() !== 'orc') r.untilTurn('orc');
  r.d20(19);
  r.do({ type: 'UsePower', actorId: 'orc', powerId: 'club', targetIds: ['hero'] });
  return r;
}

describe('O-GRAMMAR-C #2 — the offer says what stays by hand', () => {
  it('Laugh it Off: the window option lists the +2 clause before the seat takes it; nothing is spent', () => {
    const want = partialTriggerNotes(LAUGH.def);
    assert.ok(want.length > 0 && want.some(n => /\+2 power bonus/.test(n)), JSON.stringify(want));
    const r = board(LAUGH.def);
    const win = r.state.pendingDecisions.find(d => d.forId === 'hero');
    assert.ok(win && 'options' in win, 'a window for the seat');
    const opt = (win as { options: Array<{ powerId: string; byHand?: string[] }> }).options.find(o => o.powerId === LAUGH.def.id);
    assert.deepEqual(opt?.byHand, want);
    assert.equal(r.at('hero').powers.find(x => x.def.id === LAUGH.def.id)!.expended, false);
    // The DecisionOpened event carries it too (a guest's tab reads the window from the event).
    const opened = r.log.map(e => e.body).find(b => b.type === 'DecisionOpened') as { decision: { options: Array<{ byHand?: string[] }> } } | undefined;
    assert.deepEqual(opened?.decision.options.find(o => o.byHand)?.byHand, want);
  });

  it('a card that reads whole carries nothing by hand', () => {
    assert.deepEqual(partialTriggerNotes(WHOLE.def), []);
    const r = board(WHOLE.def);
    const win = r.state.pendingDecisions.find(d => d.forId === 'hero') as { options: Array<{ powerId: string; byHand?: string[] }> } | undefined;
    assert.ok(win, 'a window for the seat');
    assert.equal(win!.options.find(o => o.powerId === WHOLE.def.id)?.byHand, undefined);
  });
});
