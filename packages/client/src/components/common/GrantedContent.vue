<script setup lang="ts">
/**
 * Features & Powers granted by a paragon path / epic destiny / theme,
 * rendered INLINE with their full text — a user audited all 115 epic
 * destinies and found the pages showed "nothing but lore": the grants
 * existed as relationship links but their content lived a click (and a
 * new window) away. This fetches each granted entry and lays the actual
 * rules out on the page, powers included.
 */
import { ref, watch } from 'vue';
import { api, type RelatedEntry } from '../../api/client.js';
import { orderedPowerStatLines, withStoredOrder } from '../powercards/types.js';
import { fixRunOnText } from '../../utils/textFix.js';
import {
  buildLinkIndex, linkDescription, isPlainTextDescription, type TextSegment,
} from '../../utils/entryTextLinks.js';

const props = defineProps<{
  entryId: string | null;
  category: string | null;
  /**
   * How an in-text link moves. 'route' pushes the entry route (the
   * compendium's entry page). 'emit' raises `navigate` instead and renders a
   * button — the quick-view modal opens over a LIVE page (the VTT table, a
   * sheet mid-session), and routing away from it would take the table with
   * it.
   */
  linkMode?: 'route' | 'emit';
}>();

const emit = defineEmits<{
  navigate: [id: string];
}>();

const SHOW_FOR = new Set(['epic-destiny', 'paragon-path', 'theme']);

interface GrantedItem {
  id: string;
  name: string;
  category: string;
  level: number | null;
  usage: string | null;
  actionType: string | null;
  attackType: string | null;
  lines: Array<{ label: string; text: string }>;
  body: string;
  /** Linked paragraphs, or null when the body is stored markup. */
  bodyParas: TextSegment[][] | null;
}

const items = ref<GrantedItem[]>([]);
const loading = ref(false);

/**
 * 0.8.314 follow-up: the Fey Beast Tamer creature names were links
 * on the FEATURE's own page but stayed plain here, on the THEME page, which
 * is the list the user actually reads. The link fence is the entry's own
 * relationships, and the theme doesn't have the feature's — but this card
 * already fetches the feature one by one, and that response carries them, so
 * the index costs nothing extra. Built per card from THAT card's
 * relationships; never from the host page's.
 */
function linkedParas(
  body: string,
  rels: RelatedEntry[],
  selfId: string,
  selfName: string,
): TextSegment[][] | null {
  if (!body || !isPlainTextDescription(body)) return null;
  const index = buildLinkIndex(rels.map(r => r.entry), selfId, selfName);
  const paras = linkDescription(body, index);
  return paras.length > 0 ? paras : null;
}

watch(() => [props.entryId, props.category], async ([id, cat]) => {
  items.value = [];
  if (!id || !cat || !SHOW_FOR.has(cat)) return;
  loading.value = true;
  try {
    const data = await api.getEntry(id);
    const grants = (data.relationships ?? [])
      .filter(r => r.relationship === 'grants' && r.direction === 'from' && r.entry?.id);
    const details = await Promise.all(grants.map(async (g) => {
      try {
        const d = await api.getEntry(g.entry.id);
        const e = d.entry as any;
        const isPower = e.category === 'power';
        const fields: Record<string, string> = e.fields ?? {};
        const lines = isPower
          ? orderedPowerStatLines(withStoredOrder(fields, e.fieldOrder)).map(l => ({ label: l.label, text: l.text }))
          : [];
        const body = !isPower
          ? fixRunOnText(fields['Benefit'] ?? e.description ?? e.shortDescription ?? '')
          : fixRunOnText(e.flavor ?? '');
        return {
          id: e.id, name: e.name, category: e.category,
          level: e.level ?? null, usage: e.powerUsage ?? null,
          actionType: e.actionType ?? null, attackType: e.attackTypeDetail ?? e.attackType ?? null,
          lines, body,
          bodyParas: linkedParas(body, d.relationships ?? [], e.id, e.name),
        } as GrantedItem;
      } catch { return null; }
    }));
    items.value = (details.filter(Boolean) as GrantedItem[])
      .sort((a, b) => (a.category === 'power' ? 1 : 0) - (b.category === 'power' ? 1 : 0)
        || (a.level ?? 0) - (b.level ?? 0));
  } finally {
    loading.value = false;
  }
}, { immediate: true });

