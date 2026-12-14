<script setup lang="ts">
/**
 * Admin: site ops dashboard — owner only.
 * Overview tab mirrors the useful parts of GA (active users, top pages,
 * top events, engagement — via /api/admin/ga) plus our own Firestore
 * numbers (/api/admin/overview). Crashes tab reads error_reports
 * (automatic crash telemetry) with dev-noise filtering and an
 * errors-by-page rollup.
 *
 * The old bug_reports viewer tab was removed 2026-07-23 — the public
 * tracker (/bugs, with comments + resolution flow) replaced it.
 */
import { ref, computed, watch, onUnmounted } from 'vue';
import {
  collection, getDocs, deleteDoc, doc, orderBy, query, limit,
} from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import {
  getDb, listContentReports, setContentReportStatus, watchReportSnapshot, type ContentReportRow,
} from '../firebase.js';
import {
  messageReportView, type MessageReportView, type ReportSnapshotRead, type VerifiedReportSnapshot,
} from '../utils/messagingView.js';
import { useAuthStore } from '../stores/auth.js';
import { useRouter } from 'vue-router';
import AdminSparkline from '../components/admin/AdminSparkline.vue';
import AdminShareCard from '../components/admin/AdminShareCard.vue';
import { confirmDialog } from '../composables/useConfirmDialog.js';
import { useSiteIdentity } from '../composables/useSiteIdentity.js';
import { safeLinkUrl } from '../utils/safeUrl.js';
import { siteAnalyticsProperty } from '../site.js';

const API_BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

const auth = useAuthStore();
const router = useRouter();

interface ErrorReport {
  id: string;
  message: string;
  source: string;
  stack: string | null;
  url: string;
  userAgent: string;
  appVersion?: string;
  timestamp: { toDate(): Date } | null;
  // Environment snapshot (0.8.188+) — older reports lack these.
  errorName?: string | null;
  route?: string | null;
  trail?: string[];
  sessionId?: string;
  viewport?: string;
  screen?: string;
  dpr?: number;
  deviceClass?: string;
  online?: boolean;
  connection?: string | null;
  memMb?: number | null;
}

const loading = ref(true);
const error = ref('');

type TabMode = 'overview' | 'crashes' | 'reports';
// ?tab=crashes opens the Crashes tab (the crash-alert post links straight to it).
const tab = ref<TabMode>((['overview', 'crashes', 'reports'] as const).find(t => t === router.currentRoute.value.query.tab) ?? 'overview');

// ── Overview (GA mirror + site stats) ───────────────────────
interface GaUsers { activeUsers: number; newUsers: number; engagementSec: number; sessions: number }
interface GaStats {
  days: number;
  users: Record<string, GaUsers>;
  realtimeUsers: number | null;
  pages: Array<{ key: string; views: number; users: number }>;
  events: Array<{ key: string; count: number; users: number }>;
  trend: Array<{ key: string; users: number }>;
  countries: Array<{ key: string; users: number }>;
  devices: Array<{ key: string; users: number }>;
  referrers: Array<{ key: string; sessions: number; users: number }>;
  screens?: Array<{ key: string; device: string; users: number }>;
}
interface SiteStats {
  characters: { d1: { saves: number; users: number }; d7: { saves: number; users: number }; d30: { saves: number; users: number } } | null;
  bugReports: { d7: number; d30: number } | null;
  tracker: { open: number; total: number } | null;
  errors: { d7: number; d7Dev: number } | null;
}

interface UsageStats {
  days?: number;
  requests: { d1: number; d7: number; d30: number; window?: number; projectedMonthly: number };
  daily: Array<{ day: string; count: number }>;
  cost: {
    fixed: Array<{ label: string; monthly: number }>;
    freeRequestsPerMonth: number;
    perMillionRequests: number;
    marginalMonthly: number;
    estimatedMonthly: number;
    note: string;
  };
}

const usageStats = ref<UsageStats | null>(null);
const usageError = ref('');

/** Daily API requests as labeled points for the hoverable sparkline. */
const usageSeries = computed(() =>
  (usageStats.value?.daily ?? []).map(p => ({ label: shortDay(p.day), value: p.count })));
const usageMax = computed(() =>
  Math.max(...(usageStats.value?.daily ?? []).map(p => p.count), 0));

const siteStats = ref<SiteStats | null>(null);
const gaStats = ref<GaStats | null>(null);
/** Discord-safe stats card modal (aggregate numbers only, PNG export). */
const showShareCard = ref(false);
const gaGrantMsg = ref('');   // 403 → instructions incl. SA email
const gaError = ref('');
const overviewLoaded = ref(false);
// The property this browser last used, else the site's own (VITE_SITE_GA_PROPERTY), else none: the page then asks.
// No property is written here, so a copy of the site never asks for another site's numbers.
const gaPropertyId = ref(localStorage.getItem('h4e-ga-property') || siteAnalyticsProperty());
/** The property the last load asked for ('' = none was entered, so nothing was asked). */
const gaPropertyAsked = ref('');
/** Window for the breakdown tables, trend AND the usage card (users strip
 *  stays 1/7/28). GA caps at 365d; usage (Cloud Monitoring) goes to 730d,
 *  which is effectively all-time for this site. */
const gaDays = ref(Number(localStorage.getItem('h4e-ga-days')) || 28);
const GA_WINDOWS = [
  { label: '24h', days: 1 },
  { label: '7d', days: 7 },
  { label: '28d', days: 28 },
  { label: '90d', days: 90 },
  { label: 'All', days: 365 },
];
const usageDays = computed(() => (gaDays.value >= 365 ? 730 : gaDays.value));
const windowLabel = computed(() =>
  GA_WINDOWS.find(w => w.days === gaDays.value)?.label ?? `${gaDays.value}d`);

function setGaDays(d: number) {
  gaDays.value = d;
  try { localStorage.setItem('h4e-ga-days', String(d)); } catch { /* fine */ }
  void loadOverview();
}

