<script setup lang="ts">
/**
 * AttackResolutionOverlay — Shows hit/miss results on the map after multi-target attack.
 *
 * Displays green checkmarks on hits, red X on misses, with roll totals.
 * Auto-dismisses after 4 seconds. Mobile: high-contrast, large indicators.
 */
import { ref, computed, onMounted, onUnmounted } from 'vue';
import type { MultiTargetResult } from '../../composables/useCombatAutomation.js';
import { clampPanelPosition, onViewportChange, samePanelPoint } from '../../utils/floatingPanel.js';

const props = defineProps<{
  result: MultiTargetResult;
  /** Map token positions to screen coordinates (provided by parent). */
  tokenPositions: Map<string, { screenX: number; screenY: number }>;
  /** Whether the viewer may apply damage (DM only — players lack write
   *  access to monster tokens; their summary goes to the session log). */
  canApply?: boolean;
  /** 0.8.345: the damage already landed as the roll finished (the campaign's automatic apply) — the
   *  result stays up to read, with no Apply to press. */
  applied?: boolean;
  /** 0.8.365 (lane R, EWw0opTa): every rider the result lays and on whom — the Hit / Miss / Effect lines'
   *  conditions, numbers, next-attack riders and named notes, the user's own side too — each with a box to untick. Before
   *  Apply an unticked rider does not land; once landed (an automatic apply, the user's own side) unticking takes it off. */
  riders?: Array<{ key: string; on: string; text: string }>;
  skipped?: Set<string>;
}>();

const emit = defineEmits<{
  (e: 'dismiss'): void;
  /** Apply the (shared) damage roll to every hit target via token effects. */
  (e: 'apply-damage'): void;
  /** Player asks the DM to apply (routed through the vtt-prompts channel). */
  (e: 'request-apply'): void;
  /** 0.8.365: a rider ticked (true) or unticked (false). */
  (e: 'toggle-rider', key: string, on: boolean): void;
}>();
const ridersOpen = ref(false);

const visible = ref(true);
let timer: ReturnType<typeof setTimeout> | null = null;

// Drag the summary bar out of the way (it covered docked panels with no
// way to move it). Once dragged it pins to left/top.
const summaryPos = ref<{ x: number; y: number } | null>(null);
const summaryStyle = computed(() => summaryPos.value
  ? { left: `${summaryPos.value.x}px`, top: `${summaryPos.value.y}px`, bottom: 'auto', transform: 'none' }
  : undefined);
const summaryEl = ref<HTMLElement | null>(null);
let summaryDragging = false;
/** 5q7iSrscb83CUyYVhOXR #9: the bar stays inside the map — whole — however far it is dragged, and comes back in when
 *  the window changes size or turns (it could be dragged past the right and bottom edges and lost). */