function usageClass(u: string | null): string {
  if (!u) return 'gc-chip';
  if (u.startsWith('At-Will')) return 'gc-chip gc-chip--green';
  if (u.startsWith('Encounter')) return 'gc-chip gc-chip--red';
  if (u.startsWith('Daily')) return 'gc-chip gc-chip--dark';
  return 'gc-chip';
}
</script>

<template>
  <section v-if="loading || items.length > 0" class="granted-content">
    <h3 class="gc-title">Features &amp; Powers</h3>
    <p v-if="loading && items.length === 0" class="gc-loading"><UiLoading /></p>
    <div v-for="it in items" :key="it.id" class="gc-card">
      <div class="gc-head">
        <span class="gc-name">{{ it.name }}</span>
        <span v-if="it.level" class="gc-chip">Level {{ it.level }}</span>
        <span v-if="it.usage" :class="usageClass(it.usage)">{{ it.usage }}</span>
        <span v-if="it.actionType" class="gc-meta">{{ it.actionType }}</span>
        <span v-if="it.attackType" class="gc-meta">{{ it.attackType }}</span>
      </div>
      <template v-if="it.bodyParas">
        <p v-for="(para, pi) in it.bodyParas" :key="'p' + pi" class="gc-body gc-para">
          <template v-for="(seg, si) in para" :key="'s' + pi + '-' + si">
            <button
              v-if="seg.target && props.linkMode === 'emit'"
              type="button"
              class="gc-text-link gc-text-link--btn"
              :title="seg.target.name"
              @click="emit('navigate', seg.target.id)"
            >{{ seg.text }}</button>
            <router-link
              v-else-if="seg.target"
              :to="{ name: 'entry-detail', params: { id: seg.target.id } }"
              class="gc-text-link"
              :title="seg.target.name"
            >{{ seg.text }}</router-link>
            <template v-else>{{ seg.text }}</template>
          </template>
        </p>
      </template>
      <p v-else-if="it.body" class="gc-body">{{ it.body }}</p>
      <div v-for="(ln, i) in it.lines" :key="i" class="gc-line">
        <strong>{{ ln.label }}:</strong> {{ ln.text }}
      </div>
    </div>
  </section>
</template>

<style scoped>
.granted-content { margin-top: var(--space-4, 16px); }
.gc-title {
  font-size: var(--text-xs); font-weight: 700; letter-spacing: 0.06em;
  text-transform: uppercase; color: var(--text-muted, #888);
  border-bottom: 1px solid var(--border-color, #2a2d35);
  padding-bottom: 4px; margin: 0 0 10px;
}
.gc-loading { color: var(--text-muted, #888); font-size: var(--text-sm); }
.gc-card {
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius-md);
  padding: 10px 12px;
  margin-bottom: 10px;
  background: var(--bg-surface, rgba(255,255,255,0.02));
}
.gc-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 6px; }
.gc-name { font-weight: 700; color: var(--text-primary, #e8e8e8); }
.gc-chip {
  font-size: var(--text-2xs); font-weight: 600; padding: 1px 7px; border-radius: 999px;
  border: 1px solid var(--border-color, #2a2d35); color: var(--text-secondary, #bbb);
}
.gc-chip--green { color: #7fc98a; border-color: rgba(79,122,47,0.6); }
.gc-chip--red { color: #e08a89; border-color: rgba(143,35,34,0.6); }
.gc-chip--dark { color: #b9b9b9; border-color: var(--border-primary); }
.gc-meta { font-size: var(--text-2xs); color: var(--text-muted, #888); }
.gc-body { white-space: pre-line; color: var(--text-secondary, #cbcbc9); font-size: var(--text-sm); margin: 0 0 4px; }
/* The linked form already split the paragraphs, so pre-line would double
   the gaps the CR separators left behind. */
.gc-para { white-space: normal; margin: 0 0 8px; }
.gc-para:last-of-type { margin-bottom: 4px; }
.gc-text-link {
  color: var(--accent-gold, #c9a227);
  text-decoration: underline;
  text-decoration-style: dotted;
  text-underline-offset: 2px;
}
.gc-text-link:hover { text-decoration-style: solid; }
.gc-text-link--btn { background: none; border: 0; padding: 0; font: inherit; cursor: pointer; }
.gc-line { color: var(--text-secondary, #cbcbc9); font-size: var(--text-sm); margin: 2px 0; }
.gc-line strong { color: var(--text-primary, #e8e8e8); }
</style>
