/**
 * Foundry importer (beta).
 *
 * tests/data/foundry holds small made-up documents written for this test in
 * the shape the importer reads (dnd4e system actors with embedded items):
 * an NPC, a player character and a hazard. The "sample" tests below pin the
 * importer against them, and they run in every copy of the repository.
 *
 * tests/data/foundry-real holds documents taken from the dnd4e system's own
 * compendium packs. That project has its own licence, so those files are
 * kept out of the public copy; the "real pack" tests run only when they are
 * present and skip otherwise. Their pinned values are what the pack files
 * actually carry.
 *
 * The journal and scene tests build their documents inline.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  mapNpcActor, mapScene, parseFoundryExport, isFoundryExport,
  sheetNumber, speedOf, skillTotal, sensesOf,
} from '../../packages/client/src/utils/foundryImport.js';
import { calculateXP } from '../../packages/client/src/engine/monsterMath.js';
import { needsFiles } from './helpers/needs-files.ts';

const here = path.dirname(fileURLToPath(import.meta.url));
const sampleDir = path.join(here, '../data/foundry');
const realDir = path.join(here, '../data/foundry-real');
const loadSample = (f: string) => JSON.parse(fs.readFileSync(path.join(sampleDir, f), 'utf8'));
const loadReal = (f: string) => JSON.parse(fs.readFileSync(path.join(realDir, f), 'utf8'));

const REAL_NPC = 'tests/data/foundry-real/npc-badger.json';
const REAL_PC = 'tests/data/foundry-real/npc-steve-example.json';
const REAL_HAZARD = 'tests/data/foundry-real/npc-snappy-trappy.json';

// ── NPC → Monster ───────────────────────────────────────────────────────────

test('sample NPC maps faithfully', () => {
  const m = mapNpcActor(loadSample('sample-npc-brute.json'));
  assert.equal(m.name, 'Sample Brute');
  assert.equal(m.level, 3);
  assert.equal(m.role, 'brute');
  assert.equal(m.groupRole, 'standard');
  assert.equal(m.size, 'small'); // "sm" through the size map
  assert.equal(m.hp, 52);
  assert.equal(m.hpOverride, 52);
  assert.equal(m.ac, 15);
  assert.equal(m.fortitude, 16);
  assert.equal(m.reflex, 13);
  assert.equal(m.will, 12);
  assert.equal(m.initiative, 2);
  assert.equal(m.abilities.str, 16);
  // printed exp, not derived: the sample's 160 is deliberately not the table value
  assert.notEqual(calculateXP(3, 'standard'), 160);
  assert.equal(m.xp, 160);
  assert.equal(m.powers.length, 1, 'weapon and feat items do not become powers');
  const strike = m.powers.find(p => p.name === 'Sample Strike')!;
  assert.equal(strike.usage, 'at-will');
  assert.equal(strike.attackBonus, 8); // resolved flat formula "8"
  assert.equal(strike.defense, 'AC');
  assert.equal(strike.hitDamage, '1d8 + 4');
  assert.ok(strike.isBasicAttack);
  assert.equal(m.traits.length, 1, 'features become traits');
  assert.equal(m.traits[0].name, 'Sample Trait');
});

test('real pack NPC maps faithfully', needsFiles(REAL_NPC), () => {
  const m = mapNpcActor(loadReal('npc-badger.json'));
  assert.equal(m.name, 'Badger');
  assert.equal(m.level, 2);
  assert.equal(m.role, 'brute');
  assert.equal(m.groupRole, 'standard');
  assert.equal(m.size, 'tiny');
  assert.equal(m.hp, 44);
  assert.equal(m.hpOverride, 44);
  assert.equal(m.ac, 13);
  assert.equal(m.fortitude, 13);
  assert.equal(m.reflex, 12);
  assert.equal(m.will, 10);
  assert.equal(m.initiative, 3);
  assert.equal(m.abilities.str, 14);
  assert.equal(m.xp, 125); // printed exp, not derived
  const bite = m.powers.find(p => p.name === 'Bite')!;
  assert.equal(bite.usage, 'at-will');
  assert.equal(bite.attackBonus, 7); // resolved flat formula "7"
  assert.equal(bite.defense, 'AC');
  assert.equal(bite.hitDamage, '1d6 + 5');
  assert.ok(bite.isBasicAttack);
  assert.ok(m.traits.length >= 1, 'features become traits');
});

// ── Where the sheet keeps its numbers (0.8.369) ─────────────────────────────
// Before 0.8.369 the importer read speed and passive Perception as bare numbers. The system keeps them as objects,
// so every imported creature had speed 6 and Perception +0, and no skill or sense that the sheet only works out.

/** A made-up NPC document in the system's shape: level 6, Dexterity 16, Wisdom 14. */
const npcDoc = (system: Record<string, unknown>) => ({
  name: 'Sample Scout',
  type: 'NPC',
  system: {
    details: { level: 6, role: { primary: 'skirmisher', secondary: 'standard' } },
    abilities: {
      str: { value: 12 }, con: { value: 13 }, dex: { value: 16 }, int: { value: 10 }, wis: { value: 14 }, cha: { value: 8 },
    },
    attributes: { hp: { max: 70 } },
    ...system,
  },
  items: [],
});

