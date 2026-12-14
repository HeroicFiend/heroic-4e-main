/**
 * 0.8.317 round 2: the hashed-asset archive (scripts/merge-asset-archive.mjs) is one per machine, shared by
 * every checkout, instead of one per checkout — a deploy from a second checkout shipped without the previous
 * release's chunks and broke tabs still open on it. A checkout's old per-checkout archive is merged in once.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { mergeAssetArchive, resolveArchiveDir } from '../../scripts/merge-asset-archive.mjs';

const DAY = 24 * 60 * 60 * 1000;

function sandbox() {
  const root = mkdtempSync(join(tmpdir(), 'h4e-archive-'));
  const dist = (name: string, files: Record<string, string>) => {
    const dir = join(root, name, 'dist', 'assets');
    mkdirSync(dir, { recursive: true });
    for (const [f, body] of Object.entries(files)) writeFileSync(join(dir, f), body);
    mkdirSync(join(dir, 'img'), { recursive: true }); // public/assets copies stay out of the archive
    writeFileSync(join(dir, 'img', 'logo.png'), 'png');
    return dir;
  };
  return { root, dist, archive: join(root, 'shared-archive'), done: () => rmSync(root, { recursive: true, force: true }) };
}

test('the archive lives at H4E_ASSET_ARCHIVE_DIR, else ~/.heroic4e-asset-archive', () => {
  assert.equal(resolveArchiveDir({}, '/home/someone'), join('/home/someone', '.heroic4e-asset-archive'));
  assert.equal(resolveArchiveDir({ H4E_ASSET_ARCHIVE_DIR: '   ' }, '/home/someone'), join('/home/someone', '.heroic4e-asset-archive'));
  const custom = resolveArchiveDir({ H4E_ASSET_ARCHIVE_DIR: join(tmpdir(), 'x-archive') }, '/home/someone');
  assert.equal(custom, join(tmpdir(), 'x-archive'));
});

test('a deploy from a SECOND checkout still carries the first checkout\'s release', async () => {
  const s = sandbox();
  try {
    const t0 = Date.now();
    const a = s.dist('checkoutA', { 'index-AAA.js': 'a', 'router-AAA.js': 'ra', 'vendor-SAME.js': 'v' });
    const r1 = await mergeAssetArchive({ distAssets: a, archiveDir: s.archive, now: t0 });
    assert.equal(r1.ingested, 3);
    assert.equal(r1.injected, 0);
    // Another checkout, a later build: new hashes, one shared vendor chunk.
    const b = s.dist('checkoutB', { 'index-BBB.js': 'b', 'vendor-SAME.js': 'v' });
    const r2 = await mergeAssetArchive({ distAssets: b, archiveDir: s.archive, now: t0 + DAY });
    assert.equal(r2.ingested, 1);
    assert.equal(r2.injected, 2, 'the previous release\'s index + router chunks ride along');
    assert.deepEqual(readdirSync(b).filter(f => f.endsWith('.js')).sort(), ['index-AAA.js', 'index-BBB.js', 'router-AAA.js', 'vendor-SAME.js']);
    assert.ok(!existsSync(join(s.archive, 'files', 'img')), 'subdirectories never enter the archive');
    // Seven and a half days on, A's chunks have aged out (last built at t0); B's (t0 + 1 day) and the vendor
    // chunk that is still built stay.
    const c = s.dist('checkoutC', { 'index-CCC.js': 'c', 'vendor-SAME.js': 'v' });
    const r3 = await mergeAssetArchive({ distAssets: c, archiveDir: s.archive, now: t0 + 7.5 * DAY });
    assert.equal(r3.pruned, 2);
    assert.deepEqual(readdirSync(c).filter(f => f.endsWith('.js')).sort(), ['index-BBB.js', 'index-CCC.js', 'vendor-SAME.js']);
  } finally { s.done(); }
});

test('an old per-checkout archive is merged in once, keeping the widest seen-window, then marked', async () => {
  const s = sandbox();
  try {
    const t0 = Date.now();
    // The shared archive already knows the vendor chunk (first seen yesterday).
    const first = s.dist('first', { 'vendor-SAME.js': 'v' });
    await mergeAssetArchive({ distAssets: first, archiveDir: s.archive, now: t0 - DAY });
    // This checkout's old archive: an older release's chunk, the vendor chunk seen earlier, and one past the window.
    const legacy = join(s.root, 'checkoutL', 'packages', 'client', '.asset-archive');
    mkdirSync(join(legacy, 'files'), { recursive: true });
    for (const f of ['index-OLD.js', 'vendor-SAME.js', 'index-ANCIENT.js']) writeFileSync(join(legacy, 'files', f), f);
    writeFileSync(join(legacy, 'manifest.json'), JSON.stringify({ files: {
      'index-OLD.js': { firstSeen: t0 - 3 * DAY, lastSeen: t0 - 2 * DAY },
      'vendor-SAME.js': { firstSeen: t0 - 5 * DAY, lastSeen: t0 - 2 * DAY },
      'index-ANCIENT.js': { firstSeen: t0 - 40 * DAY, lastSeen: t0 - 30 * DAY },
    } }));
    const now = s.dist('checkoutL', { 'index-NEW.js': 'n', 'vendor-SAME.js': 'v' });
    const r = await mergeAssetArchive({ distAssets: now, archiveDir: s.archive, legacyDirs: [legacy], now: t0 });
    assert.equal(r.migrated, 1, 'only the chunk the shared archive lacked is copied; the ancient one is skipped');
    assert.ok(existsSync(join(now, 'index-OLD.js')), 'the old checkout\'s release rides along');
    assert.ok(!existsSync(join(now, 'index-ANCIENT.js')));
    const manifest = JSON.parse(readFileSync(join(s.archive, 'manifest.json'), 'utf8'));
    assert.equal(manifest.files['vendor-SAME.js'].firstSeen, t0 - 5 * DAY, 'earliest firstSeen wins');
    assert.equal(manifest.files['vendor-SAME.js'].lastSeen, t0, 'the current build is the latest sighting');
    assert.ok(existsSync(join(legacy, 'MIGRATED')));
    // A second run (a fresh build — vite empties dist) does not read it again.
    rmSync(join(s.archive, 'files', 'index-OLD.js'));
    delete manifest.files['index-OLD.js'];
    writeFileSync(join(s.archive, 'manifest.json'), JSON.stringify(manifest));
    const rebuilt = s.dist('checkoutL2', { 'index-NEW.js': 'n', 'vendor-SAME.js': 'v' });
    const again = await mergeAssetArchive({ distAssets: rebuilt, archiveDir: s.archive, legacyDirs: [legacy], now: t0 + 1000 });
    assert.equal(again.migrated, 0);
    assert.ok(!existsSync(join(s.archive, 'files', 'index-OLD.js')));
  } finally { s.done(); }
});

test('a crashed run\'s lock (its pid is gone) is cleared at once — no minute-long wait, no deploy without the archive', async () => {
  const s = sandbox();
  try {
    const d = s.dist('x', { 'index-X.js': 'x' });
    mkdirSync(s.archive, { recursive: true });
    const child = spawnSync(process.execPath, ['-e', '0']);
    assert.ok(child.pid, 'a finished child process gives a pid nobody holds');
    writeFileSync(join(s.archive, '.lock'), `${child.pid} ${new Date().toISOString()}\n`);
    const t = Date.now();
    const r = await mergeAssetArchive({ distAssets: d, archiveDir: s.archive, lock: { waitMs: 5_000, staleMs: 60 * 60_000 } });
    assert.equal(r.ingested, 1);
    assert.ok(Date.now() - t < 2_000, `took ${Date.now() - t} ms`);
  } finally { s.done(); }
});

test('a lock that cannot be removed ends in the timeout, never a spin', async () => {
  const s = sandbox();
  try {
    const d = s.dist('x', { 'index-X.js': 'x' });
    // A non-empty DIRECTORY where the lock file goes: 'wx' sees it as held, and rm (not recursive) cannot clear it.
    mkdirSync(join(s.archive, '.lock', 'inner'), { recursive: true });
    const old = new Date(Date.now() - 60 * 60_000);
    utimesSync(join(s.archive, '.lock'), old, old);
    const t = Date.now();
    await assert.rejects(
      mergeAssetArchive({ distAssets: d, archiveDir: s.archive, lock: { waitMs: 300, staleMs: 1_000 } }),
      /locked by another run/,
    );
    assert.ok(Date.now() - t < 3_000, `gave up after ${Date.now() - t} ms`);
  } finally { s.done(); }
});

test('a live run\'s lock (this very process) is waited on, then times out', async () => {
  const s = sandbox();
  try {
    const d = s.dist('x', { 'index-X.js': 'x' });
    mkdirSync(s.archive, { recursive: true });
    writeFileSync(join(s.archive, '.lock'), `${process.pid} ${new Date().toISOString()}\n`);
    await assert.rejects(
      mergeAssetArchive({ distAssets: d, archiveDir: s.archive, lock: { waitMs: 300, staleMs: 60 * 60_000 } }),
      /locked by another run/,
    );
  } finally { s.done(); }
});

test('two runs never write the manifest at once: a live lock waits, a crashed run\'s lock is broken', async () => {
  const s = sandbox();
  try {
    const d = s.dist('x', { 'index-X.js': 'x' });
    mkdirSync(s.archive, { recursive: true });
    writeFileSync(join(s.archive, '.lock'), 'other run');
    await assert.rejects(
      mergeAssetArchive({ distAssets: d, archiveDir: s.archive, lock: { waitMs: 300, staleMs: 60_000 } }),
      /locked by another run/,
    );
    // The same lock, twenty minutes old, is a crashed run's.
    const old = new Date(Date.now() - 20 * 60_000);
    utimesSync(join(s.archive, '.lock'), old, old);
    const r = await mergeAssetArchive({ distAssets: d, archiveDir: s.archive, lock: { waitMs: 300 } });
    assert.equal(r.ingested, 1);
    assert.ok(!existsSync(join(s.archive, '.lock')), 'the lock is released afterwards');
  } finally { s.done(); }
});
