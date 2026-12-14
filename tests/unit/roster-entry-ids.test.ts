/**
 * 0.8.358 — 6yk0xdU9yDe8BFS15ohh "Random Encounter has no Statblocks": the generator's rows had no
 * entry id, so Print Statblocks listed every monster as "not printable". New rows carry the id (pinned on the
 * page's source below); rows made before are found by name and level.
 *
 * Run: node --import tsx --test tests/unit/roster-entry-ids.test.ts
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { needsEntryId, pickEntryFor, healRosterEntryIds, type EntryHit, type RowNeedingEntry } from '../../packages/client/src/utils/rosterEntryIds.js';

const row = (over: Partial<RowNeedingEntry> = {}): RowNeedingEntry => ({ name: 'Goblin Cutter', level: 1, source: 'compendium', ...over });
const HITS: EntryHit[] = [
  { id: 'vault', name: 'Goblin Cutter', category: 'monster', level: 3 },
  { id: 'mm', name: 'Goblin Cutter', category: 'monster', level: 1 },
  { id: 'feat', name: 'Goblin Cutter', category: 'feat', level: null },
  { id: 'other', name: 'Goblin Cutter Captain', category: 'monster', level: 1 },
  { id: 'pit', name: 'Spiked Pit', category: 'trap', level: 2 },
  { id: 'pitmon', name: 'Spiked Pit', category: 'monster', level: 2 },
];

describe('an encounter row and its compendium entry', () => {
  it('only a compendium row with no id and no block of its own is looked up', () => {
    assert.equal(needsEntryId(row()), true);
    assert.equal(needsEntryId(row({ entryId: 'x' })), false);
    assert.equal(needsEntryId(row({ source: 'custom' })), false);
    assert.equal(needsEntryId(row({ source: 'homebrew', monsterData: '{}' })), false);
    assert.equal(needsEntryId(row({ name: '  ' })), false);
  });

  it('the entry is the monster of that exact name at the row\'s level', () => {
    assert.equal(pickEntryFor(row(), HITS)?.id, 'mm');
    assert.equal(pickEntryFor(row({ level: 3 }), HITS)?.id, 'vault');
    assert.equal(pickEntryFor(row({ name: 'goblin  cutter' }), HITS)?.id, 'mm');
  });

  it('no entry at the row\'s level: the first monster of the name; never a feat, never a longer name', () => {
    assert.equal(pickEntryFor(row({ level: 9 }), HITS)?.id, 'vault');
    assert.equal(pickEntryFor(row({ name: 'Goblin' }), HITS), null);
    assert.equal(pickEntryFor(row(), [HITS[2]]), null);
  });

  it('a row the generator marked as a trap takes the trap entry', () => {
    assert.equal(pickEntryFor(row({ name: 'Spiked Pit', level: 2, role: 'Trap/Hazard' }), HITS)?.id, 'pit');
    assert.equal(pickEntryFor(row({ name: 'Spiked Pit', level: 2 }), HITS)?.id, 'pitmon');
  });

  it('healing fills the ids in place, asks once per name and level, and survives a failed search', async () => {
    const rows = [row(), row(), row({ name: 'Spiked Pit', level: 2, role: 'Trap/Hazard' }), row({ name: 'Nobody', level: 4 }), row({ name: 'Broken', level: 5 }), row({ entryId: 'kept' }), row({ source: 'custom', name: 'Custom Monster' })];
    const asked: string[] = [];
    const healed = await healRosterEntryIds(rows, async (name, level) => {
      asked.push(`${name}|${level}`);
      if (name === 'Broken') throw new Error('offline');
      return HITS;
    });
    assert.equal(healed, 3);
    assert.deepEqual(rows.map(r => r.entryId), ['mm', 'mm', 'pit', undefined, undefined, 'kept', undefined]);
    assert.deepEqual(asked.sort(), ['Broken|5', 'Goblin Cutter|1', 'Nobody|4', 'Spiked Pit|2']);
  });

  it('the random generator puts the entry\'s id on every row it makes', () => {
    const src = fs.readFileSync('packages/client/src/pages/EncounterBuilderPage.vue', 'utf8');
    const gen = src.slice(src.indexOf('async function generateEncounter'), src.indexOf('function addRow'));
    const pushes = gen.match(/rows\.push\(\{[^}]*\}\)/g) ?? [];
    assert.equal(pushes.length, 2);
    for (const p of pushes) assert.match(p, /entryId: [mt]\.id/);
  });
});
