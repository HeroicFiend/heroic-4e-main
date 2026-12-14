/**
 * Who runs the site comes from ONE document, Firestore meta/site { ownerUid, adminUids, qaViewerUids }: the rules
 * (isOwner, isQaViewer), the API's admin routes and the client's owner controls all read it. No username makes
 * anyone the owner any more, and no uid is written into the rules, the server or the pages.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isQaViewerUid, isSiteOwnerUid, parseSiteIdentity, NO_SITE_IDENTITY } from '../../packages/client/src/utils/siteIdentity.js';

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('meta/site is read defensively', () => {
  assert.deepEqual(parseSiteIdentity({ ownerUid: 'o', adminUids: ['a'], qaViewerUids: ['q', 7, ''] }), { ownerUid: 'o', qaViewerUids: ['q'] });
  assert.deepEqual(parseSiteIdentity(null), { ownerUid: null, qaViewerUids: [] });
  assert.deepEqual(parseSiteIdentity({ ownerUid: '', qaViewerUids: 'q' }), { ownerUid: null, qaViewerUids: [] });
  assert.deepEqual(parseSiteIdentity({ ownerUid: 42 }), { ownerUid: null, qaViewerUids: [] });
});

test('the owner is the uid meta/site names, never a signed-out visitor or an unknown owner', () => {
  const id = parseSiteIdentity({ ownerUid: 'owner1', qaViewerUids: ['qa1'] });
  assert.equal(isSiteOwnerUid(id, 'owner1'), true);
  assert.equal(isSiteOwnerUid(id, 'qa1'), false);
  assert.equal(isSiteOwnerUid(id, null), false);
  assert.equal(isSiteOwnerUid(NO_SITE_IDENTITY, 'owner1'), false);
  assert.equal(isSiteOwnerUid(null, 'owner1'), false);
  assert.equal(isQaViewerUid(id, 'qa1'), true);
  assert.equal(isQaViewerUid(id, 'owner1'), false);
  assert.equal(isQaViewerUid(null, 'qa1'), false);
});

test('the rules read meta/site for the owner and the QA viewer, and fail closed without it', () => {
  const rules = read('firestore.rules');
  const owner = /function isOwner\(\) \{([\s\S]*?)\n {4}\}/.exec(rules)?.[1] ?? '';
  assert.match(owner, /exists\(siteIdentityPath\(\)\)/);
  assert.match(owner, /get\('ownerUid', ''\) == request\.auth\.uid/);
  const qa = /function isQaViewer\(\) \{([\s\S]*?)\n {4}\}/.exec(rules)?.[1] ?? '';
  assert.match(qa, /get\('qaViewerUids', \[\]\)/);
  assert.match(rules, /function siteIdentityPath\(\) \{\s*return \/databases\/\$\(database\)\/documents\/meta\/site;/);
  assert.doesNotMatch(rules, /usernames\/heroicfiend/, 'a username no longer makes anyone the owner');
  assert.doesNotMatch(rules, /'[A-Za-z0-9]{28}'/, 'no account id is written into the rules');
  // meta stays read-only for clients
  assert.match(rules, /match \/meta\/\{docId\} \{\s*allow read: if true;\s*\}/);
});

test('the admin routes read meta/site (cached, failing closed) and carry no account ids', () => {
  const src = read('packages/server/src/routes/admin.ts');
  assert.match(src, /collection\('meta'\)\.doc\('site'\)/);
  assert.match(src, /SITE_IDENTITY_TTL_MS = 60_000/);
  assert.match(src, /return NOBODY;/);
  assert.doesNotMatch(src, /'[A-Za-z0-9]{28}'/, 'no account id in admin.ts');
  assert.doesNotMatch(src, /ADMIN_UIDS|VIEWER_UIDS/);
  for (const m of src.matchAll(/requireAdmin\(request, reply/g)) assert.ok(src.slice(Math.max(0, m.index! - 12), m.index).includes('await'), 'every call is awaited');
});

test('no page decides the owner from a username', () => {
  for (const p of ['packages/client/src/pages/IssueDetailPage.vue', 'packages/client/src/pages/HomebrewPackDetailPage.vue', 'packages/client/src/pages/AdminBugReportsPage.vue']) {
    const src = read(p);
    assert.doesNotMatch(src, /=== ?'heroicfiend'|OWNER_USERNAME|QA_VIEWER_USERNAME|ADMIN_UIDS/, p);
    assert.match(src, /useSiteIdentity\(\)/, p);
  }
});

test('set-site-identity.mjs writes only with --write and refuses an empty owner', () => {
  const src = read('scripts/set-site-identity.mjs');
  assert.match(src, /if \(!flag\('--write'\)\) \{/);
  assert.match(src, /REFUSED: ownerUid is empty/);
  assert.match(src, /collection\('meta'\)\.doc\('site'\)/);
});
