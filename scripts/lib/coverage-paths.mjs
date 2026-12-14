/**
 * Where the rules-coverage audit keeps its files.
 *
 * Two kinds of file, kept apart on purpose:
 *
 *  - The PINNED numbers the release check compares against (rules-coverage/gate.json). Small, tracked, part of the
 *    project: a change that lowers coverage must fail for everyone who runs the check.
 *
 *  - RUN RECORDS: what one audit run wrote (gate-run, latest, seated, residual; several megabytes each). These are
 *    working files. The maintainers keep theirs in their private notes folder (plans/proving-grounds/coverage) when
 *    that folder exists; any other checkout writes them to .local/coverage, which git ignores. Set
 *    HEROIC4E_COVERAGE_RUNS_DIR to put them somewhere else.
 */
import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The pinned numbers. Tracked. */
export const GATE_FILE = join(ROOT, 'rules-coverage', 'gate.json');
/** How the gate file is named in messages. */
export const GATE_FILE_LABEL = 'rules-coverage/gate.json';

/** The folder an audit run writes its records to (absolute). */
export function coverageRunsDir() {
  const fromEnv = process.env.HEROIC4E_COVERAGE_RUNS_DIR;
  if (fromEnv) return isAbsolute(fromEnv) ? fromEnv : resolve(ROOT, fromEnv);
  const notes = join(ROOT, 'plans', 'proving-grounds', 'coverage');
  return existsSync(notes) ? notes : join(ROOT, '.local', 'coverage');
}

/**
 * A run record's path without its extension, written the way the audit scripts take `--out`: relative to the repo
 * root with forward slashes when it is inside the repo, absolute otherwise.
 */
export function coverageRunBase(name) {
  const abs = join(coverageRunsDir(), name);
  const rel = relative(ROOT, abs);
  return rel.startsWith('..') || isAbsolute(rel) ? abs : rel.split('\\').join('/');
}
