/**
 * Admin routes — site-owner-only ops data for the /admin Overview tab.
 *
 * Auth: the global authMiddleware verifies the Firebase ID token; these
 * routes additionally require the caller to be the site owner or one of the
 * site admins named in Firestore meta/site (ownerUid, adminUids) — the same
 * document firestore.rules and the client read. GET dashboards that opt in
 * also admit the read-only QA viewers (qaViewerUids).
 *
 * Two endpoints:
 *   GET /api/admin/overview          — Firestore aggregates (works today)
 *   GET /api/admin/ga?propertyId=N   — GA4 Data API mirror of the GA
 *     dashboard (active users / pages / events / engagement). Uses ADC —
 *     on Cloud Run that's the runtime service account, which must be
 *     granted Viewer on the GA property. Until then it returns 403 with
 *     the service-account email so the UI can show what to grant.
 */
import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import admin from 'firebase-admin';
import { isFirebaseEnabled } from '../firebase.js';
import { requestCountFilter } from '../util/requestCountFilter.js';
import { costEstimate, fixedCosts } from '../util/usageCosts.js';

/** meta/site as this server reads it. Written only with the Admin SDK (scripts/set-site-identity.mjs). */
interface SiteIdentity {
  ownerUid: string | null;
  adminUids: string[];
  qaViewerUids: string[];
}
const NOBODY: SiteIdentity = { ownerUid: null, adminUids: [], qaViewerUids: [] };
const SITE_IDENTITY_TTL_MS = 60_000;
let siteIdentityCache: { at: number; value: SiteIdentity } | null = null;

function uidList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
}

/** Read meta/site, cached for about a minute. Fails closed: no document, an unreadable one, or no Firebase at all
 *  means nobody is admitted (and an error is not cached, so the next request reads again). */
async function siteIdentity(): Promise<SiteIdentity> {
  const now = Date.now();
  if (siteIdentityCache && now - siteIdentityCache.at < SITE_IDENTITY_TTL_MS) return siteIdentityCache.value;
  if (!isFirebaseEnabled()) return NOBODY;
  try {
    const snap = await admin.firestore().collection('meta').doc('site').get();
    const d = (snap.exists ? snap.data() : null) ?? {};
    const value: SiteIdentity = {
      ownerUid: typeof d.ownerUid === 'string' && d.ownerUid ? d.ownerUid : null,
      adminUids: uidList(d.adminUids),
      qaViewerUids: uidList(d.qaViewerUids),
    };
    siteIdentityCache = { at: now, value };
    return value;
  } catch {
    return NOBODY;
  }
}

/** Admit the site owner and the site admins; a route that passes allowViewer also admits the read-only QA viewers
 *  (the tester account, so the admin page itself can be QA'd — the maintainer 2026-08-28). Mutating endpoints stay closed
 *  to viewers by default. */
async function requireAdmin(request: FastifyRequest, reply: FastifyReply, opts?: { allowViewer?: boolean }): Promise<boolean> {
  const uid = request.user?.firebaseUid;
  const site = uid ? await siteIdentity() : NOBODY;
  const allowed = !!uid && (
    uid === site.ownerUid
    || site.adminUids.includes(uid)
    || (opts?.allowViewer === true && site.qaViewerUids.includes(uid))
  );
  if (!allowed) {
    reply.code(403).send({ error: 'Admin only' });
    return false;
  }
  return true;
}

/** Runtime service-account email (Cloud Run metadata server) — shown in the
 *  UI so granting GA access is copy-paste. Null outside GCP. */
async function runtimeServiceAccount(): Promise<string | null> {
  try {
    const res = await fetch(
      'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/email',
      { headers: { 'Metadata-Flavor': 'Google' }, signal: AbortSignal.timeout(1500) },
    );
    return res.ok ? (await res.text()).trim() : null;
  } catch {
    return null;
  }
}

