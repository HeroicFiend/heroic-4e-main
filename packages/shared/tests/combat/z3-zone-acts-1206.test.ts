/**
 * 0.8.365 (lane Z3): the zone's actions do what they print (zoneActs1206.ts, engine/zoneActs1206Engine.ts), the events a zone
 * answers (zoneEvents1206.ts, engine/zoneEngine1206.ts `zoneEventsAnswer1206` / `zoneEnded1206`), and what lane Z2 read but
 * the engine did not apply (edge costs, a charge through the zone, ignoring terrain inside, insubstantial against Reflex, the
 * ring's concealment, "increase its vulnerability by 10", a save against named effects whatever their clock). One or two
 * printed examples per kind; the cards carry test names — nothing reads a power's name.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/z3-zone-acts-1206.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, monster, pc, runner } from './harness.js';
import { compileCard } from './d-grammar-1103-kit.js';
import { parseZoneText } from '../../src/combat/effectText.js';
import { checkStep } from '../../src/combat/geometry.js';
import { withVulnerabilityIncreases } from '../../src/combat/conditions.js';
import { zoneStatesFor } from '../../src/combat/engine/effects.js';
import type { Combatant, Effect } from '../../src/combat/types.js';

const TEXT = {
  move: 'The burst creates a zone that lasts until the end of your next turn. Dazed creatures cannot leave the zone. As a move action, you can move the zone 3 squares.',
  occupant: 'The burst creates a zone that lasts until the end of the encounter. While within the zone, you and any ally can teleport 2 squares as a move action.',
  slideOne: 'The burst creates a zone that lasts until the end of your next turn. The zone is difficult terrain. As a minor action, you can slide one creature within the zone 2 squares.',
  drops: 'The burst creates a zone that lasts until the end of the encounter. Any enemy that starts its turn within the zone takes 50 damage. When any enemy within the zone drops to 0 hit points, each ally within the zone regains 10 hit points.',
  ends: 'The burst creates a zone that lasts until the end of your next turn. When the zone ends, each creature within the zone takes 5 damage.',
  hitEvent: 'The burst creates a zone that lasts until the end of the encounter. When any ally within the zone hits an enemy, that ally regains 10 hit points.',
  enterCost: 'The burst creates a zone that lasts until the end of your next turn. Enemies must spend 2 extra squares of movement to enter the zone.',
  prone: 'The blast creates a zone that lasts until the end of your next turn. Squares in the zone are difficult terrain. Any creature knocked prone in the zone takes 10 extra cold damage.',
  ring: 'The burst creates a zone that lasts until the end of your next turn. The zone is heavily obscured, and squares adjacent to it are lightly obscured.',
  save: 'The burst creates a zone that lasts until the end of your next turn. Any ally who starts his or her turn within the zone can make a saving throw against a dominating or stunning effect.',
  insubReflex: 'The burst creates a zone that lasts until the end of your next turn. While within the zone, you and your allies are insubstantial against opportunity attacks, but you and your allies are instead insubstantial against attacks that target Reflex.',
};

const card = (id: string, effect: string) => compileCard({ id, name: `Z3 test ${id}`, usage: 'Daily', action: 'Standard action', attackType: 'Area burst 1 within 10', keywords: 'Zone', className: 'Wizard', Effect: effect }, 20);

function board(effect: string, others: Array<Record<string, unknown> & { id: string }>, ally: Record<string, unknown> = {}) {
  const c = card('Z', effect);
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 1, y: 1, elev: 0 }, initiativeBonus: 30, maxHp: 80, level: 20, powers: [c.def] }),
    pc('ally', { pos: { x: 5, y: 4, elev: 0 }, initiativeBonus: 1, maxHp: 80, level: 20, ...ally } as never),
    ...others.map(o => monster(o.id, { initiativeBonus: 20, maxHp: 200, level: 20, controller: 'host', ...o } as never)),
  ] }));
  r.start();
  if (r.turn() !== 'hero') r.untilTurn('hero');
  r.do({ type: 'UsePower', actorId: 'hero', powerId: c.def.id, targetIds: [], origin: cell(5, 5) } as never);
  return { r, c };
}

describe('Z3 item 1 — a zone action is an engine power while the zone stands', () => {
  it('"As a move action, you can move the zone 3 squares": the card notes nothing; the owner moves the zone with its move action', () => {
    const { r, c } = board(TEXT.move, [{ id: 'orc', pos: { x: 12, y: 12, elev: 0 } }]);
    assert.deepEqual(c.notAutomated, []);
    const hero = r.at('hero') as Combatant;
    const act = hero.powers.find(p => /^Zone: .* — Move Action$/.test(p.def.name));
    assert.ok(act, hero.powers.map(p => p.def.name).join(', '));
    const before = [...r.state.zones[0].cells].sort();
    const moves = r.at('hero').actions.move;
    r.do({ type: 'UsePower', actorId: 'hero', powerId: act!.def.id, targetIds: [], origin: cell(7, 5) } as never);
    const after = [...r.state.zones[0].cells].sort();
    assert.notDeepEqual(after, before);
    assert.ok(after.includes('7,5') && !after.includes('4,5'), after.join(' '));
    assert.equal(r.at('hero').actions.move, Number(moves) - 1, 'the move action is spent');
  });

  it('an occupant\'s action ("you and any ally can teleport 2 squares as a move action") is on the ally\'s bar, usable while inside only', () => {
    const { r } = board(TEXT.occupant, [{ id: 'orc', pos: { x: 14, y: 14, elev: 0 } }]);
    const ally = r.at('ally') as Combatant;
    const act = ally.powers.find(p => /^Zone: /.test(p.def.name));
    assert.ok(act);
    assert.deepEqual(act!.def.requires, { kind: 'zone', zoneId: r.state.zones[0].id, selfIn: true });
    assert.deepEqual(act!.def.effect, [{ kind: 'teleport', squares: 2, who: 'self' }]);
  });

  it('"slide one creature within the zone 2 squares" targets one creature that stands in the zone', () => {
    const { r } = board(TEXT.slideOne, [{ id: 'orc', pos: { x: 5, y: 5, elev: 0 } }, { id: 'far', pos: { x: 9, y: 9, elev: 0 } }]);
    const act = (r.at('hero') as Combatant).powers.find(p => /— Minor Action$/.test(p.def.name))!;
    assert.deepEqual(act.def.targets.predicate, { kind: 'zone', zoneId: r.state.zones[0].id, targetIn: true });
    assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: act.def.id, targetIds: ['far'] } as never).legal, false);
    assert.equal(r.check({ type: 'UsePower', actorId: 'hero', powerId: act.def.id, targetIds: ['orc'] } as never).legal, true);
  });
});

describe('Z3 item 2 — events the engine raises', () => {
  it('reads the event kinds with nothing by hand', () => {
    for (const t of [TEXT.drops, TEXT.ends, TEXT.hitEvent]) assert.deepEqual(parseZoneText(t, { split: true }).notAutomated, [], t);
    const h = parseZoneText(TEXT.hitEvent, { split: true }).effects.onEvent![0];
    assert.deepEqual({ when: h.when, who: h.who, whoIn: h.whoIn, other: h.other, to: h.to }, { when: 'hit', who: 'ally', whoIn: true, other: 'enemy', to: 'subject' });
  });

  it('an enemy that drops to 0 inside the zone heals each ally inside by 10', () => {
    const { r } = board(TEXT.drops, [{ id: 'orc', pos: { x: 5, y: 5, elev: 0 }, maxHp: 40 }], { hp: 50 });
    const hp0 = r.at('ally').hp;
    r.endTurn();
    if (r.turn() !== 'orc') r.untilTurn('orc');
    assert.ok(r.at('orc').hp <= 0 || r.at('orc').status.dead, `orc hp ${r.at('orc').hp}`);
    assert.equal(r.at('ally').hp, hp0 + 10);
  });

  it('"Any creature knocked prone in the zone takes 10 extra cold damage": the prone event, said without a "when"', () => {
    const z = parseZoneText(TEXT.prone, { split: true });
    assert.deepEqual(z.notAutomated, []);
    const ev = z.effects.onEvent![0];
    assert.deepEqual({ when: ev.when, who: ev.who, whoIn: ev.whoIn, to: ev.to }, { when: 'prone', who: 'creature', whoIn: true, to: 'subject' });
    const trip = compileCard({ id: 'T', name: 'Z3 test trip', usage: 'At-Will', action: 'Standard action', attackType: 'Ranged 10', keywords: '', className: 'Wizard', Target: 'One creature', Effect: 'The target falls prone.' }, 20);
    const { r } = board(TEXT.prone, [{ id: 'orc', pos: { x: 5, y: 5, elev: 0 } }]);
    (r.at('hero') as Combatant).powers.push({ def: trip.def, expended: false, sustaining: null } as never);
    (r.at('hero') as Combatant).actions.standard = 1 as never;
    const hp0 = r.at('orc').hp;
    r.do({ type: 'UsePower', actorId: 'hero', powerId: trip.def.id, targetIds: ['orc'] } as never);
    assert.ok(r.at('orc').conditions.some(c => c.kind === 'prone'));
    assert.equal(r.at('orc').hp, hp0 - 10);
  });

  it('"When the zone ends, each creature within the zone takes 5 damage" lands when its clock ends', () => {
    const { r } = board(TEXT.ends, [{ id: 'orc', pos: { x: 5, y: 5, elev: 0 } }]);
    const hp0 = r.at('orc').hp;
    for (let i = 0; i < 8 && r.state.zones.length; i++) r.endTurn();
    assert.equal(r.state.zones.length, 0);
    assert.equal(r.at('orc').hp, hp0 - 5);
  });
});

describe('Z3 item 3 — what Z2 read and the engine now applies', () => {
  it('"Enemies must spend 2 extra squares of movement to enter the zone": the step in costs 3, the next one inside 1', () => {
    const { r } = board(TEXT.enterCost, [{ id: 'orc', pos: { x: 8, y: 5, elev: 0 } }]);
    const orc = r.at('orc') as Combatant;
    const t = { blocked: new Set(), difficult: new Set(), hazard: new Set(), cover: new Set(), superiorCover: new Set(), concealment: new Set(), totalConcealment: new Set(), closedDoors: new Set(), doorCells: new Map(), walls: new Set(), sightBlockingZones: new Set(), zoneExemptAt: new Map(), difficultZones: new Set(), difficultZoneRules: new Map(), width: 30, height: 30 } as never;
    assert.equal(checkStep(r.state, t, orc, cell(7, 5), cell(6, 5), false, false).cost, 3);
    assert.equal(checkStep(r.state, t, orc, cell(6, 5), cell(5, 5), false, false).cost, 1);
    assert.equal(checkStep(r.state, t, r.at('ally') as Combatant, cell(7, 5), cell(6, 5), false, false).cost, 1, 'an ally pays nothing');
  });

  it('"squares adjacent to it are lightly obscured": a creature beside the zone has concealment', () => {
    const { r } = board(TEXT.ring, [{ id: 'orc', pos: { x: 7, y: 5, elev: 0 } }, { id: 'far', pos: { x: 10, y: 5, elev: 0 } }]);
    const ctx = { s: r.state, maybe: (id: string) => r.state.combatants[id], living: () => Object.values(r.state.combatants) } as never;
    assert.equal(zoneStatesFor(ctx, r.at('orc') as Combatant).concealment, true);
    assert.equal(zoneStatesFor(ctx, r.at('far') as Combatant).concealment, false);
  });

  it('"or increase their vulnerability by 10" adds to one the creature has; "insubstantial against attacks that target Reflex" is keyed by the defense', () => {
    const out = withVulnerabilityIncreases([{ type: 'radiant', value: 5, label: 'v5' }, { type: 'radiant', value: 10, label: 'v10+', increase: true }]);
    assert.equal(Math.max(...out.map(e => e.value)), 15);
    assert.equal(withVulnerabilityIncreases([{ type: 'radiant', value: 10, label: 'v10+', increase: true }])[0].value, 10);
    const z = parseZoneText(TEXT.insubReflex, { split: true });
    assert.ok(JSON.stringify(z.effects.whileInside).includes('"halvesVs":{"vs":["ref"]}'), JSON.stringify(z.effects.whileInside));
  });

  it('a save against "a dominating or stunning effect" is offered whatever the clock; a "save can end" one stays save-ends only', () => {
    const save = parseZoneText(TEXT.save, { split: true }).effects.onStartTurn!.find(e => e.kind === 'save') as Extract<Effect, { kind: 'save' }>;
    assert.equal(save.anyEnds, true);
    const strict = parseZoneText('The burst creates a zone that lasts until the end of your next turn. If an ally within the zone is under a dazed, dominated, or stunned condition that a save can end, the ally can make a saving throw against each of those conditions at the start of his or her turn.', { split: true });
    const s2 = [strict.effects, ...(strict.sides ?? [])].flatMap(t => t.onStartTurn ?? []).find(e => e.kind === 'save') as Extract<Effect, { kind: 'save' }>;
    assert.equal(s2.anyEnds, undefined);
  });
});
