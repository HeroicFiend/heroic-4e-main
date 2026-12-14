<script setup lang="ts">
/**
 * Monster themes (DMG2) — pick a theme, choose one attack + one utility
 * power from its menu (the book's procedure), and stamp them onto the
 * monster. Nothing is hidden: every option shows its full rules text and
 * the book's role guidance before anything is applied.
 */
import { ref, computed, watch } from 'vue';
import { useMonsterBuilderStore } from '../../stores/monsterBuilder.js';
import { applyMonsterTheme, themeOptionText, useMonsterThemes, type MonsterTheme } from '../../data/monsterThemes.js';
import { siteContentNotice } from '../../data/siteContent.js';
import type { Monster } from '@heroic4e/shared';

const store = useMonsterBuilderStore();
const selectedId = ref('');
const checked = ref<Set<string>>(new Set());

// 0.8.369: the themes are site content, loaded from the server; until they arrive (or if this site has none)
// the panel says so in one line and the rest of the builder works as before.
const { data: themeData, state: themesState } = useMonsterThemes();
const themes = computed<MonsterTheme[]>(() => themeData.value ?? []);
const themesNotice = computed(() => siteContentNotice(themesState.value, 'Monster themes'));

// Deep link (?theme= from a compendium entry): preselect the dropdown so the
// full option menu is already open — applying still takes explicit picks.
// Waits for the list, so a deep link opened before it loads still lands.
watch(themes, list => {
  if (store.pendingThemeId && list.some(t => t.id === store.pendingThemeId)) {
    selectedId.value = store.pendingThemeId;
    store.pendingThemeId = null;
  }
}, { immediate: true });
const withSkillMods = ref(true);
const justApplied = ref('');
const applyFailed = ref(false);

const theme = computed<MonsterTheme | null>(() =>
  themes.value.find(t => t.id === selectedId.value) ?? null);

const attackOptions = computed(() => theme.value?.options.filter(o => o.kind === 'attack') ?? []);
const utilityOptions = computed(() => theme.value?.options.filter(o => o.kind === 'utility') ?? []);

const appliedThemeTags = computed(() =>
  (store.monster.tags ?? []).filter(t => t.endsWith('(theme)')));

function pickTheme() {
  checked.value = new Set();
  justApplied.value = '';
}

function toggle(id: string) {
  const next = new Set(checked.value);
  if (next.has(id)) next.delete(id); else next.add(id);
  checked.value = next;
}

const pickSummary = computed(() => {
  const atk = attackOptions.value.filter(o => checked.value.has(o.id)).length;
  const util = utilityOptions.value.filter(o => checked.value.has(o.id)).length;
  return { atk, util };
});

/** The book's procedure is one attack + one utility — advisory, not a gate.
 *  Themes with a pickRule (attack-only menus, pact boons) opt out. */
const offBook = computed(() =>
  !theme.value?.pickRule &&
  checked.value.size > 0 && (pickSummary.value.atk !== 1 || pickSummary.value.util !== 1));

const grantsLeader = computed(() =>
  (theme.value?.options ?? []).some(o => o.leader && checked.value.has(o.id)));

function apply() {
  if (!theme.value || checked.value.size === 0) return;
  // Content is checked when it loads, so this does not throw; if it ever does, say so instead of breaking the page.
  try {
    applyMonsterTheme(store.monster as Monster, theme.value, [...checked.value], withSkillMods.value);
  } catch (e) {
    console.warn('Theme could not be applied:', (e as Error).message);
    applyFailed.value = true;
    setTimeout(() => { applyFailed.value = false; }, 4000);
    return;
  }
  justApplied.value = theme.value.name;
  checked.value = new Set();
  setTimeout(() => { justApplied.value = ''; }, 2500);
}
</script>

