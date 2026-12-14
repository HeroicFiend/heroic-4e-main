/**
 * Sign-in details of the QA ("tester") accounts, read from OUTSIDE the repository.
 *
 * The probe and smoke scripts sign in to a running site as a test account. Those sign-in details must never be
 * written into a tracked file, so every script asks this module for them instead:
 *
 *   import { testerAccount } from './lib/tester-accounts.mjs';
 *   const DM = testerAccount();        // { email, password } of seat 1
 *   const PLAYER = testerAccount(2);   // seat 2
 *
 * Where the values come from, first match wins:
 *   1. the environment:           HEROIC4E_TESTER_EMAIL, HEROIC4E_TESTER_PASSWORD
 *   2. $HEROIC4E_ENV_DIR/tester.env
 *   3. <your home folder>/.heroic4e/tester.env     (the usual place: one file serves every checkout on the machine)
 *   4. <repo>/.env.tester.local                    (ignored by git)
 *
 * The file is plain KEY=value lines:
 *   HEROIC4E_TESTER_EMAIL=someone@example.com
 *   HEROIC4E_TESTER_PASSWORD=...
 *
 * Optional: HEROIC4E_TESTER_UIDS=<sign-in id>,<sign-in id>  lets tools that count real use leave the test accounts out
 * without looking each one up.
 *
 * Extra seats: seat N uses HEROIC4E_TESTER_EMAIL_N / HEROIC4E_TESTER_PASSWORD_N when set. Otherwise its email is seat
 * 1's with "+tN" before the @ (someone+t2@example.com) and its password is seat 1's.
 *
 * Running your own copy? Create the accounts on your own site (or use the ones the local emulator seeds) and point this
 * file at them.
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** The files looked at, in order. Exported so an error message and the docs can name them. */
export function testerEnvFiles() {
  const list = [];
  if (process.env.HEROIC4E_ENV_DIR) list.push(join(process.env.HEROIC4E_ENV_DIR, 'tester.env'));
  list.push(join(homedir(), '.heroic4e', 'tester.env'));
  list.push(join(REPO, '.env.tester.local'));
  return list;
}

let loaded = false;
function load() {
  if (loaded) return;
  loaded = true;
  if (process.env.HEROIC4E_TESTER_EMAIL && process.env.HEROIC4E_TESTER_PASSWORD) return;
  for (const file of testerEnvFiles()) {
    if (!existsSync(file)) continue;
    for (const raw of readFileSync(file, 'utf8').split(/\r?\n/)) {
      const line = raw.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq < 1) continue;
      const key = line.slice(0, eq).trim();
      let value = line.slice(eq + 1).trim();
      const quoted = (value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"));
      if (quoted && value.length >= 2) value = value.slice(1, -1);
      if (process.env[key] === undefined) process.env[key] = value;
    }
    return;
  }
}

function seatNumber(seat) {
  const n = Number(seat);
  if (!Number.isInteger(n) || n < 1) throw new Error(`tester seat must be a whole number from 1, got ${seat}`);
  return n;
}

/** The email of a seat, or null when no tester account is configured. Never throws for a missing setup. */
export function testerEmail(seat = 1) {
  load();
  const n = seatNumber(seat);
  const own = process.env[n === 1 ? 'HEROIC4E_TESTER_EMAIL' : `HEROIC4E_TESTER_EMAIL_${n}`];
  if (own) return own;
  const first = process.env.HEROIC4E_TESTER_EMAIL;
  if (!first || n === 1) return null;
  const at = first.lastIndexOf('@');
  return at < 1 ? null : `${first.slice(0, at)}+t${n}${first.slice(at)}`;
}

/** The emails of seats 1..count that are configured (an empty list when none is). */
export function testerEmails(count = 4) {
  const out = [];
  for (let n = 1; n <= count; n++) { const e = testerEmail(n); if (e) out.push(e); }
  return out;
}

/** { email, password } of a seat. Throws a message that says how to set it up when it is not configured. */
export function testerAccount(seat = 1) {
  load();
  const n = seatNumber(seat);
  const email = testerEmail(n);
  const password = process.env[n === 1 ? 'HEROIC4E_TESTER_PASSWORD' : `HEROIC4E_TESTER_PASSWORD_${n}`] ?? process.env.HEROIC4E_TESTER_PASSWORD;
  if (!email || !password) {
    throw new Error(
      'The tester sign-in is not set up on this machine.\n' +
      'Create one of these files with HEROIC4E_TESTER_EMAIL=... and HEROIC4E_TESTER_PASSWORD=... on separate lines:\n' +
      testerEnvFiles().map((f) => '  ' + f).join('\n') + '\n' +
      'These values must never be written into a tracked file (see scripts/lib/tester-accounts.mjs).',
    );
  }
  return { email, password };
}

/**
 * The sign-in ids of the tester accounts, for tools that leave test accounts out of their numbers. Read from
 * HEROIC4E_TESTER_UIDS (comma-separated); an empty set when it is not configured. Never throws.
 */
export function testerUids() {
  load();
  return new Set(String(process.env.HEROIC4E_TESTER_UIDS ?? '').split(',').map((s) => s.trim()).filter(Boolean));
}
