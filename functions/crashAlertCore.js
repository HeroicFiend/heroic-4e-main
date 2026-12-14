/**
 * Crash alerting, the pure half (everything-release O-OPS, Nov 2026). The trigger in crashAlert.js reads and writes
 * Firestore and posts to Discord; this file decides. No Firebase imports, so tests/unit/crash-alert.test.ts drives it
 * with plain objects.
 *
 * What it decides, per error report as it lands in error_reports:
 *   - which cluster the report belongs to: the SAME signature as scripts/lib/error-clusters.mjs (the triage script
 *     and the daily digest), copied here because functions/ deploys on its own and cannot import from scripts/ —
 *     the unit test pins the two copies together;
 *   - whether the cluster is NEW: no report with that signature in the 7 days before this one;
 *   - whether it is a BURST: 5 or more reports of the cluster inside one hour;
 *   - whether to post: a new cluster or a burst, at most one post per cluster per 6 hours.
 *
 * Cluster state lives in ops_error_clusters/{clusterKey} (server-only; rules give clients no path to it).
 */

import { site as siteSettings, siteLink } from './site.js';

export const NEW_AFTER_MS = 7 * 24 * 3600 * 1000;
export const BURST_WINDOW_MS = 3600 * 1000;
export const BURST_COUNT = 5;
export const ALERT_COOLDOWN_MS = 6 * 3600 * 1000;
/** The sliding-hour list keeps at most this many timestamps (enough to see a burst; bounded doc size). */
const RECENT_CAP = 50;
const VERSIONS_CAP = 8;
const ROUTES_CAP = 8;
const DISCORD_LIMIT = 1900;
/** The admin page's Crashes tab on this site (functions/site.js), or null when SITE_ORIGIN is not set. */
export const adminCrashesUrl = () => siteLink('/admin?tab=crashes');

// ── Copies of scripts/lib/error-clusters.mjs (pinned by the parity test) ───────────────────────────────────

/** URLs, email addresses and id-shaped runs out of a string — the cluster key uses it, and so does the post. */
export function scrub(text) {
  return String(text ?? '')
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g, '<email>')
    .replace(/[A-Za-z0-9_-]{16,}/g, '<id>');
}

/** Normalize an error message into a cluster signature: strip ids/numbers/urls. */
export function signature(message, source) {
  const norm = scrub(message)
    .replace(/\d+/g, '<n>')
    .slice(0, 160);
  const src = String(source ?? '').split(':')[0];
  return `${src} | ${norm}`;
}

/** Dev-session noise (localhost/Vite HMR runs, lane probes on dev ports). */
export function isDevReport(d) {
  return /localhost|127\.0\.0\.1|@vite/.test(`${d?.url ?? ''} ${d?.stack ?? ''}`);
}

/**
 * A row from the strict-policy trial (0.8.368): the client files a breach of the report-only
 * Content-Security-Policy as a report named SecurityPolicyViolation. Those rows answer one question for triage —
 * which page still needs an inline script — and a visitor's browser extension can cause them, so they are never a
 * crash alert: the trigger leaves them out before any cluster state or lookback.
 */
export function isPolicyReport(d) {
  return d?.errorName === 'SecurityPolicyViolation';
}

// ── Cluster key ──────────────────────────────────────────────────────────────────────────────────────────────

/** A Firestore-safe document id for a signature: FNV-1a 64-bit as hex (no '/', bounded length, stable). */
export function clusterKey(sig) {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  for (const ch of String(sig)) {
    h ^= BigInt(ch.codePointAt(0));
    h = (h * prime) & 0xffffffffffffffffn;
  }
  return `c${h.toString(16).padStart(16, '0')}`;
}

/** The route a report names: its matcher pattern when it carries one, else the URL's first two path segments
 *  (scrubbed — older reports' paths can hold ids). */
export function routeOf(d) {
  if (d?.route) return String(d.route).slice(0, 80);
  try { return scrub(new URL(d?.url ?? '').pathname.split('/').slice(0, 3).join('/')).slice(0, 80) || '?'; } catch { return '?'; }
}