<template>
  <div class="theme-panel">
    <div class="thp-title">Monster Theme</div>
    <p class="thp-hint">Flavor a monster with a DMG2 theme: pick one attack and one utility power from the menu. The monster keeps its role and stats — themes add powers, not promotions.</p>

    <p v-if="themesNotice" class="thp-notice" data-testid="themes-notice">{{ themesNotice }}</p>
    <select v-else v-model="selectedId" class="thp-select" @change="pickTheme">
      <option value="" disabled>Choose a theme…</option>
      <option v-for="t in themes" :key="t.id" :value="t.id">{{ t.name }} ({{ t.source }})</option>
    </select>

    <template v-if="theme">
      <p class="thp-lore">{{ theme.lore }}</p>
      <p v-if="theme.bestFor" class="thp-meta">Best for: {{ theme.bestFor }}</p>
      <p v-if="theme.originChange" class="thp-meta">{{ theme.originChange }}</p>

      <label v-if="theme.skillMods" class="thp-skillmod">
        <input type="checkbox" v-model="withSkillMods" />
        <span>{{ theme.skillMods.text }}</span>
      </label>

      <p v-if="theme.baseline" class="thp-meta">Always applied: {{ theme.baseline.text }}</p>
      <p v-if="theme.pickRule" class="thp-meta">{{ theme.pickRule }}</p>

      <div v-if="attackOptions.length" class="thp-group">
        <div class="thp-group-title">Attack Powers <span v-if="!theme.pickRule" class="thp-pick-rule">pick one</span></div>
        <label v-for="o in attackOptions" :key="o.id" class="thp-option" :class="{ on: checked.has(o.id) }">
          <input type="checkbox" :checked="checked.has(o.id)" @change="toggle(o.id)" />
          <div class="thp-option-body">
            <div class="thp-option-name">{{ o.name }} <span v-if="o.leader" class="thp-leader-tag">grants Leader</span></div>
            <div class="thp-option-text">{{ themeOptionText(o, store.monster as Monster) }}</div>
            <div class="thp-option-guide">{{ o.guidance }}</div>
          </div>
        </label>
      </div>

      <div v-if="utilityOptions.length" class="thp-group">
        <div class="thp-group-title">{{ theme.pickRule ? 'Powers' : 'Utility Powers' }} <span v-if="!theme.pickRule" class="thp-pick-rule">pick one</span></div>
        <label v-for="o in utilityOptions" :key="o.id" class="thp-option" :class="{ on: checked.has(o.id) }">
          <input type="checkbox" :checked="checked.has(o.id)" @change="toggle(o.id)" />
          <div class="thp-option-body">
            <div class="thp-option-name">{{ o.name }} <span v-if="o.leader" class="thp-leader-tag">grants Leader</span></div>
            <div class="thp-option-text">{{ themeOptionText(o, store.monster as Monster) }}</div>
            <div class="thp-option-guide">{{ o.guidance }}</div>
          </div>
        </label>
      </div>

      <p v-if="offBook" class="thp-offbook">Book procedure is one attack + one utility — going off-menu is the DM’s call.</p>
      <p v-if="grantsLeader" class="thp-offbook">A leader power adds the Leader role to this monster (DMG2 p.104).</p>

      <button class="thp-apply" :disabled="checked.size === 0" @click="apply">
        Apply {{ checked.size || '' }} pick{{ checked.size === 1 ? '' : 's' }}
      </button>
    </template>

    <div v-if="applyFailed" class="thp-offbook">This theme could not be applied. Check the monster before saving.</div>
    <div v-if="justApplied" class="thp-status">✓ {{ justApplied }} applied — review the granted powers</div>
    <div v-if="appliedThemeTags.length" class="thp-badges">
      <span v-for="tag in appliedThemeTags" :key="tag" class="thp-badge">{{ tag.replace(' (theme)', '') }}</span>
    </div>
  </div>
</template>

<style scoped>
.theme-panel {
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.thp-title {
  font-size: var(--text-2xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted, #666);
}
.thp-notice { margin: 0; font-size: var(--text-2xs); color: var(--text-secondary, #aaa); }
.thp-hint { margin: 0; font-size: var(--text-2xs); line-height: 1.45; color: var(--text-muted, #777); }
.thp-select {
  width: 100%;
  padding: 5px 8px;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius);
  background: var(--bg-surface, #191c22);
  color: var(--text-primary, #e8e8e8);
  font-size: var(--text-xs);
}
.thp-lore { margin: 0; font-size: var(--text-2xs); font-style: italic; color: var(--text-secondary, #aaa); line-height: 1.45; }
.thp-meta { margin: 0; font-size: var(--text-2xs); color: var(--text-muted, #777); }
.thp-skillmod {
  display: flex; gap: 6px; align-items: baseline;
  font-size: var(--text-2xs); color: var(--text-secondary, #aaa); cursor: pointer;
}
.thp-group {
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius);
  padding: 6px 8px;
  display: flex; flex-direction: column; gap: 6px;
  max-height: 300px; overflow-y: auto;
}
.thp-group-title {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.05em; color: var(--accent-gold, #c4a35a);
  display: flex; justify-content: space-between; align-items: baseline;
}
.thp-pick-rule { font-weight: 500; text-transform: none; color: var(--text-muted, #777); }
.thp-option {
  display: flex; gap: 8px; align-items: flex-start;
  padding: 6px; border-radius: var(--border-radius); cursor: pointer;
  border: 1px solid transparent;
}
.thp-option:hover { background: var(--bg-hover, #1d2027); }
.thp-option.on { border-color: var(--accent-gold, #c4a35a); background: rgba(196,163,90,0.06); }
.thp-option input { margin-top: 2px; flex-shrink: 0; }
.thp-option-body { display: flex; flex-direction: column; gap: 3px; min-width: 0; }
.thp-option-name { font-size: var(--text-2xs); font-weight: 600; color: var(--text-primary, #e8e8e8); }
.thp-leader-tag {
  font-size: var(--text-3xs); font-weight: 600; color: var(--accent-gold, #c4a35a);
  border: 1px solid rgba(196,163,90,0.4); border-radius: var(--border-radius-sm); padding: 0 4px; margin-left: 4px;
}
.thp-option-text { font-size: var(--text-2xs); line-height: 1.45; color: var(--text-secondary, #aaa); }
.thp-option-guide { font-size: var(--text-3xs); line-height: 1.4; font-style: italic; color: var(--text-muted, #777); }
.thp-offbook { margin: 0; font-size: var(--text-3xs); color: var(--accent-gold, #c4a35a); }
.thp-apply {
  padding: 7px 10px;
  background: rgba(196,163,90,0.12);
  border: 1px solid rgba(196,163,90,0.4);
  border-radius: var(--border-radius);
  color: var(--accent-gold, #c4a35a);
  font-size: var(--text-xs); font-weight: 600; cursor: pointer;
}
.thp-apply:hover:not(:disabled) { background: rgba(196,163,90,0.2); }
.thp-apply:disabled { opacity: 0.45; cursor: not-allowed; }
.thp-status { font-size: var(--text-2xs); color: var(--accent-green, #6a5); }
.thp-badges { display: flex; flex-wrap: wrap; gap: 4px; }
.thp-badge {
  font-size: var(--text-3xs); font-weight: 600;
  padding: 1px 6px; border-radius: var(--border-radius-sm);
  background: rgba(120,140,220,0.12);
  border: 1px solid rgba(120,140,220,0.35);
  color: var(--text-secondary, #aab);
}
</style>