/** GA "date" dimension is YYYYMMDD; usage days are YYYY-MM-DD. → "Jul 22" */
function shortDay(key: string): string {
  const m = key.replace(/-/g, '').match(/^(\d{4})(\d{2})(\d{2})$/);
  if (!m) return key;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]))
    .toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** Daily-actives trend as labeled points for the hoverable sparkline. */
const trendSeries = computed(() =>
  (gaStats.value?.trend ?? []).map(p => ({ label: shortDay(p.key), value: p.users })));
const trendMax = computed(() =>
  Math.max(...(gaStats.value?.trend ?? []).map(p => p.users), 0));

async function fetchAdmin<T>(path: string): Promise<T> {
  const user = getAuth().currentUser;
  if (!user) throw new Error('Not signed in');
  const token = await user.getIdToken();
  const url = API_BASE ? `${API_BASE}${path}` : path;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw Object.assign(new Error(body.error || `HTTP ${res.status}`), { status: res.status, body });
  }
  return res.json() as Promise<T>;
}

async function loadOverview() {
  loading.value = true;
  error.value = '';
  gaPropertyId.value = gaPropertyId.value.trim();
  gaPropertyAsked.value = gaPropertyId.value;
  // A new load starts clean: a message from an earlier property must not sit beside this one's answer.
  gaGrantMsg.value = '';
  gaError.value = '';
  try { localStorage.setItem('h4e-ga-property', gaPropertyId.value); } catch { /* fine */ }
  const site = fetchAdmin<SiteStats>('/api/admin/overview')
    .then(s => { siteStats.value = s; })
    .catch(e => { error.value = e.message; });
  const usage = fetchAdmin<UsageStats>(`/api/admin/usage?days=${usageDays.value}`)
    .then(u => { usageStats.value = u; usageError.value = ''; })
    .catch(e => { usageError.value = e.message; });
  const ga = gaPropertyId.value
    ? fetchAdmin<GaStats>(`/api/admin/ga?propertyId=${encodeURIComponent(gaPropertyId.value)}&days=${gaDays.value}`)
      .then(g => { gaStats.value = g; gaGrantMsg.value = ''; gaError.value = ''; })
      .catch(e => {
        if (e.status === 403 && e.body?.grant) gaGrantMsg.value = e.body.grant;
        else gaError.value = e.message;
      })
    : Promise.resolve();
  await Promise.all([site, ga, usage]);
  overviewLoaded.value = true;
  loading.value = false;
}

function fmtEngagement(g: GaUsers | undefined): string {
  if (!g || !g.activeUsers) return '—';
  const sec = Math.round(g.engagementSec / g.activeUsers);
  return `${Math.floor(sec / 60)}m ${sec % 60}s`;
}

// ── Crash telemetry (error_reports) ─────────────────────────
const errors = ref<ErrorReport[]>([]);
const errorsLoaded = ref(false);
const errorsLoading = ref(false);
const expandedGroup = ref<string | null>(null);

// The site owner and the read-only QA viewers are meta/site's ownerUid and qaViewerUids (useSiteIdentity) — the
// same document firestore.rules and the API's admin routes read. A viewer sees everything and mutates nothing;
// the server and the rules enforce that split, the page just hides the buttons that would be refused.
const { isSiteOwner: isOwner, isQaViewer: isViewer, loaded: siteLoaded } = useSiteIdentity();
const canView = computed(() => isOwner.value || isViewer.value);

watch(
  [canView, () => auth.isAuthReady],
  ([view, ready]) => {
    if (view) {
      loadOverview();
      if (tab.value === 'crashes' && !errorsLoaded.value) loadErrors();
    } else if (ready) {
      loading.value = false; // auth done, not owner/viewer → access denied
    }
  },
  { immediate: true },
);

// ── Content reports queue (Wave 3 rails) ────────────────────
const contentReports = ref<ContentReportRow[]>([]);
const reportsLoading = ref(false);
const newReportCount = computed(() => contentReports.value.filter(r => r.status === 'new').length);

// A reported campaign message carries no content in the report itself: a Cloud Function checks the message
// against the conversation and writes the copy to reports/{id}/private/snapshot, which only the site owner can
// read. The owner watches it live ("Checking…" until the function writes it); the read-only QA viewer never asks.
const reportSnapshots = ref<Record<string, ReportSnapshotRead>>({});
const snapshotUnsubs = new Map<string, () => void>();

function stopReportSnapshots(): void {
  for (const u of snapshotUnsubs.values()) u();
  snapshotUnsubs.clear();
}

function watchMessageReportSnapshots(): void {
  stopReportSnapshots();
  reportSnapshots.value = {};
  if (!isOwner.value) return;
  for (const r of contentReports.value) {
    if (r.targetType !== 'message') continue;
    const id = r.id;
    reportSnapshots.value = { ...reportSnapshots.value, [id]: { status: 'loading' } };
    snapshotUnsubs.set(id, watchReportSnapshot(
      id,
      (data) => {
        reportSnapshots.value = {
          ...reportSnapshots.value,
          [id]: data ? { status: 'ok', data: data as VerifiedReportSnapshot } : { status: 'missing' },
        };
      },
      (e) => {
        reportSnapshots.value = {
          ...reportSnapshots.value,
          [id]: e.code === 'permission-denied' ? { status: 'denied' } : { status: 'failed', message: e.message },
        };
      },
    ));
  }
}
onUnmounted(stopReportSnapshots);
// the profile can land after the queue: start (or stop) the owner's reads when it does
watch(isOwner, () => { if (contentReports.value.length) watchMessageReportSnapshots(); });

/** What a message report shows: the verified copy (owner), "Checking…", an error, or "owner only". */
function messageView(r: ContentReportRow): MessageReportView {
  return messageReportView(isOwner.value, reportSnapshots.value[r.id]);
}

function fmtMs(ms: number | null): string {
  return ms == null ? '' : new Date(ms).toLocaleString();
}

async function loadReports(): Promise<void> {
  reportsLoading.value = true;
  try {
    contentReports.value = await listContentReports();
    watchMessageReportSnapshots();
  } catch (e) {
    console.error('reports load failed:', e);
  } finally {
    reportsLoading.value = false;
  }
}

