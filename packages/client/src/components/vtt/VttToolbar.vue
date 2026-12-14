<script setup lang="ts">
/**
 * VttToolbar — Simplified toolbar for VTT play mode.
 *
 * Shows: Select, Pan, Measure (everyone), Fog reveal/hide (DM), Token placement (DM),
 * Session controls (DM), connected players indicator, DM/Player view toggle.
 */
import { computed, onMounted, onUnmounted, ref, type Component } from 'vue';
import type { SessionState } from '@heroic4e/shared';
import { loadVttKeybindings, type VttAction } from '../../composables/useVttKeybindings.js';
import {
  MousePointer2, Hand, Ruler, Shapes, CloudFog, Lightbulb, Tag, Eye, EyeOff, ZoomIn, ZoomOut, Maximize, Users,
  Brush, Eraser, Sun, Moon, Play, Pause, Square as StopIcon, Pencil, SlidersHorizontal, ChevronDown,
  Grid2x2Check, Mountain, Shield, Cloud, Ban, StickyNote, NotebookPen, Trash2,
} from 'lucide-vue-next';
import { TABLE_MARK_KINDS, type TableMarkKind } from '../../utils/tableMarks.js';
import UiMenu, { type UiMenuEntry } from '../ui/UiMenu.vue';
import { vOverflowFlag } from '../../directives/overflowFlag.js';
import { fogBrushHint } from '../../utils/fogBrush.js';
import { DM_MOVE_HINT, DM_MOVE_LABEL, dmMoveChoices, type DmMoveChoice } from '../../utils/dmCreatureMove.js';

export type VttPlayTool = 'select' | 'pan' | 'measure' | 'template' | 'fog-reveal' | 'fog-hide' | 'place-token' | 'draw' | 'mark';

const props = defineProps<{
  activeTool: VttPlayTool;
  isDm: boolean;
  /** Proving Grounds: the host is a PLAYER with bookkeeping rights, not a
   *  DM — the whole DM management surface (fog tools, token adds, view
   *  toggle, session lifecycle) disappears. The dungeon runs itself.
   *  0.8.366 (lane A): a DELVE only. A campaign table whose fight the table runs keeps every DM tool (it was passed
   *  `isProving`, which hid them all for the length of the fight — "Most of my VTT controls are just gone"). */
  isProving?: boolean;
  /** Campaign owner. Start/End session are owner-only; a co-DM (isDm but not
   *  isOwner) gets every other control incl. pause/resume. */
  isOwner: boolean;
  sessionState: SessionState;
  /** The clicked action is round-tripping through Firestore — show a
   *  busy beat instead of a dead-feeling button (grand soak). */
  sessionBusy?: boolean;
  connectedCount: number;
  isDmView: boolean;
  zoomPercent: number;
  lightingEnabled: boolean;
  playerLightingEnabled: boolean;
  nameplatesEnabled: boolean;
  nameplateColor: string | null;
  /** 0.8.354 (aYXnKVD8): how the DM's next drag moves a creature — shown to a DM who has no character's
   *  strip on screen (the strip carries the same choice). */
  moveMode?: string;
  showMoveMode?: boolean;
  /** 0.8.363 (D1dlAxbF): the creature the next drag's mode is for — the token the DM last pressed or is
   *  dragging (a monster as much as a hero). The picker now shows at every by-hand table, a DM running a character too. */
  moveSubject?: string | null;
  /** 0.8.366 (5fqCFbAg): the choices for this table (utils/dmCreatureMove `dmMoveChoices` — a fight the table
   *  runs takes the engine's Walk, Shift, Run, Fly, Teleport; a by-hand table adds Charge and Forced). Absent = by-hand. */
  moveChoices?: readonly DmMoveChoice[] | null;
  /** Update 2 (B1): the table has drawing (a campaign table; never a delve). */
  drawEnabled?: boolean;
  /** lane V (cHJ1f77j): the fog the table shades with, so the brush says what it does under line-of-sight fog. */
  fogMode?: 'manual' | 'lineOfSight';
  /** 0.8.366 (lane A): while the table runs a fight, the players the DM can see it as (their fog, trail and names). It
   *  was a box of its own pinned over the map's corner, with no way to move or close it ("a 'Fog' drop-down window that's
   *  getting in the way of several elements, and I can't move it"); it is the Fog menu's last part now. */
  seeAsOptions?: Array<{ uid: string; label: string }>;
  seeAsUid?: string | null;
  /** 0.8.366 (Discord Dec 7): the DM's Mark tool — offered at a campaign table with a map up. */
  markEnabled?: boolean;
  /** The mark a press makes (or 'erase'). */
  markTool?: TableMarkKind | 'erase';
  /** How many squares the table has marked on this map. */
  markCount?: number;
}>();

