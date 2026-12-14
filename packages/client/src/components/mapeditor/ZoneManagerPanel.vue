<script setup lang="ts">
import { computed } from 'vue';
import { useMapEditorStore } from '../../stores/mapEditor.js';

const store = useMapEditorStore();
/** 0.8.349: the panel changes the store only; a table that persists zones (VttPage's mapRuntime) listens here —
 *  dismissing an aura used to vanish on the screen and come back on refresh. */
const emit = defineEmits<{ change: [] }>();
/**
 * 0.8.366 (Discord Dec 7 — a counter with only a "Next Round" button and no explanation): at a campaign
 * table the round is the FIGHT's (the initiative tracker's), given here; null = no fight running. The counter was the
 * Map Builder's own round, which nothing at the table moved but this button — yet Sustain stamped it, while the table's
 * "not sustained last round" reminder read the fight's round, so a sustained zone could be called lapsed (or never be).
 * Absent (the Map Builder) = the map's own counter and its Next Round button, as before.
 */
const props = defineProps<{ fightRound?: number | null }>();
const atTable = computed(() => props.fightRound !== undefined);
/** The round the panel counts in: the fight's at a table, the map's own counter in the Map Builder. */
const roundNow = computed(() => (atTable.value ? props.fightRound ?? null : store.currentRound));

const zones = computed(() => store.effects);

function numToHex(n: number): string {
  return '#' + n.toString(16).padStart(6, '0');
}

function toggleHidden(id: string, hidden: boolean): void {
  store.updateZone(id, { hidden: !hidden });
  emit('change');
}

function dismiss(id: string): void {
  store.pushUndo();
  store.removeZone(id);
  emit('change');
}

function dismissAll(): void {
  if (zones.value.length === 0) return;
  store.pushUndo();
  for (const z of [...zones.value]) {
    store.removeZone(z.id);
  }
  emit('change');
}

function roundsRemaining(zone: typeof zones.value[0]): string | null {
  if (zone.duration == null || zone.roundPlaced == null || roundNow.value == null) return null;
  const remaining = zone.duration - (roundNow.value - zone.roundPlaced);
  if (remaining <= 0) return 'Expired';
  return `${remaining}R left`;
}

/** 4e duration badge (turn-aware zones from power cards). */
function durationBadge(zone: typeof zones.value[0]): string | null {
  switch (zone.durationType) {
    case 'sustain': {
      const last = zone.lastSustainedRound ?? zone.roundPlaced ?? 1;
      const fresh = roundNow.value == null || roundNow.value <= last + 1;
      return `sustain ${zone.sustainAction ?? 'minor'}${fresh ? '' : ' ⚠ lapsed?'}`;
    }
    case 'endOfOwnerNext': return 'until EoNT';
    case 'saveEnds': return 'save ends';
    case 'endOfEncounter': return 'until encounter ends';
    default: return null;
  }
}

function sustain(zone: typeof zones.value[0]): void {
  if (roundNow.value == null) return;
  store.updateZone(zone.id, { lastSustainedRound: roundNow.value });
  // 0.8.366: written for every seat (a sustain used to stay on this screen until the next zone change).
  emit('change');
}
</script>

<template>
  <div class="zone-panel">
    <!-- Header -->
    <div class="panel-header">
      <label class="section-label">Active Zones ({{ zones.length }})</label>
      <button
        class="dismiss-all-btn"
        :disabled="zones.length === 0"
        @click="dismissAll"
        title="Remove all zones"
      >
        Dismiss All
      </button>
    </div>

    <!-- Round tracker. 0.8.366: at a table, the fight's round (the initiative tracker moves it); no button. -->
    <div v-if="atTable" class="round-row round-row--table" data-testid="zone-round">
      <span v-if="fightRound != null" class="round-note"><b>Round {{ fightRound }}</b> of the fight — the initiative tracker moves it; Sustain marks a zone kept up this round.</span>
      <span v-else class="round-note">No fight is running — a zone's sustain and "until the end of your next turn" count the fight's rounds once one starts.</span>
    </div>
    <div v-else class="round-row">
      <span class="round-label">Round {{ store.currentRound }}</span>
      <button class="round-btn" @click="store.advanceRound()" title="Advance round (auto-expires timed zones)">
        Next Round →
      </button>
    </div>

    <!-- Zone list -->
    <div v-if="zones.length === 0" class="empty-hint">
      No active zones. Use the Template tool to create zones.
    </div>

    <div v-else class="zone-list">
      <div
        v-for="zone in zones"
        :key="zone.id"
        class="zone-item"
        :class="{ 'zone-hidden': zone.hidden }"
      >
        <!-- Color swatch + label -->
        <div class="zone-header-row">
          <span
            class="zone-swatch"
            :style="{ background: numToHex(zone.color) }"
          />
          <span class="zone-label">{{ zone.label }}</span>
          <span v-if="roundsRemaining(zone)" class="zone-duration">
            {{ roundsRemaining(zone) }}
          </span>
        </div>

        <!-- 4e duration line (own row — the badge crowded the title, the maintainer) -->
        <div v-if="durationBadge(zone)" class="zone-duration-line">{{ durationBadge(zone) }}</div>

        <!-- Meta info -->
        <div class="zone-meta">
          <span>{{ zone.cells.length }} cells</span>
          <span v-if="zone.sourceType" class="zone-source">{{ zone.sourceType }}</span>
          <span v-if="zone.ownerName" class="zone-source">{{ zone.ownerName }}'s</span>
        </div>

        <!-- Description -->
        <div v-if="zone.description" class="zone-desc">{{ zone.description }}</div>

        <!-- Actions -->
        <div class="zone-actions">
          <button
            v-if="zone.durationType === 'sustain'"
            class="zone-btn zone-btn--wide"
            :disabled="roundNow == null"
            :title="roundNow == null ? 'Sustain counts in a fight\'s rounds — start a fight first' : 'Mark sustained this round'"
            @click="sustain(zone)"
          >
            ⟳ Sustain
          </button>
          <button
            class="zone-btn"
            :title="zone.hidden ? 'Show zone' : 'Hide zone'"
            @click="toggleHidden(zone.id, !!zone.hidden)"
          >
            <UiGlyph :name="zone.hidden ? 'eye' : 'eye-off'" />
          </button>
          <button
            class="zone-btn zone-btn--danger"
            title="Dismiss zone"
            @click="dismiss(zone.id)"
          >
            ✕
          </button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.zone-panel {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 8px;
}

