/**
 * 0.8.336 (Discord — the Zeitgeist campaign pack: 360 elements, 143 of them copies of official elements
 * beside ~200 of its own): the .part import guard refused any file with more than 20 official ids as a ripped data
 * file. A file with more homebrew than copies now imports its own elements and leaves the official copies out
 * ('skipped-official'); a file that is MOSTLY official data is still refused; a file with a few overrides still
 * imports them as replace overlays, as before.
 *
 * Run: node --import tsx --test tests/unit/part-import-official-copies-1005.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildImportPlan, checkImportGuardrails, MAX_SHADOWED_ELEMENTS, officialCopiesSkipped, type ParsedRulesElement } from '../../packages/client/src/utils/partFile.ts';

const el = (id: string, name = id): ParsedRulesElement => ({ internalId: id, name, type: 'Power', specifics: {}, rules: [], description: '', flavor: null, prereqs: null, printPrereqs: null, category: [] } as unknown as ParsedRulesElement);

test('the guard: a campaign pack with many official copies but more homebrew passes; a mostly-official file is refused', () => {
  assert.equal(checkImportGuardrails(365, 144), null, 'Zeitgeist: 144 of 365');
  assert.match(checkImportGuardrails(200, 150) ?? '', /Most of this file/);
  // 0.8.339: the cap is 1,500 (a user's 661-element pack was refused at 500); the guard still refuses a game data file.
  // 0.8.342: 3,000, once the import writes in batches.
  assert.equal(checkImportGuardrails(661, 0), null, 'Forgotten Heroes: 661 elements, in');
  assert.equal(checkImportGuardrails(1600, 0), null, 'a 1,600-element pack, in');
  assert.match(checkImportGuardrails(3001, 0) ?? '', /size of a game data file/);
  assert.equal(checkImportGuardrails(40, 5), null, 'a fix-file with a few overrides');
  assert.equal(officialCopiesSkipped(MAX_SHADOWED_ELEMENTS), false);
  assert.equal(officialCopiesSkipped(MAX_SHADOWED_ELEMENTS + 1), true);
});

test('the plan: past the override allowance the official copies are skipped, the homebrew imports, and nothing is an overlay', () => {
  const official = new Set(Array.from({ length: 30 }, (_, i) => `ID_FMP_POWER_${i}`));
  const elements = [
    ...Array.from({ length: 30 }, (_, i) => el(`ID_FMP_POWER_${i}`)),
    ...Array.from({ length: 50 }, (_, i) => el(`ID_WJT_ZEITGEIST_POWER_${i}`)),
  ];
  const plan = buildImportPlan(elements, official);
  assert.equal(plan.filter(p => p.status === 'skipped-official').length, 30);
  assert.equal(plan.filter(p => p.status === 'new').length, 50);
  assert.equal(plan.filter(p => p.kind === 'overlay').length, 0);
});

test('the plan: within the allowance an official id is still a replace overlay (a fix file)', () => {
  const official = new Set(['ID_FMP_POWER_1', 'ID_FMP_POWER_2']);
  const plan = buildImportPlan([el('ID_FMP_POWER_1'), el('ID_FMP_POWER_2'), el('ID_HB_X')], official);
  assert.deepEqual(plan.map(p => p.status), ['shadows-official', 'shadows-official', 'new']);
  assert.equal(plan.filter(p => p.kind === 'overlay').length, 2);
});
