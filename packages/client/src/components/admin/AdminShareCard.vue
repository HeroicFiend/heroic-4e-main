<script setup lang="ts">
/**
 * AdminShareCard — a Discord-safe stats card rendered from the Overview data.
 *
 * Deliberately excludes anything identifying or internal: no admin UI chrome,
 * no page paths (can contain campaign/character/join URLs), no referrers, no
 * raw event names, no realtime count, no costs/API/infra numbers, no
 * error/crash stats. What remains is aggregate community data: active users,
 * page views/sessions, the DAU trend, characters saved, compendium lookups,
 * countries, device split, and the (already public) open tracker count.
 *
 * PNG export reuses the Power Card Studio's dependency-free DOM→PNG pipeline
 * (exportImage.ts). The card uses concrete colors (no theme vars) so it looks
 * identical in light and dark mode and always exports the same image.
 */
import { computed, ref } from 'vue';
import { nodeToPngDataUrl, downloadDataUrl } from '../powercards/exportImage.js';
import { siteLabel } from '../../site.js';

interface GaUsers { activeUsers: number; newUsers: number; engagementSec: number; sessions: number }
const props = defineProps<{
  ga: {
    days: number;
    users: Record<string, GaUsers>;
    events: Array<{ key: string; count: number; users: number }>;
    trend: Array<{ key: string; users: number }>;
    countries: Array<{ key: string; users: number }>;
    devices: Array<{ key: string; users: number }>;
  };
  site: {
    characters: { d30: { saves: number; users: number } } | null;
    tracker: { open: number; total: number } | null;
    errors: { d7: number; d7Dev: number } | null;
  } | null;
  usage: {
    days?: number;
    requests: { d1: number; d7: number; d30: number; window?: number; projectedMonthly: number };
    cost: { estimatedMonthly: number };
  } | null;
  referrers?: Array<{ key: string; sessions: number; users: number }>;
}>();

const emit = defineEmits<{ close: [] }>();

const cardEl = ref<HTMLElement | null>(null);
const exporting = ref(false);
const exportError = ref('');

const today = new Date().toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' });
const windowLabel = computed(() => props.ga.days >= 365 ? 'past year' : `${props.ga.days}d`);

const strip = computed(() => ([
  { label: 'Today', g: props.ga.users['d1'] },
  { label: '7 days', g: props.ga.users['d7'] },
  { label: '28 days', g: props.ga.users['d28'] },
]));

function engagement(g: GaUsers | undefined): string {
  if (!g || !g.activeUsers) return '';
  const sec = Math.round(g.engagementSec / g.activeUsers);
  return `${Math.floor(sec / 60)}m ${sec % 60}s avg session`;
}

/** Aggregate activity counters mapped to public-friendly labels — raw GA
 *  event names never appear on the card. */
function eventCount(key: string): number | null {
  const e = props.ga.events.find(ev => ev.key === key);
  return e ? e.count : null;
}
const activityTiles = computed(() => {
  const tiles: Array<{ label: string; value: number }> = [];
  const views = eventCount('page_view');
  if (views) tiles.push({ label: 'Page views', value: views });
  const sessions = eventCount('session_start');
  if (sessions) tiles.push({ label: 'Sessions', value: sessions });
  const lookups = eventCount('compendium_entry_view');
  if (lookups) tiles.push({ label: 'Compendium lookups', value: lookups });
  return tiles;
});

const trendMax = computed(() => Math.max(...props.ga.trend.map(p => p.users), 1));
const trendPoints = computed(() => {
  const pts = props.ga.trend;
  if (pts.length < 2) return '';
  return pts
    .map((p, i) => `${((i / (pts.length - 1)) * 100).toFixed(2)},${(34 - (p.users / trendMax.value) * 30).toFixed(2)}`)
    .join(' ');
});

const COUNTRY_ROWS = 6;
const topCountries = computed(() => props.ga.countries.slice(0, COUNTRY_ROWS));
const moreCountries = computed(() => Math.max(0, props.ga.countries.length - COUNTRY_ROWS));
const countryMax = computed(() => Math.max(...topCountries.value.map(c => c.users), 1));

const deviceTotal = computed(() => props.ga.devices.reduce((s, d) => s + d.users, 0));
const deviceRows = computed(() => props.ga.devices.map(d => ({
  key: d.key,
  users: d.users,
  pct: deviceTotal.value ? Math.round((d.users / deviceTotal.value) * 100) : 0,
})));

// ── Optional sections (toggles live OUTSIDE the exported node) ─────────────
// Errors default OFF: raw crash counts without context read worse than the
// tracker line tells the story. Cost shows the TOTAL only — never the fixed
// breakdown (infra sizing stays private).
const showRequests = ref(true);
const showCost = ref(true);
const showReferrers = ref(true);
const showErrors = ref(false);

