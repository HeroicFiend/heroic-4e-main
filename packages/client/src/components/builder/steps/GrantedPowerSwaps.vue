<script setup lang="ts">
/**
 * 0.8.362 (8eih2tH0): a multiclass power swap for a power the class GRANTS — a vampire's Feral Assault traded
 * for a fighter encounter attack through Novice Power. The rule and the record live in utils/grantedPowerSwap.ts; this
 * panel lists, per usage a swap feat opens, the class's granted powers of that usage, then the multiclass class's
 * powers of the chosen power's level or lower, and takes one.
 */
import { ref, computed, watch } from 'vue';
import { useBuilderV3Store } from '../../../stores/builder-v3.js';
import { useBuilderSourceFilter } from '../../../composables/useBuilderSourceFilter.js';
import { grantedCoverageIds } from './grantedPowers.js';
import { swapQuotaByUsage, type SwapReplacement } from '../../../utils/multiclassSwapQuota.js';
import {
  grantedSwapCandidates, setAsideNote, type GrantedPowerSwap, type SwapCandidate, type SwapCandidateEntry, type SwapUsage,
} from '../../../utils/grantedPowerSwap.js';

const emit = defineEmits<{ preview: [entryId: string, entryName: string] }>();
const store = useBuilderV3Store();
const { excludeSourcesParam } = useBuilderSourceFilter();
const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
const USAGES: SwapUsage[] = ['At-Will', 'Encounter', 'Daily', 'Utility'];

const replacements = computed(() => ((store as any).context?.replacements ?? []) as Array<SwapReplacement & { sourceEntryId: string }>);
const quota = computed(() => swapQuotaByUsage(replacements.value));
const mcName = computed(() => store.multiclassClassName ?? null);
/** The character's own class names, as printed on its powers ("Vampire Attack 3"; a warpriest's "Cleric Attack 1"). */
const ownClassNames = computed(() => [store.className, store.powerQueryClassName, ...(store.hybridQueryClassNames ?? [])]
  .filter((n): n is string => !!n));

// The granted powers' printed lines (entry-details), read from the interpreter's own set — a power already traded
// away stays a candidate, so the swap can be changed.
const entries = ref<SwapCandidateEntry[]>([]);
const loadState = ref<'idle' | 'loading' | 'error'>('idle');
const rawGrantedIds = computed(() => grantedCoverageIds(((store as any).context?.grantedIds ?? new Set<string>()) as Set<string>));
watch(() => (quota.value.size && mcName.value ? rawGrantedIds.value.join('|') : ''), async (key, _old, onCleanup) => {
  let live = true;
  onCleanup(() => { live = false; });
  if (!key) { entries.value = []; return; }
  loadState.value = 'loading';
  try {
    const res = await fetch(BASE ? `${BASE}/api/builder/entry-details` : '/api/builder/entry-details', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: key.split('|') }),
    });
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    if (!live) return;
    entries.value = (data.entries ?? []) as SwapCandidateEntry[];
    loadState.value = 'idle';
  } catch {
    if (live) loadState.value = 'error';
  }
}, { immediate: true });

const groups = computed(() => USAGES
  .filter(u => (quota.value.get(u.toLowerCase()) ?? 0) > 0)
  .map(usage => ({
    usage,
    feats: [...new Set(replacements.value.filter(r => r.multiclass && !r.retrain && String(r.multiclass).toLowerCase() === usage.toLowerCase())
      .map(r => store.nameMap[r.sourceEntryId] ?? r.sourceEntryId))],
    candidates: grantedSwapCandidates(entries.value, usage, ownClassNames.value, mcName.value),
    applied: (store.appliedGrantedPowerSwaps ?? []).find((r: GrantedPowerSwap) => r.usage === usage) ?? null,
    setAside: (store.grantedSwapVerdicts?.setAside ?? []).filter((s: { swap: GrantedPowerSwap }) => s.swap.usage === usage),
  }))
  .filter(g => g.candidates.length > 0 || g.applied || g.setAside.length > 0));

