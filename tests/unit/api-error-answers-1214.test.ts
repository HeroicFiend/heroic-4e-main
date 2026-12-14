/**
 * The API's own error answers reach the routes the app registers.
 *
 * A route keeps the error handler that was in place when its plugin was loaded. app.ts set its handler after the
 * routes, so no route of the app used it: a thrown error was answered with the framework's default body (the error's
 * own message, the database's wording included), an exhausted connection pool answered 500 where 503 + Retry-After
 * was meant, and the earlier tests passed because they probed routes they added themselves once the app was built.
 *
 * Every row here goes through a route the app registers itself. The database is a stand-in whose queries fail the way
 * the row says; no row opens a connection.
 *
 * Rows: a fault answers 500 with nothing of its cause; out of connections answers 503 + Retry-After; an id that is not
 * an id answers 400, while a failed number cast in our own data stays a 500; a body that is not JSON answers 400 in
 * the one shape (the Discord route's own parser included); a body of any kind but JSON answers 415 before a route
 * reads it, while a write with no body still reaches its route; over the request limit, a route of every plugin answers
 * 429 in the one shape; the app is built without a deprecation notice from the framework and logs the request id as
 * `reqId`; and the handler stays above the routes in the source.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EXHAUSTION_RETRY_AFTER_SECONDS } from '../../packages/server/src/util/dbPoolBudget.js';
import { errorStatus, refusedCallerValue } from '../../packages/server/src/util/requestErrors.js';

const CONFIG = { port: 0, host: '127.0.0.1', databaseUrl: '', logLevel: 'silent', corsOrigin: '*', authDisabled: true, allowedOrigins: '' };

/**
 * Deprecation notices the web framework emits while the app is built (each code once per process, so the listener
 * is in place before the first build). A notice at every start-up is the first thing a person running the server
 * sees. A code listed in KNOWN_NOTICES is one that cannot be fixed yet; say why beside it.
 */
const KNOWN_NOTICES: string[] = [];
const frameworkNotices: Array<{ code: string; message: string }> = [];
process.on('warning', (w: Error & { code?: string }) => {
  if (w.name === 'FastifyDeprecation') frameworkNotices.push({ code: String(w.code), message: w.message });
});
const SOME_ID = '0b9f6f0e-3c1d-4f6a-9a55-2f1c7f0d8e21';

/** What Postgres raises, as the pg driver hands it on (checked against a real server: code, routine, message). */
const NOT_A_UUID = { code: '22P02', routine: 'string_to_uuid', message: 'invalid input syntax for type uuid: "not-an-id"' };
const NOT_A_NUMBER = { code: '22P02', routine: 'pg_strtoint32_safe', message: 'invalid input syntax for type integer: "Artifact"' };
const BAD_BYTES = { code: '22021', routine: 'report_invalid_encoding_int', message: 'invalid byte sequence for encoding "UTF8": 0x00' };
const TOO_MANY_CLIENTS = { code: '53300', message: 'sorry, too many clients already' };

function pgError(shape: { code: string; routine?: string; message: string }): Error {
  return Object.assign(new Error(shape.message), { code: shape.code, routine: shape.routine });
}

/**
 * The app as the server builds it, over a database whose every query and connection fails with `failure()`.
 *
 * The database module is loaded the way the app is (a dynamic import), so the stand-in is the pool the app's own
 * services read: a static import from this file is a second copy of the module, with a pool of its own, and the
 * services would then report "pool not initialized" whatever the row meant to raise. `seen` counts the queries
 * that reached the stand-in, so a row can tell that its failure is the one the route met.
 */
async function appWhoseDatabaseFails(failure: () => Error) {
  const { initPool, closePool } = await import('../../packages/server/src/db.js');
  const { buildApp } = await import('../../packages/server/src/app.js');
  const seen = { queries: 0 };
  const pool = initPool('postgres://stand-in@127.0.0.1:1/none') as unknown as { query: unknown; connect: unknown };
  pool.query = async () => { seen.queries++; throw failure(); };
  pool.connect = async () => { seen.queries++; throw failure(); };
  const app = await buildApp(CONFIG as never);
  return { app, seen, close: async () => { await app.close(); await closePool(); } };
}

