<script setup lang="ts">
import { ref, computed } from 'vue';
import { useMonsterBuilderStore } from '../../stores/monsterBuilder.js';
import { useFirebaseAuth } from '../../firebase.js';
import { saveHomebrewEntry, listMyPacks, createHomebrewPack } from '../../firebaseHomebrew.js';
import type { FirestoreHomebrewPack } from '@heroic4e/shared';
import { useAuthStore } from '../../stores/auth.js';
import MonsterStatBlock from './MonsterStatBlock.vue';
import { formatMonsterSpeed, rangeOnlyLine } from '../../utils/monsterBlockText.js';
import { statblockAbilityMod } from '../../engine/monsterMath.js';
import { copyText as copyToClipboard } from '../../utils/clipboard.js';

const store = useMonsterBuilderStore();
const { currentUser } = useFirebaseAuth();
const authStore = useAuthStore();

const saving = ref(false);
const status = ref('');
const selectedPackId = ref('');
const myPacks = ref<FirestoreHomebrewPack[]>([]);
const loadingPacks = ref(false);

// Inline pack creation
const newPackName = ref('My Monsters');
const creatingPack = ref(false);

async function createAndSelectPack(): Promise<string | null> {
  if (!currentUser.value) return null;

  // Re-check for existing packs before creating to avoid duplicates
  const existing = await listMyPacks(currentUser.value.uid);
  if (existing.length > 0) {
    myPacks.value = existing;
    selectedPackId.value = existing[0].id;
    return existing[0].id;
  }

  const username = authStore.userProfile?.username
    || authStore.userProfile?.displayName
    || currentUser.value.displayName
    || currentUser.value.email?.split('@')[0]
    || 'user';
  creatingPack.value = true;
  try {
    const id = await createHomebrewPack(currentUser.value.uid, username, {
      name: newPackName.value.trim() || 'My Monsters',
      description: 'My custom monsters',
      visibility: 'private',
      tags: [],
    });
    myPacks.value = await listMyPacks(currentUser.value.uid);
    selectedPackId.value = id;
    return id;
  } catch (err) {
    console.error('Failed to create pack:', err);
    status.value = 'Failed to create pack — check console for details.';
    return null;
  } finally {
    creatingPack.value = false;
  }
}

// Load user's homebrew packs for the save target
async function loadPacks(): Promise<void> {
  if (!currentUser.value || myPacks.value.length > 0) return;
  loadingPacks.value = true;
  try {
    myPacks.value = await listMyPacks(currentUser.value.uid);
    if (myPacks.value.length > 0 && !selectedPackId.value) {
      selectedPackId.value = myPacks.value[0].id;
    }
  } catch {
    status.value = 'Failed to load homebrew packs.';
  } finally {
    loadingPacks.value = false;
  }
}

// Load packs on first view
loadPacks();

// Finalize the monster
const finalMonster = computed(() => store.finalize());

// Editing an existing pack entry (opened via a pack's Edit button):
// save updates that entry instead of adding a copy.
const isUpdating = computed(() => !!store.editingPackId && !!store.editingEntryId);

async function saveMonster(): Promise<void> {
  if (!currentUser.value) { status.value = 'Sign in to save monsters.'; return; }

  let packId = isUpdating.value ? store.editingPackId! : selectedPackId.value;
  // Auto-create a pack if user has none
  if (!packId && myPacks.value.length === 0) {
    packId = (await createAndSelectPack()) ?? '';
  }
  if (!packId) { status.value = 'Select or create a homebrew pack to save to.'; return; }

  saving.value = true;
  status.value = '';

  try {
    const monster = finalMonster.value;
    await saveHomebrewEntry(packId, isUpdating.value ? store.editingEntryId : null, {
      name: monster.name,
      // Companion Characters (DMG2) file under their own category so
      // they browse/badge separately from monsters.
      category: monster.isCompanion ? 'companion' : 'monster',
      level: monster.level,
      tier: monster.level <= 10 ? 'heroic' : monster.level <= 20 ? 'paragon' : 'epic',
      keywords: monster.keywords,
      shortDescription: monster.isCompanion
        ? `Level ${monster.level} companion character (${monster.role})`
        : `Level ${monster.level} ${monster.groupRole} ${monster.role}`,
      fields: { monsterData: JSON.stringify(monster) },
      description: monster.description ?? '',
      rulesText: null,
      actionType: null,
      powerUsage: null,
      powerType: null,
      attackType: null,
      className: null,
      displayText: `${monster.name} — Level ${monster.level} ${monster.role}`,
      magicItemType: null,
      rarity: null,
      itemSlot: null,
      goldCost: null,
      printPrereqs: null,
      flavor: monster.flavor ?? null,
    });

    status.value = isUpdating.value
      ? `Updated "${monster.name}" in your pack!`
      : `Saved "${monster.name}" to homebrew pack!`;
  } catch (err) {
    console.error('Failed to save monster:', err);
    status.value = 'Failed to save. Try again.';
  } finally {
    saving.value = false;
  }
}