/** A slot of this usage already holds the multiclass power: the feat's trade is spent there. */
function slotHoldsSwap(usage: SwapUsage): string | null {
  const mc = (mcName.value ?? '').toLowerCase();
  if (!mc) return null;
  const held = Object.entries(store.selectedPowerMap ?? {})
    .filter(([k, p]) => k.slice(0, k.lastIndexOf(':')) === usage && (p?.className ?? '').toLowerCase() === mc)
    .map(([, p]) => p.name);
  return held.length >= (quota.value.get(usage.toLowerCase()) ?? 0) ? held.join(', ') || null : null;
}

// ── Choosing ──
const choosing = ref<{ usage: SwapUsage; replaced: SwapCandidate } | null>(null);
const options = ref<Array<{ id: string; internalId: string; name: string; level: number | null; className: string | null }>>([]);
const optionsState = ref<'idle' | 'loading' | 'error'>('idle');

async function choose(usage: SwapUsage, replaced: SwapCandidate) {
  choosing.value = { usage, replaced };
  options.value = [];
  if (!mcName.value) return;
  optionsState.value = 'loading';
  try {
    const params = new URLSearchParams({ level: String(replaced.level), limit: '500' });
    if (excludeSourcesParam.value) params.set('excludeSources', excludeSourcesParam.value);
    let path: string;
    if (usage === 'At-Will') {
      // The swap endpoint serves encounter, utility and daily; an at-will is the class's own at-will attack list.
      path = 'powers';
      params.set('className', mcName.value);
      params.set('powerUsage', 'At-Will'); params.set('powerType', 'Attack'); params.set('excludeSubvariants', 'true');
    } else {
      path = 'multiclass-powers';
      params.set('targetClassName', mcName.value);
      params.set('swapType', usage.toLowerCase());
    }
    const res = await fetch(`${BASE}/api/builder/${path}?${params}`);
    if (!res.ok) throw new Error(String(res.status));
    const data = await res.json();
    const want = mcName.value.toLowerCase();
    options.value = ((data.items ?? data) as typeof options.value)
      .filter(p => p.level != null && p.level <= replaced.level && (p.className ?? want).toLowerCase() === want)
      .sort((a, b) => (b.level ?? 0) - (a.level ?? 0) || a.name.localeCompare(b.name));
    optionsState.value = 'idle';
  } catch {
    optionsState.value = 'error';
  }
}

function take(p: { id: string; internalId: string; name: string; level: number | null; className: string | null }) {
  const c = choosing.value;
  if (!c || !mcName.value) return;
  store.setGrantedPowerSwap({
    usage: c.usage, replacedId: c.replaced.id, replacedName: c.replaced.name, replacedLevel: c.replaced.level,
    powerId: p.internalId, powerEntryId: p.id, powerName: p.name, powerClass: p.className ?? mcName.value, powerLevel: p.level ?? c.replaced.level,
  });
  choosing.value = null;
}
</script>

