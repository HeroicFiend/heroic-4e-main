/**
 * F-TABLE (0.8.348): "Run with the engine" at a campaign table — the conversion from what a campaign table holds
 * (a map editor map, monster tokens with stat blocks, character tokens, live character docs) to an engine setup,
 * and the write-back at End. packages/client/src/proving/tableSetup.ts.
 *
 * Run: node --import tsx --test tests/unit/table-engine-setup.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createEncounter, execute } from '../../packages/shared/src/combat/engine.ts';
import { seededRng } from '../../packages/shared/src/combat/rng.ts';
import type { Monster, MonsterPower } from '../../packages/shared/src/monsterTypes.ts';
import { pc, power } from '../../packages/shared/tests/combat/harness.ts';
import {
  liveConditionCommands, liveToPcSetup, tableControllerFor, tableEncounterSetup, tableEngineOptions, tableForgeInput,
  tableTokenWriteBack, tableWriteBack, type TableMapSnapshot, type TableTokenLike,
} from '../../packages/client/src/proving/tableSetup.ts';

function kobold(name = 'Kobold Skirmisher', hp = 27): Monster {
  return {
    id: 'mm-kobold', name, level: 1, role: 'skirmisher', groupRole: 'standard',
    origin: 'natural', type: 'humanoid', size: 'small', keywords: ['reptile'],
    abilities: { str: 8, con: 11, dex: 16, int: 6, wis: 10, cha: 6 },
    hp, bloodiedValue: Math.floor(hp / 2), ac: 15, fortitude: 11, reflex: 14, will: 13,
    speed: 6, speedModifiers: [], initiative: 5, actionPoints: 0, savingThrows: 0,
    resistances: [], immunities: [], vulnerabilities: [],
    perception: 0, senses: [], languages: [], skills: {},
    equipment: [], alignment: 'evil', xp: 100, tags: [],
    createdBy: 'test', createdAt: 0, updatedAt: 0,
    powers: [
      { id: 'p1', name: 'Spear', actionType: 'standard', usage: 'at-will', keywords: ['weapon'], sortOrder: 0, basic: true,
        range: 'Melee 1', attackType: 'melee', attackBonus: 6, defense: 'AC', hitDamage: '1d8 damage', targets: 'One creature' },
    ] as unknown as MonsterPower[],
    traits: [],
  } as unknown as Monster;
}

const CS = 64;
/** A 10×8 map: a wall segment down x=5 from y=0 to y=4 (a closed door at y=2 on it), one wall tile, one difficult
 *  marker, and painted floor only in the top-left corner (the rest unpainted — a campaign map's tiles are art). */
function map(over: Partial<TableMapSnapshot> = {}): TableMapSnapshot {
  return {
    width: 10, height: 8, cellSize: CS,
    tiles: { '0,0': 'floor:stone', '1,0': 'floor:stone', '9,7': 'wall:stone' },
    walls: [{ id: 'w1', x1: 5 * CS, y1: 0, x2: 5 * CS, y2: 4 * CS }],
    doors: [{ id: 'd1', wallId: 'w1', position: 2.5 * CS, state: 'closed' }],
    terrainMarkers: [{ cell: '3,6', type: 'difficult' }],
    blockedCells: ['8,1'],
    ...over,
  };
}

const heroTok: TableTokenLike = { id: 'tok-hero', name: 'Aria', x: 1, y: 1, characterId: 'char-aria', ownerId: 'u-player', isPlayerControlled: true };
const monTok = (id: string, x: number, y: number, extra: Partial<TableTokenLike> = {}): TableTokenLike =>
  ({ id, name: `Kobold ${id}`, x, y, size: 'small', monsterData: JSON.stringify(kobold()), currentHp: 27, maxHp: 27, ...extra });

test('the map converts through the delve converter as an OPEN field: unpainted squares are floor, wall tiles and blocking objects block', () => {
  const input = tableForgeInput(map(), [heroTok, monTok('m1', 7, 2)]);
  assert.deepEqual(input.tiles, {}, 'a campaign map\'s painted tiles are art, never the floor rule');
  const blocking = (input.terrainMarkers ?? []).filter(m => m.type === 'blocking').map(m => m.cell).sort();
  assert.deepEqual(blocking, ['8,1', '9,7']);
  assert.deepEqual(input.rooms, []);
  assert.deepEqual(input.tokens.map(t => t.id), ['m1'], 'only the monster rides the converter; heroes are compiled from their sheets');
});

