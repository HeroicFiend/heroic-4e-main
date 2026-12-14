import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { compileMonster } from '../../src/combat/compileMonster.js';
import type { TriggerDef } from '../../src/combat/types.js';
import type { Monster } from '../../src/monsterTypes.js';
import { arena, encounter, evs, monster, pc, rect, runner } from './harness.js';

// Crawling Claw, ID monster1922 / sheepy_monster_monster1922.
// Retained source hash: 16280cdf700d00a65ec583b59d6f09ca214e520d83ab69068a004ff95e6a813c.
const HAMPERING_TEXT = 'When a creature starts its turn adjacent to at least three claws, the creature is slowed until the start of its next turn.';
const AWAKE_REACTION: TriggerDef = {
  when: 'moved', who: 'any',
  then: { effects: [{ kind: 'condition', condition: 'slowed', duration: 'eont', who: 'target' }] },
  actionCost: 'none', auto: true, label: 'Awake movement ward',
};
const BOUNDED_REACTION: TriggerDef = {
  ...AWAKE_REACTION,
  filter: { range: 2 },
  label: 'Nearby movement ward',
};

function sourceMonster(): Monster {
  return {
    id: 'sheepy_monster_monster1922', name: 'Crawling Claw', level: 1, role: 'skirmisher', groupRole: 'minion',
    origin: 'natural', type: 'animate', size: 'tiny', keywords: ['undead'],
    abilities: { str: 3, con: 13, dex: 16, int: 3, wis: 10, cha: 6 },
    hp: 1, bloodiedValue: 0, ac: 15, fortitude: 12, reflex: 13, will: 10,
    speed: 8, speedModifiers: [], initiative: 5, actionPoints: 0, savingThrows: 0,
    resistances: [{ type: 'necrotic', value: 5 }], immunities: ['disease', 'poison'], vulnerabilities: [],
    perception: 0, senses: ['tremorsense 10'], languages: [], skills: { Stealth: 8 },
    equipment: [], alignment: 'unaligned', xp: 25, tags: [], createdBy: 'source', createdAt: 0, updatedAt: 0,
    powers: [], traits: [{ id: 'hampering-claws', name: 'Hampering Claws', description: HAMPERING_TEXT }],
  } as Monster;
}

function liveFixture(clawAlerted: boolean, triggers: TriggerDef[] = [AWAKE_REACTION], clawPos = { x: 28, y: 14, elev: 0 }) {
  return runner(encounter({
    battlefield: arena(34, 20, { rooms: [
      { id: 'hall', cells: rect(1, 10, 10, 16), status: 'alerted', members: [] },
      { id: 'side', cells: rect(25, 10, 32, 16), status: clawAlerted ? 'alerted' : 'held', members: [] },
    ] }),
    combatants: [
      pc('hero', { name: 'Release Test Dwarf', pos: { x: 5, y: 13, elev: 0 }, roomId: 'hall', initiativeBonus: 30 }),
      monster('bandit', { name: 'Bandit Archer', pos: { x: 2, y: 13, elev: 0 }, roomId: 'hall', initiativeBonus: 0, alerted: true }),
      monster('claw', {
        name: 'Crawling Claw', pos: clawPos, roomId: clawPos.x < 10 ? 'hall' : 'side', initiativeBonus: 5,
        alerted: clawAlerted, passives: { triggers },
      }),
    ],
    options: { exploration: true },
  }));
}

describe('pass63 — dormant encounter triggers', () => {
  it('the source compiler records counted adjacency as unsupported instead of creating a global turn trigger', () => {
    const compiled = compileMonster(sourceMonster());
    assert.equal(compiled.passives.triggers.some(t => t.label === 'Hampering Claws'), false);
    assert.equal(compiled.coverage.misses.some(m => m.power === 'Hampering Claws' && m.text.includes(HAMPERING_TEXT)), true);

    const r = liveFixture(true, compiled.passives.triggers);
    const started = r.start();
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'slowed'), false);
    assert.equal(evs(started, 'TriggerFired').some(e => e.ownerId === 'claw'), false);
  });

  it('a dormant held-room owner cannot answer another room\'s movement', () => {
    const r = liveFixture(false);
    const started = r.start();
    assert.equal(r.turn(), 'hero');
    assert.equal(r.at('claw').status.alerted, false);
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'slowed'), false);
    assert.equal(evs(started, 'TriggerFired').some(e => e.ownerId === 'claw'), false);
  });

  it('an alerted reaction-only owner outside initiative still fires a valid globally worded trigger', () => {
    const r = liveFixture(true);
    const claw = r.at('claw');
    claw.stationary = true;
    r.start();
    assert.equal(r.state.order.includes('claw'), false);

    const moved = r.do({ type: 'Move', actorId: 'hero', mode: 'walk', path: [{ x: 6, y: 13, elev: 0 }] });
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'slowed'), true);
    assert.equal(evs(moved, 'TriggerFired').some(e => e.ownerId === 'claw'), true);
  });

  it('an alerted bounded passive still applies when its ordinary range condition is met', () => {
    const r = liveFixture(true, [BOUNDED_REACTION], { x: 8, y: 13, elev: 0 });
    r.at('claw').stationary = true;
    r.start();

    const moved = r.do({ type: 'Move', actorId: 'hero', mode: 'walk', path: [{ x: 6, y: 13, elev: 0 }] });
    assert.equal(r.at('hero').conditions.some(c => c.kind === 'slowed'), true);
    assert.equal(evs(moved, 'TriggerFired').some(e => e.ownerId === 'claw'), true);
  });
});
