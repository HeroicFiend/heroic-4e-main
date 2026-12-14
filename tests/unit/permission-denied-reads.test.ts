/**
 * 0.8.317 round 2 — "FirebaseError: Missing or insufficient permissions." from four places (telemetry, 0.8.316):
 *   (a) /user/HeroicFiend      — getUserByUsername fell back to users/{uid} (owner-only) for EVERY visitor
 *                                 when the public mirror was missing; the page sat on "Loading profile…".
 *   (b) /pack/:id  (c) /homebrew — Subscribe wrote the reader's own subscription, then nudged the pack's
 *                                 subscriberCount, which the rules refused for any pack but your own.
 *   (d) /proving-grounds        — the sign-in watcher's lobby load ran bare; a refused read became an
 *                                 unhandled rejection and "No level N characters yet".
 * The reads are the pages' own; these pins keep each page asking only for what the rules allow that viewer
 * and handling a refusal. (Reproduced and re-checked on a dev port against prod Firestore, signed out and as the tester.)
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p: string) => readFileSync(new URL(`../../packages/client/src/${p}`, import.meta.url), 'utf8');

test('(a) a profile with no public mirror is private to everyone but its owner — no owner-only read for visitors', () => {
  const fb = src('firebase.ts');
  const fn = fb.slice(fb.indexOf('export async function getUserByUsername'), fb.indexOf('// ── Content reports'));
  const gate = fn.indexOf('if (auth?.currentUser?.uid !== uid) return null;');
  assert.ok(gate > 0, 'the owner-only fallback is gated on the viewer being the owner');
  assert.ok(gate < fn.indexOf('await getUserProfile(uid)'));
  assert.ok(fn.indexOf("doc(getDb(), 'publicProfiles', uid)") < gate, 'the public mirror is still read first');
  const page = src('pages/UserProfilePublicPage.vue');
  const load = page.slice(page.indexOf('async function loadProfile()'), page.indexOf('onMounted('));
  assert.match(load, /catch \(e\) \{[\s\S]*?code !== 'permission-denied'\) throw e;[\s\S]*?notFound\.value = true;/);
  assert.match(load, /finally \{\s*if \(mine === lookup\) loading\.value = false;/);
});

test('(a) the lookup waits for sign-in and runs again when the account changes (the owner on a hard load saw "private")', () => {
  const page = src('pages/UserProfilePublicPage.vue');
  assert.match(page, /onMounted\(async \(\) => \{\s*void loadSubscribedPacks\(\);\s*if \(auth\.isAuthReady\) await loadProfile\(\);\s*\}\);/);
  assert.match(page, /watch\(\(\) => \[auth\.isAuthReady, auth\.currentUser\?\.uid \?\? null\] as const, \(\[ready, next\], \[wasReady, prev\]\) => \{\s*if \(!ready \|\| \(wasReady && next === prev\)\) return;\s*void loadProfile\(\);/);
  // a later run supersedes one still in flight
  assert.match(page, /const mine = \+\+lookup;/);
  assert.match(page, /if \(mine !== lookup\) return;/);
  // Subscribe on this page is awaited and caught like the other two pages
  const toggle = page.slice(page.indexOf('async function toggleSubscribe'), page.indexOf('function joinYear'));
  assert.match(toggle, /try \{[\s\S]*?await (un)?subscribe\(pack\.id\);[\s\S]*?\} catch \(e\) \{[\s\S]*?toast\.error\(/);
});

test('(b)(c) the list, the subscriber document and the count go in ONE batch; a refused batch leaves the list standing', () => {
  const hb = src('firebaseHomebrew.ts');
  const write = hb.slice(hb.indexOf('async function writeSubscription'), hb.indexOf('export async function subscribeToHomebrewPack'));
  assert.match(write, /const subRef = doc\(getDb\(\), 'homebrewPacks', packId, 'subscribers', uid\);/);
  assert.match(write, /const batch = writeBatch\(getDb\(\)\);\s*batch\.update\(userRef, \{ subscribedPackIds: nextIds \}\);\s*if \(by === 1\) batch\.set\(subRef, \{ uid, createdAt: serverTimestamp\(\) \}\);\s*else batch\.delete\(subRef\);\s*batch\.update\(doc\(getDb\(\), 'homebrewPacks', packId\), \{ subscriberCount: increment\(by\) \}\);/);
  assert.match(write, /await batch\.commit\(\);\s*\} catch \(e\) \{\s*if \(\(e as \{ code\?: string \}\)\?\.code !== 'permission-denied'\) throw e;\s*await updateDoc\(userRef, \{ subscribedPackIds: nextIds \}\);/);
  const sub = hb.slice(hb.indexOf('export async function subscribeToHomebrewPack'), hb.indexOf('export async function getSubscribedPackIds'));
  assert.match(sub, /await writeSubscription\(uid, packId, \[\.\.\.current, packId\], 1\)/);
  assert.match(sub, /await writeSubscription\(uid, packId, current\.filter\(id => id !== packId\), -1\)/);
  assert.doesNotMatch(sub, /updateDoc\(doc\(getDb\(\), 'homebrewPacks'/, 'no lone count write');
  assert.match(hb, /packIds\.map\(id => getHomebrewPack\(id\)\.catch\(\(\) => null\)\)/);
});

test('(c) /homebrew awaits its Subscribe buttons and says when one fails', () => {
  const page = src('pages/HomebrewPage.vue');
  assert.match(page, /async function onSubscribe\(packId: string\) \{\s*try \{ await homebrew\.subscribe\(packId\); \}\s*catch \(e\) \{[^}]*toast\.error\(/);
  assert.match(page, /async function onUnsubscribe\(packId: string\) \{\s*try \{ await homebrew\.unsubscribe\(packId\); \}\s*catch \(e\) \{[^}]*toast\.error\(/);
});

test('(b) the pack page: a private or deleted pack is "not found", the button knows your subscription after a hard load', () => {
  const page = src('pages/HomebrewPackDetailPage.vue');
  const mounted = page.slice(page.indexOf('onMounted(async () => {'), page.indexOf('const filteredEntries'));
  assert.match(mounted, /catch \(e\) \{[\s\S]*?code !== 'permission-denied'\) throw e;\s*pack\.value = null;/);
  assert.match(mounted, /watch\(\(\) => auth\.currentUser\?\.uid, \(uid, old\) => \{ if \(uid && uid !== old\) void loadSubscribedPacks\(\); \}\);/);
  const toggle = page.slice(page.indexOf('async function toggleSubscribe'), page.indexOf('async function reportPack'));
  assert.match(toggle, /try \{[\s\S]*?\} catch \(e\) \{[\s\S]*?toast\.error\([\s\S]*?return;\s*\}/);
});

test('(d) the Proving Grounds lobby load retries a refused read once, then says so — never an unhandled rejection', () => {
  const page = src('pages/ProvingGroundsPage.vue');
  const fn = page.slice(page.indexOf('async function loadAll(attempt = 0)'), page.indexOf('onMounted('));
  assert.match(fn, /catch \(e\) \{[\s\S]*?if \(attempt === 0 && \(e as \{ code\?: string \}\)\?\.code === 'permission-denied'\) \{[\s\S]*?return loadAll\(1\);/);
  assert.match(fn, /listError\.value = "Couldn't load your characters and runs/);
  assert.match(fn, /finally \{\s*loading\.value = false;/);
  assert.match(page, /<p v-if="signedIn && listError" class="pg-error" role="alert">\{\{ listError \}\}<\/p>/);
  assert.match(page, /watch\(\(\) => auth\.currentUser\?\.uid, \(uid, old\) => \{\s*if \(uid && !old\) void loadAll\(\);/);
});

test('firestore.rules: the subscriber count follows ONE subscriber document per reader, in the same batch', () => {
  const rules = readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8');
  const packs = rules.slice(rules.indexOf('match /homebrewPacks/{packId}'), rules.indexOf('match /entries/{entryId}'));
  assert.match(packs, /function subscribedBefore\(\) \{\s*return exists\(\/databases\/\$\(database\)\/documents\/homebrewPacks\/\$\(packId\)\/subscribers\/\$\(request\.auth\.uid\)\);/);
  assert.match(packs, /function subscribedAfter\(\) \{\s*return existsAfter\(\/databases\/\$\(database\)\/documents\/homebrewPacks\/\$\(packId\)\/subscribers\/\$\(request\.auth\.uid\)\);/);
  assert.match(packs, /\(delta == 1 && subscribedAfter\(\) && !subscribedBefore\(\)\)\s*\|\| \(delta == -1 && !subscribedAfter\(\) && subscribedBefore\(\)\)/);
  assert.match(packs, /affectedKeys\(\)\.hasOnly\(\['subscriberCount'\]\)[\s\S]*?resource\.data\.visibility in \['public', 'unlisted'\][\s\S]*?request\.resource\.data\.subscriberCount is int[\s\S]*?>= 0[\s\S]*?subscriptionMovesBy\(request\.resource\.data\.subscriberCount - resource\.data\.get\('subscriberCount', 0\)\)/);
  assert.doesNotMatch(packs.replace(/\/\/.*$/gm, ''), /subscribedPackIds/, 'the list no longer decides the count');
  assert.doesNotMatch(packs, /subscriberCount - resource\.data\.get\('subscriberCount', 0\)\) in \[-1, 0, 1\]/, 'no free nudge');
  const subs = rules.slice(rules.indexOf('match /subscribers/{uid}'), rules.indexOf('match /ratings/{uid}'));
  assert.match(subs, /allow create: if request\.auth != null && request\.auth\.uid == uid\s*&& request\.resource\.data\.keys\(\)\.hasOnly\(\['uid', 'createdAt'\]\)\s*&& request\.resource\.data\.uid == uid\s*&& packCountAfter\(\) == packCountBefore\(\) \+ 1;/);
  assert.match(subs, /allow delete: if request\.auth != null && request\.auth\.uid == uid\s*&& packCountAfter\(\) == packCountBefore\(\) - 1;/);
  assert.doesNotMatch(subs, /allow (update|write)/, 'a subscriber document is never rewritten in place');
});
