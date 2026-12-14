/**
 * The pinned Firebase CLI (FIREBASE_TOOLS_VERSION in config.mjs), installed on demand into
 * .local/tools/firebase-tools, outside the repository's dependencies, so `npm ci` and CI's unit jobs never pay for
 * it. A globally installed `firebase` is not used: these commands always run the pinned one.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIREBASE_TOOLS_VERSION } from './config.mjs';
import { npmCli, runVisible } from './procs.mjs';

export function firebaseToolsDir(root) {
  return join(root, '.local', 'tools', 'firebase-tools');
}

/** The CLI's entry script when the pinned version is installed, else null. */
export function installedFirebaseCli(root) {
  const pkgDir = join(firebaseToolsDir(root), 'node_modules', 'firebase-tools');
  try {
    const pkg = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8'));
    if (pkg.version !== FIREBASE_TOOLS_VERSION) return null;
    const bin = typeof pkg.bin === 'string' ? pkg.bin : pkg.bin?.firebase;
    const entry = join(pkgDir, bin ?? 'lib/bin/firebase.js');
    return existsSync(entry) ? entry : null;
  } catch {
    return null;
  }
}

/** Install the pinned CLI when it is missing (or another version is there). Returns { entry, installed, ms }. */
export async function ensureFirebaseCli(root) {
  const have = installedFirebaseCli(root);
  if (have) return { entry: have, installed: false, ms: 0 };
  const dir = firebaseToolsDir(root);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({
    name: 'local-firebase-tools', private: true,
    description: 'The Firebase CLI for npm run local, installed by npm run setup. Not part of the repository.',
  }, null, 2) + '\n');
  const npm = npmCli();
  if (!npm) throw new Error('npm was not found beside this Node. Run the command through npm (npm run setup).');
  const t0 = Date.now();
  console.log(`Installing the Firebase CLI ${FIREBASE_TOOLS_VERSION} into ${dir} (once; it is about 220 MB)...`);
  const code = await runVisible(npm.command, [...npm.prefix, 'install', `firebase-tools@${FIREBASE_TOOLS_VERSION}`,
    '--no-audit', '--no-fund', '--save-exact', '--loglevel', 'error'], { cwd: dir });
  const entry = installedFirebaseCli(root);
  if (code !== 0 || !entry) throw new Error(`Installing firebase-tools@${FIREBASE_TOOLS_VERSION} failed (npm exit code ${code}).`);
  return { entry, installed: true, ms: Date.now() - t0 };
}
