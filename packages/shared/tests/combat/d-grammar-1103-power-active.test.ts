/**
 * 0.8.348 — lane D-GRAMMAR item 10: "The power X must be active in order to use this power" fails CLOSED for a parent that
 * has not been used.
 *
 * Prod ID_FMP_POWER_13336 (Echoing Boom, Daily, Standard, Area burst 1 within 10): Effect "Until the end of your next turn,
 * you can use the Echoing Boom Attack power."  Prod ID_FMP_POWER_13337 (Echoing Boom Attack, Daily, Immediate Reaction,
 * Ranged 10): Requirement "The power Echoing Boom must be active in order to use this power."
 *
 * The parent enters no stance and places no zone or conjuration, so `self.powerActive` answered 'manual' (the seat's call)
 * and the child was offered before the parent had ever been used. A single-use encounter or daily parent still unspent has
 * not been used: not active. Once spent, its window is not something the engine can see — still the seat's call.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/d-grammar-1103-power-active.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, monster, pc, runner } from './harness.js';
import { evalPredicate } from '../../src/combat/modifiers.js';
import { compileCard } from './d-grammar-1103-kit.js';

const BOOM = compileCard({
  id: 'ID_FMP_POWER_13336', name: 'Echoing Boom', usage: 'Daily', action: 'Standard action', attackType: 'Area burst 1 within 10 squares', keywords: 'Implement, Psionic, Thunder',
  'Primary Target': 'Each creature in burst', 'Primary Attack': 'Intelligence vs. Fortitude', Hit: '2d8 + Intelligence modifier thunder damage.', Miss: 'Half damage.',
  Effect: 'Until the end of your next turn, you can use the Echoing Boom Attack power.', 'Sustain Minor': 'The effect persists.',
}).def;
const BOOM_ATTACK = compileCard({
  id: 'ID_FMP_POWER_13337', name: 'Echoing Boom Attack', usage: 'Daily', action: 'Immediate Reaction', attackType: 'Ranged 10', keywords: 'Implement, Psionic, Thunder',
  Trigger: 'An enemy within 10 squares of you is hit by an attack', 'Secondary Target': 'The triggering enemy',
  Effect: 'The secondary target takes 5 thunder damage, and you slide the secondary target 1 square.',
  Requirement: 'The power Echoing Boom must be active in order to use this power.',
}).def;

describe('D-GRAMMAR #10 — a parent that has not been used is not active', () => {
  it('the child carries the self.powerActive requirement', () => {
    assert.equal(BOOM_ATTACK.requires?.kind, 'self.powerActive');
  });

  // 0.8.351 (O-GRAMMAR-B item 3): the contract moved by design. Echoing Boom's window ("Until the end of your next turn,
  // you can use the Echoing Boom Attack power") is kept on the user now, so a spent parent with no window open is closed
  // too ("its window has closed"), not the seat's call. o-grammar-b-1105-windows.test.ts covers the open window.
  it('before Echoing Boom is used the requirement is false (closed); once it is spent with no window open, closed too', () => {
    const r = runner(encounter({ combatants: [
      pc('hero', { pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 30, powers: [BOOM, BOOM_ATTACK], level: 11 }),
      monster('orc', { pos: { x: 6, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 200 }),
    ] }));
    r.start();
    const judge = () => evalPredicate(BOOM_ATTACK.requires!, { state: r.state, attacker: r.at('hero'), target: null } as never);
    const before = judge();
    assert.equal(before.applies, false);
    assert.match(before.reason, /has not been used/);
    r.at('hero').powers.find(p => p.def.id === BOOM.id)!.expended = true;
    const after = judge();
    assert.equal(after.applies, false);
    assert.match(after.reason, /window has closed/);
  });
});