async function reviewReport(r: ContentReportRow, status: 'resolved' | 'dismissed'): Promise<void> {
  await setContentReportStatus(r.id, status);
  r.status = status;
}

function reportDate(r: ContentReportRow): string {
  const ts = r.createdAt as { toDate?: () => Date } | null;
  return ts?.toDate?.()?.toLocaleString() ?? '';
}

function reportTargetLink(r: ContentReportRow): string | null {
  // A reported campaign message has no page an admin can open (nobody outside a conversation can read it):
  // the owner-only copy the function checked against the conversation (below) is all there is.
  if (r.targetType === 'message') return null;
  // The reporter wrote this address: only a web link or a path on this site becomes a link.
  const given = safeLinkUrl(r.contentUrl);
  if (given) return given;
  if (r.targetType === 'character') return `/c/${r.targetId}`;
  if (r.targetType === 'pack') return `/homebrew/${r.targetId}`;
  if (r.targetType === 'user') return `/u/${r.targetId}`;
  if (r.targetType === 'campaign') return `/play/${r.targetId}`;
  // lfg targetId is a uid — no public page keyed by uid; the report's
  // targetName carries the username for lookup.
  return null;
}

watch(tab, (t) => {
  if (t === 'reports' && contentReports.value.length === 0) void loadReports();
  if (t === 'crashes' && !errorsLoaded.value) loadErrors();
  if (t === 'overview' && !overviewLoaded.value) loadOverview();
});

async function loadErrors() {
  errorsLoading.value = true;
  try {
    const q = query(
      collection(getDb(), 'error_reports'),
      orderBy('timestamp', 'desc'),
      limit(500),
    );
    const snap = await getDocs(q);
    errors.value = snap.docs.map(d => ({ id: d.id, ...d.data() } as ErrorReport));
    errorsLoaded.value = true;
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    errorsLoading.value = false;
  }
}

interface CrashGroup {
  message: string;
  count: number;
  lastSeen: Date | null;
  sources: string[];
  paths: string[];
  versions: string[];
  latest: ErrorReport;
  ids: string[];
}

/** Cluster signature: strip urls/long ids/numbers so "chunk X1.js failed"
 *  and "chunk X2.js failed" merge (same normalization as
 *  scripts/triage-error-reports.mjs). */
function crashSignature(message: string | undefined, source: string | undefined): string {
  const norm = String(message ?? '')
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/[A-Za-z0-9_-]{16,}/g, '<id>')
    .replace(/\d+/g, '<n>')
    .slice(0, 160);
  return `${String(source ?? '').split(':')[0]} | ${norm}`;
}

/** Dev-session noise (localhost / Vite HMR) drowns real prod signal. */
function isDevReport(e: ErrorReport): boolean {
  return /localhost|127\.0\.0\.1|@vite/.test(`${e.url ?? ''} ${e.stack ?? ''}`);
}

const hideDevErrors = ref(true);
const visibleErrors = computed(() =>
  hideDevErrors.value ? errors.value.filter(e => !isDevReport(e)) : errors.value);
const devErrorCount = computed(() => errors.value.filter(isDevReport).length);

const crashGroups = computed((): CrashGroup[] => {
  const byMsg = new Map<string, CrashGroup>();
  for (const e of visibleErrors.value) {
    const key = crashSignature(e.message, e.source);
    let g = byMsg.get(key);
    if (!g) {
      g = { message: e.message || '(no message)', count: 0, lastSeen: null, sources: [], paths: [], versions: [], latest: e, ids: [] };
      byMsg.set(key, g);
    }
    g.count++;
    g.ids.push(e.id);
    const t = e.timestamp?.toDate?.() ?? null;
    if (t && (!g.lastSeen || t > g.lastSeen)) { g.lastSeen = t; g.latest = e; g.message = e.message || '(no message)'; }
    if (e.source && !g.sources.includes(e.source)) g.sources.push(e.source);
    const p = shortUrl(e.url);
    if (p && !g.paths.includes(p)) g.paths.push(p);
    const v = e.appVersion || '?';
    if (!g.versions.includes(v)) g.versions.push(v);
  }
  return [...byMsg.values()].sort((a, b) => b.count - a.count);
});

/** "Pages with error counts" — errors rolled up by route (first two path
 *  segments), latest version seen, and the dominant message. */
const errorsByPage = computed(() => {
  const byRoute = new Map<string, { route: string; count: number; lastSeen: Date | null; versions: Set<string>; msgs: Map<string, number> }>();
  // Rolling 14-day window. Unbounded, an old burst dominates the counts
  // while the version column shows the NEWEST version that ever touched
  // the route — the "/compendium ×25 on the current release" illusion.
  const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
  for (const e of visibleErrors.value) {
    const ts = e.timestamp?.toDate?.() ?? null;
    if (ts && ts.getTime() < cutoff) continue;
    let route = '/';
    try { route = new URL(e.url ?? '').pathname.split('/').slice(0, 3).join('/') || '/'; } catch { /* bad url */ }
    let r = byRoute.get(route);
    if (!r) { r = { route, count: 0, lastSeen: null, versions: new Set(), msgs: new Map() }; byRoute.set(route, r); }
    r.count++;
    const t = e.timestamp?.toDate?.() ?? null;
    if (t && (!r.lastSeen || t > r.lastSeen)) r.lastSeen = t;
    if (e.appVersion) r.versions.add(e.appVersion);
    const sig = crashSignature(e.message, e.source);
    r.msgs.set(sig, (r.msgs.get(sig) ?? 0) + 1);
  }
  return [...byRoute.values()]
    .map(r => ({
      route: r.route, count: r.count, lastSeen: r.lastSeen,
      latestVersion: [...r.versions].sort().pop() ?? '—',
      topMessage: [...r.msgs.entries()].sort((a, b) => b[1] - a[1])[0]?.[0]?.split(' | ')[1] ?? '',
    }))
    .sort((a, b) => b.count - a.count);
});

async function deleteCrashGroup(g: CrashGroup) {
  if (!(await confirmDialog({ title: `Delete ${g.count} occurrences?`, message: `All occurrences of "${g.message.slice(0, 60)}" are removed.`, confirmLabel: 'Delete' }))) return;
  const db = getDb();
  for (const id of g.ids) {
    await deleteDoc(doc(db, 'error_reports', id));
  }
  errors.value = errors.value.filter(e => !g.ids.includes(e.id));
}

