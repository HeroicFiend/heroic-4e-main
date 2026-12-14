// 0.8.367 lane N (EEFq99od — "couldnt kill the fey thing even tho i hit hard twice"): a hit an insubstantial
// or resistant creature cuts says so on the log's top line, with the number before and after and the reason in the
// engine's own words. The event kept only totals (and dropped a damage reduction or a partial immunity altogether), and a
// monster's intake was DM math under the row's expander: the player read "12 damage" and could not tell why the creature
// stood. One writer for the delve and the table-run fight (logEntries.ts), so both say it.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { arena, monster, pc, power, runner } from './harness.js';
import { createEncounter, combatLogFromEvents } from '../../src/combat/index.js';
import { combatLogHeadline } from '../../src/combat/logEntries.js';
import type { EncounterSetup, PowerDef } from '../../src/combat/types.js';

function strike(): PowerDef {
  return power({
    id: 'pw-strike', name: 'Brutal Strike', keywords: ['weapon'],
    area: { kind: 'melee', reach: 1, weapon: true },
    targets: { count: 'one', filter: 'enemy' },
    attack: { vs: 'ac', bonus: 30, kind: 'melee', weapon: true },
    hit: [{ kind: 'damage', damage: { flat: 30, type: ['necrotic'] } }],
  });
}

function headlineFor(fey: Partial<Parameters<typeof monster>[1]>): { line: string; hp: number; steps: unknown } {
  const setup: EncounterSetup = {
    battlefield: arena(),
    combatants: [
      pc('hero', { name: 'Magnus', pos: { x: 2, y: 2, elev: 0 }, initiativeBonus: 20, powers: [strike()] }),
      monster('fey', { name: 'Fey Thing', pos: { x: 3, y: 2, elev: 0 }, initiativeBonus: 0, maxHp: 100, ...fey }),
    ],
    objects: [],
    options: { mode: 'delve', exploration: false, autoRolls: { saves: true, deathSaves: true, recharge: true, initiative: false }, knockOutPolicy: 'kill', reactionWindowMs: 0, autoPlayerReactions: true },
  };
  const r = runner(createEncounter(setup));
  r.do({ type: 'StartEncounter', actorId: 'host' });
  r.d20(15);
  const events = r.do({ type: 'Attack', actorId: 'hero', powerId: r.at('hero').powers[0].def.id, targetIds: ['fey'] });
  const drafts = combatLogFromEvents(r.state, events);
  const row = drafts.find(d => d.entry.power?.name === 'Brutal Strike')!;
  const dmg = events.map(e => e.body).find(b => b.type === 'DamageApplied') as { intake: { steps?: unknown } };
  return { line: combatLogHeadline(row.entry), hp: r.at('fey').hp, steps: dmg.intake.steps };
}

describe('a reduced hit says why on the line the player reads', () => {
  it('insubstantial and a resistance: before, after, and each reason', () => {
    const { line, hp, steps } = headlineFor({ passives: { resist: [{ type: 'necrotic', value: 10 }], traits: ['insubstantial'] } } as never);
    assert.equal(hp, 90, 'the engine: 30 necrotic, resist 10 → 20, insubstantial halves → 10');
    assert.deepEqual((steps as Array<{ label: string }>).map(s => s.label), ['resist 10 necrotic', 'insubstantial']);
    assert.equal(line, 'Magnus hits Fey Thing with Brutal Strike — 10 necrotic damage (30 → 10: resist 10 necrotic, insubstantial)');
  });

  it('an immunity: "no damage" and the immunity, not a line with no damage at all', () => {
    const { line, hp } = headlineFor({ passives: { immune: ['necrotic'] } } as never);
    assert.equal(hp, 100);
    assert.equal(line, 'Magnus hits Fey Thing with Brutal Strike — no damage (30 → 0: immune to necrotic)');
  });

  it('a hit nothing changed reads as before', () => {
    const { line } = headlineFor({});
    assert.equal(line, 'Magnus hits Fey Thing with Brutal Strike — 30 necrotic damage');
  });
});