export async function adminRoutes(app: FastifyInstance) {
  app.get('/api/admin/overview', async (request, reply) => {
    if (!(await requireAdmin(request, reply, { allowViewer: true }))) return;
    if (!isFirebaseEnabled()) return reply.code(503).send({ error: 'Firebase not configured' });
    const db = admin.firestore();
    const now = Date.now();
    const d1 = new Date(now - 1 * 24 * 3600 * 1000);
    const d7 = new Date(now - 7 * 24 * 3600 * 1000);
    const d30 = new Date(now - 30 * 24 * 3600 * 1000);

    // Each section independent — a failure reports null, not a 500.
    const out: Record<string, unknown> = {};

    try {
      const snap = await db.collection('characters')
        .where('updatedAt', '>=', d30).select('ownerUid', 'updatedAt').get();
      const rows = snap.docs.map(d => ({
        uid: (d.data() as { ownerUid?: string }).ownerUid ?? null,
        t: (d.data() as { updatedAt?: { toDate(): Date } }).updatedAt?.toDate?.() ?? null,
      }));
      const bucket = (since: Date) => {
        const inWin = rows.filter(r => r.t && r.t >= since);
        return { saves: inWin.length, users: new Set(inWin.map(r => r.uid).filter(Boolean)).size };
      };
      out.characters = { d1: bucket(d1), d7: bucket(d7), d30: bucket(d30) };
    } catch { out.characters = null; }

    try {
      // The public tracker is the `issues` collection; `bug_reports` is the
      // legacy in-app form and read 0 the week thirteen tickets were filed.
      const [b7, b30] = await Promise.all([
        db.collection('issues').where('createdAt', '>=', d7).count().get(),
        db.collection('issues').where('createdAt', '>=', d30).count().get(),
      ]);
      out.bugReports = { d7: b7.data().count, d30: b30.data().count };
    } catch { out.bugReports = null; }

    try {
      const issues = await db.collection('issues').select('status').get();
      const open = issues.docs.filter(d =>
        !['resolved', 'closed'].includes((d.data() as { status?: string }).status ?? '')).length;
      out.tracker = { open, total: issues.size };
    } catch { out.tracker = null; }

    try {
      const errs = await db.collection('error_reports')
        .where('timestamp', '>=', d7).select('url', 'stack').get();
      let dev = 0;
      for (const d of errs.docs) {
        const data = d.data() as { url?: string; stack?: string };
        if (/localhost|127\.0\.0\.1|@vite/.test(`${data.url ?? ''} ${data.stack ?? ''}`)) dev++;
      }
      out.errors = { d7: errs.size - dev, d7Dev: dev };
    } catch { out.errors = null; }

    return out;
  });

  // ── API usage + cost estimate ─────────────────────────────
  // Measured from Cloud Monitoring (run.googleapis.com/request_count of the
  // service this server runs as, in the project it runs in:
  // util/requestCountFilter.ts) — no in-app counters. Cost model
  // (util/usageCosts.ts): the site's own fixed monthly lines, which are a
  // setting (USAGE_FIXED_COSTS) and never a figure written here, plus the
  // request cost beyond the free allowance at Cloud Run's published price.
  // The billing console is the source of truth.

  app.get<{ Querystring: { days?: string } }>('/api/admin/usage', async (request, reply) => {
    if (!(await requireAdmin(request, reply, { allowViewer: true }))) return;
    const filter = requestCountFilter(process.env);
    if (!filter) {
      // The page shows `error` as its one line, so it says the reason itself.
      return reply.code(501).send({ error: 'Request counts come from Cloud Run, and this server is not running there' });
    }
    try {
      const { GoogleAuth } = await import('google-auth-library');
      const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/monitoring.read'] });
      const client = await auth.getClient();
      const projectId = await auth.getProjectId();

      // Window follows the Overview's range selector. Cloud Monitoring keeps
      // 24 months of metric data, so 730 covers "all time" for this site.
      const windowDays = Math.min(730, Math.max(1, parseInt(String(request.query.days ?? '30'), 10) || 30));
      // Always fetch ≥30 days so the d7/d30 totals are real — with a 1-day
      // window they all collapsed to the same single-day number ("24h: X ·
      // 7d: X · 30d: X"). The chart still gets only the requested span.
      const fetchDays = Math.max(30, windowDays);
      const end = new Date();
      const start = new Date(end.getTime() - fetchDays * 24 * 3600 * 1000);
      const params = new URLSearchParams({
        filter,
        'interval.startTime': start.toISOString(),
        'interval.endTime': end.toISOString(),
        'aggregation.alignmentPeriod': '86400s',
        'aggregation.perSeriesAligner': 'ALIGN_SUM',
        'aggregation.crossSeriesReducer': 'REDUCE_SUM',
      });
      const res = await client.request<{
        timeSeries?: Array<{ points?: Array<{ interval: { endTime: string }; value: { int64Value?: string; doubleValue?: number } }> }>;
      }>({ url: `https://monitoring.googleapis.com/v3/projects/${projectId}/timeSeries?${params}` });

      const points = (res.data.timeSeries?.[0]?.points ?? [])
        .map(p => ({
          day: p.interval.endTime.slice(0, 10),
          count: Number(p.value.int64Value ?? p.value.doubleValue ?? 0),
        }))
        .sort((a, b) => a.day.localeCompare(b.day));

      // Chart span = what the selector asked for; totals use the full fetch.
      const daily = points.slice(-windowDays);
      const windowTotal = daily.reduce((s, p) => s + p.count, 0);
      const total30 = points.slice(-30).reduce((s, p) => s + p.count, 0);
      const total7 = points.slice(-7).reduce((s, p) => s + p.count, 0);
      const total1 = points.slice(-1).reduce((s, p) => s + p.count, 0);
      // Project the recent run-rate to a month for the marginal-cost line
      // (last 7 days, or whatever the window has when it's shorter).
      const runRateDays = Math.min(7, Math.max(1, points.length));
      const projectedMonthly = Math.round((points.slice(-runRateDays).reduce((s, p) => s + p.count, 0) / runRateDays) * 30);

      return {
        days: windowDays,
        requests: { d1: total1, d7: total7, d30: total30, window: windowTotal, projectedMonthly },
        daily,
        cost: costEstimate(projectedMonthly, fixedCosts(process.env)),
      };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      request.log.error({ err: msg }, 'Monitoring query failed');
      return reply.code(502).send({ error: 'Usage query failed', detail: msg.slice(0, 200) });
    }
  });

  app.get<{ Querystring: { propertyId?: string; days?: string } }>('/api/admin/ga', async (request, reply) => {
    if (!(await requireAdmin(request, reply, { allowViewer: true }))) return;
    const propertyId = String(request.query.propertyId ?? '').trim();
    if (!/^\d{5,15}$/.test(propertyId)) {
      return reply.code(400).send({ error: 'propertyId (numeric GA4 property id) required' });
    }
    // Window for the breakdown tables + trend (the users strip stays 1/7/28).
    const days = Math.min(365, Math.max(1, parseInt(String(request.query.days ?? '28'), 10) || 28));
    const range = { startDate: `${days}daysAgo`, endDate: 'today' };

    try {
      // Lazy import: keeps cold starts unaffected for every other route.
      const { BetaAnalyticsDataClient } = await import('@google-analytics/data');
      const client = new BetaAnalyticsDataClient();
      const property = `properties/${propertyId}`;

      const dimReport = (dimension: string, metrics: string[], limit: number, orderMetric?: string) =>
        client.runReport({
          property,
          dateRanges: [range],
          dimensions: [{ name: dimension }],
          metrics: metrics.map(name => ({ name })),
          orderBys: [{ metric: { metricName: orderMetric ?? metrics[0] }, desc: true }],
          limit,
        });

      const [users, pages, events, trend, countries, devices, referrers, realtime, screens] = await Promise.all([
        client.runReport({
          property,
          dateRanges: [
            { startDate: '1daysAgo', endDate: 'today', name: 'd1' },
            { startDate: '7daysAgo', endDate: 'today', name: 'd7' },
            { startDate: '28daysAgo', endDate: 'today', name: 'd28' },
          ],
          metrics: [
            { name: 'activeUsers' }, { name: 'newUsers' },
            { name: 'userEngagementDuration' }, { name: 'sessions' },
          ],
        }),
        dimReport('pagePath', ['screenPageViews', 'activeUsers'], 15),
        dimReport('eventName', ['eventCount', 'activeUsers'], 30),
        // Daily actives for the sparkline — ordered by date ascending.
        client.runReport({
          property,
          dateRanges: [range],
          dimensions: [{ name: 'date' }],
          metrics: [{ name: 'activeUsers' }],
          orderBys: [{ dimension: { dimensionName: 'date' } }],
          limit: 400,
        }),
        dimReport('country', ['activeUsers'], 10),
        dimReport('deviceCategory', ['activeUsers'], 5),
        dimReport('sessionSource', ['sessions', 'activeUsers'], 10),
        client.runRealtimeReport({ property, metrics: [{ name: 'activeUsers' }] })
          .catch(() => null), // realtime is best-effort
        // Actual screen dimensions per device class ("1920x1080 desktop") —
        // GA collects screenResolution automatically, so history is already
        // there; the coarse desktop/mobile split hid it (the maintainer 2026-08-28).
        client.runReport({
          property,
          dateRanges: [range],
          dimensions: [{ name: 'screenResolution' }, { name: 'deviceCategory' }],
          metrics: [{ name: 'activeUsers' }],
          orderBys: [{ metric: { metricName: 'activeUsers' }, desc: true }],
          limit: 25,
        }).catch(() => null), // non-standard dimension combos are best-effort
      ]);

      const byRange: Record<string, { activeUsers: number; newUsers: number; engagementSec: number; sessions: number }> = {};
      for (const row of users[0].rows ?? []) {
        const r = row.dimensionValues?.[0]?.value ?? '';
        byRange[r] = {
          activeUsers: Number(row.metricValues?.[0]?.value ?? 0),
          newUsers: Number(row.metricValues?.[1]?.value ?? 0),
          engagementSec: Number(row.metricValues?.[2]?.value ?? 0),
          sessions: Number(row.metricValues?.[3]?.value ?? 0),
        };
      }
      const dimRows = (res: Awaited<ReturnType<typeof dimReport>> | null, names: string[]) =>
        ((res?.[0].rows ?? []) as Array<{ dimensionValues?: Array<{ value?: string | null }>; metricValues?: Array<{ value?: string | null }> }>)
          .map(r => Object.fromEntries([
            ['key', r.dimensionValues?.[0]?.value ?? ''],
            ...names.map((n, i) => [n, Number(r.metricValues?.[i]?.value ?? 0)]),
          ]));

      return {
        days,
        users: byRange,
        realtimeUsers: realtime ? Number(realtime[0].rows?.[0]?.metricValues?.[0]?.value ?? 0) : null,
        pages: dimRows(pages, ['views', 'users']),
        events: dimRows(events, ['count', 'users']),
        trend: dimRows(trend, ['users']),          // key = YYYYMMDD
        countries: dimRows(countries, ['users']),
        devices: dimRows(devices, ['users']),
        referrers: dimRows(referrers, ['sessions', 'users']),
        // Two-dimension rows (resolution + device class) — mapped by hand,
        // dimRows only reads the first dimension.
        screens: ((screens?.[0].rows ?? []) as Array<{ dimensionValues?: Array<{ value?: string | null }>; metricValues?: Array<{ value?: string | null }> }>)
          .map(r => ({
            key: r.dimensionValues?.[0]?.value ?? '',
            device: r.dimensionValues?.[1]?.value ?? '',
            users: Number(r.metricValues?.[0]?.value ?? 0),
          })),
      };
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      // Distinguish "the Data API is disabled on the project" from "the
      // service account lacks GA property access" — both arrive as
      // PERMISSION_DENIED and the first was masquerading as the second.
      if (/SERVICE_DISABLED|has not been used in project|accessNotConfigured/i.test(msg)) {
        return reply.code(403).send({
          error: 'Analytics Data API disabled',
          grant: 'Enable it: gcloud services enable analyticsdata.googleapis.com (or Console → APIs & Services), then retry.',
        });
      }
      if (/PERMISSION_DENIED|permission/i.test(msg)) {
        const saEmail = await runtimeServiceAccount();
        return reply.code(403).send({
          error: 'GA access not granted yet',
          grant: saEmail
            ? `In GA Admin → Property access management, add ${saEmail} as Viewer. (Grants can take a few minutes to propagate.)`
            : 'Grant the API service account Viewer on the GA property (GA Admin → Property access management).',
          saEmail,
        });
      }
      request.log.error({ err: msg }, 'GA Data API failed');
      return reply.code(502).send({ error: 'GA query failed', detail: msg.slice(0, 200) });
    }
  });
}
