/**
 * Level 26 gives NO class utility power (tracker VPenHlNK, 2026-11-29).
 *
 * History: pass69 (2026-09-11, "GAP-4") read the PHB character advancement table
 * as granting a class utility power at 26th level and wrote
 * scripts/repair-level26-utility.sql, which added
 * `select type="Power" Category="$$CLASS,utility,26"` to ID_INTERNAL_LEVEL_26.
 * That was a misreading: the table gives class utility powers at 2, 6, 10, 16
 * and 22, the paragon path's at 12 and the EPIC DESTINY's at 26. The Character
 * Builder's own Level 26 element carried only its feat select, which was right.
 *
 * migration 097_level26_no_class_utility_1129.sql takes the select out again;
 * the repair script is deleted so it cannot be re-run. The retained fixture row
 * (gap-epic-sources.json) is the PATCHED snapshot and is hash-pinned, so these
 * tests apply 097's filter to it and check the result is the row the Character
 * Builder shipped.
 */
import { describe, it } from 'node:test';
import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const sources = JSON.parse(readFileSync(
  fileURLToPath(new URL('./fixtures/gap-epic-sources.json', import.meta.url)), 'utf8'));

function sortDeep(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortDeep);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value as Record<string, unknown>).sort()
      .map(k => [k, sortDeep((value as Record<string, unknown>)[k])]));
  }
  return value;
}

function retained(internalId: string): any {
  const entry = sources.entries[internalId];
  assert.ok(entry, `retained row ${internalId} is missing from gap-epic-sources.json`);
  const hash = createHash('sha256').update(JSON.stringify(sortDeep(entry.row))).digest('hex');
  assert.equal(hash, entry.sha256, `retained row ${internalId} changed (content hash)`);
  return entry.row;
}

const utilitySelects = (rules: any[]) => (rules ?? []).filter((r: any) =>
  r.tag === 'select' && r.attrs?.type === 'Power' && /utility/i.test(String(r.attrs?.Category ?? '')));

/** What migration 097's UPDATE does to a rules array. */
const apply097 = (rules: any[]) => rules.filter((r: any) =>
  !(r.tag === 'select' && r.attrs?.type === 'Power' && r.attrs?.Category === '$$CLASS,utility,26'));

/** ID_INTERNAL_LEVEL_26 as the Character Builder shipped it (the pre-pass69 row). */
const SHIPPED_LEVEL_26 = [
  { tag: 'statadd', attrs: { name: 'Hit Points', value: '+_PER-LEVEL-HPS' } },
  { tag: 'statadd', attrs: { name: 'Level', value: '+1' } },
  { tag: 'statadd', attrs: { name: 'HALF-LEVEL', value: '+1' } },
  { tag: 'select', attrs: { type: 'Feat', number: '1', requires: '!Nonstandard Feats' } },
  { tag: 'replace', attrs: { optional: 'true', retrain: 'true' } },
  { tag: 'statadd', attrs: { name: 'XP Needed', value: '+100000' } },
];

const migration = readFileSync(fileURLToPath(
  new URL('../../../db/migrations/097_level26_no_class_utility_1129.sql', import.meta.url)), 'utf8');

describe('level 26 — no class utility power (VPenHlNK)', () => {
  it('positive control: level 22 does carry its class utility select', () => {
    const selects = utilitySelects(retained('ID_INTERNAL_LEVEL_22').rules);
    assert.equal(selects.length, 1, 'level 22 offers one utility power');
    assert.equal(selects[0].attrs.Category, '$$CLASS,utility,22');
  });

  it('the retained (patched) level 26 row still holds the wrongly added select', () => {
    const selects = utilitySelects(retained('ID_INTERNAL_LEVEL_26').rules);
    assert.equal(selects.length, 1);
    assert.equal(selects[0].attrs.Category, '$$CLASS,utility,26');
  });

  it('097 leaves level 26 exactly as the Character Builder shipped it: its feat select, no power select', () => {
    const after = apply097(retained('ID_INTERNAL_LEVEL_26').rules);
    assert.equal(utilitySelects(after).length, 0, 'no class utility select at 26');
    assert.equal(after.filter((r: any) => r.tag === 'select' && r.attrs?.type === 'Feat').length, 1, 'the feat stays');
    assert.deepEqual(sortDeep(after), sortDeep(SHIPPED_LEVEL_26));
    // Level 22 is untouched by the same filter.
    const l22 = retained('ID_INTERNAL_LEVEL_22').rules;
    assert.deepEqual(apply097(l22), l22);
  });

  it('097 matches only the level-26 class utility select, is guarded, and touches one row', () => {
    assert.match(migration, /internal_id = 'ID_INTERNAL_LEVEL_26'/);
    assert.match(migration, /'\$\$CLASS,utility,26'/);
    assert.match(migration, /rules @> '\[\{"tag":"select","attrs":\{"type":"Power","Category":"\$\$CLASS,utility,26"\}\}\]'::jsonb/,
      'a re-run must match nothing');
    assert.equal((migration.match(/UPDATE raw_elements/g) ?? []).length, 1, 'exactly one write');
    assert.ok(!/DELETE|DROP|TRUNCATE|INSERT/i.test(migration));
  });

  it('the pass69 repair script that added the select is gone, so it cannot be re-applied', () => {
    assert.equal(existsSync(fileURLToPath(new URL('../../../../scripts/repair-level26-utility.sql', import.meta.url))), false);
  });
});