/** 0.8.366 (5fqCFbAg): the DM's move choices for this table. */
const shownMoveChoices = computed<readonly DmMoveChoice[]>(() => props.moveChoices ?? dmMoveChoices(false));
const emit = defineEmits<{
  (e: 'update:activeTool', tool: VttPlayTool): void;
  (e: 'zoomIn'): void;
  (e: 'zoomOut'): void;
  (e: 'fitToScreen'): void;
  (e: 'toggleView'): void;
  (e: 'toggleLighting'): void;
  (e: 'togglePlayerLighting'): void;
  (e: 'toggleNameplates'): void;
  (e: 'setNameplateColor', color: string): void;
  (e: 'revealAll'): void;
  (e: 'hideAll'): void;
  (e: 'addToken'): void;
  (e: 'setMoveMode', mode: DmMoveChoice): void;
  (e: 'sessionAction', action: 'prepare' | 'goLive' | 'pause' | 'resume' | 'end'): void;
  (e: 'seeAs', uid: string | null): void;
  (e: 'markTool', tool: TableMarkKind | 'erase' | 'clear-all'): void;
}>();

interface ToolDef {
  id: VttPlayTool;
  /** The word on the button. */
  word: string;
  /** What it does, for the tooltip. */
  label: string;
  icon: Component;
}

// Update 2 (A3, A4): three tools with a word each. Pan is no longer a tool of its own — with Select, a drag on empty
// floor moves the view (the H key still gives a pan-only hand, shown on the Select button). "Place Token" is gone: it
// did nothing at the table, and Add to the map does the job. The fog brushes are in the Fog menu.
const tools: ToolDef[] = [
  { id: 'select', word: 'Select', label: 'Select and move tokens — drag empty floor to move the view', icon: MousePointer2 },
  { id: 'measure', word: 'Measure', label: 'Measure a distance in squares', icon: Ruler },
  { id: 'template', word: 'Area', label: 'Lay a burst or a blast on the map', icon: Shapes },
  { id: 'draw', word: 'Draw', label: 'Draw on the map — everyone at the table sees it', icon: Pencil },
];

// Tooltips carry the LIVE keyboard shortcut — "Pan Map (H)".
// Bindings are user-remappable, so read them (and re-read on change)
// rather than hardcoding the defaults.
const TOOL_ACTION: Partial<Record<VttPlayTool, VttAction>> = {
  select: 'toolSelect', pan: 'toolPan', measure: 'toolMeasure',
  'place-token': 'toolPlaceToken', 'fog-reveal': 'toolFogReveal', 'fog-hide': 'toolFogHide',
};
const bindings = ref(loadVttKeybindings());
function refreshBindings() { bindings.value = loadVttKeybindings(); }
onMounted(() => window.addEventListener('heroic4e:keybindings-changed', refreshBindings));
onUnmounted(() => window.removeEventListener('heroic4e:keybindings-changed', refreshBindings));
function toolTitle(tool: ToolDef): string {
  const action = TOOL_ACTION[tool.id];
  const key = action ? bindings.value[action]?.[0] : null;
  return key && key.length === 1 ? `${tool.label} (${key.toUpperCase()})` : tool.label;
}

