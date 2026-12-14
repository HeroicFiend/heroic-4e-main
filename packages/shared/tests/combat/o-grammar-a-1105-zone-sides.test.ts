/**
 * 0.8.351 — lane O-GRAMMAR-A item 2: zones whose clauses speak to two sides.
 *
 * Prod text (heroic4e.com/api/entries/<id>, read Nov 5):
 * - ID_FMP_POWER_13020 Mind's Bitter Betrayal: "While within the zone, enemies grant combat advantage to you, and allies gain a +2
 *   power bonus to all defenses." — the allies' half was a note (0.8.348's "still noted").
 * - ID_FMP_POWER_7565 Warding Flame: "You and each ally within the zone gain resist 10 fire, resist 10 radiant, and a +2 power
 *   bonus to all defenses. Each enemy within the zone gains vulnerable 5 fire and vulnerable 5 radiant, and takes a -2 penalty to
 *   all defenses." — every resist AND vulnerability rode ONE `whileInside` list under the enemies' filter: the enemies got the
 *   allies' resistances, the allies nothing, and both defense changes were notes.
 * - ID_FMP_POWER_14577 Moonlight and Darkness: "Allies in the zone have partial concealment. Enemies in the zone have vulnerable 10
 *   radiant and vulnerable 10 necrotic, and they grant combat advantage." — the concealment and both vulnerabilities rode the
 *   enemies, and "they grant combat advantage" rode the ALLIES' filter (enemies inside never granted it).
 * - ID_FMP_POWER_11431 Banner of Victory: "While within the zone, you and your allies have regeneration 5 while bloodied. While
 *   within the zone, your enemies have vulnerable 5 to all damage." — the regeneration rode the enemies.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-a-1105-zone-sides.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, mba, monster, pc, runner, type Runner } from './harness.js';
import type { Effect, PowerDef } from '../../src/combat/index.js';
import { compileCard } from './d-grammar-1103-kit.js';

const BETRAYAL = compileCard({
  id: 'ID_FMP_POWER_13020', name: "Mind's Bitter Betrayal", usage: 'Daily', action: 'Minor Action', attackType: 'Close burst 3', keywords: 'Psionic, Zone',
  Effect: "The burst creates a zone that lasts until the end of the encounter or until you end the effect as a free action during your turn. The zone moves with you, remaining centered on you. While within the zone, enemies grant combat advantage to you, and allies gain a +2 power bonus to all defenses. Until the zone ends, you are slowed.",
});
const WARDING = compileCard({
  id: 'ID_FMP_POWER_7565', name: 'Warding Flame', usage: 'Daily', action: 'Standard action', attackType: 'Area burst 2 within 10 squares', keywords: 'Divine, Zone',
  Effect: 'The burst creates a zone of silver flame that lasts until the end of your next turn. You and each ally within the zone gain resist 10 fire, resist 10 radiant, and a +2 power bonus to all defenses. Each enemy within the zone gains vulnerable 5 fire and vulnerable 5 radiant, and takes a -2 penalty to all defenses.',
  'Sustain Minor': 'The zone persists.',
});
const MOONLIGHT = compileCard({
  id: 'ID_FMP_POWER_14577', name: 'Moonlight and Darkness', usage: 'Daily', action: 'Standard Action', attackType: 'Area burst 3 within 20 squares', keywords: 'Arcane, Evocation, Implement, Necrotic, Radiant, Zone',
  Target: 'Each enemy in the burst', Attack: 'Intelligence vs. Will', Hit: '4d8 + Intelligence modifier radiant and necrotic damage.', Miss: 'Half damage.',
  Effect: 'The burst creates a zone that lasts until the end of your next turn. Allies in the zone have partial concealment. Enemies in the zone have vulnerable 10 radiant and vulnerable 10 necrotic, and they grant combat advantage.',
});
const zoneOf = (d: PowerDef) => d.effect.find(e => e.kind === 'zone') as Extract<Effect, { kind: 'zone' }>;

function party(p: PowerDef): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, powers: [p, mba(5, '1d8', { id: 'mba-h' })], maxHp: 60 }),
    pc('ally', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 60 }),
    monster('orc', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 0, maxHp: 300 }),
  ] }));
  r.start();
  if (r.turn() !== 'hero') r.untilTurn('hero');
  return r;
}
const kindsOn = (r: Runner, id: string) => r.at(id).conditions.map(c => c.kind);

describe("O-GRAMMAR-A #2 — a zone's clauses for two sides", () => {
  it("Mind's Bitter Betrayal: the allies' +2 to all defenses is read; nothing noted", () => {
    const z = zoneOf(BETRAYAL.def);
    assert.equal(z.effects.grantCA, true);
    assert.equal(z.effects.filter, 'enemy');
    assert.equal(z.effects.filters?.whileInside, 'ally');
    assert.deepEqual(z.effects.whileInside?.map(e => e.kind), ['defenseBonus']);
    assert.deepEqual(BETRAYAL.notAutomated, []);
  });

  it("Mind's Bitter Betrayal in play: the ally inside has +2 to all defenses, the orc grants combat advantage, the user is slowed", () => {
    const r = party(BETRAYAL.def);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: BETRAYAL.def.id });
    const bonus = r.at('ally').conditions.find(c => c.kind === 'defenseBonus');
    assert.ok(bonus, JSON.stringify(kindsOn(r, 'ally')));
    assert.equal((bonus!.data as { value?: number }).value, 2);
    assert.ok(!r.at('orc').conditions.some(c => c.kind === 'defenseBonus'), 'the enemy gets no bonus');
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'defenseBonus'), 'an ally is never yourself');
    assert.ok(kindsOn(r, 'hero').includes('slowed'));
    r.d20(12);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'mba-h', targetIds: ['orc'] });
    const res = r.log.map(e => e.body).filter(b => b.type === 'AttackResolved').pop() as { ca?: boolean } | undefined;
    assert.equal(res?.ca, true);
  });

  it('Warding Flame: the allies get the resistances and +2, the enemies the vulnerabilities and −2 — each on its own side', () => {
    const z = zoneOf(WARDING.def);
    assert.deepEqual(z.effects.whileInside?.map(e => e.kind), ['resist', 'resist', 'defenseBonus']);
    assert.equal(z.effects.filters?.whileInside, 'allyOrSelf');
    assert.equal(z.sides?.length, 1);
    assert.equal(z.sides![0].filters?.whileInside, 'enemy');
    assert.deepEqual(z.sides![0].whileInside?.map(e => e.kind), ['vulnerable', 'vulnerable', 'defenseBonus']);
    assert.deepEqual(WARDING.notAutomated, []);
    const r = party(WARDING.def);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: WARDING.def.id, origin: cell(5, 5) } as never);
    assert.ok(kindsOn(r, 'ally').includes('resist') && kindsOn(r, 'ally').includes('defenseBonus'), JSON.stringify(kindsOn(r, 'ally')));
    assert.ok(kindsOn(r, 'hero').includes('resist'), 'you and each ally');
    assert.ok(!kindsOn(r, 'ally').includes('vulnerable'));
    assert.ok(kindsOn(r, 'orc').includes('vulnerable') && kindsOn(r, 'orc').includes('defenseBonus'), JSON.stringify(kindsOn(r, 'orc')));
    assert.ok(!kindsOn(r, 'orc').includes('resist'));
    assert.equal((r.at('orc').conditions.find(c => c.kind === 'defenseBonus')!.data as { value?: number }).value, -2);
  });

  it('Moonlight and Darkness: the enemies inside grant combat advantage ("they"), not the allies', () => {
    const z = zoneOf(MOONLIGHT.def);
    assert.equal(z.effects.grantCA, true);
    assert.equal(z.effects.filters?.grantCA, 'enemy');
    assert.equal(z.effects.filters?.whileInside, 'ally');
    assert.deepEqual(z.sides?.[0]?.whileInside?.map(e => e.kind), ['vulnerable', 'vulnerable']);
  });

  it('Banner of Victory: the regeneration is the allies\', the vulnerability the enemies\'', () => {
    const banner = compileCard({
      id: 'ID_FMP_POWER_11431', name: 'Banner of Victory', usage: 'Daily', action: 'Minor Action', attackType: 'Close burst 2', keywords: 'Divine, Zone',
      Effect: 'The burst creates a zone that lasts until the end of your next turn. While within the zone, you and your allies have regeneration 5 while bloodied. While within the zone, your enemies have vulnerable 5 to all damage.',
    });
    const z = zoneOf(banner.def);
    assert.equal(z.effects.filters?.whileInside, 'allyOrSelf');
    assert.deepEqual(z.effects.whileInside?.map(e => e.kind), ['regeneration']);
    assert.equal(z.sides?.[0]?.filters?.whileInside, 'enemy');
    assert.deepEqual(z.sides?.[0]?.whileInside?.map(e => e.kind), ['vulnerable']);
  });
});