/** Routes of the app that read the database with the id they are handed. */
const ID_ROUTES: Array<{ method: 'GET' | 'POST'; url: (id: string) => string; body?: (id: string) => unknown }> = [
  { method: 'GET', url: (id) => `/api/builder/class-info/${id}` },
  { method: 'GET', url: (id) => `/api/builder/racial-traits/${id}` },
  { method: 'GET', url: (id) => `/api/builder/grants/${id}` },
  { method: 'POST', url: () => '/api/builder/resolve-ids', body: (id) => ({ ids: [id] }) },
];

function ask(app: { inject: (o: never) => Promise<unknown> }, route: (typeof ID_ROUTES)[number], id: string) {
  const options = route.body
    ? { method: route.method, url: route.url(id), headers: { 'content-type': 'application/json' }, payload: JSON.stringify(route.body(id)) }
    : { method: route.method, url: route.url(id) };
  return app.inject(options as never) as Promise<{ statusCode: number; headers: Record<string, unknown>; body: string; json: () => Record<string, unknown> }>;
}

test('a fault on a route of the app answers 500 in the one shape, with nothing of its cause', async () => {
  const cause = 'relation "entries" does not exist at host 10.1.2.3';
  const { app, seen, close } = await appWhoseDatabaseFails(() => new Error(cause));
  try {
    for (const [i, route] of ID_ROUTES.entries()) {
      const res = await ask(app, route, SOME_ID);
      assert.equal(res.statusCode, 500, `${route.url(SOME_ID)} answered ${res.body}`);
      assert.deepEqual(res.json(), { error: 'Internal server error' }, route.url(SOME_ID));
      assert.doesNotMatch(res.body, /relation|entries|10\.1\.2\.3|statusCode|message/, route.url(SOME_ID));
      assert.equal(seen.queries, i + 1, `${route.url(SOME_ID)} read the stand-in database`);
    }
  } finally { await close(); }
});

test('out of connections on a route of the app answers 503 + Retry-After', async () => {
  const { app, close } = await appWhoseDatabaseFails(() => pgError(TOO_MANY_CLIENTS));
  try {
    for (const route of ID_ROUTES) {
      const res = await ask(app, route, SOME_ID);
      assert.equal(res.statusCode, 503, `${route.url(SOME_ID)} answered ${res.body}`);
      assert.equal(res.headers['retry-after'], String(EXHAUSTION_RETRY_AFTER_SECONDS), route.url(SOME_ID));
      assert.deepEqual(Object.keys(res.json()), ['error'], route.url(SOME_ID));
      assert.match(String(res.json().error), /retry/i);
      assert.doesNotMatch(res.body, /too many clients/);
    }
  } finally { await close(); }
});

test('an id that is not an id answers 400; a failed number cast in our own data stays a 500', async () => {
  let failure = pgError(NOT_A_UUID);
  const { app, close } = await appWhoseDatabaseFails(() => failure);
  try {
    for (const route of ID_ROUTES) {
      const res = await ask(app, route, 'not-an-id');
      assert.equal(res.statusCode, 400, `${route.url('not-an-id')} answered ${res.body}`);
      assert.deepEqual(res.json(), { error: 'Invalid ID format' }, route.url('not-an-id'));
      assert.doesNotMatch(res.body, /syntax|uuid/);
    }
    failure = pgError(BAD_BYTES);
    const bytes = await ask(app, ID_ROUTES[0], SOME_ID);
    assert.equal(bytes.statusCode, 400);
    assert.deepEqual(bytes.json(), { error: 'Invalid characters in request' });

    failure = pgError(NOT_A_NUMBER);
    const cast = await ask(app, ID_ROUTES[0], SOME_ID);
    assert.equal(cast.statusCode, 500, 'the data and the query are ours: a server error');
    assert.deepEqual(cast.json(), { error: 'Internal server error' });
  } finally { await close(); }
});