const dmTools = computed(() => props.isDm && !props.isProving);
/** 0.8.357 (P1): on a phone the DM's own tools (fog, light, names, the players' view, the move mode) fold under one
 *  button and open as a second row, so the first row fits the screen instead of scrolling sideways with half of it
 *  out of sight. Open stays open until the DM closes it. A wider screen shows them in the row as before. */
const dmOpen = ref(false);
/** The H key's pan-only hand shows on the Select button, and a press on it goes back to Select. */
const panOnly = computed(() => props.activeTool === 'pan');
const fogBrush = computed(() => props.activeTool === 'fog-reveal' || props.activeTool === 'fog-hide');

const fogEntries = computed<UiMenuEntry[]>(() => [
  { heading: 'Paint with a brush' },
  { id: 'fog-reveal', label: 'Reveal squares', icon: Brush, hint: fogBrushHint('fog-reveal', props.fogMode ?? 'manual'), checked: props.activeTool === 'fog-reveal' },
  { id: 'fog-hide', label: 'Hide squares', icon: Eraser, hint: fogBrushHint('fog-hide', props.fogMode ?? 'manual'), checked: props.activeTool === 'fog-hide' },
  { separator: true },
  { id: 'reveal-all', label: 'Reveal the whole map', icon: Sun },
  { id: 'hide-all', label: 'Hide the whole map', icon: Moon },
  ...(props.seeAsOptions?.length ? [
    { separator: true } as const,
    { heading: 'See the fight as' },
    { id: 'seeas:', label: 'The DM (everything)', icon: Eye, checked: !props.seeAsUid },
    ...props.seeAsOptions.map(o => ({ id: `seeas:${o.uid}`, label: o.label, icon: Users, hint: 'Their fog, the squares they have explored and the names they know', checked: props.seeAsUid === o.uid })),
  ] : []),
]);
function onFog(id: string): void {
  if (id.startsWith('seeas:')) { emit('seeAs', id.slice(6) || null); return; }
  if (id === 'fog-reveal' || id === 'fog-hide') emit('update:activeTool', props.activeTool === id ? 'select' : id);
  else if (id === 'reveal-all') emit('revealAll');
  else if (id === 'hide-all') emit('hideAll');
}
// 0.8.366 (Discord Dec 7 — "what happened to the option to mark squares on the map?"): mark squares at the
// table. The table never had it (only the Map Builder's Terrain tool); utils/tableMarks.
const MARK_ICONS: Record<TableMarkKind, Component> = { difficult: Mountain, cover: Shield, concealment: Cloud, blocking: Ban, note: StickyNote, dmnote: NotebookPen };
const markEntries = computed<UiMenuEntry[]>(() => [
  { heading: 'Press or drag over squares' },
  ...TABLE_MARK_KINDS.map(k => ({ id: k.id, label: k.label, icon: MARK_ICONS[k.id], hint: k.hint, checked: props.activeTool === 'mark' && props.markTool === k.id })),
  { id: 'erase', label: 'Clear marks from squares', icon: Eraser, hint: 'The marks made at the table; the Map Builder\'s own stay', checked: props.activeTool === 'mark' && props.markTool === 'erase' },
  { separator: true },
  { id: 'clear-all', label: `Clear every mark made at the table on this floor${props.markCount ? ` (${props.markCount})` : ''}`, icon: Trash2 },
]);
function onMark(id: string): void {
  if (id !== 'clear-all' && props.activeTool === 'mark' && props.markTool === id) { emit('update:activeTool', 'select'); return; }
  emit('markTool', id as TableMarkKind | 'erase' | 'clear-all');
}
const lightEntries = computed<UiMenuEntry[]>(() => [
  { id: 'mine', label: 'Lighting on my screen', icon: Lightbulb, hint: props.lightingEnabled ? 'On — I see light and dark as the map sets them' : 'Off — I see the whole map lit', checked: props.lightingEnabled, keepOpen: true },
  { id: 'players', label: 'Lighting for the players', icon: Users, hint: props.playerLightingEnabled ? 'On — players see light and dark' : 'Off — players see the whole map lit', checked: props.playerLightingEnabled, keepOpen: true },
]);
function onLight(id: string): void {
  if (id === 'mine') emit('toggleLighting');
  else if (id === 'players') emit('togglePlayerLighting');
}

