/**
 * The admin Overview's request counts come from Cloud Monitoring, filtered to one Cloud Run service. The server
 * used to write the hosted site's own service name into that filter, so a copy deployed under another name would
 * have asked for a service that is not its own. It now reads the name Cloud Run gives every container (K_SERVICE).
 *
 * Run: node --import tsx --test tests/unit/request-count-filter-1214.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { requestCountFilter } from '../../packages/server/src/util/requestCountFilter.js';

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('the filter names the service the server runs as', () => {
  assert.equal(
    requestCountFilter({ K_SERVICE: 'tabletop-api' }),
    'metric.type = "run.googleapis.com/request_count" AND resource.labels.service_name = "tabletop-api"',
  );
  assert.match(requestCountFilter({ K_SERVICE: 'a' }) ?? '', /service_name = "a"$/);
  assert.match(requestCountFilter({ K_SERVICE: `a${'b'.repeat(62)}` }) ?? '', /service_name = "ab{62}"$/);
});

test('no filter without a service name, or with a value that is not one', () => {
  const notNames = [undefined, '', ' ', 'Tabletop', 'tabletop api', 'tabletop_api', '-tabletop', 'tabletop-', '9lives',
    `a${'b'.repeat(63)}`, 'a"b', 'x" OR resource.labels.service_name = "y', 'tabletop-api\n'];
  for (const value of notNames) assert.equal(requestCountFilter({ K_SERVICE: value }), null, JSON.stringify(value));
  assert.equal(requestCountFilter({}), null);
});

test('the usage route takes its filter from there, answers 501 without one, and writes no service name itself', () => {
  const src = read('packages/server/src/routes/admin.ts');
  assert.match(src, /const filter = requestCountFilter\(process\.env\);\s+if \(!filter\) \{[^}]*reply\.code\(501\)/);
  assert.match(src, /new URLSearchParams\(\{\s+filter,/);
  assert.doesNotMatch(src, /service_name\s*=/, 'the filter text lives in util/requestCountFilter.ts only');
  // The answer is given before the server asks Google for credentials or a project.
  assert.ok(src.indexOf('reply.code(501)') < src.indexOf("import('google-auth-library')"), 'the 501 comes first');
});
