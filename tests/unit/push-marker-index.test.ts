/**
 * 0.8.353 (O-OPS-C): the daily sweep's push-marker half (functions/messagingJobs.js runPushMarkerSweep) runs a
 * collection-group range query that production refuses (FAILED_PRECONDITION) without a COLLECTION_GROUP single-field
 * index. The emulator never enforces indexes, so this pins the query shape to the index definition.
 *
 * Production (read-only, Nov 6): `gcloud firestore indexes fields describe at --collection-group=pushed
 * --project heroic4e-2cd02` → the ASCENDING COLLECTION_GROUP index is READY, and the 09:30 UTC scheduled run logged
 * "messaging: push marker sweep { scanned: 0, deleted: 0 }" with no error.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel: string) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');

test('runPushMarkerSweep queries pushed.at by collection group, ascending range — and that index is declared', () => {
  const jobs = read('functions/messagingJobs.js');
  const q = jobs.match(/collectionGroup\('pushed'\)\.where\('at', '<', \w+\)\.orderBy\('at'\)\.limit\(\w+\)/);
  assert.ok(q, 'the sweep query shape changed: re-check the index it needs');
  assert.doesNotMatch(jobs, /collectionGroup\('pushed'\)[^;]*orderBy\('at', 'desc'\)/);
  const idx = JSON.parse(read('firestore.indexes.json'));
  const field = (idx.fieldOverrides ?? []).find((f: { collectionGroup: string; fieldPath: string }) => f.collectionGroup === 'pushed' && f.fieldPath === 'at');
  assert.ok(field, 'fieldOverrides: pushed.at');
  assert.ok(field.indexes.some((i: { order?: string; queryScope?: string }) => i.order === 'ASCENDING' && i.queryScope === 'COLLECTION_GROUP'),
    'pushed.at needs an ASCENDING COLLECTION_GROUP index');
  // an override replaces the automatic indexes: keep the collection-scope ones too
  assert.ok(field.indexes.some((i: { order?: string; queryScope?: string }) => i.order === 'ASCENDING' && i.queryScope === 'COLLECTION'));
});