test('walls, doors and terrain reach the engine battlefield; monsters come from their stat blocks at the token\'s HP, run by the DM', () => {
  const hero = pc('tok-hero', { name: 'Aria', controller: 'player:u-player', pos: { x: 1, y: 1, elev: 0 }, characterId: 'char-aria' } as never);
  const res = tableEncounterSetup({
    map: map(), tokens: [heroTok, monTok('m1', 7, 2, { currentHp: 12 }), monTok('m2', 7, 5)], heroes: [hero], seed: 11, reactionWindowMs: 8000,
  });
  const bf = res.setup.battlefield;
  assert.equal(bf.width, 10);
  assert.ok((bf.walls ?? []).length >= 3, 'the wall down x=5 is edge segments');
  assert.equal(bf.doors.length, 1);
  assert.equal(bf.doors[0].state, 'closed');
  assert.ok(bf.difficult.includes('3,6'));
  assert.ok(bf.blocked.includes('9,7') && bf.blocked.includes('8,1'));
  assert.ok(!bf.blocked.includes('4,4'), 'an unpainted square is open floor');
  assert.deepEqual(res.enemyIds.sort(), ['m1', 'm2']);
  const m1 = res.setup.combatants.find(c => c.id === 'm1')!;
  assert.equal(m1.controller, 'host', 'the DM runs the monsters by hand by default');
  assert.equal((m1 as { hp?: number }).hp, 12, 'the token\'s current hit points, not the stat block\'s');
  assert.equal(res.setup.options.mode, 'table');
  assert.equal(res.setup.options.exploration, false);
  assert.equal(res.setup.options.autoWipe, false, 'RAW death saves at a table');
  assert.equal(res.setup.options.knockOutPolicy, 'ask');
});

test('a map with no walls is an open field', () => {
  const res = tableEncounterSetup({
    map: map({ walls: [], doors: [], tiles: {}, terrainMarkers: [], blockedCells: [] }),
    tokens: [monTok('m1', 4, 4)], heroes: [pc('h', { pos: { x: 0, y: 0, elev: 0 } })], seed: 1, reactionWindowMs: 0,
  });
  assert.equal((res.setup.battlefield.walls ?? []).length, 0);
  assert.equal(res.setup.battlefield.blocked.length, 0);
});

test('a token at 0 HP is left out with its reason; allies sit on the party side for the brain', () => {
  const res = tableEncounterSetup({
    map: map(), heroes: [pc('h', { pos: { x: 0, y: 0, elev: 0 } })], seed: 1, reactionWindowMs: 0,
    tokens: [monTok('down', 7, 2, { currentHp: 0 }), monTok('ok', 7, 5), monTok('pal', 2, 2, { alignment: 'ally' })],
  });
  assert.deepEqual(res.enemyIds, ['ok']);
  assert.deepEqual(res.skipped.map(s => [s.id, s.why]), [['down', 'at 0 hit points']]);
  assert.deepEqual(res.allyIds, ['pal']);
  const pal = res.setup.combatants.find(c => c.id === 'pal')!;
  assert.equal(pal.side, 'party');
  assert.equal(pal.controller, 'brain');
});

test('the engine rolls initiative for everyone at once: the table is in combat from the start', () => {
  const res = tableEncounterSetup({
    map: map(), heroes: [pc('tok-hero', { pos: { x: 1, y: 1, elev: 0 }, controller: 'player:u-player' })],
    tokens: [heroTok, monTok('m1', 7, 2), monTok('m2', 7, 5)], seed: 5, reactionWindowMs: 0,
  });
  const s0 = createEncounter(res.setup);
  const started = execute(s0, { type: 'StartEncounter', actorId: 'host' }, seededRng(3));
  assert.equal(started.legality.legal, true);
  assert.equal(started.state.phase, 'combat');
  assert.deepEqual([...started.state.order].sort(), ['m1', 'm2', 'tok-hero']);
  assert.ok(started.state.order.every(id => typeof started.state.initiative[id] === 'number'));
});

