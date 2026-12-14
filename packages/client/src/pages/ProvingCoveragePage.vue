<script setup lang="ts">
/**
 * ProvingCoveragePage — the residual (/proving-grounds/coverage).
 *
 * Update 1, Phase 8 (S8b). Every line of sheet text the delve classifies as
 * "no play effect", by class, race, theme, paragon path, epic destiny, feat
 * and item, each with its family and the rule it was admitted under
 * (UPDATE-1-PLAN Part 6: 1 out of play, 2 builder-side, 3 already enforced).
 * The list is the coverage audit's own file, published beside the static
 * data (`scripts/publish-residual.mjs`; manifest.json's `coverageResidual`),
 * so the page and the Start summary's "no play effect" link read the same
 * numbers the release posts quote. Nothing here is computed on the client.
 */
import { computed, onMounted, ref } from 'vue';

interface ResidualLine { text: string; family: string; rule: 1 | 2 | 3 | null }
interface ResidualElement { name: string; kind: string; level: number | null; verdict: string; lines: ResidualLine[] }
interface CorpusSummary { total: number; automated: number; automatedPct: number; accounted: number; accountedPct: number; noPlayEffect: number; noted: number; silent: number }
interface Residual {
  generatedAt: string;
  rules: Record<string, { label: string; lines: number }>;
  summary: Record<string, CorpusSummary>;
  totals: { lines: number; elements: number; linesWithoutRule: number };
  families: Array<{ key: string; label: string; rule: number | null; lines: number }>;
  groupOrder: string[];
  groups: Record<string, Record<string, ResidualElement[]>>;
}

const GROUP_LABEL: Record<string, string> = {
  class: 'By class', race: 'By race', theme: 'By theme', path: 'By paragon path', destiny: 'By epic destiny', feat: 'Feats', item: 'Items', other: 'Other',
};
const RULE_SHORT: Record<string, string> = { 1: 'out of play', 2: 'builder-side', 3: 'already enforced' };
const CORPUS_LABEL: Record<string, string> = { everything: 'Everything', powers: 'Powers', features: 'Features', items: 'Items', feats: 'Feats', homebrew: 'Homebrew' };

const residual = ref<Residual | null>(null);
const error = ref('');
const loading = ref(true);
const group = ref('class');
const filter = ref('');
const openOwners = ref<Set<string>>(new Set());

async function load(): Promise<void> {
  loading.value = true;
  try {
    const m = await fetch('/data/manifest.json', { cache: 'no-cache' });
    if (!m.ok) throw new Error(`manifest ${m.status}`);
    const manifest = await m.json() as { coverageResidual?: string };
    if (!manifest.coverageResidual) throw new Error('no residual has been published yet');
    const r = await fetch(manifest.coverageResidual);
    if (!r.ok) throw new Error(`residual ${r.status}`);
    residual.value = await r.json() as Residual;
    if (!residual.value.groups[group.value]) group.value = residual.value.groupOrder.find(g => residual.value?.groups[g]) ?? 'class';
  } catch (e) {
    error.value = e instanceof Error ? e.message : String(e);
  } finally {
    loading.value = false;
  }
}
onMounted(load);

const auditDate = computed(() => residual.value ? residual.value.generatedAt.slice(0, 10) : '');
const groups = computed(() => residual.value ? residual.value.groupOrder.filter(g => residual.value?.groups[g]) : []);
const summaryRows = computed(() => residual.value
  ? Object.entries(residual.value.summary).filter(([k]) => CORPUS_LABEL[k]).map(([k, s]) => ({ key: k, label: CORPUS_LABEL[k], ...s }))
  : []);

/** The owners of the open group, filtered by the search box (owner, element or line text), with their lines. */
const owners = computed(() => {
  const g = residual.value?.groups[group.value];
  if (!g) return [];
  const q = filter.value.trim().toLowerCase();
  const out: Array<{ owner: string; elements: ResidualElement[]; lines: number }> = [];
  for (const owner of Object.keys(g).sort()) {
    const elements = q
      ? g[owner].filter(el => owner.toLowerCase().includes(q) || el.name.toLowerCase().includes(q) || el.lines.some(l => l.text.toLowerCase().includes(q) || l.family.includes(q)))
      : g[owner];
    if (elements.length === 0) continue;
    out.push({ owner, elements, lines: elements.reduce((n, el) => n + el.lines.length, 0) });
  }
  return out;
});
const groupLines = computed(() => owners.value.reduce((n, o) => n + o.lines, 0));

