/**
 * The schema-bump gate (Update 1, S10 D7 — the 0.8.249 lesson): an engine-semantics change shipped without an
 * ENGINE_SCHEMA bump makes the server's replay-verify REJECT every gauntlet record made before it (0.8.244 and
 * 0.8.248 each did this to a week's records). This step fingerprints the sources that decide a replay — the
 * engine, its setup and the rules it calls — and fails the battery when they changed since the pin while
 * ENGINE_SCHEMA did not move.
 *
 *   node scripts/engine-schema-check.mjs          the gate (verify-all runs it after the rules battery)
 *   node scripts/engine-schema-check.mjs --pin    re-pin after a bump, or after a change that is provably
 *                                                 replay-neutral (say why in the commit that pins it)
 *   node scripts/engine-schema-check.mjs --selftest
 *                                                 prove the gate fires: hash with one byte changed, no bump
 *
 * The pin: packages/shared/src/combat/engine-fingerprint.json { schema, hash, files }. A bump with a stale
 * pin re-pins itself (the bump is the deliberate act; the pin follows it). Only "changed, not bumped" fails.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
const PIN = join(ROOT, 'packages/shared/src/combat/engine-fingerprint.json');
const SETUP = join(ROOT, 'packages/shared/src/combat/setup.ts');

/** The replay-deciding sources: everything `execute()` runs through. The compilers (what a card MEANS) are
 *  not here — a compiler change re-compiles a setup the record already carries compiled, so a replay of an old
 *  record is unaffected; the engine (what a compiled setup DOES) is. */
const FILES = [
  'packages/shared/src/combat/engine',            // every file under it
  'packages/shared/src/combat/engine.ts',
  'packages/shared/src/combat/setup.ts',
  'packages/shared/src/combat/replay.ts',
  'packages/shared/src/combat/rng.ts',
  'packages/shared/src/combat/geometry.ts',
  'packages/shared/src/combat/conditions.ts',
  'packages/shared/src/combat/modifiers.ts',
  'packages/shared/src/combat/companions.ts',
  'packages/shared/src/combat/durations.ts',
  // 0.8.359: what the engine asks of a card at run time (basicKindOf: is it a basic attack to a rule that names one).
  'packages/shared/src/combat/keywordRules.ts',
];

function listFiles(rel) {
  const abs = join(ROOT, rel);
  if (!existsSync(abs)) throw new Error(`listed engine source missing: ${rel}`);
  if (statSync(abs).isFile()) return [abs];
  return readdirSync(abs).filter(f => f.endsWith('.ts')).sort().map(f => join(abs, f));
}

export function fingerprint(mutate = null) {
  // Ordered by the repository path with forward slashes, so Windows and Linux hash the files in the same order
  // (sorting the machine's own paths would put "engine2.ts" and "engine/x.ts" in a different order on each).
  const repoPath = (f) => relative(ROOT, f).replace(/\\/g, '/');
  const files = FILES.flatMap(listFiles).sort((a, b) => (repoPath(a) < repoPath(b) ? -1 : repoPath(a) > repoPath(b) ? 1 : 0));
  const h = createHash('sha256');
  for (const f of files) {
    let body = readFileSync(f, 'utf8');
    if (mutate && f.endsWith('attack.ts')) body = mutate(body);
    // Git checkouts may use LF or CRLF; line endings do not change replay semantics.
    body = body.replace(/\r\n/g, '\n');
    h.update(relative(ROOT, f).replace(/\\/g, '/'));
    h.update('\0');
    h.update(body);
    h.update('\0');
  }
  return { hash: h.digest('hex').slice(0, 24), files: files.map(f => relative(ROOT, f).replace(/\\/g, '/')) };
}

export function currentSchema() {
  const m = readFileSync(SETUP, 'utf8').match(/export const ENGINE_SCHEMA = (\d+) as const/);
  if (!m) throw new Error('ENGINE_SCHEMA not found in setup.ts');
  return Number(m[1]);
}

function readPin() {
  if (!existsSync(PIN)) return null;
  try { return JSON.parse(readFileSync(PIN, 'utf8')); } catch { return null; }
}

function writePin(schema, fp) {
  writeFileSync(PIN, JSON.stringify({ schema, hash: fp.hash, files: fp.files, pinnedAt: new Date().toISOString() }, null, 2) + '\n');
}

const argv = process.argv.slice(2);
const schema = currentSchema();
let fp;
try {
  fp = fingerprint();
} catch (error) {
  console.error(`[engine-schema] FAIL — ${error.message}`);
  process.exit(1);
}
const pin = readPin();

if (argv.includes('--selftest')) {
  const changed = fingerprint(body => body + '\n// selftest\n');
  const fires = pin ? (changed.hash !== pin.hash && schema === pin.schema) : false;
  if (!pin) { console.error('[engine-schema] selftest: no pin to test against — run --pin first'); process.exit(2); }
  if (fp.hash !== pin.hash) { console.error('[engine-schema] selftest needs a clean pin (the tree differs from it already)'); process.exit(2); }
  console.log(`[engine-schema] selftest: a one-line change to engine/attack.ts with ENGINE_SCHEMA still ${schema} → ${fires ? 'FIRES (would fail the battery)' : 'does NOT fire'}`);
  process.exit(fires ? 0 : 1);
}

if (argv.includes('--pin')) {
  writePin(schema, fp);
  console.log(`[engine-schema] pinned ENGINE_SCHEMA ${schema} at ${fp.hash} over ${fp.files.length} files`);
  process.exit(0);
}

if (!pin) {
  writePin(schema, fp);
  console.log(`[engine-schema] no pin yet — pinned ENGINE_SCHEMA ${schema} at ${fp.hash} (${fp.files.length} files)`);
  process.exit(0);
}

if (schema !== pin.schema) {
  // A bump happened: the pin follows it.
  writePin(schema, fp);
  console.log(`[engine-schema] ENGINE_SCHEMA ${pin.schema} → ${schema}: re-pinned at ${fp.hash}`);
  process.exit(0);
}

if (fp.hash === pin.hash) {
  console.log(`[engine-schema] OK — ENGINE_SCHEMA ${schema}, engine sources unchanged since the pin (${fp.files.length} files)`);
  process.exit(0);
}

const known = new Set(pin.files ?? []);
const added = fp.files.filter(f => !known.has(f));
console.error(`[engine-schema] FAIL — the engine sources changed since the pin (ENGINE_SCHEMA ${schema} → still ${schema}).`);
if (added.length) console.error(`  new engine files: ${added.join(', ')}`);
console.error('  A change to how a recorded setup PLAYS makes the server reject every gauntlet record made before it.');
console.error('  Either bump ENGINE_SCHEMA in packages/shared/src/combat/setup.ts (and name the change in the changelog block and');
console.error('  ENGINE-SEMANTICS.md), or — only when the change is provably replay-neutral (a comment, a log line, a refusal');
console.error('  message) — re-pin with `node scripts/engine-schema-check.mjs --pin` and say why in the commit.');
process.exit(1);
