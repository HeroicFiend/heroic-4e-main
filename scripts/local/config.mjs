/**
 * Settings shared by `npm run setup`, `npm run local`, the seed and the first-run check.
 *
 * Everything here is plain data or a pure function (tests/unit/local-run-1214.test.ts), so the commands agree on
 * one list of ports, one project id and one Firebase CLI version.
 */

/**
 * The Firebase CLI these commands use. Setup installs exactly this version into .local/tools/firebase-tools (it is
 * not a dependency of the repository, so `npm ci` never downloads it). Change it here and nowhere else.
 */
export const FIREBASE_TOOLS_VERSION = '15.9.1';

/** The Firebase emulators need Java 21 or newer (firebase-tools 14 and later). */
export const MIN_JAVA_MAJOR = 21;

/**
 * The only project id the client's emulator mode accepts (packages/client/src/firebase.ts). A `demo-` project never
 * reaches a real Firebase project: the CLI refuses to talk to Google for it.
 */
export const LOCAL_PROJECT_ID = 'demo-heroic4e-release-test';

/** The Storage bucket the client uses in emulator mode. */
export const LOCAL_STORAGE_BUCKET = `${LOCAL_PROJECT_ID}.appspot.com`;

/**
 * Every port, the environment variable that changes it, and its default. The defaults are the usual ones: the
 * Firebase CLI's own, Vite's 5173, the API's 3000 and the development database's 5433 (scripts/dev-db.js).
 */
export const PORTS = Object.freeze({
  db:          { env: 'LOCAL_DB_PORT',           fallback: 5433, label: 'database (PostgreSQL)' },
  api:         { env: 'LOCAL_API_PORT',          fallback: 3000, label: 'API server' },
  client:      { env: 'LOCAL_CLIENT_PORT',       fallback: 5173, label: 'web client (Vite)' },
  auth:        { env: 'LOCAL_AUTH_PORT',         fallback: 9099, label: 'Auth emulator' },
  firestore:   { env: 'LOCAL_FIRESTORE_PORT',    fallback: 8080, label: 'Firestore emulator' },
  firestoreWs: { env: 'LOCAL_FIRESTORE_WS_PORT', fallback: 9150, label: 'Firestore emulator (websocket)' },
  storage:     { env: 'LOCAL_STORAGE_PORT',      fallback: 9199, label: 'Storage emulator' },
  functions:   { env: 'LOCAL_FUNCTIONS_PORT',    fallback: 5001, label: 'Functions emulator' },
  eventarc:    { env: 'LOCAL_EVENTARC_PORT',     fallback: 9299, label: 'Eventarc emulator (started with Functions)' },
  tasks:       { env: 'LOCAL_TASKS_PORT',        fallback: 9499, label: 'Cloud Tasks emulator (started with Functions)' },
  hub:         { env: 'LOCAL_HUB_PORT',          fallback: 4400, label: 'emulator hub' },
  logging:     { env: 'LOCAL_LOGGING_PORT',      fallback: 4500, label: 'emulator logging' },
  ui:          { env: 'LOCAL_UI_PORT',           fallback: 4000, label: 'emulator UI' },
});

/** A port from the environment, or the default. A value that is not a port is an error, not a silent default. */
export function parsePort(raw, fallback, name = 'port') {
  if (raw === undefined || raw === null || String(raw).trim() === '') return fallback;
  const text = String(raw).trim();
  const n = Number(text);
  if (!/^\d+$/.test(text) || !Number.isInteger(n) || n < 1 || n > 65535) {
    throw new Error(`${name} must be a port number from 1 to 65535 (it is "${text}").`);
  }
  return n;
}

/** Every port, resolved from `env`. Two services on one port is an error. */
export function resolvePorts(env = process.env) {
  const out = {};
  for (const [key, spec] of Object.entries(PORTS)) out[key] = parsePort(env[spec.env], spec.fallback, spec.env);
  const seen = new Map();
  for (const [key, port] of Object.entries(out)) {
    if (seen.has(port)) throw new Error(`${PORTS[seen.get(port)].env} and ${PORTS[key].env} are both ${port}.`);
    seen.set(port, key);
  }
  return out;
}