.panel-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.section-label {
  font-size: var(--text-2xs);
  font-weight: 700;
  letter-spacing: 0.05em;
  text-transform: uppercase;
  color: var(--text-muted, #666);
}

.dismiss-all-btn {
  font-size: var(--text-3xs);
  padding: 2px 6px;
  border-radius: var(--border-radius-sm);
  border: 1px solid #c0392b;
  background: color-mix(in srgb, #c0392b 14%, transparent);
  color: var(--accent-red);
  cursor: pointer;
  transition: all 0.1s;
}
.dismiss-all-btn:hover:not(:disabled) { background: color-mix(in srgb, #c0392b 28%, transparent); }
.dismiss-all-btn:disabled { opacity: 0.3; cursor: default; }

.round-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 6px;
  background: var(--bg-hover, #1e2028);
  border-radius: var(--border-radius-sm);
}

.round-row--table { display: block; }
.round-note { font-size: var(--text-xs); color: var(--text-secondary, #bbb); line-height: 1.35; }
.round-label {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-primary, #e8e8e8);
}

.round-btn {
  font-size: var(--text-2xs);
  padding: 2px 7px;
  border-radius: var(--border-radius-sm);
  border: 1px solid var(--border-color, #444);
  background: transparent;
  color: var(--text-secondary, #aaa);
  cursor: pointer;
  transition: all 0.1s;
}
.round-btn:hover {
  background: var(--bg-hover, #252830);
  color: var(--text-primary, #e8e8e8);
}

.empty-hint {
  font-size: var(--text-2xs);
  color: var(--text-muted, #555);
  text-align: center;
  padding: 12px 4px;
  line-height: 1.5;
}

.zone-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.zone-item {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px 7px;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius);
  background: var(--bg-surface, #181b22);
  transition: opacity 0.15s;
}
.zone-item.zone-hidden { opacity: 0.45; }

.zone-header-row {
  display: flex;
  align-items: center;
  gap: 5px;
}

.zone-swatch {
  width: 10px;
  height: 10px;
  border-radius: 2px;
  flex-shrink: 0;
  opacity: 0.85;
}

.zone-label {
  flex: 1;
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-primary, #e8e8e8);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.zone-duration {
  font-size: var(--text-3xs);
  color: var(--accent, #7b5ea7);
  font-weight: 600;
  white-space: nowrap;
}

.zone-meta {
  display: flex;
  gap: 6px;
  font-size: var(--text-3xs);
  color: var(--text-muted, #666);
}

.zone-source {
  color: var(--text-muted, #555);
  font-style: italic;
}

.zone-desc {
  font-size: var(--text-2xs);
  color: var(--text-secondary, #aaa);
  line-height: 1.3;
}

.zone-duration-line {
  font-size: var(--text-3xs);
  color: var(--accent, #7b5ea7);
  font-weight: 600;
  margin-top: 1px;
}

.zone-btn--wide {
  width: auto !important;
  padding: 0 8px;
  white-space: nowrap;
}

.zone-actions {
  flex-wrap: wrap;

  display: flex;
  justify-content: flex-end;
  gap: 3px;
  margin-top: 1px;
}

.zone-btn {
  width: 22px;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: var(--border-radius-sm);
  border: 1px solid var(--border-color, #333);
  background: transparent;
  cursor: pointer;
  font-size: var(--text-2xs);
  transition: all 0.1s;
  color: var(--text-secondary, #aaa);
}
.zone-btn:hover { background: var(--bg-hover, #252830); color: var(--text-primary, #e8e8e8); }
.zone-btn--danger { border-color: #c0392b; color: var(--accent-red); }
.zone-btn--danger:hover { background: color-mix(in srgb, #c0392b 20%, transparent); }
</style>
