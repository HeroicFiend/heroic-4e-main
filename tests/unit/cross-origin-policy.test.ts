/**
 * 0.8.368 (server hardening): the API's cross-site request policy (packages/server/src/util/crossOrigin.ts), on the
 * real buildApp through Fastify inject. Reads are open to every origin with `*`; credentials are never allowed; a
 * write that carries an Origin header is refused unless it comes from the request's own host (X-Forwarded-Host or
 * Host), a listed origin, or localhost outside production; a write with no Origin passes (server-to-server).
 *
 * The write used is POST /api/dice/roll: public, and it needs neither Postgres nor Firebase.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../packages/server/src/app.js';
import { parseAllowedHosts, hostOfOrigin } from '../../packages/server/src/util/crossOrigin.js';

type Opts = { allowedOrigins?: string; corsOrigin?: string; nodeEnv?: string };

async function makeApp(opts: Opts = {}) {
  return buildApp({
    port: 0, host: '127.0.0.1', databaseUrl: '', logLevel: 'silent', authDisabled: true,
    corsOrigin: opts.corsOrigin ?? '*',
    allowedOrigins: opts.allowedOrigins ?? '',
    nodeEnv: opts.nodeEnv ?? 'production',
  });
}

const DICE = { expression: '1d6' };

async function write(app: Awaited<ReturnType<typeof makeApp>>, headers: Record<string, string>) {
  const res = await app.inject({ method: 'POST', url: '/api/dice/roll', payload: DICE, headers });
  assert.equal(res.headers['access-control-allow-credentials'], undefined, 'never a credentials grant');
  return res;
}

async function preflight(app: Awaited<ReturnType<typeof makeApp>>, origin: string, method: string, host = 'api.example.com') {
  const res = await app.inject({
    method: 'OPTIONS', url: '/api/dice/roll',
    headers: {
      origin, host,
      'access-control-request-method': method,
      'access-control-request-headers': 'authorization,content-type',
    },
  });
  assert.equal(res.headers['access-control-allow-credentials'], undefined, 'never a credentials grant');
  return res;
}

test('host lists: bare hosts and full origins, exact, a wildcard adds nothing', () => {
  assert.deepEqual([...parseAllowedHosts('example.com, https://tools.example.org , http://localhost:5173', '*')].sort(),
    ['example.com', 'localhost:5173', 'tools.example.org']);
  assert.deepEqual([...parseAllowedHosts('*', '')], []);
  assert.equal(hostOfOrigin('null'), null);
  assert.equal(hostOfOrigin('https://Example.COM:443'), 'example.com');
});

test('same-origin writes pass: Origin host equals Host, or the first X-Forwarded-Host (behind the rewrite)', async () => {
  const app = await makeApp();
  try {
    const direct = await write(app, { origin: 'https://api.example.com', host: 'api.example.com' });
    assert.equal(direct.statusCode, 200);
    const rewritten = await write(app, {
      origin: 'https://example.com', host: 'service-abc.run.example', 'x-forwarded-host': 'example.com, proxy.example',
    });
    assert.equal(rewritten.statusCode, 200);
    const secondForwarded = await write(app, {
      origin: 'https://proxy.example', host: 'service-abc.run.example', 'x-forwarded-host': 'example.com, proxy.example',
    });
    assert.equal(secondForwarded.statusCode, 403, 'only the first X-Forwarded-Host value counts');
  } finally {
    await app.close();
  }
});

test('cross-origin writes are 403 with no grant; the look-alike host and Origin: null are refused', async () => {
  const app = await makeApp({ allowedOrigins: 'example.com' });
  try {
    for (const origin of ['https://evil.example', 'https://example.com.evil.example', 'https://evilexample.com', 'null']) {
      const res = await write(app, { origin, host: 'service-abc.run.example', 'x-forwarded-host': 'example.com' });
      assert.equal(res.statusCode, 403, origin);
      assert.equal(res.headers['access-control-allow-origin'], undefined, `${origin}: no grant`);
      for (const method of ['PUT', 'PATCH', 'DELETE']) {
        const other = await app.inject({ method: method as 'PUT', url: '/api/anything', headers: { origin, host: 'api.example.com' } });
        assert.equal(other.statusCode, 403, `${method} ${origin}`);
      }
    }
    const refused = await preflight(app, 'https://example.com.evil.example', 'POST');
    assert.ok(refused.statusCode >= 400, 'a refused preflight is not a success');
    assert.equal(refused.headers['access-control-allow-origin'], undefined);
    assert.equal(refused.headers['access-control-allow-methods'], undefined);
  } finally {
    await app.close();
  }
});

test('a listed origin may write, preflight included (ALLOWED_ORIGINS and the legacy CORS_ORIGIN alike)', async () => {
  for (const opts of [
    { allowedOrigins: 'https://tools.example.org' },
    { allowedOrigins: 'tools.example.org,other.example' },
    { corsOrigin: 'https://tools.example.org' },
  ] as Opts[]) {
    const app = await makeApp(opts);
    try {
      const pre = await preflight(app, 'https://tools.example.org', 'POST');
      assert.equal(pre.statusCode, 204, JSON.stringify(opts));
      assert.equal(pre.headers['access-control-allow-origin'], 'https://tools.example.org');
      const methods = String(pre.headers['access-control-allow-methods']);
      for (const m of ['POST', 'PUT', 'PATCH', 'DELETE']) assert.ok(methods.includes(m), `${m} in ${methods}`);
      const allowHeaders = String(pre.headers['access-control-allow-headers']).toLowerCase();
      assert.ok(allowHeaders.includes('authorization') && allowHeaders.includes('content-type'), allowHeaders);

      const res = await write(app, { origin: 'https://tools.example.org', host: 'api.example.com' });
      assert.equal(res.statusCode, 200);
      assert.equal(res.headers['access-control-allow-origin'], 'https://tools.example.org');

      const stranger = await write(app, { origin: 'https://evil.example', host: 'api.example.com' });
      assert.equal(stranger.statusCode, 403);
    } finally {
      await app.close();
    }
  }
});

test('CORS_ORIGIN=* no longer opens writes or credentials', async () => {
  const app = await makeApp({ corsOrigin: '*' });
  try {
    const res = await write(app, { origin: 'https://evil.example', host: 'api.example.com' });
    assert.equal(res.statusCode, 403);
    const pre = await preflight(app, 'https://evil.example', 'POST');
    assert.equal(pre.headers['access-control-allow-origin'], undefined);
  } finally {
    await app.close();
  }
});

test('a write with no Origin header passes (server-to-server); /health is exempt', async () => {
  const app = await makeApp();
  try {
    const res = await write(app, { host: 'api.example.com' });
    assert.equal(res.statusCode, 200);
    const health = await app.inject({ method: 'POST', url: '/health', headers: { origin: 'https://evil.example' } });
    assert.notEqual(health.statusCode, 403);
    const healthGet = await app.inject({ method: 'GET', url: '/health', headers: { origin: 'https://evil.example' } });
    assert.equal(healthGet.statusCode, 200);
  } finally {
    await app.close();
  }
});

test('reads from any origin answer Access-Control-Allow-Origin: * and never a credentials header', async () => {
  const app = await makeApp({ allowedOrigins: 'example.com' });
  try {
    for (const origin of ['https://evil.example', 'https://example.com', undefined]) {
      const headers: Record<string, string> = origin ? { origin } : {};
      for (const method of ['GET', 'HEAD'] as const) {
        const res = await app.inject({ method, url: '/api/dice/roll?expression=1d6', headers });
        assert.equal(res.statusCode, 200, `${method} from ${origin}`);
        assert.equal(res.headers['access-control-allow-origin'], '*', `${method} from ${origin}`);
        assert.equal(res.headers['access-control-allow-credentials'], undefined);
      }
    }
    const pre = await preflight(app, 'https://evil.example', 'GET');
    assert.equal(pre.statusCode, 204);
    assert.equal(pre.headers['access-control-allow-origin'], '*');
    assert.ok(!String(pre.headers['access-control-allow-methods']).includes('POST'), 'a read grant names no write method');
    const notFound = await app.inject({ method: 'GET', url: '/api/no-such-route', headers: { origin: 'https://evil.example' } });
    assert.equal(notFound.headers['access-control-allow-credentials'], undefined);
  } finally {
    await app.close();
  }
});

test('localhost writes pass outside production and are refused in production', async () => {
  const dev = await makeApp({ nodeEnv: 'development' });
  const prod = await makeApp({ nodeEnv: 'production' });
  try {
    for (const origin of ['http://localhost:5173', 'http://127.0.0.1:8080', 'http://localhost']) {
      const d = await write(dev, { origin, host: 'api.example.com' });
      assert.equal(d.statusCode, 200, `dev ${origin}`);
      assert.equal(d.headers['access-control-allow-origin'], origin);
      const devPre = await preflight(dev, origin, 'DELETE');
      assert.equal(devPre.statusCode, 204, `dev preflight ${origin}`);
      const p = await write(prod, { origin, host: 'api.example.com' });
      assert.equal(p.statusCode, 403, `prod ${origin}`);
    }
    const lookAlike = await write(dev, { origin: 'http://localhost.evil.example', host: 'api.example.com' });
    assert.equal(lookAlike.statusCode, 403);
  } finally {
    await dev.close();
    await prod.close();
  }
});