/** Internal flow artifacts that aren't real acquisition sources. */
const REFERRER_DENYLIST = new Set(['signup']);
const REFERRER_ROWS = 5;
const topReferrers = computed(() =>
  (props.referrers ?? [])
    .filter(r => !REFERRER_DENYLIST.has(r.key.toLowerCase()))
    .slice(0, REFERRER_ROWS)
    .map(r => ({ ...r, label: r.key === '(direct)' ? 'Direct' : r.key })));

const opsTiles = computed(() => {
  const tiles: Array<{ label: string; value: string; sub?: string }> = [];
  if (showRequests.value && props.usage) {
    const total = props.usage.requests.window ?? props.usage.requests.d30;
    tiles.push({ label: `API requests (${windowLabel.value})`, value: total.toLocaleString() });
  }
  if (showCost.value && props.usage) {
    tiles.push({
      label: 'Runs on',
      value: `~$${Math.round(props.usage.cost.estimatedMonthly)}/mo`,
      sub: 'server + database',
    });
  }
  if (showErrors.value && props.site?.errors) {
    tiles.push({ label: 'Errors (7d)', value: String(props.site.errors.d7) });
  }
  return tiles;
});

async function exportPng(): Promise<void> {
  if (!cardEl.value) return;
  exporting.value = true;
  exportError.value = '';
  try {
    const url = await nodeToPngDataUrl(cardEl.value, 2);
    const stamp = new Date().toISOString().slice(0, 10);
    downloadDataUrl(url, `heroic4e-stats-${stamp}.png`);
  } catch (e) {
    exportError.value = `Export failed: ${e instanceof Error ? e.message : String(e)}`;
  } finally {
    exporting.value = false;
  }
}
</script>