function createAnother(): void {
  if (currentUser.value) store.reset(currentUser.value.uid);
}

function copyStatBlockText(): void {
  const m = finalMonster.value;
  const text = [
    `${m.name} — Level ${m.level} ${m.groupRole} ${m.role}`,
    `${m.size} ${m.origin} ${m.type}${m.keywords.length ? ` (${m.keywords.join(', ')})` : ''} | XP ${m.xp}`,
    `HP ${m.hp}; Bloodied ${m.bloodiedValue}`,
    `AC ${m.ac}, Fort ${m.fortitude}, Ref ${m.reflex}, Will ${m.will}`,
    `Speed ${formatMonsterSpeed(m.speed, m.speedModifiers)}`,
    m.resistances.length ? `Resist ${m.resistances.map(r => (r.value ? `${r.type} ${r.value}` : r.type)).join(', ')}` : '',
    m.immunities.length ? `Immune ${m.immunities.join(', ')}` : '',
    `Saving Throws +${m.savingThrows}; Action Points ${m.actionPoints}`,
    '',
    ...m.powers.map(p => `${p.name} (${p.actionType}; ${p.usage})${p.attackType && p.attackBonus != null ? ` — ${p.range}; +${p.attackBonus} vs ${p.defense}` : rangeOnlyLine(p) ? ` — ${rangeOnlyLine(p)}` : ''}${p.hitDamage ? ` | Hit: ${p.hitDamage}` : ''}${p.effect ? ` | Effect: ${p.effect}` : ''}`),
    '',
    // The book's parenthetical (modifier + one-half level), as the stat block above prints it (0.8.348).
    (['str', 'dex', 'wis', 'con', 'int', 'cha'] as const).map(k => {
      const n = statblockAbilityMod(m.abilities[k], m.level ?? 0);
      return `${k[0].toUpperCase()}${k.slice(1)} ${m.abilities[k]} (${n >= 0 ? '+' : ''}${n})`;
    }).join(', '),
    `Alignment ${m.alignment} | Languages ${m.languages.join(', ')}`,
    m.equipment.length ? `Equipment ${m.equipment.join(', ')}` : '',
  ].filter(Boolean).join('\n');

  // 0.8.351: utils/clipboard — a failed copy is a toast, never an unhandled rejection.
  void copyToClipboard(text).then((ok) => {
    if (!ok) return;
    status.value = 'Stat block copied to clipboard!';
    setTimeout(() => { if (status.value === 'Stat block copied to clipboard!') status.value = ''; }, 2000);
  });
}
</script>

