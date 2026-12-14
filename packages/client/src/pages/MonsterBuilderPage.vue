<script setup lang="ts">
import { ref, computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { useMonsterBuilderStore } from '../stores/monsterBuilder.js';
import { useFirebaseAuth } from '../firebase.js';
import { getHomebrewEntry } from '../firebaseHomebrew.js';
import MonsterBasicsStep from '../components/monster/MonsterBasicsStep.vue';
import MonsterAbilitiesStep from '../components/monster/MonsterAbilitiesStep.vue';
import MonsterDefensesStep from '../components/monster/MonsterDefensesStep.vue';
import MonsterPowersStep from '../components/monster/MonsterPowersStep.vue';
import MonsterTraitsStep from '../components/monster/MonsterTraitsStep.vue';
import MonsterEquipmentStep from '../components/monster/MonsterEquipmentStep.vue';
import MonsterReviewStep from '../components/monster/MonsterReviewStep.vue';
import MonsterQuickGenPanel from '../components/monster/MonsterQuickGenPanel.vue';
import MonsterTemplatePanel from '../components/monster/MonsterTemplatePanel.vue';
import MonsterThemePanel from '../components/monster/MonsterThemePanel.vue';
import MonsterStatPreview from '../components/monster/MonsterStatPreview.vue';
import MonsterTemplateSelector from '../components/monster/MonsterTemplateSelector.vue';

const store = useMonsterBuilderStore();
const { currentUser } = useFirebaseAuth();
const route = useRoute();

// Deep links:
//   ?pack=<id>&entry=<id>   — edit an existing homebrew monster in place
//   ?compendium=<entryId>   — prefill from a compendium monster ("customize
//                             a goblin instead of rebuilding one")
//   ?template=<id> / ?theme=<id> — preselect a functional template / theme
//                             in the sidebar panels (from compendium entries)
const editTarget = route.query.pack && route.query.entry
  ? { packId: String(route.query.pack), entryId: String(route.query.entry) }
  : null;
const compendiumTarget = route.query.compendium ? String(route.query.compendium) : null;
if (route.query.template) store.pendingTemplateId = String(route.query.template);
if (route.query.theme) store.pendingThemeId = String(route.query.theme);

// Show template selector initially if no monster is loaded
const showTemplates = ref(!store.monster.name && !editTarget && !compendiumTarget);

// Mobile: the left sidebar (templates/themes/quick-gen/validation) is
// display:none under 768px, which made templates unreachable on phones
// ("it wouldn't let me select another as there's no sidebar").
// A step-header button opens the same panels as a bottom sheet.
const showMobilePanels = ref(false);
// A staged deep-link template/theme should surface the sheet on mobile too.
if ((store.pendingTemplateId || store.pendingThemeId)
  && typeof window !== 'undefined' && window.innerWidth < 768) {
  showMobilePanels.value = true;
}

// Initialize if empty
if (!store.monster.createdBy && currentUser.value) {
  store.reset(currentUser.value.uid);
}

onMounted(async () => {
  if (editTarget) {
    try {
      const entry = await getHomebrewEntry(editTarget.packId, editTarget.entryId);
      const raw = entry?.fields?.monsterData;
      const data = raw ? JSON.parse(raw) : null;
      if (data) {
        store.beginHomebrewEdit(editTarget.packId, editTarget.entryId, data);
        showTemplates.value = false;
        return;
      }
    } catch (e) {
      console.error('Failed to load homebrew monster for editing:', e);
    }
    // Entry missing or not a builder monster — fall back to the normal flow
    showTemplates.value = !store.monster.name;
    return;
  }

  if (compendiumTarget) {
    try {
      const API_BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
      const res = await fetch(`${API_BASE}/api/entries/${compendiumTarget}`);
      if (res.ok) {
        const detail = await res.json();
        const { parseCompendiumMonster } = await import('../utils/compendiumMonster.js');
        const m = parseCompendiumMonster(detail.entry);
        if (m) {
          store.loadMonster({ ...m, id: crypto.randomUUID(), createdBy: currentUser.value?.uid ?? '' });
          showTemplates.value = false;
          return;
        }
      }
    } catch (e) {
      console.error('Failed to load compendium monster:', e);
    }
    showTemplates.value = !store.monster.name;
  }
});

function onTemplateSelected(): void {
  showTemplates.value = false;
}

function onBuildFromScratch(): void {
  showTemplates.value = false;
  if (currentUser.value) store.reset(currentUser.value.uid);
}

function backToTemplates(): void {
  showTemplates.value = true;
}

const activeStepId = computed(() => store.STEPS[store.currentStep]?.id ?? 'basics');

function goToStep(index: number): void {
  store.currentStep = index;
}

function nextStep(): void {
  if (store.currentStep < store.STEPS.length - 1) store.currentStep++;
}

function prevStep(): void {
  if (store.currentStep > 0) store.currentStep--;
}
</script>

<template>
  <div class="monster-builder" :class="{ 'show-templates': showTemplates }">
    <!-- Template selector (initial view) -->
    <div v-if="showTemplates" class="template-view">
      <MonsterTemplateSelector
        @template-selected="onTemplateSelected"
        @build-from-scratch="onBuildFromScratch"
      />
    </div>

    <!-- Left sidebar: step nav + quick gen -->
    <aside v-if="!showTemplates" class="builder-sidebar">
      <div class="sidebar-header">
        <h2>Monster Builder</h2>
        <button class="templates-link" @click="backToTemplates">← Templates</button>
      </div>

      <!-- Quick Generate -->
      <MonsterQuickGenPanel />

      <div class="sidebar-divider" />

      <!-- Functional templates ("make this goblin a Bodyguard") -->
      <MonsterTemplatePanel />

      <div class="sidebar-divider" />

      <!-- Monster themes (DMG2 power menus) -->
      <MonsterThemePanel />

      <div class="sidebar-divider" />

      <!-- Step navigation -->
      <nav class="step-nav">
        <button
          v-for="(step, i) in store.STEPS"
          :key="step.id"
          class="step-btn"
          :class="{
            active: store.currentStep === i,
            completed: i < store.currentStep,
          }"
          @click="goToStep(i)"
        >
          <span class="step-num">{{ i + 1 }}</span>
          <span class="step-label">{{ step.label }}</span>
        </button>
      </nav>

      <!-- Warnings -->
      <div v-if="store.warnings.length > 0" class="warning-section">
        <div class="warning-title">Validation</div>
        <div
          v-for="(w, i) in store.warnings"
          :key="i"
          class="warning-item"
          :class="'warning--' + w.severity"
        >
          {{ w.message }}
        </div>
      </div>

      <!-- Complexity + Encounter context -->
      <div class="info-section">
        <div class="info-row">
          <span class="info-label">Complexity</span>
          <span class="info-value" :class="'complexity--' + store.complexity.rating">
            {{ store.complexity.label }}
          </span>
        </div>
        <div class="info-desc">{{ store.complexity.description }}</div>
        <div class="info-row encounter-ctx">{{ store.encounterContext }}</div>
      </div>
    </aside>

    <!-- Main content: active step -->
    <main v-if="!showTemplates" class="builder-main">
      <div class="step-header">
        <h3>{{ store.STEPS[store.currentStep]?.label }}</h3>
        <div class="step-nav-btns">
          <button class="nav-btn mobile-panels-btn" @click="showMobilePanels = true">✦ Templates</button>
          <button class="nav-btn" :disabled="store.currentStep === 0" @click="prevStep">← Back</button>
          <button class="nav-btn nav-btn--primary" :disabled="store.currentStep === store.STEPS.length - 1" @click="nextStep">Next →</button>
        </div>
      </div>

      <MonsterBasicsStep v-if="activeStepId === 'basics'" />
      <MonsterAbilitiesStep v-if="activeStepId === 'abilities'" />
      <MonsterDefensesStep v-if="activeStepId === 'defenses'" />
      <MonsterPowersStep v-if="activeStepId === 'powers'" />
      <MonsterTraitsStep v-if="activeStepId === 'traits'" />
      <MonsterEquipmentStep v-if="activeStepId === 'equipment'" />

      <MonsterReviewStep v-if="activeStepId === 'review'" />
    </main>

    <!-- Right sidebar: live stat preview -->
    <aside v-if="!showTemplates" class="builder-preview">
      <MonsterStatPreview />
    </aside>

    <!-- Mobile bottom sheet: the sidebar's template/theme panels -->
    <Teleport to="body">
      <div v-if="showMobilePanels" class="mp-overlay" @click.self="showMobilePanels = false">
        <div class="mp-sheet">
          <div class="mp-head">
            <span class="mp-title">Templates &amp; Themes</span>
            <button class="mp-close" aria-label="Close" @click="showMobilePanels = false">×</button>
          </div>
          <MonsterTemplatePanel />
          <div class="sidebar-divider" />
          <MonsterThemePanel />
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.monster-builder {
  display: grid;
  grid-template-columns: 220px 1fr 280px;
  height: 100%;
  overflow: hidden;
}
.monster-builder.show-templates {
  grid-template-columns: 1fr;
}
.template-view {
  overflow-y: auto;
  padding: 24px 32px;
  max-width: 1000px;
  margin: 0 auto;
  width: 100%;
}
.templates-link {
  background: none; border: none; color: var(--text-muted, #666);
  font-size: var(--text-2xs); cursor: pointer; padding: 0;
}
.templates-link:hover { color: var(--accent-light, #9e7fcb); }

/* ── Left sidebar ────────────────────────────────────────── */
.builder-sidebar {
  background: var(--bg-secondary, #1a1d24);
  border-right: 1px solid var(--border-color, #2a2d35);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
}
.sidebar-header {
  padding: 14px 14px 8px;
}
.sidebar-header h2 {
  margin: 0;
  font-size: var(--text-lg);
  font-weight: 700;
}
.sidebar-divider {
  height: 1px;
  background: var(--border-color, #2a2d35);
  margin: 8px 0;
}

/* Step nav */
.step-nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 0 8px;
}
.step-btn {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border: none;
  border-radius: var(--border-radius);
  background: transparent;
  color: var(--text-secondary, #aaa);
  font-size: var(--text-sm);
  cursor: pointer;
  text-align: left;
  transition: background 0.12s;
}
.step-btn:hover { background: var(--bg-hover, #252830); }
.step-btn.active {
  background: color-mix(in srgb, var(--accent, #7b5ea7) 18%, transparent);
  color: var(--text-primary, #e8e8e8);
  font-weight: 600;
}
.step-btn.completed .step-num {
  background: var(--accent, #7b5ea7);
  color: #fff;
}
.step-num {
  width: 22px; height: 22px;
  display: flex; align-items: center; justify-content: center;
  border-radius: 50%;
  background: var(--bg-surface, #191c22);
  border: 1px solid var(--border-color, #444);
  font-size: var(--text-2xs);
  font-weight: 700;
  flex-shrink: 0;
}
.step-label { flex: 1; }

/* Warnings */
.warning-section {
  padding: 8px 12px;
  margin-top: 8px;
}
.warning-title {
  font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.05em; color: var(--text-muted, #666);
  margin-bottom: 4px;
}
.warning-item {
  font-size: var(--text-2xs);
  padding: 3px 0;
  line-height: 1.4;
}
.warning--error { color: var(--accent-red); }
.warning--warning { color: var(--accent-amber); }
.warning--info { color: var(--text-muted, #888); }

/* Info section */
.info-section {
  padding: 8px 12px;
  margin-top: auto;
}
.info-row {
  display: flex; justify-content: space-between;
  font-size: var(--text-xs); padding: 2px 0;
}
.info-label { color: var(--text-muted, #888); }
.info-value { font-weight: 600; }
.complexity--simple { color: var(--accent-green); }
.complexity--moderate { color: var(--accent-amber); }
.complexity--complex { color: var(--accent-red); }
.info-desc { font-size: var(--text-3xs); color: var(--text-muted, #666); margin-bottom: 6px; }
.encounter-ctx {
  font-size: var(--text-2xs); color: var(--accent-light, #9e7fcb);
  padding: 6px 0;
  border-top: 1px solid var(--border-color, #2a2d35);
  margin-top: 4px;
  display: block;
}

/* ── Main content ────────────────────────────────────────── */
.builder-main {
  overflow-y: auto;
  padding: 20px 24px;
}
.step-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 20px;
}
.step-header h3 { margin: 0; font-size: var(--text-lg2); }
.step-nav-btns { display: flex; gap: 6px; }
.nav-btn {
  padding: 5px 14px;
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius);
  background: none;
  color: var(--text-secondary, #aaa);
  font-size: var(--text-sm);
  cursor: pointer;
}
.nav-btn:hover:not(:disabled) { background: var(--bg-hover, #252830); color: var(--text-primary, #e8e8e8); }
.nav-btn:disabled { opacity: 0.35; cursor: default; }
.nav-btn--primary {
  background: var(--accent, #7b5ea7); border-color: var(--accent, #7b5ea7); color: #fff;
}
.nav-btn--primary:hover:not(:disabled) { background: var(--accent-light, #9e7fcb); }

.step-placeholder {
  text-align: center; padding: 60px 20px;
  color: var(--text-muted, #666);
}
.step-placeholder h4 { margin: 0 0 8px; color: var(--text-secondary, #aaa); }

/* ── Right sidebar (preview) ─────────────────────────────── */
.builder-preview {
  background: var(--bg-secondary, #1a1d24);
  border-left: 1px solid var(--border-color, #2a2d35);
  overflow-y: auto;
  padding: 14px;
}

/* ── Mobile panels sheet ─────────────────────────────────── */
.mobile-panels-btn { display: none; }
.mp-overlay {
  position: fixed; inset: 0; z-index: 2000;
  background: rgba(0,0,0,0.6);
  display: flex; align-items: flex-end;
}
.mp-sheet {
  width: 100%; max-height: 85vh; overflow-y: auto;
  background: var(--bg-secondary, #1c1c22);
  border-top: 1px solid var(--accent-gold, #c4a35a);
  border-radius: 12px 12px 0 0;
  padding-bottom: env(safe-area-inset-bottom, 8px);
}
.mp-head {
  position: sticky; top: 0; z-index: 1;
  display: flex; align-items: center; justify-content: space-between;
  padding: 10px 14px; background: var(--bg-secondary, #1c1c22);
  border-bottom: 1px solid var(--border-primary, #333);
}
.mp-title { font-size: var(--text-sm); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--accent-gold, #c4a35a); }
.mp-close { background: none; border: none; color: var(--text-muted, #888); font-size: var(--text-2xl); line-height: 1; cursor: pointer; min-width: 44px; min-height: 44px; }

/* ── Responsive ──────────────────────────────────────────── */
@media (max-width: 1023px) {
  .monster-builder { grid-template-columns: 180px 1fr; }
  .builder-preview { display: none; }
}
@media (max-width: 767px) {
  .monster-builder { grid-template-columns: 1fr; }
  .builder-sidebar { display: none; }
  .builder-preview { display: none; }
  .mobile-panels-btn { display: block; }
  .builder-main { padding: var(--space-3, 12px) var(--space-2, 8px); }
  .step-header { flex-direction: column; align-items: flex-start; gap: var(--space-2, 8px); }
  .step-nav-btns { width: 100%; }
  .nav-btn { flex: 1; min-height: 44px; }
  .template-view { padding: 16px 12px; }
}
</style>
