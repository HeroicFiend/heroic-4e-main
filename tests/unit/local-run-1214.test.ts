/**
 * The pure helpers behind npm run setup, npm run local and the first-run check (scripts/local/config.mjs).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  FIREBASE_TOOLS_VERSION, LOCAL_PROJECT_ID, PORTS, parsePort, resolvePorts, nvmrcMajor, javaMajor, emulatorBlock,
  clientSettingsText, localDatabaseUrl, emulatorPassword, ownClientSettings,
} from '../../scripts/local/config.mjs';
import { compendiumStatus, recreateDatabase } from '../../scripts/local/db.mjs';

test('the pinned CLI is one exact version, and the project id is a demo project', () => {
  assert.match(FIREBASE_TOOLS_VERSION, /^\d+\.\d+\.\d+$/);
  assert.ok(LOCAL_PROJECT_ID.startsWith('demo-'));
});

test('parsePort: unset gives the default; a bad value is an error, never a silent default', () => {
  assert.equal(parsePort(undefined, 5173), 5173);
  assert.equal(parsePort('', 5173), 5173);
  assert.equal(parsePort(' 5191 ', 5173), 5191);
  for (const bad of ['0', '65536', 'abc', '51.5', '-1', '80a']) {
    assert.throws(() => parsePort(bad, 5173, 'LOCAL_CLIENT_PORT'), /LOCAL_CLIENT_PORT/);
  }
});

test('resolvePorts: the usual defaults, every one changeable, and no two services on one port', () => {
  const d = resolvePorts({});
  assert.equal(d.db, 5433);
  assert.equal(d.api, 3000);
  assert.equal(d.client, 5173);
  assert.equal(d.auth, 9099);
  assert.equal(d.firestore, 8080);
  assert.equal(d.storage, 9199);
  assert.equal(new Set(Object.values(d)).size, Object.keys(PORTS).length, 'the defaults never collide');
  const env = Object.fromEntries(Object.values(PORTS).map((p, i) => [p.env, String(20000 + i)]));
  const all = resolvePorts(env);
  for (const [k, p] of Object.entries(PORTS)) assert.equal(all[k], Number(env[p.env]), `${p.env} moves ${k}`);
  assert.throws(() => resolvePorts({ LOCAL_API_PORT: '9099' }), /LOCAL_API_PORT|LOCAL_AUTH_PORT/);
});

test('nvmrcMajor and javaMajor read the usual forms', () => {
  assert.equal(nvmrcMajor('22\n'), 22);
  assert.equal(nvmrcMajor('v22.11.0'), 22);
  assert.equal(nvmrcMajor('lts/jod'), null);
  assert.equal(javaMajor('java version "22.0.1" 2024-04-16\nJava(TM) SE Runtime'), 22);
  assert.equal(javaMajor('openjdk version "21.0.5" 2024-10-15'), 21);
  assert.equal(javaMajor('java version "1.8.0_401"'), 8);
  assert.equal(javaMajor('openjdk version "17" 2021-09-14'), 17);
  assert.equal(javaMajor('command not found'), null);
});

test('emulatorBlock: loopback only, UI on or off, Functions in or out', () => {
  const ports = resolvePorts({});
  const full = emulatorBlock(ports);
  assert.equal(full.auth.port, 9099);
  assert.equal(full.firestore.websocketPort, 9150);
  assert.deepEqual(full.ui, { enabled: true, host: '127.0.0.1', port: 4000 });
  assert.equal(full.functions.port, 5001);
  for (const [k, v] of Object.entries(full)) if (v && typeof v === 'object' && 'host' in v) assert.equal(v.host, '127.0.0.1', k);
  const lean = emulatorBlock(ports, { ui: false, functions: false });
  assert.deepEqual(lean.ui, { enabled: false });
  assert.equal(lean.functions, undefined);
  assert.equal(lean.eventarc, undefined);
});

test('clientSettingsText: emulator mode, the demo project, the ports, the local API through the proxy', () => {
  const text = clientSettingsText(resolvePorts({ LOCAL_AUTH_PORT: '9291' }));
  assert.match(text, /^VITE_FIREBASE_EMULATORS=true$/m);
  assert.match(text, new RegExp(`^VITE_FIREBASE_PROJECT_ID=${LOCAL_PROJECT_ID}$`, 'm'));
  assert.match(text, /^VITE_FIREBASE_EMULATOR_AUTH_PORT=9291$/m);
  assert.match(text, /^VITE_API_URL=$/m);
  assert.doesNotMatch(text, /API_KEY|https:/);
});

test('localDatabaseUrl and emulatorPassword', () => {
  assert.equal(localDatabaseUrl(5543), 'postgresql://postgres:postgres@127.0.0.1:5543/heroic4e');
  assert.equal(emulatorPassword('0123456789abcdef'), 'local-only-0123456789ab');
  assert.throws(() => emulatorPassword('abc'));
});

test('ownClientSettings: a checkout with settings of its own is recognised; a sample file and setup\'s own file are not', () => {
  assert.deepEqual(ownClientSettings(['src', 'package.json', '.env.example']), []);
  assert.deepEqual(ownClientSettings(['.env.development.local']), []);
  assert.deepEqual(ownClientSettings(['.env.production', 'src']), ['.env.production']);
  assert.deepEqual(ownClientSettings(['.env.local', '.env', '.env.production.local']), ['.env', '.env.local', '.env.production.local']);
  assert.deepEqual(ownClientSettings(undefined), []);
});

test('a database that cannot be read is never taken for an empty one, and is never dropped', async () => {
  // Port 9 (discard) is closed on a development machine: the connection is refused at once.
  const status = await compendiumStatus('postgresql://postgres:postgres@127.0.0.1:9/heroic4e');
  assert.equal(status.ok, false);
  assert.equal(status.loaded, false);
  assert.equal(typeof status.error, 'string');
  await assert.rejects(() => recreateDatabase(9), /could not be read/);
});
