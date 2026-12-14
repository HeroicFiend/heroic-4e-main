/**
 * The site's identity is settings, not code: its address, name, community Discord and bug-tracker switch are read
 * from the environment by one small module per runtime (packages/server/src/site.ts, functions/site.js,
 * packages/client/src/site.ts). These tests pin each module's defaults, overrides and refusals.
 *
 * Run: node --import tsx --test tests/unit/site-settings.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SITE_NAME, DEV_SITE_ORIGIN, siteFromEnv, isProductionEnv } from '../../packages/server/src/site.ts';
// @ts-expect-error — plain JS module of the functions package
import * as fnSite from '../../functions/site.js';
import { siteDiscordInvite, siteHost, siteLabel, siteName, siteOrigin, siteTrackerOn } from '../../packages/client/src/site.ts';
import { isAllowedMapImageUrl } from '../../packages/server/src/routes/mapImage.ts';

const F = fnSite as any;

// ── Server ───────────────────────────────────────────────────────────────────

test('server: local development with nothing set gets the dev address and the software\'s own name', () => {
  const s = siteFromEnv({});
  assert.equal(s.origin, DEV_SITE_ORIGIN);
  assert.equal(s.origin, 'http://localhost:5173');
  assert.equal(s.host, 'localhost:5173');
  assert.equal(s.name, DEFAULT_SITE_NAME);
  assert.equal(s.name, 'Heroic 4e');
  assert.equal(s.firebaseProjectId, '');
});

test('server: the settings override the defaults; a trailing slash is dropped; blank values count as unset', () => {
  const s = siteFromEnv({ SITE_ORIGIN: ' https://tabletop.example/ ', SITE_NAME: ' Tabletop ', FIREBASE_PROJECT_ID: 'demo-proj' });
  assert.deepEqual(s, { origin: 'https://tabletop.example', host: 'tabletop.example', name: 'Tabletop', firebaseProjectId: 'demo-proj' });
  assert.equal(siteFromEnv({ SITE_ORIGIN: 'https://tabletop.example//' }).origin, 'https://tabletop.example');
  assert.equal(siteFromEnv({ SITE_ORIGIN: 'http://localhost:8080' }).host, 'localhost:8080');
  assert.equal(siteFromEnv({ SITE_NAME: '   ' }).name, 'Heroic 4e');
  assert.equal(siteFromEnv({ GOOGLE_CLOUD_PROJECT: 'from-gcp' }).firebaseProjectId, 'from-gcp');
  assert.equal(siteFromEnv({ FIREBASE_PROJECT_ID: 'a', GOOGLE_CLOUD_PROJECT: 'b' }).firebaseProjectId, 'a');
  // A blank first choice does not hide the next one.
  assert.equal(siteFromEnv({ FIREBASE_PROJECT_ID: '  ', GOOGLE_CLOUD_PROJECT: 'from-gcp' }).firebaseProjectId, 'from-gcp');
  // The parsed origin is what is kept: the host in lower case, a default port dropped.
  assert.equal(siteFromEnv({ SITE_ORIGIN: 'HTTPS://Tabletop.Example:443' }).origin, 'https://tabletop.example');
});

test('server: refuses to start on Cloud Run or in production without SITE_ORIGIN, naming the setting', () => {
  assert.equal(isProductionEnv({ K_SERVICE: 'api' }), true);
  assert.equal(isProductionEnv({ NODE_ENV: 'production' }), true);
  assert.equal(isProductionEnv({ NODE_ENV: 'development' }), false);
  assert.throws(() => siteFromEnv({ K_SERVICE: 'api' }), /SITE_ORIGIN/);
  assert.throws(() => siteFromEnv({ NODE_ENV: 'production' }), /SITE_ORIGIN/);
  assert.throws(() => siteFromEnv({ NODE_ENV: 'production', SITE_ORIGIN: '  ' }), /SITE_ORIGIN/);
  assert.equal(siteFromEnv({ K_SERVICE: 'api', SITE_ORIGIN: 'https://tabletop.example' }).origin, 'https://tabletop.example');
});

test('server: an origin that is not a plain http(s) address is refused', () => {
  for (const bad of ['tabletop.example', 'ftp://tabletop.example', 'https://tabletop.example/?x=1', 'https://u:p@tabletop.example',
    'https://tabletop.example/app', 'https://tabletop.example/a"b&c', 'https://tabletop.example/#top']) {
    assert.throws(() => siteFromEnv({ SITE_ORIGIN: bad }), /SITE_ORIGIN/, bad);
  }
});

test('server: the map-image proxy fetches only from this project\'s own storage buckets', () => {
  const ok = (u: string, project = 'demo-proj') => isAllowedMapImageUrl(new URL(u), project);
  const host = 'https://firebasestorage.googleapis.com';
  assert.equal(ok(`${host}/v0/b/demo-proj.firebasestorage.app/o/maps%2Fa.webp?alt=media&token=t`), true);
  assert.equal(ok(`${host}/v0/b/demo-proj.appspot.com/o/maps%2Fa.webp?alt=media`), true);
  assert.equal(ok(`${host}:443/v0/b/demo-proj.appspot.com/o/a.webp`), true, 'the default port is the same address');
  // No project configured (or a blank one): nothing is allowed.
  assert.equal(ok(`${host}/v0/b/.firebasestorage.app/o/a.webp`, ''), false);
  assert.equal(ok(`${host}/v0/b/demo-proj.firebasestorage.app/o/a.webp`, '   '), false);
  // Another project whose name starts the same, and a bucket named after this project under someone else's domain.
  assert.equal(ok(`${host}/v0/b/demo-projx.firebasestorage.app/o/a.webp`), false);
  assert.equal(ok(`${host}/v0/b/demo-proj.other-owner.example/o/a.webp`), false);
  assert.equal(ok(`${host}/v0/b/demo-proj.firebasestorage.app.other.example/o/a.webp`), false);
  assert.equal(ok(`${host}/v0/b/demo-proj.firebasestorage.app%2F..%2Fother/o/a.webp`), false);
  assert.equal(ok(`${host}/v0/b/other/../demo-proj.appspot.com.evil/o/a.webp`), false);
  // Not https, another host, another port, a sign-in part.
  assert.equal(ok('http://firebasestorage.googleapis.com/v0/b/demo-proj.appspot.com/o/a.webp'), false);
  assert.equal(ok('https://storage.example/v0/b/demo-proj.appspot.com/o/a.webp'), false);
  assert.equal(ok('https://firebasestorage.googleapis.com.other.example/v0/b/demo-proj.appspot.com/o/a.webp'), false);
  assert.equal(ok(`${host}:8443/v0/b/demo-proj.appspot.com/o/a.webp`), false);
  assert.equal(ok('https://u:p@firebasestorage.googleapis.com/v0/b/demo-proj.appspot.com/o/a.webp'), false);
});

// ── Functions ────────────────────────────────────────────────────────────────

test('functions: settings from the environment, with no address at all when SITE_ORIGIN is missing', () => {
  assert.deepEqual(F.siteFromEnv({}), { origin: '', host: '', name: 'Heroic 4e' });
  assert.deepEqual(F.siteFromEnv({ SITE_ORIGIN: 'https://tabletop.example/', SITE_NAME: 'Tabletop' }),
    { origin: 'https://tabletop.example', host: 'tabletop.example', name: 'Tabletop' });
  assert.equal(F.siteFromEnv({ SITE_ORIGIN: 'not an address' }).origin, '');
  // A path, a query or a sign-in part makes the value unusable; the parsed origin is what is kept.
  for (const bad of ['https://tabletop.example/app', 'https://tabletop.example/a"b&c', 'https://tabletop.example/?x=1', 'https://u:p@tabletop.example', 'ftp://tabletop.example']) {
    assert.equal(F.siteFromEnv({ SITE_ORIGIN: bad }).origin, '', bad);
  }
  assert.equal(F.siteFromEnv({ SITE_ORIGIN: 'HTTPS://Tabletop.Example:443/' }).origin, 'https://tabletop.example');
});

test('functions: siteLink is the configured address plus the path, or null (never another site) when unset', () => {
  const saved = process.env.SITE_ORIGIN;
  const errors: unknown[] = [];
  const realError = console.error;
  console.error = (...a: unknown[]) => { errors.push(a); };
  try {
    delete process.env.SITE_ORIGIN;
    assert.equal(F.siteLink('/bugs/abc'), null);
    assert.equal(F.siteLink('/bugs/def'), null);
    assert.equal(errors.length, 1, 'one logged error per instance, not one per message');
    assert.match(String((errors[0] as unknown[])[0]), /SITE_ORIGIN/);
    process.env.SITE_ORIGIN = 'https://tabletop.example';
    assert.equal(F.siteLink('/bugs/abc'), 'https://tabletop.example/bugs/abc');
  } finally {
    console.error = realError;
    if (saved === undefined) delete process.env.SITE_ORIGIN; else process.env.SITE_ORIGIN = saved;
  }
});

// ── Client ───────────────────────────────────────────────────────────────────

test('client: unset settings give no address outside a browser, the default name, no Discord link and the tracker on', () => {
  for (const k of ['VITE_SITE_ORIGIN', 'VITE_SITE_NAME', 'VITE_SITE_DISCORD_INVITE', 'VITE_SITE_TRACKER']) delete process.env[k];
  assert.equal(siteOrigin(), '');
  assert.equal(siteHost(), '');
  assert.equal(siteName(), 'Heroic 4e');
  assert.equal(siteLabel(), 'Heroic 4e');
  assert.equal(siteDiscordInvite(), '');
  assert.equal(siteTrackerOn(), true);
});

test('client: in a browser with no origin configured, the page\'s own address is the site', () => {
  delete process.env.VITE_SITE_ORIGIN;
  const g = globalThis as { location?: unknown };
  const had = 'location' in g;
  const saved = g.location;
  g.location = { origin: 'http://192.168.1.20:5173' };
  try {
    assert.equal(siteOrigin(), 'http://192.168.1.20:5173');
    assert.equal(siteHost(), '192.168.1.20:5173');
  } finally {
    if (had) g.location = saved; else delete g.location;
  }
});

test('client: the settings override the defaults', () => {
  process.env.VITE_SITE_ORIGIN = 'https://tabletop.example/';
  process.env.VITE_SITE_NAME = 'Tabletop';
  process.env.VITE_SITE_DISCORD_INVITE = 'https://discord.example/invite';
  process.env.VITE_SITE_TRACKER = 'OFF';
  try {
    assert.equal(siteOrigin(), 'https://tabletop.example');
    assert.equal(siteHost(), 'tabletop.example');
    assert.equal(siteLabel(), 'tabletop.example');
    assert.equal(siteName(), 'Tabletop');
    assert.equal(siteDiscordInvite(), 'https://discord.example/invite');
    assert.equal(siteTrackerOn(), false);
    process.env.VITE_SITE_TRACKER = 'on';
    assert.equal(siteTrackerOn(), true);
    // Only the scheme and host of the address are kept; a value that is not an http(s) address counts as unset.
    process.env.VITE_SITE_ORIGIN = 'https://Tabletop.Example/some/page?x=1';
    assert.equal(siteOrigin(), 'https://tabletop.example');
    process.env.VITE_SITE_ORIGIN = 'tabletop.example';
    assert.equal(siteOrigin(), '');
    // The invite becomes a link: a script address is never one.
    process.env.VITE_SITE_DISCORD_INVITE = 'javascript:alert(1)';
    assert.equal(siteDiscordInvite(), '');
    process.env.VITE_SITE_DISCORD_INVITE = 'not a link';
    assert.equal(siteDiscordInvite(), '');
  } finally {
    for (const k of ['VITE_SITE_ORIGIN', 'VITE_SITE_NAME', 'VITE_SITE_DISCORD_INVITE', 'VITE_SITE_TRACKER']) delete process.env[k];
  }
});
