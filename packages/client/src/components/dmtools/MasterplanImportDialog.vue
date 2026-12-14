<script setup lang="ts">
/**
 * MasterplanImportDialog — the v2 project import (roadmap B2).
 *
 * Shows what a parsed .masterplan PROJECT contains and writes the pieces
 * the DM opts into:
 *   monsters   → a homebrew pack named after the adventure
 *   encounters → Encounter Builder prep docs
 *   traps/challenges → prep docs (same as the v1 library path)
 *   story      → a campaign's journal (DM-only pages) — needs a campaign
 *                the user runs; hidden when they have none.
 * Saves run sequentially with a progress counter; partial failures are
 * collected and reported, never silently dropped.
 */
import { ref, computed, watch } from 'vue';
import type { MasterplanProjectV2 } from '../../utils/masterplanImportV2.js';
import type { ImportedTrapPayload } from '../../utils/masterplanImport.js';
import { useAuthStore } from '../../stores/auth.js';
import { listMyPacks, createHomebrewPack, saveHomebrewEntry } from '../../firebaseHomebrew.js';
import { savePrepDoc } from '../../firebase.js';
import { listMyCampaigns, saveJournalEntry } from '../../firebaseCampaigns.js';
import type { FirestoreCampaign } from '@heroic4e/shared';

const props = defineProps<{ modelValue: boolean; result: MasterplanProjectV2 | null }>();
const emit = defineEmits<{ (e: 'update:modelValue', v: boolean): void; (e: 'imported'): void }>();

const auth = useAuthStore();

const doMonsters = ref(true);
const doEncounters = ref(true);
const doTraps = ref(true);
const doChallenges = ref(true);
const doStory = ref(false);
const campaignId = ref('');
const myCampaigns = ref<FirestoreCampaign[]>([]);
const busy = ref(false);
const progress = ref('');
const done = ref(false);
const errors = ref<string[]>([]);

const r = computed(() => props.result);

watch(() => props.modelValue, async (open) => {
  if (!open) return;
  done.value = false; errors.value = []; progress.value = '';
  doStory.value = false; campaignId.value = '';
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  try {
    // Journal writes are DM-only — offer only campaigns this user runs.
    myCampaigns.value = (await listMyCampaigns(uid)).filter(c => c.dmUid === uid);
  } catch { myCampaigns.value = []; }
});

function close(): void {
  if (!busy.value) emit('update:modelValue', false);
}

