#!/usr/bin/env node
/**
 * OPS-1 — chunk continuity across deploys.
 *
 * Every deploy replaces the hosted file set, so the previous release's
 * hashed chunks 404 for any tab opened before the deploy. A lazy route
 * load then gets index.html instead of JS ("Failed to fetch dynamically
 * imported module" — the top client error on rapid-deploy days) and the
 * stale-chunk recovery hard-reloads the tab, kicking testers out of live
 * delves mid-fight.
 *
 * Fix: keep a rolling local archive of every release's hashed assets and
 * fold the still-fresh ones back into dist/ before `firebase deploy`. An
 * old tab then loads its own build's chunks and keeps working until the
 * user reloads at their own pace. Hosting uploads are content-addressed,
 * so re-including files from prior releases costs nothing to upload.
 *
 * Scope: top-level FILES of dist/assets only — that's exactly the vite
 * build output (hashed js/css). Subdirectories under assets/ are verbatim
 * copies of public/assets (stable names, never orphaned) and stay out of
 * the archive.
 *
 * Runs between build and deploy (see deploy:hosting). Fail-open: any
 * failure here degrades to today's behavior (no continuity), never blocks
 * a deploy.
 *
 * Retention: a file stays archived while it was part of ANY build within
 * the last RETENTION_DAYS (lastSeen-based, so a vendor chunk that keeps
 * its hash for a month is never pruned while still current). Override
 * with H4E_ASSET_RETENTION_DAYS.
 *
 * WHERE (0.8.317 round 2): one archive per MACHINE, not per checkout.
 * It used to live in each checkout's packages/client/.asset-archive, so a
 * deploy from a second checkout (a worktree, the integration checkout) saw
 * an empty archive and shipped without the previous release's chunks — the
 * September 12 deploy broke every tab still open on 0.8.265 ("Unable to
 * preload CSS", "Failed to fetch dynamically imported module"). The
 * archive now lives at H4E_ASSET_ARCHIVE_DIR, default
 * ~/.heroic4e-asset-archive (%USERPROFILE%\.heroic4e-asset-archive on
 * Windows), shared by every checkout. A checkout's old per-checkout archive
 * is merged into it on that checkout's first run (files it lacks, and the
 * widest firstSeen/lastSeen per file) and then marked MIGRATED, so it is
 * never read again. A lock file keeps two deploys from writing the
 * manifest at once.
 */
import {
  closeSync, cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const LOCK_WAIT_MS = 60_000;
const LOCK_STALE_MS = 15 * 60_000;

/** The shared archive: H4E_ASSET_ARCHIVE_DIR, else ~/.heroic4e-asset-archive. */
export function resolveArchiveDir(env = process.env, home = homedir()) {
  const fromEnv = (env.H4E_ASSET_ARCHIVE_DIR ?? '').trim();
  return fromEnv ? resolve(fromEnv) : join(home, '.heroic4e-asset-archive');
}

function loadManifest(file) {
  try {
    const m = JSON.parse(readFileSync(file, 'utf8'));
    if (m && typeof m.files === 'object' && m.files) return m;
  } catch { /* first run or corrupt — rebuild below */ }
  return { files: {} };
}

function saveManifest(file, manifest) {
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(manifest, null, 1));
  renameSync(tmp, file);
}

function topLevelFiles(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => e.name);
}

/** True when `pid` names a running process (EPERM: it exists, we just may not signal it). */
function pidAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (err) { return err?.code === 'EPERM'; }
}

/** A lock nobody holds any more: its recorded pid is not a running process (a crashed run — cleared at once,
 *  so the next deploy neither waits nor ships without the previous chunks), or it is older than `staleMs`. */
function lockAbandoned(lock, staleMs) {
  let mtimeMs;
  try { mtimeMs = statSync(lock).mtimeMs; } catch { return false; /* gone already — just retry */ }
  let pid = NaN;
  try { pid = Number.parseInt(readFileSync(lock, 'utf8'), 10); } catch { /* unreadable — age decides */ }
  if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && !pidAlive(pid)) return true;
  return Date.now() - mtimeMs > staleMs;
}