test('a plain NPC sheet: the typed numbers are the creature\'s numbers', () => {
  const m = mapNpcActor(npcDoc({
    advancedCals: false,
    attributes: { hp: { max: 70 }, init: { value: 0, base: 9 } },
    defences: {
      ac: { value: 10, base: 20 }, fort: { value: 10, base: 18 }, ref: { value: 10, base: 19 }, wil: { value: 10, base: 17 },
    },
    movement: { base: { value: 6, base: 7 }, walk: { value: 0 } },
    passive: { pasprc: { value: 0 } },
    skills: {
      prc: { value: 0, base: 10, training: 0, ability: 'wis' },
      stl: { value: 0, base: 11, training: 0, ability: 'dex' },
      ath: { value: 0, base: 0, training: 0, ability: 'str' },
    },
    senses: { special: { custom: '', lv: { value: true, range: '' }, dv: { value: false, range: '' } }, notes: '' },
  }));
  assert.equal(m.speed, 7);
  assert.equal(m.perception, 10);
  assert.deepEqual(m.skills, { perception: 10, stealth: 11 }, 'a skill nobody typed is not listed');
  assert.equal(m.initiative, 9);
  assert.deepEqual([m.ac, m.fortitude, m.reflex, m.will], [20, 18, 19, 17]);
  assert.deepEqual(m.senses, ['Low-light vision']);
});

test('an NPC with advanced calculations: skills and Perception are worked out as the sheet does', () => {
  const m = mapNpcActor(npcDoc({
    advancedCals: true,
    attributes: { hp: { max: 70 }, init: { value: 8, base: 0 } },
    defences: {
      ac: { value: 20, base: 10 }, fort: { value: 18, base: 10 }, ref: { value: 19, base: 10 }, wil: { value: 10, base: 10 },
    },
    movement: { base: { value: 8, base: 6 }, walk: { value: 0 } },
    passive: { pasprc: { value: 0 } },
    skills: {
      prc: { value: 0, base: 0, training: 5, ability: 'wis' },   // 3 (half level) + 2 (Wisdom) + 5
      stl: { value: 0, base: 2, training: 5, ability: 'dex' },   // 3 + 3 (Dexterity) + 5 + 2
      ath: { value: 0, base: 0, training: 0, ability: 'str' },   // untrained: not on the statblock
      arc: { value: 0, base: 0, training: 8 },                   // no ability named: Arcana uses Intelligence; 3 + 0 + 8
    },
    senses: {
      special: { custom: 'Scent', dv: { value: true, range: '' }, tr: { value: true, range: 5 }, bs: { value: false, range: 10 } },
      notes: 'sees in magical darkness',
    },
  }));
  assert.equal(m.speed, 8, 'the worked-out speed, when the typed one is still the default');
  assert.equal(m.perception, 10);
  assert.deepEqual(m.skills, { perception: 10, stealth: 13, arcana: 11 });
  assert.equal(m.initiative, 8);
  assert.deepEqual([m.ac, m.fortitude, m.reflex, m.will], [20, 18, 19, 10]);
  assert.deepEqual(m.senses, ['Darkvision', 'Tremorsense 5', 'Scent', 'sees in magical darkness']);
});

test('an advanced NPC without Perception training still has a Perception score', () => {
  const m = mapNpcActor(npcDoc({
    advancedCals: true,
    skills: { prc: { value: 0, base: 0, training: 0, ability: 'wis' } },
  }));
  assert.equal(m.perception, 5, 'half level 3 + Wisdom 2');
  assert.deepEqual(m.skills, {}, 'and Perception is not listed as a trained skill');
  assert.equal(m.speed, 6, 'no movement in the document: the default');
  assert.equal(m.initiative, 3, 'no initiative in the document: the Dexterity modifier');
});

test('older files with bare numbers still read as before', () => {
  const m = mapNpcActor(npcDoc({
    movement: { base: 7 },
    passive: { pasprc: 15 },
    skills: { ath: { value: 12 }, ste: { value: 9 } },
    defences: { ac: { value: 21 }, fort: { value: 17 }, ref: { value: 19 }, wil: { value: 16 } },
    attributes: { hp: { max: 70 }, init: { value: 6 } },
    senses: { notes: 'low-light vision' },
  }));
  assert.equal(m.speed, 7);
  assert.equal(m.perception, 5);
  assert.deepEqual(m.skills, { athletics: 12, stealth: 9 });
  assert.equal(m.initiative, 6);
  assert.deepEqual([m.ac, m.fortitude, m.reflex, m.will], [21, 17, 19, 16]);
  assert.deepEqual(m.senses, ['low-light vision']);
});

