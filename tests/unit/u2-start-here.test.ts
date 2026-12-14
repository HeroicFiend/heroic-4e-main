/**
 * Update 2, wave 1 ("Start here"): the small rules of the first five minutes of a table — the Add to the map dialog
 * (utils/addToMap.ts), Start a fight and the three steps (utils/startFight.ts) — and source pins for how the table
 * page wires them (the page itself needs a browser: scripts/qa-tmp/u2-start-here.mjs).
 *
 * Run: node --import tsx --test tests/unit/u2-start-here.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { clampCount, filterMonsters, monsterLine, MAX_PER_ADD } from '../../packages/client/src/utils/addToMap.js';
import { creaturesHint, fightReadinessLine, tableSteps, tableStepsKey } from '../../packages/client/src/utils/startFight.js';

const read = (p: string): string => fs.readFileSync(p, 'utf8').replace(/\r\n/g, '\n');

describe('Update 2 — a monster on one line', () => {
  it('level, kind, role, size, hit points', () => {
    assert.equal(monsterLine({ name: 'Ogre', level: 8, role: 'brute', groupRole: 'elite', size: 'large', hp: 222 }), 'Level 8 Elite Brute · Large · 222 HP');
  });
  it('a standard Medium monster says neither word', () => {
    assert.equal(monsterLine({ name: 'Goblin Warrior', level: 1, role: 'skirmisher', groupRole: 'standard', size: 'medium', hp: 29 }), 'Level 1 Skirmisher · 29 HP');
  });
  it('a minion reads like its stat block', () => {
    assert.equal(monsterLine({ name: 'Kobold Minion', level: 1, role: 'skirmisher', groupRole: 'minion', size: 'small', hp: 1 }), 'Level 1 Minion Skirmisher · Small · 1 HP');
  });
  it('missing facts are left out, not printed as blanks', () => {
    assert.equal(monsterLine({ name: 'Thing', level: 3 }), 'Level 3');
  });
});

describe('Update 2 — the dialog\'s filters and counts', () => {
  const list = [
    { name: 'Orc Raider', level: 3, groupRole: 'standard' }, { name: 'Goblin Cutter', level: 1, groupRole: 'minion' },
    { name: 'Ogre', level: 8, groupRole: 'elite' }, { name: 'Bugbear', level: 5 }, { name: 'Aboleth', level: 17, groupRole: 'solo' },
  ];
  it('no filter: everything, lowest level first', () => {
    assert.deepEqual(filterMonsters(list, {}).map(m => m.name), ['Goblin Cutter', 'Orc Raider', 'Bugbear', 'Ogre', 'Aboleth']);
  });
  it('a level range keeps what is inside it, ends included; a blank end is open', () => {
    assert.deepEqual(filterMonsters(list, { levelMin: 3, levelMax: 8 }).map(m => m.name), ['Orc Raider', 'Bugbear', 'Ogre']);
    assert.deepEqual(filterMonsters(list, { levelMin: 6, levelMax: null }).map(m => m.name), ['Ogre', 'Aboleth']);
    assert.deepEqual(filterMonsters(list, { levelMin: Number.NaN, levelMax: 1 }).map(m => m.name), ['Goblin Cutter'], 'an emptied number box is no bound');
  });
  it('a kind keeps that kind; a monster that names none is a standard one', () => {
    assert.deepEqual(filterMonsters(list, { role: 'standard' }).map(m => m.name), ['Orc Raider', 'Bugbear']);
    assert.deepEqual(filterMonsters(list, { role: 'solo' }).map(m => m.name), ['Aboleth']);
  });
  it('the list handed in is not reordered', () => {
    filterMonsters(list, {});
    assert.equal(list[0].name, 'Orc Raider');
  });
  it('one press adds from 1 to 20', () => {
    assert.equal(clampCount(0), 1); assert.equal(clampCount(-3), 1); assert.equal(clampCount(4.9), 4);
    assert.equal(clampCount(500), MAX_PER_ADD); assert.equal(clampCount('x'), 1); assert.equal(clampCount(undefined), 1);
  });
});

describe('Update 2 — Start a fight says what is on the map', () => {
  it('characters and monsters', () => {
    assert.equal(fightReadinessLine({ heroes: 4, monsters: 5, allies: 0 }), 'On this map: 4 characters and 5 monsters with a stat block.');
  });
  it('one of each, an ally, and tokens the engine cannot seat', () => {
    assert.equal(fightReadinessLine({ heroes: 1, monsters: 1, allies: 1 }, 2), 'On this map: 1 character, 1 monster with a stat block and 1 ally (and 2 tokens without a stat block, which only a fight by hand can track).');
  });
});

describe('Update 2 — the three steps of a new table', () => {
  it('no map: the map is next, nothing is done', () => {
    assert.deepEqual(tableSteps({ hasMap: false, heroes: 0, others: 0, fightOn: false }), { done: { map: false, creatures: false, start: false }, next: 'map' });
  });
  it('a map and nobody on it: creatures are next', () => {
    assert.equal(tableSteps({ hasMap: true, heroes: 0, others: 0, fightOn: false }).next, 'creatures');
  });
  it('the party alone, or the monsters alone, is not yet a fight', () => {
    assert.equal(tableSteps({ hasMap: true, heroes: 4, others: 0, fightOn: false }).next, 'creatures');
    assert.equal(tableSteps({ hasMap: true, heroes: 0, others: 3, fightOn: false }).next, 'creatures');
  });
  it('both sides on the map: start is next', () => {
    const s = tableSteps({ hasMap: true, heroes: 4, others: 3, fightOn: false });
    assert.deepEqual(s.done, { map: true, creatures: true, start: false });
    assert.equal(s.next, 'start');
  });
  it('a fight running: all done', () => {
    assert.equal(tableSteps({ hasMap: true, heroes: 4, others: 3, fightOn: true }).next, null);
  });
  it('tokens left over from a map that is gone do not count as creatures on it', () => {
    assert.equal(tableSteps({ hasMap: false, heroes: 4, others: 3, fightOn: false }).done.creatures, false);
  });
  it('the Creatures step says what is still missing', () => {
    assert.equal(creaturesHint({ heroes: 0, others: 0 }), 'Add the party and the monsters');
    assert.equal(creaturesHint({ heroes: 0, others: 2 }), 'Add the party');
    assert.equal(creaturesHint({ heroes: 3, others: 0 }), 'Add the monsters');
    assert.equal(creaturesHint({ heroes: 1, others: 5 }), '1 character, 5 other creatures');
  });
  it('"hide" is remembered per campaign', () => {
    assert.notEqual(tableStepsKey('a'), tableStepsKey('b'));
  });
});

describe('Update 2 — the table page wires them (source pins)', () => {
  const page = read('packages/client/src/pages/VttPage.vue');
  it('the empty table is the three choices, not "No map loaded"', () => {
    assert.doesNotMatch(page, /<p>No map loaded<\/p>/);
    assert.match(page, /<TableStart\s+v-else-if="!activeMapId && !loading"/);
    assert.match(page, /@blank="createBlankGridMap"\s+@generate="createGeneratedMap"\s+@import="openMapImportPicker"/);
  });
  it('a blank grid and a generated dungeon take the import\'s own road: saved to My Maps, shared, loaded', () => {
    assert.match(page, /async function putNewMapOnTable\(data: EditorMapData, name: string\): Promise<void> \{\s*const mapId = await createEditorMap\(data\);[\s\S]{0,120}await addAndLoadMap\(mapId, name\);/);
    assert.match(page, /backgroundImageUrl: null,\s*\}\)\);\s*await putNewMapOnTable\(data, name\);/);
    assert.match(page, /const \{ generatedTableMap \} = await import\('\.\.\/proving\/tableGeneratedMap\.js'\);/);
  });
  it('the Add Token form is gone; the dialog\'s three kinds are wired', () => {
    assert.ok(!fs.existsSync('packages/client/src/components/vtt/AddTokenModal.vue'));
    assert.doesNotMatch(page, /<AddTokenModal/);
    assert.match(page, /@add-monster="onAddMonsterToMap"\s+@add-character="placePartyCharacter"\s+@add-marker="onAddMarkerToMap"/);
  });
  it('an encounter is no longer laid along the top row from the corner', () => {
    assert.doesNotMatch(page, /x: col % store\.gridWidth/);
    assert.match(page, /const nextSpot = placementCursor\((reserved)?\);/);
    assert.match(page, /const spot = (square \?\? )?nextSpot\(CREATURE_SIZE_CELLS\[spawnSize\] \?\? 1\);/);
  });
  it('on a map that has floor tiles, a creature is placed on floor', () => {
    assert.match(page, /\.\.\.\(hasFloor \? \{ allowed: \(x: number, y: number\) => !!tiles\[`\$\{x\},\$\{y\}`\] \} : \{\}\),/);
  });
  it('Start a fight offers the engine and by hand, and by hand opens a NEW tracker only when none is running', () => {
    assert.match(page, /@engine="startFightOnEngine"\s+@by-hand="startFightByHand"/);
    assert.match(page, /const wasOn = !!initiative\.encounter\.value\?\.active;\s+await initiative\.addCombatants\(tableRowsForTokens\(monsters\), \{ newEncounter: !wasOn \}\);/);
  });
  it('the steps are the DM\'s, at a by-hand campaign table, until hidden', () => {
    assert.match(page, /<TableSteps\s+v-if="isDm && !isProving && !loading && !tableStepsHidden"/);
  });
  it('the watcher that hides the steps is set up AFTER the table engine it reads (a setup-order crash blanked the table once before)', () => {
    const engineAt = page.indexOf('const tableEngine = useTableEngine({');
    const watchAt = page.indexOf('watch(tableFightOn,');
    assert.ok(engineAt > 0 && watchAt > engineAt, `tableEngine at ${engineAt}, watcher at ${watchAt}`);
    assert.equal(page.split('watch(tableFightOn,').length - 1, 1, 'and there is only the one');
  });
});
