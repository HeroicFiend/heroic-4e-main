/**
 * Update 2 (C1, C2): "the table plays the monsters" as a way to start a fight, the one switch for every monster, and
 * what a fight the table runs does not do — said where it starts, and true.
 *
 * Run: node --import tsx --test tests/unit/u2-table-rules.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import {
  defaultMonstersBy, tableEncounterSetup, tableForgeInput, MONSTERS_BY_KEY,
  type TableMapSnapshot, type TableTokenLike,
} from '../../packages/client/src/proving/tableSetup.js';
import { monsterHands } from '../../packages/client/src/proving/tableMonsters.js';
import { TABLE_RULES_LIMITS } from '../../packages/client/src/utils/startFight.js';

const read = (p: string): string => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

const kobold = JSON.stringify({
  id: 'monster-kobold', name: 'Kobold Skirmisher', level: 1, role: 'Skirmisher', size: 'Small', xp: 100,
  hp: 27, bloodied: 13, initiative: 5, speed: '6',
  defenses: { ac: 15, fortitude: 11, reflex: 14, will: 13 },
  abilities: { str: 8, con: 11, dex: 16, int: 6, wis: 10, cha: 15 },
  powers: [{ name: 'Spear', action: 'standard', usage: 'at-will', isBasic: true, type: 'melee', attackBonus: 6, defense: 'AC', hit: '1d8 damage.' }],
});
const map: TableMapSnapshot = { width: 12, height: 10, cellSize: 64, tiles: {}, walls: [], doors: [], terrainMarkers: [] };
const tok = (id: string, x: number, more: Partial<TableTokenLike> = {}): TableTokenLike => ({
  id, name: `Kobold ${id}`, x, y: 3, monsterData: kobold, currentHp: 27, maxHp: 27, ...more,
} as TableTokenLike);
const hero = { id: 'tok-hero', kind: 'pc', name: 'Aria', side: 'party', controller: 'host', pos: { x: 2, y: 2, elev: 0 } } as never;

describe('Update 2 (C1) — who plays the monsters at the start', () => {
  it('the DM, unless the start says the table', () => {
    const base = { map, tokens: [tok('tok-a', 6), tok('tok-b', 7)], heroes: [hero], seed: 7, reactionWindowMs: 0, hostUid: 'dm' };
    const byDm = tableEncounterSetup(base);
    const byTable = tableEncounterSetup({ ...base, monstersBy: 'table' });
    const ctl = (r: ReturnType<typeof tableEncounterSetup>): string[] => r.setup.combatants.filter(c => r.enemyIds.includes(c.id)).map(c => c.controller);
    assert.deepEqual(ctl(byDm), ['host', 'host']);
    assert.deepEqual(ctl(byTable), ['brain', 'brain']);
    assert.equal(byTable.enemyIds.length, 2);
  });
  it('a monster seated away on another floor follows the same choice; the party side is never touched by it', () => {
    const r = tableEncounterSetup({
      map, tokens: [tok('tok-a', 6), tok('tok-ally', 4, { alignment: 'ally' } as Partial<TableTokenLike>)], heroes: [hero], seed: 7, reactionWindowMs: 0, hostUid: 'dm',
      floor: 0, awayTokens: [{ ...tok('tok-up', 5), floor: 1 }], monstersBy: 'table',
    });
    const byId = new Map(r.setup.combatants.map(c => [c.id, c]));
    assert.equal(byId.get('tok-up')?.controller, 'brain');
    assert.equal((byId.get('tok-up') as { away?: number }).away, 1);
    assert.equal(byId.get('tok-ally')?.controller, 'brain', 'an unowned ally was the table\'s already');
    assert.equal(byId.get('tok-hero')?.controller, 'host');
  });
  it('the dialog opens on the last choice made here; with none, on the table for a table of one', () => {
    assert.equal(defaultMonstersBy(null, true), 'table');
    assert.equal(defaultMonstersBy(null, false), 'dm');
    assert.equal(defaultMonstersBy('dm', true), 'dm');
    assert.equal(defaultMonstersBy('table', false), 'table');
    assert.equal(defaultMonstersBy('nonsense', false), 'dm');
    assert.equal(MONSTERS_BY_KEY, 'heroic4e_table_monsters_by');
  });
  it('the choice reaches the engine from the dialog', () => {
    const dialog = read('packages/client/src/components/vtt/StartFightDialog.vue');
    assert.match(dialog, /@choose="emit\('engine', monstersBy\)"/);
    assert.match(dialog, /const monstersBy = ref<MonstersBy>\(defaultMonstersBy\(remembered\(\), !!props\.solo\)\);/);
    const page = read('packages/client/src/pages/VttPage.vue');
    assert.match(page, /const ok = await tableEngine\.start\(\{ monstersBy \}\);/);
    assert.match(page, /:solo="tableFightSolo"/);
    const engine = read('packages/client/src/composables/useTableEngine.ts');
    assert.match(engine, /hostUid: uid, floor, awayTokens, monstersBy \}\);/);
  });
});

describe('Update 2 (C1) — the one switch for every monster', () => {
  it('says who is playing them in one line', () => {
    const row = (brain: boolean, dead = false) => ({ brain, dead });
    assert.equal(monsterHands([row(true), row(true), row(true)]).line, 'the table plays all 3');
    assert.equal(monsterHands([row(false), row(false)]).line, 'you play both');
    assert.equal(monsterHands([row(false)]).line, 'you play it');
    assert.equal(monsterHands([row(false), row(true), row(false)]).line, 'you play 2, the table 1');
    assert.equal(monsterHands([row(true, true)]).line, 'none left');
    assert.deepEqual({ ...monsterHands([row(true), row(false), row(false, true)]), line: '' }, { total: 2, byTable: 1, byHand: 1, line: '' });
  });
  it('each hand-off is its own SetController in the record; the party\'s creatures and the dead are left alone', () => {
    const engine = read('packages/client/src/composables/useTableEngine.ts');
    const at = engine.indexOf('async function setAllBrains');
    const body = engine.slice(at, engine.indexOf('\n  }\n', at));
    assert.match(body, /c\.kind !== 'pc' && c\.kind !== 'object' && c\.side !== 'party' && !c\.status\.dead && !c\.status\.removed/);
    assert.match(body, /if \(await dmSend\(\{ type: 'SetController', actorId: 'host', targetId: id, controller: want \}\)\) changed \+= 1;/);
  });
  it('the Encounters panel opens the same Start a fight (the old second door is gone)', () => {
    const page = read('packages/client/src/pages/VttPage.vue');
    assert.match(page, /data-testid="run-with-engine-open" @click="openStartFight">Start a fight<\/UiButton>/);
    assert.doesNotMatch(page, /RunWithEngineButton/);
    assert.equal(fs.existsSync('packages/client/src/components/vtt/RunWithEngineButton.vue'), false);
  });
});

describe('Update 2 (C2) — what the table does not do is said at the start, and is true', () => {
  it('the dialog lists the limits under the first choice', () => {
    const dialog = read('packages/client/src/components/vtt/StartFightDialog.vue');
    assert.match(dialog, /<summary>What the table does not do yet<\/summary>\s*<ul>\s*<li v-for="l in TABLE_RULES_LIMITS" :key="l">\{\{ l \}\}<\/li>/);
    assert.equal(TABLE_RULES_LIMITS.length, 3);
  });
  it('traps: the table hands the converter none, and a trap token is not a creature of the fight', () => {
    assert.match(TABLE_RULES_LIMITS[0], /^Traps and hazards on the map are not run\./);
    const trap = { ...tok('tok-trap', 8), trapData: '{"name":"Pit"}' } as TableTokenLike;
    assert.deepEqual(tableForgeInput(map, [tok('tok-a', 6), trap]).traps, []);
    const engine = read('packages/client/src/composables/useTableEngine.ts');
    assert.match(engine, /t\.alignment !== 'ally' && !t\.trapData && /, 'a trap token is not counted as a monster');
  });
  it('a token without a stat block stays out', () => {
    assert.match(TABLE_RULES_LIMITS[2], /^A token without a stat block stays out of the fight\./);
    const plain = { id: 'tok-plain', name: 'Villager', x: 9, y: 3 } as TableTokenLike;
    const r = tableEncounterSetup({ map, tokens: [tok('tok-a', 6), plain], heroes: [hero], seed: 1, reactionWindowMs: 0 });
    assert.ok(!r.setup.combatants.some(c => c.id === 'tok-plain'));
  });
  it('the three things the old hint said were missing are not on the list (they were built in 0.8.351)', () => {
    const all = TABLE_RULES_LIMITS.join(' ');
    assert.doesNotMatch(all, /fog|other floors|reactions/i);
  });
});