function shortUrl(url: string): string {
  try { return new URL(url).pathname || '/'; } catch { return url; }
}

function shortAgent(ua: string): string {
  if (!ua) return '—';
  const m = ua.match(/\(([^)]+)\)/);
  return m ? m[1].split(';')[0].trim() : ua.slice(0, 40);
}
</script>

<template>
  <div class="admin-page">
    <div v-if="!canView && auth.isAuthReady && siteLoaded && !loading" class="access-denied">
      Access denied.
      <button class="btn" @click="router.push('/')">Go Home</button>
    </div>

    <template v-else>
      <div class="admin-header">
        <h1>Site Admin <span v-if="isViewer" class="qa-badge">QA read-only</span></h1>
        <div class="tab-group">
          <button class="tab-btn" :class="{ active: tab === 'overview' }" @click="tab = 'overview'">Overview</button>
          <button class="tab-btn" :class="{ active: tab === 'crashes' }" @click="tab = 'crashes'">Crashes</button>
          <button class="tab-btn" :class="{ active: tab === 'reports' }" @click="tab = 'reports'">
            Reports<span v-if="newReportCount > 0" class="tab-badge">{{ newReportCount }}</span>
          </button>
        </div>
        <button
          v-if="tab === 'overview' && gaStats"
          class="btn btn--secondary"
          title="Export a shareable stats image (aggregate numbers only — no paths, referrers, costs, or errors)"
          @click="showShareCard = true"
        >Share card</button>
        <button class="btn btn--secondary" @click="tab === 'overview' ? loadOverview() : loadErrors()">Refresh</button>
      </div>

      <AdminShareCard
        v-if="showShareCard && gaStats"
        :ga="gaStats"
        :site="siteStats"
        :usage="usageStats"
        :referrers="gaStats.referrers"
        @close="showShareCard = false"
      />

      <!-- ── Overview tab ── -->
      <template v-if="tab === 'overview'">
        <div v-if="loading" class="state-msg"><UiLoading /></div>
        <template v-else>
          <div v-if="error" class="state-msg state-msg--error">{{ error }}</div>

          <!-- GA users strip -->
          <div v-if="gaStats" class="ov-cards">
            <div class="ov-card ov-card--live" v-if="gaStats.realtimeUsers !== null">
              <span class="ov-card-label">Right now</span>
              <span class="ov-card-big">{{ gaStats.realtimeUsers }}</span>
              <span class="ov-card-sub">active in the last 30 min</span>
            </div>
            <div class="ov-card" v-for="(label, range) in { d1: 'Today', d7: '7 days', d28: '28 days' }" :key="range">
              <span class="ov-card-label">{{ label }}</span>
              <span class="ov-card-big">{{ gaStats.users[range]?.activeUsers ?? '—' }}</span>
              <span class="ov-card-sub">active users · {{ gaStats.users[range]?.newUsers ?? 0 }} new</span>
              <span class="ov-card-sub">{{ fmtEngagement(gaStats.users[range]) }} avg engagement</span>
            </div>
          </div>

          <!-- Trend + window selector -->
          <div v-if="gaStats" class="ov-trend">
            <div class="ov-trend-head">
              <h3 class="ov-table-title ov-trend-title">Daily active users ({{ gaStats.days }}d, peak {{ trendMax }})</h3>
              <div class="ov-window-group">
                <button
                  v-for="w in GA_WINDOWS" :key="w.days"
                  class="ov-window-btn" :class="{ active: gaDays === w.days }"
                  @click="setGaDays(w.days)"
                >{{ w.label }}</button>
              </div>
            </div>
            <AdminSparkline v-if="trendSeries.length >= 2" :points="trendSeries" />
            <div v-else class="ov-card-sub" style="padding: 8px 12px;">Not enough data yet for a trend.</div>
          </div>

          <!-- No visitor numbers: no property entered yet, access not granted yet, or the query failed. The property
               is entered or corrected here in every one of those cases, so a wrong one can always be replaced. -->
          <div v-else class="ov-grant">
            <template v-if="gaError"><b>Google Analytics:</b> {{ gaError }}</template>
            <template v-else>
              <b>Google Analytics not connected yet.</b>
              {{ gaGrantMsg || 'Optional: enter the numeric ID of your GA4 property (in Google Analytics: Admin, then Property details) to show visitor numbers here.' }}
            </template>
            <div class="ov-grant-row">
              <label>Property ID: <input v-model="gaPropertyId" class="ov-input" inputmode="numeric" @keyup.enter="loadOverview" /></label>
              <button class="btn btn--secondary" @click="loadOverview">{{ gaPropertyAsked ? 'Retry' : 'Connect' }}</button>
            </div>
          </div>

          <!-- Site stats (our data) -->
          <div v-if="siteStats" class="ov-cards">
            <div class="ov-card">
              <span class="ov-card-label">Characters (7d)</span>
              <span class="ov-card-big">{{ siteStats.characters?.d7.saves ?? '—' }}</span>
              <span class="ov-card-sub">saves · {{ siteStats.characters?.d7.users ?? 0 }} users</span>
              <span class="ov-card-sub">30d: {{ siteStats.characters?.d30.saves ?? 0 }} by {{ siteStats.characters?.d30.users ?? 0 }}</span>
            </div>
            <div class="ov-card">
              <span class="ov-card-label">Errors (7d, prod)</span>
              <span class="ov-card-big">{{ siteStats.errors?.d7 ?? '—' }}</span>
              <span class="ov-card-sub">{{ siteStats.errors?.d7Dev ?? 0 }} dev-session skipped</span>
              <span class="ov-card-sub"><a href="#" @click.prevent="tab = 'crashes'">→ Crashes tab</a></span>
            </div>
            <div class="ov-card">
              <span class="ov-card-label">Feedback</span>
              <span class="ov-card-big">{{ siteStats.tracker?.open ?? '—' }}</span>
              <span class="ov-card-sub">open tracker issues ({{ siteStats.tracker?.total ?? 0 }} total)</span>
              <span class="ov-card-sub">{{ siteStats.bugReports?.d7 ?? 0 }} bug reports this week</span>
            </div>
          </div>

          <!-- API usage & cost -->
          <div v-if="usageStats" class="ov-cards">
            <div class="ov-card">
              <span class="ov-card-label">API requests ({{ windowLabel }})</span>
              <span class="ov-card-big">{{ (usageStats.requests.window ?? usageStats.requests.d1).toLocaleString() }}</span>
              <span class="ov-card-sub">24h: {{ usageStats.requests.d1.toLocaleString() }} · 7d: {{ usageStats.requests.d7.toLocaleString() }} · 30d: {{ usageStats.requests.d30.toLocaleString() }}</span>
              <span class="ov-card-sub">~{{ usageStats.requests.projectedMonthly.toLocaleString() }}/mo at current pace</span>
            </div>
            <div class="ov-card">
              <span class="ov-card-label">Est. monthly cost</span>
              <span class="ov-card-big">${{ usageStats.cost.estimatedMonthly.toFixed(2) }}</span>
              <span class="ov-card-sub" v-for="f in usageStats.cost.fixed" :key="f.label">
                {{ f.label }}: ${{ f.monthly.toFixed(2) }}
              </span>
              <span class="ov-card-sub">
                Requests: ${{ usageStats.cost.marginalMonthly.toFixed(2) }}
                ({{ Math.round(usageStats.requests.projectedMonthly / usageStats.cost.freeRequestsPerMonth * 100) }}% of the {{ (usageStats.cost.freeRequestsPerMonth / 1e6) }}M free tier)
              </span>
            </div>
            <div class="ov-card ov-card--spark">
              <span class="ov-card-label">API requests / day ({{ usageStats.days ?? 30 }}d, peak {{ usageMax.toLocaleString() }})</span>
              <AdminSparkline v-if="usageSeries.length >= 2" :points="usageSeries" color="var(--accent-green, #5bbd72)" small />
              <span class="ov-card-sub">{{ usageStats.cost.note }}</span>
            </div>
          </div>
          <div v-else-if="usageError" class="state-msg state-msg--error">Usage: {{ usageError }}</div>

          <!-- GA tables -->
          <div v-if="gaStats" class="ov-tables">
            <div class="ov-table-wrap">
              <h3 class="ov-table-title">Top pages ({{ gaStats.days }}d)</h3>
              <table class="page-errors-table">
                <thead><tr><th>Page</th><th>Views</th><th>Users</th></tr></thead>
                <tbody>
                  <tr v-for="p in gaStats.pages" :key="p.key">
                    <td class="pe-route">{{ p.key }}</td>
                    <td>{{ p.views }}</td>
                    <td>{{ p.users }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="ov-table-wrap">
              <h3 class="ov-table-title">Top events ({{ gaStats.days }}d)</h3>
              <table class="page-errors-table">
                <thead><tr><th>Event</th><th>Count</th><th>Users</th></tr></thead>
                <tbody>
                  <tr v-for="ev in gaStats.events" :key="ev.key">
                    <td class="pe-route">{{ ev.key }}</td>
                    <td>{{ ev.count }}</td>
                    <td>{{ ev.users }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="ov-table-wrap">
              <h3 class="ov-table-title">Countries ({{ gaStats.days }}d)</h3>
              <table class="page-errors-table">
                <thead><tr><th>Country</th><th>Users</th></tr></thead>
                <tbody>
                  <tr v-for="c in gaStats.countries" :key="c.key">
                    <td>{{ c.key }}</td>
                    <td>{{ c.users }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <div class="ov-table-wrap">
              <h3 class="ov-table-title">Devices ({{ gaStats.days }}d)</h3>
              <table class="page-errors-table">
                <thead><tr><th>Device</th><th>Users</th></tr></thead>
                <tbody>
                  <tr v-for="d in gaStats.devices" :key="d.key">
                    <td>{{ d.key }}</td>
                    <td>{{ d.users }}</td>
                  </tr>
                </tbody>
              </table>
              <template v-if="gaStats.screens?.length">
                <h3 class="ov-table-title">Screens ({{ gaStats.days }}d)</h3>
                <table class="page-errors-table">
                  <thead><tr><th>Resolution</th><th>Device</th><th>Users</th></tr></thead>
                  <tbody>
                    <tr v-for="s in gaStats.screens" :key="s.key + s.device">
                      <td>{{ s.key }}</td>
                      <td>{{ s.device }}</td>
                      <td>{{ s.users }}</td>
                    </tr>
                  </tbody>
                </table>
              </template>
              <h3 class="ov-table-title">Referrers ({{ gaStats.days }}d)</h3>
              <table class="page-errors-table">
                <thead><tr><th>Source</th><th>Sessions</th><th>Users</th></tr></thead>
                <tbody>
                  <tr v-for="r in gaStats.referrers" :key="r.key">
                    <td>{{ r.key }}</td>
                    <td>{{ r.sessions }}</td>
                    <td>{{ r.users }}</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
        </template>
      </template>

      <!-- ── Crashes tab ── -->
      <template v-else-if="tab === 'reports'">
        <div v-if="reportsLoading" class="loading">Loading reports…</div>
        <div v-else-if="contentReports.length === 0" class="loading">No content reports. Quiet is good.</div>
        <div v-else class="report-queue">
          <div
            v-for="r in contentReports" :key="r.id"
            class="report-row" :class="{ 'report-row--done': r.status !== 'new' }"
          >
            <div class="report-row-head">
              <span class="report-reason">{{ r.reason }}</span>
              <span class="report-target">{{ r.targetType }}: {{ r.targetId }}</span>
              <span class="report-status" :class="`report-status--${r.status}`">{{ r.status }}</span>
            </div>
            <p v-if="r.description" class="report-desc">{{ r.description }}</p>
            <!-- Campaign messaging: the reported message as a Cloud Function copied it from the conversation
                 (reports/{id}/private/snapshot, site owner only; text only, never HTML) -->
            <div v-if="r.targetType === 'message'" class="report-msg">
              <template v-for="v in [messageView(r)]" :key="v.state">
                <template v-if="v.state === 'verified'">
                  <div class="report-msg-head">
                    <strong>{{ v.senderName || 'Unknown sender' }}</strong>
                    <span class="report-msg-uid">{{ v.senderUid }}</span>
                    <span v-if="v.sentAt != null">· sent {{ fmtMs(v.sentAt) }}</span>
                    <span v-if="v.editedAt != null">· edited {{ fmtMs(v.editedAt) }}</span>
                    <span v-if="v.deleted">· deleted since</span>
                  </div>
                  <p v-if="v.text" class="report-msg-text">{{ v.text }}</p>
                  <p v-else-if="v.deleted" class="report-msg-extra">The sender deleted this message; its text is gone.</p>
                  <p v-if="v.shareTitle" class="report-msg-extra">Shared: {{ v.shareTitle }}</p>
                  <p v-if="v.roll" class="report-msg-extra">Roll: {{ v.roll }}</p>
                  <p v-if="v.attachmentNames.length" class="report-msg-extra">Attachments: {{ v.attachmentNames.join(', ') }}</p>
                  <p class="report-msg-extra report-msg-check">{{ v.note }}{{ v.verifiedAt != null ? ` · ${fmtMs(v.verifiedAt)}` : '' }}</p>
                </template>
                <p v-else-if="v.state === 'checking'" class="report-msg-extra">{{ v.text }}</p>
                <p v-else-if="v.state === 'error'" class="report-msg-extra report-msg-err">{{ v.text }}</p>
                <p v-else class="report-msg-extra">{{ v.text }}</p>
              </template>
              <p class="report-msg-extra">Conversation: {{ r.parentId }}</p>
            </div>
            <div class="report-meta">
              by {{ r.reporterUsername || r.reporterUid }} · {{ reportDate(r) }}
              <a v-if="reportTargetLink(r)" :href="reportTargetLink(r)!" target="_blank" rel="noopener">open target <UiGlyph name="arrow-up-right" /></a>
            </div>
            <div v-if="r.status === 'new' && isOwner" class="report-actions">
              <button class="btn btn--secondary" @click="reviewReport(r, 'resolved')">Resolve</button>
              <button class="btn btn--secondary" @click="reviewReport(r, 'dismissed')">Dismiss</button>
            </div>
          </div>
        </div>
      </template>

      <template v-else-if="tab === 'crashes'">
        <div v-if="errorsLoading" class="state-msg"><UiLoading /></div>
        <div v-else-if="error" class="state-msg state-msg--error">{{ error }}</div>
        <template v-else>
        <div class="crash-toolbar">
          <label class="dev-toggle">
            <input type="checkbox" v-model="hideDevErrors" />
            Hide dev-session noise ({{ devErrorCount }})
          </label>
          <span class="crash-total">{{ visibleErrors.length }} report(s), {{ crashGroups.length }} cluster(s)</span>
        </div>

        <!-- Errors by page -->
        <div v-if="errorsByPage.length" class="page-errors">
          <h3 class="page-errors-title">Errors by page <span class="page-errors-window">(last 14 days)</span></h3>
          <table class="page-errors-table">
            <thead>
              <tr><th>Page</th><th>Errors</th><th>Latest ver.</th><th>Top message</th><th>Last seen</th></tr>
            </thead>
            <tbody>
              <tr v-for="r in errorsByPage" :key="r.route">
                <td class="pe-route">{{ r.route }}</td>
                <td class="pe-count">×{{ r.count }}</td>
                <td>{{ r.latestVersion }}</td>
                <td class="pe-msg" :title="r.topMessage">{{ r.topMessage }}</td>
                <td>{{ r.lastSeen ? r.lastSeen.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—' }}</td>
              </tr>
            </tbody>
          </table>
        </div>

        <div v-if="crashGroups.length === 0" class="state-msg">No crash reports. <UiGlyph name="party-popper" /></div>
        <div v-else class="report-list">
          <div v-for="g in crashGroups" :key="g.message" class="report-card crash-card">
            <div class="report-head">
              <span class="crash-count">×{{ g.count }}</span>
              <span class="report-date">last {{ g.lastSeen ? g.lastSeen.toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : '—' }}</span>
              <span class="report-url">{{ g.paths.slice(0, 3).join(' ') }}</span>
              <span class="crash-version">{{ g.versions.filter(v => v !== '?').slice(-1)[0] || '' }}</span>
              <div class="report-actions">
                <button class="action-btn" title="Toggle stack" @click="expandedGroup = expandedGroup === g.message ? null : g.message">
                  {{ expandedGroup === g.message ? '▾' : '▸' }}
                </button>
                <button v-if="isOwner" class="action-btn action-btn--danger" title="Delete all occurrences" @click="deleteCrashGroup(g)">✕</button>
              </div>
            </div>
            <p class="report-desc crash-msg">{{ g.message }}</p>
            <template v-if="expandedGroup === g.message">
              <div class="report-meta">
                <span class="meta-item">Sources: {{ g.sources.join(', ') || '—' }}</span>
                <span class="meta-item meta-ua" :title="g.latest.userAgent">{{ shortAgent(g.latest.userAgent) }}</span>
                <span v-if="g.latest.deviceClass || g.latest.viewport" class="meta-item">
                  {{ g.latest.deviceClass }} {{ g.latest.viewport }}<template v-if="g.latest.screen"> (screen {{ g.latest.screen }}<template v-if="g.latest.dpr"> @{{ g.latest.dpr }}x</template>)</template>
                </span>
                <span v-if="g.latest.route" class="meta-item">Route: {{ g.latest.route }}</span>
                <span v-if="g.latest.connection || g.latest.online === false" class="meta-item">
                  {{ g.latest.online === false ? 'offline' : g.latest.connection }}
                </span>
                <span v-if="g.latest.memMb" class="meta-item">{{ g.latest.memMb }} MB heap</span>
              </div>
              <div v-if="g.latest.trail?.length" class="report-meta">
                <span class="meta-item" :title="'Pages visited before the error (newest last)'">Trail: {{ g.latest.trail.join(' › ') }}</span>
              </div>
              <pre v-if="g.latest.stack" class="crash-stack">{{ g.latest.stack }}</pre>
            </template>
          </div>
        </div>
        </template>
      </template>

    </template>
  </div>
</template>

<style scoped>
.admin-page {
  /* Owner-only ops view: use the screen. Phone stays single-column via the
     cards/tables' own wrapping; desktop gets the full width. */
  max-width: 1600px;
  margin: 0 auto;
  padding: 24px 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.access-denied {
  text-align: center;
  padding: 60px;
  color: var(--text-muted);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
}

.admin-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
}
.admin-header h1 { margin: 0; font-size: var(--text-2xl); font-weight: 800; }
.qa-badge {
  font-size: var(--text-3xs); font-weight: 700; vertical-align: middle;
  padding: 2px 8px; border-radius: 999px; margin-left: 8px;
  background: color-mix(in srgb, var(--accent-gold, #c9a227) 18%, transparent);
  color: var(--accent-gold, #c9a227);
  border: 1px solid var(--accent-gold, #c9a227);
  text-transform: uppercase; letter-spacing: 0.06em;
}

.tab-group { display: flex; gap: 2px; margin-right: auto; }

.ov-cards { display: flex; gap: var(--space-3); flex-wrap: wrap; }
.ov-card {
  flex: 1; min-width: 170px; display: flex; flex-direction: column; gap: 2px;
  padding: var(--space-3); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); background: var(--bg-surface);
}
.ov-card-label {
  font-size: var(--text-xs); font-weight: 600; text-transform: uppercase;
  letter-spacing: 0.06em; color: var(--text-muted);
}
.ov-card-big { font-size: var(--text-3xl); font-weight: 700; color: var(--text-primary); line-height: 1.2; }
.ov-card-sub { font-size: var(--text-xs); color: var(--text-secondary); }
.ov-card-sub a { color: var(--accent-gold); }

.ov-grant {
  padding: var(--space-3); border: 1px solid rgba(155,109,217,0.4);
  border-radius: var(--border-radius); background: rgba(155,109,217,0.06);
  font-size: var(--text-sm); color: var(--text-secondary);
  display: flex; flex-direction: column; gap: var(--space-2);
}
.ov-grant-row { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
.ov-input {
  background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); color: var(--text-primary);
  padding: 4px var(--space-2); width: 130px; font-family: var(--font-mono, monospace);
}

.ov-tables { display: grid; grid-template-columns: 1fr; gap: var(--space-3); align-items: start; }
@media (min-width: 768px) { .ov-tables { grid-template-columns: 1fr 1fr; } }
@media (min-width: 1440px) { .ov-tables { grid-template-columns: repeat(4, 1fr); } }

.ov-card--live .ov-card-big { color: var(--accent-green); }

.ov-trend {
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  overflow: hidden; background: var(--bg-surface);
}
.ov-trend-head { display: flex; align-items: center; }
.ov-trend-title { flex: 1; border-bottom: none; }
.ov-window-group { display: flex; gap: 2px; padding: 0 var(--space-2); }
.ov-window-btn {
  padding: 2px var(--space-2); font-size: var(--text-xs); font-weight: 600;
  background: transparent; border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); color: var(--text-secondary); cursor: pointer;
  min-height: 26px;
}
.ov-window-btn.active { color: var(--accent-gold); border-color: var(--accent-gold); }
.ov-spark { display: block; width: 100%; height: 90px; padding: var(--space-2) var(--space-3) var(--space-3); box-sizing: border-box; }
.ov-spark--small { height: 52px; padding: var(--space-1) 0; }
.ov-card--spark { flex: 2; min-width: 260px; }
.ov-table-wrap { border: 1px solid var(--border-primary); border-radius: var(--border-radius); overflow-x: auto; }
.ov-table-title {
  font-size: var(--text-xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em;
  color: var(--accent-gold); padding: var(--space-2) var(--space-3); margin: 0;
  background: rgba(201,162,39,0.06); border-bottom: 1px solid var(--border-subtle);
}

.crash-toolbar {
  display: flex; align-items: center; gap: var(--space-3);
  padding: var(--space-2) 0; font-size: var(--text-sm); color: var(--text-secondary);
}
.dev-toggle { display: flex; align-items: center; gap: var(--space-1); cursor: pointer; }
.crash-total { margin-left: auto; color: var(--text-muted); font-size: var(--text-xs); }

.page-errors { margin-bottom: var(--space-4); border: 1px solid var(--border-primary); border-radius: var(--border-radius); overflow-x: auto; }
.page-errors-title {
  font-size: var(--text-xs); font-weight: 600; text-transform: uppercase; letter-spacing: 0.06em;
  color: var(--accent-red); padding: var(--space-2) var(--space-3); margin: 0;
  background: rgba(217,83,79,0.06); border-bottom: 1px solid var(--border-subtle);
}
.page-errors-window {
  color: var(--text-muted); font-weight: 500; text-transform: none; letter-spacing: normal;
}
.page-errors-table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
.page-errors-table th, .page-errors-table td {
  text-align: left; padding: var(--space-1) var(--space-3); border-bottom: 1px solid var(--border-subtle);
  white-space: nowrap;
}
.page-errors-table th { font-size: var(--text-xs); color: var(--text-muted); font-weight: 600; }
.pe-route { font-family: var(--font-mono, monospace); }
.pe-count { font-weight: 700; color: var(--accent-red); }
.pe-msg { max-width: 340px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-secondary); }
.tab-btn {
  padding: 5px 14px;
  border: 1px solid var(--border-primary);
  background: none;
  color: var(--text-muted);
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
  border-radius: var(--border-radius);
}
.tab-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.tab-btn.active { background: var(--bg-active); color: var(--text-primary); border-color: var(--accent-blue); }

/* Crash cards */
.crash-count {
  font-size: var(--text-xs);
  font-weight: 800;
  color: var(--accent-red);
  background: rgba(200,50,50,0.1);
  border-radius: var(--border-radius-md);
  padding: 1px 8px;
  flex-shrink: 0;
}
.crash-version { font-size: var(--text-2xs); color: var(--text-muted); font-family: monospace; }
.crash-msg { font-family: monospace; font-size: var(--text-sm); }
.crash-stack {
  margin: 0;
  padding: 8px 10px;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  font-size: var(--text-2xs);
  color: var(--text-muted);
  overflow-x: auto;
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 240px;
  overflow-y: auto;
}

/* Summary / filter bar */
.summary-bar {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.filter-btn {
  padding: 5px 12px;
  border-radius: var(--border-radius);
  border: 1px solid var(--border-primary);
  background: none;
  color: var(--text-muted);
  font-size: var(--text-sm);
  font-weight: 600;
  cursor: pointer;
  display: flex;
  align-items: center;
  gap: 5px;
}
.filter-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.filter-btn.active { background: var(--bg-active); color: var(--text-primary); border-color: var(--accent-blue); }
.filter-count {
  background: var(--bg-secondary);
  border-radius: var(--border-radius-md);
  padding: 1px 6px;
  font-size: var(--text-2xs);
  color: var(--text-muted);
}

.sort-group { margin-left: auto; display: flex; gap: 2px; }
.sort-btn {
  padding: 4px 10px;
  border: 1px solid var(--border-primary);
  background: none;
  color: var(--text-muted);
  font-size: var(--text-xs);
  cursor: pointer;
  border-radius: var(--border-radius);
}
.sort-btn.active { background: var(--bg-active); color: var(--text-primary); }

.state-msg { text-align: center; padding: 40px; color: var(--text-muted); font-size: var(--text-base); }
.state-msg--error { color: var(--accent-red); }

/* Report cards */
.report-list { display: flex; flex-direction: column; gap: 10px; }

.report-card {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.report-card--starred { border-color: rgba(212,160,23,0.5); background: rgba(212,160,23,0.04); }
.report-card--resolved { opacity: 0.55; }

.report-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.status-badge {
  font-size: var(--text-2xs);
  font-weight: 700;
  text-transform: uppercase;
  padding: 2px 7px;
  border-radius: var(--border-radius-md);
  flex-shrink: 0;
}
.status-badge--new { background: rgba(91,189,114,0.15); color: var(--accent-green); }
.status-badge--starred { background: rgba(212,160,23,0.2); color: var(--accent-amber); }
.status-badge--resolved { background: var(--bg-active); color: var(--text-muted); }

.report-date { font-size: var(--text-xs); color: var(--text-muted); flex-shrink: 0; }
.report-url {
  font-size: var(--text-xs);
  color: var(--accent-light);
  font-family: monospace;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 200px;
}
.report-actions { margin-left: auto; display: flex; gap: 4px; flex-shrink: 0; }
.action-btn {
  padding: 3px 8px;
  border: 1px solid var(--border-primary);
  background: none;
  border-radius: var(--border-radius-sm);
  color: var(--text-muted);
  font-size: var(--text-sm);
  cursor: pointer;
}
.action-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.action-btn--danger:hover { background: rgba(200,50,50,0.12); color: var(--accent-red); border-color: rgba(200,50,50,0.3); }

.report-desc {
  margin: 0;
  font-size: var(--text-base);
  color: var(--text-primary);
  line-height: 1.5;
  white-space: pre-wrap;
}

.report-screenshot { display: flex; flex-direction: column; gap: 4px; }
.screenshot-thumb {
  max-width: 100%;
  max-height: 160px;
  width: auto;
  object-fit: contain;
  border-radius: var(--border-radius);
  border: 1px solid var(--border-primary);
  cursor: zoom-in;
  transition: max-height 0.2s ease;
}
.screenshot-thumb.expanded {
  max-height: 600px;
  cursor: zoom-out;
}
.screenshot-hint { font-size: var(--text-2xs); color: var(--text-muted); }

.report-meta { display: flex; gap: 12px; flex-wrap: wrap; }
.meta-item { font-size: var(--text-2xs); color: var(--text-muted); }
.meta-item code { font-size: var(--text-2xs); color: var(--text-secondary); }
.meta-anon { font-style: italic; }
.meta-ua {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 300px;
}

/* Shared */
/* .btn chrome comes from main.css (global family). */
.tab-badge {
  margin-left: 6px;
  background: var(--accent-amber);
  color: #141414;
  border-radius: 999px;
  padding: 0 6px;
  font-size: var(--text-2xs);
  font-weight: 700;
}

.report-queue { display: flex; flex-direction: column; gap: 10px; }

.report-row {
  border: 1px solid var(--border-primary);
  border-left: 3px solid var(--accent-amber);
  border-radius: var(--border-radius);
  padding: 10px 14px;
  font-size: var(--text-base);
}

.report-row--done { opacity: 0.55; border-left-color: var(--border-primary); }

.report-row-head { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; }
.report-reason { font-weight: 700; }
.report-target { color: var(--text-secondary); }
.report-status { margin-left: auto; font-size: var(--text-2xs); text-transform: uppercase; letter-spacing: 0.05em; }
.report-status--new { color: var(--accent-amber); }
.report-desc { margin: 6px 0; white-space: pre-wrap; }
.report-msg {
  margin: 6px 0; padding: 8px 10px;
  border-left: 3px solid var(--accent-red, #d95b5b); border-radius: var(--border-radius-sm);
  background: var(--bg-surface);
}
.report-msg-head { display: flex; gap: 6px; flex-wrap: wrap; align-items: baseline; font-size: var(--text-sm); }
.report-msg-uid { font-family: var(--font-mono); font-size: var(--text-2xs); color: var(--text-muted); }
.report-msg-text { margin: 4px 0 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.report-msg-extra { margin: 2px 0 0; font-size: var(--text-xs); color: var(--text-secondary); overflow-wrap: anywhere; }
.report-msg-check { color: var(--text-muted); font-style: italic; }
.report-msg-err { color: var(--accent-red, #e07070); }
.report-meta { font-size: var(--text-xs); color: var(--text-muted, #888); display: flex; gap: 10px; }
.report-actions { margin-top: 8px; display: flex; gap: 8px; }
</style>
