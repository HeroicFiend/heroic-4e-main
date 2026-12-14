<script setup lang="ts">
/**
 * ScenePlanPanel — game night's script, in the VTT (roadmap B1 MVP).
 * Reads the plan the DM wrote on the dashboard; the next pending scene
 * is spotlighted. Run actions are deliberately one-tap-each (load map,
 * read aloud, open the panel holding the linked encounter/challenge) —
 * NO auto-spawn in the MVP: a mis-tap dumping twelve kobolds mid-scene
 * is worse than one extra tap in the Enc panel.
 */
import { ref, computed, onMounted } from 'vue';
import type { FirestorePlannedScene } from '@heroic4e/shared';
import { listScenePlan, setSceneStatus } from '../../firebaseCampaigns.js';

const props = defineProps<{ campaignId: string }>();
const emit = defineEmits<{
  (e: 'load-map', mapId: string, mapName: string): void;
  (e: 'read-aloud', text: string): void;
  (e: 'open-panel', panel: 'encounter' | 'challenge', refName: string): void;
  /** Full run (B1-full): map + read-aloud + spawn the saved encounter and
   *  trap in one confirmed click. */
  (e: 'run-scene', scene: FirestorePlannedScene): void;
}>();

const scenes = ref<FirestorePlannedScene[]>([]);
const loading = ref(true);

onMounted(refresh);
async function refresh(): Promise<void> {
  loading.value = true;
  try { scenes.value = await listScenePlan(props.campaignId); } catch { /* keep last */ }
  loading.value = false;
}

const nextPendingId = computed(() => scenes.value.find(s => s.status === 'pending')?.id ?? null);

async function markDone(s: FirestorePlannedScene): Promise<void> {
  await setSceneStatus(props.campaignId, s.id, s.status === 'done' ? 'pending' : 'done');
  await refresh();
}
</script>

<template>
  <div class="scp">
    <div class="scp-head">
      <h4>Session Plan</h4>
      <button class="scp-refresh" title="Reload the plan" @click="refresh">↻</button>
    </div>

    <p v-if="!loading && scenes.length === 0" class="scp-empty">
      No scenes planned. Script the night on the campaign dashboard —
      Session Plan, on the overview tab.
    </p>

    <div
      v-for="(s, i) in scenes" :key="s.id"
      class="scp-scene"
      :class="{ 'scp-scene--done': s.status === 'done', 'scp-scene--next': s.id === nextPendingId }"
    >
      <div class="scp-row">
        <span class="scp-title">{{ i + 1 }}. {{ s.title }}</span>
        <span v-if="s.id === nextPendingId" class="scp-next-chip">next</span>
        <button class="scp-done" :title="s.status === 'done' ? 'Mark pending' : 'Mark done'" @click="markDone(s)">
          <UiGlyph :name="s.status === 'done' ? 'circle-check' : 'square'" />
        </button>
      </div>
      <p v-if="s.notes" class="scp-notes">{{ s.notes }}</p>
      <div class="scp-actions">
        <button
          v-if="s.mapId || s.encounterId || s.readAloud || s.trapId"
          class="scp-act scp-act--run"
          title="Load the map, send the read-aloud, and spawn the saved encounter and trap in one go (asks first)"
          @click="emit('run-scene', s)"
        ><UiGlyph name="play" /> Run scene</button>
        <button v-if="s.mapId" class="scp-act" @click="emit('load-map', s.mapId, s.mapName ?? 'map')">
          <UiGlyph name="map" /> Load {{ s.mapName ?? 'map' }}
        </button>
        <button v-if="s.readAloud" class="scp-act" @click="emit('read-aloud', s.readAloud)">
          <UiGlyph name="scroll-text" /> Read aloud
        </button>
        <button v-if="s.encounterName" class="scp-act" @click="emit('open-panel', 'encounter', s.encounterName)">
          <UiGlyph name="swords" /> {{ s.encounterName }}
        </button>
        <button v-if="s.challengeName" class="scp-act" @click="emit('open-panel', 'challenge', s.challengeName)">
          <UiGlyph name="dices" /> {{ s.challengeName }}
        </button>
        <span v-if="s.trapName" class="scp-trap" title="Trap in this scene — its stat block is in the Encounter Builder's Trap Designer"><UiGlyph name="skull" /> {{ s.trapName }}</span>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The sidebar host is overflow:hidden — without a scroll here, plan
 * content below the fold was simply unreachable ("presumes a
 * railroad"). Scroll the whole panel; jump anywhere. */
.scp { padding: var(--space-2) var(--space-3); display: flex; flex-direction: column; gap: var(--space-2); font-size: var(--text-base); flex: 1; min-height: 0; overflow-y: auto; }

.scp-head { display: flex; align-items: center; justify-content: space-between; }
.scp-head h4 { margin: 0; font-size: var(--text-base); }

.scp-refresh { background: none; border: none; color: var(--text-secondary); cursor: pointer; }

.scp-empty { color: var(--text-muted, #a2a2a0); font-size: var(--text-sm); }

.scp-scene {
  border: 1px solid var(--border-primary);
  border-left: 3px solid var(--border-primary);
  border-radius: var(--border-radius);
  padding: var(--space-2);
}

.scp-scene--next { border-left-color: var(--accent); }
.scp-scene--done { opacity: 0.5; border-left-color: var(--accent-green); }

.scp-row { display: flex; align-items: center; gap: var(--space-2); }
.scp-title { flex: 1; font-weight: 600; }

.scp-next-chip {
  background: var(--accent);
  color: var(--accent-ink);
  border-radius: 999px;
  font-size: var(--text-3xs);
  padding: 0 7px;
  text-transform: uppercase;
  letter-spacing: 0.05em;
}

.scp-done { background: none; border: none; cursor: pointer; padding: 0; }

.scp-notes { margin: var(--space-1) 0 0; font-size: var(--text-xs); color: var(--text-muted, #a2a2a0); white-space: pre-wrap; }

.scp-actions { display: flex; flex-wrap: wrap; gap: var(--space-1); margin-top: var(--space-1); }

.scp-act--run { border-color: var(--accent-gold, #c9a227); color: var(--accent-gold, #c9a227); font-weight: 700; }

.scp-act {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: 2px var(--space-2);
  font-size: var(--text-xs);
  cursor: pointer;
}

.scp-act:hover { border-color: var(--accent); }

.scp-trap { font-size: var(--text-xs); color: var(--text-secondary); padding: 2px var(--space-1); }
</style>
