/**
 * Workspace-link gate (2026-09-12, the 0.8.270–0.8.273 blank-VTT incident).
 *
 * The integration worktree's node_modules was a JUNCTION into a sibling checkout, so
 * `node_modules/@heroic4e/shared` pointed at THAT checkout's packages/shared and Vite bundled
 * its stale dist: a composable imported a function the stale dist did not have, and every VTT
 * page threw on its first power computation and rendered blank. Unit tests and typecheck
 * import the shared sources by relative path, so the battery stayed green while the bundle
 * was wrong.
 *
 * This step fails the battery when any @heroic4e/* package resolves outside this repository,
 * or when the shared dist is older than its newest source file.
 *
 * Usage: node scripts/check-workspace-links.mjs
 */
import { existsSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '..'));
const scope = join(ROOT, 'node_modules', '@heroic4e');
let failed = false;

if (!existsSync(scope)) {
  console.error(`[workspace-links] ${relative(ROOT, scope)} is missing — run npm ci in this checkout.`);
  process.exit(1);
}
for (const name of readdirSync(scope)) {
  const link = join(scope, name);
  const real = realpathSync(link);
  // Windows paths compare without case: a shell started in `c:\Users\…` gives this script a lower-case drive letter
  // while a junction's real path comes back as `C:\Users\…`, and every link read as outside the repository (0.8.361).
  const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
  const inside = fold(real) === fold(ROOT) || fold(real).startsWith(fold(ROOT) + sep);
  console.log(`[workspace-links] @heroic4e/${name} -> ${relative(ROOT, real) || '.'}${inside ? '' : '   OUTSIDE THIS REPOSITORY'}`);
  if (!inside) failed = true;
}

// The client build reads packages/shared/dist: it must not be older than the sources.
function newestMtime(dir) {
  let newest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, newestMtime(p));
    else newest = Math.max(newest, statSync(p).mtimeMs);
  }
  return newest;
}
const src = join(ROOT, 'packages', 'shared', 'src');
const dist = join(ROOT, 'packages', 'shared', 'dist');
if (!existsSync(dist)) {
  console.error('[workspace-links] packages/shared/dist is missing — build it (npx tsc -b packages/shared).');
  failed = true;
} else if (newestMtime(src) > newestMtime(dist) + 1000) {
  console.error('[workspace-links] packages/shared/dist is OLDER than packages/shared/src — rebuild it before bundling.');
  failed = true;
}

if (failed) {
  console.error('[workspace-links] FAILED — a client build from this checkout would bundle code from somewhere else.');
  process.exit(1);
}
console.log('[workspace-links] OK');