const sessionLabel = computed(() => {
  switch (props.sessionState) {
    case 'idle': return 'Start Session';
    case 'preparing': return 'Go Live';
    case 'active': return 'Pause';
    case 'paused': return 'Resume';
    case 'ended': return 'New Session';
    default: return '';
  }
});

function onSessionAction(): void {
  switch (props.sessionState) {
    case 'idle': emit('sessionAction', 'prepare'); break;
    case 'preparing': emit('sessionAction', 'goLive'); break;
    case 'active': emit('sessionAction', 'pause'); break;
    case 'paused': emit('sessionAction', 'resume'); break;
    case 'ended': emit('sessionAction', 'prepare'); break;
  }
}
</script>

<template>
  <div v-overflow-flag class="vtt-toolbar" role="toolbar" aria-label="Map tools">
    <!-- Tools: an icon and a word (the word gives way on a narrow screen; the name stays for the tooltip and the reader) -->
    <div class="toolbar-group">
      <button
        v-for="tool in tools.filter(t => t.id !== 'draw' || drawEnabled)"
        :key="tool.id"
        type="button"
        class="tool-btn"
        :class="{ 'tool-btn--active': activeTool === tool.id || (tool.id === 'select' && panOnly) }"
        :title="tool.id === 'select' && panOnly ? 'Pan only — a drag moves the view and never a token. Press to go back to Select.' : toolTitle(tool)"
        :aria-label="tool.id === 'select' && panOnly ? 'Pan only' : tool.word"
        :aria-pressed="activeTool === tool.id || (tool.id === 'select' && panOnly)"
        :data-testid="`tool-${tool.id}`"
        @click="emit('update:activeTool', tool.id)"
      >
        <component :is="tool.id === 'select' && panOnly ? Hand : tool.icon" :size="16" :stroke-width="2" aria-hidden="true" />
        <span class="tb-word">{{ tool.id === 'select' && panOnly ? 'Pan only' : tool.word }}</span>
      </button>
    </div>

    <!-- 0.8.366 (5fqCFbAg): the move picker shows in a fight the table runs too (the rest of the DM's tools
         stay by-hand only); it sat inside this by-hand-only block, so 0.8.363's fix never reached the reporter's engine-run fights. -->
    <template v-if="dmTools || showMoveMode">
      <div class="toolbar-sep"></div>
      <button
        type="button"
        class="tool-btn dm-fold-btn"
        :class="{ 'tool-btn--on': dmOpen }"
        :aria-expanded="dmOpen"
        aria-controls="vtt-dm-tools"
        title="The DM's tools — fog, light, names, the players' view, how a drag moves a creature"
        data-testid="tool-dm-fold"
        @click="dmOpen = !dmOpen"
      ><SlidersHorizontal :size="16" :stroke-width="2" aria-hidden="true" /><span class="dm-fold-word">DM</span><ChevronDown :size="13" :stroke-width="2.25" class="dm-fold-chev" aria-hidden="true" /></button>
      <div id="vtt-dm-tools" class="toolbar-dm" :class="{ 'is-open': dmOpen }">
      <div v-if="dmTools" class="toolbar-group">
        <UiMenu
          label="Fog"
          :icon="CloudFog"
          :entries="fogEntries"
          :trigger-class="`tool-btn tool-btn--menu${fogBrush || seeAsUid ? ' tool-btn--active' : ''}`"
          title="Fog of war — paint it with a brush, or reveal or hide the whole map"
          testid="tool-fog"
          @select="onFog"
        />
        <UiMenu
          v-if="markEnabled"
          label="Mark"
          :icon="Grid2x2Check"
          :entries="markEntries"
          :trigger-class="`tool-btn tool-btn--menu${activeTool === 'mark' ? ' tool-btn--active' : ''}`"
          title="Mark squares for everyone — difficult terrain, cover, concealment, blocking, a note (kept with this map)"
          testid="tool-mark"
          @select="onMark"
        />
        <UiMenu
          label="Light"
          :icon="Lightbulb"
          :entries="lightEntries"
          trigger-class="tool-btn tool-btn--menu"
          title="Lighting — for your own screen and for the players"
          testid="tool-light"
          @select="onLight"
        />
        <button
          type="button"
          class="tool-btn"
          :class="{ 'tool-btn--on': nameplatesEnabled }"
          :aria-pressed="nameplatesEnabled"
          title="Names floating over tokens, for everyone (players only see names of tokens they can see)"
          data-testid="tool-names"
          @click="emit('toggleNameplates')"
        ><Tag :size="16" :stroke-width="2" aria-hidden="true" /><span class="tb-word">Names</span></button>
        <input
          v-if="nameplatesEnabled"
          type="color"
          class="nameplate-color"
          :value="nameplateColor || '#ffd88a'"
          title="The colour of the names (everyone sees it)"
          aria-label="Name colour"
          @change="emit('setNameplateColor', ($event.target as HTMLInputElement).value)"
        />
        <button
          type="button"
          class="tool-btn"
          :class="{ 'tool-btn--on': !isDmView }"
          :aria-pressed="!isDmView"
          title="Switch between what you see as the DM and what a player sees"
          data-testid="tool-view"
          @click="emit('toggleView')"
        >
          <component :is="isDmView ? Eye : EyeOff" :size="16" :stroke-width="2" aria-hidden="true" />
          <span class="tb-word">{{ isDmView ? 'DM view' : 'Player view' }}</span>
        </button>
      </div>
      <!-- 0.8.354: the DM's move mode. A drag out of an enemy's reach warns of an opportunity attack unless it is a
           Shift; Shift, Teleport and Forced are for one drag, then Walk again. -->
      <template v-if="showMoveMode">
        <div v-if="dmTools" class="toolbar-sep"></div>
        <div class="toolbar-group toolbar-move" data-testid="dm-move-mode">
          <label class="toolbar-move-label" for="dm-move-mode-select" :title="moveSubject ? `The next drag of ${moveSubject} (or of any creature you press next)` : 'The next creature you drag'">Move<span v-if="moveSubject" class="toolbar-move-subject" data-testid="dm-move-subject"> {{ moveSubject }}</span></label>
          <select
            id="dm-move-mode-select"
            class="toolbar-move-select"
            :value="moveMode ?? 'walk'"
            title="How your next drag of a creature moves it (that one drag, then Walk again). The creature's own pop-up and right-click menu carry the same choice."
            @change="emit('setMoveMode', ($event.target as HTMLSelectElement).value as DmMoveChoice)"
          >
            <option v-for="m in shownMoveChoices" :key="m" :value="m" :title="DM_MOVE_HINT[m]">{{ DM_MOVE_LABEL[m] }}</option>
          </select>
        </div>
      </template>
      </div>
    </template>

    <div class="toolbar-spacer"></div>

    <!-- Zoom: icons alone are the convention here; each has its name for the tooltip and the reader. -->
    <div class="toolbar-group toolbar-zoom">
      <button type="button" class="tool-btn tool-btn--icon" title="Zoom out" aria-label="Zoom out" @click="emit('zoomOut')"><ZoomOut :size="16" :stroke-width="2" aria-hidden="true" /></button>
      <span class="zoom-label" aria-live="off">{{ zoomPercent }}%</span>
      <button type="button" class="tool-btn tool-btn--icon" title="Zoom in" aria-label="Zoom in" @click="emit('zoomIn')"><ZoomIn :size="16" :stroke-width="2" aria-hidden="true" /></button>
      <button type="button" class="tool-btn" title="Fit the whole map on the screen" aria-label="Fit the map" data-testid="tool-fit" @click="emit('fitToScreen')"><Maximize :size="16" :stroke-width="2" aria-hidden="true" /><span class="tb-word">Fit</span></button>
    </div>

    <div class="toolbar-sep"></div>

    <!-- Who is here -->
    <span class="connected-badge" :title="`${connectedCount} ${connectedCount === 1 ? 'person is' : 'people are'} at the table`">
      <span class="connected-dot" aria-hidden="true"></span>{{ connectedCount }}<span class="tb-word"> here</span>
    </span>

    <!-- Session controls. Start (idle/preparing/ended) + End are owner-only;
         a co-DM gets pause/resume (active/paused) but not lifecycle start/stop.
         Proving: the delve drives the session itself — no lifecycle buttons. -->
    <template v-if="isDm && !isProving">
      <div class="toolbar-group">
        <button
          v-if="isOwner || sessionState === 'active' || sessionState === 'paused'"
          type="button"
          class="session-btn"
          :class="{
            'session-btn--go': sessionState === 'idle' || sessionState === 'preparing' || sessionState === 'ended',
            'session-btn--pause': sessionState === 'active',
            'session-btn--resume': sessionState === 'paused',
            'is-busy': sessionBusy,
          }"
          :disabled="sessionBusy"
          :aria-busy="sessionBusy || undefined"
          :aria-label="sessionLabel"
          :title="sessionLabel"
          data-testid="session-btn"
          @click="onSessionAction"
        >
          <span v-if="sessionBusy" class="btn__spinner" aria-hidden="true"></span>
          <component :is="sessionState === 'active' ? Pause : Play" v-else :size="14" :stroke-width="2.25" aria-hidden="true" />
          <span class="session-word">{{ sessionLabel }}</span>
        </button>
        <button
          v-if="isOwner && (sessionState === 'active' || sessionState === 'paused')"
          type="button"
          class="session-btn session-btn--end"
          title="End the session"
          @click="emit('sessionAction', 'end')"
        ><StopIcon :size="13" :stroke-width="2.25" aria-hidden="true" /> End</button>
      </div>
    </template>
  </div>
