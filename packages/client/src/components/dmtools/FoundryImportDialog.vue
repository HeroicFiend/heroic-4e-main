<script setup lang="ts">
/**
 * FoundryImportDialog — Campaign Migration Kit phase 1 (BETA).
 *
 * Consumes the JSON from the Foundry export macro (docs/foundry-export-
 * macro.md): NPCs → a homebrew monster pack, journals → a campaign's
 * wiki (DM-only), scenes → map shells in My Maps (walls/doors/lights;
 * Foundry keeps images as local file paths, so backgrounds re-attach in
 * the editor or via the original UVTT). PCs and hazards are counted, not
 * imported — Foundry carries no build provenance, and we say so.
 */
import { ref, computed, watch } from 'vue';
import type { FoundryImportResult } from '../../utils/foundryImport.js';
import { useAuthStore } from '../../stores/auth.js';
import { listMyPacks, createHomebrewPack, saveHomebrewEntry } from '../../firebaseHomebrew.js';
import { listMyCampaigns, saveJournalEntry } from '../../firebaseCampaigns.js';
import type { FirestoreCampaign } from '@heroic4e/shared';

const props = defineProps<{ modelValue: boolean; result: FoundryImportResult | null }>();
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void; (e: 'imported'): void }>();

const auth = useAuthStore();
const doMonsters = ref(true);
const doJournals = ref(false);
const doScenes = ref(true);
const campaignId = ref('');
const myCampaigns = ref<FirestoreCampaign[]>([]);
const busy = ref(false);
const progress = ref('');
const done = ref(false);
const errors = ref<string[]>([]);

const r = computed(() => props.result);

watch(() => props.modelValue, async (open) => {
  if (!open) return;
  done.value = false; errors.value = [...(r.value?.errors ?? [])]; progress.value = '';
  doJournals.value = false; campaignId.value = '';
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  try {
    myCampaigns.value = (await listMyCampaigns(uid)).filter(c => c.dmUid === uid);
  } catch { myCampaigns.value = []; }
});

function close(): void { if (!busy.value) emit('update:modelValue', false); }

