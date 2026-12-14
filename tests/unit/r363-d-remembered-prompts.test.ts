/**
 * 0.8.363 (f2hg2QAF "Readaloud text shows up every time I enter VTT", leD8SvPg "DM-requested checks show up every
 * time I refresh VTT"): what a player dismissed or answered is remembered per user and campaign
 * (`campaigns/{id}/promptsSeen/{uid}`, mirrored in the browser) — the read-aloud, the roll request, a granted attack, a
 * rest the DM called. The DM reads the answers: who rolled what, and can end the request.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { rememberId, mergeSeen, answersFor, promptKey, SEEN_CAP } from '../../packages/client/src/utils/rememberedPrompts.ts';

test('remembering adds the id; past the cap the oldest go', () => {
  assert.deepEqual(rememberId({}, 'ra:1', 5), { 'ra:1': 5 });
  const full = Object.fromEntries(Array.from({ length: SEEN_CAP }, (_, i) => [`k${i}`, i + 10]));
  const next = rememberId(full, 'new', 99999);
  assert.equal(Object.keys(next).length, SEEN_CAP);
  assert.equal('k0' in next, false, 'the oldest dropped');
  assert.equal(next.new, 99999);
});

test('this browser\'s copy and the server\'s merge: every id either has, the later time', () => {
  assert.deepEqual(mergeSeen({ a: 1, b: 5 }, { b: 3, c: 2 }), { a: 1, b: 5, c: 2 });
  assert.deepEqual(mergeSeen(null, { x: 1, bad: 'no' as unknown as number }), { x: 1 });
});

test('the DM reads each player\'s answer to the request, in the order they came, with success against the DC', () => {
  const a = (name: string, total: number, at: number) => ({ name, skill: 'Nature', expression: '1d20+8', results: [total - 8], total, dc: 15, at });
  const out = answersFor([
    { uid: 'p2', answers: { r1: a('Ryn', 9, 2) } },
    { uid: 'p1', answers: { r1: a('Artur', 20, 1), old: a('Artur', 3, 0) } },
    { uid: 'p3', answers: null },
  ], 'r1');
  assert.deepEqual(out.map(x => [x.name, x.total, x.success]), [['Artur', 20, true], ['Ryn', 9, false]]);
});

test('keys: one per prompt kind; a rest is remembered per character', () => {
  assert.equal(promptKey.readAloud('x'), 'ra:x');
  assert.equal(promptKey.rollRequest('x'), 'rr:x');
  assert.equal(promptKey.rest('c1', 'x'), 'rest:c1:x');
});

test('wiring: every one-shot prompt asks the store, waits for it, and is remembered when dealt with', () => {
  const page = readFileSync(new URL('../../packages/client/src/pages/VttPage.vue', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /const shownReadAloudIds = new Set/);
  assert.doesNotMatch(page, /const answeredRequestIds = ref/);
  assert.doesNotMatch(page, /const dismissedGrantIds = ref/);
  assert.match(page, /if \(!prompts\.ready\.value \|\| prompts\.has\(promptKey\.rollRequest\(req\.id\)\)\) return null;/);
  assert.match(page, /void prompts\.answer\(promptKey\.rollRequest\(req\.id\), req\.id, \{/);
  assert.match(page, /if \(!ready \|\| !ra \|\| prompts\.has\(promptKey\.readAloud\(ra\.id\)\)\) return;/);
  assert.match(page, /@click="dismissTrapBanner"/);
  assert.match(page, /data-testid="dm-roll-request"/);
  assert.match(page, /data-testid="dm-roll-end"/);
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  assert.match(rules, /match \/promptsSeen\/\{uid\} \{/);
});