function toggle(owner: string): void {
  const next = new Set(openOwners.value);
  if (next.has(owner)) next.delete(owner); else next.add(owner);
  openOwners.value = next;
}
function isOpen(owner: string): boolean {
  return openOwners.value.has(owner) || filter.value.trim().length > 0 || owners.value.length <= 3;
}
function pick(g: string): void {
  group.value = g;
  openOwners.value = new Set();
}
</script>

<template>
  <div class="pc-page">
    <header class="pc-head">
      <h1>What the delve leaves to you</h1>
      <p class="pc-dim">
        Every line of sheet text the Proving Grounds classifies as <strong>no play effect</strong>, with the rule it was
        admitted under. A line is on this list only by one of three rules; anything else the engine cannot do is a
        <em>noted</em> line on your Start summary, never a residual.
        <router-link to="/proving-grounds">Back to the Proving Grounds →</router-link>
      </p>
    </header>

    <p v-if="loading" class="pc-dim">Loading the published residual…</p>
    <p v-else-if="error" class="pc-error">The residual could not be loaded ({{ error }}).</p>

    <template v-else-if="residual">
      <section class="pc-numbers">
        <table class="pc-table pc-summary">
          <thead>
            <tr><th>corpus</th><th class="pc-num">elements</th><th class="pc-num">automated</th><th class="pc-num">accounted</th><th class="pc-num">no play effect</th><th class="pc-num">noted</th></tr>
          </thead>
          <tbody>
            <tr v-for="s in summaryRows" :key="s.key" :class="{ 'pc-top': s.key === 'everything' }">
              <td>{{ s.label }}</td>
              <td class="pc-num">{{ s.total }}</td>
              <td class="pc-num">{{ s.automatedPct }}%</td>
              <td class="pc-num">{{ s.accountedPct }}%</td>
              <td class="pc-num">{{ s.noPlayEffect }}</td>
              <td class="pc-num">{{ s.noted }}</td>
            </tr>
          </tbody>
        </table>
        <p class="pc-dim pc-audit">
          Audit of {{ auditDate }} · {{ residual.totals.lines }} residual lines on {{ residual.totals.elements }} elements
          <span v-if="residual.totals.linesWithoutRule > 0"> · <strong>{{ residual.totals.linesWithoutRule }} without a rule</strong></span>
          <span v-else> · every line carries a rule</span>.
          <em>Accounted</em> = automated + an explicit control + no play effect.
        </p>
        <p class="pc-dim pc-legend">
          <strong>How to read it:</strong> <em>elements</em> are the powers, features, feats and items the delve compiles;
          <em>automated</em> is the share whose every combat line the delve plays or hands you as a toggle;
          <em>no play effect</em> counts the lines listed on this page (out of play in a delve, the builder's job, or a rule the engine already enforces);
          <em>noted</em> counts the lines the delve does not play yet and tells you about at Start, for you to apply by hand.
          (Joe)
        </p>
      </section>

      <section class="pc-rules">
        <h2>The three rules</h2>
        <ol>
          <li v-for="(r, n) in residual.rules" :key="n"><strong>Rule {{ n }} — {{ RULE_SHORT[n] }}.</strong> {{ r.label }} <span class="pc-dim">({{ r.lines }} lines)</span></li>
        </ol>
      </section>

      <div class="pc-controls">
        <div class="pc-tabs" role="tablist">
          <button v-for="g in groups" :key="g" class="pc-tab" :class="{ on: g === group }" role="tab" :aria-selected="g === group" @click="pick(g)">{{ GROUP_LABEL[g] ?? g }}</button>
        </div>
        <input v-model="filter" class="pc-search" type="search" placeholder="Filter by class, element or text…" aria-label="Filter the residual" />
      </div>

      <p class="pc-dim">{{ owners.length }} {{ group === 'item' ? 'item types' : group === 'feat' ? 'groups' : 'entries' }} · {{ groupLines }} lines</p>

      <section v-for="o in owners" :key="o.owner" class="pc-owner">
        <h3 class="pc-owner-head" @click="toggle(o.owner)">
          <span class="pc-caret">{{ isOpen(o.owner) ? '▾' : '▸' }}</span>
          {{ o.owner }}
          <span class="pc-badge">{{ o.elements.length }} element{{ o.elements.length === 1 ? '' : 's' }} · {{ o.lines }} line{{ o.lines === 1 ? '' : 's' }}</span>
        </h3>
        <ul v-if="isOpen(o.owner)" class="pc-lines">
          <li v-for="el in o.elements" :key="el.kind + el.name">
            <span class="pc-el">{{ el.name }}</span>
            <span v-if="el.level != null" class="pc-dim"> (L{{ el.level }})</span>
            <ul>
              <li v-for="(l, i) in el.lines" :key="i" class="pc-line">
                <span class="pc-rule" :title="residual.rules[String(l.rule)]?.label ?? 'no rule'">rule {{ l.rule ?? '?' }}</span>
                <span class="pc-family" :title="l.family">{{ l.family.replace(/^none\./, '') }}</span>
                <span class="pc-text">{{ l.text }}</span>
              </li>
            </ul>
          </li>
        </ul>
      </section>
    </template>
  </div>
</template>

<style scoped>
.pc-page { max-width: 960px; margin: 0 auto; padding: 24px 16px 64px; }
.pc-head h1 { margin: 0 0 6px; }
.pc-dim { opacity: 0.65; max-width: 78ch; }
.pc-error { color: #e08a8a; }
.pc-numbers { margin: 18px 0 6px; overflow-x: auto; }
.pc-table { width: 100%; border-collapse: collapse; font-size: var(--text-base); }
.pc-table th, .pc-table td { text-align: left; padding: 6px 8px; border-bottom: 1px solid rgba(255,255,255,0.08); }
.pc-num { text-align: right; }
.pc-top td { font-weight: 600; background: rgba(212, 175, 55, 0.09); }
.pc-audit { margin: 8px 2px 0; font-size: var(--text-base); }
.pc-rules h2 { font-size: var(--text-lg); margin: 18px 0 6px; }
.pc-rules ol { margin: 0; padding-left: 20px; }
.pc-rules li { margin: 4px 0; }
.pc-controls { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; margin: 18px 0 8px; }
.pc-tabs { display: flex; gap: 4px; flex-wrap: wrap; }
.pc-tab {
  padding: 6px 12px; border-radius: var(--border-radius-md); cursor: pointer; color: inherit;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
}
.pc-tab.on { border-color: var(--accent-blue); background: rgba(79, 131, 198, 0.16); }
.pc-search {
  flex: 1 1 220px; min-width: 180px; padding: 7px 10px; border-radius: var(--border-radius-md); color: inherit;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
}
.pc-owner { margin: 6px 0; }
.pc-owner-head { font-size: var(--text-lg); margin: 8px 0 4px; cursor: pointer; user-select: none; text-transform: capitalize; }
.pc-caret { display: inline-block; width: 1em; opacity: 0.6; }
.pc-badge { margin-left: 8px; font-size: var(--text-2xs); padding: 1px 7px; border-radius: 999px; background: rgba(63, 143, 95, 0.22); color: #9fd8b3; white-space: nowrap; text-transform: none; }
.pc-lines { list-style: none; margin: 0; padding: 0 0 0 1.2em; }
.pc-lines > li { margin: 6px 0; }
.pc-lines ul { list-style: none; margin: 2px 0 0; padding-left: 12px; }
.pc-el { font-weight: 600; }
.pc-line { display: grid; grid-template-columns: 4.2em 9em 1fr; gap: 8px; font-size: var(--text-base); margin: 2px 0; align-items: baseline; }
.pc-rule { font-size: var(--text-xs); padding: 0 6px; border-radius: 999px; background: rgba(79, 131, 198, 0.18); white-space: nowrap; text-align: center; }
.pc-family { font-family: ui-monospace, monospace; font-size: var(--text-xs); opacity: 0.7; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pc-text { overflow-wrap: anywhere; }
@media (max-width: 640px) {
  .pc-line { grid-template-columns: 4.2em 1fr; }
  .pc-family { display: none; }
}
</style>