test('which errors are the caller\'s value, and which status an error may ask for', () => {
  assert.equal(refusedCallerValue(pgError(NOT_A_UUID)), 'Invalid ID format');
  assert.equal(refusedCallerValue({ code: '22P02', message: 'invalid input syntax for type uuid: "x"' }), 'Invalid ID format', 'by the message when no routine is named');
  assert.equal(refusedCallerValue({ code: '22P02', routine: 'string_to_uuid', message: 'in another language' }), 'Invalid ID format', 'by the routine when the message is not English');
  assert.equal(refusedCallerValue(pgError(NOT_A_NUMBER)), null);
  assert.equal(refusedCallerValue({ code: '22P02', message: 'invalid input syntax for type integer: "type uuid"' }), null, 'the type the value was read as, not words inside the value');
  assert.equal(refusedCallerValue(pgError(BAD_BYTES)), 'Invalid characters in request');
  assert.equal(refusedCallerValue(pgError(TOO_MANY_CLIENTS)), null);
  assert.equal(refusedCallerValue(new Error('invalid input syntax for type uuid: "x"')), null, 'the code is needed, not the words alone');
  assert.equal(refusedCallerValue(null), null);
  assert.equal(refusedCallerValue('22P02'), null);

  assert.equal(errorStatus({ statusCode: 400 }), 400);
  assert.equal(errorStatus({ statusCode: 413 }), 413);
  assert.equal(errorStatus({ statusCode: 503 }), 503);
  for (const odd of [{ statusCode: 200 }, { statusCode: 302 }, { statusCode: 99 }, { statusCode: 600 }, { statusCode: 400.5 }, { statusCode: '404' }, { status: 404 }, {}, null, undefined, 'x']) {
    assert.equal(errorStatus(odd), 500, JSON.stringify(odd));
  }
});

test('a body that is not JSON answers 400 in the one shape, the Discord route\'s own parser included', async () => {
  const { app, close } = await appWhoseDatabaseFails(() => new Error('no query expected'));
  try {
    for (const url of ['/api/entries', '/api/builder/resolve-ids', '/api/interpreter/entry-bundles', '/api/dice/roll', '/api/campaigns/join', '/api/discord/interactions']) {
      for (const payload of ['{"ids":', 'not json at all']) {
        const res = await app.inject({ method: 'POST', url, headers: { 'content-type': 'application/json' }, payload });
        assert.equal(res.statusCode, 400, `${url} ${payload}`);
        assert.deepEqual(Object.keys(res.json()), ['error'], `${url} ${payload}`);
        assert.equal(typeof res.json().error, 'string');
      }
    }
  } finally { await close(); }
});

test('a body of any kind but JSON answers 415 in the one shape, and no route reads it', async () => {
  const { app, seen, close } = await appWhoseDatabaseFails(() => new Error('no query expected'));
  try {
    // `text/plain` is the one kind the framework reads without being asked: a route written for an object then
    // took the text for an empty body, and POST /api/entries answered its default list.
    const kinds = ['text/plain', 'text/plain; charset=utf-8', 'application/x-www-form-urlencoded', 'application/octet-stream', 'text/html'];
    for (const url of ['/api/entries', '/api/entries/exists', '/api/builder/resolve-ids', '/api/interpreter/entry-bundles', '/api/dice/roll', '/api/campaigns/join', '/api/discord/interactions']) {
      for (const kind of kinds) {
        const res = await app.inject({ method: 'POST', url, headers: { 'content-type': kind }, payload: 'q=fire' });
        assert.equal(res.statusCode, 415, `${url} ${kind}`);
        assert.deepEqual(Object.keys(res.json()), ['error'], `${url} ${kind}`);
        assert.equal(typeof res.json().error, 'string');
      }
    }
    assert.equal(seen.queries, 0, 'a refused body reached the database');

    // A write that sends no body names no kind, and still reaches its route: the client's own three such calls
    // (start a Discord link, remove one, ask for a link code) are refused there for the missing sign-in, not here.
    for (const [method, url] of [['POST', '/api/discord/link/start'], ['DELETE', '/api/discord/link'], ['POST', '/api/campaigns/some-campaign/discord/link-code']] as const) {
      const res = await app.inject({ method, url });
      assert.notEqual(res.statusCode, 415, `${method} ${url}`);
      assert.notEqual(res.statusCode, 404, `${method} ${url}: the route moved, update this row`);
    }

    // JSON is still read, with or without a character set named.
    for (const kind of ['application/json', 'application/json; charset=utf-8']) {
      const res = await app.inject({ method: 'POST', url: '/api/entries/exists', headers: { 'content-type': kind }, payload: JSON.stringify({ internalIds: [] }) });
      assert.notEqual(res.statusCode, 415, kind);
      assert.notEqual(res.statusCode, 400, kind);
    }
  } finally { await close(); }
});

test('app.ts removes the plain-text body reader before it registers a plugin or a route', () => {
  const src = readFileSync(new URL('../../packages/server/src/app.ts', import.meta.url), 'utf8');
  const removed = src.indexOf("app.removeContentTypeParser('text/plain')");
  const firstRegister = src.indexOf('await app.register(');
  assert.ok(removed > 0, 'the plain-text reader is no longer removed');
  assert.ok(firstRegister > 0 && removed < firstRegister, 'a plugin is registered before the plain-text reader is removed: that plugin keeps it');
});