<template>
  <section v-if="mcName && groups.length" class="granted-swaps" data-testid="granted-swaps">
    <div v-for="g in groups" :key="g.usage" class="gs-group">
      <h4 class="gs-title">Swap a granted {{ g.usage.toLowerCase() }} power</h4>
      <p class="gs-note">
        {{ g.feats.join(', ') || 'Your swap feat' }}: trade one of the {{ g.usage === 'Utility' ? 'utility' : `${g.usage.toLowerCase()} attack` }} powers
        your class grants for a {{ mcName }} {{ g.usage.toLowerCase() }} power of the same level or lower. The feat trades one power.
      </p>
      <p v-for="s in g.setAside" :key="`aside-${s.swap.replacedId}`" class="gs-note gs-warn" data-testid="granted-swap-aside">
        {{ setAsideNote(s, store.level) }}
        <button type="button" class="gs-link" @click="store.removeGrantedPowerSwap(s.swap.replacedId)">Undo it</button>
      </p>
      <div v-if="g.applied" class="gs-applied" data-testid="granted-swap-applied">
        <span><s>{{ g.applied.replacedName }}</s> → <strong>{{ g.applied.powerName }}</strong> ({{ g.applied.powerClass }} {{ g.applied.powerLevel }})</span>
        <button type="button" class="gs-btn" @click="store.removeGrantedPowerSwap(g.applied.replacedId)">Undo swap</button>
      </div>
      <p v-else-if="slotHoldsSwap(g.usage)" class="gs-note">The swap is spent: {{ slotHoldsSwap(g.usage) }} holds it in a slot below. Change that slot back to trade a granted power instead.</p>
      <template v-else>
        <p v-if="loadState === 'loading'" class="gs-note">Reading your granted powers…</p>
        <p v-else-if="loadState === 'error'" class="gs-note gs-warn">Your granted powers could not be read. Reload the page to try again.</p>
        <div class="gs-chips">
          <button
            v-for="c in g.candidates" :key="c.id" type="button" class="gs-chip"
            :class="{ active: choosing?.usage === g.usage && choosing?.replaced.id === c.id }"
            data-testid="granted-swap-candidate"
            @click="choose(g.usage, c)"
          >{{ c.name }} · {{ c.level }}</button>
        </div>
        <div v-if="choosing?.usage === g.usage" class="gs-options">
          <p class="gs-note">{{ mcName }} {{ g.usage.toLowerCase() }} powers of level {{ choosing.replaced.level }} or lower, in place of {{ choosing.replaced.name }}:</p>
          <p v-if="optionsState === 'loading'" class="gs-note">Loading…</p>
          <p v-else-if="optionsState === 'error'" class="gs-note gs-warn">The {{ mcName }} list could not be loaded.</p>
          <p v-else-if="!options.length" class="gs-note">No {{ mcName }} {{ g.usage.toLowerCase() }} power of level {{ choosing.replaced.level }} or lower is in your sources.</p>
          <ul class="gs-list">
            <li v-for="p in options" :key="p.internalId" class="gs-row">
              <button type="button" class="gs-link" @click="emit('preview', p.id, p.name)">{{ p.name }}</button>
              <span class="gs-level">{{ p.level }}</span>
              <button type="button" class="gs-btn" data-testid="granted-swap-take" @click="take(p)">Take</button>
            </li>
          </ul>
        </div>
      </template>
    </div>
  </section>
</template>

<style scoped>
.granted-swaps { margin: 0 0 var(--space-4); padding: var(--space-3); border: 1px solid var(--border-subtle); border-radius: var(--border-radius); background: var(--bg-surface); }
.gs-group + .gs-group { margin-top: var(--space-4); padding-top: var(--space-3); border-top: 1px solid var(--border-subtle); }
.gs-title { margin: 0 0 var(--space-2); font-family: var(--font-display); font-size: var(--text-base); color: var(--text-primary); }
.gs-note { margin: 0 0 var(--space-2); font-size: var(--text-xs); color: var(--text-muted); }
.gs-warn { color: var(--accent-amber); }
.gs-chips { display: flex; flex-wrap: wrap; gap: var(--space-2); margin-bottom: var(--space-2); }
.gs-chip { min-height: 36px; padding: var(--space-1) var(--space-3); background: var(--bg-surface); border: 1px solid var(--border-primary); border-radius: var(--border-radius); color: var(--text-primary); cursor: pointer; }
.gs-chip.active { border-color: var(--accent-gold); }
.gs-applied { display: flex; flex-wrap: wrap; align-items: center; gap: var(--space-3); font-size: var(--text-sm); color: var(--text-primary); }
.gs-list { list-style: none; margin: 0; padding: 0; max-height: 320px; overflow-y: auto; }
.gs-row { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-1) 0; border-bottom: 1px solid var(--border-subtle); }
.gs-level { margin-left: auto; font-size: var(--text-xs); color: var(--text-muted); }
.gs-btn { min-height: 32px; padding: var(--space-1) var(--space-3); background: var(--bg-surface); border: 1px solid var(--accent-gold); border-radius: var(--border-radius); color: var(--text-primary); cursor: pointer; }
.gs-link { background: none; border: none; padding: 0; color: var(--accent-gold); cursor: pointer; text-align: left; }
@media (pointer: coarse) { .gs-chip, .gs-btn { min-height: 42px; } }
</style>
