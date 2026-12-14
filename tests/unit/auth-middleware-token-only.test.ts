/**
 * 0.8.368 (server hardening): the server stores no user data. The auth middleware builds request.user from the
 * verified Firebase ID token alone — no Postgres read, no `users` upsert — and the old Postgres user-data routes
 * (characters CRUD, /api/auth/sync, /api/me, /api/me/preferences) are gone.
 *
 * Rows: a stubbed verifier → request.user carries the uid (what every remaining reader uses: admin, campaign join,
 * Proving Grounds submit read `firebaseUid`) and no query reaches the pool; a missing / malformed / refused token
 * leaves it null; auth disabled leaves it null without calling the verifier; the source holds no database import;
 * the real app answers 404 on every removed route.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Fastify from 'fastify';
import { initPool } from '../../packages/server/src/db.js';
import { createAuthMiddleware, requireAuth } from '../../packages/server/src/middleware/auth.js';

/** A pool whose every query is recorded and fails, so a stray read or write cannot pass unnoticed. */
function trapPool(): string[] {
  const seen: string[] = [];
  const pool = initPool('postgres://stand-in@127.0.0.1:1/none');
  (pool as unknown as { query: unknown }).query = async (sql: unknown) => {
    seen.push(String(sql));
    throw new Error('no query expected');
  };
  return seen;
}

async function appWith(deps: Parameters<typeof createAuthMiddleware>[0]) {
  const app = Fastify({ logger: false });
  app.decorateRequest('user', null);
  app.addHook('onRequest', createAuthMiddleware(deps));
  app.get('/who', async (request) => ({ user: request.user }));
  app.post('/guarded', async (request, reply) => {
    await requireAuth(request, reply);
    if (!request.user) return;
    return { uid: request.user.firebaseUid };
  });
  return app;
}

test('a verified token becomes request.user with no database query', async () => {
  const queries = trapPool();
  const tokens: string[] = [];
  const app = await appWith({
    isFirebaseEnabled: () => true,
    verifyToken: async (t) => { tokens.push(t); return t === 'good' ? { uid: 'uid-123', email: 'a@example.com', name: 'Ada' } : null; },
  });
  try {
    const res = await app.inject({ method: 'GET', url: '/who', headers: { authorization: 'Bearer good' } });
    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.json().user, { firebaseUid: 'uid-123', email: 'a@example.com', displayName: 'Ada' });

    const guarded = await app.inject({ method: 'POST', url: '/guarded', headers: { authorization: 'Bearer good' } });
    assert.equal(guarded.statusCode, 200);
    assert.deepEqual(guarded.json(), { uid: 'uid-123' });

    const noEmail = await appWith({ isFirebaseEnabled: () => true, verifyToken: async () => ({ uid: 'anon-1' } as never) });
    const anon = await noEmail.inject({ method: 'GET', url: '/who', headers: { authorization: 'Bearer x' } });
    assert.deepEqual(anon.json().user, { firebaseUid: 'anon-1', email: null, displayName: null });
    await noEmail.close();

    assert.deepEqual(tokens, ['good', 'good']);
    assert.deepEqual(queries, [], 'the middleware issued no Postgres query');
  } finally {
    await app.close();
  }
});

test('no token, a non-Bearer header or a refused token leaves request.user null (and requireAuth answers 401)', async () => {
  const queries = trapPool();
  const app = await appWith({ isFirebaseEnabled: () => true, verifyToken: async () => null });
  try {
    for (const headers of [{}, { authorization: 'Basic abc' }, { authorization: 'Bearer forged' }]) {
      const res = await app.inject({ method: 'GET', url: '/who', headers });
      assert.equal(res.json().user, null);
      const guarded = await app.inject({ method: 'POST', url: '/guarded', headers });
      assert.equal(guarded.statusCode, 401);
    }
    assert.deepEqual(queries, []);
  } finally {
    await app.close();
  }
});

test('auth disabled: the verifier is never called and request.user stays null', async () => {
  let called = 0;
  const app = await appWith({ isFirebaseEnabled: () => false, verifyToken: async () => { called++; return { uid: 'u' } as never; } });
  try {
    const res = await app.inject({ method: 'GET', url: '/who', headers: { authorization: 'Bearer good' } });
    assert.equal(res.json().user, null);
    assert.equal(called, 0);
  } finally {
    await app.close();
  }
});

test('the middleware source holds no database import and no SQL', () => {
  const src = readFileSync(new URL('../../packages/server/src/middleware/auth.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /from '\.\.\/db\.js'/);
  assert.doesNotMatch(src, /getPool|INSERT INTO|SELECT /);
});

test('the real app answers 404 on every removed user-data route', async () => {
  const { buildApp } = await import('../../packages/server/src/app.js');
  const app = await buildApp({ port: 0, host: '127.0.0.1', databaseUrl: '', logLevel: 'silent', corsOrigin: '*', authDisabled: true, allowedOrigins: '' });
  try {
    const removed: Array<[string, string]> = [
      ['GET', '/api/characters'],
      ['POST', '/api/characters'],
      ['GET', '/api/characters/abc'],
      ['PUT', '/api/characters/abc'],
      ['DELETE', '/api/characters/abc'],
      ['POST', '/api/auth/sync'],
      ['GET', '/api/me'],
      ['GET', '/api/me/preferences'],
      ['PUT', '/api/me/preferences/theme'],
    ];
    for (const [method, url] of removed) {
      const res = await app.inject({ method: method as 'GET', url, payload: method === 'GET' || method === 'DELETE' ? undefined : {} });
      assert.equal(res.statusCode, 404, `${method} ${url}`);
    }
  } finally {
    await app.close();
  }
});
