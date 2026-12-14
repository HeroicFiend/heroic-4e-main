/**
 * 0.8.363 (lane T1, item 3 — the gap lane D left): removing a grouped combat row (an attack whose later swings were
 * folded into one row, with its rider lines under it) removed only the head entry; the rest came back as rows of their
 * own. The row now carries every entry id it stands for, and the remove takes each one with its DM twin and its DM math.
 * Clear already empties both audiences' collections; pinned here.
 *
 * Run: node --import tsx --test tests/unit/r363-t1-log-delete.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { groupLogRows, rowGroupIds } from '../../packages/client/src/utils/delveLogRows.ts';

const entry = (o: Record<string, unknown>) => ({ kind: 'power', actor: { name: 'Kael' }, power: { name: 'Valiant Strike' }, createdBy: 'p1', ...o }) as any;

test('a grouped row names every entry it stands for: the folded swings and the riders', () => {
  const rows = groupLogRows([
    entry({ id: 'e1', ts: 1000, targets: [{ name: 'Creature A', tokenId: 'tA', ref: 'atk1#0', outcome: 'hit', damage: { total: 9 } }] }),
    entry({ id: 'e2', ts: 1002, kind: 'damage', power: { name: 'Divine Challenge' }, targets: [{ name: 'Creature A', tokenId: 'tA', damage: { total: 3 } }] }),
    entry({ id: 'e3', ts: 4000, targets: [{ name: 'Creature B', tokenId: 'tB', ref: 'atk1#1', outcome: 'miss' }] }),
    entry({ id: 'e4', ts: 9000, power: { name: 'Other' }, targets: [{ name: 'Creature B', tokenId: 'tB', ref: 'atk2#0' }] }),
  ]);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].entry.id, 'e1');
  assert.deepEqual(rowGroupIds(rows[0]).sort(), ['e2', 'e3']);
  assert.deepEqual(rowGroupIds(rows[1]), [], 'a single entry stands only for itself');
});

/** deleteTableLogLine, cut out of firebaseCampaigns.ts and run against a recording batch. */
function loadDelete() {
  const src = readFileSync(new URL('../../packages/client/src/firebaseCampaigns.ts', import.meta.url), 'utf8');
  const start = src.indexOf('export async function deleteTableLogLine');
  const m = /\r?\n\}\r?\n/.exec(src.slice(start));
  const fn = ts.transpileModule(src.slice(start, start + m!.index + m![0].length).replace('export ', ''), { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
  const deleted: string[] = [];
  const env = {
    getDb: () => ({}),
    doc: (_db: unknown, ...segs: string[]) => segs.join('/'),
    writeBatch: () => ({ delete: (p: string) => deleted.push(p), commit: async () => {} }),
  };
  const run = new Function('getDb', 'doc', 'writeBatch', `${fn}; return deleteTableLogLine;`)(env.getDb, env.doc, env.writeBatch);
  return { run, deleted };
}

test('removing a grouped combat row removes every entry in it, each with its DM twin and its DM math', async () => {
  const h = loadDelete();
  await h.run('c1', 'combatLog', 'e1', ['e2', 'e3', 'e1', '']);
  assert.deepEqual(h.deleted, [
    'campaigns/c1/combatLog/e1', 'campaigns/c1/dmCombatLog/e1', 'campaigns/c1/combatLog/e1/private/dm',
    'campaigns/c1/combatLog/e2', 'campaigns/c1/dmCombatLog/e2', 'campaigns/c1/combatLog/e2/private/dm',
    'campaigns/c1/combatLog/e3', 'campaigns/c1/dmCombatLog/e3', 'campaigns/c1/combatLog/e3/private/dm',
  ]);
});

test('a DM-only line (or its twin) goes from both session-log collections; a single line is unchanged', async () => {
  const h = loadDelete();
  await h.run('c1', 'dmLog', 'l9');
  assert.deepEqual(h.deleted, ['campaigns/c1/log/l9', 'campaigns/c1/dmLog/l9']);
});

test('the panel sends the row\'s ids with the remove, and the table passes them on', () => {
  const panel = readFileSync(new URL('../../packages/client/src/components/vtt/SessionLogPanel.vue', import.meta.url), 'utf8');
  assert.match(panel, /groupIds: rowGroupIds\(row\),/);
  assert.match(panel, /emit\('delete-line', item\.source, item\.id, item\.groupIds\)/);
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.match(page, /await deleteTableLogLine\(campaignId, source, id, groupIds\)/);
});

test('Clear empties both audiences: the public log, the DM log, the dice, the combat log, the DM combat log and its math', () => {
  const src = readFileSync(new URL('../../packages/client/src/firebaseCampaigns.ts', import.meta.url), 'utf8');
  const clear = src.slice(src.indexOf('export async function clearTableLog'));
  assert.match(clear, /for \(const c of \['log', 'dmLog', 'dice', 'combatLog', 'dmCombatLog'\] as const\)/);
  assert.match(clear, /if \(c === 'combatLog'\) batch\.delete\(doc\(db, 'campaigns', campaignId, 'combatLog', d\.id, 'private', 'dm'\)\);/);
});