/** Exclusive lock on the shared archive: a lock file created with 'wx' that records our pid. An abandoned lock
 *  is cleared; every pass that does not get the lock waits and counts toward the timeout — a lock that cannot
 *  be removed ends in the timeout error (fail-open upstream), never in a spin. Returns a release function. */
async function acquireLock(archiveDir, { waitMs = LOCK_WAIT_MS, staleMs = LOCK_STALE_MS } = {}) {
  const lock = join(archiveDir, '.lock');
  const started = Date.now();
  for (;;) {
    try {
      const fd = openSync(lock, 'wx');
      writeFileSync(fd, `${process.pid} ${new Date().toISOString()}\n`);
      closeSync(fd);
      return () => rmSync(lock, { force: true });
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err;
    }
    let cleared = false;
    if (lockAbandoned(lock, staleMs)) {
      try { rmSync(lock, { force: true }); cleared = !existsSync(lock); } catch { /* could not remove it — wait it out */ }
    }
    if (Date.now() - started > waitMs) throw new Error(`archive locked by another run (${lock})`);
    await new Promise((r) => setTimeout(r, cleared ? 25 : 500));
  }
}

/**
 * Fold a checkout's old per-checkout archive into the shared one, once. Returns how many files it brought.
 * Files the shared archive lacks are copied; a file both know keeps the earliest firstSeen and the latest
 * lastSeen. The legacy directory is then marked MIGRATED (and left on disk) so later runs skip it.
 */
function migrateLegacyArchive(legacyDir, archiveFiles, manifest, now, retentionMs) {
  if (!existsSync(legacyDir) || existsSync(join(legacyDir, 'MIGRATED'))) return 0;
  const legacyFiles = join(legacyDir, 'files');
  const legacy = loadManifest(join(legacyDir, 'manifest.json'));
  let brought = 0;
  for (const name of topLevelFiles(legacyFiles)) {
    // Already past the window: the prune below would only delete it again.
    if (Number.isFinite(legacy.files[name]?.lastSeen) && now - legacy.files[name].lastSeen > retentionMs) continue;
    const dest = join(archiveFiles, name);
    if (!existsSync(dest)) { cpSync(join(legacyFiles, name), dest); brought++; }
    const theirs = legacy.files[name] ?? {};
    const ours = manifest.files[name];
    const first = [theirs.firstSeen, ours?.firstSeen].filter(Number.isFinite);
    const last = [theirs.lastSeen, ours?.lastSeen].filter(Number.isFinite);
    manifest.files[name] = {
      firstSeen: first.length ? Math.min(...first) : Date.now(),
      lastSeen: last.length ? Math.max(...last) : Date.now(),
    };
  }
  writeFileSync(join(legacyDir, 'MIGRATED'), `merged into the shared asset archive ${new Date().toISOString()}\n`);
  return brought;
}

/**
 * The whole pass. `distAssets` is the fresh build's dist/assets; `archiveDir` the shared archive; `legacyDirs`
 * per-checkout archives to fold in on first use. Returns counts for the log line (and the unit test).
 */
