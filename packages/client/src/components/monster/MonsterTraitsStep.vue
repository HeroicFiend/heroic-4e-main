<script setup lang="ts">
import { ref } from 'vue';
import { useMonsterBuilderStore } from '../../stores/monsterBuilder.js';
import { TRAIT_TEMPLATES, TRAIT_CATEGORY_LABELS, type TraitTemplate } from '../../data/monsterTraitLibrary.js';

const store = useMonsterBuilderStore();

// New trait form
const newName = ref('');
const newDesc = ref('');

function addCustomTrait(): void {
  if (!newName.value.trim()) return;
  store.addTrait({
    id: crypto.randomUUID(),
    name: newName.value.trim(),
    description: newDesc.value.trim(),
  });
  newName.value = '';
  newDesc.value = '';
}

// Inline edit (traits could only be deleted and retyped —
// powers open a modal, traits edit in place on the card).
const editingId = ref<string | null>(null);
const editName = ref('');
const editDesc = ref('');

function startEdit(traitId: string): void {
  const t = store.monster.traits?.find(x => x.id === traitId);
  if (!t) return;
  editingId.value = traitId;
  editName.value = t.name;
  editDesc.value = t.description;
}

function saveEdit(): void {
  if (!editingId.value || !editName.value.trim()) return;
  store.updateTrait(editingId.value, {
    name: editName.value.trim(),
    description: editDesc.value.trim(),
  });
  editingId.value = null;
}

function addFromLibrary(template: TraitTemplate): void {
  store.addTrait({
    id: crypto.randomUUID(),
    name: template.name,
    description: template.description,
    keywords: template.keywords,
  });
}

// Filter library by recommended for current role/groupRole
function isRecommended(template: TraitTemplate): boolean {
  if (!template.recommended) return false;
  const role = store.monster.role ?? '';
  const groupRole = store.monster.groupRole ?? '';
  return (template.recommended.roles?.includes(role) ?? false) ||
         (template.recommended.groupRoles?.includes(groupRole) ?? false);
}

const CATEGORIES = Object.entries(TRAIT_CATEGORY_LABELS) as [TraitTemplate['category'], string][];
</script>

