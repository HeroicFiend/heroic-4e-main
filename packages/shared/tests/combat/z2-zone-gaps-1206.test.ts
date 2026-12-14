/**
 * 0.8.365 (lane Z2): the zone sentences lane Z left as gaps, read by kind (zoneGaps1206.ts) and applied by the delve engine
 * (engine/zoneEngine1206.ts, zoneHolds1206.ts and the readers they feed). One or two printed examples per kind; the texts are
 * the compendium's (local mirror, 2026-12-06). The cards here carry test names — nothing reads a power's name.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/z2-zone-gaps-1206.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { cell, encounter, monster, pathTo, pc, runner } from './harness.js';
import { compileCard } from './d-grammar-1103-kit.js';
import { parseZoneText } from '../../src/combat/effectText.js';
import { evalPredicate } from '../../src/combat/modifiers.js';
import { conditionResistances } from '../../src/combat/conditions.js';
import { zoneFilterMatches } from '../../src/combat/engine/effects.js';
import { zoneSaveFits1206 } from '../../src/combat/engine/zoneEngine1206.js';
import type { Combatant, ConditionInstance, Effect, Predicate, ZoneEffects } from '../../src/combat/types.js';

const TEXT = {
  againstIn: 'The burst creates a zone that lasts until the end of the encounter. You and your allies gain a +2 power bonus to damage rolls against enemies in the zone.',
  someOnly: 'The burst creates a zone that lasts until the end of your next turn. While in the zone, each ally gains a +2 bonus to all defenses and adds 5 to his or her healing surge value. Any undead creature that ends its turn in the zone takes 5 radiant damage.',
  noEnter: 'The burst then creates a zone that lasts until the end of your next turn. Elemental enemies cannot willingly enter the zone, and you and each ally in the zone gain a +2 power bonus to all defenses against attacks that deal cold, fire, lightning, or thunder damage, as well as the attacks of elemental enemies.',
  stopOnEnter: 'The burst creates a zone that lasts until the end of your next turn. You and your allies gain a +2 bonus to AC while in the zone. Any enemy that enters the zone ends their current movement.',
  noTeleport: 'The burst creates a zone that lasts as long as the stance persists. Enemies within the zone cannot teleport. Enemies outside the zone cannot teleport into it.',
  endMove: 'The burst creates a zone of webs that fills the area until the end of the encounter or for 5 minutes. The zone is considered difficult terrain. Any creature that ends its move in the web is immobilized (save ends).',
  oaInsub: 'The attack creates a zone in a close burst 2. The zone lasts until the end of your next turn. While within the zone, you and your allies are insubstantial against opportunity attacks.',
  traps: 'The burst creates a zone that lasts until the end of your next turn. While in the zone, you and each ally gain a +3 power bonus to all defenses against traps. In addition, each ally who starts his or her turn in the zone can make a saving throw against an effect caused by a trap that a save can end.',
  concealVs: 'The burst creates a zone that lasts until the end of your next turn. When you move, the zone moves with you, remaining centered on you. Your allies have concealment against enemies that are within the zone.',
  dazedHeld: 'The burst creates a zone that lasts until the end of your next turn. Dazed creatures cannot leave the zone. As a move action, you can move the zone 3 squares.',
  coverThrough: 'The wall creates a zone that lasts until the end of your next turn. The zone grants superior cover against ranged attacks made through it that target AC or Reflex.',
  nearPenalty: 'You teleport up to 5 squares, and the space you leave becomes a zone that lasts until the end of your next turn. Creatures in the zone or adjacent to it take a -2 penalty to attack rolls and saving throws.',
  endsInside: 'The burst creates a zone of brilliant light that lasts until the end of your next turn. As part of a move action, you can move the zone up to 6 squares. Enemies in the zone take a -2 penalty to attack rolls, defenses, and saving throws. The zone ends at the end of your turn if you are within the zone.',
};

const card = (id: string, effect: string) => compileCard({ id, name: `Z2 test ${id}`, usage: 'Daily', action: 'Standard action', attackType: 'Area burst 1 within 10', keywords: 'Zone', className: 'Wizard', Effect: effect }, 20);
const gapNotes = (t: string): string[] => parseZoneText(t, { split: true }).notAutomated.filter(n => /not applied by the table/.test(n));

function board(effect: string, others: Array<Parameters<typeof monster>[1] & { id: string }>) {
  const c = card('Z', effect);
  const r = runner(encounter({ combatants: [
    pc('hero', { pos: { x: 1, y: 1, elev: 0 }, initiativeBonus: 30, maxHp: 80, level: 20, powers: [c.def] }),
    pc('ally', { pos: { x: 2, y: 1, elev: 0 }, initiativeBonus: 1, maxHp: 80, level: 20 } as never),
    ...others.map(o => monster(o.id, { initiativeBonus: 20, maxHp: 200, level: 20, controller: 'host', ...o })),
  ] }));
  r.start();
  if (r.turn() !== 'hero') r.untilTurn('hero');
  r.do({ type: 'UsePower', actorId: 'hero', powerId: c.def.id, targetIds: [], origin: cell(5, 5) } as never);
  return r;
}

describe('Z2 item 1 — bonuses against creatures in the zone, and bonuses against some attacks only', () => {
  it('reads "+2 to damage rolls against enemies in the zone" as a grant to you and your allies, with no gap left', () => {
    const z = parseZoneText(TEXT.againstIn, { split: true });
    assert.equal(z.effects.grants?.length, 1);
    assert.equal(z.effects.grants![0].by, 'allyOrSelf');
    assert.equal(z.effects.grants![0].targetIn, true);
    assert.equal(z.effects.grants![0].targetOf, 'enemy');
    assert.deepEqual(gapNotes(TEXT.againstIn), []);
  });

  it('in the delve the hero carries the bonus while the zone stands, and it holds against an enemy inside only', () => {
    const r = board(TEXT.againstIn, [{ id: 'orc', pos: { x: 5, y: 5, elev: 0 } }, { id: 'far', pos: { x: 12, y: 12, elev: 0 } }]);
    const hero = r.at('hero') as Combatant;
    const inst = hero.conditions.find(x => x.kind === 'modifier' && x.duration.kind === 'while' && x.duration.state === 'zoneStands');
    assert.ok(inst, JSON.stringify(hero.conditions.map(x => x.kind)));
    const pred = (inst!.data!.modifiers as Array<{ predicate: Predicate }>)[0].predicate;
    const ec = (target: Combatant) => ({ state: r.state, terrain: null as never, attacker: hero, target, power: null, attackKind: 'melee' as const, weapon: null, charging: false, isOpportunityAttack: false, ca: false, flanking: false });
    assert.equal(evalPredicate(pred, ec(r.at('orc') as Combatant)).applies, true);
    assert.equal(evalPredicate(pred, ec(r.at('far') as Combatant)).applies, false);
    // the ally has it too; it ends with the zone
    assert.ok((r.at('ally') as Combatant).conditions.some(x => x.duration.kind === 'while' && x.duration.state === 'zoneStands'));
  });

  it('"concealment against enemies within the zone" lands on the enemies inside as a -2 to their melee and ranged attacks against your allies', () => {
    const z = parseZoneText(TEXT.concealVs, { split: true });
    const g = z.effects.grants![0];
    assert.equal(g.by, 'enemy');
    assert.equal(g.selfIn, true);
    assert.equal(g.targetOf, 'ally');
    assert.deepEqual(gapNotes(TEXT.concealVs), []);
  });

  it('"defenses against traps" holds against an attack from an object only; "insubstantial against opportunity attacks" is read', () => {
    const z = parseZoneText(TEXT.traps, { split: true });
    const bonus = z.effects.whileInside!.find(e => e.kind === 'defenseBonus') as Extract<Effect, { kind: 'defenseBonus' }>;
    assert.deepEqual(bonus.against, { trap: true });
    const o = parseZoneText(TEXT.oaInsub, { split: true });
    assert.ok(JSON.stringify(o.effects.whileInside).includes('"halvesVs":{"opportunity":true}'));
    assert.deepEqual([...gapNotes(TEXT.traps), ...gapNotes(TEXT.oaInsub)], []);
  });

  it('a resistance against some attack kinds answers only those kinds', () => {
    const c = { conditions: [{ id: 'r1', kind: 'resist', duration: { kind: 'encounter' }, data: { value: 5, damageType: 'all', vsKinds: ['close', 'area'] } }], level: 20, passives: { features: [], traits: [] } } as unknown as Combatant;
    assert.equal(conditionResistances(c, 'area', { fromAttack: true, attackClass: null, sourceId: null }).length, 1);
    assert.equal(conditionResistances(c, 'melee', { fromAttack: true, attackClass: null, sourceId: null }).length, 0);
  });
});

describe('Z2 item 2 — rules for some creatures only', () => {
  it('"Any undead creature that ends its turn in the zone" ticks on undead only; the allies\' bonus is untouched', () => {
    const z = parseZoneText(TEXT.someOnly, { split: true });
    const side = (z.sides ?? []).find(s => s.only?.creatureType?.includes('undead')) as ZoneEffects;
    assert.ok(side?.onEndTurn?.length, JSON.stringify(z.sides));
    assert.equal(z.effects.only, undefined);
    const owner = { id: 'hero', side: 'party' } as Combatant;
    const mk = (types: string[]) => ({ id: 'm', side: 'enemy', creatureType: types, hp: 50, bloodiedValue: 25, marks: {}, passives: { vulnerable: [] }, conditions: [] }) as unknown as Combatant;
    assert.equal(zoneFilterMatches(side, owner, mk(['natural', 'animate', 'undead']), 'onEndTurn'), true);
    assert.equal(zoneFilterMatches(side, owner, mk(['natural', 'humanoid']), 'onEndTurn'), false);
    assert.deepEqual(gapNotes(TEXT.someOnly), []);
  });
});

describe('Z2 item 3 — saving throws the zone grants', () => {
  it('"a saving throw against an effect caused by a trap" is against effects an object laid only', () => {
    const z = parseZoneText(TEXT.traps, { split: true });
    const save = z.effects.onStartTurn!.find(e => e.kind === 'save') as Extract<Effect, { kind: 'save' }>;
    assert.equal(save.sourceObject, true);
    const ctx = { maybe: (id: string) => (id === 'trap' ? { kind: 'object' } : { kind: 'monster' }) } as never;
    const inst = (sourceId: string) => ({ id: 'i', kind: 'immobilized', sourceId, duration: { kind: 'saveEnds' } }) as unknown as ConditionInstance;
    assert.equal(zoneSaveFits1206(ctx, save, inst('trap')), true);
    assert.equal(zoneSaveFits1206(ctx, save, inst('orc')), false);
  });

  it('"against slowed, immobilized, or ongoing cold damage": the conditions named, and ongoing damage of that type only', () => {
    const save = { kind: 'save', against: 'any', ongoingType: 'cold', conditions: ['slowed', 'immobilized', 'ongoing'] } as Extract<Effect, { kind: 'save' }>;
    const ctx = { maybe: () => null } as never;
    const inst = (kind: string, damageType?: string) => ({ id: 'i', kind, duration: { kind: 'saveEnds' }, data: damageType ? { damageType } : {} }) as unknown as ConditionInstance;
    assert.equal(zoneSaveFits1206(ctx, save, inst('slowed')), true);
    assert.equal(zoneSaveFits1206(ctx, save, inst('ongoing', 'cold')), true);
    assert.equal(zoneSaveFits1206(ctx, save, inst('ongoing', 'fire')), false);
    assert.equal(zoneSaveFits1206(ctx, save, inst('dazed')), false);
  });
});

describe('Z2 item 4 — movement', () => {
  it('"Elemental enemies cannot willingly enter the zone": an elemental is stopped at the edge; another enemy walks in', () => {
    const r = board(TEXT.noEnter, [{ id: 'ele', pos: { x: 9, y: 5, elev: 0 }, creatureType: ['elemental', 'magical beast'] } as never]);
    r.endTurn();
    if (r.turn() !== 'ele') r.untilTurn('ele');
    r.do({ type: 'Move', actorId: 'ele', path: pathTo(cell(9, 5), cell(4, 5)), mode: 'walk' } as never);
    assert.deepEqual([r.at('ele').pos.x, r.at('ele').pos.y], [7, 5]);
    const r2 = board(TEXT.noEnter, [{ id: 'orc', pos: { x: 9, y: 5, elev: 0 } }]);
    r2.endTurn();
    if (r2.turn() !== 'orc') r2.untilTurn('orc');
    r2.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(9, 5), cell(5, 5)), mode: 'walk' } as never);
    assert.ok(r2.at('orc').pos.x <= 6, `the orc walked in (${r2.at('orc').pos.x})`);
  });

  it('"Any enemy that enters the zone ends their current movement": it stops on the first square of the zone', () => {
    const r = board(TEXT.stopOnEnter, [{ id: 'orc', pos: { x: 9, y: 5, elev: 0 } }]);
    r.endTurn();
    if (r.turn() !== 'orc') r.untilTurn('orc');
    r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(9, 5), cell(3, 5)), mode: 'walk' } as never);
    assert.deepEqual([r.at('orc').pos.x, r.at('orc').pos.y], [6, 5]);
  });

  it('"Dazed creatures cannot leave the zone", "cannot teleport into it", "ends its move in the web" are read with no gap', () => {
    const d = parseZoneText(TEXT.dazedHeld, { split: true });
    const held = [d.effects, ...(d.sides ?? [])].find(t => t.noLeave);
    assert.deepEqual(held?.only, { conditions: ['dazed'] });
    const t = parseZoneText(TEXT.noTeleport, { split: true });
    assert.equal(t.effects.noTeleportIn, true);
    const w = parseZoneText(TEXT.endMove, { split: true });
    assert.equal((w.effects.onEndMove?.[0] as { condition?: string })?.condition, 'immobilized');
    assert.deepEqual([...gapNotes(TEXT.dazedHeld), ...gapNotes(TEXT.noTeleport), ...gapNotes(TEXT.endMove)], []);
  });

  it('a creature that ends its move in the web is immobilized', () => {
    const r = board(TEXT.endMove, [{ id: 'orc', pos: { x: 9, y: 5, elev: 0 } }]);
    r.endTurn();
    if (r.turn() !== 'orc') r.untilTurn('orc');
    r.do({ type: 'Move', actorId: 'orc', path: pathTo(cell(9, 5), cell(6, 5)), mode: 'walk' } as never);
    assert.ok(r.at('orc').conditions.some(x => x.kind === 'immobilized'), JSON.stringify(r.at('orc').conditions.map(x => x.kind)));
  });
});

describe('Z2 item 5 and singles — cover, nearby penalties, ending with the owner inside', () => {
  it('reads cover through the zone, "in the zone or adjacent to it", and "ends at the end of your turn if you are within the zone"', () => {
    assert.deepEqual(parseZoneText(TEXT.coverThrough, { split: true }).effects.coverThrough, { level: 'superior', attackType: ['ranged'], vs: ['ac', 'ref'] });
    assert.equal(parseZoneText(TEXT.nearPenalty, { split: true }).effects.orAdjacent, true);
    assert.equal(parseZoneText(TEXT.endsInside, { split: true }).effects.endsIfOwnerInside, true);
    assert.deepEqual([...gapNotes(TEXT.coverThrough), ...gapNotes(TEXT.nearPenalty), ...gapNotes(TEXT.endsInside)], []);
  });
});
