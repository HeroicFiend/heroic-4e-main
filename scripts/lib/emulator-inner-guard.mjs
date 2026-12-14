/**
 * 0.8.353 (O-OPS-C): keep an emulator suite's inner run tied to the launcher that started it.
 *
 * `firebase emulators:exec "node scripts/<check>.mjs"` runs the checks as a child of the Firebase CLI. When the CLI
 * dies (the shared Storage blobs folder, see emulator-private-tmp.mjs), that child is orphaned and keeps going:
 * its retry loops reconnect to the NEXT run's emulators on the same ports and carry on seeding and writing there.
 * That is what produced check-messaging-functions' one FAIL in 0.8.351 and on Nov 6 ("dry run counts: … 6 new
 * conversations" read 0): a crashed run's orphan reached the legacy-migration section inside the next run and applied
 * the migration first, so the next run's dry run found the conversations already there. (Proof: the crashed run's
 * log kept growing after its launcher had exited, with that run's legacy section in it.)
 *
 * innerCommand(script) tags the inner command with the launcher's pid; guardInner() (called first thing inside)
 * exits as soon as that pid is gone; killInnerOrphans() (called in the launcher's finally) stops any tagged child
 * that is still alive.
 */
import { spawnSync } from 'node:child_process';

const FLAG = '--inner-of=';

export function innerCommand(script) {
  return `node ${script} ${FLAG}${process.pid}`;
}

/** onGone runs before the exit (e.g. stop a dev server the inner run started). */
export function guardInner(onGone) {
  const arg = process.argv.find(a => a.startsWith(FLAG));
  const pid = arg ? Number(arg.slice(FLAG.length)) : NaN;
  if (!Number.isInteger(pid) || pid <= 0) return;
  const timer = setInterval(() => {
    try { process.kill(pid, 0); } catch {
      console.error(`launcher ${pid} is gone — stopping this run so it cannot write into the next run's emulators`);
      try { onGone?.(); } catch { /* best effort */ }
      process.exit(3);
    }
  }, 2000);
  timer.unref();
}

export function killInnerOrphans() {
  if (process.platform !== 'win32') {
    spawnSync('pkill', ['-f', `${FLAG}${process.pid}`], { stdio: 'ignore' });
    return;
  }
  const ps = `Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like '*${FLAG}${process.pid}*' } | ForEach-Object { taskkill /pid $_.ProcessId /T /F | Out-Null }`;   // /T: its dev server too
  spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore' });
}
