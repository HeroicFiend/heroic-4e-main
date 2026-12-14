<script setup lang="ts">
/**
 * 0.8.349 (NdH8swQOtLS0NNu8FLss — "Obviously would need an override for campaign"): the campaign's
 * override for DM-only homebrew items (`settings.revealHomebrew`). The DM reveals every DM-only item of the packs
 * attached here and of their own packs, a whole pack, or single items; the campaign's players then see them in the
 * builder's Gear step, the sheet and the compendium like any other item. utils/homebrewVisibility.ts has the rule.
 */
import { ref, computed, onMounted } from 'vue';
import type { DeepReadonly } from 'vue';
import type { FirestoreCampaign, FirestoreHomebrewPack, FirestoreHomebrewEntry } from '@heroic4e/shared';
import { updateCampaignSettings } from '../../firebaseCampaigns.js';
import { entryIsDmOnly } from '../../utils/homebrewVisibility.js';
import { useAuthStore } from '../../stores/auth.js';

const props = defineProps<{ campaignId: string; campaign: DeepReadonly<FirestoreCampaign> }>();
const emit = defineEmits<{ (e: 'saved'): void }>();
const auth = useAuthStore();

const loading = ref(true);
const groups = ref<Array<{ pack: FirestoreHomebrewPack; items: FirestoreHomebrewEntry[] }>>([]);
const saving = ref(false);
const failed = ref(false);

const reveal = computed(() => props.campaign.settings.revealHomebrew ?? {});
const revealAll = computed(() => reveal.value.all === true);
const revealedPacks = computed(() => new Set(reveal.value.packIds ?? []));
const revealedEntries = computed(() => new Set(reveal.value.entryIds ?? []));

onMounted(async () => {
  try {
    const { listMyPacks, getHomebrewPack, listHomebrewEntries } = await import('../../firebaseHomebrew.js');
    const uid = auth.currentUser?.uid;
    const packs = new Map<string, FirestoreHomebrewPack>();
    if (uid) for (const p of await listMyPacks(uid).catch(() => [])) packs.set(p.id, p);
    for (const id of props.campaign.settings.allowedPackIds ?? []) {
      if (packs.has(id)) continue;
      const p = await getHomebrewPack(id).catch(() => null);
      if (p) packs.set(p.id, p);
    }
    const out: typeof groups.value = [];
    for (const pack of packs.values()) {
      const entries = await listHomebrewEntries(pack.id).catch(() => [] as FirestoreHomebrewEntry[]);
      const items = entries.filter(e => entryIsDmOnly(e, pack)).sort((a, b) => a.name.localeCompare(b.name));
      if (items.length) out.push({ pack, items });
    }
    groups.value = out.sort((a, b) => a.pack.name.localeCompare(b.pack.name));
  } finally {
    loading.value = false;
  }
});

async function write(next: { all?: boolean; packIds?: string[]; entryIds?: string[] }): Promise<void> {
  saving.value = true;
  failed.value = false;
  try {
    await updateCampaignSettings(props.campaignId, {
      ...props.campaign.settings,
      revealHomebrew: {
        all: next.all ?? revealAll.value,
        packIds: next.packIds ?? [...revealedPacks.value],
        entryIds: next.entryIds ?? [...revealedEntries.value],
      },
    });
    emit('saved');
  } catch {
    failed.value = true;
  } finally {
    saving.value = false;
  }
}

function togglePack(id: string): void {
  const s = new Set(revealedPacks.value);
  if (s.has(id)) s.delete(id); else s.add(id);
  void write({ packIds: [...s] });
}
function toggleEntry(packId: string, entryId: string): void {
  const key = `homebrew:${packId}:${entryId}`;
  const s = new Set(revealedEntries.value);
  if (s.has(key)) s.delete(key); else s.add(key);
  void write({ entryIds: [...s] });
}
</script>

