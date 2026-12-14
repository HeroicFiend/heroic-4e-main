/**
 * 0.8.353 (lane T-WALLS2, items 1 and 2): the template bar's confirm, second pass.
 *  1. A card whose target line COUNTS creatures ("One creature in burst", "one creature in the wall") and whose Effect lays
 *     a zone or a wall is placed with no target when nobody it could target stands in the squares ("Place"); with creatures
 *     there, the pick comes from them, and more chips than the card takes say "Pick N of M" instead of an engine refusal.
 *  2. A BY-HAND table (no engine, no compiled card) reads the printed card: a wall card, the Zone keyword, or an Effect that
 *     creates a zone / conjures a wall → "Place" on empty squares too.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { templateConfirm, countCap, printedLaysArea, printedCounted } from '../../packages/client/src/proving/templateConfirm.ts';
import { dmViewRow } from '../../packages/client/src/proving/tableMonsters.ts';
import { dmTemplateCommand } from '../../packages/client/src/proving/tableTemplates.ts';
import { monsterSetupFrom } from '../../packages/shared/src/combat/compileMonster.ts';
import { arena, encounter, evs, pc, runner } from '../../packages/shared/tests/combat/harness.ts';
import type { Monster, MonsterPower } from '../../packages/shared/src/monsterTypes.ts';

describe('templateConfirm — counted lines (item 1)', () => {
  it('a counted card that lays an area with nobody it could target in the squares: "Place"', () => {
    assert.deepEqual(templateConfirm({ cells: 9, selected: 0, attack: true, laysArea: true, counted: true, eligible: 0, max: 1 }), { label: 'Place', disabled: false });
    assert.deepEqual(templateConfirm({ cells: 0, selected: 0, attack: true, laysArea: true, counted: true, eligible: 0, max: 1 }), { label: 'Place', disabled: true });
  });
  it('with a creature in the squares the pick is asked for (chips switched off: disabled), one picked: a roll', () => {
    assert.deepEqual(templateConfirm({ cells: 9, selected: 0, attack: true, laysArea: true, counted: true, eligible: 2, max: 1 }), { label: 'Roll vs 0 targets', disabled: true });
    assert.deepEqual(templateConfirm({ cells: 9, selected: 1, attack: true, laysArea: true, counted: true, eligible: 2, max: 1 }), { label: 'Roll vs 1 target', disabled: false });
  });
  it('more chips than the card takes: "Pick 1 of 3", disabled (the engine would refuse the whole use)', () => {
    assert.deepEqual(templateConfirm({ cells: 9, selected: 3, attack: true, laysArea: true, counted: true, eligible: 3, max: 1 }), { label: 'Pick 1 of 3', disabled: true });
    assert.deepEqual(templateConfirm({ cells: 9, selected: 2, attack: true, laysArea: false, counted: true, eligible: 2, max: 2 }), { label: 'Roll vs 2 targets', disabled: false });
  });
  it('a card that lays nothing keeps the old rule; "eligible" unknown keeps the old rule', () => {
    assert.deepEqual(templateConfirm({ cells: 9, selected: 0, attack: true, laysArea: false, counted: true, eligible: 0, max: 1 }), { label: 'Roll vs 0 targets', disabled: true });
    assert.deepEqual(templateConfirm({ cells: 9, selected: 0, attack: true, laysArea: true, counted: true }), { label: 'Roll vs 0 targets', disabled: true });
  });
  it('countCap reads the engine count', () => {
    assert.equal(countCap({ count: 'one' }), 1);
    assert.equal(countCap({ count: 'two' }), 2);
    assert.equal(countCap({ count: 3 }), 3);
    assert.equal(countCap({ count: 'each' }), undefined);
  });
});

describe('printedLaysArea / printedCounted — the by-hand table (item 2)', () => {
  it('a wall card, the Zone keyword, or an Effect that creates a zone or conjures a wall lays an area', () => {
    assert.equal(printedLaysArea({ keywords: [], effectLine: null }, 'wall'), true);
    assert.equal(printedLaysArea({ keywords: ['Primal', 'Zone'], effectLine: null }, 'areaBurst'), true);
    assert.equal(printedLaysArea({ keywords: ['Arcane'], effectLine: 'The burst creates a zone of storm spirits that lasts until the end of the encounter.' }, 'areaBurst'), true);
    assert.equal(printedLaysArea({ keywords: ['Arcane'], effectLine: 'You conjure a wall of fire that lasts until the end of your next turn.' }, 'areaBurst'), true);
  });
  it('a plain burst lays nothing (Hit and Miss lines are not read)', () => {
    assert.equal(printedLaysArea({ keywords: ['Arcane', 'Fire'], effectLine: null }, 'areaBurst'), false);
    assert.equal(printedLaysArea({ keywords: ['Arcane'], effectLine: 'You slide the target 1 square.' }, 'closeBlast'), false);
  });
  it('a counted printed line', () => {
    assert.equal(printedCounted('One creature in burst'), true);
    assert.equal(printedCounted('One, two, or three enemies in burst'), true);
    assert.equal(printedCounted('Each creature in the wall'), false);
    assert.equal(printedCounted(null), false);
  });
  it('the by-hand bar: a wall card on empty squares is "Place"', () => {
    const facts = { laysArea: printedLaysArea({ keywords: [], effectLine: null }, 'wall'), counted: printedCounted('Each creature in the wall') };
    assert.deepEqual(templateConfirm({ cells: 6, selected: 0, attack: true, ...facts, eligible: 0 }), { label: 'Place', disabled: false });
  });
});

/** A monster card with a counted line whose Effect lays a zone (the shape of the PC "One creature in burst" family). */
const STORM = {
  id: 'power-1', sortOrder: 1, name: 'Storm Spirits', actionType: 'standard', usage: 'encounter', keywords: ['zone'],
  attackType: 'area', range: 'Area burst 1 within 10', targets: 'One creature in burst', attackBonus: 10, defense: 'Will',
  hitDamage: '2d8 + 4 damage',
  effect: 'The burst creates a zone that lasts until the end of the encounter. The zone is difficult terrain.',
};
const SHAMAN = {
  id: 'shaman', name: 'Storm Shaman', level: 7, role: 'controller', groupRole: 'standard', origin: 'natural', type: 'humanoid', size: 'medium', keywords: [],
  abilities: { str: 12, con: 14, dex: 14, int: 12, wis: 18, cha: 10 }, hp: 78, bloodiedValue: 39, ac: 21, fortitude: 18, reflex: 19, will: 20,
  speed: 6, speedModifiers: [], initiative: 5, actionPoints: 0, savingThrows: 0, resistances: [], immunities: [], vulnerabilities: [],
  perception: 9, senses: [], languages: [], skills: {}, equipment: [], alignment: 'unaligned', xp: 300, tags: [],
  createdBy: 'test', createdAt: 0, updatedAt: 0, traits: [], powers: [STORM] as unknown as MonsterPower[],
} as unknown as Monster;

