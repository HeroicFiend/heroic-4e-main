/**
 * 0.8.351 (B-RULES2, owed 28): migration 092 restores Deft Blade's missing Melee Training (Dexterity) gate — pinned
 * here without a database (tests/unit/data-patches-1103.test.ts does the same for 088). Verified against the local
 * compendium inside a rolled-back transaction: first run 1 row, re-run 0 (scripts/qa-tmp/diff-data-patches-1105.mjs).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const SQL = readFileSync(new URL('../../packages/db/migrations/092_data_patches_b_rules2_1105.sql', import.meta.url), 'utf8');

test('092 gates only the ungated Dexterity line of Deft Blade, idempotently', () => {
  assert.match(SQL, /WHERE re\.internal_id = 'ID_FMP_FEAT_2490'/);
  assert.match(SQL, /jsonb_set\(n, '\{attrs,requires\}', '"ID_INTERNAL_FEAT_MELEE_TRAINING_\(DEXTERITY\)"'::jsonb\)/);
  // Guarded twice: the line must be the Dexterity one AND carry no requires (Weapon Finesse's twin keeps its own).
  assert.equal((SQL.match(/NOT \(n->'attrs' \? 'requires'\)/g) ?? []).length, 2);
  assert.match(SQL, /^BEGIN;$/m);
  assert.match(SQL, /^COMMIT;$/m);
});
