<script setup lang="ts">
import { ref, computed } from 'vue';
import type { MapToken } from '@heroic4e/shared';
import { safeImageUrl } from '../../utils/safeUrl.js';

const props = defineProps<{
  tokens: MapToken[];
  isDm: boolean;
  selectedTokenId?: string | null;
}>();

const emit = defineEmits<{
  (e: 'selectToken', token: MapToken): void;
  (e: 'removeToken', tokenId: string): void;
  (e: 'toggleVisibility', tokenId: string): void;
  (e: 'updateHp', tokenId: string, hp: number): void;
  (e: 'rollAllInitiative'): void;
  (e: 'rollGroupInitiative', encounterLabel: string): void;
  /** 0.8.363 (D-1): the DM gives this token (or every copy of its monster) a picture. */
  (e: 'chooseImage', tokenId: string): void;
}>();

/** The page passes each token's picture (VttPage `sidebarTokens`); the shared type doesn't carry it. */
function imageOf(token: MapToken): string | null {
  const u = (token as { imageUrl?: unknown }).imageUrl;
  return typeof u === 'string' && u ? u : null;
}

// Durable encounter groups: monsters cluster under the encounter
// that placed them, each group with its own initiative roll; loose
// tokens follow under "Other tokens".
type GroupRow = { __group: string };
function isGroupRow(r: unknown): r is GroupRow {
  return typeof r === 'object' && r !== null && '__group' in (r as Record<string, unknown>);
}
const displayRows = computed<Array<GroupRow | MapToken>>(() => {
  const groups = new Map<string, MapToken[]>();
  const ungrouped: MapToken[] = [];
  for (const t of props.tokens) {
    const lbl = (t as { encounterLabel?: string }).encounterLabel;
    if (lbl && !(t as { isPlayerControlled?: boolean }).isPlayerControlled) {
      if (!groups.has(lbl)) groups.set(lbl, []);
      groups.get(lbl)!.push(t);
    } else ungrouped.push(t);
  }
  if (groups.size === 0) return ungrouped;
  const rows: Array<GroupRow | MapToken> = [];
  for (const [lbl, toks] of groups) { rows.push({ __group: lbl }); rows.push(...toks); }
  if (ungrouped.length) { rows.push({ __group: '' }); rows.push(...ungrouped); }
  return rows;
});

/** Engine tokens carry isPlayerControlled; the shared type doesn't. */
const hasMonsters = computed(() =>
  props.tokens.some(t => !(t as { isPlayerControlled?: boolean }).isPlayerControlled));

const editingHpId = ref<string | null>(null);
// The input is type="number", so v-model hands back a NUMBER once the
// DM types (Vue casts automatically) — String() before trim (prod error).
const hpInput = ref<string | number>('');

function startEditHp(token: MapToken) {
  editingHpId.value = token.id;
  hpInput.value = String(token.hp ?? '');
}

function saveHp(tokenId: string) {
  const raw = String(hpInput.value ?? '').trim();
  const val = parseInt(raw, 10);
  if (!isNaN(val)) {
    // "-10" / "+3" apply a delta to current HP; a bare number sets it.
    const isDelta = raw.startsWith('+') || raw.startsWith('-');
    const current = props.tokens.find(t => t.id === tokenId)?.hp ?? 0;
    emit('updateHp', tokenId, isDelta ? Math.max(0, current + val) : val);
  }
  editingHpId.value = null;
}

/** 0.8.353 (V-PERM-C): the page's hero state words on a row (VttPage `sidebarTokens`), empty for anything else. */
function stateWordsOf(token: MapToken): string[] {
  const w = (token as { stateWords?: unknown }).stateWords;
  return Array.isArray(w) ? w.filter((x): x is string => typeof x === 'string') : [];
}

const TOKEN_TYPE_ICON: Record<string, string> = {
  pc: '🧙', npc: '🧑', monster: '👹', object: '📦',
};
</script>

