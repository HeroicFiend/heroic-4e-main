/**
 * Rules battery — a seat's chosen reaction knows who triggered it. A
 * reaction window resolves later with no payload; before 0.8.248 its
 * `target` riders aimed at nobody (Unbalancing Parry's combat advantage
 * landed on no one — 2026-09-02).
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, ev, evs, monster, pc, runner, type Runner } from './harness.js';

const pid = (r: Runner, id: string, i = 0): string => r.at(id).powers[i].def.id;

/** A hero whose (seat-decided) reaction grants combat advantage against the enemy that missed. */
function parryHero(): Runner {
  return runner(encounter({ combatants: [
    monster('orc', { pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 10 }),
    pc('hero', {
      pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 0, controller: 'player:u1',
      triggers: [{
        when: 'enemyMissesMe', who: 'enemy', actionCost: 'immediateReaction',
        label: 'Parry', interruptEffect: 'none',
        then: { effects: [{ kind: 'grantCA', duration: 'eont', who: 'target', to: 'attacker' }] },
      }],
    }),
  ], options: { autoPlayerReactions: false } }));
}

describe('A chosen reaction aims at the creature that triggered it (0.8.248)', () => {
  it('the reaction window carries the attacker, and the picked reaction grants CA against it', () => {
    // GIVEN — the orc misses the hero
    const r = parryHero();
    r.start();
    r.d20(1);
    const d = ev(r.do({ type: 'Attack', actorId: 'orc', powerId: pid(r, 'orc'), targetIds: ['hero'] }), 'DecisionOpened').decision;
    assert.equal(d.kind, 'reaction');
    if (d.kind !== 'reaction') return;
    assert.equal(d.otherId, 'orc', 'the window names the attacker');
    // WHEN — the seat picks the reaction
    const events = r.do({ type: 'React', actorId: 'hero', decisionId: d.id, powerId: 'Parry' });
    // THEN — the orc grants combat advantage to the hero
    assert.equal(evs(events, 'TriggerFired').length, 1);
    const ca = r.at('orc').conditions.find(c => c.kind === 'grantingAdvantage');
    assert.ok(ca, 'the orc is granting advantage');
    assert.equal(ca?.data?.toId, 'hero');
  });
});
