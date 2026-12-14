/**
 * 0.8.353 (O-OPS-C, plan decision 13): the API's Postgres connection budget.
 *
 * Nov 5: pool 20 per instance × up to 5 Cloud Run instances against a db-f1-micro (max_connections 25) → 53300
 * "too many connections" 500s. Rows: the budget math; the shipped plan fits and the Nov 5 one does not; the pool
 * default and DB_POOL_MAX; the deploy script and DEPLOY.md carry the plan's --max-instances; db.ts reads the env
 * helper; out-of-connections errors answer 503 + Retry-After and the rate limiter's 429 carries Retry-After.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { needsFiles } from './helpers/needs-files.ts';
import {
  CLOUD_SQL_LIMITS, DEFAULT_POOL_MAX, EXHAUSTION_RETRY_AFTER_SECONDS, POOL_PLAN, isConnectionExhaustion, poolBudget,
  poolMaxFromEnv,
} from '../../packages/server/src/util/dbPoolBudget.js';

const read = (rel: string) => readFileSync(new URL(`../../${rel}`, import.meta.url), 'utf8');

test('budget math: app slots = max − reserved − platform; worst case = pool × (instances + overlap) + headroom', () => {
  const b = poolBudget({ maxConnections: 25, superuserReserved: 3, platformConnections: 2 },
    { poolMax: 4, maxInstances: 3, overlapInstances: 1, adminHeadroom: 4 });
  assert.equal(b.appSlots, 20);
  assert.equal(b.apiWorstCase, 16);
  assert.equal(b.totalWorstCase, 20);
  assert.equal(b.spare, 0);
  assert.equal(b.fits, true);
  assert.equal(b.largestPoolThatFits, 4);
  const over = poolBudget({ maxConnections: 25, superuserReserved: 3, platformConnections: 2 },
    { poolMax: 5, maxInstances: 3, overlapInstances: 1, adminHeadroom: 4 });
  assert.equal(over.fits, false);
  assert.equal(over.spare, -4);
  const bigger = poolBudget({ maxConnections: 50, superuserReserved: 3, platformConnections: 2 },
    { poolMax: 4, maxInstances: 3, overlapInstances: 1, adminHeadroom: 4 });
  assert.equal(bigger.largestPoolThatFits, 10, 'max_connections 50 would allow 10 per instance on the same plan');
  assert.equal(poolBudget({ maxConnections: 2, superuserReserved: 3, platformConnections: 2 }, POOL_PLAN).appSlots, 0);
});

test('the shipped plan fits the live Cloud SQL limits; the Nov 5 configuration did not', () => {
  const shipped = poolBudget(CLOUD_SQL_LIMITS, POOL_PLAN);
  assert.equal(shipped.fits, true, JSON.stringify(shipped));
  assert.ok(POOL_PLAN.adminHeadroom >= 3, 'room for a migration + a read query + a proxy session');
  assert.ok(POOL_PLAN.overlapInstances >= 1, 'a deploy runs the old revision beside the new one');
  const nov5 = poolBudget(CLOUD_SQL_LIMITS, { poolMax: 20, maxInstances: 5, overlapInstances: 1, adminHeadroom: 4 });
  assert.equal(nov5.fits, false);
  assert.equal(nov5.apiWorstCase, 120);
  // even two busy instances at the old pool size were over the 20 slots
  assert.ok(20 * 2 > nov5.appSlots);
});

test('pool size: DEFAULT_POOL_MAX unless DB_POOL_MAX is a whole number from 1 to 50', () => {
  assert.equal(DEFAULT_POOL_MAX, POOL_PLAN.poolMax);
  assert.equal(poolMaxFromEnv({}), DEFAULT_POOL_MAX);
  assert.equal(poolMaxFromEnv({ DB_POOL_MAX: '' }), DEFAULT_POOL_MAX);
  assert.equal(poolMaxFromEnv({ DB_POOL_MAX: '6' }), 6);
  assert.equal(poolMaxFromEnv({ DB_POOL_MAX: ' 2 ' }), 2);
  for (const bad of ['0', '51', '-3', '4.5', 'lots', '1e2']) {
    assert.equal(poolMaxFromEnv({ DB_POOL_MAX: bad }), DEFAULT_POOL_MAX, bad);
  }
});

test('deploy:api carries the plan\'s --max-instances (and DEPLOY.md agrees); db.ts reads the env helper', needsFiles('DEPLOY.md'), () => {
  const pkg = JSON.parse(read('package.json'));
  // The gcloud flags live in scripts/deploy-api.mjs (the npm script calls it); read both so a flag in either counts.
  const deploy: string = `${pkg.scripts['deploy:api']}\n${read('scripts/deploy-api.mjs')}`;
  const flag = (name: string) => deploy.match(new RegExp(`--${name}[ =](\\d+)`))?.[1];
  assert.equal(flag('max-instances'), String(POOL_PLAN.maxInstances), deploy);
  assert.equal(flag('min-instances'), '1');
  assert.ok(Number(flag('min-instances')) <= POOL_PLAN.maxInstances);
  assert.ok(!/DB_POOL_MAX=/.test(deploy) || new RegExp(`DB_POOL_MAX=${POOL_PLAN.poolMax}\\b`).test(deploy),
    'a pool override in the deploy script must match the plan');
  const deployDoc = read('DEPLOY.md');
  const docFlags = [...deployDoc.matchAll(/--max-instances (\d+)/g)].map(m => m[1]);
  assert.ok(docFlags.length >= 1);
  for (const f of docFlags) assert.equal(f, String(POOL_PLAN.maxInstances), 'DEPLOY.md --max-instances');
  const db = read('packages/server/src/db.ts');
  assert.match(db, /max:\s*poolMaxFromEnv\(\)/);
  assert.doesNotMatch(db, /max:\s*\d+/);
});

test('connection exhaustion: 53300, 57P03 and the pool wait timeout; not other errors', () => {
  assert.equal(isConnectionExhaustion({ code: '53300', message: 'sorry, too many clients already' }), true);
  assert.equal(isConnectionExhaustion({ code: '57P03', message: 'the database system is starting up' }), true);
  assert.equal(isConnectionExhaustion(new Error('timeout exceeded when trying to connect')), true);
  assert.equal(isConnectionExhaustion(new Error('relation "entries" does not exist')), false);
  assert.equal(isConnectionExhaustion({ code: '42P01' }), false);
  assert.equal(isConnectionExhaustion(null), false);
  assert.equal(isConnectionExhaustion('53300'), false);
});

test('the app: out of connections answers 503 + Retry-After; the rate limiter\'s 429 carries Retry-After', async () => {
  const before = process.env.RATE_LIMIT_MAX;
  process.env.RATE_LIMIT_MAX = '3';
  try {
    const { buildApp } = await import('../../packages/server/src/app.js');
    const app = await buildApp({ port: 0, host: '127.0.0.1', databaseUrl: '', logLevel: 'silent', corsOrigin: '*', authDisabled: true, allowedOrigins: '' });
    app.get('/api/__pool-test/exhausted', async () => { throw Object.assign(new Error('sorry, too many clients already'), { code: '53300' }); });
    app.get('/api/__pool-test/waited', async () => { throw new Error('timeout exceeded when trying to connect'); });
    app.get('/api/__pool-test/bug', async () => { throw new Error('boom'); });
    try {
      const ex = await app.inject({ method: 'GET', url: '/api/__pool-test/exhausted' });
      assert.equal(ex.statusCode, 503);
      assert.equal(ex.headers['retry-after'], String(EXHAUSTION_RETRY_AFTER_SECONDS));
      assert.match(ex.json().error, /retry/i);
      const waited = await app.inject({ method: 'GET', url: '/api/__pool-test/waited' });
      assert.equal(waited.statusCode, 503);
      const bug = await app.inject({ method: 'GET', url: '/api/__pool-test/bug' });
      assert.equal(bug.statusCode, 500, 'a real bug still answers 500');
      assert.equal(bug.headers['retry-after'], undefined);
      // the 4th request inside the minute is over RATE_LIMIT_MAX=3
      const limited = await app.inject({ method: 'GET', url: '/api/__pool-test/bug' });
      assert.equal(limited.statusCode, 429);
      assert.ok(Number(limited.headers['retry-after']) > 0, `retry-after: ${limited.headers['retry-after']}`);
      assert.match(limited.json().error, /rate limit/i);
      const health = await app.inject({ method: 'GET', url: '/health' });
      assert.notEqual(health.statusCode, 429, 'health stays outside the limiter');
    } finally {
      await app.close();
    }
  } finally {
    if (before === undefined) delete process.env.RATE_LIMIT_MAX; else process.env.RATE_LIMIT_MAX = before;
  }
});