describe('the DM places a counted zone card on empty squares (dmTemplateCommand)', () => {
  const table = () => {
    const r = runner(encounter({ battlefield: arena(16, 12), combatants: [
      { ...monsterSetupFrom(SHAMAN, { id: 'tok-shaman', pos: { x: 2, y: 5, elev: 0 }, alerted: true, controller: 'host' }), initiativeBonus: 20 } as never,
      pc('kael', { pos: { x: 12, y: 5, elev: 0 }, initiativeBonus: 10, maxHp: 200 }),
    ] }));
    r.start();
    return r;
  };
  it('nobody in the burst: an Attack with no target, legal, the zone is laid', () => {
    const r = table();
    const row = dmViewRow(r.state, 'tok-shaman')!.powers!.find(p => p.name === 'Storm Spirits')!;
    assert.equal(row.laysArea, true);
    const cells = [{ x: 5, y: 2 }, { x: 6, y: 2 }, { x: 7, y: 2 }, { x: 5, y: 3 }, { x: 6, y: 3 }, { x: 7, y: 3 }, { x: 5, y: 4 }, { x: 6, y: 4 }, { x: 7, y: 4 }];
    const res = dmTemplateCommand(r.state, 'tok-shaman', row.id, { cells, wallCells: [], anchor: null, selectedIds: [] });
    assert.ok('command' in res, 'refusal' in res ? res.refusal : '');
    assert.equal((res.command as { targetIds?: string[] }).targetIds, undefined);
    const out = r.do(res.command);
    assert.equal(evs(out, 'ZoneCreated').length, 1);
  });
  it('Kael in the burst and two creatures there with no chip on: still asks for the pick', () => {
    const r = table();
    r.state.combatants.kael.pos = { x: 6, y: 3, elev: 0 };
    const row = dmViewRow(r.state, 'tok-shaman')!.powers!.find(p => p.name === 'Storm Spirits')!;
    const cells = [{ x: 5, y: 2 }, { x: 6, y: 2 }, { x: 7, y: 2 }, { x: 5, y: 3 }, { x: 6, y: 3 }, { x: 7, y: 3 }, { x: 5, y: 4 }, { x: 6, y: 4 }, { x: 7, y: 4 }];
    const res = dmTemplateCommand(r.state, 'tok-shaman', row.id, { cells, wallCells: [], anchor: null, selectedIds: [] });
    // One creature of the card's side inside: the lone pick (the old rule) — Kael.
    assert.ok('command' in res);
    assert.deepEqual((res.command as { targetIds?: string[] }).targetIds, ['kael']);
  });
});