test('a hero is its controlling player\'s seat; the DM\'s own character is the host\'s', () => {
  assert.equal(tableControllerFor('u-player', 'u-dm'), 'player:u-player');
  assert.equal(tableControllerFor('u-dm', 'u-dm'), 'host');
});

test('the LIVE character: hit points, temp HP, surges spent and powers already used come from the live doc', () => {
  const enc = power({ name: 'Tide of Iron', usage: { kind: 'encounter' } } as never);
  const base = pc('h', { maxHp: 40, surges: 9, powers: [enc] });
  const out = liveToPcSetup(base, { currentHp: 22, tempHp: 5, surgesUsed: 3, powersUsed: { [enc.id]: true, 'not-on-the-engine-sheet': true } });
  assert.equal(out.hp, 22);
  assert.equal(out.tempHp, 5);
  assert.equal(out.surgesUsed, 3);
  assert.deepEqual(out.expendedPowerIds, [enc.id], 'only ids the engine sheet carries');
  const s = createEncounter({ seed: 1, battlefield: tableEncounterSetup({ map: map(), tokens: [], heroes: [], seed: 1, reactionWindowMs: 0 }).setup.battlefield, combatants: [out], objects: [], options: tableEngineOptions(0) });
  const c = s.combatants.h;
  assert.equal(c.hp, 22);
  assert.equal(c.tempHp, 5);
  assert.equal(c.surges, 6);
  assert.equal(c.powers.find(p => p.def.id === enc.id)?.expended, true);
  assert.equal(liveToPcSetup(base, null), base, 'no live doc: the sheet as built');
});

// Update 2 (W1-MAGE): the by-hand table marks the spell prepared from a spellbook slot (`prepared:<id>` beside the
// per-card use counts); an engine seat built from that table sits down with the same choice.
test('the LIVE character: the table’s prepared spells are the seat’s choices of the day', () => {
  const group = 'spellbook:burning|icy';
  const burning = { ...power({ name: 'Burning Hands', usage: { kind: 'encounter' } } as never), variantGroup: group, groupChoice: 'burning' };
  const icy = { ...power({ name: 'Icy Terrain', usage: { kind: 'encounter' } } as never), variantGroup: group, groupChoice: 'icy' };
  const base = pc('h', { maxHp: 40, surges: 9, powers: [burning, icy] });
  const out = liveToPcSetup(base, { powerUsesSpent: { 'prepared:icy': 1, 'prepared:not-on-this-sheet': 1, [burning.id]: 0 } });
  assert.deepEqual(out.groupChoices, { [group]: 'icy' });
  assert.equal(liveToPcSetup(base, { powerUsesSpent: { 'prepared:icy': 0 } }).groupChoices, undefined, 'a cleared mark is no choice');
  const s = createEncounter({ seed: 1, battlefield: tableEncounterSetup({ map: map(), tokens: [], heroes: [], seed: 1, reactionWindowMs: 0 }).setup.battlefield, combatants: [out], objects: [], options: tableEngineOptions(0) });
  assert.deepEqual(s.combatants.h.usage.chosen, { [group]: 'icy' });
});

test('plain conditions and ongoing damage on the live doc are re-applied once the fight starts', () => {
  const cmds = liveConditionCommands('h', { conditions: ['dazed', 'prone', 'marked', 'bloodied'], saveEnds: ['dazed'], ongoingDamage: [{ amount: 5, type: 'fire' }] });
  assert.equal(cmds.length, 3, 'dazed + prone + the ongoing; a mark needs its marker and is left');
  const res = tableEncounterSetup({
    map: map(), heroes: [pc('h', { pos: { x: 1, y: 1, elev: 0 } })], tokens: [monTok('m1', 7, 2)], seed: 3, reactionWindowMs: 0,
  });
  let s = execute(createEncounter(res.setup), { type: 'StartEncounter', actorId: 'host' }, seededRng(1)).state;
  for (const cmd of cmds) {
    const r = execute(s, cmd, seededRng(2));
    assert.equal(r.legality.legal, true, JSON.stringify(r.legality.reasons));
    s = r.state;
  }
  const kinds = s.combatants.h.conditions.map(c => `${c.kind}:${c.duration.kind}`).sort();
  assert.ok(kinds.includes('dazed:saveEnds'));
  assert.ok(kinds.some(k => k.startsWith('prone:')));
  assert.ok(kinds.includes('ongoing:saveEnds'));
});

