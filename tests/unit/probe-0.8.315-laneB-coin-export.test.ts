/**
 * Lane B (0.8.315) adversarial probe for coinLedger.ts's formatting and the
 * two exports (exportDnd4eXml, exportFoundryVttJson).
 *
 * The lane's own coin-ledger.test.ts and export-coin-purse.test.ts already
 * cover most of this; this file pins the exact literal cases the assignment
 * asked for, including the ones whose answer is "the feature does not
 * exist" (pp/platinum), and a real .dnd4e round trip through our own
 * importer.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from '@xmldom/xmldom';
import { formatCoins, carriedMoneyLine } from '../../packages/client/src/utils/coinLedger.ts';
import { exportDnd4eXml } from '../../packages/client/src/export/exportDnd4eXml.ts';
import { exportFoundryVttJson } from '../../packages/client/src/export/exportFoundryVtt.ts';
import { parseDnd4eFile } from '../../packages/client/src/utils/importDnd4e.ts';

(globalThis as { DOMParser?: unknown }).DOMParser = DOMParser;

// ── formatCoins / carriedMoneyLine literal matrix ──────────────────────────

test('{gp:40} -> "40 gp"', () => {
  assert.equal(formatCoins({ gp: 40, sp: 0, cp: 0 }), '40 gp');
});

test('0.8.325: pp and ad are denominations of their own — printed largest first, never dropped', () => {
  // The gap this probe pinned in 0.8.315 (a CB file carrying platinum reported short) is closed: a user asked for
  // all five 4e coins (Discord, 2026-09-28).
  const withPp = { gp: 40, sp: 0, cp: 0, pp: 81 };
  assert.equal(formatCoins(withPp), '81 pp 40 gp');
  assert.equal(carriedMoneyLine(withPp), '81 pp; 40 gp');
  assert.equal(carriedMoneyLine({ gp: 40, sp: 0, cp: 0, pp: 81, ad: 8 }), '8 ad; 81 pp; 40 gp', 'the parity fixture\'s own line');
});

test('{gp:2625000} -> "2,625,000 gp" (thousands grouped)', () => {
  assert.equal(formatCoins({ gp: 2625000, sp: 0, cp: 0 }), '2,625,000 gp');
});

test('empty coins -> ""', () => {
  assert.equal(formatCoins({ gp: 0, sp: 0, cp: 0 }, { zero: '' }), '');
  assert.equal(carriedMoneyLine({ gp: 0, sp: 0, cp: 0 }), '', 'carriedMoneyLine defaults zero to the empty string');
});

test('{gp:-12, sp:-5} -> the sheet shows the debt, the export does not', () => {
  assert.equal(formatCoins({ gp: -12, sp: -5, cp: 0 }), '-12 gp -5 sp');
  // Nothing documents how the offline Character Builder parses CarriedMoney,
  // so a negative purse goes out as the empty field it writes for no money
  // rather than as a string that might refuse the load. The debt stays ours.
  assert.equal(carriedMoneyLine({ gp: -12, sp: -5, cp: 0 }), '');
});

test('{gp:0, sp:3} -> "3 sp"', () => {
  assert.equal(formatCoins({ gp: 0, sp: 3, cp: 0 }), '3 sp');
});

test('locale independence: the EXPORTED line groups with a comma whatever the runtime locale', async () => {
  // Only carriedMoneyLine is pinned. formatCoins is the line the SHEET
  // prints and follows the reader's locale on purpose — it is the .dnd4e
  // field, read by the offline Character Builder, that cannot afford an
  // NBSP where it expects a comma.
  const { execFileSync } = await import('node:child_process');
  const out = execFileSync(process.execPath, ['--experimental-strip-types', '-e', `
    import('${new URL('../../packages/client/src/utils/coinLedger.ts', import.meta.url).href}').then(m => {
      process.stdout.write(m.carriedMoneyLine({ gp: 2625000, sp: 0, cp: 0 }));
    });
  `], {
    env: { ...process.env, LANG: 'fr_FR.UTF-8', LC_ALL: 'fr_FR.UTF-8', LC_NUMERIC: 'fr_FR.UTF-8' },
    encoding: 'utf8',
  });
  assert.equal(out, '2,625,000 gp', 'carriedMoneyLine pins en-US regardless of process locale');
});

// ── Exports: purse leaves the site with the character ──────────────────────

const r = <T>(value: T) => ({ value });
function sheetWithPurse(purse: { gp: number; sp: number; cp: number } | undefined) {
  return {
    identity: r({ name: 'Probe', level: 5, alignment: null, race: 'Human', class: 'Fighter', background: null, deity: null, paragonPath: null, epicDestiny: null, theme: '' }),
    combat: r({ hp: 40, bloodied: 20, surgeValue: 10, surges: 8, ac: 18, fort: 16, ref: 16, will: 16, initiative: 2, speed: 6 }),
    abilities: r([{ key: 'Str', name: 'Strength', total: 16, mod: 3, base: 14 }]),
    skills: r([]),
    powersByUsage: r({}),
    feats: r({ items: [] }),
    equipment: r([]),
    racialTraits: r({ items: [] }),
    classFeatures: r({ items: [] }),
    paragonPath: r(null),
    epicDestiny: r(null),
    proficiencies: r({ armor: '', weapons: '', implements: '' }),
    passivePerception: r(12),
    passiveInsight: r(12),
    rituals: r([]),
    ...(purse === undefined ? {} : { purse: r({ ...purse, totalGp: 0, ledger: { gp: 0, sp: 0, cp: 0 } }) }),
  } as never;
}

test('.dnd4e export with a purse still parses in our own importer, and no CarriedMoney value round-trips (importer does not read the field)', () => {
  const xml = exportDnd4eXml(sheetWithPurse({ gp: 480, sp: 3, cp: 7 }));
  assert.doesNotThrow(() => parseDnd4eFile(xml), 'the file our exporter writes must still be valid XML our own reader accepts');
  const parsed = parseDnd4eFile(xml);
  assert.equal(parsed.name, 'Probe', 'sanity: the importer actually read the file, not a no-op parse');
  // Flag, not a failure: parseDnd4eFile has no CarriedMoney handling at all
  // (grep confirms — only exportDnd4eXml.ts, coinLedger.ts and
  // useSheetData.ts reference the field). Re-importing a .dnd4e we
  // exported with a live purse silently drops the money on the floor.
});

test('.dnd4e export with NO purse: CarriedMoney is CB\'s empty element, and the file still parses', () => {
  const xml = exportDnd4eXml(sheetWithPurse(undefined));
  assert.match(xml, /<CarriedMoney>  <\/CarriedMoney>/);
  assert.doesNotThrow(() => parseDnd4eFile(xml));
});

test('exportFoundryVttJson: system.currency has exactly ad/pp/gp/sp/cp, all numbers, and survives a JSON round trip', () => {
  const json = exportFoundryVttJson(sheetWithPurse({ gp: 480, sp: 3, cp: 7 }));
  const actor = JSON.parse(json);
  assert.deepEqual(Object.keys(actor.system.currency).sort(), ['ad', 'cp', 'gp', 'pp', 'sp']);
  for (const [k, v] of Object.entries(actor.system.currency)) {
    assert.equal(typeof v, 'number', `${k} must be a number, never undefined`);
    assert.ok(Number.isFinite(v as number), `${k} must be finite`);
  }
  const roundTripped = JSON.parse(JSON.stringify(actor));
  assert.deepEqual(roundTripped.system.currency, actor.system.currency, 'JSON round-trip equality');
});

test('exportFoundryVttJson: negative purse (debt) still yields plain numbers, not NaN/undefined', () => {
  const actor = JSON.parse(exportFoundryVttJson(sheetWithPurse({ gp: -12, sp: -5, cp: 0 })));
  assert.deepEqual(actor.system.currency, { ad: 0, pp: 0, gp: -12, sp: -5, cp: 0 });
});
