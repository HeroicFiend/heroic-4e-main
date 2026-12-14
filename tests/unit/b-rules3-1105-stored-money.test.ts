/**
 * 0.8.351 (B-RULES3): the .dnd4e import reads <StoredMoney> back into the coin purse's stash.
 *
 * B-RULES2 writes the stash (coins owned, not carried) as CB's StoredMoney; the importer read only CarriedMoney, so a
 * round trip through our own exporter lost the stash. Round trip: a purse with a 30,000 gp stash (+ 5 pp) → exportDnd4eXml
 * → parseDnd4eFile → buildImportPayload → computePurse on the imported ledger: the stash is the same coins, the carried
 * coins are what CarriedMoney said (on top of the level budget, the import's existing caveat — here a 0 budget).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from '@xmldom/xmldom';
import { computePurse, type CoinTxn } from '../../packages/client/src/utils/coinLedger.ts';
import { exportDnd4eXml } from '../../packages/client/src/export/exportDnd4eXml.ts';
import { parseDnd4eFile, buildImportPayload } from '../../packages/client/src/utils/importDnd4e.ts';
import { importedCoinLedger } from '../../packages/client/src/utils/importedCoins.ts';

(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;
// Every compendium lookup misses — the purse needs none.
(globalThis as { fetch?: unknown }).fetch = async () => ({ ok: false, status: 404, json: async () => ({}) });

const r = <T>(value: T) => ({ value });
const sheet = (purse: unknown) => ({
  identity: r({ name: 'Stash', level: 11, alignment: null, race: 'Human', class: 'Fighter', background: null, deity: null, paragonPath: null, epicDestiny: null, theme: '' }),
  combat: r({ hp: 80, bloodied: 40, surgeValue: 20, surges: 10, ac: 25, fort: 23, ref: 21, will: 20, initiative: 5, speed: 5 }),
  abilities: r([]), skills: r([]), powersByUsage: r({}), feats: r({ items: [] }), equipment: r([]),
  racialTraits: r({ items: [] }), classFeatures: r({ items: [] }), paragonPath: r(null), epicDestiny: r(null),
  proficiencies: r({ armor: '', weapons: '', implements: '' }), passivePerception: r(14), passiveInsight: r(14), rituals: r([]),
  purse: r(purse),
}) as never;
const txn = (delta: CoinTxn['delta'], stash = false): CoinTxn => ({ ts: 1, delta, ...(stash ? { stash: true as const } : {}) });

test('StoredMoney round trip: exported stash → imported stash, carried coins as CarriedMoney said', async () => {
  const before = computePurse({
    startingGold: 32000, spentGold: 0,
    entries: [txn({ gp: 0, sp: 0, cp: 0, pp: 5 }), txn({ gp: 30000, sp: 0, cp: 0 }, true), txn({ gp: 0, sp: 0, cp: 0, pp: 5 }, true)],
  });
  assert.deepEqual(before.stash, { gp: 30000, sp: 0, cp: 0, pp: 5 });
  const xml = exportDnd4eXml(sheet(before));
  assert.match(xml, /<StoredMoney>\s*5 pp; 30,000 gp\s*<\/StoredMoney>/);

  const parsed = parseDnd4eFile(xml);
  assert.deepEqual(parsed.storedMoney, { gp: 30000, sp: 0, cp: 0, pp: 5 });
  const { payload, report } = await buildImportPayload(parsed);
  const ledger = payload.coinLedger as CoinTxn[];
  assert.equal(ledger.filter(e => e.stash).length, 1, 'one stash row');
  const after = computePurse({ startingGold: 0, spentGold: 0, entries: ledger });
  assert.deepEqual({ ...after.stash, ad: after.stash.ad ?? 0 }, { gp: 30000, sp: 0, cp: 0, pp: 5, ad: 0 }, 'the stash is back');
  assert.equal(after.gp, before.gp, 'carried gold as exported');
  assert.equal(after.pp ?? 0, before.pp ?? 0, 'carried platinum as exported');
  assert.equal(after.totalGp + after.stashGp, before.totalGp + before.stashGp, 'wealth: carried + stash, as exported (0 budget on import)');
  assert.ok(report.warnings.some(w => /Stored money \(5 pp 30,000 gp\) came across as the coin purse's stash/.test(w)), report.warnings.join(' | '));
});

test('no stash: CB\'s empty StoredMoney imports nothing; a file with only StoredMoney still gets its stash', () => {
  const plain = parseDnd4eFile(exportDnd4eXml(sheet(computePurse({ startingGold: 100, spentGold: 0 }))));
  assert.equal(plain.storedMoney, null);
  assert.deepEqual(importedCoinLedger(plain.carriedMoney, plain.storedMoney ?? null, 1).filter(e => e.stash), []);
  const only = importedCoinLedger(null, { gp: 250, sp: 0, cp: 0 }, 1);
  const p = computePurse({ startingGold: 0, spentGold: 0, entries: only });
  assert.equal(p.gp, 0, 'nothing carried');
  assert.equal(p.stash.gp, 250);
});