test('over the request limit, a route of every plugin answers 429 + Retry-After in the one shape', async () => {
  const before = process.env.RATE_LIMIT_MAX;
  process.env.RATE_LIMIT_MAX = '2';
  try {
    const { app, close } = await appWhoseDatabaseFails(() => new Error('no query expected'));
    try {
      // Two counted requests that end before any handler runs (the body is refused first).
      for (let i = 0; i < 2; i++) {
        const used = await app.inject({ method: 'POST', url: '/api/entries', headers: { 'content-type': 'application/json' }, payload: '{' });
        assert.equal(used.statusCode, 400);
      }
      // The join route keeps a tighter count of its own, which starts here: no one is signed in, so its first two
      // answers are its own 401, and after them it is over its limit like the rest.
      for (let i = 0; i < 2; i++) {
        const own = await app.inject({ method: 'POST', url: '/api/campaigns/join' });
        assert.equal(own.statusCode, 401, `join attempt ${i + 1} answered ${own.body}`);
      }
      // One route from each route plugin app.ts registers; the limiter answers before the route's own code.
      const probes: Array<['GET' | 'POST', string]> = [
        ['GET', '/api/entries'], ['GET', '/api/search?q=a'], ['GET', '/api/sources'], ['GET', '/api/builder/base-armors'],
        ['GET', '/api/curation/summary'], ['POST', '/api/campaigns/join'], ['GET', `/c/${SOME_ID}`], ['GET', `/entry/${SOME_ID}`],
        ['GET', '/api/dice/roll?expression=1d20'], ['GET', '/api/interpreter/name-map'], ['GET', '/api/admin/overview'],
        ['POST', '/api/discord/interactions'], ['POST', '/api/discord/link/start'], ['GET', '/sitemap.xml'],
        ['GET', '/api/map-image'], ['GET', '/api/proving/gauntlet'], ['GET', '/api/site-content/home'],
      ];
      const wrong: string[] = [];
      for (const [method, url] of probes) {
        const res = await app.inject({ method, url });
        const oneShape = res.statusCode === 429 && Number(res.headers['retry-after']) > 0
          && JSON.stringify(Object.keys(res.json())) === '["error"]' && /rate limit/i.test(String(res.json().error));
        if (!oneShape) wrong.push(`${method} ${url} -> ${res.statusCode} retry-after=${res.headers['retry-after']} ${res.body.slice(0, 160)}`);
      }
      assert.deepEqual(wrong, [], 'every probed route answers 429 + Retry-After with { error }');
      const health = await app.inject({ method: 'GET', url: '/health' });
      assert.equal(health.statusCode, 200, 'health stays outside the limiter');
    } finally { await close(); }
  } finally {
    if (before === undefined) delete process.env.RATE_LIMIT_MAX; else process.env.RATE_LIMIT_MAX = before;
  }
});

test('the app starts without a deprecation notice from the framework, and its log lines keep the request id as reqId', async () => {
  const { app, close } = await appWhoseDatabaseFails(() => new Error('no query expected'));
  try {
    assert.equal(app.initialConfig.requestIdLogLabel, 'reqId', 'an error answer is matched to its log line by this label');
    await new Promise((resolve) => setImmediate(resolve)); // a notice is emitted on the next tick
    const unexpected = frameworkNotices.filter((n) => !KNOWN_NOTICES.includes(n.code));
    assert.deepEqual(unexpected, [], 'fix the option the notice names, or list its code in KNOWN_NOTICES with the reason it must wait');
  } finally { await close(); }
});

test('app.ts sets its error handler before it registers a plugin or a route', () => {
  const src = readFileSync(new URL('../../packages/server/src/app.ts', import.meta.url), 'utf8');
  const handlerAt = src.indexOf('app.setErrorHandler(');
  assert.ok(handlerAt > 0, 'app.ts sets an error handler');
  assert.equal(src.indexOf('app.setErrorHandler(', handlerAt + 1), -1, 'and sets it once');
  for (const first of ['app.register(', 'app.get(', 'app.post(', 'app.addHook(', 'registerCrossOriginPolicy(app', 'registerApiCachePolicy(app']) {
    const at = src.indexOf(first);
    if (at === -1) continue;
    assert.ok(handlerAt < at, `the error handler must be set before the first ${first} (a route keeps the handler in place when it is loaded)`);
  }
});