<template>
  <div class="share-overlay" @click.self="emit('close')">
    <div class="share-modal">
      <div ref="cardEl" class="share-card">
        <div class="sc-head">
          <div class="sc-brand">Heroic <span class="sc-brand-4e">4e</span></div>
          <div class="sc-sub">Community stats · {{ today }}</div>
        </div>

        <div class="sc-strip">
          <div v-for="s in strip" :key="s.label" class="sc-tile">
            <div class="sc-tile-label">{{ s.label }}</div>
            <div class="sc-tile-big">{{ s.g?.activeUsers ?? '—' }}</div>
            <div class="sc-tile-sub">active users<template v-if="s.g?.newUsers"> · {{ s.g.newUsers }} new</template></div>
            <div v-if="engagement(s.g)" class="sc-tile-sub">{{ engagement(s.g) }}</div>
          </div>
        </div>

        <div v-if="activityTiles.length" class="sc-strip">
          <div v-for="t in activityTiles" :key="t.label" class="sc-tile">
            <div class="sc-tile-label">{{ t.label }} ({{ windowLabel }})</div>
            <div class="sc-tile-big sc-tile-big--gold">{{ t.value.toLocaleString() }}</div>
          </div>
        </div>

        <div v-if="ga.trend.length >= 2" class="sc-trend">
          <div class="sc-section-title">Daily active users ({{ windowLabel }}, peak {{ trendMax }})</div>
          <svg class="sc-trend-svg" viewBox="0 0 100 36" preserveAspectRatio="none" aria-hidden="true">
            <polyline :points="trendPoints" fill="none" stroke="#c4a35a" stroke-width="1.2" vector-effect="non-scaling-stroke" />
          </svg>
        </div>

        <div v-if="opsTiles.length" class="sc-strip">
          <div v-for="t in opsTiles" :key="t.label" class="sc-tile">
            <div class="sc-tile-label">{{ t.label }}</div>
            <div class="sc-tile-big sc-tile-big--gold">{{ t.value }}</div>
            <div v-if="t.sub" class="sc-tile-sub">{{ t.sub }}</div>
          </div>
        </div>

        <div class="sc-cols">
          <div class="sc-col">
            <div class="sc-section-title">Top countries ({{ windowLabel }})</div>
            <div v-for="c in topCountries" :key="c.key" class="sc-country">
              <div class="sc-row">
                <span>{{ c.key }}</span><span class="sc-row-num">{{ c.users }}</span>
              </div>
              <div class="sc-bar"><div class="sc-bar-fill" :style="{ width: `${(c.users / countryMax) * 100}%` }" /></div>
            </div>
            <div v-if="moreCountries" class="sc-tile-sub">+ {{ moreCountries }} more</div>
          </div>
          <div class="sc-col">
            <div v-if="site?.characters" class="sc-mini">
              <div class="sc-section-title">Characters saved (30d)</div>
              <div class="sc-mini-big">{{ site.characters.d30.saves }}</div>
              <div class="sc-tile-sub">by {{ site.characters.d30.users }} players</div>
            </div>
            <div class="sc-mini">
              <div class="sc-section-title">Devices</div>
              <div v-for="d in deviceRows" :key="d.key" class="sc-row">
                <span class="sc-cap">{{ d.key }}</span><span class="sc-row-num">{{ d.users }} · {{ d.pct }}%</span>
              </div>
            </div>
            <div v-if="site?.tracker" class="sc-mini">
              <div class="sc-section-title">Feedback tracker</div>
              <div class="sc-tile-sub">
                <template v-if="site.tracker.open === 0"><b class="sc-good">0 open</b> · all {{ site.tracker.total }} resolved</template>
                <template v-else><b>{{ site.tracker.open }} open</b> of {{ site.tracker.total }} reported</template>
              </div>
            </div>
            <div v-if="showReferrers && topReferrers.length" class="sc-mini">
              <div class="sc-section-title">Top sources ({{ windowLabel }})</div>
              <div v-for="r in topReferrers" :key="r.key" class="sc-row">
                <span>{{ r.label }}</span><span class="sc-row-num">{{ r.users }}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="sc-foot">{{ siteLabel() }}</div>
      </div>

      <div class="share-options">
        <label><input type="checkbox" v-model="showRequests" /> API requests</label>
        <label><input type="checkbox" v-model="showCost" /> Monthly cost</label>
        <label><input type="checkbox" v-model="showReferrers" /> Referrers</label>
        <label title="Raw crash counts read badly without context — the tracker line usually tells the quality story better"><input type="checkbox" v-model="showErrors" /> Errors</label>
      </div>

      <div class="share-actions">
        <span v-if="exportError" class="share-error">{{ exportError }}</span>
        <button class="btn btn--secondary" @click="emit('close')">Close</button>
        <button class="btn btn--primary" :disabled="exporting" @click="exportPng">
          {{ exporting ? 'Exporting…' : 'Download PNG' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.share-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1000;
  padding: 16px;
}
.share-modal { max-width: 100%; max-height: 100%; overflow-y: auto; }

/* The exported card: fixed palette, no theme vars — exports identically
   regardless of the admin's current theme. */
.share-card {
  width: 560px;
  max-width: 100%;
  box-sizing: border-box;
  background: #16161a;
  border: 1px solid #3a3a40;
  border-radius: 10px;
  padding: 20px 22px 14px;
  color: #e8e6e3;
  font-family: system-ui, -apple-system, 'Segoe UI', sans-serif;
}
.sc-head { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 14px; }
.sc-brand { font-size: 20px; font-weight: 700; letter-spacing: 0.02em; }
.sc-brand-4e { color: #c4a35a; }
.sc-sub { font-size: 12px; color: #9a978f; }

.sc-strip { display: flex; gap: 10px; margin-bottom: 12px; }
.sc-tile {
  flex: 1;
  background: #1d1d22;
  border: 1px solid #2c2c33;
  border-radius: 8px;
  padding: 10px 12px;
}
.sc-tile-label { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #9a978f; margin-bottom: 2px; }
.sc-tile-big { font-size: 26px; font-weight: 700; color: #7bc47f; line-height: 1.2; }
.sc-tile-big--gold { color: #c4a35a; font-size: 22px; }
.sc-tile-sub { font-size: 11px; color: #9a978f; }

.sc-section-title { font-size: 11px; text-transform: uppercase; letter-spacing: 0.06em; color: #c4a35a; margin-bottom: 6px; }
.sc-trend {
  background: #1d1d22;
  border: 1px solid #2c2c33;
  border-radius: 8px;
  padding: 10px 12px 6px;
  margin-bottom: 12px;
}
.sc-trend-svg { display: block; width: 100%; height: 64px; }

.sc-cols { display: flex; gap: 10px; margin-bottom: 12px; }
.sc-col { flex: 1; background: #1d1d22; border: 1px solid #2c2c33; border-radius: 8px; padding: 10px 12px; }
.sc-row { display: flex; justify-content: space-between; font-size: 13px; padding: 2px 0; color: #cfccc5; }
.sc-row-num { color: #e8e6e3; font-weight: 600; }
.sc-cap { text-transform: capitalize; }
.sc-country { margin-bottom: 4px; }
.sc-bar { height: 3px; background: #2c2c33; border-radius: 2px; overflow: hidden; }
.sc-bar-fill { height: 100%; background: #c4a35a; border-radius: 2px; }
.sc-mini + .sc-mini { margin-top: 12px; }
.sc-mini-big { font-size: 22px; font-weight: 700; color: #7bc47f; line-height: 1.2; }
.sc-good { color: #7bc47f; }

.sc-foot { text-align: center; font-size: 12px; color: #9a978f; padding-top: 2px; }

.share-options {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 16px;
  margin-top: 12px;
  font-size: 12px;
  color: var(--text-secondary, #cfccc5);
}
.share-options label { display: inline-flex; align-items: center; gap: 5px; cursor: pointer; }
.share-options input { accent-color: var(--accent-gold, #c4a35a); }

.share-actions {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 10px;
}
.share-error { color: #e07a5f; font-size: 12px; margin-right: auto; }

/* .btn chrome comes from main.css (global family). */

@media (max-width: 768px) {
  .sc-strip, .sc-cols { flex-direction: column; }
  .share-card { width: 100%; }
}
</style>
