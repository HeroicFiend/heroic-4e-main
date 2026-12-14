<script setup lang="ts">
import { ref, computed, onMounted, nextTick } from 'vue';
import { useMapEditorStore } from '../../stores/mapEditor.js';
import { useLayerTreeStore } from '../../stores/layerTree.js';
import type { LayerTreeNode } from '../../engine/types.js';

const props = defineProps<{ node: LayerTreeNode }>();
const emit = defineEmits<{ (e: 'close'): void }>();

const store = useMapEditorStore();
const treeStore = useLayerTreeStore();
const nameInput = ref<HTMLInputElement>();

onMounted(() => {
  nextTick(() => nameInput.value?.select());
});

// ── Editable fields based on item type ──────────────────────────────────────

const editName = ref(props.node.label);

// Object-specific
const obj = computed(() => props.node.itemType === 'object' && props.node.itemId
  ? store.objects.find(o => o.id === props.node.itemId) : null);

// Wall-specific
const wall = computed(() => props.node.itemType === 'wall' && props.node.itemId
  ? store.walls.find(w => w.id === props.node.itemId) : null);

// Door-specific
const door = computed(() => props.node.itemType === 'door' && props.node.itemId
  ? store.doors.find(d => d.id === props.node.itemId) : null);

// Light-specific
const light = computed(() => props.node.itemType === 'light' && props.node.itemId
  ? store.lights.find(l => l.id === props.node.itemId) : null);

// Token-specific
const token = computed(() => props.node.itemType === 'token' && props.node.itemId
  ? store.tokens.find(t => t.id === props.node.itemId) : null);

// Zone-specific
const zone = computed(() => props.node.itemType === 'zone' && props.node.itemId
  ? store.effects.find(z => z.id === props.node.itemId) : null);

// Group-specific
const isGroup = computed(() => props.node.type === 'group');

function numToHex(n: number): string { return '#' + n.toString(16).padStart(6, '0'); }
function hexToNum(s: string): number { return parseInt(s.replace('#', ''), 16); }

function save(): void {
  const trimmedName = editName.value.trim();
  if (trimmedName && trimmedName !== props.node.label) {
    treeStore.renameNode(props.node.id, trimmedName);
    // Sync to underlying data
    if (token.value) token.value.name = trimmedName;
    if (zone.value) zone.value.label = trimmedName;
  }
  emit('close');
}

function deleteItem(): void {
  if (props.node.type === 'item') treeStore.deleteItem(props.node.id);
  else if (props.node.type === 'group') treeStore.deleteGroup(props.node.id);
  emit('close');
}

function duplicateItem(): void {
  if (props.node.type === 'item') treeStore.duplicateItem(props.node.id);
  emit('close');
}
</script>

