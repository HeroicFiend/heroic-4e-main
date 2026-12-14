/**
 * 0.8.351 — lane O-GRAMMAR-C item 1: two-sided zones — each side's enter, start-of-turn and end-of-turn ticks under its own filter.
 *
 * Prod text (heroic4e.com/api/entries/<id>, read Nov 5):
 * - ID_FMP_POWER_7568 Gate Seal: "Each enemy that starts its turn within the zone cannot teleport until the start of its next turn.
 *   Each ally who starts his or her turn within the zone gains a +2 power bonus to speed until the start of his or her next turn."
 *   — both lists rode ONE start-turn table under the enemies' filter: the enemies got the allies' +2 speed (WRONG).
 * - ID_FMP_POWER_1595 Healing Sun: "You and any ally who ends his or her turn in the zone regains hit points equal to 5 + your
 *   Charisma modifier. A demon or an undead creature that ends its turn in the zone takes 5 + your Charisma modifier radiant
 *   damage." — every creature healed AND burned (WRONG).
 * - ID_FMP_POWER_928 Consecrated Ground: "Any enemies that starts its turn within the zone take 1d6 + your Charisma modifier
 *   radiant damage. If you or and any ally of yours is bloodied and start his or her turn in the zone, he or she regains hit
 *   points equal to 1 + your Charisma modifier." — the heal was a note.
 * - ID_FMP_POWER_5504 Hero's Beacon, ID_FMP_POWER_8093 Silver Rain, ID_FMP_POWER_11135 Temporal Acceleration — the same clash.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-c-1105-side-ticks.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, mba, monster, pc, runner, type Runner } from './harness.js';
import type { Effect, PowerDef, ZoneEffects } from '../../src/combat/index.js';
import { compileCard } from './d-grammar-1103-kit.js';

const GATE_SEAL = compileCard({
  id: 'ID_FMP_POWER_7568', name: 'Gate Seal', usage: 'Daily', action: 'Minor Action', attackType: 'Close burst 10', keywords: 'Primal, Zone',
  Effect: 'The burst creates a zone of primal interference that lasts until the end of your next turn. Each enemy that starts its turn within the zone cannot teleport until the start of its next turn. Each ally who starts his or her turn within the zone gains a +2 power bonus to speed until the start of his or her next turn.',
  'Sustain Minor': 'The zone persists.',
});
const HEALING_SUN = compileCard({
  id: 'ID_FMP_POWER_1595', name: 'Healing Sun', usage: 'Daily', action: 'Standard Action', attackType: 'Close burst 2', keywords: 'Divine, Healing, Radiant, Zone',
  Effect: 'The burst creates a zone of bright light that lasts until the end of your next turn. You and any ally who ends his or her turn in the zone regains hit points equal to 5 + your Charisma modifier. A demon or an undead creature that ends its turn in the zone takes 5 + your Charisma modifier radiant damage.',
  'Sustain Standard': 'The zone persists until the end of your next turn.',
});
const CONSECRATED = compileCard({
  id: 'ID_FMP_POWER_928', name: 'Consecrated Ground', usage: 'Daily', action: 'Standard Action', attackType: 'Close burst 1', keywords: 'Divine, Healing, Radiant, Zone',
  Effect: 'The burst creates a zone that lasts until the end of your next turn. Any enemies that starts its turn within the zone take 1d6 + your Charisma modifier radiant damage. If you or and any ally of yours is bloodied and start his or her turn in the zone, he or she regains hit points equal to 1 + your Charisma modifier.',
  'Sustain Minor': 'The zone persists until the end of your next turn.',
});
const HEROS_BEACON = compileCard({
  id: 'ID_FMP_POWER_5504', name: "Hero's Beacon", usage: 'Daily', action: 'Standard action', attackType: 'Melee weapon', keywords: 'Divine, Radiant, Weapon, Zone',
  Target: 'One creature', Attack: 'Charisma vs. AC', Hit: '4[W] + Charisma modifier radiant damage.',
  Effect: 'The attack creates a zone of bright light in a burst 2 centered on the target. The zone lasts until the end of the encounter. When the target moves, the zone moves with it, remaining centered on it. Any ally who starts his or her turn within the zone regains hit points equal to your Charisma modifier. Any enemy that starts its turn within the zone takes 10 radiant damage.',
});
const SILVER_RAIN = compileCard({
  id: 'ID_FMP_POWER_8093', name: 'Silver Rain', usage: 'Daily', action: 'Standard action', attackType: 'Area burst 3 within 20 squares', keywords: 'Primal, Radiant, Zone',
  Target: 'Each enemy in burst', Attack: 'Wisdom vs. Fortitude', Hit: '4d8 + Wisdom modifier radiant damage.', Miss: 'Half damage.',
  Effect: "The burst creates a zone of ichor that lasts until the end of your next turn. Any bloodied ally who starts his or her turn within the zone regains hit points equal to your Constitution modifier. Any enemy that isn't bloodied that starts its turn within the zone takes radiant damage equal to your Constitution modifier.",
  'Sustain Minor': 'The zone persists.',
});
const zoneOf = (d: PowerDef) => [...d.effect, ...(d.hit ?? [])].find(e => e.kind === 'zone') as Extract<Effect, { kind: 'zone' }>;
const kinds = (l: Effect[] | undefined) => (l ?? []).map(e => e.kind === 'when' ? `when:${e.then.map(x => x.kind).join('+')}` : e.kind);
const side = (fx: ZoneEffects, field: 'onEnter' | 'onStartTurn' | 'onEndTurn') => fx.filters?.[field] ?? fx.filter;

function party(p: PowerDef, extra: { undead?: boolean } = {}): Runner {
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 5, y: 5, elev: 0 }, initiativeBonus: 30, powers: [p, mba(5, '1d8', { id: 'mba-h' })], maxHp: 60, abilities: { str: 12, con: 14, dex: 12, int: 10, wis: 18, cha: 14 } }),
    pc('ally', { pos: { x: 6, y: 5, elev: 0 }, initiativeBonus: 20, maxHp: 60 }),
    monster('orc', { pos: { x: 5, y: 6, elev: 0 }, initiativeBonus: 10, maxHp: 300, controller: 'host' }),
    ...(extra.undead ? [monster('ghoul', { pos: { x: 4, y: 5, elev: 0 }, initiativeBonus: 5, maxHp: 300, controller: 'host', creatureType: ['natural', 'humanoid', 'undead'] } as never)] : []),
  ] }));
  r.start();
  if (r.turn() !== 'hero') r.untilTurn('hero');
  return r;
}
const kindsOn = (r: Runner, id: string) => r.at(id).conditions.map(c => c.kind);

describe('O-GRAMMAR-C #1 — a two-sided zone ticks each side apart', () => {
  it('compile: each side its own table, filter and qualifier (Gate Seal, Healing Sun, Consecrated Ground, Hero\'s Beacon, Silver Rain)', () => {
    const gate = zoneOf(GATE_SEAL.def);
    assert.equal(side(gate.effects, 'onStartTurn'), 'enemy');
    assert.deepEqual(kinds(gate.effects.onStartTurn), ['condition']);
    assert.equal(gate.sides?.length, 1);
    assert.equal(side(gate.sides![0], 'onStartTurn'), 'ally');
    assert.deepEqual(kinds(gate.sides![0].onStartTurn), ['modifier']);

    const sun = zoneOf(HEALING_SUN.def);
    assert.equal(side(sun.effects, 'onEndTurn'), 'allyOrSelf');
    assert.deepEqual(kinds(sun.effects.onEndTurn), ['heal']);
    const burn = sun.sides![0].onEndTurn![0] as Extract<Effect, { kind: 'when' }>;
    assert.deepEqual(burn.predicate, { kind: 'target.creatureType', any: ['demon', 'undead'] });

    const ground = zoneOf(CONSECRATED.def);
    assert.deepEqual(CONSECRATED.notAutomated, [], 'the bloodied heal is read');
    assert.equal(side(ground.sides![0], 'onStartTurn'), 'allyOrSelf');
    assert.deepEqual(kinds(ground.sides![0].onStartTurn), ['when:heal']);

    const beacon = zoneOf(HEROS_BEACON.def);
    assert.deepEqual([side(beacon.effects, 'onStartTurn'), kinds(beacon.effects.onStartTurn)], ['ally', ['heal']]);
    assert.deepEqual([side(beacon.sides![0], 'onStartTurn'), kinds(beacon.sides![0].onStartTurn)], ['enemy', ['damage']]);

    const rain = zoneOf(SILVER_RAIN.def);
    assert.deepEqual((rain.effects.onStartTurn![0] as Extract<Effect, { kind: 'when' }>).predicate, { kind: 'target.isBloodied' });
    assert.deepEqual((rain.sides![0].onStartTurn![0] as Extract<Effect, { kind: 'when' }>).predicate, { kind: 'not', p: { kind: 'target.isBloodied' } });
  });

  it('Gate Seal in play: the ally starts its turn with +2 speed and can teleport; the orc cannot teleport and gets no speed', () => {
    const r = party(GATE_SEAL.def);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: GATE_SEAL.def.id });
    r.untilTurn('ally');
    assert.ok(kindsOn(r, 'ally').some(k => k === 'modifier' || k === 'speedBonus'), JSON.stringify(kindsOn(r, 'ally')));
    assert.ok(!kindsOn(r, 'ally').includes('cannotTeleport'), JSON.stringify(kindsOn(r, 'ally')));
    assert.ok(!kindsOn(r, 'hero').includes('modifier'), 'the bonus is the ally\'s, not the caster\'s');
    r.untilTurn('orc');
    assert.ok(kindsOn(r, 'orc').includes('cannotTeleport'), JSON.stringify(kindsOn(r, 'orc')));
    assert.ok(!kindsOn(r, 'orc').some(k => k === 'modifier' || k === 'speedBonus'), JSON.stringify(kindsOn(r, 'orc')));
    // "until the start of HIS OR HER next turn": the ally's clock — it outlives the caster's next turn start.
    r.untilTurn('hero');
    assert.ok(kindsOn(r, 'ally').includes('modifier'), 'the ally keeps +2 speed until its own next turn');
  });

  it('Healing Sun in play: the ally heals at its turn end; the undead burns; the orc neither heals nor burns', () => {
    const r = party(HEALING_SUN.def, { undead: true });
    r.state.combatants.ally.hp = 30;
    r.state.combatants.orc.hp = 200;
    r.do({ type: 'UsePower', actorId: 'hero', powerId: HEALING_SUN.def.id });
    r.untilTurn('ally');
    r.endTurn();
    assert.equal(r.at('ally').hp, 37, '5 + Cha 2');
    r.untilTurn('orc');
    r.endTurn();
    assert.equal(r.at('orc').hp, 200, 'neither healed nor burned');
    r.untilTurn('ghoul');
    r.endTurn();
    assert.equal(r.at('ghoul').hp, 293, '5 + Cha 2 radiant');
  });

  it('Consecrated Ground in play: a bloodied ally heals at its turn start, an unbloodied one does not; the orc takes the radiant', () => {
    const r = party(CONSECRATED.def);
    r.state.combatants.ally.hp = 20;
    r.do({ type: 'UsePower', actorId: 'hero', powerId: CONSECRATED.def.id });
    r.untilTurn('ally');
    assert.equal(r.at('ally').hp, 23, '1 + Cha 2 while bloodied');
    r.state.combatants.orc.hp = 300;
    r.untilTurn('orc');
    assert.ok(r.at('orc').hp < 300, 'the enemy burns');
    r.untilTurn('hero');
    const heroHp = r.at('hero').hp;
    r.untilTurn('ally');
    // 23 of 60 is still bloodied; the hero (full) never heals.
    assert.equal(r.at('hero').hp, heroHp);
  });
});