<template>
  <div class="review-step">
    <!-- Full stat block -->
    <MonsterStatBlock :monster="finalMonster" />

    <!-- Actions -->
    <div class="review-actions">
      <button class="action-btn" @click="copyStatBlockText">Copy as Text</button>

      <div v-if="loadingPacks" class="save-section">
        <span class="loading-hint">Loading packs...</span>
      </div>
      <!-- Updating an entry opened from a pack: one clear action -->
      <div v-else-if="currentUser && isUpdating" class="save-section">
        <button
          class="action-btn action-btn--primary"
          :disabled="saving"
          @click="saveMonster"
        >
          {{ saving ? 'Updating...' : 'Update in Pack' }}
        </button>
      </div>
      <template v-else-if="currentUser">
        <!-- Create new pack inline (always visible) -->
        <div class="new-pack-section">
          <div class="new-pack-label">{{ myPacks.length === 0 ? 'No packs yet — create one to save:' : 'Create a new pack:' }}</div>
          <div class="save-section">
            <input v-model="newPackName" class="pack-select" placeholder="Pack name (e.g. My Monsters)" maxlength="60" />
            <button
              class="action-btn action-btn--primary"
              :disabled="saving || creatingPack"
              @click="myPacks.length === 0 ? saveMonster() : createAndSelectPack()"
            >
              {{ creatingPack ? 'Creating...' : myPacks.length === 0 ? 'Create & Save' : 'Create Pack' }}
            </button>
          </div>
        </div>
        <!-- Save to existing pack -->
        <div v-if="myPacks.length > 0" class="save-section">
          <select v-model="selectedPackId" class="pack-select">
            <option value="" disabled>Select a homebrew pack...</option>
            <option v-for="pack in myPacks" :key="pack.id" :value="pack.id">{{ pack.name }}</option>
          </select>
          <button
            class="action-btn action-btn--primary"
            :disabled="saving || !selectedPackId"
            @click="saveMonster"
          >
            {{ saving ? 'Saving...' : 'Save to Pack' }}
          </button>
        </div>
      </template>

      <button class="action-btn action-btn--secondary" @click="createAnother">Create Another Monster</button>
    </div>

    <div v-if="!currentUser" class="auth-hint">
      Sign in to save monsters to your homebrew packs.
    </div>

    <div v-if="status" class="status-msg">{{ status }}</div>

    <!-- Warnings -->
    <div v-if="store.warnings.length > 0" class="warnings">
      <div class="warnings-title">Validation Notes</div>
      <div
        v-for="(w, i) in store.warnings"
        :key="i"
        class="warning-item"
        :class="'warning--' + w.severity"
      >
        {{ w.message }}
      </div>
    </div>
  </div>
</template>

<style scoped>
.review-step { display: flex; flex-direction: column; gap: 16px; }

.review-actions { display: flex; flex-direction: column; gap: 8px; }

.save-section { display: flex; gap: 8px; align-items: center; }
.pack-select {
  flex: 1; padding: 6px 10px;
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8); font-size: var(--text-sm);
}

.action-btn {
  padding: 8px 18px; border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); background: none; color: var(--text-secondary, #aaa);
  font-size: var(--text-base); cursor: pointer;
}
.action-btn:hover:not(:disabled) { background: var(--bg-hover, #252830); color: var(--text-primary, #e8e8e8); }
.action-btn:disabled { opacity: 0.4; cursor: default; }
.action-btn--primary {
  background: var(--accent, #7b5ea7); border-color: var(--accent, #7b5ea7); color: #fff; font-weight: 600;
}
.action-btn--primary:hover:not(:disabled) { background: var(--accent-light, #9e7fcb); }
.action-btn--secondary { border-style: dashed; }

.new-pack-section { display: flex; flex-direction: column; gap: 6px; }
.new-pack-label { font-size: var(--text-xs); color: var(--text-muted, #888); }
.loading-hint { font-size: var(--text-sm); color: var(--text-muted, #888); padding: 6px 0; }
.auth-hint { font-size: var(--text-sm); color: var(--text-muted, #888); text-align: center; padding: 8px; }

.status-msg {
  padding: 8px 12px; background: rgba(123,94,167,0.12);
  border: 1px solid rgba(123,94,167,0.3); border-radius: var(--border-radius);
  font-size: var(--text-sm); color: var(--accent-light, #9e7fcb); text-align: center;
}

.warnings { padding: 10px 0; }
.warnings-title { font-size: var(--text-xs); font-weight: 700; color: var(--text-muted, #888); margin-bottom: 4px; }
.warning-item { font-size: var(--text-xs); padding: 2px 0; line-height: 1.4; }
.warning--error { color: var(--accent-red); }
.warning--warning { color: var(--accent-amber); }
.warning--info { color: var(--text-muted, #888); }
</style>
