/**
 * O-OPS (Nov 2026): crash alerting — functions/crashAlertCore.js decides, per error report, whether its cluster is
 * new (no report with that signature in 7 days) or bursting (5+ in an hour), and posts at most once per cluster
 * per 6 hours. The cluster signature is a copy of scripts/lib/error-clusters.mjs (functions/ deploys alone); the
 * parity rows pin the copies together.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
// @ts-ignore — plain JS module without types (functions/ has no build step)
import * as core from '../../functions/crashAlertCore.js';
// @ts-ignore — plain JS module without types
import * as lib from '../../scripts/lib/error-clusters.mjs';

// These checks pin the live site's own strings: the site's settings as production sets them (read on first use).
process.env.SITE_ORIGIN = 'https://heroic4e.com';

const C = core as any;
const L = lib as any;
const H = 3600 * 1000;
const T0 = Date.UTC(2026, 10, 3, 12, 0, 0);

const rep = (over: Record<string, unknown> = {}) => ({
  type: 'auto',
  message: "Cannot read properties of undefined (reading 'foo')",
  source: 'vue:render',
  url: 'https://heroic4e.com/campaign/AbCdEfGhIjKlMnOpQr',
  route: '/campaign/:id',
  appVersion: '0.8.349',
  component: 'VttPage',
  ...over,
});

test('the signature, scrub and dev test are the triage script\'s, character for character', () => {
  for (const name of ['scrub', 'signature', 'isDevReport']) {
    assert.equal(C[name].toString(), L[name].toString(), `${name} drifted from scripts/lib/error-clusters.mjs`);
  }
  const samples = [
    ['Failed to fetch dynamically imported module: https://heroic4e.com/assets/BuilderPage-DDR2uBmN.js', 'vite:preloadError'],
    ['No document to update: projects/x/databases/(default)/documents/users/abcdefghijklmnopqrst', 'unhandledrejection'],
    ['mail a.person@example.com about 42 things', 'vue:render'],
  ];
  for (const [m, s] of samples) assert.equal(C.signature(m, s), L.signature(m, s));
});

test('a cluster key is a stable, Firestore-safe id per signature', () => {
  const a = C.clusterKey('vue | x');
  assert.match(a, /^c[0-9a-f]{16}$/);
  assert.equal(a, C.clusterKey('vue | x'));
  assert.notEqual(a, C.clusterKey('vue | y'));
  assert.ok(!C.clusterKey('a/b/c').includes('/'));
});

test('the first report of a cluster unseen for 7 days posts as new', () => {
  const { next, post } = C.planCrashAlert(null, rep(), T0, { seenBefore: false });
  assert.deepEqual(post, { reason: 'new', hourCount: 1 });
  assert.equal(next.count, 1);
  assert.equal(next.firstSeen, T0);
  assert.equal(next.lastAlertAt, T0);
  assert.deepEqual(next.versions, ['0.8.349']);
  assert.deepEqual(next.routes, ['/campaign/:id']);
});

test('a cluster the lookback already saw (it predates the function) is not announced as new', () => {
  const { next, post } = C.planCrashAlert(null, rep(), T0, { seenBefore: true });
  assert.equal(post, null);
  assert.equal(next.count, 1);
  assert.equal(next.lastAlertAt, null);
});

test('a second report inside the week is neither new nor a burst', () => {
  const first = C.planCrashAlert(null, rep(), T0, {});
  const second = C.planCrashAlert(first.next, rep(), T0 + 2 * H, {});
  assert.equal(second.post, null);
  assert.equal(second.next.count, 2);
  assert.equal(second.next.firstSeen, T0);
});

test('five reports inside an hour post a burst, once the 6-hour cooldown allows', () => {
  // Known cluster (seen by the lookback, no alert yet): the 5th report in the hour posts.
  let s = C.planCrashAlert(null, rep(), T0, { seenBefore: true }).next;
  for (let i = 1; i < 4; i++) {
    const r = C.planCrashAlert(s, rep(), T0 + i * 60_000, {});
    assert.equal(r.post, null, `report ${i + 1} stays quiet`);
    s = r.next;
  }
  const fifth = C.planCrashAlert(s, rep(), T0 + 4 * 60_000, {});
  assert.deepEqual(fifth.post, { reason: 'burst', hourCount: 5 });
  s = fifth.next;
  // The 6th, 7th… inside the cooldown stay quiet.
  const sixth = C.planCrashAlert(s, rep(), T0 + 5 * 60_000, {});
  assert.equal(sixth.post, null);
  assert.equal(sixth.next.recent.length, 6);
});

test('reports spread wider than an hour never make a burst', () => {
  let s = C.planCrashAlert(null, rep(), T0, { seenBefore: true }).next;
  for (let i = 1; i < 10; i++) {
    const r = C.planCrashAlert(s, rep(), T0 + i * 20 * 60_000, {});
    assert.equal(r.post, null, `report ${i + 1} at +${i * 20} min`);
    assert.ok(r.next.recent.length <= 3);
    s = r.next;
  }
});

test('a new cluster that bursts at once posts once, then again only after 6 hours', () => {
  let r = C.planCrashAlert(null, rep(), T0, {});
  assert.equal(r.post?.reason, 'new');
  for (let i = 1; i < 8; i++) {
    r = C.planCrashAlert(r.next, rep(), T0 + i * 1000, {});
    assert.equal(r.post, null, 'inside the cooldown');
  }
  // 6 h later a fresh burst posts again.
  let later = r.next;
  for (let i = 0; i < 4; i++) later = C.planCrashAlert(later, rep(), T0 + 6 * H + i * 1000, {}).next;
  const fifth = C.planCrashAlert(later, rep(), T0 + 6 * H + 5000, {});
  assert.deepEqual(fifth.post, { reason: 'burst', hourCount: 5 });
});

test('a cluster quiet for more than 7 days is new again, and its count restarts', () => {
  const first = C.planCrashAlert(null, rep(), T0, {});
  const back = C.planCrashAlert(first.next, rep({ appVersion: '0.8.350' }), T0 + 8 * 24 * H, { seenBefore: false });
  assert.equal(back.post?.reason, 'new');
  assert.equal(back.next.count, 1);
  assert.deepEqual(back.next.versions, ['0.8.350']);
});

test('seenWithin reads the 7 days before, skips dev sessions and other signatures', () => {
  const sig = C.signature(rep().message, rep().source);
  const others = [
    { ...rep(), timestamp: new Date(T0 - 8 * 24 * H) },                       // too old
    { ...rep(), url: 'http://localhost:5173/x', timestamp: new Date(T0 - H) },  // dev
    { ...rep({ message: 'something else' }), timestamp: new Date(T0 - H) },     // other cluster
  ];
  assert.equal(C.seenWithin(others, sig, T0), false);
  assert.equal(C.seenWithin([...others, { ...rep(), timestamp: T0 - 3 * 24 * H }], sig, T0), true);
});

test('the post says what broke, where, how often and on which versions — scrubbed, no uid or full URL', () => {
  const r = C.planCrashAlert(null, rep({
    message: 'No document to update: users/abcdefghijklmnopqrstuv at https://heroic4e.com/x?y=1',
    uid: 'SECRETUIDabcdefghijkl',
  }), T0, {});
  const text = C.formatCrashAlert(r.next, r.post);
  assert.match(text, /new error cluster/);
  assert.match(text, /users\/<id> at <url>/);
  assert.match(text, /route \/campaign\/:id/);
  assert.match(text, /versions 0\.8\.349/);
  assert.match(text, /heroic4e\.com\/admin\?tab=crashes/);
  assert.doesNotMatch(text, /SECRETUID|abcdefghijklmnopqrstuv|https:\/\/heroic4e\.com\/x/);
  assert.ok(text.length <= 1900);
  const burst = C.formatCrashAlert({ ...r.next, count: 9 }, { reason: 'burst', hourCount: 6 });
  assert.match(burst, /error burst:\*\* 6 reports in the last hour/);
});

test('a report without a route pattern falls back to the scrubbed path', () => {
  assert.equal(C.routeOf({ url: 'https://heroic4e.com/character/AbCdEfGhIjKlMnOpQrSt/edit' }), '/character/<id>');
  assert.equal(C.routeOf({ url: 'not a url' }), '?');
});

test('functions/index.js exports the trigger and it names its secret', async () => {
  const { readFileSync } = await import('node:fs');
  const index = readFileSync(new URL('../../functions/index.js', import.meta.url), 'utf8');
  assert.match(index, /export \* from '\.\/crashAlert\.js';/);
  const trig = readFileSync(new URL('../../functions/crashAlert.js', import.meta.url), 'utf8');
  assert.match(trig, /defineSecret\('CRASH_ALERT_WEBHOOK_URL'\)/);
  assert.match(trig, /document: 'error_reports\/\{reportId\}'/);
  assert.doesNotMatch(trig, /discord\.com\/api\/webhooks/, 'never a hard-coded webhook');
});

test('0.8.351: reports of a new cluster landing together are one incident — the lookback ignores the last 10 minutes', () => {
  const sig = C.signature(rep().message, rep().source);
  // the concurrent twin, written a second before (or after) this one: not history
  assert.equal(C.seenWithin([{ ...rep(), timestamp: new Date(T0 - 1000) }], sig, T0), false);
  assert.equal(C.seenWithin([{ ...rep(), timestamp: new Date(T0 + 1000) }], sig, T0), false);
  assert.equal(C.seenWithin([{ ...rep(), timestamp: new Date(T0 - C.LOOKBACK_GRACE_MS + 1) }], sig, T0), false);
  // older than the grace: the cluster predates the state doc
  assert.equal(C.seenWithin([{ ...rep(), timestamp: new Date(T0 - C.LOOKBACK_GRACE_MS - 1) }], sig, T0), true);
  assert.equal(C.LOOKBACK_GRACE_MS, 10 * 60 * 1000);
  // both twins plan a post; the transaction (tx.get of the state) lets only the first one through
  const a = C.planCrashAlert(null, rep(), T0, { seenBefore: false });
  const b = C.planCrashAlert(a.next, rep(), T0 + 500, { seenBefore: false });
  assert.equal(a.post?.reason, 'new');
  assert.equal(b.post, null);
});

// ── The overall gate: a stream of unique messages cannot flood the channel or the reads ─────────────────────
test('the gate lets FLOOD_MAX_POSTS alerts through in an hour, then one pause notice, then silence', () => {
  assert.equal(C.FLOOD_MAX_POSTS, 10);
  assert.equal(C.FLOOD_WINDOW_MS, H);
  let gate: any = null;
  const sends: string[] = [];
  for (let i = 0; i < 15; i++) {
    const t = T0 + i * 60_000;
    const plan = C.planCrashAlert(null, rep({ message: `unique message number ${'x'.repeat(i)}` }), t, { seenBefore: false });
    assert.equal(plan.post?.reason, 'new', `report ${i + 1} plans a post`);
    const g = C.gateCrashAlert(gate, plan, null, t);
    sends.push(String(g.send));
    if (g.gate) gate = g.gate;
  }
  assert.deepEqual(sends, [...Array(10).fill('alert'), 'paused', 'null', 'null', 'null', 'null']);
  assert.equal(gate.posts, 10);
  assert.equal(gate.pausedNoticeSent, true);
  assert.equal(C.floodPaused(gate, T0 + 30 * 60_000), true);
});

test('the gate opens again when the hour from the first post is up', () => {
  const gate = { windowStart: T0, posts: 10, pausedNoticeSent: true };
  assert.equal(C.floodPaused(gate, T0 + H - 1), true);
  assert.equal(C.floodPaused(gate, T0 + H), false);
  const plan = C.planCrashAlert(null, rep(), T0 + H, { seenBefore: false });
  const g = C.gateCrashAlert(gate, plan, null, T0 + H);
  assert.equal(g.send, 'alert');
  assert.deepEqual(g.gate, { windowStart: T0 + H, posts: 1, pausedNoticeSent: false });
  assert.equal(C.floodPaused(null, T0), false, 'no gate state = open');
  assert.equal(C.floodPaused({ windowStart: 'garbage', posts: 99 }, T0), false, 'unreadable state starts a fresh window');
});

test('an alert held back by the gate does not claim its cluster\'s cooldown', () => {
  const prev = C.planCrashAlert(null, rep(), T0 - 7 * H, { seenBefore: true }).next; // known cluster, never alerted
  let s = prev;
  for (let i = 0; i < 4; i++) s = C.planCrashAlert(s, rep(), T0 + i * 1000, {}).next;
  const plan = C.planCrashAlert(s, rep(), T0 + 5000, {});
  assert.equal(plan.post?.reason, 'burst');
  const closed = { windowStart: T0, posts: 10, pausedNoticeSent: true };
  const g = C.gateCrashAlert(closed, plan, s, T0 + 5000);
  assert.equal(g.send, null);
  assert.equal(g.gate, null, 'nothing to write on the gate');
  assert.equal(g.next.lastAlertAt, null, 'the burst can still post once the gate opens');
  assert.equal(g.next.count, plan.next.count, 'the report is still counted');
});

test('nothing planned means nothing gated, and the gate is left alone', () => {
  const plan = C.planCrashAlert(null, rep(), T0, { seenBefore: true });
  const g = C.gateCrashAlert({ windowStart: T0, posts: 3 }, plan, null, T0);
  assert.deepEqual([g.send, g.gate, g.post], [null, null, null]);
  assert.equal(g.next, plan.next);
});

test('the pause notice says alerts are paused and until when, and stays short', () => {
  const text = C.formatFloodNotice({ windowStart: Date.UTC(2026, 11, 13, 14, 5, 0), posts: 10, pausedNoticeSent: true });
  assert.match(text, /many new error clusters/);
  assert.match(text, /paused until 15:05 UTC/);
  assert.match(text, /heroic4e\.com\/admin\?tab=crashes/);
  assert.ok(text.length <= 1900);
});

test('the trigger reads the gate before the lookback and skips the lookback while paused', async () => {
  const { readFileSync } = await import('node:fs');
  const trig = readFileSync(new URL('../../functions/crashAlert.js', import.meta.url), 'utf8');
  assert.match(trig, /collection\('ops_crash_alert'\)\.doc\('gate'\)/);
  assert.match(trig, /let seenBefore = paused;/);
  assert.match(trig, /if \(!paused && /);
  assert.match(trig, /gateCrashAlert\(/);
});

test('0.8.368: a strict-policy trial row is triage data — the trigger drops it before any cluster state, lookback or post', async () => {
  assert.equal(C.isPolicyReport(rep({ errorName: 'SecurityPolicyViolation', message: 'CSP report-only script-src-elem blocked inline', source: 'csp:unknown' })), true);
  // An ordinary crash, whatever its message says, is still an alert.
  assert.equal(C.isPolicyReport(rep()), false);
  assert.equal(C.isPolicyReport(rep({ errorName: 'TypeError', message: 'CSP report-only script-src-elem blocked inline' })), false);
  assert.equal(C.isPolicyReport(null), false);
  const { readFileSync } = await import('node:fs');
  const trig = readFileSync(new URL('../../functions/crashAlert.js', import.meta.url), 'utf8');
  const guard = trig.indexOf('isPolicyReport(report)) return;');
  assert.ok(guard > 0, 'the trigger asks isPolicyReport and returns');
  assert.ok(guard < trig.indexOf("collection('ops_error_clusters')"), 'before the cluster document is touched');
  // The client names its policy rows exactly so (main.ts, the securitypolicyviolation listener).
  const main = readFileSync(new URL('../../packages/client/src/main.ts', import.meta.url), 'utf8');
  assert.match(main, /'SecurityPolicyViolation'/);
});
