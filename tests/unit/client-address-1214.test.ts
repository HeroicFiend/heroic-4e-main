/**
 * Whose address a request is counted under (packages/server/src/util/clientAddress.ts), on the real buildApp through
 * Fastify inject. The request limits count per address, so the address must be one the proxies we know reported and
 * never one the caller made up.
 *
 * Addresses used: 198.51.100.x and 203.0.113.x (reserved for examples) stand for people; 66.102.8.1, 64.233.172.5,
 * 74.125.1.1 and 2001:4860:4860::8888 stand for Google's own services, which is where a request that came through
 * Firebase Hosting arrives from; 34.80.0.1 is an address Google hands to cloud customers.
 *
 * The request used is POST /api/dice/roll: public, and it needs neither Postgres nor Firebase.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildApp } from '../../packages/server/src/app.js';
import { addressRanges, createTrustProxy, parseRangeSetting, trustProxySetting } from '../../packages/server/src/util/clientAddress.js';
import { GOOGLE_SERVICE_RANGES, GOOGLE_SERVICE_RANGES_DATE } from '../../packages/server/src/util/googleServiceRanges.js';

type Opts = { trustProxy?: string; trustedProxyRanges?: string };

async function makeApp(opts: Opts = {}) {
  return buildApp({
    port: 0, host: '127.0.0.1', databaseUrl: '', logLevel: 'silent', authDisabled: true,
    corsOrigin: '*', allowedOrigins: '', nodeEnv: 'production',
    trustProxy: opts.trustProxy, trustedProxyRanges: opts.trustedProxyRanges,
  });
}

/** One request; returns how many requests the counted address has left this minute. */
async function left(app: Awaited<ReturnType<typeof makeApp>>, forwardedFor: string | null, remoteAddress = '169.254.1.1'): Promise<number> {
  const res = await app.inject({
    method: 'POST', url: '/api/dice/roll', payload: { expression: '1d6' }, remoteAddress,
    headers: forwardedFor === null ? {} : { 'x-forwarded-for': forwardedFor },
  });
  assert.equal(res.statusCode, 200);
  return Number(res.headers['x-ratelimit-remaining']);
}

test('the list of Google service ranges loads whole, and holds no customer range', () => {
  assert.match(GOOGLE_SERVICE_RANGES_DATE, /^\d{4}-\d{2}-\d{2}$/);
  const bad: string[] = [];
  const ranges = addressRanges(GOOGLE_SERVICE_RANGES, (entry) => bad.push(entry));
  assert.deepEqual(bad, [], 'every entry of the written list is a range');
  assert.equal(ranges.size, GOOGLE_SERVICE_RANGES.length);
  assert.ok(ranges.size >= 40, `a plausible list (${ranges.size} ranges)`);
  for (const google of ['66.102.8.1', '64.233.172.5', '74.125.1.1', '2001:4860:4860::8888', '::ffff:66.102.8.1']) {
    assert.equal(ranges.has(google), true, `${google} is one of Google's own`);
  }
  for (const other of ['34.80.0.1', '35.200.0.1', '198.51.100.10', '203.0.113.77', '2001:db8::5', '127.0.0.1', '10.1.2.3']) {
    assert.equal(ranges.has(other), false, `${other} is not`);
  }
});

test('text that is not an address is in no range, and a bad entry is reported and left out', () => {
  const bad: string[] = [];
  const ranges = addressRanges(['192.0.2.0/24', ' 2001:db8:1::/48 ', '192.0.2.300/24', '192.0.2.0/33', 'proxy.example', '', '198.51.100.7'], (e) => bad.push(e));
  assert.deepEqual(bad, ['192.0.2.300/24', '192.0.2.0/33', 'proxy.example']);
  assert.equal(ranges.size, 3);
  assert.equal(ranges.has('192.0.2.9'), true);
  assert.equal(ranges.has('2001:db8:1::9'), true);
  assert.equal(ranges.has('198.51.100.7'), true);
  assert.equal(ranges.has('198.51.100.8'), false);
  for (const junk of ['', 'unknown', '1.2.3', '999.1.1.1', '192.0.2.9, 192.0.2.10', '192.0.2.9:443', '<script>']) {
    assert.equal(ranges.has(junk), false, JSON.stringify(junk));
  }
  assert.deepEqual(parseRangeSetting(' 192.0.2.0/24 ,, 2001:db8::/32 '), ['192.0.2.0/24', '2001:db8::/32']);
  assert.deepEqual(parseRangeSetting(undefined), []);
});