function clampSummary(el: HTMLElement, x: number, y: number): { x: number; y: number } {
  const host = el.offsetParent as HTMLElement | null;
  return clampPanelPosition({ x, y }, { w: el.offsetWidth, h: el.offsetHeight },
    { width: host?.clientWidth ?? window.innerWidth, height: host?.clientHeight ?? window.innerHeight }, 4);
}
function reclampSummary(): void {
  const el = summaryEl.value;
  if (!el || !summaryPos.value || summaryDragging) return;
  const to = clampSummary(el, summaryPos.value.x, summaryPos.value.y);
  if (!samePanelPoint(to, summaryPos.value)) summaryPos.value = to;
}
const stopViewportWatch = onViewportChange(reclampSummary);
function startSummaryDrag(e: PointerEvent): void {
  const el = (e.target as HTMLElement).closest('.attack-summary') as HTMLElement | null;
  if (!el || (e.button ?? 0) !== 0) return;
  const rect = el.getBoundingClientRect();
  const parent = el.offsetParent?.getBoundingClientRect() ?? { left: 0, top: 0 };
  const offX = e.clientX - rect.left;
  const offY = e.clientY - rect.top;
  summaryDragging = true;
  try { (e.currentTarget as Element | null)?.setPointerCapture?.(e.pointerId); } catch { /* inactive pointer */ }
  const move = (ev: PointerEvent) => {
    summaryPos.value = clampSummary(el, ev.clientX - parent.left - offX, ev.clientY - parent.top - offY);
  };
  const up = () => {
    summaryDragging = false;
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
}

onMounted(() => {
  // Give the DM time to press Apply when damage is on the table.
  const hasApply = props.result.targets.some(t => (t.hit && t.damageRoll) || t.applyDamage != null)
    || (props.result.alwaysEffects ?? []).length > 0;
  timer = setTimeout(() => {
    visible.value = false;
    emit('dismiss');
  }, hasApply ? 15000 : 4000);
});

onUnmounted(() => {
  if (timer) clearTimeout(timer);
  stopViewportWatch();
});
</script>

<template>
  <div v-if="visible" class="attack-overlay">
    <!-- Power name banner -->
    <div class="attack-banner">
      <span class="attack-power-name">{{ result.powerName }}</span>
      <span class="attack-vs">+{{ result.attackBonus }} vs {{ result.defense }}</span>
    </div>

    <!-- Per-target indicators (positioned near tokens) -->
    <div
      v-for="t in result.targets"
      :key="t.tokenId"
      class="target-indicator"
      :class="{ 'target-indicator--hit': t.hit, 'target-indicator--miss': !t.hit, 'target-indicator--crit': t.attackRoll.isCritical }"
      :style="{
        left: (tokenPositions.get(t.tokenId)?.screenX ?? 0) + 'px',
        top: (tokenPositions.get(t.tokenId)?.screenY ?? 0) + 'px',
      }"
    >
      <div class="indicator-icon">{{ t.hit ? (t.attackRoll.isCritical ? '20!' : '✓') : '✗' }}</div>
      <div class="indicator-roll">{{ t.attackRoll.total + (t.situational?.penalty ?? 0) }}</div>
      <div v-if="t.situational" class="indicator-situational" :title="t.situational.reason">{{ t.situational.reason }}</div>
      <div class="indicator-name">{{ t.tokenName }}<span v-if="t.bloodied" title="Target is bloodied — bloodied-gated riders apply"> <UiGlyph name="droplet" /></span></div>
      <div v-if="(t.applyDamage ?? (t.hit ? t.damageRoll?.total : null)) != null" class="indicator-damage">
        {{ t.applyDamage ?? t.damageRoll?.total }} dmg<span v-if="t.damageNote" class="indicator-damage-note"> ({{ t.damageNote }})</span>
      </div>
      <!-- What BUMPED that number. A Discord warlock asked whether their Curse
           damage was in the roll because nothing on screen said: the riders
           were already computed and named (`riderNotes`), and only the total
           was shown. Each one is now on its own line under the damage. -->
      <div v-for="(note, n) in (t.riderNotes ?? [])" :key="`${t.tokenId}-rider-${n}`" class="indicator-rider">
        + {{ note }}
      </div>
    </div>

    <!-- Summary at bottom — draggable: it covered docked panels and
         couldn't be moved out of the way. -->
    <div ref="summaryEl" class="attack-summary" :style="summaryStyle">
      <span class="summary-drag" title="Drag to move" @pointerdown.prevent="startSummaryDrag">⠿</span>
      <span class="summary-hits">{{ result.targets.filter(t => t.hit).length }} hit</span>
      <span class="summary-sep">/</span>
      <span class="summary-misses">{{ result.targets.filter(t => !t.hit).length }} miss</span>
      <!-- Parsed Hit/Effect riders ride the apply (table-complete GAP A).
           Effect-line riders are unconditional and land hit or miss. -->
      <span v-if="(result.effects ?? []).length || (result.alwaysEffects ?? []).length || (result.missEffects ?? []).length" class="summary-effects" title="Parsed from the power's Hit/Effect/Miss text — Hit riders land on hits, Effect riders on everyone, Miss riders on misses, with real durations">
        + {{ [...(result.effects ?? []), ...(result.alwaysEffects ?? [])].map(e => e.text).join(' · ') }}<template v-if="(result.missEffects ?? []).length"> · miss: {{ (result.missEffects ?? []).map(e => e.text).join(' · ') }}</template>
      </span>
      <button v-if="(riders ?? []).length" class="summary-riders-toggle" :aria-expanded="ridersOpen" title="What this attack lays, and on whom — untick a line to leave it off" @click="ridersOpen = !ridersOpen">{{ (riders ?? []).length }} effect{{ (riders ?? []).length === 1 ? '' : 's' }}</button>
      <span v-if="result.missHalf" class="summary-miss-half" title="Miss: Half damage — misses take half the damage roll (minions take none)">miss: half</span>
      <span v-if="applied" class="summary-applied" title="The rolled damage and riders landed on the targets as the roll finished (campaign setting: Apply Rolled Damage Automatically)">Applied</span>
      <button
        v-else-if="canApply && result.targets.some(t => t.hit || t.applyDamage != null || (result.alwaysEffects ?? []).length > 0)"
        class="summary-apply"
        @click="emit('apply-damage'); visible = false; emit('dismiss')"
      >Apply</button>
      <button
        v-else-if="result.targets.some(t => (t.hit && t.damageRoll) || t.applyDamage != null)"
        class="summary-apply"
        @click="emit('request-apply'); visible = false; emit('dismiss')"
      >Ask DM to apply</button>
      <button class="summary-dismiss" @click="visible = false; emit('dismiss')">Dismiss</button>
      <ul v-if="ridersOpen && (riders ?? []).length" class="summary-riders" data-attack-riders>
        <li v-for="r in riders" :key="r.key">
          <label><input type="checkbox" :checked="!skipped?.has(r.key)" @change="emit('toggle-rider', r.key, ($event.target as HTMLInputElement).checked)"> <span class="rider-on">{{ r.on }}:</span> {{ r.text }}</label>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped>
