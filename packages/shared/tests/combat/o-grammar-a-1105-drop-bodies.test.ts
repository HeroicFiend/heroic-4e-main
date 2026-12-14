/**
 * 0.8.351 — lane O-GRAMMAR-A item 5: bodies of "when the target drops to 0 hit points" riders.
 *
 * Prod text (heroic4e.com/api/entries/<id>, read Nov 5):
 * - ID_FMP_POWER_12995 Bountiful Portent (Daily, Standard, Charisma vs. AC, Hit 4[W] + Cha): Effect "When the target drops to 0
 *   hit points, you and each ally within 5 squares of it regain hit points as if each of you had spent a healing surge." —
 *   noted whole (0.8.348: "the route is ready; the bodies are the gap").
 * - ID_FMP_POWER_4902 Death's Bounty (Daily, Standard, Wisdom vs. Fortitude): Effect "When the target drops to 0 hit points, a
 *   zone of greenery appears in a burst 2 centered on the target. The zone lasts until the end of the encounter. The zone is
 *   difficult terrain, and any creature that ends its turn there is immobilized until it escapes (the zone uses your defenses
 *   when the creature tries to escape)." — WRONG before: the zone was laid at once, on the use, on the card's range.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-a-1105-drop-bodies.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { encounter, mba, monster, pc, runner, type Runner } from './harness.js';
import type { Effect, PowerDef } from '../../src/combat/index.js';
import { compileCard } from './d-grammar-1103-kit.js';
import { replayEvents } from '../../src/combat/replay.js';

const PORTENT = compileCard({
  id: 'ID_FMP_POWER_12995', name: 'Bountiful Portent', usage: 'Daily', action: 'Standard action', attackType: 'Melee weapon', keywords: 'Arcane, Weapon',
  Target: 'One creature', Attack: 'Charisma vs. AC', Hit: '4[W] + Charisma modifier damage.', Miss: 'Half damage.',
  Effect: 'When the target drops to 0 hit points, you and each ally within 5 squares of it regain hit points as if each of you had spent a healing surge.',
});
const BOUNTY = compileCard({
  id: 'ID_FMP_POWER_4902', name: "Death's Bounty", usage: 'Daily', action: 'Standard action', attackType: 'Ranged 10', keywords: 'Cold, Implement, Necrotic, Primal, Zone',
  Target: 'One creature', Attack: 'Wisdom vs. Fortitude', Hit: '2d10 + Wisdom modifier cold and necrotic damage.', Miss: 'Half damage.',
  Effect: "When the target drops to 0 hit points, a zone of greenery appears in a burst 2 centered on the target. The zone lasts until the end of the encounter. The zone is difficult terrain, and any creature that ends its turn there is immobilized until it escapes (the zone uses your defenses when the creature tries to escape).",
});

function board(p: PowerDef): { r: Runner; setup: Parameters<typeof encounter>[0] } {
  const setup = { combatants: [
    pc('hero', { pos: { x: 3, y: 3, elev: 0 }, initiativeBonus: 30, maxHp: 50, powers: [{ ...p, attack: { ...p.attack!, bonus: 40 } } as PowerDef, mba(5, '1d8', { id: 'mba-h' })] }),
    pc('ally', { pos: { x: 5, y: 3, elev: 0 }, initiativeBonus: 25, maxHp: 40, powers: [mba(40, '1d8+100', { id: 'mba-a' })] }),
    pc('far', { pos: { x: 15, y: 15, elev: 0 }, initiativeBonus: 22, maxHp: 40 }),
    monster('orc', { pos: { x: 4, y: 4, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
    monster('gob', { pos: { x: 18, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 60 }),
  ] };
  const r = runner(encounter(structuredClone(setup)));
  r.start();
  return { r, setup };
}

describe('O-GRAMMAR-A #5 — drop riders whose bodies are read', () => {
  it('Bountiful Portent compiles to a granted drop trigger: you, and each ally within 5 of it, a surge for free; nothing noted', () => {
    const g = PORTENT.def.effect.find(e => e.kind === 'grantTrigger') as Extract<Effect, { kind: 'grantTrigger' }>;
    assert.equal(g.trigger.when, 'drops');
    assert.deepEqual(g.trigger.filter, { onlySubject: 'target' });
    assert.deepEqual(g.trigger.then.effects, [
      { kind: 'heal', surge: true, noSurgeSpent: true, who: 'self' },
      { kind: 'heal', surge: true, noSurgeSpent: true, who: 'eachAllyWithin5OfTarget' },
    ]);
    assert.deepEqual(PORTENT.notAutomated, []);
  });

  it('Bountiful Portent in play: the orc drops, the user and the near ally heal a surge value and spend no surge; the far ally does not', () => {
    const { r } = board(PORTENT.def);
    for (const id of ['hero', 'ally', 'far']) r.at(id).hp = 10;
    const surges = r.at('hero').surges;
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: PORTENT.def.id, targetIds: ['orc'] });
    r.endTurn(); r.untilTurn('ally');
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'ally', powerId: 'mba-a', targetIds: ['orc'] });
    assert.equal(r.at('orc').status.dead, true);
    assert.ok(r.at('hero').hp > 10, `hero ${r.at('hero').hp}`);
    assert.ok(r.at('ally').hp > 10, `ally ${r.at('ally').hp}`);
    assert.equal(r.at('far').hp, 10, 'beyond 5 squares');
    assert.equal(r.at('hero').surges, surges, 'as if a surge were spent: none is');
  });

  it("Death's Bounty: no zone on the use; the burst 2 of greenery appears where the orc drops", () => {
    const g = BOUNTY.def.effect.find(e => e.kind === 'grantTrigger') as Extract<Effect, { kind: 'grantTrigger' }>;
    assert.ok(g, 'a granted drop trigger');
    assert.ok(!BOUNTY.def.effect.some(e => e.kind === 'zone'), 'no zone laid at once');
    const z = g.trigger.then.effects![0] as Extract<Effect, { kind: 'zone' }>;
    assert.deepEqual(z.shape, { kind: 'closeBurst', size: 2 });
    assert.equal(z.anchor, 'target');
    assert.equal(z.effects.difficult, true);
    const { r, setup } = board(BOUNTY.def);
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: BOUNTY.def.id, targetIds: ['orc'] });
    assert.equal(r.state.zones.length, 0, 'nothing appears until the drop');
    r.endTurn(); r.untilTurn('ally');
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'ally', powerId: 'mba-a', targetIds: ['orc'] });
    assert.equal(r.at('orc').status.dead, true);
    assert.equal(r.state.zones.length, 1);
    assert.equal(r.state.zones[0].cells.length, 25);
    assert.ok(r.state.zones[0].cells.includes('4,4') && r.state.zones[0].cells.includes('6,6') && r.state.zones[0].cells.includes('2,2'));
    void setup; void replayEvents;
  });
});