async function runImport(): Promise<void> {
  const res = r.value;
  const uid = auth.currentUser?.uid;
  if (!res || !uid || busy.value) return;
  busy.value = true; errors.value = [];
  let doneCount = 0;
  const step = (label: string) => { progress.value = label; };

  try {
    if (doMonsters.value && res.monsters.length > 0) {
      step('Creating homebrew pack…');
      const packName = `Masterplan: ${res.name}`.slice(0, 60);
      const existing = (await listMyPacks(uid)).find(p => p.name === packName);
      const username = auth.userProfile?.username || auth.userProfile?.displayName
        || auth.currentUser?.displayName || 'user';
      const packId = existing?.id ?? await createHomebrewPack(uid, username, {
        name: packName,
        description: `Imported from the Masterplan project "${res.name}".`,
        visibility: 'private',
        tags: ['masterplan'],
      });
      for (const m of res.monsters) {
        doneCount++;
        step(`Monsters ${doneCount}/${res.monsters.length}: ${m.name}`);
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

    if (doEncounters.value) {
      let i = 0;
      for (const enc of res.encounters) {
        i++;
        step(`Encounters ${i}/${res.encounters.length}: ${enc.name}`);
        try {
          await savePrepDoc(uid, 'encounter', null, {
            name: enc.name,
            payload: {
              name: enc.name, partySize: enc.partySize, partyLevel: enc.partyLevel,
              notes: enc.notes, roster: enc.roster,
            },
          });
        } catch (e) { errors.value.push(`Encounter "${enc.name}": ${String(e).slice(0, 120)}`); }
      }
    }

    if (doTraps.value) {
      for (const t of res.traps as ImportedTrapPayload[]) {
        step(`Trap: ${t.name}`);
        try {
          await savePrepDoc(uid, 'trap', null, { name: t.name, payload: t as unknown as Record<string, unknown> });
        } catch (e) { errors.value.push(`Trap "${t.name}": ${String(e).slice(0, 120)}`); }
      }
    }
    if (doChallenges.value) {
      for (const c of res.challenges) {
        step(`Challenge: ${c.name}`);
        try {
          await savePrepDoc(uid, 'skillChallenge', null, { name: c.name, payload: c.payload });
        } catch (e) { errors.value.push(`Challenge "${c.name}": ${String(e).slice(0, 120)}`); }
      }
    }

    if (doStory.value && campaignId.value) {
      let i = 0;
      for (const page of res.story) {
        i++;
        step(`Story ${i}/${res.story.length}: ${page.title}`);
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
    <div v-if="modelValue && r" class="mpi-backdrop" @click.self="close">
      <div class="mpi-modal" role="dialog" aria-label="Import Masterplan project">
        <div class="mpi-header">
          <h3>Import “{{ r.name }}”</h3>
          <button class="mpi-close" aria-label="Close" :disabled="busy" @click="close">✕</button>
        </div>

        <div v-if="!done" class="mpi-body">
          <p class="mpi-lede">Pick what to bring over. Nothing is overwritten — everything lands as new saves you can edit or delete.</p>

          <label v-if="r.monsters.length" class="mpi-opt">
            <input v-model="doMonsters" type="checkbox" :disabled="busy" />
            <span><b>{{ r.monsters.length }} monsters &amp; NPCs</b> → a homebrew pack “Masterplan: {{ r.name }}” (printed stat blocks kept verbatim)</span>
          </label>
          <label v-if="r.encounters.length" class="mpi-opt">
            <input v-model="doEncounters" type="checkbox" :disabled="busy" />
            <span><b>{{ r.encounters.length }} encounters</b> → your Encounter Builder saves (rosters, counts, and DM notes)</span>
          </label>
          <label v-if="r.traps.length" class="mpi-opt">
            <input v-model="doTraps" type="checkbox" :disabled="busy" />
            <span><b>{{ r.traps.length }} traps</b> → your saved traps</span>
          </label>
          <label v-if="r.challenges.length" class="mpi-opt">
            <input v-model="doChallenges" type="checkbox" :disabled="busy" />
            <span><b>{{ r.challenges.length }} skill challenges</b> → your saved challenges</span>
          </label>

          <div v-if="r.story.length && myCampaigns.length" class="mpi-story">
            <label class="mpi-opt">
              <input v-model="doStory" type="checkbox" :disabled="busy" />
              <span><b>{{ r.story.length }} story pages</b> (plot points, read-alouds, encyclopedia) → a campaign’s wiki, DM-only</span>
            </label>
            <select v-if="doStory" v-model="campaignId" class="mpi-select" :disabled="busy">
              <option value="" disabled>Choose a campaign you run…</option>
              <option v-for="c in myCampaigns" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
          </div>
          <p v-else-if="r.story.length" class="mpi-note">
            {{ r.story.length }} story pages found — create a campaign first to import them into its wiki.
          </p>

          <p v-if="r.skipped.tiles || r.skipped.regionalMaps" class="mpi-note">
            Not imported yet: {{ r.skipped.tiles }} tile maps, {{ r.skipped.regionalMaps }} regional maps
            ({{ r.skipped.magicItems }} magic items, {{ r.skipped.heroes }} PCs also skipped — items and PCs
            live in the compendium and builder here).
          </p>

          <div class="mpi-actions">
            <button class="mpi-btn" :disabled="busy" @click="close">Cancel</button>
            <button class="mpi-btn mpi-btn--primary" :disabled="busy || (doStory && !campaignId)" @click="runImport">
              {{ busy ? 'Importing…' : 'Import' }}
            </button>
          </div>
          <p v-if="progress" class="mpi-progress">{{ progress }}</p>
        </div>

        <div v-else class="mpi-body">
          <p class="mpi-lede"><UiGlyph name="circle-check" /> Import finished.</p>
          <ul v-if="errors.length" class="mpi-errors">
            <li v-for="(e, i) in errors" :key="i">{{ e }}</li>
          </ul>
          <p v-else class="mpi-note">Everything imported cleanly. Monsters are in your homebrew packs; encounters, traps, and challenges are in your DM Tools saves{{ doStory && campaignId ? '; story pages are in your campaign wiki' : '' }}.</p>
          <div class="mpi-actions">
            <button class="mpi-btn mpi-btn--primary" @click="emit('update:modelValue', false)">Done</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.mpi-backdrop {
  position: fixed; inset: 0; background: rgba(0, 0, 0, 0.6); z-index: 1200;
  display: flex; align-items: center; justify-content: center; padding: var(--space-4);
}
.mpi-modal {
  background: var(--bg-secondary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md); width: min(560px, 100%);
  max-height: min(85vh, 760px); display: flex; flex-direction: column;
}
.mpi-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border-primary);
}
.mpi-header h3 { margin: 0; font-size: var(--text-base); color: var(--text-accent); }
.mpi-close { background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: var(--text-base); }
.mpi-body { padding: var(--space-4); overflow-y: auto; display: flex; flex-direction: column; gap: var(--space-3); }
.mpi-lede { margin: 0; color: var(--text-primary); font-size: var(--text-sm); }
.mpi-opt { display: flex; gap: var(--space-2); align-items: flex-start; font-size: var(--text-sm); color: var(--text-primary); cursor: pointer; }
.mpi-opt input { margin-top: 3px; }
.mpi-story { display: flex; flex-direction: column; gap: var(--space-2); }
.mpi-select {
  background: var(--bg-primary); color: var(--text-primary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  padding: var(--space-1) var(--space-2); font-size: var(--text-sm); margin-left: 24px;
}
.mpi-note { margin: 0; color: var(--text-muted); font-size: var(--text-xs); }
.mpi-actions { display: flex; justify-content: flex-end; gap: var(--space-2); margin-top: var(--space-2); }
.mpi-btn {
  background: var(--bg-primary); color: var(--text-primary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  padding: var(--space-1) var(--space-3); cursor: pointer; font-size: var(--text-sm);
}
.mpi-btn--primary { background: var(--accent-gold); color: var(--accent-ink); border-color: var(--accent-gold); font-weight: 600; }
.mpi-btn:disabled { opacity: 0.5; cursor: default; }
.mpi-progress { margin: 0; color: var(--text-muted); font-size: var(--text-xs); font-variant-numeric: tabular-nums; }
.mpi-errors { margin: 0; padding-left: var(--space-4); color: var(--accent-red, #d95b5b); font-size: var(--text-xs); }
</style>