</template>

<style scoped>
.vtt-toolbar {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  height: 40px;
  background: var(--bg-card);
  border-bottom: 1px solid var(--border-color);
  flex-shrink: 0;
}
.toolbar-group { display: flex; align-items: center; gap: 3px; flex: none; }
/* The DM's tools: in the row on a wide screen (`display: contents` — the wrapper is not a box there); a second row
   under the bar on a phone, opened by the DM button (below). */
.toolbar-dm { display: contents; }
/* (Under the bar and with two classes: the tool button's own `display`, set through the bar further down this sheet, would win over less.) */
.vtt-toolbar .tool-btn.dm-fold-btn { display: none; }
.toolbar-sep { flex: none; width: 1px; height: 22px; background: var(--border-color); margin: 0 4px; }
.toolbar-spacer { flex: 1; min-width: 4px; }

/* One button for every tool: an icon and a word. (`:deep` reaches the menus' buttons, which UiMenu renders.) */
.tool-btn, .vtt-toolbar :deep(.tool-btn) {
  flex: none; display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  height: 30px; min-width: 32px; padding: 0 9px;
  background: none; border: 1px solid transparent; border-radius: var(--border-radius);
  font-family: inherit; font-size: var(--text-xs); font-weight: 600; white-space: nowrap;
  color: var(--text-secondary); cursor: pointer;
  transition: background var(--motion-base), border-color var(--motion-base), color var(--motion-base), transform var(--motion-fast) var(--ease-out);
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
}
.tool-btn:hover, .vtt-toolbar :deep(.tool-btn:hover) { background: var(--bg-hover); border-color: var(--border-color); color: var(--text-primary); }
.tool-btn:active, .vtt-toolbar :deep(.tool-btn:active) { transform: translateY(1px) scale(0.985); }
.tool-btn:focus-visible, .vtt-toolbar :deep(.tool-btn:focus-visible) { outline: none; box-shadow: var(--focus-ring); }
/* The tool in hand. */
.tool-btn--active, .tool-btn--active:hover, .vtt-toolbar :deep(.tool-btn--active), .vtt-toolbar :deep(.tool-btn--active:hover) {
  background: var(--accent-gold); border-color: var(--accent-gold); color: var(--accent-ink);
}
/* A switch that is on. */
.tool-btn--on, .tool-btn--on:hover { border-color: var(--accent-gold); color: var(--accent-gold); background: rgba(196, 163, 90, 0.12); }
.tool-btn--icon { padding: 0; width: 30px; }

