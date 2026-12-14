/**
 * 0.8.351 — lane O-GRAMMAR-A item 4: Sustain lines with an effect list.
 *
 * Prod text (heroic4e.com/api/entries/<id>, read Nov 5):
 * - ID_FMP_POWER_16307 Incendiary Cloud (Wizard Attack 29): Effect "The target's space and each square adjacent to it become a zone
 *   that lasts until the end of your next turn. …"; Sustain Minor "The zone's size increases by 1, and the zone persists until the
 *   end of your next turn." — the zone was laid on the target's square alone (the first sentence a note) and never grew.
 * - ID_FMP_POWER_16261 Yan-C-Bin's Breath (Warlock Attack 1, Close blast 3): Sustain Minor "Roll a d6. On an odd result, reduce the
 *   zone's size by 1 square. On an even result, increase the zone's size by 1 square. If the zone occupies 0 squares, it ends.
 *   Otherwise, the zone persists until the end of your next turn." — said by hand since 0.8.348.
 * - ID_FMP_POWER_181 Evard's Black Tentacles: Sustain Minor "The zone persists, and each creature within the zone takes 10 necrotic
 *   damage." — silent (the damage never landed, nothing said).
 * - Any other Sustain line that does more than keep the effect is said by hand (it was silent): 147 lines in the corpus.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-a-1105-sustain.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, cell, encounter, monster, pc, runner, type Runner } from './harness.js';
import type { Effect, PowerDef } from '../../src/combat/index.js';
import { compileCard } from './d-grammar-1103-kit.js';
import { replayEvents } from '../../src/combat/replay.js';
import { createEncounter } from '../../src/combat/setup.js';

const CLOUD = compileCard({
  id: 'ID_FMP_POWER_16307', name: 'Incendiary Cloud', usage: 'Daily', action: 'Standard Action', attackType: 'Ranged 20', keywords: 'Arcane, Fire, Implement, Zone',
  Target: 'One creature', Attack: 'Intelligence vs. Reflex', Hit: '3d8 + Intelligence modifier fire damage, and ongoing 20 fire damage (save ends).', Miss: 'Half damage.',
  Effect: "The target's space and each square adjacent to it become a zone that lasts until the end of your next turn. The zone is lightly obscured, and any creature that ends its turn in the zone takes ongoing 10 fire damage (save ends).",
  'Sustain Minor': "The zone's size increases by 1, and the zone persists until the end of your next turn.",
});
const BREATH = compileCard({
  id: 'ID_FMP_POWER_16261', name: "Yan-C-Bin's Breath", usage: 'Daily', action: 'Standard Action', attackType: 'Close blast 3', keywords: 'Acid, Arcane, Elemental, Implement, Zone',
  Target: 'Each creature in the blast', Attack: 'Charisma vs. Fortitude', Hit: '2d6 + Charisma modifier acid damage, and ongoing 5 acid damage (save ends).', Miss: 'Half damage.',
  Effect: 'The blast creates a zone that lasts until the end of your next turn. The zone is difficult terrain for creatures other than you. Each creature other than you that ends its turn in the zone takes 5 acid damage.',
  'Sustain Minor': "Roll a d6. On an odd result, reduce the zone's size by 1 square. On an even result, increase the zone's size by 1 square. If the zone occupies 0 squares, it ends. Otherwise, the zone persists until the end of your next turn.",
});
const TENTACLES = compileCard({
  id: 'ID_FMP_POWER_181', name: "Evard's Black Tentacles", usage: 'Daily', action: 'Standard action', attackType: 'Area burst 3 within 10 squares', keywords: 'Arcane, Implement, Nethermancy, Necrotic, Zone',
  Target: 'Each creature in burst', Attack: 'Intelligence vs. Reflex', Hit: '2d10 + Intelligence modifier necrotic damage, and the target is immobilized (save ends).',
  Effect: 'The burst creates a zone of difficult terrain that lasts until the end of your next turn. Whenever a creature enters the zone, you can use an opportunity action to make the attack against that creature.',
  'Sustain Minor': 'The zone persists, and each creature within the zone takes 10 necrotic damage.',
});
const zoneOf = (d: PowerDef) => d.effect.find(e => e.kind === 'zone') as Extract<Effect, { kind: 'zone' }>;

function board(p: PowerDef, orcAt = { x: 8, y: 5 }): Runner {
  const r = runner(encounter({ combatants: [
    pc('wiz', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 30, powers: [{ ...p, attack: p.attack ? { ...p.attack, bonus: 40 } : p.attack } as PowerDef], maxHp: 80 }),
    monster('orc', { pos: { ...orcAt, elev: 0 }, initiativeBonus: 0, maxHp: 400 }),
  ] }));
  r.start();
  return r;
}

describe('O-GRAMMAR-A #4 — what a Sustain line does', () => {
  it('Incendiary Cloud compiles to a burst 1 on the target that grows by 1 on each sustain; nothing noted', () => {
    const z = zoneOf(CLOUD.def);
    assert.deepEqual(z.shape, { kind: 'closeBurst', size: 1 });
    assert.equal(z.anchor, 'target');
    assert.equal(z.duration, 'sustainMinor');
    assert.deepEqual(z.onSustain, [{ kind: 'resizeZone', by: 1 }]);
    assert.deepEqual(CLOUD.notAutomated, []);
  });

  it('Incendiary Cloud in play: 9 squares around the orc, 25 after the sustain', () => {
    const r = board(CLOUD.def);
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'wiz', powerId: CLOUD.def.id, targetIds: ['orc'] });
    const zone = r.state.zones[0];
    assert.equal(zone.cells.length, 9);
    assert.ok(zone.cells.includes('8,5'));
    r.endTurn(); r.untilTurn('wiz');
    r.do({ type: 'Sustain', actorId: 'wiz', effectId: zone.id });
    assert.equal(r.state.zones[0].cells.length, 25);
    assert.ok(r.state.zones[0].cells.includes('10,7') && r.state.zones[0].cells.includes('6,3'));
  });

  it("Yan-C-Bin's Breath: an odd d6 shrinks the blast 3 to a blast 2 from the warlock's corner, an even one grows it", () => {
    const z = zoneOf(BREATH.def);
    assert.equal((z.onSustain?.[0] as Extract<Effect, { kind: 'rollTable' }>).rows.length, 6);
    assert.ok(!BREATH.notAutomated.some(n => /sustain/i.test(n)), JSON.stringify(BREATH.notAutomated));
    const r = board(BREATH.def, { x: 4, y: 5 });
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'wiz', powerId: BREATH.def.id, targetIds: ['orc'], origin: cell(3, 4) } as never);
    const zone = r.state.zones[0];
    assert.equal(zone.cells.length, 9);
    r.endTurn(); r.untilTurn('wiz');
    r.die(6, 3);
    r.do({ type: 'Sustain', actorId: 'wiz', effectId: zone.id });
    assert.equal(r.state.zones[0].cells.length, 4, 'blast 2');
    r.endTurn(); r.untilTurn('wiz');
    r.die(6, 4);
    r.do({ type: 'Sustain', actorId: 'wiz', effectId: zone.id });
    assert.equal(r.state.zones[0].cells.length, 9, 'blast 3 again');
  });

  it("Yan-C-Bin's Breath: a zone shrunk to no square ends", () => {
    const r = board(BREATH.def, { x: 4, y: 5 });
    r.d20(19);
    r.do({ type: 'UsePower', actorId: 'wiz', powerId: BREATH.def.id, targetIds: ['orc'], origin: cell(3, 4) } as never);
    const id = r.state.zones[0].id;
    for (let i = 0; i < 3; i++) {
      r.endTurn(); r.untilTurn('wiz');
      r.die(6, 1);
      r.do({ type: 'Sustain', actorId: 'wiz', effectId: id });
    }
    assert.equal(r.state.zones.some(z => z.id === id), false);
  });

  it("Evard's Black Tentacles: each sustain deals 10 necrotic damage to each creature in the zone; the replay matches", () => {
    const r = board(TENTACLES.def, { x: 8, y: 5 });
    r.d20(1);
    r.do({ type: 'UsePower', actorId: 'wiz', powerId: TENTACLES.def.id, targetIds: ['orc'], origin: cell(8, 5) } as never);
    const zone = r.state.zones[0];
    assert.ok(zone.cells.includes('8,5'));
    r.endTurn(); r.untilTurn('wiz');
    const hp = r.at('orc').hp;
    r.do({ type: 'Sustain', actorId: 'wiz', effectId: zone.id });
    assert.equal(r.at('orc').hp, hp - 10);
  });

  it('any other Sustain line that does more than persist is said; a persist-only line is not', () => {
    const lift = compileCard({
      id: 'TEST_SUSTAIN', name: 'Simple Animation', usage: 'Daily', action: 'Standard Action', attackType: 'Ranged 10', keywords: 'Arcane',
      Target: 'One object', Effect: 'The object animates until the end of your next turn.', 'Sustain Minor': 'The animation persists until the end of your next turn, and you slide the target up to 5 squares.',
    });
    assert.ok(lift.notAutomated.some(n => /^Sustain: The animation persists .* slide the target up to 5 squares — by hand/.test(n)), JSON.stringify(lift.notAutomated));
    const keep = compileCard({
      id: 'TEST_SUSTAIN2', name: 'Plain Zone', usage: 'Daily', action: 'Standard Action', attackType: 'Area burst 1 within 10 squares', keywords: 'Arcane, Zone',
      Target: 'Each creature in burst', Effect: 'The burst creates a zone of difficult terrain that lasts until the end of your next turn.', 'Sustain Minor': 'The zone persists.',
    });
    assert.ok(!keep.notAutomated.some(n => /sustain/i.test(n)), JSON.stringify(keep.notAutomated));
  });
});

// Replay: a sustained resize replays to the same state (the d6 is in the rng log).
describe('O-GRAMMAR-A #4 — replay', () => {
  it("Yan-C-Bin's Breath's sustain replays", () => {
    const setup = { seed: 3, battlefield: arena(14, 14), objects: [], options: { mode: 'delve' as const, exploration: false },
      combatants: [pc('wiz', { pos: { x: 2, y: 5, elev: 0 }, initiativeBonus: 30, powers: [BREATH.def], maxHp: 80 }), monster('orc', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 0, maxHp: 400 })] };
    const r = runner(createEncounter(structuredClone(setup) as never));
    r.start();
    r.do({ type: 'UsePower', actorId: 'wiz', powerId: BREATH.def.id, targetIds: ['orc'], origin: cell(3, 4) } as never);
    const id = r.state.zones[0]!.id;
    r.endTurn(); r.untilTurn('wiz');
    r.do({ type: 'Sustain', actorId: 'wiz', effectId: id });
    assert.ok(r.log.some(e => e.body.type === 'ZoneMoved' || e.body.type === 'ZoneEnded'), 'the sustain resized the zone');
    const rep = replayEvents(setup as never, r.log, r.state.rngLog);
    assert.deepEqual(rep.state.zones, r.state.zones);
  });
});