test('End writes back hit points, surges, lasting conditions and the merged used powers; engine:false hands the sheet back', () => {
  const enc = power({ name: 'Tide of Iron', usage: { kind: 'encounter' } } as never);
  const res = tableEncounterSetup({
    map: map(), heroes: [pc('h', { maxHp: 40, surges: 9, powers: [enc], pos: { x: 1, y: 1, elev: 0 }, characterId: 'char-h' } as never)],
    tokens: [monTok('m1', 7, 2)], seed: 3, reactionWindowMs: 0,
  });
  let s = execute(createEncounter(res.setup), { type: 'StartEncounter', actorId: 'host' }, seededRng(1)).state;
  s = execute(s, { type: 'SetHp', actorId: 'host', targetId: 'h', hp: 17, tempHp: 4 }, seededRng(1)).state;
  s = execute(s, { type: 'ApplyEffect', actorId: 'host', targetId: 'h', effect: { kind: 'condition', condition: 'slowed', duration: 'saveEnds', who: 'target' } }, seededRng(1)).state;
  s = execute(s, { type: 'ApplyEffect', actorId: 'host', targetId: 'h', effect: { kind: 'condition', condition: 'dazed', duration: 'eont', who: 'target' } }, seededRng(1)).state;
  const h = { ...s.combatants.h, surges: 7, powers: s.combatants.h.powers.map(p => ({ ...p, expended: p.def.id === enc.id })) };
  const patch = tableWriteBack(h, { powersUsed: { 'item-power-the-engine-does-not-model': true } });
  assert.equal(patch.currentHp, 17);
  assert.equal(patch.tempHp, 4);
  assert.equal(patch.surgesUsed, 2);
  // 0.8.366 (fix lane F1): the end of a fight ends save-ends and end-of-turn conditions alike (PHB p.278, as the engine's own
  // end of an encounter does) — the verifier's creature walked into the next fight still Slowed.
  assert.deepEqual(patch.conditions, [], 'nothing timed outlasts the fight');
  assert.deepEqual(patch.saveEnds, []);
  assert.deepEqual(patch.powersUsed, { 'item-power-the-engine-does-not-model': true, [enc.id]: true });
  assert.equal(patch.engine, false);
  // A monster's token stops at 0; a dying hero keeps the negative total.
  assert.equal(tableTokenWriteBack({ ...s.combatants.m1, hp: -4 }).currentHp, 0);
  assert.equal(tableTokenWriteBack({ ...s.combatants.h, hp: -4 }).currentHp, -4);
});

// ── Update 2 (C4): the sheet's per-card counters go in and come back ───────────────────────────────────────────

const emptyField = () => tableEncounterSetup({ map: map(), tokens: [], heroes: [], seed: 1, reactionWindowMs: 0 }).setup.battlefield;