<template>
  <div class="token-panel">
    <div class="panel-header">
      <span class="panel-title">Tokens</span>
      <span class="token-count">{{ tokens.length }}</span>
      <button
        v-if="isDm && hasMonsters"
        class="roll-all-btn"
        title="Roll initiative for every monster/NPC on the map and add them to the tracker"
        @click="emit('rollAllInitiative')"
      ><UiGlyph name="zap" /> Roll all</button>
    </div>

    <div v-if="tokens.length === 0" class="empty-state">
      No tokens on map.
      <span class="empty-hint-text">
        + Add Token → choose <b>Player Character</b> and link a saved character —
        their sheet portrait becomes the token art. The <UiGlyph name="map-pin" /> in the Party panel
        places a party member in one click. Monsters arrive via the Encounter
        panel.
      </span>
    </div>

    <ul class="token-list">
      <template v-for="(row, ri) in displayRows" :key="isGroupRow(row) ? `g${ri}` : (row as MapToken).id">
        <li v-if="isGroupRow(row)" class="token-group-head">
          <span class="tg-name">{{ (row as { __group: string }).__group || 'Other tokens' }}</span>
          <button
            v-if="isDm && (row as { __group: string }).__group"
            class="tg-roll"
            title="Roll initiative for this encounter's monsters"
            @click.stop="emit('rollGroupInitiative', (row as { __group: string }).__group)"
          ><UiGlyph name="zap" /> Roll group</button>
        </li>
        <template v-else>
        <li
          v-for="token in [row as MapToken]"
          :key="token.id"
          class="token-item"
          :class="{ 'token-item--selected': selectedTokenId === token.id, 'token-item--hidden': !token.visible, 'token--bloodied': token.hp != null && token.maxHp != null && token.hp <= token.maxHp / 2 && token.hp > 0 }"
          @click="emit('selectToken', token)"
        >
          <div class="token-color" :style="{ background: token.color }">
            <img v-if="imageOf(token)" :src="safeImageUrl(imageOf(token)) ?? undefined" alt="" class="token-color-img" />
            <template v-else>{{ token.name.charAt(0).toUpperCase() }}</template>
          </div>
          <div class="token-info">
            <div class="token-name">
              {{ TOKEN_TYPE_ICON[token.tokenType] }} {{ token.name }}
            </div>
            <div v-if="token.conditions.length > 0" class="token-conditions">
              <span v-for="c in token.conditions" :key="c" class="condition-badge">{{ c }}</span>
            </div>
            <!-- 0.8.353 (V-PERM-C, decision 8): another hero's state as the table sees it — words, never numbers -->
            <div v-if="!isDm && stateWordsOf(token).length > 0" class="token-conditions token-state" data-hero-state>
              <span v-for="w in stateWordsOf(token)" :key="w" class="condition-badge" :class="{ 'condition-badge--wound': w === 'Bloodied' || w === 'Dead' || w.startsWith('Dying') || w.startsWith('Unconscious') }">{{ w }}</span>
            </div>
          </div>
          <!-- HP for NPC/monsters -->
          <div v-if="token.maxHp !== null && isDm" class="token-hp">
            <button v-if="editingHpId !== token.id" class="hp-display" @click.stop="startEditHp(token)">
              {{ token.hp }}/{{ token.maxHp }}
            </button>
            <div v-else class="hp-edit" @click.stop>
              <input
                v-model="hpInput"
                type="number"
                class="hp-input"
                @keydown.enter="saveHp(token.id)"
                @keydown.escape="editingHpId = null"
                autofocus
              />
              <button class="hp-save" @click="saveHp(token.id)">✓</button>
            </div>
          </div>
          <!-- DM controls -->
          <div v-if="isDm" class="token-actions" @click.stop>
            <button
              class="token-action-btn"
              title="Token image — this token, or every copy of this monster in the campaign"
              data-testid="token-panel-image"
              @click="emit('chooseImage', token.id)"
            ><UiGlyph name="image" /></button>
            <button
              class="token-action-btn"
              :title="token.visible ? 'Hide from players' : 'Show to players'"
              @click="emit('toggleVisibility', token.id)"
            ><UiGlyph :name="token.visible ? 'eye' : 'ban'" /></button>
            <button
              class="token-action-btn token-action-btn--danger"
              title="Remove token"
              @click="emit('removeToken', token.id)"
            >✕</button>
          </div>
        </li>
        </template>
      </template>
    </ul>
  </div>
</template>

