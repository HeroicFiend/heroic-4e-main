/**
 * The site's script policy, in two steps. firebase.json sends the enforced Content-Security-Policy (which still
 * allows inline scripts) and a Content-Security-Policy-Report-Only header with the strict version: the same policy
 * with no 'unsafe-inline' for scripts. Browsers report what the strict one would refuse (utils/cspReports.ts turns
 * that into error_reports rows), so the strict policy can replace the enforced one once nothing is reported.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { cspViolationReport, describeBlocked, MAX_CSP_REPORTS_PER_PAGE } from '../../packages/client/src/utils/cspReports.js';

const firebase = JSON.parse(readFileSync(new URL('../../firebase.json', import.meta.url), 'utf8')) as {
  hosting: { headers: Array<{ source?: string; headers: Array<{ key: string; value: string }> }> };
};
const all = firebase.hosting.headers.find(h => h.source === '**')!.headers;
const header = (key: string) => all.find(h => h.key === key)?.value;

function directives(policy: string): Map<string, string[]> {
  return new Map(policy.split(';').map(d => d.trim()).filter(Boolean).map(d => {
    const [name, ...values] = d.split(/\s+/);
    return [name, values] as [string, string[]];
  }));
}

test('both policies are sent on every path', () => {
  assert.ok(header('Content-Security-Policy'), 'enforced policy');
  assert.ok(header('Content-Security-Policy-Report-Only'), 'report-only policy');
});

test('the report-only policy is the enforced one without inline scripts — nothing else differs', () => {
  const enforced = directives(header('Content-Security-Policy')!);
  const strict = directives(header('Content-Security-Policy-Report-Only')!);
  assert.deepEqual([...strict.keys()].sort(), [...enforced.keys()].sort());
  for (const [name, values] of enforced) {
    if (name === 'script-src') {
      assert.ok(values.includes("'unsafe-inline'"), 'the enforced policy is left as it was in this step');
      assert.deepEqual(
        strict.get(name)!.filter(v => v !== "'report-sample'"),
        values.filter(v => v !== "'unsafe-inline'"),
      );
      assert.ok(!strict.get(name)!.includes("'unsafe-inline'"));
      assert.ok(!strict.get(name)!.includes("'unsafe-eval'"));
    } else {
      assert.deepEqual(strict.get(name), values, name);
    }
  }
});

test('the client shell has no inline script that the strict policy would refuse', () => {
  const html = readFileSync(new URL('../../packages/client/index.html', import.meta.url), 'utf8');
  const inline = [...html.matchAll(/<script(\s[^>]*)?>([\s\S]*?)<\/script>/g)]
    .filter(m => m[2].trim() && !/type="application\/ld\+json"/.test(m[1] ?? ''));
  assert.equal(inline.length, 0);
  assert.doesNotMatch(html, /\son[a-z]+\s*=/i, 'no inline event-handler attributes');
});

test('a violation becomes a report naming the directive and an address without its query string', () => {
  const r = cspViolationReport({
    blockedURI: 'https://evil.example/x.js?token=secret', effectiveDirective: 'script-src-elem', disposition: 'report',
    sourceFile: 'https://heroic4e.com/assets/index-abc.js?v=1', lineNumber: 12, columnNumber: 3,
  })!;
  assert.equal(r.message, 'CSP report-only script-src-elem blocked https://evil.example/x.js');
  assert.equal(r.source, 'csp:https://heroic4e.com/assets/index-abc.js:12:3');
  assert.doesNotMatch(JSON.stringify(r), /secret|v=1/);
  const inline = cspViolationReport({ blockedURI: 'inline', effectiveDirective: 'script-src-elem', disposition: 'report', sample: 'alert(1)' })!;
  assert.equal(inline.message, 'CSP report-only script-src-elem blocked inline');
  assert.equal(inline.stack, 'alert(1)');
  assert.notEqual(r.key, inline.key);
});

test('only the strict policy\'s script breaches are reported — not what both policies already refuse on ordinary pages', () => {
  // The enforced policy's copy of a script breach: the report-only event says it once.
  assert.equal(cspViolationReport({ blockedURI: 'inline', effectiveDirective: 'script-src-elem', disposition: 'enforce' }), null);
  assert.equal(cspViolationReport({ blockedURI: 'inline', effectiveDirective: 'script-src-elem' }), null);
  // A picture from another site in a homebrew entry, and the analytics request the site has never allowed:
  // refused by both policies on ordinary page loads, so never a report.
  assert.equal(cspViolationReport({ blockedURI: 'https://pictures.example/a.png', effectiveDirective: 'img-src', disposition: 'report' }), null);
  assert.equal(cspViolationReport({ blockedURI: 'https://www.google.com/g/collect', effectiveDirective: 'connect-src', disposition: 'report' }), null);
  assert.equal(cspViolationReport({ blockedURI: 'https://www.google.com/g/collect', effectiveDirective: 'connect-src', disposition: 'enforce' }), null);
  // The script directives, each of them.
  for (const d of ['script-src', 'script-src-elem', 'script-src-attr']) {
    assert.ok(cspViolationReport({ blockedURI: 'inline', effectiveDirective: d, disposition: 'report' }), d);
  }
});

test('a browser extension\'s own violations are not reported', () => {
  assert.equal(cspViolationReport({ blockedURI: 'chrome-extension://abc/x.js', effectiveDirective: 'script-src', disposition: 'report' }), null);
  assert.equal(cspViolationReport({ blockedURI: 'inline', sourceFile: 'moz-extension://abc/c.js', effectiveDirective: 'script-src', disposition: 'report' }), null);
});

test('describeBlocked keeps keywords and drops queries; the per-page cap is small', () => {
  assert.equal(describeBlocked('eval'), 'eval');
  assert.equal(describeBlocked('data:text/javascript,alert(1)'), 'data');
  assert.equal(describeBlocked('blob:https://heroic4e.com/1'), 'blob');
  assert.equal(describeBlocked(''), '');
  assert.ok(MAX_CSP_REPORTS_PER_PAGE > 0 && MAX_CSP_REPORTS_PER_PAGE <= 5);
});

test('a trial row is not a crash: no crash slot, no Analytics error, and the listener names it for the alert to skip', () => {
  const main = readFileSync(new URL('../../packages/client/src/main.ts', import.meta.url), 'utf8');
  const report = main.slice(main.indexOf('async function reportError('), main.indexOf('function surfacePermissionDenied('));
  assert.match(report, /const policyRow = errorName === 'SecurityPolicyViolation';/);
  // The session cap neither refuses a trial row nor is used up by one.
  assert.match(report, /if \(!policyRow && errorCount >= MAX_ERRORS_PER_SESSION\) return;/);
  assert.match(report, /if \(!policyRow\) errorCount\+\+;/);
  assert.equal(report.match(/errorCount\+\+/g)?.length, 1, 'the only place the crash count grows');
  // The Analytics app_error event sits inside the same test.
  const ga = report.indexOf("logAnalyticsEvent('app_error'");
  const gate = report.lastIndexOf('if (!policyRow) {', ga);
  assert.ok(ga > 0 && gate > 0 && ga - gate < 200, 'app_error is logged only for a crash');
  // Still one row per distinct breach, and the listener's own cap is the one that applies.
  assert.match(report, /if \(seenErrorKeys\.has\(dedupeKey\)\) return;/);
  const listener = main.slice(main.indexOf("document.addEventListener('securitypolicyviolation'"));
  assert.match(listener.slice(0, 500), /seenCspKeys\.size >= MAX_CSP_REPORTS_PER_PAGE/);
  assert.match(listener.slice(0, 500), /reportError\(r\.message, r\.source, r\.stack \?\? undefined, undefined, 'SecurityPolicyViolation'\)/);
});
