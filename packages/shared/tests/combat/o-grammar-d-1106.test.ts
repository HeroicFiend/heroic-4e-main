/**
 * 0.8.353 — lane O-GRAMMAR-D: the Sustain lines O-GRAMMAR-A/-C left by hand — move the zone or conjuration, the zone's creatures,
 * the sustain's cost and requirements, the attack repeated (oGrammarD.ts, engine/oGrammarDEngine.ts).
 *
 * Every card below is its PRINTED prod text (heroic4e.com/api/entries/<id>, read Nov 6) compiled through the sheet's path.
 *
 * Run: node --import tsx --test packages/shared/tests/combat/o-grammar-d-1106.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { arena, encounter, evs, monster, pc, runner } from './harness.js';
import type { Decision, Effect, PowerDef } from '../../src/combat/index.js';
import { view } from '../../src/combat/view.js';
import { compileCard } from './d-grammar-1103-kit.js';

const PLAGUE = compileCard({
  id: 'ID_FMP_POWER_4219', name: 'Plague of Frogs', usage: 'Daily', action: 'Standard action', attackType: 'Area burst 2 within 20 squares', keywords: 'Arcane, Implement, Zone',
  Target: 'Each creature in burst', Attack: 'Charisma vs. Fortitude', Hit: '2d8 + Charisma modifier damage.',
  Effect: 'The burst creates a zone of hopping carnivorous frogs that lasts until the end of your next turn. The zone is difficult terrain. Each creature that enters the zone or starts its turn there takes 2d8 + your Charisma modifier damage. As a move action, you can move the zone 3 squares.',
  'Sustain Minor': 'The zone persists, and you can move it 1 square.',
});
const TK_BOOST = compileCard({
  id: 'ID_FMP_POWER_11330', name: 'Telekinetic Boost', usage: 'Daily', action: 'Minor Action', attackType: 'Ranged 5', keywords: 'Psionic, Zone',
  Effect: 'You create a zone in an unoccupied square within range. The zone lasts until the end of your next turn. When any ally enters the zone, you can use a free action to slide that ally a number of squares equal to your Wisdom modifier. You can slide the ally in any direction, even into the air.',
  'Sustain Minor': 'The zone persists, and you can move it to a different unoccupied square within range.',
});
const TREE = compileCard({
  id: 'ID_FMP_POWER_7496', name: 'Tree of Creation', usage: 'Daily', action: 'Standard action', attackType: 'Close burst 3', keywords: 'Divine, Healing, Implement, Radiant, Zone',
  Target: 'Each enemy in burst', Attack: 'Wisdom vs. Will', Hit: '3d10 + Wisdom modifier radiant damage.',
  Effect: 'The burst creates a zone that lasts until then end of your next turn. You and each ally within the zone gains a +2 power bonus to Will and resist 5 psychic.',
  'Sustain Minor': 'The zone persists, and each enemy in it takes 1d6 radiant damage. You must remain within the zone to sustain it, but you can move its center to your location when you sustain it.',
});
const ANGEL = compileCard({
  id: 'ID_FMP_POWER_7178', name: 'Guardian Angel', usage: 'Daily', action: 'Standard action', attackType: 'Ranged 10', keywords: 'Conjuration, Divine',
  Effect: 'You conjure a guardian angel in 1 square within range. The angel lasts until the end of your next turn. Any ally in the angel\'s space or adjacent to it gains a +2 power bonus to AC.',
  'Sustain Minor': 'The angel persists, and you can move it 5 squares.',
});
const LETHERNA = compileCard({
  id: 'ID_FMP_POWER_10106', name: 'Call of Letherna', usage: 'Daily', action: 'Standard action', attackType: 'Close burst 5', keywords: 'Cold, Necrotic, Primal, Zone',
  Target: 'Each enemy in burst', Attack: 'Strength, Wisdom, or Charisma vs. Will', Hit: '4d6 + Strength, Wisdom, or Charisma modifier cold and necrotic damage, and you pull the target 4 squares.',
  Effect: 'The burst creates a zone of killing cold that lasts until the end of your next turn. Any creature that starts its turn within the zone is slowed until the end of its next turn, and it takes 10 cold and necrotic damage.',
  'Sustain Minor': 'The zone persists, and you pull each enemy within the zone 1 square toward the origin of the zone\'s burst.',
});
const HALL = compileCard({
  id: 'ID_FMP_POWER_7187', name: 'Hall of Thunderous Battle', usage: 'Daily', action: 'Standard action', attackType: 'Close burst 2', keywords: 'Divine, Implement, Thunder, Zone',
  Target: 'Each enemy in burs', Attack: 'Wisdom vs. Fortitude', Hit: '2d6 + Wisdom modifier thunder damage, and you push the target a number of squares equal to your Intelligence modifier.',
  Effect: 'The burst creates a thundering zone that lasts until the end of your next turn. When you move, the zone moves with you, remaining centered on you. While within the zone, any ally gains a +2 power bonus to AC and Fortitude.',
  'Sustain Minor': 'The zone persists, and you push each enemy within it 1 square.',
});
const SNOWFALL = compileCard({
  id: 'ID_FMP_POWER_2404', name: 'Song of Sublime Snowfall', usage: 'Daily', action: 'Standard action', attackType: 'Area burst 2 within 10 squares', keywords: 'Arcane, Healing, Implement, Zone',
  Target: 'Each ally in burst', Effect: 'Each target regains hit points equal to your Charisma modifier. The burst creates a zone of difficult terrain for enemies that lasts until the end of your next turn. This difficult terrain also affects flying enemies.',
  'Sustain Minor': 'The zone persists, and each target within the zone regains hit points equal to your Charisma modifier.',
});
const FAR_REALM = compileCard({
  id: 'ID_FMP_POWER_13376', name: 'Far Realm\'s Embrace', usage: 'Daily', action: 'Standard action', attackType: 'Area burst 3 within 10 squares', keywords: 'Arcane, Implement, Psychic, Zone',
  'Primary Target': 'Each creature in burst', Hit: '2d6 + Intelligence modifier damage, and the primary target is restrained and takes ongoing 10 psychic damage (save ends both).',
  Effect: 'The burst creates a zone that lasts until the end of your next turn.',
  'Sustain Minor': 'You take 5 psychic damage and the zone persists.',
});
const DARKNESS = compileCard({
  id: 'ID_FMP_POWER_13804', name: 'Darkness', usage: 'Daily', action: 'Minor Action', attackType: 'Close burst 2', keywords: 'Arcane, Zone',
  Effect: 'The burst creates a zone that lasts until the end of your next turn. To creatures other than you, the zone is totally obscured and blocks line of sight.',
  'Sustain Minor': 'The zone persists until the end of your next turn. You must be in the zone to sustain it.',
});
const INVISIBILITY = compileCard({
  id: 'ID_FMP_POWER_1229', name: 'Invisibility', usage: 'Daily', action: 'Standard action', attackType: 'Ranged 5', keywords: 'Arcane, Illusion',
  Target: 'You or one creature', Effect: 'The target is invisible until the end of your next turn. If the target makes an attack, the invisibility ends.',
  'Sustain Standard': 'If the target is within 5 squares of you, the invisibility persists until the end of your next turn.',
});
const BURGEONING = compileCard({
  id: 'ID_FMP_POWER_11151', name: 'Burgeoning Reserves', usage: 'Daily', action: 'Standard action', attackType: 'Melee 1', keywords: 'Divine, Healing',
  Target: 'One dying ally', Effect: 'The target can spend a healing surge, and he or she gains regeneration 5 until the end of your next turn.',
  'Sustain Minor': 'The regeneration persists. You can sustain the regeneration only if the target is bloodied.',
});
const GAZE = compileCard({
  id: 'ID_FMP_POWER_14576', name: 'Bewitching Gaze', usage: 'Daily', action: 'Standard Action', attackType: 'Ranged 20', keywords: 'Arcane, Charm, Implement, Psychic',
  Target: 'One creature', Attack: 'Intelligence vs. Will', Hit: '2d10 + Intelligence modifier psychic damage, and the target is dominated until the end of your next turn. On the target\'s turn, you can command it to take a full set of actions (standard, move, and minor).',
  'Sustain Standard': 'You repeat the attack against the target. On a miss, the power ends.',
});
const DELIRIUM = compileCard({
  id: 'ID_FMP_POWER_1476', name: 'Curse of the Dark Delirium', usage: 'Daily', action: 'Standard action', attackType: 'Ranged 10', keywords: 'Arcane, Charm, Implement, Psychic',
  Target: 'One creature', Attack: 'Charisma vs. Will', Hit: '3d10 + Charisma modifier psychic damage.',
  // Prod prints this key with a leading space (" Sustain Standard"); the sheet reads both spellings (heroSetup.ts), the kit the plain one.
  'Sustain Standard': 'Repeat the attack against the target as long as the target is within range. On a miss, you can\'t sustain this power.',
});
const TERROR = compileCard({
  id: 'ID_FMP_POWER_11363', name: 'Spirit of Consuming Terror', usage: 'Daily', action: 'Standard action', attackType: 'Ranged 10', keywords: 'Divine, Implement, Psychic',
  Target: 'One creature', Attack: 'Wisdom vs. Will', Hit: '2d6 + Wisdom modifier psychic damage.',
  'Sustain Standard': 'Repeat the attack against the same or a different target.',
});
const CAST_IN_STONE = compileCard({
  id: 'ID_FMP_POWER_14534', name: 'Cast in Stone', usage: 'Encounter', action: 'Standard Action', attackType: 'Ranged 10', keywords: 'Divine, Implement',
  Target: 'One creature', Attack: 'Wisdom vs. Fortitude', Hit: 'The target is petrified until the end of your next turn.',
  'Sustain Standard': 'You repeat this attack against the same target, but only if the target is still petrified by this power.',
});
const WHIRLWIND = compileCard({
  id: 'ID_FMP_POWER_16305', name: 'Devastating Whirlwind', usage: 'Daily', action: 'Standard Action', attackType: 'Area burst 2 within 20 squares', keywords: 'Arcane, Implement, Zone',
  Target: 'Each creature in the burst', Attack: 'Intelligence vs. Fortitude', Hit: '2d8 + Intelligence modifier damage, and the target is immobilized and takes ongoing 15 damage (save ends both).',
  Effect: 'The burst creates a zone that lasts until the end of your next turn. Any creature that ends its turn in the zone takes 10 damage and falls prone.',
  'Sustain Standard': 'The zone persists until the end of your next turn, and you can repeat the attack against each creature in the zone, although this attack has no effect on a miss.',
});

const zoneOf = (d: PowerDef) => [...d.effect, ...d.hit].find(e => e.kind === 'zone') as Extract<Effect, { kind: 'zone' }>;
const noSustainNote = (c: { notAutomated: string[] }) => assert.ok(!c.notAutomated.some(n => /^Sustain:/.test(n)), JSON.stringify(c.notAutomated));
const decision = <K extends Decision['kind']>(r: { state: { pendingDecisions: Decision[] } }, kind: K) => r.state.pendingDecisions.find(d => d.kind === kind) as Extract<Decision, { kind: K }> | undefined;

describe('O-GRAMMAR-D — the Sustain lines compile', () => {
  it('move the zone / the conjuration: Plague of Frogs 1 square, Telekinetic Boost within range, Guardian Angel 5 squares, Tree of Creation to your square', () => {
    assert.deepEqual(PLAGUE.def.sustainSpec?.move, { squares: 1 }); noSustainNote(PLAGUE);
    assert.deepEqual(TK_BOOST.def.sustainSpec?.move, { squares: 'range' }); noSustainNote(TK_BOOST);
    assert.deepEqual(ANGEL.def.sustainSpec?.move, { squares: 5 }); noSustainNote(ANGEL);
    assert.deepEqual(TREE.def.sustainSpec?.move, { squares: 'range', toSelf: true });
    assert.deepEqual(TREE.def.sustainSpec?.requires, [{ kind: 'ownerInZone' }]);
    assert.deepEqual(zoneOf(TREE.def).onSustain?.map(e => [e.kind, (e as { who?: string }).who]), [['damage', 'eachEnemyInArea']]);
    noSustainNote(TREE);
  });

  it('the zone\'s creatures: Call of Letherna pulls each enemy 1, Hall pushes 1, Snowfall heals each ally; Far Realm\'s Embrace costs 5 psychic', () => {
    assert.deepEqual(zoneOf(LETHERNA.def).onSustain, [{ kind: 'forcedMove', move: 'pull', squares: 1, who: 'eachEnemyInArea' }]); noSustainNote(LETHERNA);
    assert.deepEqual(zoneOf(HALL.def).onSustain, [{ kind: 'forcedMove', move: 'push', squares: 1, who: 'eachEnemyInArea' }]); noSustainNote(HALL);
    assert.deepEqual(zoneOf(SNOWFALL.def).onSustain?.map(e => [e.kind, (e as { who?: string }).who]), [['heal', 'eachAllyInArea']]); noSustainNote(SNOWFALL);
    assert.equal(FAR_REALM.def.sustainSpec?.cost?.[0]?.kind, 'damage'); noSustainNote(FAR_REALM);
  });

  it('requirements: Darkness (in the zone), Invisibility (within 5, on the sustain clock), Burgeoning Reserves (bloodied)', () => {
    assert.deepEqual(DARKNESS.def.sustainSpec?.requires, [{ kind: 'ownerInZone' }]); noSustainNote(DARKNESS);
    assert.deepEqual(INVISIBILITY.def.sustainSpec?.requires, [{ kind: 'targetWithin', squares: 5 }]); noSustainNote(INVISIBILITY);
    const inv = INVISIBILITY.def.effect.find(e => e.kind === 'condition') as Extract<Effect, { kind: 'condition' }>;
    assert.deepEqual(inv.duration, { kind: 'sustained', action: 'standard' });
    assert.deepEqual(BURGEONING.def.sustainSpec?.requires, [{ kind: 'targetBloodied' }]); noSustainNote(BURGEONING);
  });

  it('repeat the attack: Bewitching Gaze (same, ends on a miss), Delirium (same, within range), Spirit of Consuming Terror (pick, a marker), Cast in Stone (still petrified)', () => {
    assert.deepEqual(GAZE.def.sustainSpec?.repeat, { target: 'same', endOnMiss: true }); noSustainNote(GAZE);
    assert.deepEqual(DELIRIUM.def.sustainSpec?.repeat, { target: 'same', endOnMiss: true });
    assert.deepEqual(DELIRIUM.def.sustainSpec?.requires, [{ kind: 'targetWithin', squares: 'range' }]); noSustainNote(DELIRIUM);
    assert.deepEqual(TERROR.def.sustainSpec?.repeat, { target: 'pick' });
    assert.ok(TERROR.def.effect.some(e => e.kind === 'sustainUse'), 'nothing of its own to keep up — the use is the marker'); noSustainNote(TERROR);
    assert.deepEqual(CAST_IN_STONE.def.sustainSpec?.requires, [{ kind: 'targetHas', condition: 'petrified' }]); noSustainNote(CAST_IN_STONE);
  });

  it('Devastating Whirlwind repeats its area attack from the zone\'s centre, no miss line', () => {
    const rep = zoneOf(WHIRLWIND.def).onSustain?.find(e => e.kind === 'secondaryAttack') as Extract<Effect, { kind: 'secondaryAttack' }> | undefined;
    assert.equal(rep?.who, 'atOrigin');
    assert.deepEqual(rep?.power.miss, []);
    assert.deepEqual(rep?.power.effect, [], 'the repeat lays no second zone');
    noSustainNote(WHIRLWIND);
  });
});

const hero = (powers: PowerDef[], over: Record<string, unknown> = {}) => pc('hero', { pos: { x: 6, y: 6, elev: 0 }, initiativeBonus: 30, maxHp: 60, powers, ...over });
const orc = (id: string, x: number, y: number, over: Record<string, unknown> = {}) => monster(id, { pos: { x, y, elev: 0 }, initiativeBonus: 0, maxHp: 80, controller: 'host', ...over });
const seats = { autoPlayerReactions: false };
const field = arena(24, 24);

describe('O-GRAMMAR-D — moving with the sustain (decision 1: the seat picks)', () => {
  it('Plague of Frogs: the seat gets a square pick within 1 of the centre (its own square = stay put); the zone moves there; 2 squares is refused', () => {
    const r = runner(encounter({ battlefield: field, combatants: [hero([PLAGUE.def]), orc('orc', 10, 10)], options: seats }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: PLAGUE.def.id, origin: { x: 6, y: 10 }, cells: [{ x: 6, y: 10 }] });
    const z0 = r.state.zones[0];
    assert.ok(z0.cells.includes('6,10'));
    r.endTurn(); r.untilTurn('hero');
    assert.equal(r.check({ type: 'Sustain', actorId: 'hero', effectId: z0.id, moveTo: { x: 8, y: 10 } }).legal, false, 'two squares is more than the line gives');
    r.do({ type: 'Sustain', actorId: 'hero', effectId: z0.id });
    const d = decision(r, 'areaAnchor');
    assert.ok(d?.relocate, 'a relocate window');
    assert.deepEqual(d!.options[0].cell, { x: 6, y: 10 }, 'staying put leads the list');
    assert.ok(d!.options.every(o => Math.max(Math.abs(o.cell.x - 6), Math.abs(o.cell.y - 10)) <= 1));
    r.do({ type: 'ChooseAreaAnchor', actorId: 'hero', decisionId: d!.id, cell: { x: 7, y: 10 } });
    const z1 = r.state.zones[0];
    assert.ok(z1.cells.includes('9,10') && !z1.cells.includes('4,10'), 'centred on 7,10 now');
    assert.equal(r.state.zones[0].duration.kind === 'sustain' && r.state.zones[0].duration.lastSustainedRound, r.state.round);
  });

  it('Plague of Frogs under the autopilot: the engine moves it onto the enemy', () => {
    const r = runner(encounter({ battlefield: field, combatants: [hero([PLAGUE.def]), orc('orc', 8, 10)] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: PLAGUE.def.id, origin: { x: 5, y: 10 }, cells: [{ x: 5, y: 10 }] });
    const id = r.state.zones[0].id;
    r.endTurn(); r.untilTurn('hero');
    r.do({ type: 'Sustain', actorId: 'hero', effectId: id });
    assert.ok(r.state.zones[0].cells.includes('8,10'), 'moved one square so the orc at 8,10 is inside');
    assert.ok(!r.state.pendingDecisions.length);
  });

  it('Guardian Angel: the conjuration moves up to 5 squares with the sustain (the seat\'s square)', () => {
    const r = runner(encounter({ battlefield: field, combatants: [hero([ANGEL.def]), orc('orc', 14, 14)], options: seats }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: ANGEL.def.id, origin: { x: 7, y: 6 }, cells: [{ x: 7, y: 6 }] });
    const cj = r.state.conjurations[0];
    assert.ok(cj, 'the angel stands');
    r.endTurn(); r.untilTurn('hero');
    r.do({ type: 'Sustain', actorId: 'hero', effectId: cj.id });
    const d = decision(r, 'areaAnchor');
    assert.equal(d?.relocate?.what, 'conjuration');
    r.do({ type: 'ChooseAreaAnchor', actorId: 'hero', decisionId: d!.id, cell: { x: 11, y: 6 } });
    assert.deepEqual(r.state.conjurations[0].cells, ['11,6']);
  });
});

describe('O-GRAMMAR-D — the zone\'s creatures, the cost, the requirements', () => {
  it('Hall of Thunderous Battle pushes each enemy in it 1 square from its centre; Far Realm\'s Embrace costs 5 psychic each sustain', () => {
    const r = runner(encounter({ battlefield: field, combatants: [hero([HALL.def, FAR_REALM.def]), orc('orc', 8, 6, { defenses: { ac: 40, fort: 40, ref: 40, will: 40 } })] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: HALL.def.id });
    r.endTurn(); r.untilTurn('hero');
    const hall = r.state.zones.find(z => z.label === 'Hall of Thunderous Battle')!;
    const before = r.at('orc').pos.x;
    r.do({ type: 'Sustain', actorId: 'hero', effectId: hall.id });
    assert.equal(r.at('orc').pos.x, before + 1, 'pushed one square away from the zone\'s centre');
  });

  it('Far Realm\'s Embrace: the user takes 5 psychic damage when it sustains the zone', () => {
    const r = runner(encounter({ battlefield: field, combatants: [hero([FAR_REALM.def]), orc('orc', 12, 12)] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: FAR_REALM.def.id, origin: { x: 10, y: 6 }, cells: [{ x: 10, y: 6 }] });
    r.endTurn(); r.untilTurn('hero');
    const hp = r.at('hero').hp;
    r.do({ type: 'Sustain', actorId: 'hero', effectId: r.state.zones[0].id });
    assert.equal(r.at('hero').hp, hp - 5);
  });

  it('Darkness: refused once the user has stepped out of the zone, with the printed reason', () => {
    const r = runner(encounter({ battlefield: field, combatants: [hero([DARKNESS.def]), orc('orc', 14, 14)] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: DARKNESS.def.id });
    const id = r.state.zones[0].id;
    r.endTurn(); r.untilTurn('hero');
    assert.equal(r.check({ type: 'Sustain', actorId: 'hero', effectId: id }).legal, true, 'inside: fine');
    r.do({ type: 'Move', actorId: 'hero', path: [{ x: 7, y: 6 }, { x: 8, y: 6 }, { x: 9, y: 6 }], mode: 'walk' });
    const res = r.check({ type: 'Sustain', actorId: 'hero', effectId: id });
    assert.equal(res.legal, false);
    assert.ok(res.reasons.some(x => /must be in the zone/.test(x)), res.reasons.join('; '));
  });

  it('Invisibility: an ally 4 squares off stays invisible past the end of the next turn when sustained; 7 squares off is refused; unsustained it ends', () => {
    const r = runner(encounter({ battlefield: field, combatants: [hero([INVISIBILITY.def]), pc('ally', { pos: { x: 9, y: 6, elev: 0 }, initiativeBonus: 20 }), orc('orc', 14, 14)] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: INVISIBILITY.def.id, targetIds: ['ally'] });
    const inv = r.at('ally').conditions.find(c => c.kind === 'invisible')!;
    assert.equal(inv.duration.kind, 'sustain');
    const v = view(r.state, 'hero');
    const mine = v.combatants.find(c => c.id === 'hero') as { sustainables?: Array<{ label: string }> };
    assert.deepEqual(mine.sustainables?.map(s => s.label), ['Invisibility'], 'the view offers one Sustain button');
    r.endTurn(); r.untilTurn('hero');
    r.do({ type: 'Sustain', actorId: 'hero', effectId: inv.id });
    r.endTurn(); r.untilTurn('hero');
    assert.ok(r.at('ally').conditions.some(c => c.kind === 'invisible'), 'still invisible after the end of the hero\'s next turn');
    r.state.combatants.ally.pos = { x: 13, y: 6, elev: 0 };
    const res = r.check({ type: 'Sustain', actorId: 'hero', effectId: inv.id });
    assert.equal(res.legal, false);
    assert.ok(res.reasons.some(x => /more than 5 squares/.test(x)), res.reasons.join('; '));
    r.endTurn(); r.untilTurn('hero');
    assert.ok(!r.at('ally').conditions.some(c => c.kind === 'invisible'), 'unsustained, it ended at the end of the hero\'s turn');
  });

  it('Burgeoning Reserves: refused once the ally is no longer bloodied', () => {
    const r = runner(encounter({ battlefield: field, combatants: [hero([BURGEONING.def]), pc('ally', { pos: { x: 7, y: 6, elev: 0 }, initiativeBonus: 20, maxHp: 40 }), orc('orc', 14, 14)] }));
    r.start();
    r.state.combatants.ally.hp = 0;
    r.state.combatants.ally.conditions.push({ id: 'dying-ally', kind: 'dying', sourceId: null, duration: { kind: 'untilEndOfEncounter' }, appliedRound: r.state.round, armed: true } as never);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: BURGEONING.def.id, targetIds: ['ally'] });
    const regen = r.at('ally').conditions.find(c => c.kind === 'regeneration')!;
    assert.equal(regen.duration.kind, 'sustain');
    r.state.combatants.ally.hp = 10;
    assert.equal(r.check({ type: 'Sustain', actorId: 'hero', effectId: regen.id }).legal, false, 'not on the hero\'s turn yet');
    r.endTurn(); r.untilTurn('hero');
    r.state.combatants.ally.hp = 10;
    assert.equal(r.check({ type: 'Sustain', actorId: 'hero', effectId: regen.id }).legal, true, 'bloodied: fine');
    r.state.combatants.ally.hp = 30;
    const res = r.check({ type: 'Sustain', actorId: 'hero', effectId: regen.id });
    assert.equal(res.legal, false);
    assert.ok(res.reasons.some(x => /not bloodied/.test(x)));
  });
});

describe('O-GRAMMAR-D — the attack repeated by the sustain', () => {
  it('Bewitching Gaze: a sustain repeats the attack on the dominated target at no further cost; a miss ends the power', () => {
    const r = runner(encounter({ battlefield: field, combatants: [hero([GAZE.def]), orc('orc', 10, 6, { defenses: { ac: 15, fort: 15, ref: 15, will: 15 } })] }));
    r.start();
    r.d20(18);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: GAZE.def.id, targetIds: ['orc'] });
    const dom = r.at('orc').conditions.find(c => c.kind === 'dominated')!;
    assert.equal(dom.duration.kind, 'sustain');
    r.endTurn(); r.untilTurn('hero');
    const hp = r.at('orc').hp;
    r.d20(19);
    r.do({ type: 'Sustain', actorId: 'hero', effectId: dom.id });
    assert.ok(r.at('orc').hp < hp, 'the repeated attack hit');
    assert.equal(r.at('hero').actions.standard, 0, 'the standard action of the sustain, nothing more');
    r.endTurn(); r.untilTurn('hero');
    const again = r.at('orc').conditions.find(c => c.kind === 'dominated')!;
    r.d20(2);
    r.do({ type: 'Sustain', actorId: 'hero', effectId: again.id });
    assert.ok(!r.at('orc').conditions.some(c => c.kind === 'dominated' && c.sourceLabel === 'Bewitching Gaze'), 'the miss ended the power');
  });

  it('Curse of the Dark Delirium: the marker keeps the use; out of range the sustain is refused', () => {
    const r = runner(encounter({ battlefield: field, combatants: [hero([DELIRIUM.def]), orc('orc', 10, 6)] }));
    r.start();
    r.d20(18);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: DELIRIUM.def.id, targetIds: ['orc'] });
    const marker = r.at('hero').conditions.find(c => c.data?.sustainUse)!;
    assert.deepEqual(marker.data?.sustainUse?.targetIds, ['orc']);
    r.endTurn(); r.untilTurn('hero');
    r.state.combatants.orc.pos = { x: 18, y: 6, elev: 0 };
    const res = r.check({ type: 'Sustain', actorId: 'hero', effectId: marker.id });
    assert.equal(res.legal, false);
    assert.ok(res.reasons.some(x => /more than 10 squares/.test(x)), res.reasons.join('; '));
  });

  it('Spirit of Consuming Terror: a seat picks the target of the repeated attack (or none); the autopilot keeps the same one', () => {
    const r = runner(encounter({ battlefield: field, combatants: [hero([TERROR.def]), orc('orc', 9, 6), orc('gob', 6, 9)], options: seats }));
    r.start();
    r.d20(18);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: TERROR.def.id, targetIds: ['orc'] });
    const marker = r.at('hero').conditions.find(c => c.data?.sustainUse)!;
    r.endTurn(); r.untilTurn('hero');
    r.do({ type: 'Sustain', actorId: 'hero', effectId: marker.id });
    const d = decision(r, 'chooseTarget');
    assert.ok(d?.canDecline);
    assert.equal(d!.candidates[0], 'orc', 'the same target leads');
    assert.ok(d!.candidates.includes('gob'));
    const hp = r.at('gob').hp;
    r.d20(19);
    r.do({ type: 'ChooseTarget', actorId: 'hero', decisionId: d!.id, targetId: 'gob' });
    assert.ok(r.at('gob').hp < hp, 'the goblin took the repeated attack');
  });

  it('Cast in Stone: sustained while the target is petrified by it, not once that is gone', () => {
    const r = runner(encounter({ battlefield: field, combatants: [hero([CAST_IN_STONE.def]), orc('orc', 10, 6)] }));
    r.start();
    r.d20(18);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: CAST_IN_STONE.def.id, targetIds: ['orc'] });
    const pet = r.at('orc').conditions.find(c => c.kind === 'petrified')!;
    r.endTurn(); r.untilTurn('hero');
    assert.equal(r.check({ type: 'Sustain', actorId: 'hero', effectId: pet.id }).legal, true, 'still petrified: fine');
    // The petrification IS what the use keeps up: once it is gone (a save, an effect) nothing is left to sustain.
    r.state.combatants.orc.conditions = r.state.combatants.orc.conditions.filter(c => c.id !== pet.id);
    assert.equal(r.check({ type: 'Sustain', actorId: 'hero', effectId: pet.id }).legal, false);
  });

  it('Spirit of Consuming Terror under the autopilot: the repeat goes to the same target, no window', () => {
    const r = runner(encounter({ battlefield: field, combatants: [hero([TERROR.def]), orc('orc', 9, 6), orc('gob', 7, 7)] }));
    r.start();
    r.d20(18);
    r.do({ type: 'UsePower', actorId: 'hero', powerId: TERROR.def.id, targetIds: ['orc'] });
    const marker = r.at('hero').conditions.find(c => c.data?.sustainUse)!;
    r.endTurn(); r.untilTurn('hero');
    const [orcHp, gobHp] = [r.at('orc').hp, r.at('gob').hp];
    r.d20(19);
    r.do({ type: 'Sustain', actorId: 'hero', effectId: marker.id });
    assert.ok(!r.state.pendingDecisions.length);
    assert.ok(r.at('orc').hp < orcHp && r.at('gob').hp === gobHp, 'the orc again, not the nearer goblin');
  });

  it('a replay of the same commands reproduces the moved zone and the repeated attack', () => {
    const play = () => {
      const r = runner(encounter({ battlefield: field, combatants: [hero([PLAGUE.def, GAZE.def]), orc('orc', 9, 10)] }));
      r.start();
      r.do({ type: 'UsePower', actorId: 'hero', powerId: PLAGUE.def.id, origin: { x: 5, y: 10 }, cells: [{ x: 5, y: 10 }] });
      r.endTurn(); r.untilTurn('hero');
      r.do({ type: 'Sustain', actorId: 'hero', effectId: r.state.zones[0].id });
      return { cells: [...r.state.zones[0].cells].sort(), hp: r.at('orc').hp };
    };
    assert.deepEqual(play(), play());
  });
});

// ── Item 3: forms ──────────────────────────────────────────────────────────────────────────────────────────────────────
const MARE = compileCard({
  id: 'ID_FMP_POWER_14566', name: 'Mare\'s Body', usage: 'Daily', action: 'Minor Action', attackType: 'Personal', keywords: 'Arcane, Polymorph, Transmutation',
  Effect: 'Until the end of the encounter, you transform your body from the waist down into the body of a creature with more than two legs, such as a horse, a lizard, or a giant spider. While in this form, you retain your equipment and gain +4 power bonus to speed. When you move willingly, you can choose one adjacent ally, and for each square you move you can pull that ally 1 square. Your size category also increases by one (from Medium to Large, for instance); however, your weapons do not grow, and when you use a close power, you must choose a single square in your space as its origin square. You can end this form as a minor action.',
});

describe('O-GRAMMAR-D #3 — forms', () => {
  it('Mare\'s Body compiles to a form with its printed minor-action end and +4 speed; no ally is pulled on the use (that was WRONG)', () => {
    const st = MARE.def.effect.find(e => e.kind === 'stance') as Extract<Effect, { kind: 'stance' }>;
    assert.equal(st?.form, 'form');
    assert.deepEqual(st?.duration, { kind: 'untilEvent', event: 'ends', who: 'owner', action: 'minor', also: 'encounter' });
    assert.ok(!MARE.def.effect.some(e => e.kind === 'forcedMove'), 'no pull made on the use');
    assert.ok(MARE.def.effect.some(e => e.kind === 'modifier' && (e as { modifier: { applies: string; value: number } }).modifier.applies === 'speed'));
    assert.ok(MARE.notAutomated.some(n => /^When you move willingly/.test(n)), 'the movement rider is said');
  });

  it('Mare\'s Body in play: leaving the form is a minor action on your turn', () => {
    const r = runner(encounter({ battlefield: field, combatants: [hero([MARE.def]), orc('orc', 14, 14)] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: MARE.def.id });
    const form = r.at('hero').conditions.find(c => c.kind === 'stance')!;
    assert.ok(form);
    r.endTurn(); r.untilTurn('hero');
    r.do({ type: 'EndEffect', actorId: 'hero', effectId: form.id });
    assert.equal(r.at('hero').actions.minor, 0, 'a minor action paid');
    assert.ok(!r.at('hero').conditions.some(c => c.kind === 'stance'));
  });

  it('a beast form no toggle card enters and no clock prices: leaving it is Wild Shape\'s minor action, and the log says why', () => {
    const bite = { ...MARE.def, id: 'beastly', name: 'Beastly Surge', action: 'minor' as const, effect: [{ kind: 'stance', label: 'beast', modifiers: [], form: 'form', sourcePower: 'Wild Shape' } as Effect] };
    const r = runner(encounter({ battlefield: field, combatants: [hero([bite]), orc('orc', 14, 14)] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: 'beastly' });
    const form = r.at('hero').conditions.find(c => c.kind === 'stance')!;
    r.endTurn(); r.untilTurn('hero');
    const ev = r.do({ type: 'EndEffect', actorId: 'hero', effectId: form.id });
    assert.equal(r.at('hero').actions.minor, 0, 'a minor action paid, not free');
    assert.ok(evs(ev, 'Note').some(n => /Wild Shape's rule/.test(n.text)), 'logged');
  });
});

// ── Persist-only lines on a card that keeps nothing else up ─────────────────────────────────────────────────────────────
const FLY = compileCard({
  id: 'ID_FMP_POWER_1215', name: 'Fly', usage: 'Daily', action: 'Standard action', attackType: 'Personal', keywords: 'Arcane',
  Effect: 'You gain a fly speed of 8 until the end of your next turn. When the fly speed ends, you float to the ground without taking falling damage.',
  'Sustain Minor': 'The fly speed persists until the end of your next turn.',
});

describe('O-GRAMMAR-D — "The effect persists" on a card with no zone or conjuration', () => {
  it('Fly: the fly speed rides the sustain clock — a Sustain button exists and keeps it; unsustained it ends as before', () => {
    const mm = FLY.def.effect.find(e => e.kind === 'moveMode') as { duration?: unknown };
    assert.deepEqual(mm.duration, { kind: 'sustained', action: 'minor' });
    assert.ok(!FLY.def.effect.some(e => e.kind === 'sustainUse'), 'no marker for a persist-only line');
    const r = runner(encounter({ battlefield: field, combatants: [hero([FLY.def]), orc('orc', 20, 20)] }));
    r.start();
    r.do({ type: 'UsePower', actorId: 'hero', powerId: FLY.def.id });
    const fly = () => r.at('hero').conditions.find(c => c.sourceLabel === 'Fly' && c.duration.kind === 'sustain');
    const inst = fly()!;
    assert.ok(inst, 'on the sustain clock');
    const v = view(r.state, 'hero');
    assert.deepEqual((v.combatants.find(c => c.id === 'hero') as { sustainables?: Array<{ label: string }> }).sustainables?.map(s => s.label), ['Fly']);
    r.endTurn(); r.untilTurn('hero');
    r.do({ type: 'Sustain', actorId: 'hero', effectId: inst.id });
    r.endTurn(); r.untilTurn('hero');
    assert.ok(fly(), 'sustained: still flying after the end of the next turn');
    r.endTurn(); r.untilTurn('hero');
    assert.ok(!fly(), 'not sustained: ended at the end of the hero\'s turn');
  });
});