test('C4: a card with several uses sits down with what the sheet has left; spent out, it sits down used', () => {
  const lay = power({ name: 'Lay on Hands', usage: { kind: 'daily', usesAbility: 'wis' } } as never);
  const word = power({ name: 'Healing Word', usage: { kind: 'encounter', uses: 2 } } as never);
  const once = power({ name: 'Brute Strike', usage: { kind: 'daily' } } as never);
  // Wisdom 16: three a day.
  const base = pc('h', { powers: [lay, word, once], abilities: { str: 16, con: 14, dex: 10, int: 10, wis: 16, cha: 14 } });
  const out = liveToPcSetup(base, { powerUsesSpent: { [lay.id]: 1, [word.id]: 2, [once.id]: 1, 'prepared:x': 1, 'consumed:potion': 2, 'not-on-the-sheet': 1 } });
  assert.deepEqual(out.powerUsesSpent, { [lay.id]: 1, [word.id]: 2 }, 'only cards that count uses; marks and stock are not uses');
  const s = createEncounter({ seed: 1, battlefield: emptyField(), combatants: [out], objects: [], options: tableEngineOptions(0) });
  const by = (id: string) => s.combatants.h.powers.find(p => p.def.id === id)!;
  assert.equal(by(lay.id).usesLeft, 2);
  assert.equal(by(lay.id).expended, false);
  assert.equal(by(word.id).usesLeft, 0);
  assert.equal(by(word.id).expended, true, 'both uses gone on the sheet: the card is used');
  assert.equal(by(once.id).usesLeft, undefined, 'a one-use card has no count');
  assert.equal(by(once.id).expended, false);
  // No counters: as before.
  const fresh = createEncounter({ seed: 1, battlefield: emptyField(), combatants: [liveToPcSetup(base, {})], objects: [], options: tableEngineOptions(0) });
  assert.equal(fresh.combatants.h.powers.find(p => p.def.id === lay.id)!.usesLeft, 3);
});

test('C4: End writes the uses spent and the spellbook choice back, and keeps what it does not model', () => {
  const group = 'spellbook:burning|icy';
  const burning = { ...power({ name: 'Burning Hands', usage: { kind: 'daily' } } as never), variantGroup: group, groupChoice: 'burning' };
  const icy = { ...power({ name: 'Icy Terrain', usage: { kind: 'daily' } } as never), variantGroup: group, groupChoice: 'icy' };
  const lay = power({ name: 'Lay on Hands', usage: { kind: 'daily', usesAbility: 'wis' } } as never);
  const word = power({ name: 'Healing Word', usage: { kind: 'encounter', uses: 2 } } as never);
  const hero = pc('h', { powers: [burning, icy, lay, word], abilities: { str: 10, con: 14, dex: 10, int: 18, wis: 16, cha: 10 } });
  const s = createEncounter({ seed: 1, battlefield: emptyField(), combatants: [hero], objects: [], options: tableEngineOptions(0) });
  const h0 = s.combatants.h;
  // The fight: Icy Terrain cast (the slot's spell of the day), Lay on Hands twice, Healing Word both times.
  const h = {
    ...h0,
    usage: { ...h0.usage, chosen: { [group]: 'icy' } },
    powers: h0.powers.map(p => p.def.id === icy.id ? { ...p, expended: true }
      : p.def.id === lay.id ? { ...p, usesLeft: 1 }
      : p.def.id === word.id ? { ...p, usesLeft: 0, expended: true } : p),
  };
  const before = { powersUsed: {}, powerUsesSpent: { [word.id]: 1, 'consumed:potion': 2, 'prepared:some-other-slot': 1 } };
  const patch = tableWriteBack(h, before) as { powersUsed: Record<string, boolean>; powerUsesSpent: Record<string, number> };
  assert.deepEqual(patch.powersUsed, { [icy.id]: true, [word.id]: true });
  assert.deepEqual(patch.powerUsesSpent, {
    'consumed:potion': 2, 'prepared:some-other-slot': 1,   // kept as they were
    [lay.id]: 2,                                            // two of three spent
    'prepared:icy': 1,                                      // the spell of the day in that slot
  }, 'Healing Word spent out is `powersUsed` alone (its partial count is dropped)');
  // …and the table that sits down from that sheet next has the same day: the twin is not prepared.
  const again = liveToPcSetup(hero, patch);
  assert.deepEqual(again.groupChoices, { [group]: 'icy' });
  assert.deepEqual(again.powerUsesSpent, { [lay.id]: 2 });
  assert.deepEqual(again.expendedPowerIds?.sort(), [icy.id, word.id].sort());
  // A card back to full (a short rest inside the run) loses its count.
  const rested = tableWriteBack({ ...h, powers: h.powers.map(p => p.def.id === lay.id ? { ...p, usesLeft: 3 } : p) }, { powerUsesSpent: { [lay.id]: 1 } }) as { powerUsesSpent: Record<string, number> };
  assert.equal(lay.id in rested.powerUsesSpent, false);
});
