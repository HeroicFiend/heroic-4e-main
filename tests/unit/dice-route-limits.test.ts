/**
 * 0.8.368 (server hardening): the public dice route checks every expression against fixed limits before it rolls or
 * allocates anything, on GET and POST alike. Rows: just inside and just outside each limit, both methods; garbage is a
 * plain 400; a valid roll keeps the response shape it always had.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Fastify from 'fastify';
import { diceRoutes, validateDiceExpression, DICE_LIMITS } from '../../packages/server/src/routes/dice.js';

async function makeApp() {
  const app = Fastify({ logger: false });
  await app.register(diceRoutes);
  return app;
}

async function both(expression: string): Promise<Array<{ method: string; status: number; body: any }>> {
  const app = await makeApp();
  try {
    const get = await app.inject({ method: 'GET', url: `/api/dice/roll?expression=${encodeURIComponent(expression)}` });
    const post = await app.inject({ method: 'POST', url: '/api/dice/roll', payload: { expression } });
    return [
      { method: 'GET', status: get.statusCode, body: get.json() },
      { method: 'POST', status: post.statusCode, body: post.json() },
    ];
  } finally {
    await app.close();
  }
}

async function expectOk(expression: string) {
  for (const r of await both(expression)) {
    assert.equal(r.status, 200, `${r.method} ${expression}: ${JSON.stringify(r.body).slice(0, 120)}`);
  }
}

async function expect400(expression: string, pattern?: RegExp) {
  for (const r of await both(expression)) {
    assert.equal(r.status, 400, `${r.method} ${expression.slice(0, 40)} should be refused`);
    assert.equal(typeof r.body.error, 'string');
    if (pattern) assert.match(r.body.error, pattern, `${r.method} ${expression.slice(0, 40)}`);
  }
}

test('the limits are the ones the route promises', () => {
  assert.deepEqual({ ...DICE_LIMITS }, { maxLength: 100, maxTerms: 20, maxCount: 100, maxSides: 1000, maxModifier: 1_000_000 });
});

test('expression length: 100 characters pass, 101 are refused (GET and POST)', async () => {
  const at100 = '1d6' + ' '.repeat(97);
  assert.equal(at100.length, 100);
  await expectOk(at100);
  await expect400(at100 + ' ', /too long/);
});

test('terms: 20 pass, 21 are refused', async () => {
  const twenty = Array.from({ length: 20 }, () => '1').join('+');
  await expectOk(twenty);
  await expect400(twenty + '+1', /too many terms/);
});

test('dice count: 1 and 100 pass, 0 and 101 are refused; the 500000000d6 request allocates nothing', async () => {
  await expectOk('1d6');
  await expectOk('100d6');
  await expect400('0d6', /dice count/);
  await expect400('101d6', /dice count/);
  await expect400('500000000d6', /dice count/);
  await expect400('99999999999999999999999d6', /dice count/);
});

test('die sides: 1 and 1000 pass, 0 and 1001 are refused', async () => {
  await expectOk('1d1');
  await expectOk('1d1000');
  await expect400('1d0', /sides/);
  await expect400('1d1001', /sides/);
});

test('flat modifier: plus or minus 1,000,000 pass, 1,000,001 either way is refused', async () => {
  await expectOk('1d20+1000000');
  await expectOk('1d20-1000000');
  await expect400('1d20+1000001', /modifier/);
  await expect400('1d20-1000001', /modifier/);
});

test('keep count: between 1 and the number of dice', async () => {
  await expectOk('4d6kh3');
  await expectOk('4d6kl4');
  await expect400('4d6kh0', /keep/);
  await expect400('4d6kh5', /keep/);
});

test('missing, empty and malformed expressions are a plain 400', async () => {
  const app = await makeApp();
  try {
    const noGet = await app.inject({ method: 'GET', url: '/api/dice/roll' });
    assert.equal(noGet.statusCode, 400);
    assert.deepEqual(noGet.json(), { error: 'expression is required' });
    const noPost = await app.inject({ method: 'POST', url: '/api/dice/roll', payload: {} });
    assert.equal(noPost.statusCode, 400);
    assert.deepEqual(noPost.json(), { error: 'expression is required' });
    const notString = await app.inject({ method: 'POST', url: '/api/dice/roll', payload: { expression: 12 } });
    assert.equal(notString.statusCode, 400);
  } finally {
    await app.close();
  }
  for (const bad of ['abc', '1d20+', '1d20+5x', '2d', 'd', '1d6*2', '+-', '1d20++3']) await expect400(bad, /invalid/);
});

test('a valid roll keeps its response shape (GET and POST, label echoed on POST)', async () => {
  const app = await makeApp();
  try {
    const get = await app.inject({ method: 'GET', url: `/api/dice/roll?expression=${encodeURIComponent('4d6kh3 + 1d4 - 2')}` });
    assert.equal(get.statusCode, 200);
    const g = get.json();
    assert.deepEqual(Object.keys(g), ['expression', 'groups', 'total', 'label']);
    assert.equal(g.expression, '4d6kh3+1d4-2');
    assert.equal(g.label, null);
    assert.equal(g.groups.length, 3);
    assert.deepEqual(Object.keys(g.groups[0]), ['dice', 'sides', 'modifier', 'keepHighest', 'keepLowest', 'subtotal']);
    assert.equal(g.groups[0].dice.length, 4);
    assert.equal(g.groups[0].dice.filter((d: any) => d.dropped).length, 1);
    assert.equal(g.groups[0].keepHighest, 3);
    assert.equal(g.groups[0].keepLowest, null);
    assert.deepEqual(g.groups[2], { dice: [], sides: 0, modifier: -2, keepHighest: null, keepLowest: null, subtotal: -2 });
    assert.equal(g.total, g.groups.reduce((s: number, x: any) => s + x.subtotal, 0));

    const post = await app.inject({ method: 'POST', url: '/api/dice/roll', payload: { expression: 'D20+5', label: 'Attack' } });
    assert.equal(post.statusCode, 200);
    const p = post.json();
    assert.equal(p.expression, 'd20+5');
    assert.equal(p.label, 'Attack');
    assert.equal(p.groups[0].dice.length, 1);
    assert.ok(p.total >= 6 && p.total <= 25);
    const leadingMinus = await app.inject({ method: 'GET', url: '/api/dice/roll?expression=-1d4' });
    assert.equal(leadingMinus.statusCode, 200);
    assert.ok(leadingMinus.json().total <= -1);
  } finally {
    await app.close();
  }
});

test('validateDiceExpression refuses without rolling (no terms returned on refusal)', () => {
  const bad = validateDiceExpression('500000000d6');
  assert.equal(bad.ok, false);
  const good = validateDiceExpression('2d6+3');
  assert.ok(good.ok);
  if (good.ok) assert.equal(good.terms.length, 2);
});