test('sheetNumber: which of the typed and the worked-out number is read', () => {
  // (document value, advanced calculations?, the system's default, our fallback)
  assert.equal(sheetNumber(14, false, 10, 99), 14, 'a bare number');
  assert.equal(sheetNumber({ value: 10, base: 17 }, false, 10, 99), 17, 'plain sheet: the typed one');
  assert.equal(sheetNumber({ value: 17, base: 10 }, true, 10, 99), 17, 'advanced sheet: the worked-out one');
  assert.equal(sheetNumber({ value: 15, base: 10 }, false, 10, 99), 15, 'the typed one still at its default gives way');
  assert.equal(sheetNumber({ value: 10, base: 15 }, true, 10, 99), 15, 'and so does a worked-out one');
  assert.equal(sheetNumber({ value: 10, base: 10 }, false, 10, 99), 10, 'both at the default: the default');
  assert.equal(sheetNumber({ value: 12 }, false, 10, 99), 12, 'only one of the two in the file');
  assert.equal(sheetNumber({}, false, 10, 99), 99);
  assert.equal(sheetNumber(undefined, true, 10, 99), 99);
  assert.equal(sheetNumber({ value: 'x', base: NaN }, true, 10, 99), 99, 'not numbers');
});

test('speedOf: typed speed, worked-out speed, older shapes', () => {
  assert.equal(speedOf({ base: { value: 4, base: 4 } }), 4);
  assert.equal(speedOf({ base: { value: 6, base: 5 } }), 5, 'typed, even when the worked-out one is the default');
  assert.equal(speedOf({ base: { value: 8, base: 6 } }), 8, 'worked out, when the typed one is the default');
  assert.equal(speedOf({ base: { value: 0, base: 0 } }), 0, 'an immobile creature keeps its 0');
  assert.equal(speedOf({ base: { base: 7 } }), 7);
  assert.equal(speedOf({ base: {}, walk: { value: 5 } }), 5, 'only a walking speed in the file');
  assert.equal(speedOf({ base: 7 }), 7, 'a bare number');
  assert.equal(speedOf({}), 6);
  assert.equal(speedOf(undefined), 6);
});

test('skillTotal: a plain sheet, an advanced sheet, and a skill the document says nothing about', () => {
  const plain = { advanced: false, level: 6, abilities: { wis: 14, dex: 16, int: 10 } };
  const advanced = { ...plain, advanced: true };
  assert.equal(skillTotal('prc', { base: 9, training: 5 }, plain), 9, 'plain: what was typed, training is not added');
  assert.equal(skillTotal('prc', { value: 12 }, plain), 12, 'plain, older file: the stored total');
  assert.equal(skillTotal('prc', { value: 0, base: 0 }, plain), null);
  assert.equal(skillTotal('prc', { value: 0, base: 0 }, plain, true), 0, 'asked for regardless');
  assert.equal(skillTotal('prc', { training: 5, ability: 'wis' }, advanced), 10);
  assert.equal(skillTotal('prc', { training: 8, base: 1, ability: 'wis' }, advanced), 14);
  assert.equal(skillTotal('stl', { training: 5 }, advanced), 11, 'no ability named: the skill\'s own (Dexterity)');
  assert.equal(skillTotal('prc', { training: 0, base: 0 }, advanced), null, 'untrained: not on the statblock');
  assert.equal(skillTotal('prc', { training: 0, base: 0 }, advanced, true), 5, 'asked for regardless');
  assert.equal(skillTotal('prc', { training: 0, base: 0, value: 7 }, advanced), 7, 'a stored total in an older file');
  assert.equal(skillTotal('prc', undefined, advanced), null);
});

test('sensesOf: switches with their ranges, then the free text, each once', () => {
  assert.deepEqual(sensesOf({ special: { dv: { value: true, range: '' } } }), ['Darkvision']);
  assert.deepEqual(sensesOf({ special: { bs: { value: true, range: 5 }, tr: { value: true, range: '10' } } }), ['Blindsight 5', 'Tremorsense 10']);
  assert.deepEqual(sensesOf({ special: { lv: { value: false }, nv: { value: true } } }), [], 'off, or ordinary sight: nothing to list');
  assert.deepEqual(sensesOf({ basic: 'lv', special: { lv: { value: true, range: '' } } }), ['Low-light vision'], 'named twice, listed once');
  assert.deepEqual(sensesOf({ special: { custom: ' Scent ' }, custom: 'Scent', notes: 'hears very well' }), ['Scent', 'hears very well']);
  assert.deepEqual(sensesOf(undefined), []);
});