<template>
  <div class="traits-step">
    <!-- Current traits -->
    <div class="section-title">Traits ({{ store.monster.traits?.length ?? 0 }})</div>

    <div v-if="(store.monster.traits?.length ?? 0) === 0" class="empty-state">
      No traits yet. Add from the library below or create a custom one.
    </div>

    <div v-else class="trait-list">
      <div
        v-for="trait in store.monster.traits"
        :key="trait.id"
        class="trait-card"
        :class="{ 'trait-card--editing': editingId === trait.id }"
      >
        <template v-if="editingId === trait.id">
          <input v-model="editName" class="field-input" maxlength="80" @keydown.enter="saveEdit" @keydown.escape="editingId = null" />
          <textarea v-model="editDesc" class="field-textarea" rows="3" @keydown.escape="editingId = null" />
          <div class="edit-actions">
            <button class="add-btn" :disabled="!editName.trim()" @click="saveEdit">Save</button>
            <button class="cancel-btn" @click="editingId = null">Cancel</button>
          </div>
        </template>
        <template v-else>
          <div class="trait-name">{{ trait.name }}</div>
          <div class="trait-desc">{{ trait.description }}</div>
          <div class="card-actions">
            <button class="edit-btn" title="Edit this trait" @click="startEdit(trait.id)"><UiGlyph name="pencil" /></button>
            <button class="remove-btn" title="Delete this trait" @click="store.removeTrait(trait.id)">✕</button>
          </div>
        </template>
      </div>
    </div>

    <!-- Add custom -->
    <div class="add-section">
      <div class="section-subtitle">Add Custom Trait</div>
      <input v-model="newName" class="field-input" placeholder="Trait name..." />
      <textarea v-model="newDesc" class="field-textarea" rows="2" placeholder="Description..." />
      <button class="add-btn" :disabled="!newName.trim()" @click="addCustomTrait">+ Add Trait</button>
    </div>

    <!-- Trait library -->
    <div class="library-section">
      <div class="section-subtitle">Trait Library</div>
      <div v-for="[catId, catLabel] in CATEGORIES" :key="catId" class="library-category">
        <div class="cat-label">{{ catLabel }}</div>
        <div class="cat-traits">
          <button
            v-for="t in TRAIT_TEMPLATES.filter(t => t.category === catId)"
            :key="t.name"
            class="library-btn"
            :class="{ recommended: isRecommended(t) }"
            :title="t.description"
            @click="addFromLibrary(t)"
          >
            + {{ t.name }}
            <span v-if="isRecommended(t)" class="rec-badge">Rec</span>
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.traits-step { display: flex; flex-direction: column; gap: 14px; }
.section-title { font-size: var(--text-sm); font-weight: 700; color: var(--text-secondary, #aaa); }
.section-subtitle { font-size: var(--text-xs); font-weight: 600; color: var(--text-muted, #888); margin-bottom: 6px; }

.empty-state { text-align: center; padding: 20px; color: var(--text-muted, #666); font-size: var(--text-base); }

.trait-list { display: flex; flex-direction: column; gap: 6px; }
.trait-card {
  padding: 8px 12px; position: relative;
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #2a2d35); border-radius: var(--border-radius);
}
.trait-name { font-weight: 600; font-size: var(--text-base); }
.trait-desc { font-size: var(--text-xs); color: var(--text-secondary, #aaa); margin-top: 2px; line-height: 1.4; }
.card-actions { position: absolute; top: 6px; right: 8px; display: flex; gap: 4px; }
.edit-btn, .remove-btn {
  background: none; border: 1px solid var(--border-color, #444); color: var(--text-muted, #888);
  cursor: pointer; font-size: var(--text-sm); padding: 1px 7px; border-radius: var(--border-radius-sm);
}
.edit-btn:hover { color: var(--accent-light, #9e7fcb); border-color: var(--accent, #7b5ea7); }
.remove-btn:hover { color: var(--accent-red); border-color: var(--accent-red); background: rgba(220,60,60,0.12); }
.trait-card--editing { display: flex; flex-direction: column; gap: 6px; }
.edit-actions { display: flex; gap: 6px; }
.cancel-btn {
  padding: 5px 14px; border: 1px solid var(--border-color, #444); border-radius: var(--border-radius);
  background: none; color: var(--text-muted, #888); font-size: var(--text-sm); cursor: pointer;
}
.cancel-btn:hover { color: var(--text-primary, #e8e8e8); }

.add-section { display: flex; flex-direction: column; gap: 6px; }
.field-input {
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8); padding: 6px 10px; font-size: var(--text-base);
}
.field-textarea {
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8); padding: 6px 10px;
  font-size: var(--text-sm); resize: vertical; font-family: inherit;
}
.add-btn {
  align-self: flex-start; padding: 5px 14px;
  border: 1px solid var(--accent, #7b5ea7); border-radius: var(--border-radius);
  background: none; color: var(--accent-light, #9e7fcb); font-size: var(--text-sm); cursor: pointer;
}
.add-btn:disabled { opacity: 0.35; cursor: default; }

.library-section { border-top: 1px solid var(--border-color, #2a2d35); padding-top: 12px; }
.library-category { margin-bottom: 10px; }
.cat-label { font-size: var(--text-2xs); font-weight: 700; color: var(--text-muted, #666); text-transform: uppercase; margin-bottom: 4px; }
.cat-traits { display: flex; flex-wrap: wrap; gap: 4px; }
.library-btn {
  padding: 3px 10px; border: 1px dashed var(--border-color, #444);
  border-radius: var(--border-radius-sm); background: none; color: var(--text-secondary, #aaa);
  font-size: var(--text-2xs); cursor: pointer; position: relative;
}
.library-btn:hover { border-color: var(--accent, #7b5ea7); color: var(--accent-light, #9e7fcb); }
.library-btn.recommended { border-color: color-mix(in srgb, var(--accent, #7b5ea7) 50%, transparent); }
.rec-badge {
  margin-left: 4px; padding: 0 4px; background: var(--accent, #7b5ea7);
  border-radius: var(--border-radius-sm); font-size: var(--text-3xs); color: #fff; font-weight: 700;
}
</style>
