<script setup lang="ts">
defineEmits<{ (e: 'close'): void }>();

const groups = [
  {
    name: 'Terrain Tools',
    shortcuts: [
      { keys: 'P', desc: 'Paint terrain' },
      { keys: 'E', desc: 'Erase terrain' },
      { keys: 'R', desc: 'Rect fill' },
      { keys: 'O', desc: 'Room (walls + floor)' },
      { keys: 'F', desc: 'Flood fill' },
      { keys: '[  ]', desc: 'Brush size −/+' },
    ],
  },
  {
    name: 'Structure',
    shortcuts: [
      { keys: 'W', desc: 'Wall tool' },
      { keys: 'D', desc: 'Door tool' },
      { keys: 'Ctrl+Click', desc: 'Chain wall segments' },
      { keys: 'Shift', desc: 'Free-place (no snap)' },
    ],
  },
  {
    name: 'Objects',
    shortcuts: [
      { keys: 'B', desc: 'Object browser + place' },
      { keys: 'C', desc: 'Scatter brush' },
      { keys: 'V', desc: 'Select objects or walls (click or drag a box)' },
      { keys: 'Del', desc: 'Delete selected objects / walls' },
      { keys: 'Right-Click', desc: 'Copy / duplicate / delete menu' },
    ],
  },
  {
    name: 'Light & Fog',
    shortcuts: [
      { keys: 'L', desc: 'Light tool' },
      { keys: 'Shift+L', desc: 'Toggle lighting preview' },
      { keys: 'Q', desc: 'Fog reveal brush' },
      { keys: 'X', desc: 'Fog hide brush' },
      { keys: 'Shift+V', desc: 'Toggle DM / Player view' },
    ],
  },
  {
    name: '4e Combat Tools',
    shortcuts: [
      { keys: 'A', desc: 'Area template (burst/blast/wall)' },
      { keys: 'K', desc: 'Terrain marker' },
      { keys: 'M', desc: 'Measure distance (Chebyshev)' },
      { keys: 'U', desc: 'Forced movement calculator' },
      { keys: 'I', desc: 'Token placement' },
    ],
  },
  {
    name: 'Canvas Navigation',
    shortcuts: [
      { keys: 'Space+Drag', desc: 'Pan canvas' },
      { keys: 'Scroll', desc: 'Zoom in / out' },
      { keys: 'Home', desc: 'Reset view to 100%' },
      { keys: 'G', desc: 'Toggle grid lines' },
      { keys: 'S', desc: 'Toggle snap to grid' },
      { keys: 'Ctrl+F', desc: 'Fit entire map to screen' },
      { keys: 'Shift+Click', desc: 'Free-place (off-grid) objects, walls, lights' },
      { keys: 'Shift+Release', desc: 'Skip grid snap when dragging objects' },
    ],
  },
  {
    name: 'Token Movement',
    shortcuts: [
      { keys: 'W A S D', desc: 'Move selected token by 1 cell' },
      { keys: 'Arrow Keys', desc: 'Move selected token by 1 cell' },
    ],
  },
  {
    name: 'Selection & Editing',
    shortcuts: [
      { keys: 'V', desc: 'Select tool' },
      { keys: 'T', desc: 'Text label tool' },
      { keys: 'Ctrl+Z', desc: 'Undo' },
      { keys: 'Ctrl+Y', desc: 'Redo' },
      { keys: 'Ctrl+C', desc: 'Copy selection' },
      { keys: 'Ctrl+V', desc: 'Paste' },
      { keys: 'Ctrl+D', desc: 'Duplicate selection' },
      { keys: 'Ctrl+A', desc: 'Select all objects' },
      { keys: 'Del', desc: 'Delete selected' },
      { keys: 'H', desc: 'Flip horizontal' },
      { keys: 'J', desc: 'Flip vertical' },
      { keys: 'F2', desc: 'Rename in layer tree' },
    ],
  },
  {
    name: 'Layer Tree',
    shortcuts: [
      { keys: 'Arrow ↑↓', desc: 'Navigate tree items' },
      { keys: 'Arrow →', desc: 'Expand group / enter' },
      { keys: 'Arrow ←', desc: 'Collapse group / go to parent' },
      { keys: 'Space', desc: 'Toggle item visibility' },
      { keys: 'Del', desc: 'Delete focused item' },
      { keys: 'F2', desc: 'Rename focused item' },
      { keys: 'Ctrl+Click', desc: 'Multi-select items' },
      { keys: 'Shift+Click', desc: 'Range select items' },
    ],
  },
  {
    name: 'File & View',
    shortcuts: [
      { keys: 'Ctrl+S', desc: 'Save map to cloud' },
      { keys: 'Esc', desc: 'Cancel / deselect / close menu' },
      { keys: '?', desc: 'Show this shortcuts help' },
    ],
  },
];
</script>