/** The major version in an .nvmrc line ("22", "v22.11.0", "lts/jod" gives null). */
export function nvmrcMajor(text) {
  const m = /^\s*v?(\d+)(?:\.\d+){0,2}\s*$/.exec(String(text ?? ''));
  return m ? Number(m[1]) : null;
}

/** The major version in `java -version` output (`version "22.0.1"` gives 22; the old `"1.8.0_x"` form gives 8). */
export function javaMajor(output) {
  const m = /version "(\d+)(?:\.(\d+))?/.exec(String(output ?? ''));
  if (!m) return null;
  const first = Number(m[1]);
  return first === 1 && m[2] !== undefined ? Number(m[2]) : first;
}

/**
 * The emulator part of a Firebase config for these ports. `ui` false leaves the emulator UI off (the checks never
 * want it); `functions` false leaves the Functions emulator (and the two it brings along) out.
 */
export function emulatorBlock(ports, { ui = true, functions = true, host = '127.0.0.1' } = {}) {
  const block = {
    auth: { host, port: ports.auth },
    firestore: { host, port: ports.firestore, websocketPort: ports.firestoreWs },
    storage: { host, port: ports.storage },
    hub: { host, port: ports.hub },
    logging: { host, port: ports.logging },
    ui: ui ? { enabled: true, host, port: ports.ui } : { enabled: false },
    singleProjectMode: true,
  };
  if (functions) {
    block.functions = { host, port: ports.functions };
    block.eventarc = { host, port: ports.eventarc };
    block.tasks = { host, port: ports.tasks };
  }
  return block;
}

/**
 * The client's local development settings, as setup writes them to packages/client/.env.development.local (a file
 * git ignores, written only when it does not exist). Vite reads it in development only.
 */
export function clientSettingsText(ports) {
  return [
    '# Written by `npm run setup` for local development against the Firebase emulators. Safe to edit or delete;',
    '# setup writes it again only when it is missing. `npm run local` passes the same values itself, so this file',
    '# matters when you start the client on its own (npm run dev:client) while the emulators run.',
    'VITE_FIREBASE_EMULATORS=true',
    `VITE_FIREBASE_PROJECT_ID=${LOCAL_PROJECT_ID}`,
    `VITE_FIREBASE_EMULATOR_AUTH_PORT=${ports.auth}`,
    `VITE_FIREBASE_EMULATOR_FIRESTORE_PORT=${ports.firestore}`,
    `VITE_FIREBASE_EMULATOR_STORAGE_PORT=${ports.storage}`,
    '# Empty: the client calls /api on its own address and the development server passes it to the local API.',
    'VITE_API_URL=',
    '',
  ].join('\n');
}

/**
 * The client settings files that mean "this checkout is already set up": a site's own production settings or a
 * developer's local ones. Setup writes its development settings (clientSettingsText) only when none of them is
 * there, so it never changes what an existing checkout's `npm run dev:client` connects to. `.env.example` is a
 * sample and does not count; setup's own file is asked about separately.
 */
export const CLIENT_SETTINGS_FILES = Object.freeze([
  '.env', '.env.local', '.env.development', '.env.production', '.env.production.local',
]);

/** Which of those files are among `names` (the file names in packages/client), in the list's order. */
export function ownClientSettings(names) {
  const have = new Set(names ?? []);
  return CLIENT_SETTINGS_FILES.filter(f => have.has(f));
}

/** The local database's address for a port. The user and password are the development server's fixed local ones. */
export function localDatabaseUrl(port) {
  return `postgresql://postgres:postgres@127.0.0.1:${port}/heroic4e`;
}

/**
 * A made-up password for an emulator account: a fixed word that says what it is, and random letters. It is only
 * ever accepted by the Auth emulator on this machine.
 */
export function emulatorPassword(randomHex) {
  const tail = String(randomHex ?? '').replace(/[^0-9a-f]/gi, '').slice(0, 12);
  if (tail.length < 12) throw new Error('emulatorPassword needs at least 12 hex characters');
  return `local-only-${tail}`;
}
