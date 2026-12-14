/**
 * 0.8.353 (O-OPS-C): a private temp directory for one `firebase emulators:exec` run.
 *
 * The Storage emulator (firebase-tools 15.x, lib/emulator/storage/index.js) keeps every uploaded object's bytes in
 * `<os.tmpdir()>/firebase/storage/blobs/<uuid>` and, when it STOPS, deletes that whole directory
 * (persistence.deleteAll). Every Storage emulator on the machine shares the directory, so when another lane's suite
 * finishes, the blobs of every suite still running vanish; the next read or delete throws ENOENT inside the CLI
 * ("Error: An unexpected error has occurred." in firebase-debug.log: Persistence.readBytes / deleteFile), the CLI
 * exits, and the checks die mid-section with `fetch failed … ECONNRESET`. That was the "Firebase CLI crash" that cut
 * check-messaging-functions short in 0.8.351 and again on Nov 6 (campaign delete and attachment sweep sections).
 *
 * Pointing TEMP/TMP/TMPDIR of the CLI process at a directory of our own gives this run its own blobs folder: other
 * runs cannot wipe it, and its own stop cannot wipe theirs.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function privateEmulatorTmp(tag) {
  const dir = mkdtempSync(join(tmpdir(), `emu-${tag}-`));
  return {
    dir,
    env: { ...process.env, TEMP: dir, TMP: dir, TMPDIR: dir },
    cleanup: () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* a JVM may still hold a file */ } },
  };
}