<template>
  <Teleport to="body">
    <div class="modal-backdrop" @click.self="save">
      <div class="item-modal">
        <div class="modal-header">
          <h3>{{ isGroup ? 'Group' : node.itemType }} Properties</h3>
          <button class="modal-close" @click="save">✕</button>
        </div>

        <div class="modal-body">
          <!-- Name -->
          <div class="field">
            <label>Name</label>
            <input ref="nameInput" v-model="editName" class="field-input" @keydown.enter="save" />
          </div>

          <!-- Object properties -->
          <template v-if="obj">
            <div class="field">
              <label>Asset</label>
              <span class="field-readonly">{{ obj.assetPath.split('/').pop() }}</span>
            </div>
            <div class="field-row">
              <div class="field">
                <label>X</label>
                <input v-model.number="obj.x" type="number" class="field-input field-input--sm" />
              </div>
              <div class="field">
                <label>Y</label>
                <input v-model.number="obj.y" type="number" class="field-input field-input--sm" />
              </div>
            </div>
            <div class="field-row">
              <div class="field">
                <label>Width</label>
                <input v-model.number="obj.width" type="number" min="8" class="field-input field-input--sm" />
              </div>
              <div class="field">
                <label>Height</label>
                <input v-model.number="obj.height" type="number" min="8" class="field-input field-input--sm" />
              </div>
            </div>
            <div class="field">
              <label>Opacity</label>
              <input v-model.number="obj.opacity" type="range" min="0" max="1" step="0.05" class="field-range" />
              <span class="field-value">{{ Math.round(obj.opacity * 100) }}%</span>
            </div>
            <div class="field">
              <label>Tint</label>
              <input :value="numToHex(obj.tint)" type="color" @input="obj.tint = hexToNum(($event.target as HTMLInputElement).value)" class="field-color" />
            </div>
          </template>

          <!-- Wall properties -->
          <template v-if="wall">
            <div class="field">
              <label>Type</label>
              <select v-model="wall.type" class="field-input">
                <option value="normal">Normal</option>
                <option value="terrain">Terrain</option>
                <option value="invisible">Invisible</option>
                <option value="ethereal">Ethereal</option>
              </select>
            </div>
          </template>

          <!-- Door properties -->
          <template v-if="door">
            <div class="field">
              <label>Type</label>
              <select v-model="door.type" class="field-input">
                <option value="regular">Regular</option>
                <option value="secret">Secret</option>
                <option value="locked">Locked</option>
              </select>
            </div>
            <div class="field">
              <label>State</label>
              <select v-model="door.state" class="field-input">
                <option value="closed">Closed</option>
                <option value="open">Open</option>
              </select>
            </div>
          </template>

          <!-- Light properties -->
          <template v-if="light">
            <div class="field">
              <label>Radius (cells)</label>
              <input v-model.number="light.radius" type="number" min="1" max="20" class="field-input field-input--sm" />
            </div>
            <div class="field">
              <label>Intensity</label>
              <input v-model.number="light.intensity" type="range" min="0" max="1" step="0.05" class="field-range" />
              <span class="field-value">{{ Math.round(light.intensity * 100) }}%</span>
            </div>
            <div class="field">
              <label>Color</label>
              <input :value="numToHex(light.color)" type="color" @input="light.color = hexToNum(($event.target as HTMLInputElement).value)" class="field-color" />
            </div>
            <div class="field">
              <label>Animation</label>
              <select v-model="light.animation" class="field-input">
                <option value="none">None</option>
                <option value="flicker">Flicker</option>
                <option value="pulse">Pulse</option>
              </select>
            </div>
          </template>

          <!-- Token properties -->
          <template v-if="token">
            <div class="field-row">
              <div class="field">
                <label>X (cell)</label>
                <input v-model.number="token.x" type="number" class="field-input field-input--sm" />
              </div>
              <div class="field">
                <label>Y (cell)</label>
                <input v-model.number="token.y" type="number" class="field-input field-input--sm" />
              </div>
            </div>
            <div class="field">
              <label>Size</label>
              <select v-model="token.size" class="field-input">
                <option value="tiny">Tiny</option>
                <option value="small">Small</option>
                <option value="medium">Medium</option>
                <option value="large">Large</option>
                <option value="huge">Huge</option>
                <option value="gargantuan">Gargantuan</option>
              </select>
            </div>
            <div class="field" v-if="token.maxHp">
              <label>HP</label>
              <span class="field-readonly">{{ token.currentHp ?? token.maxHp }} / {{ token.maxHp }}</span>
            </div>
            <div class="field">
              <label>Hidden (DM only)</label>
              <input v-model="token.hidden" type="checkbox" />
            </div>
          </template>

          <!-- Zone properties -->
          <template v-if="zone">
            <div class="field">
              <label>Color</label>
              <input :value="numToHex(zone.color)" type="color" @input="zone.color = hexToNum(($event.target as HTMLInputElement).value)" class="field-color" />
            </div>
            <div class="field">
              <label>Opacity</label>
              <input v-model.number="zone.opacity" type="range" min="0" max="1" step="0.05" class="field-range" />
            </div>
            <div class="field">
              <label>Cells</label>
              <span class="field-readonly">{{ zone.cells.length }} cells</span>
            </div>
          </template>

          <!-- Group properties -->
          <template v-if="isGroup">
            <div class="field">
              <label>Items</label>
              <span class="field-readonly">{{ treeStore.getChildCount(node.id) }} items</span>
            </div>
          </template>
        </div>

        <div class="modal-actions">
          <button v-if="node.type === 'item'" class="action-btn" @click="duplicateItem">Duplicate</button>
          <button class="action-btn action-btn--danger" @click="deleteItem">Delete</button>
          <div class="action-spacer" />
          <button class="action-btn action-btn--primary" @click="save">Done</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.modal-backdrop {
  position: fixed; inset: 0; background: rgba(0,0,0,0.6);
  display: flex; align-items: center; justify-content: center; z-index: 2000;
}
.item-modal {
  background: var(--bg-card, #1e2228);
  border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius-md);
  width: min(380px, 92vw);
  box-shadow: 0 8px 32px rgba(0,0,0,0.5);
}
.modal-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: 12px 16px; border-bottom: 1px solid var(--border-color, #333);
}
.modal-header h3 { margin: 0; font-size: var(--text-base); text-transform: capitalize; }
.modal-close {
  background: none; border: none; color: var(--text-muted, #888);
  cursor: pointer; font-size: var(--text-lg); padding: 2px 6px; border-radius: var(--border-radius-sm);
}
.modal-close:hover { background: var(--bg-hover, #2a2d35); color: var(--text-primary, #e8e8e8); }

.modal-body {
  padding: 14px 16px;
  display: flex; flex-direction: column; gap: 10px;
}

.field {
  display: flex; flex-direction: column; gap: 3px;
}
.field label {
  font-size: var(--text-2xs); font-weight: 600; text-transform: uppercase;
  letter-spacing: 0.04em; color: var(--text-muted, #666);
}
.field-input {
  background: var(--bg-surface, #191c22); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8);
  padding: 5px 8px; font-size: var(--text-sm);
}
.field-input--sm { width: 80px; }
.field-row { display: flex; gap: 10px; }
.field-readonly { font-size: var(--text-sm); color: var(--text-secondary, #aaa); }
.field-range { flex: 1; accent-color: var(--accent, #7b5ea7); }
.field-value { font-size: var(--text-2xs); color: var(--text-muted, #666); min-width: 36px; text-align: right; }
.field-color { width: 40px; height: 28px; border: none; cursor: pointer; border-radius: var(--border-radius-sm); }

.modal-actions {
  display: flex; gap: 6px; padding: 12px 16px;
  border-top: 1px solid var(--border-color, #333);
}
.action-spacer { flex: 1; }
.action-btn {
  padding: 5px 14px; border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); background: none; color: var(--text-secondary, #aaa);
  font-size: var(--text-sm); cursor: pointer;
}
.action-btn:hover { background: var(--bg-hover, #252830); color: var(--text-primary, #e8e8e8); }
.action-btn--primary {
  background: var(--accent, #7b5ea7); border-color: var(--accent, #7b5ea7); color: #fff;
}
.action-btn--primary:hover { background: var(--accent-light, #9e7fcb); }
.action-btn--danger { color: var(--accent-red); }
.action-btn--danger:hover { background: rgba(220,60,60,0.12); border-color: var(--accent-red); }
</style>
