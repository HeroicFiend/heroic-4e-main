/**
 * 0.8.353 (B-HYB3): migration 095's shape — the virtue at-will grant (Strike of Hope ID_FMP_POWER_13575, Vengeful Strike
 * ID_FMP_POWER_13580) leaves the two HYBRID cavalier packages only, every statement guarded. Dry-run on the local DB
 * (2026-11-06, inside a transaction rolled back): 2 / 2 rows, then 0 / 0; the packages keep their statadds.
 *
 * Run: node --import tsx --test tests/unit/b-hyb3-1106-migration-095.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../../packages/db/migrations/095_hybrid_cavalier_virtue_atwill_1106.sql', import.meta.url), 'utf8');
const body = sql.replace(/^\s*--.*$/gm, '');

test('095: the virtue at-will grant leaves the hybrid cavalier packages only, guarded', () => {
  const updates = body.split(/;\s*\n/).map(x => x.trim()).filter(x => /^UPDATE\s/.test(x));
  assert.equal(updates.length, 2);
  for (const u of updates) {
    assert.match(u, /internal_id IN \('ID_CDJ_HYBRID_CAVALIER_SACRIFICE', 'ID_CDJ_HYBRID_CAVALIER_VALOR'\)/);
    assert.doesNotMatch(u, /ID_WOG_CAVALIER_TRAIT_PACKAGE|ID_WOG_CAVALIER_CLASS_FEATURE/, 'the full cavalier is untouched');
  }
  assert.match(updates[0], /'ID_FMP_POWER_13575', 'ID_FMP_POWER_13580'/);
  assert.match(updates[0], /AND EXISTS \(/, 'guarded: only while the grant is there');
  assert.match(updates[1], /AND rules_text ~ /, 'guarded');
  assert.doesNotMatch(body, /\bDELETE\b|\bINSERT\b|\bDROP\b/i);
});
