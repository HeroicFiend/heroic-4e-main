/**
 * Masterplan v2 — project import (creatures / encounters / story) against a
 * REAL published adventure file (Keep on the Shadowfell). The assertions pin
 * PRINTED statblock values — if these fail, the faithfulness rule broke, not
 * the test.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseMasterplanProjectV2, htmlToWiki, guidStr } from '../../packages/client/src/utils/masterplanImportV2.js';
import { needsFiles } from './helpers/needs-files.ts';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../data/masterplan');
const KOTS = needsFiles('tests/data/masterplan/Keep on the Shadowfell.masterplan');
const kots = () => parseMasterplanProjectV2(
  new Uint8Array(fs.readFileSync(path.join(dir, 'Keep on the Shadowfell.masterplan'))));

test('KotS project parses: counts', KOTS, () => {
  const res = kots();
  assert.equal(res.name, 'Keep on the Shadowfell');
  assert.equal(res.monsters.length, 45);
  assert.equal(res.encounters.length, 17);
  assert.ok(res.story.length >= 60, `story pages: ${res.story.length}`);
  assert.deepEqual(res.skipped, { tiles: 5, regionalMaps: 3, magicItems: 2, heroes: 5 });
});

test('printed statblock values survive verbatim (Kobold Slinger)', KOTS, () => {
  const m = kots().monsters.find(x => x.name.startsWith('Kobold Slinger'))!;
  assert.equal(m.level, 1);
  assert.equal(m.role, 'artillery');
  assert.equal(m.groupRole, 'standard');
  assert.equal(m.hp, 26);
  assert.equal(m.hpOverride, 26);
  assert.equal(m.ac, 13);
  assert.equal(m.reflex, 17);
  assert.equal(m.initiative, 6);
  assert.equal(m.size, 'small');
  assert.equal(m.origin, 'natural');
  assert.equal(m.type, 'humanoid');
  assert.equal(m.skills.stealth, 8);
  assert.equal(m.powers.length, 4);
  const shot = m.powers.find(p => p.name === 'Special Shot')!;
  assert.equal(shot.attackBonus, 8);
  assert.equal(shot.defense, 'AC');
  assert.equal(shot.range, 'Ranged 20');
});

test('minions map to groupRole minion with 1 hp', KOTS, () => {
  const minion = kots().monsters.find(m => m.groupRole === 'minion')!;
  assert.ok(minion, 'at least one minion in KotS');
  assert.equal(minion.hp, 1);
});

test('encounter rosters carry quantities from combat data', KOTS, () => {
  const enc = kots().encounters[0];
  assert.equal(enc.name, 'On the Road: Kobold Brigands');
  const minions = enc.roster.find(r => r.groupRole === 'minion')!;
  assert.equal(minions.qty, 5);
  // 0.8.349 (C-TABLE): each row carries the imported creature's own block — no compendium entry stands behind
  // it, and the table / tracker resolvers read monsterData before generating a stand-in with generic powers.
  assert.ok(enc.roster.every(r => r.source === 'homebrew' && r.name && r.level >= 1));
  for (const r of enc.roster) {
    const m = JSON.parse(r.monsterData) as { name: string; powers?: unknown[] };
    assert.equal(m.name, r.name);
    assert.ok((m.powers ?? []).length > 0, `${r.name} keeps its imported powers`);
  }
  assert.equal(enc.partySize, 5);
});

test('story pages: ordered titles, read-aloud, [[links]] between plot points', KOTS, () => {
  const res = kots();
  assert.match(res.story[0].title, /^01\. /);
  const withRa = res.story.find(s => s.text.includes('## Read aloud'))!;
  assert.ok(withRa, 'read-aloud section present');
  const withLink = res.story.find(s => /\[\[[^\]]+\]\]/.test(s.text))!;
  assert.ok(withLink, 'plot links become [[wiki links]]');
  assert.ok(res.story.every(s => s.visibleToPlayers === false), 'story imports DM-only');
});

test('htmlToWiki converts Masterplan markup', () => {
  assert.equal(htmlToWiki('<b>Bold</b> and <i>ital</i><br>next\r\nline'), '**Bold** and *ital*\nnext\nline');
  assert.equal(htmlToWiki('<span weird>x</span>'), 'x');
});

test('guidStr is stable and non-empty for .NET Guid structs', () => {
  const g = { _a: -1, _b: 2, _c: 3, _d: 4, _e: 5, _f: 6, _g: 7, _h: 8, _i: 9, _j: 10, _k: 11 };
  assert.equal(guidStr(g), guidStr({ ...g }));
  assert.ok(guidStr(g).length > 10);
  assert.equal(guidStr(null), '');
});