.toolbar-move { gap: 6px; }
.toolbar-move-label { font-size: var(--text-2xs); font-weight: 600; color: var(--text-secondary); }
.toolbar-move-subject { margin-left: 0.3em; font-weight: 700; color: var(--text-primary); max-width: 14ch; display: inline-block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: bottom; }
.toolbar-move-select {
  height: 30px; background: var(--bg-primary); color: var(--text-primary);
  border: 1px solid var(--border-color); border-radius: var(--border-radius);
  font-family: inherit; font-size: var(--text-xs); padding: 0 6px;
}
.toolbar-move-select:focus-visible { outline: none; box-shadow: var(--focus-ring); }

.zoom-label { font-size: var(--text-2xs); color: var(--text-secondary); min-width: 38px; text-align: center; font-variant-numeric: tabular-nums; }

.nameplate-color {
  width: 26px; height: 26px; padding: 0;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); background: none; cursor: pointer;
}

.connected-badge { flex: none; display: inline-flex; align-items: center; gap: 6px; font-size: var(--text-xs); color: var(--text-secondary); padding: 2px 6px; }
.connected-dot { width: 8px; height: 8px; border-radius: 50%; background: var(--accent-green); box-shadow: 0 0 0 3px rgba(91, 189, 114, 0.18); }

