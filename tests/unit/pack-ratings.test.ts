/**
 * Homebrew pack ratings: functions/packRatingsCore.js recounts a pack's ratingCount / ratingAverage from its ratings
 * documents; the trigger in functions/packRatings.js writes them with the Admin SDK. firestore.rules no longer lets a
 * client write either number, and the client stops trying (firebaseRatings.ts).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
// @ts-ignore — plain JS module without types (functions/ has no build step)
import * as core from '../../functions/packRatingsCore.js';

const C = core as any;
const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('count and one-decimal average of valid ratings', () => {
  assert.deepEqual(C.summarizeRatings([]), { ratingCount: 0, ratingAverage: 0 });
  assert.deepEqual(C.summarizeRatings([{ stars: 5 }]), { ratingCount: 1, ratingAverage: 5 });
  assert.deepEqual(C.summarizeRatings([{ stars: 5 }, { stars: 4 }, { stars: 4 }]), { ratingCount: 3, ratingAverage: 4.3 });
  assert.deepEqual(C.summarizeRatings([{ stars: 1 }, { stars: 2 }]), { ratingCount: 2, ratingAverage: 1.5 });
});

test('a document that is not a 1–5 whole-star rating is not counted', () => {
  const bad = [{ stars: 0 }, { stars: 6 }, { stars: 4.5 }, { stars: '5' }, { stars: null }, {}, null, { stars: -3 }, { stars: 1e9 }];
  assert.deepEqual(C.summarizeRatings([...bad, { stars: 3 }]), { ratingCount: 1, ratingAverage: 3 });
  assert.deepEqual(C.summarizeRatings(undefined), { ratingCount: 0, ratingAverage: 0 });
});

test('the pack is written only when its numbers differ', () => {
  const s = { ratingCount: 2, ratingAverage: 4.5 };
  assert.equal(C.ratingFieldsToWrite({ ratingCount: 2, ratingAverage: 4.5, name: 'x' }, s), null);
  assert.deepEqual(C.ratingFieldsToWrite({ ratingCount: 1, ratingAverage: 4 }, s), s);
  assert.deepEqual(C.ratingFieldsToWrite({ name: 'never rated' }, s), s);
  assert.deepEqual(C.ratingFieldsToWrite({ ratingCount: 1, ratingAverage: 5 }, { ratingCount: 0, ratingAverage: 0 }), { ratingCount: 0, ratingAverage: 0 });
  assert.equal(C.ratingFieldsToWrite(null, s), null, 'a deleted pack is never recreated');
});

test('the trigger is registered, watches the ratings documents and writes in a transaction', () => {
  const index = read('functions/index.js');
  assert.match(index, /export \* from '\.\/packRatings\.js';/);
  const trig = read('functions/packRatings.js');
  assert.match(trig, /onDocumentWritten\(\s*'homebrewPacks\/\{packId\}\/ratings\/\{uid\}'/);
  assert.match(trig, /runTransaction/);
  assert.match(trig, /if \(!pack\.exists\) return;/);
});

test('the client no longer writes the aggregates, and the rules give clients no arm for them', () => {
  const client = read('packages/client/src/firebaseRatings.ts');
  assert.doesNotMatch(client, /ratingAverage:\s/, 'firebaseRatings.ts writes no ratingAverage');
  assert.doesNotMatch(client, /recalculatePackRating/);
  const rules = read('firestore.rules');
  const pack = /match \/homebrewPacks\/\{packId\} \{([\s\S]*?)\n {6}match \/entries/.exec(rules)?.[1] ?? '';
  assert.ok(pack, 'the homebrewPacks block is in firestore.rules');
  assert.doesNotMatch(pack, /hasOnly\(\['ratingCount', 'ratingAverage'\]\)/, 'no client arm for the rating numbers');
  assert.match(pack, /'ratingCount', 'ratingAverage'/, 'the owner may not set them either (sitePackFields)');
});

test('the shown estimate after rating moves the average the way the recount will', async () => {
  const { estimateRatingAfter } = await import('../../packages/client/src/utils/packRatingEstimate.js');
  assert.deepEqual(estimateRatingAfter({ ratingCount: 0, ratingAverage: 0 }, null, 4), { ratingCount: 1, ratingAverage: 4 });
  assert.deepEqual(estimateRatingAfter({ ratingCount: 2, ratingAverage: 4.5 }, null, 3), { ratingCount: 3, ratingAverage: 4 });
  assert.deepEqual(estimateRatingAfter({ ratingCount: 2, ratingAverage: 4.5 }, 5, 3), { ratingCount: 2, ratingAverage: 3.5 });
  assert.deepEqual(estimateRatingAfter({}, null, 5), { ratingCount: 1, ratingAverage: 5 });
});
