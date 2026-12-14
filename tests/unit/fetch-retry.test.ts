import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchWithRetry } from '../../packages/client/src/api/fetch-retry.ts';

const ok = () => new Response('{"a":1}', { status: 200 });
const boom = () => new Response('oops', { status: 500 });

test('returns first successful response', async () => {
  let calls = 0;
  const res = await fetchWithRetry('http://x/', undefined, {
    fetchImpl: async () => { calls++; return ok(); },
  });
  assert.equal(res.status, 200);
  assert.equal(calls, 1);
});

test('retries on 5xx then succeeds', async () => {
  let calls = 0;
  const res = await fetchWithRetry('http://x/', undefined, {
    backoffMs: 1,
    fetchImpl: async () => { calls++; return calls < 3 ? boom() : ok(); },
  });
  assert.equal(res.status, 200);
  assert.equal(calls, 3);
});

test('gives up after retries exhausted and returns last 5xx', async () => {
  let calls = 0;
  const res = await fetchWithRetry('http://x/', undefined, {
    retries: 2, backoffMs: 1,
    fetchImpl: async () => { calls++; return boom(); },
  });
  assert.equal(res.status, 500);
  assert.equal(calls, 3);
});

test('does NOT retry on 404', async () => {
  let calls = 0;
  const res = await fetchWithRetry('http://x/', undefined, {
    fetchImpl: async () => { calls++; return new Response('nf', { status: 404 }); },
  });
  assert.equal(res.status, 404);
  assert.equal(calls, 1);
});

test('retries on network error then succeeds', async () => {
  let calls = 0;
  const res = await fetchWithRetry('http://x/', undefined, {
    backoffMs: 1,
    fetchImpl: async () => { calls++; if (calls === 1) throw new TypeError('Failed to fetch'); return ok(); },
  });
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
});

test('aborts a hung request after timeoutMs and retries', async () => {
  let calls = 0;
  const res = await fetchWithRetry('http://x/', undefined, {
    timeoutMs: 30, backoffMs: 1,
    fetchImpl: (_u, init) => new Promise((resolve, reject) => {
      calls++;
      if (calls === 1) {
        init!.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      } else {
        resolve(ok());
      }
    }),
  });
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
});

test('429 with Retry-After: waits it out and succeeds (builder rate-limit healing)', async () => {
  let calls = 0;
  const started = Date.now();
  const res = await fetchWithRetry('http://x/', undefined, {
    fetchImpl: async () => {
      calls++;
      if (calls === 1) {
        return new Response('slow down', { status: 429, headers: { 'retry-after': '0' } });
      }
      return ok();
    },
  });
  assert.equal(res.status, 200);
  assert.equal(calls, 2);
  // retry-after 0s → ~250-500ms pad, well under a second
  assert.ok(Date.now() - started >= 200);
});

test('429 with Retry-After beyond the cap fails fast (no long UI stall)', async () => {
  let calls = 0;
  const res = await fetchWithRetry('http://x/', undefined, {
    max429WaitMs: 1_000,
    fetchImpl: async () => {
      calls++;
      return new Response('slow down', { status: 429, headers: { 'retry-after': '55' } });
    },
  });
  assert.equal(res.status, 429);
  assert.equal(calls, 1); // no retry attempted — the wait would exceed the cap
});

test('429 without Retry-After: bounded backoff retry, returns last 429 when persistent', async () => {
  let calls = 0;
  const res = await fetchWithRetry('http://x/', undefined, {
    retries: 2, backoffMs: 1,
    fetchImpl: async () => { calls++; return new Response('slow down', { status: 429 }); },
  });
  assert.equal(res.status, 429);
  assert.equal(calls, 3); // final attempt's 429 is returned as-is (attempt === retries)
});

test('throws after final network failure', async () => {
  await assert.rejects(
    fetchWithRetry('http://x/', undefined, {
      retries: 1, backoffMs: 1,
      fetchImpl: async () => { throw new TypeError('Failed to fetch'); },
    }),
    TypeError,
  );
});
