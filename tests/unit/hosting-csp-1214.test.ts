/**
 * The predeploy site check asks firebase.json one question: may a page of this site open a frame on the Firebase
 * auth domain? Signing in with Google needs that frame. A copy of the site with its own Firebase project and
 * another project's host in `frame-src` builds and deploys without an error and then cannot sign anyone in, so
 * scripts/check-site-config.mjs --client refuses the deploy. These tests pin the reading of the header
 * (scripts/lib/hosting-csp.mjs) with made-up hosts, and that the check asks.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { allowsFrame, cspHeaders, frameSources } from '../../scripts/lib/hosting-csp.mjs';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '../..');

const config = (value: string, key = 'Content-Security-Policy') => ({
  hosting: { headers: [{ source: '**', headers: [{ key: 'X-Other', value: 'x' }, { key, value }] }] },
});

test('cspHeaders: finds enforced and report-only headers, in one site or a list of sites', () => {
  const one = cspHeaders(config("default-src 'self'; frame-src https://a.example https://b.example"));
  assert.equal(one.length, 1);
  assert.deepEqual(one[0].directives.get('frame-src'), ['https://a.example', 'https://b.example']);
  assert.deepEqual(one[0].directives.get('default-src'), ["'self'"]);

  const reportOnly = cspHeaders(config('frame-src https://a.example', 'content-security-policy-report-only'));
  assert.equal(reportOnly.length, 1);

  const sites = cspHeaders({ hosting: [config('frame-src https://a.example').hosting, config('frame-src https://b.example').hosting] });
  assert.equal(sites.length, 2);

  assert.deepEqual(cspHeaders({}), []);
  assert.deepEqual(cspHeaders({ hosting: { headers: [{ source: '**', headers: [{ key: 'X-Other', value: 'x' }] }] } }), []);
  assert.deepEqual(cspHeaders(undefined), []);
});

test('frameSources: frame-src, else child-src, else default-src', () => {
  const d = (value: string) => cspHeaders(config(value))[0].directives;
  assert.deepEqual(frameSources(d("default-src 'self'; child-src https://c.example; frame-src https://f.example")), ['https://f.example']);
  assert.deepEqual(frameSources(d("default-src 'self'; child-src https://c.example")), ['https://c.example']);
  assert.deepEqual(frameSources(d("default-src 'self'")), ["'self'"]);
  assert.equal(frameSources(d("img-src 'self'")), undefined);
});

test('allowsFrame: the exact host, a wildcard host, the site itself, and nothing else', () => {
  const sources = ['https://my-project.firebaseapp.example', 'https://accounts.example'];
  assert.ok(allowsFrame(sources, 'my-project.firebaseapp.example'));
  assert.ok(allowsFrame(sources, 'MY-PROJECT.firebaseapp.example'), 'host names are not case-sensitive');
  assert.ok(!allowsFrame(sources, 'other-project.firebaseapp.example'), 'another project\'s host is not allowed');
  assert.ok(!allowsFrame(sources, 'firebaseapp.example'));
  assert.ok(!allowsFrame(sources, ''));

  assert.ok(allowsFrame(['https://*.firebaseapp.example'], 'my-project.firebaseapp.example'));
  assert.ok(!allowsFrame(['https://*.firebaseapp.example'], 'firebaseapp.example'), 'a wildcard does not cover the bare domain');
  assert.ok(!allowsFrame(['https://*.firebaseapp.example'], 'evilfirebaseapp.example'));

  assert.ok(allowsFrame(["'self'"], 'tabletop.example', 'tabletop.example'), 'a sign-in domain that is the site itself');
  assert.ok(!allowsFrame(["'self'"], 'my-project.firebaseapp.example', 'tabletop.example'));
  assert.ok(allowsFrame(['https:'], 'anything.example'));
  assert.ok(allowsFrame(['*'], 'anything.example'));
  assert.ok(!allowsFrame(["'none'"], 'my-project.firebaseapp.example'));
  assert.ok(!allowsFrame(undefined, 'my-project.firebaseapp.example'));
  assert.ok(!allowsFrame(['http://my-project.firebaseapp.example'], 'my-project.firebaseapp.example'), 'the frame is https');
});

test('this repository: every policy header in firebase.json sets a frame rule, and the predeploy check reads it', () => {
  const headers = cspHeaders(JSON.parse(fs.readFileSync(path.join(root, 'firebase.json'), 'utf8')));
  assert.ok(headers.length >= 1, 'firebase.json sends a Content-Security-Policy');
  for (const h of headers) assert.ok(frameSources(h.directives)?.length, `${h.key} says which hosts a frame may come from`);

  const check = fs.readFileSync(path.join(root, 'scripts/check-site-config.mjs'), 'utf8');
  assert.match(check, /checkSignInFrame\(env, origin\);/);
  assert.match(check, /allowsFrame\(sources, domain, siteHost\)/);
  assert.match(check, /checkFirebaseProject\(env\);/);
});