async function runImport(): Promise<void> {
  const res = r.value;
  const uid = auth.currentUser?.uid;
  if (!res || !uid || busy.value) return;
  busy.value = true;

  try {
    if (doMonsters.value && res.monsters.length > 0) {
      progress.value = 'Creating homebrew pack…';
      const packName = `Foundry: ${res.worldTitle}`.slice(0, 60);
      const existing = (await listMyPacks(uid)).find(p => p.name === packName);
      const username = auth.userProfile?.username || auth.userProfile?.displayName
        || auth.currentUser?.displayName || 'user';
      const packId = existing?.id ?? await createHomebrewPack(uid, username, {
        name: packName,
        description: `Imported from the Foundry world "${res.worldTitle}".`,
        visibility: 'private',
        tags: ['foundry'],
      });
      let i = 0;
      for (const m of res.monsters) {
        i++;
        progress.value = `Monsters ${i}/${res.monsters.length}: ${m.name}`;
        try {
          const monster = { ...m, sourcePackId: packId };
          await saveHomebrewEntry(packId, null, {
            name: monster.name,
            category: 'monster',
            level: monster.level,
            tier: monster.level <= 10 ? 'heroic' : monster.level <= 20 ? 'paragon' : 'epic',
            keywords: monster.keywords,
            shortDescription: `Level ${monster.level} ${monster.groupRole} ${monster.role}`,
            fields: { monsterData: JSON.stringify(monster) },
            description: '',
            rulesText: null, actionType: null, powerUsage: null, powerType: null,
            attackType: null, className: null,
            displayText: `${monster.name} — Level ${monster.level} ${monster.role}`,
            magicItemType: null, rarity: null, itemSlot: null, goldCost: null,
            printPrereqs: null, flavor: null,
          });
        } catch (e) { errors.value.push(`Monster "${m.name}": ${String(e).slice(0, 120)}`); }
      }
    }

    if (doScenes.value && res.scenes.length > 0) {
      const { buildImportedMapStore } = await import('../../utils/mapImport.js');
      const { serializeMapState, createEditorMap } = await import('../../api/editorMaps.js');
      let i = 0;
      for (const sc of res.scenes) {
        i++;
        progress.value = `Maps ${i}/${res.scenes.length}: ${sc.name}`;
        try {
          const data = serializeMapState(buildImportedMapStore({
            name: `${sc.name} (Foundry)`,
            createdBy: uid,
            gridWidth: sc.gridWidth,
            gridHeight: sc.gridHeight,
            backgroundImageUrl: null,
            walls: sc.walls, doors: sc.doors, lights: sc.lights,
          }));
          await createEditorMap(data);
        } catch (e) { errors.value.push(`Scene "${sc.name}": ${String(e).slice(0, 120)}`); }
      }
    }

    if (doJournals.value && campaignId.value) {
      let i = 0;
      for (const page of res.journals) {
        i++;
        progress.value = `Journals ${i}/${res.journals.length}: ${page.title}`;
        try {
          await saveJournalEntry(campaignId.value, {
            title: page.title, category: page.category, text: page.text,
            visibleToPlayers: false,
          });
        } catch (e) { errors.value.push(`Page "${page.title}": ${String(e).slice(0, 120)}`); }
      }
    }

    progress.value = '';
    done.value = true;
    emit('imported');
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <Teleport to="body">
    <div v-if="modelValue && r" class="fvi-backdrop" @click.self="close">
      <div class="fvi-modal" role="dialog" aria-label="Import Foundry world">
        <div class="fvi-header">
          <h3>Import “{{ r.worldTitle }}” <span class="fvi-beta">beta</span></h3>
          <button class="fvi-close" aria-label="Close" :disabled="busy" @click="close">✕</button>
        </div>

        <div v-if="!done" class="fvi-body">
          <p v-if="r.systemId && r.systemId !== 'dnd4e'" class="fvi-warn">
            This world uses the “{{ r.systemId }}” system — the importer is built for the dnd4e system; results may be thin.
          </p>
          <p class="fvi-lede">Pick what to bring over. Nothing is overwritten.</p>

          <label v-if="r.monsters.length" class="fvi-opt">
            <input v-model="doMonsters" type="checkbox" :disabled="busy" />
            <span><b>{{ r.monsters.length }} monsters (NPCs)</b> → a homebrew pack “Foundry: {{ r.worldTitle }}” — printed numbers kept verbatim</span>
          </label>
          <label v-if="r.scenes.length" class="fvi-opt">
            <input v-model="doScenes" type="checkbox" :disabled="busy" />
            <span><b>{{ r.scenes.length }} scenes</b> → maps in My Maps with walls, doors, and lights. Foundry stores map images as local files, so backgrounds arrive empty — re-attach the art in the editor, or import the original Dungeondraft/UVTT file instead.</span>
          </label>
          <div v-if="r.journals.length && myCampaigns.length" class="fvi-story">
            <label class="fvi-opt">
              <input v-model="doJournals" type="checkbox" :disabled="busy" />
              <span><b>{{ r.journals.length }} journal pages</b> → a campaign’s wiki, DM-only</span>
            </label>
            <select v-if="doJournals" v-model="campaignId" class="fvi-select" :disabled="busy">
              <option value="" disabled>Choose a campaign you run…</option>
              <option v-for="c in myCampaigns" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
          </div>
          <p v-else-if="r.journals.length" class="fvi-note">
            {{ r.journals.length }} journal pages found — create a campaign first to import them into its wiki.
          </p>

          <p class="fvi-note">
            Not imported: {{ r.skipped.pcs }} player character(s) — Foundry sheets carry final numbers but not the build,
            so PCs re-enter through the builder or a .dnd4e file{{ r.skipped.hazards ? `; ${r.skipped.hazards} hazard(s) (trap designer import coming)` : '' }}.
          </p>

          <div class="fvi-actions">
            <button class="fvi-btn" :disabled="busy" @click="close">Cancel</button>
            <button class="fvi-btn fvi-btn--primary" :disabled="busy || (doJournals && !campaignId)" @click="runImport">
              {{ busy ? 'Importing…' : 'Import' }}
            </button>
          </div>
          <p v-if="progress" class="fvi-progress">{{ progress }}</p>
        </div>

        <div v-else class="fvi-body">
          <p class="fvi-lede"><UiGlyph name="circle-check" /> Import finished.</p>
          <ul v-if="errors.length" class="fvi-errors">
            <li v-for="(e, i) in errors" :key="i">{{ e }}</li>
          </ul>
          <p v-else class="fvi-note">Everything imported cleanly.</p>
          <div class="fvi-actions">
            <button class="fvi-btn fvi-btn--primary" @click="emit('update:modelValue', false)">Done</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.fvi-backdrop {
  position: fixed; inset: 0; background: rgba(0, 0, 0, 0.6); z-index: 1200;
  display: flex; align-items: center; justify-content: center; padding: var(--space-4);
}
.fvi-modal {
  background: var(--bg-secondary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md); width: min(560px, 100%);
  max-height: min(85vh, 760px); display: flex; flex-direction: column;
}
.fvi-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border-primary);
}
.fvi-header h3 { margin: 0; font-size: var(--text-base); color: var(--text-accent); }
.fvi-beta {
  font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.06em;
  color: var(--accent-purple, #9b6dd9); border: 1px solid currentColor;
  border-radius: var(--border-radius-sm); padding: 0 5px; margin-left: 6px; vertical-align: middle;
}
.fvi-close { background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: var(--text-base); }
.fvi-body { padding: var(--space-4); overflow-y: auto; display: flex; flex-direction: column; gap: var(--space-3); }
.fvi-lede { margin: 0; color: var(--text-primary); font-size: var(--text-sm); }
.fvi-warn { margin: 0; color: var(--accent-red, #d95b5b); font-size: var(--text-sm); }
.fvi-opt { display: flex; gap: var(--space-2); align-items: flex-start; font-size: var(--text-sm); color: var(--text-primary); cursor: pointer; }
.fvi-opt input { margin-top: 3px; }
.fvi-story { display: flex; flex-direction: column; gap: var(--space-2); }
.fvi-select {
  background: var(--bg-primary); color: var(--text-primary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  padding: var(--space-1) var(--space-2); font-size: var(--text-sm); margin-left: 24px;
}
.fvi-note { margin: 0; color: var(--text-muted); font-size: var(--text-xs); }
.fvi-actions { display: flex; justify-content: flex-end; gap: var(--space-2); margin-top: var(--space-2); }
.fvi-btn {
  background: var(--bg-primary); color: var(--text-primary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  padding: var(--space-1) var(--space-3); cursor: pointer; font-size: var(--text-sm);
}
.fvi-btn--primary { background: var(--accent-gold); color: var(--accent-ink); border-color: var(--accent-gold); font-weight: 600; }
.fvi-btn:disabled { opacity: 0.5; cursor: default; }
.fvi-progress { margin: 0; color: var(--text-muted); font-size: var(--text-xs); font-variant-numeric: tabular-nums; }
.fvi-errors { margin: 0; padding-left: var(--space-4); color: var(--accent-red, #d95b5b); font-size: var(--text-xs); }
</style>