<style scoped>
.token-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  overflow: hidden;
  font-size: var(--text-base);
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 10px 12px;
  border-bottom: 1px solid var(--border-color, #333);
  flex-shrink: 0;
}
.panel-title { font-weight: 600; font-size: var(--text-sm); text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted, #888); }
.token-count { font-size: var(--text-xs); color: var(--text-muted, #888); background: var(--bg-hover, #2a2d35); padding: 1px 6px; border-radius: var(--border-radius-md); }

.empty-hint-text { display: block; margin-top: 6px; font-size: var(--text-2xs); color: var(--text-muted, #888); line-height: 1.45; }

.empty-state { color: var(--text-muted, #888); text-align: center; padding: 20px 12px; font-size: var(--text-sm); }

.token-list { list-style: none; margin: 0; padding: 0; overflow-y: auto; flex: 1; }

.token-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--border-color, #2a2d35);
  cursor: pointer;
  transition: background 0.1s;
}
.token-item:hover { background: var(--bg-hover, #22252f); }
.token-item--selected { background: rgba(123,94,167,0.15); }
.token-item--hidden { opacity: 0.55; }

.token-color {
  width: 28px;
  height: 28px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: white;
  font-size: var(--text-sm);
  font-weight: 700;
  flex-shrink: 0;
  overflow: hidden;
}
.token-color-img { width: 100%; height: 100%; object-fit: cover; }

.token-info { flex: 1; min-width: 0; }
.token-name { font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.token-conditions { display: flex; flex-wrap: wrap; gap: 3px; margin-top: 2px; }
.condition-badge { background: rgba(200,50,50,0.25); color: var(--accent-red); padding: 1px 4px; border-radius: var(--border-radius-sm); font-size: var(--text-2xs); }
.token-state .condition-badge { background: var(--bg-active, rgba(255,255,255,0.08)); color: var(--text-primary, #ddd); }
.token-state .condition-badge--wound { background: rgba(217,119,6,0.18); color: #e0a040; }

.token-hp { flex-shrink: 0; }
.hp-display { background: none; border: 1px solid var(--border-color, #444); border-radius: var(--border-radius-sm); color: var(--text-primary, #e8e8e8); padding: 2px 5px; font-size: var(--text-xs); cursor: pointer; }
.hp-display:hover { border-color: var(--accent, #7b5ea7); }
.hp-edit { display: flex; align-items: center; gap: 2px; }
.roll-all-btn {
  margin-left: auto;
  padding: 2px 8px;
  background: none;
  border: 1px solid var(--accent, #c9a227);
  border-radius: 999px;
  color: var(--accent, #c9a227);
  font-size: var(--text-2xs);
  cursor: pointer;
}
.roll-all-btn:hover { background: color-mix(in srgb, var(--accent, #c9a227) 12%, transparent); }

.token-group-head {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 8px 2px; list-style: none;
}
.tg-name {
  font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.05em; color: var(--text-muted, #8b90a0);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.tg-roll {
  background: none; border: 1px solid var(--border-primary, #2a2d35);
  border-radius: 999px; color: var(--text-secondary, #c8cad2);
  font-size: var(--text-2xs); padding: 1px 8px; cursor: pointer; flex-shrink: 0;
}
.tg-roll:hover { border-color: var(--accent, #c9a227); color: var(--accent, #c9a227); }

.hp-input { width: 44px; background: var(--bg-surface, #1a1d24); border: 1px solid var(--accent, #7b5ea7); border-radius: var(--border-radius-sm); color: var(--text-primary, #e8e8e8); padding: 2px 4px; font-size: var(--text-xs); }
.hp-save { background: var(--accent, #7b5ea7); border: none; color: white; padding: 2px 5px; border-radius: var(--border-radius-sm); cursor: pointer; font-size: var(--text-xs); }

.token-actions { display: flex; gap: 2px; flex-shrink: 0; }
.token-action-btn { background: none; border: none; cursor: pointer; font-size: var(--text-sm); padding: 2px 3px; border-radius: var(--border-radius-sm); color: var(--text-muted, #888); }
.token-action-btn:hover { background: var(--bg-hover, #2a2d35); color: var(--text-primary, #e8e8e8); }
.token-action-btn--danger:hover { color: var(--accent-red); }

/* Bloodied state — subtle red glow */
.token--bloodied {
  box-shadow: inset 0 0 0 1px rgba(217, 91, 91, 0.3), 0 0 8px rgba(217, 91, 91, 0.15);
  animation: bloodied-pulse 2s ease-in-out infinite;
}

.token--bloodied .hp-display {
  color: var(--accent-red);
}

@keyframes bloodied-pulse {
  0%, 100% { box-shadow: inset 0 0 0 1px rgba(217, 91, 91, 0.3), 0 0 8px rgba(217, 91, 91, 0.15); }
  50% { box-shadow: inset 0 0 0 1px rgba(217, 91, 91, 0.5), 0 0 12px rgba(217, 91, 91, 0.25); }
}

@media (prefers-reduced-motion: reduce) {
  .token--bloodied {
    animation: none;
    box-shadow: inset 0 0 0 1px rgba(217, 91, 91, 0.4), 0 0 8px rgba(217, 91, 91, 0.2);
  }
}

@media (max-width: 767px) {
  .token-action-btn {
    min-height: 44px;
    padding: var(--space-2);
  }
}
</style>