<template>
  <Teleport to="body">
    <div class="shortcuts-backdrop" @click.self="$emit('close')">
      <div class="shortcuts-modal" role="dialog" aria-label="Keyboard Shortcuts">
        <div class="modal-header">
          <h3>Keyboard Shortcuts</h3>
          <button class="modal-close" @click="$emit('close')" aria-label="Close">✕</button>
        </div>
        <div class="shortcuts-body">
          <div
            v-for="group in groups"
            :key="group.name"
            class="shortcut-group"
          >
            <h4 class="group-title">{{ group.name }}</h4>
            <div
              v-for="s in group.shortcuts"
              :key="s.keys"
              class="shortcut-row"
            >
              <span class="shortcut-keys">
                <kbd
                  v-for="(key, i) in s.keys.split('+')"
                  :key="i"
                >{{ key.trim() }}</kbd>
              </span>
              <span class="shortcut-desc">{{ s.desc }}</span>
            </div>
          </div>
        </div>
        <!-- Shortcuts answer "which key" — the User Guide answers "how do
             I" (a user asked for exactly this and there was nowhere to
             point them). -->
        <div class="shortcuts-footer">
          Looking for more than shortcuts? Read the
          <router-link to="/guide" @click="$emit('close')">full User Guide</router-link>.
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.shortcuts-backdrop {
  position: fixed; inset: 0; background: rgba(0,0,0,0.65);
  display: flex; align-items: center; justify-content: center; z-index: 2000;
}
.shortcuts-modal {
  background: var(--bg-card, #1e2228);
  border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius-md);
  width: min(640px, 94vw);
  max-height: 80vh;
  display: flex;
  flex-direction: column;
  box-shadow: 0 8px 32px rgba(0,0,0,0.5);
}
.modal-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: 14px 18px; border-bottom: 1px solid var(--border-color, #333);
  flex-shrink: 0;
}
.modal-header h3 { margin: 0; font-size: var(--text-lg); }
.modal-close {
  background: none; border: none; color: var(--text-muted, #888);
  cursor: pointer; font-size: var(--text-lg); padding: 2px 6px; border-radius: var(--border-radius-sm);
}
.modal-close:hover { background: var(--bg-hover, #2a2d35); color: var(--text-primary, #e8e8e8); }

.shortcuts-body {
  padding: 14px 18px;
  overflow-y: auto;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(260px, 1fr));
  gap: 16px 24px;
}

.shortcut-group {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.group-title {
  margin: 0 0 4px;
  font-size: var(--text-xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--accent-light, #9e7fcb);
}

.shortcut-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 2px 0;
}

.shortcut-keys {
  display: flex;
  gap: 3px;
  flex-shrink: 0;
  min-width: 80px;
  justify-content: flex-end;
}

kbd {
  display: inline-block;
  min-width: 22px;
  padding: 2px 6px;
  background: var(--bg-surface, #252830);
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-sm);
  font-family: inherit;
  font-size: var(--text-2xs);
  font-weight: 600;
  color: var(--text-primary, #e8e8e8);
  text-align: center;
  line-height: 1.4;
  box-shadow: 0 1px 0 rgba(0,0,0,0.3);
}

.shortcut-desc {
  font-size: var(--text-sm);
  color: var(--text-secondary, #aaa);
}

@media (max-width: 767px) {
  .shortcuts-body {
    grid-template-columns: 1fr;
  }
}

.shortcuts-footer {
  padding: 10px 16px;
  border-top: 1px solid var(--border-color, #333);
  font-size: var(--text-sm);
  color: var(--text-secondary, #aaa);
}
.shortcuts-footer a { color: var(--accent-gold, #c4a35a); }
</style>
