/**
 * 0.8.351 (B-HYB2): migration 093's shape — every statement guarded (a re-run is all zeros; applied twice on the local
 * DB 2026-11-05: 1/1/2/2 rows, then 0/0/0/0), the level-1 poison row copied from the level-5 one, the vice at-will
 * grants removed from the two HYBRID packages only (never the full blackguard's 815/816).
 *
 * Run: node --import tsx --test tests/unit/b-hyb2-1105-migration-093.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const sql = readFileSync(new URL('../../packages/db/migrations/093_hybrid_executioner_blackguard_1105.sql', import.meta.url), 'utf8');
const body = sql.replace(/^\s*--.*$/gm, '');

test('093: Hybrid Poison Use 1 — copied from ID_CDJ_POWER_40006, level 1, the "Assassin Poison,1" recipe select, guarded', () => {
  assert.match(body, /INSERT INTO entries[\s\S]+'ID_H4E_POWER_HYBRID_POISON_USE_1', e\.category, 'Hybrid Poison Use 1', 1,[\s\S]+WHERE e\.internal_id = 'ID_CDJ_POWER_40006'\s+AND NOT EXISTS \(SELECT 1 FROM entries WHERE internal_id = 'ID_H4E_POWER_HYBRID_POISON_USE_1'\)/);
  assert.match(body, /INSERT INTO raw_elements[\s\S]+"Category":"Assassin Poison,1"[\s\S]+AND NOT EXISTS \(SELECT 1 FROM raw_elements WHERE internal_id = 'ID_H4E_POWER_HYBRID_POISON_USE_1'\)/);
});

test('093: the vice at-will grant leaves the hybrid vice packages only', () => {
  const updates = body.split(/;\s*\n/).map(x => x.trim()).filter(x => /^UPDATE\s/.test(x));
  assert.equal(updates.length, 2);
  for (const u of updates) {
    assert.match(u, /internal_id IN \('ID_CDJ_TRAIT_PACKAGE_HYBRID_FURY', 'ID_CDJ_TRAIT_PACKAGE_HYBRID_DOMINATION'\)/);
    assert.doesNotMatch(u, /ID_FMP_TRAIT_PACKAGE_81[56]/);
  }
  assert.match(updates[0], /AND EXISTS \(/, 'guarded: only while the grant is there');
  assert.match(updates[1], /AND rules_text ~ /, 'guarded');
});
