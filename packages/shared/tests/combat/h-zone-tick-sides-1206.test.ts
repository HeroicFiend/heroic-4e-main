/**
 * 0.8.365 (lane H): a zone tick's side is the side its sentence names — for a ONE-sided zone as for a two-sided one
 * (O-GRAMMAR-C, 0.8.351, read only the two-sided). A one-sided zone's tick had fallen back to "enemies if the clause says
 * enem…, else every creature" — or to the zone's first filter, another clause's — so an ally-only heal healed the enemies in
 * the zone, "you or an ally" left the owner out, and an enemies-only burn fell on the allies.
 *
 * Compendium texts (local mirror, 2026-12-05):
 * - ID_FMP_POWER_10304 Rapid Recovery: "Any ally who starts his or her turn within the zone regains 10 hit points."
 * - ID_FMP_POWER_14204 Spirit Swarm: "Enemies in the zone cannot regain hit points or gain temporary hit points. Whenever you or
 *   an ally ends his or her turn in the zone, that character gains 5 temporary hit points." (the tick had taken the enemies'
 *   filter from the sentence before it)
 * - ID_FMP_POWER_14078 Cataclysm: "Any creature that ends its turn in the zone takes 5 damage." (every creature, as before)
 * - ID_FMP_POWER_7115 Realm of Battle: "While within the zone, you and your allies gain a +1 power bonus to AC and attack rolls.
 *   While within the zone, any enemy takes 5 radiant damage at the start of its turn …" (the burn had taken the allies' filter)
 *
 * Run: node --import tsx --test packages/shared/tests/combat/h-zone-tick-sides-1206.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, mba, monster, pc, runner, type Runner } from './harness.js';
import type { Effect, PowerDef, ZoneEffects } from '../../src/combat/index.js';
import { compileCard } from './d-grammar-1103-kit.js';
import { zoneTickSide } from '../../src/combat/oGrammarC.js';

const RAPID_RECOVERY = compileCard({
  id: 'ID_FMP_POWER_10304', name: 'Rapid Recovery', usage: 'Daily', action: 'Minor Action', attackType: 'Close burst 1', keywords: 'Healing, Psionic, Zone',
  Effect: 'The burst creates a zone that lasts until the end of your next turn. When you move, the zone moves with you, remaining centered on you. Any ally who starts his or her turn within the zone regains 10 hit points.',
  'Sustain Minor': 'The zone persists.',
});
const SPIRIT_SWARM = compileCard({
  id: 'ID_FMP_POWER_14204', name: 'Spirit Swarm', usage: 'Daily', action: 'Minor Action', attackType: 'Close burst 2', keywords: 'Primal, Zone',
  Effect: 'The burst creates a zone that lasts until the end of the encounter. Enemies in the zone cannot regain hit points or gain temporary hit points. Whenever you or an ally ends his or her turn in the zone, that character gains 5 temporary hit points.',
});
const CATACLYSM = compileCard({
  id: 'ID_FMP_POWER_14078', name: 'Cataclysm', usage: 'Daily', action: 'Minor Action', attackType: 'Area burst 2 within 20 squares', keywords: 'Primal, Zone',
  Effect: 'The burst creates a zone that lasts until the end of your next turn. The zone is difficult terrain and lightly obscured. Any creature that ends its turn in the zone takes 5 damage. While the zone remains, you can use the secondary power at will.',
  'Sustain Minor': 'The zone persists until the end of your next turn.',
});
const REALM_OF_BATTLE = compileCard({
  id: 'ID_FMP_POWER_7115', name: 'Realm of Battle', usage: 'Daily', action: 'Standard action', attackType: 'Melee weapon', keywords: 'Divine, Radiant, Weapon, Zone',
  Target: 'One creature', Attack: 'Strength vs. AC', Hit: '3[W] + Strength modifier radiant damage.', Miss: 'Half damage.',
  Effect: 'The attack creates a zone of angelic soldiers in a close burst 3. The zone lasts until the end of the encounter. While within the zone, you and your allies gain a +1 power bonus to AC and attack rolls. While within the zone, any enemy takes 5 radiant damage at the start of its turn and provokes opportunity attacks when it shifts.',
});

const zoneOf = (d: PowerDef) => [...d.effect, ...(d.hit ?? []), ...(d.miss ?? [])].find(e => e.kind === 'zone') as Extract<Effect, { kind: 'zone' }>;
const side = (fx: ZoneEffects, field: 'onEnter' | 'onStartTurn' | 'onEndTurn') => fx.filters?.[field] ?? fx.filter;

function party(p: PowerDef): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, powers: [p, mba(5, '1d8', { id: 'mba-h' })], maxHp: 60 }),
    pc('ally', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 60 }),
    monster('orc', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 10, maxHp: 300, controller: 'host' }),
  ] }));
  r.start();
  if (r.turn() !== 'hero') r.untilTurn('hero');
  return r;
}

describe('lane H — a zone tick is for the side its sentence names', () => {
  it('the sentence kinds: allies, you and your allies, enemies, every creature, you alone', () => {
    assert.equal(zoneTickSide('Any ally who starts his or her turn within the zone regains 10 hit points.'), 'ally');
    assert.equal(zoneTickSide('Whenever you or an ally ends his or her turn in the zone, that character gains 5 temporary hit points.'), 'allyOrSelf');
    assert.equal(zoneTickSide('You and any ally who ends his or her turn in the zone regains 8 hit points.'), 'allyOrSelf');
    assert.equal(zoneTickSide('While within the zone, any enemy takes 5 radiant damage at the start of its turn'), 'enemy');
    assert.equal(zoneTickSide('Any creature that ends its turn in the zone takes 5 damage.'), 'creature');
    assert.equal(zoneTickSide('A creature passing through the zone or starting its turn in the zone is slowed until the end of its turn.'), 'creature');
    assert.equal(zoneTickSide('When you enter the zone, you gain a +2 bonus to AC.'), 'self');
  });

  it('compile: each one-sided tick carries its own side (Rapid Recovery, Spirit Swarm, Cataclysm, Realm of Battle)', () => {
    assert.equal(side(zoneOf(RAPID_RECOVERY.def).effects, 'onStartTurn'), 'ally');
    assert.equal(side(zoneOf(SPIRIT_SWARM.def).effects, 'onEndTurn'), 'allyOrSelf');
    assert.equal(side(zoneOf(CATACLYSM.def).effects, 'onEndTurn'), 'creature');
    assert.equal(side(zoneOf(REALM_OF_BATTLE.def).effects, 'onStartTurn'), 'enemy');
  });

  it('Rapid Recovery in play: the ally heals at its turn start; the wounded orc in the zone does not', () => {
    const r = party(RAPID_RECOVERY.def);
    r.state.combatants.ally.hp = 30;
    r.state.combatants.orc.hp = 200;
    r.do({ type: 'UsePower', actorId: 'hero', powerId: RAPID_RECOVERY.def.id });
    r.untilTurn('ally');
    assert.equal(r.at('ally').hp, 40, 'the ally regains 10');
    r.untilTurn('orc');
    assert.equal(r.at('orc').hp, 200, 'an ally-only heal does not heal an enemy');
  });

  it('Spirit Swarm in play: "you or an ally" — the owner gains the 5 temporary hit points at its own turn end, and the ally at its', () => {
    const r = party(SPIRIT_SWARM.def);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: SPIRIT_SWARM.def.id });
    r.endTurn();
    assert.equal(r.at('hero').tempHp ?? 0, 5, 'the owner is one of "you or an ally"');
    r.untilTurn('ally');
    r.endTurn();
    assert.equal(r.at('ally').tempHp ?? 0, 5);
    r.untilTurn('orc');
    r.endTurn();
    assert.equal(r.at('orc').tempHp ?? 0, 0, 'the orc is neither you nor an ally');
  });

  it('Cataclysm in play: "any creature" still hits everyone who ends a turn inside — ally and orc alike', () => {
    const r = party(CATACLYSM.def);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: CATACLYSM.def.id, origin: cell(5, 5) });
    r.endTurn();
    const heroHp = r.at('hero').hp;
    assert.equal(heroHp, 55, 'the owner is a creature in the zone too');
    r.untilTurn('ally');
    r.endTurn();
    assert.equal(r.at('ally').hp, 55);
    r.untilTurn('orc');
    r.endTurn();
    assert.equal(r.at('orc').hp, 295);
  });
});
