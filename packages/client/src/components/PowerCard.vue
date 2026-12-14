<script setup lang="ts">
/**
 * Reusable power card component for sheet and builder.
 * Compact by default. Click to expand keywords + full power detail from API.
 */
import { ref } from 'vue';
import { api } from '../api/client.js';

const props = defineProps<{
  power: {
    id: string;
    name: string;
    usage: string | null;
    type: string | null;
    level: number | null;
    attackType: string | null;
    keywords: string[];
    displayText: string | null;
    className: string | null;
  };
  compact?: boolean;
}>();

const expanded = ref(false);
const detail = ref<{ fields: Record<string, string>; description: string } | null>(null);
const loading = ref(false);

async function toggle() {
  expanded.value = !expanded.value;
  if (expanded.value && !detail.value) {
    loading.value = true;
    try {
      const data = await api.getEntry(props.power.id);
      detail.value = { fields: data.entry.fields, description: data.entry.description };
    } catch { /* fail silently, user can click detail link */ }
    finally { loading.value = false; }
  }
}

function usageColor(): string {
  const u = props.power.usage;
  if (!u) return '';
  if (u.startsWith('At-Will')) return 'pw-atwill';
  if (u.startsWith('Encounter')) return 'pw-encounter';
  if (u.startsWith('Daily')) return 'pw-daily';
  return '';
}

function usageAbbr(): string {
  const u = props.power.usage;
  if (!u) return '';
  if (u.startsWith('At-Will')) return 'At-Will';
  if (u.startsWith('Encounter')) return 'Encounter';
  if (u.startsWith('Daily')) return 'Daily';
  return u;
}

// Extract key power fields for display
const POWER_FIELDS = ['Attack', 'Hit', 'Miss', 'Effect', 'Target', 'Trigger', 'Sustain Minor'];
</script>

<template>
  <div class="power-card" :class="[usageColor(), { compact, expanded }]">
    <div class="pw-main" @click="toggle">
      <div class="pw-header">
        <span class="pw-expand">{{ expanded ? '▾' : '▸' }}</span>
        <span class="pw-name">{{ power.name }}</span>
        <span class="pw-usage-chip" :class="usageColor()">{{ usageAbbr() }}</span>
        <span v-if="power.level" class="pw-level">{{ power.level }}</span>
      </div>
      <div class="pw-meta" v-if="!compact || expanded">
        <span v-if="power.attackType" class="chip">{{ power.attackType }}</span>
        <span v-if="power.type" class="chip">{{ power.type }}</span>
        <span v-for="kw in power.keywords.slice(0, 4)" :key="kw" class="chip chip--blue">{{ kw }}</span>
      </div>

      <!-- Expanded detail -->
      <div v-if="expanded" class="pw-detail">
        <div v-if="loading" class="pw-loading"><UiLoading /></div>
        <template v-else-if="detail">
          <div v-if="power.displayText" class="pw-display-text">{{ power.displayText }}</div>
          <dl class="pw-fields">
            <template v-for="key in POWER_FIELDS" :key="key">
              <template v-if="detail.fields[key]">
                <dt>{{ key }}</dt>
                <dd>{{ detail.fields[key] }}</dd>
              </template>
            </template>
          </dl>
        </template>
      </div>
    </div>
    <router-link :to="{ name: 'entry-detail', params: { id: power.id } }" class="pw-link" title="Full details">→</router-link>
  </div>
</template>

<style scoped>
.power-card {
  display: flex; border-left: 3px solid transparent;
  border-bottom: 1px solid var(--border-subtle);
}
.pw-atwill { border-left-color: var(--power-at-will); }
.pw-encounter { border-left-color: var(--power-encounter); }
.pw-daily { border-left-color: var(--power-daily); }

.pw-main {
  flex: 1; padding: var(--space-2) var(--space-3); cursor: pointer; min-width: 0;
}
.pw-main:hover { background: var(--bg-hover); }
.expanded .pw-main { background: var(--bg-surface); }

.pw-header { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
.pw-expand { font-size: 10px; color: var(--text-muted); width: 12px; flex-shrink: 0; }
.pw-name { font-weight: 600; font-size: var(--text-sm); }
.pw-level { font-size: var(--text-xs); color: var(--text-muted); }

.pw-usage-chip {
  padding: 0 5px; border-radius: 3px; font-size: 9px; font-weight: 600; line-height: 1.7;
}
.pw-usage-chip.pw-atwill { background: rgba(91,189,114,0.12); color: var(--power-at-will); }
.pw-usage-chip.pw-encounter { background: rgba(217,91,91,0.12); color: var(--power-encounter); }
.pw-usage-chip.pw-daily { background: color-mix(in srgb, var(--power-daily) 14%, transparent); color: var(--power-daily); }

.pw-meta { display: flex; gap: 3px; flex-wrap: wrap; margin-top: 2px; padding-left: 20px; }

/* Expanded detail */
.pw-detail { padding: var(--space-2) 0 0 20px; }
.pw-display-text { font-size: var(--text-xs); color: var(--text-secondary); margin-bottom: var(--space-2); font-style: italic; }
.pw-loading { font-size: var(--text-xs); color: var(--text-muted); }

.pw-fields {
  display: grid; grid-template-columns: auto 1fr; gap: 1px var(--space-3);
  font-size: var(--text-xs); line-height: 1.5;
}
.pw-fields dt { font-weight: 600; color: var(--accent-gold); white-space: nowrap; }
.pw-fields dd { color: var(--text-primary); }

.compact .pw-header { font-size: var(--text-xs); }
.compact .pw-expand { display: none; }

.pw-link {
  display: flex; align-items: center; padding: 0 var(--space-2);
  color: var(--text-muted); text-decoration: none; font-size: var(--text-sm);
  border-left: 1px solid var(--border-subtle);
}
.pw-link:hover { color: var(--accent-blue); background: var(--bg-hover); }
</style>