/** Was the signature seen in another report inside the 7 days before `now`? `others` = report data objects with
 *  `timestamp` as a Date (or ms), excluding the new report itself. The trigger asks only when the cluster has no
 *  fresh state of its own (first deploy, or quiet for a week), so clusters that predate the function are not
 *  announced as new.
 *
 *  0.8.351 (found by scripts/check-crash-alert-functions.mjs): reports of the same NEW cluster landing together (two
 *  tabs, a crash loop) each ran this lookback before either had written the state, each found the other, and so
 *  nobody posted. Reports from the last LOOKBACK_GRACE_MS are the same incident, not history: they no longer count
 *  as "seen before", and the transaction lets exactly one of them post. */
export const LOOKBACK_GRACE_MS = 10 * 60 * 1000;
export function seenWithin(others, sig, now, windowMs = NEW_AFTER_MS, graceMs = LOOKBACK_GRACE_MS) {
  for (const d of others) {
    if (isDevReport(d)) continue;
    const t = d.timestamp instanceof Date ? d.timestamp.getTime() : Number(d.timestamp);
    if (!Number.isFinite(t) || t < now - windowMs || t > now - graceMs) continue;
    if (signature(d.message, d.source) === sig) return true;
  }
  return false;
}

/**
 * Fold one report into its cluster's state and decide whether to post.
 *
 * @param prev   the cluster's state doc data (or null when it has none)
 * @param report the error_reports document data (`appVersion`, `message`, `source`, `route`, `url`, `component`)
 * @param now    the report's time in ms
 * @param opts   { seenBefore?: boolean } — a lookback found the signature in the 7 days before (only consulted
 *               when `prev` is missing or stale)
 * @returns { next, post } — `next` is the state to write; `post` is null or { reason: 'new' | 'burst', hourCount }
 */
export function planCrashAlert(prev, report, now, opts = {}) {
  const sig = signature(report?.message, report?.source);
  const fresh = !!prev && Number.isFinite(prev.lastSeen) && now - prev.lastSeen <= NEW_AFTER_MS;
  const isNew = !fresh && !opts.seenBefore;
  const recent = [...(fresh && Array.isArray(prev.recent) ? prev.recent : []), now]
    .filter((t) => Number.isFinite(t) && t > now - BURST_WINDOW_MS && t <= now)
    .sort((a, b) => a - b)
    .slice(-RECENT_CAP);
  const hourCount = recent.length;
  const versions = [...new Set([...(fresh ? prev.versions ?? [] : []), report?.appVersion].filter(Boolean).map(String))].slice(-VERSIONS_CAP);
  const routes = [...new Set([...(fresh ? prev.routes ?? [] : []), routeOf(report)].filter(Boolean))].slice(-ROUTES_CAP);
  const lastAlertAt = Number.isFinite(prev?.lastAlertAt) ? prev.lastAlertAt : null;
  const cooled = lastAlertAt == null || now - lastAlertAt >= ALERT_COOLDOWN_MS;
  let reason = null;
  if (isNew) reason = 'new';
  else if (hourCount >= BURST_COUNT) reason = 'burst';
  const post = reason && cooled ? { reason, hourCount } : null;
  const next = {
    signature: sig,
    firstSeen: fresh && Number.isFinite(prev.firstSeen) ? prev.firstSeen : now,
    lastSeen: now,
    // Reports since the cluster was (re)born — a week of silence starts the count again.
    count: (fresh ? Number(prev.count) || 0 : 0) + 1,
    recent,
    versions,
    routes,
    sample: {
      message: scrub(report?.message).replace(/\s+/g, ' ').slice(0, 300),
      source: String(report?.source ?? '').split(':')[0].slice(0, 60),
      component: report?.component ? String(report.component).slice(0, 100) : null,
    },
    lastAlertAt: post ? now : lastAlertAt,
    lastAlertReason: post ? post.reason : (prev?.lastAlertReason ?? null),
  };
  return { next, post };
}

// ── The overall gate ─────────────────────────────────────────────────────────────────────────────────────────
// error_reports accepts reports from signed-out visitors, so a stream of reports with a different message each
// time would make every one a NEW cluster: a 500-document lookback and a Discord post apiece. The gate caps the
// posts of ALL clusters together at FLOOD_MAX_POSTS per FLOOD_WINDOW_MS. The post that would pass the cap is
// replaced by one notice ("many new clusters, alerts paused"), then nothing posts until the window ends. While
// the gate is paused the trigger also skips the lookback. Clusters are still recorded the whole time, so the
// admin page and the daily digest see everything.
// Gate state lives in ops_crash_alert/gate (server-only): { windowStart, posts, pausedNoticeSent }.

