/**
 * Child processes for `npm run local` and the first-run check: start them, wait for their ports, and stop exactly the
 * processes this run started (never a process found by its name alone).
 *
 * Windows: a child is started in the same console (a detached child, or one without a console, can make its own
 * Java children open console windows). Ctrl+C then reaches every child at once. Each child's process tree is
 * remembered once it is up (process id plus start time, so a reused id is never stopped), because the Firebase CLI
 * can exit and leave its emulators' Java processes behind, outside any tree.
 * Linux and macOS: each child leads its own process group, and the whole group is signalled.
 */
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import net from 'node:net';
import { dirname, join } from 'node:path';

const WIN = process.platform === 'win32';
export const pause = (ms) => new Promise(r => setTimeout(r, ms));

/** True when nothing listens on the port (checked on IPv4 and IPv6 loopback, by connecting and by binding). */
export async function isPortFree(port) {
  const connects = (host) => new Promise((resolve) => {
    const s = net.connect({ port, host });
    s.once('connect', () => { s.destroy(); resolve(true); });
    s.once('error', () => resolve(false));
    s.setTimeout(1500, () => { s.destroy(); resolve(false); });
  });
  if (await connects('127.0.0.1') || await connects('::1')) return false;
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => resolve(false));
    srv.listen({ port, host: '127.0.0.1', exclusive: true }, () => srv.close(() => resolve(true)));
  });
}

export async function waitForPort(port, { timeoutMs = 120_000, host = '127.0.0.1', label = `port ${port}`, alive } = {}) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const ok = await new Promise((resolve) => {
      const s = net.connect({ port, host });
      s.once('connect', () => { s.destroy(); resolve(true); });
      s.once('error', () => resolve(false));
    });
    if (ok) return;
    if (alive && !alive()) throw new Error(`${label} stopped before it was ready`);
    if (Date.now() > end) throw new Error(`${label} did not open within ${Math.round(timeoutMs / 1000)} s`);
    await pause(500);
  }
}

export async function waitForHttp(url, { timeoutMs = 180_000, ok = (r) => r.ok, label = url, alive } = {}) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    try { const r = await fetch(url); if (await ok(r)) return r; } catch { /* not yet */ }
    if (alive && !alive()) throw new Error(`${label} stopped before it answered`);
    if (Date.now() > end) throw new Error(`${label} did not answer within ${Math.round(timeoutMs / 1000)} s`);
    await pause(1000);
  }
}

/**
 * Start a child. `name` prefixes its output lines; `quiet` keeps its output out of the console (it still goes to
 * `onLine`). Returns the ChildProcess with `.alive()`.
 */
export function startChild(name, command, args, { cwd, env, quiet = false, onLine } = {}) {
  const child = spawn(command, args, {
    cwd, env, windowsHide: true, detached: !WIN, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let exited = false;
  child.once('exit', () => { exited = true; });
  child.alive = () => !exited;
  const pipe = (stream) => {
    let buf = '';
    stream.setEncoding('utf8');
    stream.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\s+$/, '');
        buf = buf.slice(i + 1);
        if (!line) continue;
        onLine?.(line);
        if (!quiet) console.log(`[${name}] ${line}`);
      }
    });
    stream.on('end', () => {
      const line = buf.replace(/\s+$/, '');
      buf = '';
      if (!line) return;
      onLine?.(line);
      if (!quiet) console.log(`[${name}] ${line}`);
    });
  };
  pipe(child.stdout);
  pipe(child.stderr);
  return child;
}

/** Wait for a child to exit, up to `ms`. Resolves true when it did. */
export function waitExit(child, ms) {
  if (!child || !child.alive()) return Promise.resolve(true);
  return new Promise((resolve) => {
    const t = setTimeout(() => resolve(false), ms);
    child.once('exit', () => { clearTimeout(t); resolve(true); });
  });
}

/** Windows: every process in the tree under `pid`, with its start time. Empty elsewhere. */
export function processTree(pid) {
  if (!WIN || !pid) return [];
  const ps = `$all = Get-CimInstance Win32_Process | Select-Object ProcessId,ParentProcessId,Name,CreationDate; `
    + `$ids = @(${Number(pid)}); $out = @(); for ($i = 0; $i -lt $ids.Count; $i++) { `
    + `foreach ($p in $all) { if ($p.ParentProcessId -eq $ids[$i] -and $ids -notcontains $p.ProcessId) { $ids += $p.ProcessId; `
    + `$out += ('{0}|{1}|{2}' -f $p.ProcessId, $p.Name, $p.CreationDate.ToString('o')) } } }; $out`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { encoding: 'utf8', windowsHide: true });
  return String(r.stdout ?? '').split(/\r?\n/).filter(Boolean).map((l) => {
    const [id, name, started] = l.trim().split('|');
    return { pid: Number(id), name, started };
  }).filter(p => Number.isInteger(p.pid));
}

/** Windows: stop each remembered process that still runs with the same start time. */
function stopRemembered(list) {
  if (!WIN || !list?.length) return;
  const items = list.map(p => `@{i=${p.pid};s='${String(p.started).replace(/'/g, "''")}'}`).join(',');
  const ps = `foreach ($x in @(${items})) { $p = Get-CimInstance Win32_Process -Filter ("ProcessId=" + $x.i) -ErrorAction SilentlyContinue; `
    + `if ($p -and $p.CreationDate.ToString('o') -eq $x.s) { Stop-Process -Id $x.i -Force -ErrorAction SilentlyContinue } }`;
  spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { stdio: 'ignore', windowsHide: true });
}

/** Stop a child and everything under it: its tree now, and any remembered descendant that outlived it. */
export function stopTree(child, remembered = []) {
  if (child?.pid) {
    if (WIN) {
      if (child.alive?.() !== false) spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ }
    }
  }
  stopRemembered(remembered);
}

/** Ask a child to stop: SIGINT to its group on Linux and macOS (Windows has no signal to send: see stopTree). */
export function interrupt(child) {
  if (WIN || !child?.pid || !child.alive()) return;
  try { process.kill(-child.pid, 'SIGINT'); } catch { /* already gone */ }
}

/**
 * How to run npm without a shell: `node <npm-cli.js>`. Under `npm run`, npm names its own script in npm_execpath;
 * otherwise npm is looked for beside this Node. Null when it cannot be found.
 */
export function npmCli() {
  const candidates = [
    process.env.npm_execpath,
    join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js'),
  ];
  for (const c of candidates) {
    if (c && /npm-cli\.js$/.test(c) && existsSync(c)) return { command: process.execPath, prefix: [c] };
  }
  return null;
}

/** Run a command to the end with its output shown. Resolves the exit code (or 1 when it could not start). */
export function runVisible(command, args, { cwd, env } = {}) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env, stdio: 'inherit', windowsHide: true });
    child.once('error', (e) => { console.error(`could not start ${command}: ${e.message}`); resolve(1); });
    child.once('exit', (code) => resolve(code ?? 1));
  });
}