test('the trust rule: the connection always, then only proxies on the list', () => {
  const trust = createTrustProxy({ extraRanges: ['192.0.2.0/24'] });
  assert.equal(trust('198.51.100.10', 0), true, 'the connection itself');
  assert.equal(trust('198.51.100.10', 1), false, 'a caller is not a proxy');
  assert.equal(trust('66.102.8.1', 1), true, "one of Google's own services");
  assert.equal(trust('34.80.0.1', 1), false, 'a rented cloud machine');
  assert.equal(trust('192.0.2.5', 2), true, 'a proxy from the setting');
  assert.equal(trust('not an address', 1), false);
  assert.equal(trustProxySetting({ TRUST_PROXY: 'off' }), false);
  assert.equal(trustProxySetting({ TRUST_PROXY: ' OFF ' }), false);
  assert.equal(typeof trustProxySetting({}), 'function');
  assert.equal(typeof trustProxySetting({ TRUST_PROXY: 'on' }), 'function');
});

test('straight to the service: a made-up forwarded address buys no fresh allowance', async () => {
  const app = await makeApp();
  try {
    // Google's front end appends the address it saw: the right end is the caller.
    assert.equal(await left(app, '198.51.100.10'), 299);
    assert.equal(await left(app, '203.0.113.77, 198.51.100.10'), 298, 'the same caller, whatever it put on the left');
    assert.equal(await left(app, '203.0.113.78, 198.51.100.10'), 297);
    assert.equal(await left(app, '66.102.8.1, 198.51.100.10'), 296, "claiming to be one of Google's services changes nothing");
    assert.equal(await left(app, '198.51.100.11'), 299, 'another caller has their own');
  } finally { await app.close(); }
});

test('through the site: each visitor is counted under their own address', async () => {
  const app = await makeApp();
  try {
    // Hosting replaces what the visitor sent; the request arrives from a Google service address.
    assert.equal(await left(app, '198.51.100.20, 66.102.8.1'), 299);
    assert.equal(await left(app, '198.51.100.20, 64.233.172.5'), 298, 'the same visitor through another Google address');
    assert.equal(await left(app, '198.51.100.21, 74.125.1.1'), 299, 'another visitor');
    assert.equal(await left(app, '2001:db8::5, 2001:4860:4860::8888'), 299, 'an IPv6 visitor');
    assert.equal(await left(app, '2001:db8::5, 66.102.8.1'), 298);
    // The same person straight to the service is the same address.
    assert.equal(await left(app, '198.51.100.20'), 297);
  } finally { await app.close(); }
});

test("a caller cannot spend someone else's allowance", async () => {
  const app = await makeApp();
  try {
    assert.equal(await left(app, '198.51.100.20, 66.102.8.1'), 299, 'the visitor, through the site');
    // Someone else, straight to the service, claiming to be that visitor.
    assert.equal(await left(app, '198.51.100.20, 198.51.100.66'), 299, 'counted under their own address');
    assert.equal(await left(app, '198.51.100.20, 198.51.100.66'), 298);
    // From a rented cloud machine, which is Google's address but not one of Google's services.
    assert.equal(await left(app, '198.51.100.20, 34.80.0.1'), 299, 'counted under the machine');
    assert.equal(await left(app, '198.51.100.20, 66.102.8.1'), 298, "the visitor's count moved only by their own request");
  } finally { await app.close(); }
});

test('no forwarded header: the connection is the caller', async () => {
  const app = await makeApp();
  try {
    assert.equal(await left(app, null, '198.51.100.40'), 299);
    assert.equal(await left(app, null, '198.51.100.40'), 298);
    assert.equal(await left(app, null, '198.51.100.41'), 299);
  } finally { await app.close(); }
});

test('TRUST_PROXY=off: nothing forwarded is believed', async () => {
  const app = await makeApp({ trustProxy: 'off' });
  try {
    assert.equal(await left(app, '203.0.113.77', '198.51.100.50'), 299);
    assert.equal(await left(app, '203.0.113.78', '198.51.100.50'), 298, 'the connection is the caller, whatever the header says');
    assert.equal(await left(app, '198.51.100.20, 66.102.8.1', '198.51.100.50'), 297);
  } finally { await app.close(); }
});

test('TRUSTED_PROXY_RANGES adds proxies of your own, and a mistake in it does not stop the server', async () => {
  const app = await makeApp({ trustedProxyRanges: '192.0.2.0/24, not-a-range' });
  try {
    assert.equal(await left(app, '198.51.100.30, 192.0.2.5'), 299, 'the visitor behind your proxy');
    assert.equal(await left(app, '198.51.100.31, 192.0.2.6'), 299, 'another visitor behind it');
    assert.equal(await left(app, '198.51.100.30, 192.0.2.6'), 298);
    // Two of your proxies in a row, and a made-up address to their left: the first address that is not a proxy.
    assert.equal(await left(app, '203.0.113.77, 198.51.100.32, 192.0.2.5, 192.0.2.6'), 299);
    assert.equal(await left(app, '203.0.113.78, 198.51.100.32, 192.0.2.5, 192.0.2.6'), 298);
  } finally { await app.close(); }
  const plain = await makeApp();
  try {
    assert.equal(await left(plain, '198.51.100.30, 192.0.2.5'), 299, 'without the setting the proxy is the caller');
    assert.equal(await left(plain, '198.51.100.31, 192.0.2.5'), 298);
  } finally { await plain.close(); }
});