export const FLOOD_WINDOW_MS = 3600 * 1000;
export const FLOOD_MAX_POSTS = 10;

/** The gate's state for the window `now` falls in (a fresh window once the old one has run out). */
export function gateWindow(gate, now) {
  const start = Number(gate?.windowStart);
  if (!Number.isFinite(start) || now < start || now - start >= FLOOD_WINDOW_MS) {
    return { windowStart: now, posts: 0, pausedNoticeSent: false };
  }
  return {
    windowStart: start,
    posts: Math.max(0, Number(gate?.posts) || 0),
    pausedNoticeSent: gate?.pausedNoticeSent === true,
  };
}

/** Are alerts paused at `now`? (this window's posts are used up) */
export function floodPaused(gate, now) {
  return gateWindow(gate, now).posts >= FLOOD_MAX_POSTS;
}

/**
 * Pass one planned alert through the gate.
 *
 * @param gate  ops_crash_alert/gate data (or null)
 * @param plan  planCrashAlert's result
 * @param prev  the cluster's state before this report (or null), to put its alert claim back when nothing posts
 * @param now   ms
 * @returns { send, post, gate, next } — `send` is 'alert' (post `post`, plan.post), 'paused' (post the one pause
 *          notice) or null;
 *          `gate` is the gate state to write (null = leave it); `next` is the cluster state to write. When the alert
 *          does not go out, the cluster keeps its previous lastAlertAt, so its next burst can still post once the
 *          gate opens again.
 */
export function gateCrashAlert(gate, plan, prev, now) {
  if (!plan?.post) return { send: null, post: null, gate: null, next: plan?.next ?? null };
  const w = gateWindow(gate, now);
  if (w.posts < FLOOD_MAX_POSTS) {
    return { send: 'alert', post: plan.post, gate: { ...w, posts: w.posts + 1 }, next: plan.next };
  }
  const next = {
    ...plan.next,
    lastAlertAt: Number.isFinite(prev?.lastAlertAt) ? prev.lastAlertAt : null,
    lastAlertReason: prev?.lastAlertReason ?? null,
  };
  if (!w.pausedNoticeSent) return { send: 'paused', post: null, gate: { ...w, pausedNoticeSent: true }, next };
  return { send: null, post: null, gate: null, next };
}

/** The one notice posted when the gate closes. */
export function formatFloodNotice(gate, { adminUrl = adminCrashesUrl(), site = siteSettings().name } = {}) {
  const until = new Date(Number(gate?.windowStart) + FLOOD_WINDOW_MS);
  const when = Number.isFinite(until.getTime()) ? `${until.toISOString().slice(11, 16)} UTC` : 'the hour is up';
  return [
    `**${site} — many new error clusters:** ${FLOOD_MAX_POSTS} alerts inside an hour. Alerts are paused until ${when}.`,
    `Reports are still recorded.${adminUrl ? ` ${adminUrl}` : ''}`,
  ].join('\n').slice(0, DISCORD_LIMIT);
}

/** The Discord message for one alert. Short: what broke, how often, where, which versions, and the link. */
export function formatCrashAlert(state, post, { adminUrl = adminCrashesUrl(), site = siteSettings().name } = {}) {
  const head = post.reason === 'new'
    ? `**${site} — new error cluster** (first report in 7 days)`
    : `**${site} — error burst:** ${post.hourCount} reports in the last hour`;
  const versions = [...(state.versions ?? [])];
  const v = versions.length ? versions.join(', ') : '?';
  const lines = [
    head,
    `\`${String(state.sample?.message ?? '').slice(0, 220)}\``,
    `source ${state.sample?.source || '?'}${state.sample?.component ? ` · ${state.sample.component}` : ''} · route ${(state.routes ?? []).join(', ') || '?'}`,
    `${state.count} report${state.count === 1 ? '' : 's'} this cluster (${post.hourCount} in the last hour) · versions ${v}`,
    `${adminUrl ? `${adminUrl} · ` : ''}\`node scripts/inspect-error-cluster.mjs "<substring>"\` for the stacks. Next alert for this cluster in 6 h at the earliest.`,
  ];
  return lines.join('\n').slice(0, DISCORD_LIMIT);
}