.attack-overlay {
  position: absolute;
  inset: 0;
  pointer-events: none;
  z-index: 30;
}
.attack-overlay > * { pointer-events: auto; }

.attack-banner {
  position: absolute; top: 8px; left: 50%; transform: translateX(-50%);
  background: rgba(0,0,0,0.85); border: 1px solid var(--accent, #7b5ea7);
  border-radius: var(--border-radius); padding: 4px 14px; display: flex; gap: 8px; align-items: baseline;
  z-index: 31;
}
.attack-power-name { font-weight: 700; font-size: var(--text-base); color: var(--accent, #7b5ea7); }
.attack-vs { font-size: var(--text-xs); color: var(--text-muted, #888); font-family: monospace; }

.target-indicator {
  position: absolute;
  transform: translate(-50%, -120%);
  display: flex; flex-direction: column; align-items: center;
  animation: indicator-pop 0.3s ease-out;
  z-index: 31;
}
@keyframes indicator-pop {
  from { transform: translate(-50%, -120%) scale(0.5); opacity: 0; }
  to { transform: translate(-50%, -120%) scale(1); opacity: 1; }
}

.indicator-icon {
  width: 32px; height: 32px; border-radius: 50%; display: flex;
  align-items: center; justify-content: center;
  font-weight: 800; font-size: var(--text-lg);
}
.target-indicator--hit .indicator-icon { background: rgba(68,170,68,0.9); color: #fff; }
.target-indicator--miss .indicator-icon { background: rgba(204,68,68,0.9); color: #fff; }
.target-indicator--crit .indicator-icon { background: rgba(255,215,0,0.9); color: #000; font-size: var(--text-xs); }

.indicator-roll {
  font-size: var(--text-2xs); font-weight: 700; color: #fff; text-shadow: 0 1px 3px #000;
  margin-top: 1px;
}
.indicator-name {
  font-size: var(--text-3xs); color: rgba(255,255,255,0.7); text-shadow: 0 1px 2px #000;
  max-width: 80px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; text-align: center;
}
.indicator-damage {
  font-size: var(--text-3xs); font-weight: 700; color: var(--accent-red); text-shadow: 0 1px 2px #000;
}
.indicator-damage-note { font-weight: 600; color: var(--accent-gold); }
.indicator-rider { font-size: var(--text-2xs); color: var(--accent-gold); line-height: 1.25; }
.summary-miss-half {
  font-size: var(--text-2xs); font-weight: 700; color: var(--accent-gold);
  border: 1px solid rgba(216,195,122,0.35); border-radius: var(--border-radius-sm); padding: 0 5px;
}

.attack-summary {
  position: absolute; bottom: 8px; left: 50%; transform: translateX(-50%);
  background: rgba(0,0,0,0.85); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); padding: 4px 14px; display: flex; gap: 6px; align-items: center;
  font-size: var(--text-sm); z-index: 31;
}
.summary-drag {
  cursor: grab; color: var(--text-muted, #888); user-select: none;
  touch-action: none; font-size: var(--text-base); padding: 0 2px;
}
.summary-drag:active { cursor: grabbing; }
/* A finger-sized handle on touch screens (5q7iSrscb83CUyYVhOXR #9). */
@media (pointer: coarse) { .summary-drag { min-width: 44px; min-height: 44px; display: inline-flex; align-items: center; justify-content: center; } }
.summary-hits { color: var(--accent-green); font-weight: 700; }
.summary-sep { color: var(--text-muted, #888); }
.summary-misses { color: var(--accent-red); font-weight: 700; }
.summary-dm-note { font-size: var(--text-xs); color: var(--text-muted, #999); }
.summary-effects {
  font-size: var(--text-2xs); color: var(--accent-gold, #c4a35a);
  max-width: 340px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.summary-riders-toggle {
  font-size: var(--text-2xs); color: var(--accent-gold, #c4a35a); background: none; cursor: pointer;
  border: 1px solid rgba(216,195,122,0.35); border-radius: var(--border-radius-sm); padding: 0 6px;
}
.summary-riders {
  position: absolute; bottom: 100%; left: 0; margin: 0 0 4px; padding: 6px 10px; list-style: none;
  background: rgba(0,0,0,0.9); border: 1px solid var(--border-color, #444); border-radius: var(--border-radius);
  max-width: min(520px, 90vw); max-height: 40vh; overflow: auto; font-size: var(--text-2xs); color: var(--text-primary, #e8e8e8);
}
.summary-riders li + li { margin-top: 3px; }
.summary-riders .rider-on { color: var(--accent-gold, #c4a35a); }
.summary-dismiss {
  margin-left: 8px; padding: 2px 8px; border-radius: var(--border-radius-sm); border: 1px solid var(--border-color, #555);
  background: none; color: var(--text-muted, #888); cursor: pointer; font-size: var(--text-2xs);
}
.summary-dismiss:hover { color: var(--text-primary, #e8e8e8); }

.summary-apply {
  background: rgba(91, 189, 114, 0.15);
  border: 1px solid rgba(91, 189, 114, 0.5);
  color: var(--accent-green);
  border-radius: var(--border-radius);
  padding: 4px 12px;
  font-size: var(--text-base);
  font-weight: 700;
  cursor: pointer;
}
.summary-apply:hover { background: rgba(91, 189, 114, 0.28); }
/* 0.8.345: the automatic apply's receipt, where the Apply button would be. */
.summary-applied { color: var(--accent-green); font-size: var(--text-sm); font-weight: 700; padding: 4px 8px; }

@media (max-width: 767px) {
  .indicator-icon { width: 40px; height: 40px; font-size: var(--text-lg2); }
  .attack-banner { padding: 6px 16px; }
}

.indicator-situational {
  font-size: var(--text-3xs); color: var(--accent-gold); white-space: nowrap;
}
</style>