test('real pack NPC: speed, Perception and senses come from where the pack keeps them', needsFiles(REAL_NPC), () => {
  const m = mapNpcActor(loadReal('npc-badger.json'));
  assert.equal(m.speed, 4);
  assert.equal(m.perception, 2);
  assert.ok(m.senses.includes('Darkvision'));
  assert.equal(m.initiative, 3);
  assert.equal(m.ac, 13);
});

// ── Whole export ────────────────────────────────────────────────────────────

const exportOf = (actors: unknown[]) => ({
  format: 'heroic4e-foundry-export', version: 1,
  system: { id: 'dnd4e', version: '0.8.9' },
  world: { id: 'w', title: 'Test World' },
  actors,
  items: [], journals: [], scenes: [], tables: [],
});

test('sample full export parse: NPCs in, PCs/hazards counted honestly', () => {
  const dump = exportOf([
    loadSample('sample-npc-brute.json'), loadSample('sample-pc.json'), loadSample('sample-hazard.json'),
  ]);
  assert.ok(isFoundryExport(dump));
  const res = parseFoundryExport(dump);
  assert.equal(res.worldTitle, 'Test World');
  assert.equal(res.monsters.length, 1);       // only the NPC
  assert.equal(res.skipped.pcs, 1);           // the player character
  assert.equal(res.skipped.hazards, 1);       // the hazard
  assert.equal(res.errors.length, 0);
});

test('real pack full export parse: NPCs in, PCs/hazards counted honestly', needsFiles(REAL_NPC, REAL_PC, REAL_HAZARD), () => {
  const dump = exportOf([
    loadReal('npc-badger.json'), loadReal('npc-steve-example.json'), loadReal('npc-snappy-trappy.json'),
  ]);
  assert.ok(isFoundryExport(dump));
  const res = parseFoundryExport(dump);
  assert.equal(res.worldTitle, 'Test World');
  assert.equal(res.monsters.length, 1);       // only the NPC
  assert.equal(res.skipped.pcs, 1);           // the pack's example player character
  assert.equal(res.skipped.hazards, 1);       // the pack's hazard
  assert.equal(res.errors.length, 0);
});

// ── Journals and scenes (inline documents) ──────────────────────────────────

test('journal pages → wiki drafts (HTML through htmlToWiki)', () => {
  const dump = {
    format: 'heroic4e-foundry-export', version: 1, system: { id: 'dnd4e' },
    world: { title: 'W' }, actors: [],
    journals: [{
      name: 'Chapter One',
      pages: [
        { name: 'Intro', type: 'text', text: { content: '<h1>The Keep</h1><p><b>Read aloud:</b> wind howls.</p>' } },
        { name: 'Map', type: 'image', src: 'x.png' },
      ],
    }],
    scenes: [],
  };
  const res = parseFoundryExport(dump);
  assert.equal(res.journals.length, 1);
  assert.match(res.journals[0].text, /\*\*Read aloud:\*\*/);
  assert.equal(res.journals[0].visibleToPlayers, false);
});

test('scene → map shell: walls/doors/lights scale from grid px to cells', () => {
  const scene = {
    name: 'Crypt', width: 2000, height: 1000, grid: { size: 100 },
    background: { src: 'worlds/w/maps/crypt.webp' },
    walls: [
      { c: [0, 0, 100, 0], move: 1, sight: 1, door: 0 },
      { c: [100, 0, 200, 0], move: 1, sight: 1, door: 1, ds: 1 },   // open door
      { c: [200, 0, 300, 0], move: 1, sight: 1, door: 2, ds: 2 },   // locked secret door
      { c: [300, 0, 400, 0], move: 0, sight: 1 },                    // vision-only → ethereal
    ],
    lights: [
      { x: 500, y: 500, config: { dim: 300, bright: 150, color: '#ff9955', alpha: 0.4 } },
      { x: 1, y: 1, hidden: true, config: { dim: 100 } },
    ],
  };
  const d = mapScene(scene, 64);
  assert.equal(d.gridWidth, 20);
  assert.equal(d.gridHeight, 10);
  assert.equal(d.walls.length, 4);
  assert.equal(d.walls[0].x2, 64); // 100px at grid 100 → 1 cell → 64 world px
  assert.equal(d.walls[3].type, 'ethereal');
  assert.equal(d.doors.length, 2);
  assert.equal(d.doors[0].state, 'open');
  assert.equal(d.doors[1].type, 'secret');
  assert.equal(d.doors[1].isLocked, true);
  assert.equal(d.lights.length, 1); // hidden light skipped
  assert.equal(d.lights[0].radius, 3); // 300px dim / 100px grid
  assert.equal(d.lights[0].color, 0xff9955);
  assert.equal(d.backgroundPath, 'worlds/w/maps/crypt.webp');
});