.session-btn {
  display: inline-flex; align-items: center; gap: 6px;
  height: 30px; padding: 0 12px;
  border: 1px solid var(--border-color); border-radius: var(--border-radius);
  font-family: inherit; font-size: var(--text-xs); font-weight: 600; white-space: nowrap;
  cursor: pointer; background: none; color: var(--text-primary);
  transition: background var(--motion-base), filter var(--motion-base), transform var(--motion-fast) var(--ease-out);
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
}
.session-btn:hover { background: var(--bg-hover); }
.session-btn:active:not(:disabled) { transform: translateY(1px) scale(0.985); }
.session-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.session-btn:disabled { cursor: progress; opacity: 0.8; }
.session-btn--go, .session-btn--resume { background: rgba(91, 189, 114, 0.14); border-color: var(--accent-green); color: var(--accent-green); }
.session-btn--go:hover, .session-btn--resume:hover { background: rgba(91, 189, 114, 0.24); }
.session-btn--pause { background: rgba(196, 163, 90, 0.14); border-color: var(--accent-gold); color: var(--accent-gold); }
.session-btn--pause:hover { background: rgba(196, 163, 90, 0.24); }
.session-btn--end { background: rgba(217, 91, 91, 0.1); border-color: var(--accent-red); color: var(--accent-red); }
.session-btn--end:hover { background: rgba(217, 91, 91, 0.2); }