export async function mergeAssetArchive({
  distAssets, archiveDir, legacyDirs = [], now = Date.now(), retentionMs = 7 * 24 * 60 * 60 * 1000, lock = {},
}) {
  const archiveFiles = join(archiveDir, 'files');
  const manifestFile = join(archiveDir, 'manifest.json');
  mkdirSync(archiveFiles, { recursive: true });
  const release = await acquireLock(archiveDir, lock);
  try {
    const manifest = loadManifest(manifestFile);
    let migrated = 0;
    for (const legacy of legacyDirs) migrated += migrateLegacyArchive(legacy, archiveFiles, manifest, now, retentionMs);

    // Adopt strays: archived files missing from the manifest (e.g. manifest
    // loss) get today as lastSeen so they age out on the normal schedule.
    for (const name of topLevelFiles(archiveFiles)) {
      if (!manifest.files[name]) manifest.files[name] = { firstSeen: now, lastSeen: now };
    }

    // Ingest the current build.
    const current = new Set(topLevelFiles(distAssets));
    let ingested = 0;
    for (const name of current) {
      const dest = join(archiveFiles, name);
      if (!existsSync(dest)) {
        cpSync(join(distAssets, name), dest);
        ingested++;
      }
      const entry = manifest.files[name] ?? { firstSeen: now };
      entry.lastSeen = now;
      manifest.files[name] = entry;
    }

    // Prune files that haven't been part of any build inside the window.
    let pruned = 0;
    for (const [name, entry] of Object.entries(manifest.files)) {
      if (now - (entry.lastSeen ?? 0) > retentionMs) {
        rmSync(join(archiveFiles, name), { force: true });
        delete manifest.files[name];
        pruned++;
      }
    }

    // Inject archived files the current build no longer produces.
    let injected = 0;
    let injectedBytes = 0;
    for (const name of Object.keys(manifest.files)) {
      if (current.has(name)) continue;
      const src = join(archiveFiles, name);
      if (!existsSync(src)) { delete manifest.files[name]; continue; }
      cpSync(src, join(distAssets, name));
      injected++;
      injectedBytes += statSync(src).size;
    }

    saveManifest(manifestFile, manifest);
    return { migrated, ingested, injected, injectedBytes, pruned, tracked: Object.keys(manifest.files).length };
  } finally {
    release();
  }
}

export const HELP = `Usage: node scripts/merge-asset-archive.mjs [--help]

Runs inside \`npm run deploy:hosting\` between the client build and \`firebase deploy\`: folds the last
7 days of hashed chunks (every build's dist/assets) back into this build's dist/assets, so a tab opened
before the deploy keeps loading its own build's chunks. Fail-open: any failure deploys without them.

Environment:
  H4E_ASSET_ARCHIVE_DIR      where the archive lives (default: ~/.heroic4e-asset-archive, i.e.
                             %USERPROFILE%\\.heroic4e-asset-archive on Windows). ONE archive per machine,
                             shared by every checkout and worktree — deploying from a checkout that points
                             elsewhere ships without the previous releases' chunks and breaks open tabs.
                             Set it only to move the archive for every checkout at once.
  H4E_ASSET_RETENTION_DAYS   how long a chunk stays after its last build (default 7).
`;

async function main() {
  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log(HELP);
    console.log(`Archive for this run: ${resolveArchiveDir()}`);
    return;
  }
  const distAssets = join(ROOT, 'packages', 'client', 'dist', 'assets');
  const archiveDir = resolveArchiveDir();
  const retentionMs = Number(process.env.H4E_ASSET_RETENTION_DAYS ?? 7) * 24 * 60 * 60 * 1000;
  try {
    if (!existsSync(distAssets)) {
      console.warn('[asset-archive] no dist/assets — build first; skipping');
      return;
    }
    const r = await mergeAssetArchive({
      distAssets, archiveDir, retentionMs,
      legacyDirs: [join(ROOT, 'packages', 'client', '.asset-archive')],
    });
    console.log(
      `[asset-archive] ${archiveDir}: ${r.migrated ? `migrated ${r.migrated} from this checkout's old archive, ` : ''}` +
      `ingested ${r.ingested} new, injected ${r.injected} prior-release files ` +
      `(${(r.injectedBytes / 1048576).toFixed(1)} MB), pruned ${r.pruned} ` +
      `(window ${retentionMs / 86400000}d, ${r.tracked} tracked)`,
    );
  } catch (err) {
    console.warn('[asset-archive] non-fatal failure, deploying without continuity:', err?.message ?? err);
  }
}

// No top-level await: the unit test imports this file through tsx, which compiles it as CommonJS.
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  void main().then(() => process.exit(0));
}
