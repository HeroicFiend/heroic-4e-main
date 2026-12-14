<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { getHomebrewEntry, getHomebrewPack } from '../firebaseHomebrew.js';
import type { FirestoreHomebrewEntry, FirestoreHomebrewPack } from '@heroic4e/shared';
import MonsterStatBlock from '../components/monster/MonsterStatBlock.vue';
import { useMonsterExport } from '../composables/useMonsterExport.js';
import { useAuthStore } from '../stores/auth.js';
import { canViewHomebrewEntry, entryIsDmOnly } from '../utils/homebrewVisibility.js';
import { homebrewVisibilityContext, whenHomebrewVisibilityReady } from '../composables/homebrewVisibilityState.js';

const route = useRoute();
const router = useRouter();

const packId = route.params.packId as string;
const entryId = route.params.entryId as string;

const entry = ref<FirestoreHomebrewEntry | null>(null);
const pack = ref<FirestoreHomebrewPack | null>(null);
const loading = ref(true);
const notFound = ref(false);

/** 0.8.351 (H-GIFT2): resolves once sign-in has settled (a hard load restores it after mount), or after 8 s. */
function authSettled(): Promise<void> {
  const auth = useAuthStore();
  if (auth.isAuthReady) return Promise.resolve();
  return new Promise(resolve => {
    const timer = setTimeout(() => { stop(); resolve(); }, 8000);
    const stop = watch(() => auth.isAuthReady, (ready) => { if (ready) { clearTimeout(timer); stop(); resolve(); } });
  });
}

onMounted(async () => {
  try {
    // 0.8.351 (H-GIFT2): the rules decide a DM-only entry by WHO asks, so the read waits for sign-in to settle (an
    // anonymous read of a revealed entry is refused and used to read "Entry not found").
    await authSettled();
    const [e, p] = await Promise.all([
      getHomebrewEntry(packId, entryId),
      getHomebrewPack(packId).catch(() => null),
    ]);
    if (!e) { notFound.value = true; return; }
    // 0.8.349: a DM-only entry reads as not found to a reader no campaign lets see it (the owner always does).
    // 0.8.351: judged once the viewer's campaigns have loaded, not against the empty context of the first second.
    const viewer = useAuthStore().currentUser?.uid ?? null;
    if (p && p.ownerUid !== viewer && entryIsDmOnly(e, p)) {
      await whenHomebrewVisibilityReady();
      if (!canViewHomebrewEntry({ packId, entryId, ownerUid: p.ownerUid, dmOnly: true }, homebrewVisibilityContext.value)) {
        notFound.value = true;
        return;
      }
    }
    entry.value = e;
    pack.value = p;
  } catch {
    notFound.value = true;
  } finally {
    loading.value = false;
  }
});

// A builder stat block rides on 'monster' AND 'companion' entries (the Monster
// Builder's companion toggle saves under the companion category). The view
// only read the monster kind, so a companion's powers were reachable only by
// opening the editor (G9HYolsS6ytjAaeA4bUm).
const monsterData = computed(() => {
  if (entry.value?.category !== 'monster' && entry.value?.category !== 'companion') return null;
  try { return JSON.parse(entry.value.fields?.monsterData ?? ''); } catch { return null; }
});

/** Print this block through the same page encounter statblocks use — the
 *  block travels whole in sessionStorage, no compendium entry needed. */
function printBlock(): void {
  if (!monsterData.value || !entry.value) return;
  try {
    sessionStorage.setItem('h4e-print-homebrew', JSON.stringify({
      rows: [{ name: monsterData.value.name ?? entry.value.name, level: monsterData.value.level ?? entry.value.level ?? 1, qty: 1, monsterData: entry.value.fields?.monsterData }],
    }));
  } catch { /* storage full — the print page shows its empty state */ }
  router.push({ path: '/print/statblocks', query: { src: 'homebrew' } });
}

function openInBuilder(): void {
  router.push({ path: '/monster-builder', query: { pack: packId, entry: entryId } });
}

// 0.8.362 (aS91guVB): an official item's page has "Add to Character" (EntryDetailPage.vue); a homebrew
// item opens HERE, which had none. Same deep link, with the homebrew id the Gear step's pickers use — the builder's
// add reads it from the pack (stores/builder-v3.ts addHomebrewEquipmentById).
const isItem = computed(() => entry.value?.category === 'item');
function addToCharacter(): void {
  router.push({ path: '/builder', query: { addEquip: `homebrew:${packId}:${entryId}` } });
}
/** The item's printed lines (Property, Power, Weapon…) — the page showed only the description and flavor. */
const itemFields = computed<Array<[string, string]>>(() => {
  if (!isItem.value) return [];
  const f = entry.value?.fields ?? {};
  return Object.entries(f)
    .filter(([k, v]) => !k.startsWith('_') && typeof v === 'string' && v.trim() && !['Template', 'Element Type', 'monsterData'].includes(k))
    .map(([k, v]) => [k, String(v).trim()] as [string, string]);
});