describe('VttPage wires it', () => {
  const src = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  it('the bar passes the chips and the count; a by-hand table reads the printed card', () => {
    assert.match(src, /eligible: s\.eligibleIds\.length,/);
    const fn = src.match(/function aoeEngineCardFacts\(powerId: string[^)]*\)[\s\S]*?\n\}/);
    assert.ok(fn);
    assert.match(fn![0], /printedLaysArea\(t\.power, t\.parsed\.form\)/);
    assert.match(fn![0], /max: countCap\(row\?\.targets\)/);
  });
  it('the seat\'s confirm places a counted card with nobody in it (no target) when the card lays its area', () => {
    const fn = src.match(/async function provingConfirmTemplate[\s\S]*?\n\}/);
    assert.ok(fn);
    assert.match(fn![0], /else if \(lone\.length === 0 && vp\.laysArea\) targetIds = undefined;/);
  });
  it('the by-hand confirm says where an empty placement went', () => {
    assert.match(src, /placed on \$\{placedSquares\} square/);
  });
});

describe('item 6 — the floating bars in a delve (source pins; the headless phone runs are in the lane report)', () => {
  const src = readFileSync('packages/client/src/pages/VttPage.vue', 'utf8');
  it('the map-bottom variable is set in a delve too, measured to the top of the phone bottom stack', () => {
    assert.match(src, /\.\.\.\(vttMapBottom\.value != null \? \{ '--vtt-map-bottom': `\$\{vttMapBottom\.value\}px` \} : \{\}\),/);
    assert.match(src, /if \(isProving\.value && window\.innerWidth < 768\) edge = delveStackTop\(/);
    assert.match(src, /function delveStackTop\(mid: number, bottom: number\): number/);
  });
  it('the targeting bar and the companion strip stand on that edge in an engine page; the strip steps aside while placing', () => {
    assert.match(src, /'vtt-page--engine': isProving, 'vtt-page--targeting': !!aoeTargeting\.state\.value/);
    assert.match(src, /\.vtt-page--engine \.aoe-bar \{ bottom: calc\(var\(--vtt-map-bottom, 44px\) \+ 8px\); \}/);
    assert.match(src, /\.vtt-page--engine\.vtt-page--targeting \.cbar \{ display: none; \}/);
    assert.match(src, /\.vtt-page--engine \.cbar \{ bottom: calc\(var\(--vtt-map-bottom, 124px\) \+ 8px\); \}/);
  });
});