<template>
  <div class="setting-group reveal-panel" data-testid="reveal-homebrew">
    <div class="group-header">
      <h4>Hidden Homebrew</h4>
      <p class="group-desc">Entries you've marked DM only (items, monsters, powers, races — any kind; or items through the pack's "hide items from players") can't be read by your players at all. Reveal them to this campaign's players here, or hand an item to a single character with "Give item" on the Overview tab.</p>
    </div>
    <div class="setting-row">
      <div class="setting-info">
        <span class="setting-label">Reveal everything hidden</span>
        <span class="setting-desc">Every DM-only entry in your own packs and in your packs attached to this campaign shows to its players.</span>
      </div>
      <label class="toggle-switch">
        <input type="checkbox" :checked="revealAll" :disabled="saving" @change="write({ all: !revealAll })" />
        <span class="toggle-slider" />
      </label>
    </div>
    <p v-if="loading" class="setting-desc">Reading your packs…</p>
    <p v-else-if="groups.length === 0" class="setting-desc">None of your packs has a DM-only entry yet.</p>
    <template v-else>
    <div v-for="g in groups" :key="g.pack.id" class="reveal-pack">
      <label class="reveal-line reveal-line--pack">
        <input type="checkbox" :checked="revealAll || revealedPacks.has(g.pack.id)" :disabled="revealAll || saving" @change="togglePack(g.pack.id)" />
        <strong>{{ g.pack.name }}</strong> <span class="setting-desc">— all {{ g.items.length }} hidden entr{{ g.items.length === 1 ? 'y' : 'ies' }}</span>
      </label>
      <label v-for="e in g.items" :key="e.id" class="reveal-line">
        <input type="checkbox"
          :checked="revealAll || revealedPacks.has(g.pack.id) || revealedEntries.has(`homebrew:${g.pack.id}:${e.id}`)"
          :disabled="revealAll || revealedPacks.has(g.pack.id) || saving"
          @change="toggleEntry(g.pack.id, e.id)" />
        {{ e.name }}<span v-if="e.category !== 'item'" class="setting-desc"> ({{ e.category }})</span>
      </label>
    </div>
    </template>
    <p v-if="failed" class="setting-desc reveal-error">Couldn't save — check your connection and that you're still this campaign's DM.</p>
    <p class="setting-desc">The site's security rules hold this: a player can only read a hidden entry of yours once this campaign reveals it. Only your own packs can be revealed here — a hidden entry in somebody else's pack stays theirs. A reveal reaches a player within a minute or so (or at their next page load).</p>
  </div>
</template>

<style scoped>
.setting-group { margin-bottom: 20px; padding-bottom: 16px; border-bottom: 1px solid var(--border-primary, #2a2d35); }
.group-header { margin-bottom: 10px; }
.group-header h4 { margin: 0; font-size: var(--text-base); font-weight: 700; color: var(--text-primary, #e8e8e8); }
.group-desc { margin: 2px 0 0; font-size: var(--text-xs); color: var(--text-muted, #888); }
.setting-row { display: flex; align-items: center; justify-content: space-between; padding: 8px 0; gap: 16px; }
.setting-info { flex: 1; }
.setting-label { display: block; font-size: var(--text-base); font-weight: 500; color: var(--text-primary, #e8e8e8); }
.setting-desc { display: block; font-size: var(--text-2xs); color: var(--text-muted, #888); line-height: 1.4; margin-top: 1px; }
.reveal-pack { margin: 8px 0; display: flex; flex-direction: column; gap: 2px; }
.reveal-line { display: flex; align-items: baseline; gap: 6px; font-size: var(--text-sm); padding-left: 18px; }
.reveal-line--pack { padding-left: 0; }
.reveal-line--pack .setting-desc { display: inline; }
.reveal-error { color: var(--accent-red); }
/* 0.8.365: 24px tall, the kit's smallest touch target (it was 22). */
.toggle-switch { position: relative; display: inline-block; width: 44px; height: 24px; flex-shrink: 0; cursor: pointer; }
.toggle-switch input { opacity: 0; width: 0; height: 0; }
.toggle-slider { position: absolute; inset: 0; background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444); border-radius: 24px; transition: all 0.2s; }
.toggle-slider::before { content: ''; position: absolute; height: 18px; width: 18px; left: 2px; bottom: 2px; background: var(--text-muted, #888); border-radius: 50%; transition: all 0.2s; }
.toggle-switch input:checked + .toggle-slider { background: var(--accent, #7b5ea7); border-color: var(--accent, #7b5ea7); }
.toggle-switch input:checked + .toggle-slider::before { transform: translateX(20px); background: #fff; }
</style>