// Roll20 macros for a homebrew block — the same export the compendium monster page offers
// (a user, D&D Discord).
const { copyLabel: monsterCopyLabel, copyRoll20Macros, downloadRoll20Macros } = useMonsterExport();
</script>

<template>
  <div class="entry-view-page">
    <div v-if="loading" class="state-msg"><UiLoading /></div>

    <div v-else-if="notFound" class="state-msg">
      Entry not found.
      <router-link to="/homebrew">← Back to Homebrew</router-link>
    </div>

    <template v-else-if="entry">
      <div class="breadcrumb">
        <router-link to="/homebrew">Homebrew</router-link>
        <span>›</span>
        <router-link :to="`/homebrew/${packId}`">{{ pack?.name ?? 'Pack' }}</router-link>
        <span>›</span>
        <span>{{ entry.name }}</span>
      </div>

      <!-- Monster: full stat block -->
      <MonsterStatBlock v-if="monsterData" :monster="monsterData" />

      <!-- Other entry types: generic display -->
      <div v-else class="entry-generic">
        <h1 class="entry-title">{{ entry.name }}</h1>
        <div v-if="entry.shortDescription" class="entry-subtitle">{{ entry.shortDescription }}</div>
        <dl v-if="itemFields.length" class="entry-fields">
          <template v-for="[k, v] in itemFields" :key="k"><dt>{{ k }}</dt><dd>{{ v }}</dd></template>
        </dl>
        <div v-if="entry.description" class="entry-body">{{ entry.description }}</div>
        <div v-if="entry.rulesText" class="entry-body">{{ entry.rulesText }}</div>
        <div v-if="entry.flavor" class="entry-flavor">"{{ entry.flavor }}"</div>
      </div>

      <div class="entry-footer">
        <button class="back-btn" @click="router.back()">← Back</button>
        <button v-if="isItem" class="back-btn add-btn" title="Add this item to the character you are building" @click="addToCharacter">+ Add to Character</button>
        <template v-if="monsterData">
          <button class="back-btn" title="Print this stat block (opens the print page)" @click="printBlock"><UiGlyph name="printer" /> Print stat block</button>
          <button class="back-btn" title="Open this block in the Monster Builder" @click="openInBuilder">Open in Monster Builder</button>
          <button
            class="back-btn"
            title="Copy this monster as Roll20 chat macros plus a stat block for the Bio &amp; Info tab (free games — no API script)"
            @click="copyRoll20Macros(monsterData)"
          >⧉ {{ monsterCopyLabel() }}</button>
          <button
            class="back-btn"
            title="Download the same macros as a text file (use this if your browser blocks the clipboard)"
            @click="downloadRoll20Macros(monsterData)"
          >↓ Download</button>
        </template>
      </div>
    </template>
  </div>
</template>

<style scoped>
.entry-view-page {
  max-width: 800px; margin: 0 auto; padding: 24px 16px;
  display: flex; flex-direction: column; gap: 16px;
}
.state-msg { text-align: center; padding: 60px; color: var(--text-muted, #888); }
.state-msg a { color: var(--accent-light, #9e7fcb); margin-left: 8px; }

.breadcrumb {
  display: flex; align-items: center; gap: 6px;
  font-size: var(--text-sm); color: var(--text-muted, #888);
}
.breadcrumb a { color: var(--accent-light, #9e7fcb); text-decoration: none; }
.breadcrumb a:hover { text-decoration: underline; }

.entry-generic {
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-md); padding: 20px 24px; display: flex; flex-direction: column; gap: 8px;
}
.entry-title { margin: 0; font-size: var(--text-2xl); font-weight: 700; color: var(--text-primary, #e8e8e8); }
.entry-subtitle { font-size: var(--text-base); color: var(--text-muted, #888); }
.entry-body { font-size: var(--text-base); color: var(--text-secondary, #ccc); line-height: 1.6; white-space: pre-wrap; }
.entry-flavor { font-style: italic; font-size: var(--text-sm); color: var(--text-muted, #888); border-left: 2px solid var(--border-color, #444); padding-left: 10px; }

.entry-fields { display: grid; grid-template-columns: max-content 1fr; gap: 4px 12px; margin: 4px 0; font-size: var(--text-sm); }
.entry-fields dt { color: var(--text-muted, #888); font-weight: 600; }
.entry-fields dd { margin: 0; color: var(--text-secondary, #ccc); white-space: pre-wrap; overflow-wrap: anywhere; }
.entry-footer { display: flex; flex-wrap: wrap; gap: 8px; }
.add-btn { border-color: var(--accent-gold, #c4a35a); color: var(--accent-gold, #c4a35a); }
.back-btn {
  padding: 6px 16px; border: 1px solid var(--border-color, #444); border-radius: var(--border-radius);
  background: none; color: var(--text-secondary, #aaa); font-size: var(--text-sm); cursor: pointer;
}
.back-btn:hover { background: var(--bg-hover, #252830); color: var(--text-primary, #e8e8e8); }
</style>