/* ── A narrower window: the words give way, the icons and their names stay ── */
@media (max-width: 1239px) {
  .tb-word, .vtt-toolbar :deep(.ui-menu__trigger-label) { display: none; }
  .tool-btn, .vtt-toolbar :deep(.tool-btn) { padding: 0 7px; }
}
@media (max-width: 1023px) {
  .vtt-toolbar {
    gap: 4px; padding: 0 6px;
    overflow-x: auto; -webkit-overflow-scrolling: touch; scrollbar-width: none;
  }
  .vtt-toolbar::-webkit-scrollbar { display: none; }
  .toolbar-sep { margin: 0 2px; }
  .session-btn { padding: 0 8px; }
}
@media (max-width: 767px) {
  /* 0.8.357 (P1): a phone's bar FITS — it had been 717px of controls in a 390px row, scrolling with the session button,
     Fit and the players' view out of sight. The DM's tools fold under one button; the zoom buttons give way to the
     pinch every phone has (Fit stays); the session button keeps its icon and its name. */
  .vtt-toolbar { gap: 2px; padding: 0 4px; position: relative; overflow: visible; }
  .zoom-label { display: none; }
  .toolbar-sep { display: none; }
  .toolbar-spacer { flex: 1 1 4px; }
  .toolbar-zoom .tool-btn--icon { display: none; }
  .session-word { display: none; }
  .session-btn { padding: 0; width: 44px; justify-content: center; }
  .vtt-toolbar .tool-btn.dm-fold-btn { display: inline-flex; gap: 4px; }
  .connected-badge { padding: 2px 2px; gap: 4px; }
  .dm-fold-word { font-size: var(--text-xs); }
  .dm-fold-btn[aria-expanded="true"] .dm-fold-chev { transform: rotate(180deg); }
  .toolbar-dm {
    display: none;
    position: absolute; top: 100%; left: 0; right: 0; z-index: 30;
    flex-wrap: wrap; align-items: center; gap: 4px;
    padding: 4px 6px;
    background: var(--bg-card);
    border-bottom: 1px solid var(--border-color);
    box-shadow: var(--shadow-md);
  }
  .toolbar-dm.is-open { display: flex; }
  /* In the fold there is room for the words again. */
  .toolbar-dm .tb-word, .toolbar-dm :deep(.ui-menu__trigger-label) { display: inline; }
  .toolbar-dm .tool-btn, .toolbar-dm :deep(.tool-btn) { padding: 0 10px; }
}
@media (max-width: 767px) and (pointer: fine) {
  /* A narrow window with a mouse has no pinch: the zoom buttons stay. */
  .toolbar-zoom .tool-btn--icon { display: inline-flex; }
}
@media (max-width: 767px) and (pointer: coarse) {
  /* 42px wide, 44px tall: seven of them and the presence dot fit a 390px row. */
  .tool-btn, .vtt-toolbar :deep(.tool-btn) { min-width: 42px; padding: 0 6px; }
  .session-btn { width: 42px; }
}
@media (max-width: 380px) {
  .tool-btn, .vtt-toolbar :deep(.tool-btn) { min-width: 38px; padding: 0 4px; }
  .session-btn { width: 38px; }
}
/* A row that still does not fit (a tablet in portrait with every DM tool out) scrolls, and says so with a fading edge
   — only while it is cut (`v-overflow-flag`). */
.vtt-toolbar[data-overflows] {
  -webkit-mask-image: linear-gradient(90deg, #000 0, #000 calc(100% - 28px), transparent);
  mask-image: linear-gradient(90deg, #000 0, #000 calc(100% - 28px), transparent);
}
@media (pointer: coarse) {
  .vtt-toolbar { height: 48px; }
  .tool-btn, .vtt-toolbar :deep(.tool-btn) { min-width: 44px; height: 44px; }
  .tool-btn--icon { width: 44px; }
  .session-btn, .toolbar-move-select { height: 44px; }
}
/* 0.8.363 (lane V1): a 411px phone held the DM's row 17px too wide and End session went off the edge — the
   touch rule above (44px wide) came after the narrow-phone one and undid it. Still 44px tall. */
@media (max-width: 430px) and (pointer: coarse) {
  .tool-btn, .vtt-toolbar :deep(.tool-btn) { min-width: 38px; padding: 0 4px; }
  .tool-btn--icon { width: 38px; }
  .session-btn { width: 38px; }
  .vtt-toolbar { gap: 1px; padding: 0 2px; }
}
@media (prefers-reduced-motion: reduce) {
  .tool-btn, .vtt-toolbar :deep(.tool-btn), .session-btn { transition: none; }
  .tool-btn:active, .vtt-toolbar :deep(.tool-btn:active), .session-btn:active:not(:disabled) { transform: none; }
}
</style>
