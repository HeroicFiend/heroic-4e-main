<script setup lang="ts">
import { vOverflowFlag } from '../../directives/overflowFlag.js';
/**
 * PlayerStatusStrip — Always-visible strip showing player's HP, conditions, and key resources.
 *
 * Compact bar: HP bar + conditions + surge count + AP count.
 * Tap to open the Vitals panel (hit points, surges, Second Wind, action points — the left rail's, a sheet on a phone).
 *
 * 0.8.363 (etUhBrwi — "Shrink the HP bar at the top to leave room for the movement thing to go over on that
 * same top row"): on a phone it is ONE line again — name, hit points, surges, action points, speed and the move mode —
 * where 0.8.357 had wrapped it onto two (75px). Conditions take a line under it only while there are any, and the rests
 * only out of a fight.
 */
import { ref, computed } from 'vue';
import type { ActiveCondition } from '../../data/conditions4e.js';
import { badgeColor, conditionLine, conditionTitle, durationWords } from '../../utils/conditionTiming.js';
import { hpBarSegments } from '../../utils/hpBarSegments.js';

const props = defineProps<{
  characterName: string;
  /** Uploaded character image (shown left of the name). */
  portraitUrl?: string | null;
  isConnected: boolean;
  currentHp: number;
  maxHp: number;
  tempHp: number;
  surgesRemaining: number;
  surgesPerDay: number;
  actionPoints: number;
  isBloodied: boolean;
  isDying: boolean;
  activeConditions: ActiveCondition[];
  markedBy: string | null;
  /** 0.8.363: a token's name by id, for "until the end of Wharton's next turn". */
  nameOf?: (tokenId: string) => string | null | undefined;
  /** Show Short/Extended Rest buttons (out of combat). */
  showRests?: boolean;
  /** All characters this player has shared (picker shows when > 1). */
  characters?: Array<{ id: string; name: string }>;
  selectedCharId?: string | null;
  /** Base speed in squares (cached from the builder). */
  speed?: number;
  /** Active movement mode. */
  moveMode?: 'walk' | 'run' | 'charge' | 'shift' | 'squeeze' | 'crawl' | 'teleport' | 'forced' | 'granted' | 'standUp' | 'fly';
  /** 0.8.351 (V-CTABLE): the by-hand campaign table — its extra modes (a card's teleport or granted move, forced
   *  movement, Stand up) cost the turn's move action differently. Off in a delve, where the engine moves. */
  tableModes?: boolean;
  /** The character is prone (offers Stand up at a by-hand table). */
  prone?: boolean;
  /** v9MKQkbepepSFuFnJDVu: the delve is over. Nothing here moves any more, and the strip
   *  should not keep offering a movement mode as though the next square were still yours to pick. */
  movementOver?: boolean;
}>();

const emit = defineEmits<{
  (e: 'expand'): void;
  (e: 'short-rest'): void;
  (e: 'extended-rest'): void;
  (e: 'select-character', charId: string): void;
  (e: 'open-sheet'): void;
  (e: 'set-move-mode', mode: 'walk' | 'run' | 'charge' | 'shift' | 'squeeze' | 'crawl' | 'teleport' | 'forced' | 'granted' | 'standUp'): void;
}>();

/** The duration words' names: this character for "its own next turn", the map's tokens for anyone else's. */
const words = computed(() => ({ nameOf: props.nameOf, afflictedName: props.characterName }));

const hpPercent = computed(() =>
  props.maxHp > 0 ? Math.max(0, Math.min(100, (props.currentHp / props.maxHp) * 100)) : 100,
);
/** 0.8.363 (liqqmrZq): the bar's hit point fill and its blue temporary hit point segment (utils/hpBarSegments). */
const hpSeg = computed(() => (props.maxHp > 0 ? hpBarSegments(props.currentHp, props.maxHp, props.tempHp) : { hp: 1, temp: 0, ratio: 1 }));
const tempShown = computed(() => Math.max(0, Math.floor(props.tempHp ?? 0)));

/** 0.8.365 (9siOEVMi: "in Paragon+ tiers there will be so many conditions it'll take up a ton of screen real
 *  estate"): on a phone the conditions line folds to one chip ("3 conditions") and back, remembered per browser. A wider
 *  screen keeps them on the strip's own line and has no fold. */
const CONDS_FOLDED_KEY = 'h4e-vtt-strip-conds-folded';
const condsFolded = ref((() => { try { return localStorage.getItem(CONDS_FOLDED_KEY) === '1'; } catch { return false; } })());
const condCount = computed(() => props.activeConditions.length + (props.markedBy ? 1 : 0));
function toggleConds(): void {
  condsFolded.value = !condsFolded.value;
  try { localStorage.setItem(CONDS_FOLDED_KEY, condsFolded.value ? '1' : '0'); } catch { /* private window */ }
}

const hpColor = computed(() => {
  if (props.isDying) return '#880000';
  if (hpPercent.value <= 25) return '#e05252';
  if (hpPercent.value <= 50) return '#d97706';
  return '#5bbd72';
});
</script>

<template>
  <div v-overflow-flag class="status-strip" @click="emit('expand')">
    <!-- Character identity / picker -->
    <span v-if="portraitUrl" class="strip-portrait">
      <img :src="portraitUrl" alt="" class="strip-portrait-img" />
    </span>
    <select
      v-if="(characters?.length ?? 0) > 1"
      class="strip-char-select"
      :value="selectedCharId ?? undefined"
      title="Switch character"
      @click.stop
      @change="emit('select-character', ($event.target as HTMLSelectElement).value)"
    >
      <option v-for="c in characters" :key="c.id" :value="c.id">{{ c.name }}</option>
    </select>
    <span v-else class="strip-char-name" :title="characterName">{{ characterName }}</span>

    <!-- HP bar (mini) -->
    <div class="strip-hp">
      <div class="strip-hp-bar" :title="tempShown > 0 ? `${currentHp}/${maxHp} hit points and ${tempShown} temporary hit points` : undefined">
        <div class="strip-hp-fill" :class="{ 'strip-hp-fill--joined': tempShown > 0 }" :style="{ width: hpSeg.hp * 100 + '%', background: hpColor }"></div>
        <div v-if="tempShown > 0" class="strip-hp-temp" data-strip-temp-hp :style="{ left: hpSeg.hp * 100 + '%', width: hpSeg.temp * 100 + '%' }"></div>
      </div>
      <span class="strip-hp-text" :class="{ 'strip-hp--bloodied': isBloodied, 'strip-hp--dying': isDying }">
        {{ currentHp }}/{{ maxHp }}<span v-if="tempShown > 0" class="strip-hp-temp-text" :title="`${tempShown} temporary hit points`"> +{{ tempShown }}</span>
      </span>
    </div>

    <!-- Conditions, each with how long it lasts (0.8.363 — it was a row of unlabelled dots) -->
    <div v-if="activeConditions.length > 0 || markedBy" class="strip-conditions" :class="{ 'strip-conditions--folded': condsFolded }" data-strip-conditions>
      <button
        type="button"
        class="strip-cond-fold"
        :aria-expanded="!condsFolded"
        :aria-label="condsFolded ? `Show ${condCount} condition${condCount === 1 ? '' : 's'}` : 'Fold the conditions'"
        data-testid="strip-cond-fold"
        @click.stop="toggleConds"
      ><UiGlyph :name="condsFolded ? 'chevron-right' : 'chevron-down'" aria-hidden="true" /><span v-if="condsFolded" class="strip-cond-count">{{ condCount }} condition{{ condCount === 1 ? '' : 's' }}</span></button>
      <span
        v-for="ac in activeConditions.slice(0, 4)"
        :key="ac.conditionId"
        class="strip-cond"
        :style="{ borderLeftColor: badgeColor(ac.conditionId) }"
        :title="conditionLine(ac, words)"
      ><b>{{ conditionTitle(ac) }}</b><span v-if="durationWords(ac.duration, words, ac.conditionId)" class="strip-cond-dur"> {{ durationWords(ac.duration, words, ac.conditionId) }}</span></span>
      <span v-if="markedBy" class="strip-cond strip-cond--mark" :title="`Marked by ${markedBy}`"><UiGlyph name="shield" /> {{ markedBy }}</span>
      <span v-if="activeConditions.length > 4" class="strip-cond-more" :title="activeConditions.slice(4).map(c => conditionLine(c, words)).join('; ')">+{{ activeConditions.length - 4 }}</span>
    </div>

    <!-- Surges -->
    <div class="strip-resource strip-resource--surges" title="Healing Surges remaining / per day" :aria-label="`Healing surges ${surgesRemaining} of ${surgesPerDay}`">
      <span class="strip-resource-label">Surges</span>
      <UiGlyph name="heart" class="strip-resource-icon" aria-hidden="true" />
      <span class="strip-resource-val">{{ surgesRemaining }}/{{ surgesPerDay }}</span>
    </div>

    <!-- AP -->
    <div v-if="actionPoints > 0" class="strip-resource strip-resource--ap" title="Action Points">
      <span class="strip-resource-val">{{ actionPoints }}AP</span>
    </div>

    <!-- Speed + movement mode. A finished delve keeps the number and drops the picker: nothing moves now. -->
    <div v-if="movementOver" class="strip-resource strip-resource--move" title="This delve is over — the map is the record of it now.">
      <span class="strip-resource-label">Move</span>
      <span v-if="speed != null" class="strip-resource-val">{{ speed }}</span>
      <span class="strip-over">delve over</span>
    </div>
    <div v-else class="strip-resource strip-resource--move" title="Movement mode">
      <span class="strip-resource-label strip-resource-label--move">Move</span>
      <span v-if="speed != null" class="strip-resource-val">{{ speed }}</span>
      <select
        class="strip-move-select"
        aria-label="Movement mode"
        :value="moveMode ?? 'walk'"
        title="Movement mode: Walk (speed) · Run (+2, grant CA, -5 attacks) · Charge (speed, at least 2 squares, ends where you can attack; +1 to the melee basic attack — or a power usable as one — that ends it) · Shift (1 square, no OAs) · Squeeze (half speed through a tight gap, -5 attacks, grant CA) · Crawl (prone: half speed, or stand up first)"
        @click.stop
        @change="emit('set-move-mode', ($event.target as HTMLSelectElement).value as 'walk' | 'run' | 'charge' | 'shift' | 'squeeze' | 'crawl' | 'teleport' | 'forced' | 'granted' | 'standUp')"
      >
        <option value="walk">Walk</option>
        <option value="run">Run</option>
        <option value="charge">Charge</option>
        <option value="shift">Shift (1 square)</option>
        <option value="squeeze">Squeeze</option>
        <option value="crawl">Crawl</option>
        <template v-if="tableModes">
          <option value="teleport" title="A card's teleport: the card paid its action, the drag costs no move action">Teleport (card)</option>
          <option value="granted" title="A card's shift or move: the card paid its action, the drag costs no move action">Card's move</option>
          <option value="forced" title="Pulled, pushed or slid by someone else's effect: costs none of your actions">Forced (pull/push/slide)</option>
          <option v-if="prone" value="standUp" title="Stand up from prone: a move action">Stand up (move action)</option>
        </template>
      </select>
    </div>

    <!-- Full character sheet (new tab) -->
    <button
      v-if="selectedCharId"
      class="strip-rest-btn strip-sheet-btn"
      title="Open the full character sheet in a new tab"
      @click.stop="emit('open-sheet')"
    >Sheet <UiGlyph name="arrow-up-right" /></button>

    <!-- Rests (out of combat) -->
    <template v-if="showRests">
      <button class="strip-rest-btn" title="Short Rest (5 min): spend surges, regain encounter powers" @click.stop="emit('short-rest')">Short Rest</button>
      <button class="strip-rest-btn" title="Extended Rest (6 hrs): full HP, surges, and powers" @click.stop="emit('extended-rest')">Ext. Rest</button>
    </template>

    <!-- Connection -->
    <span class="strip-connected" :class="{ 'is-online': isConnected }">
      {{ isConnected ? '●' : '○' }}
    </span>
  </div>
</template>

<style scoped>
.strip-char-select {
  background: var(--bg-primary, #111111);
  border: 1px solid var(--border-color, #2e2e2e);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e6e1);
  font-size: var(--text-xs);
  padding: 2px 4px;
  max-width: 140px;
  cursor: pointer;
}
.strip-char-select:focus { border-color: var(--accent, #c4a35a); outline: none; }
.strip-char-name {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--text-primary, #e8e6e1);
  max-width: 140px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.strip-move-select {
  background: var(--bg-primary, #111111);
  border: 1px solid var(--border-color, #2e2e2e);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary, #cbcbc9);
  font-size: var(--text-2xs);
  padding: 1px 2px;
  cursor: pointer;
}
.strip-move-select:focus { border-color: var(--accent, #c4a35a); outline: none; }
.strip-over {
  font-size: var(--text-3xs); text-transform: uppercase; letter-spacing: 0.04em;
  color: var(--text-muted, #8a8a88); white-space: nowrap;
}
.strip-resource-label {
  font-size: var(--text-3xs);
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: var(--text-muted, #a2a2a0);
}
.strip-rest-btn {
  background: none;
  border: 1px solid var(--border-color, #2e2e2e);
  border-radius: var(--border-radius-sm);
  color: var(--text-secondary, #cbcbc9);
  font-size: var(--text-2xs);
  padding: 2px 8px;
  cursor: pointer;
  white-space: nowrap;
}
.strip-rest-btn:hover { border-color: var(--accent, #c4a35a); color: var(--text-primary, #e8e6e1); }

.strip-portrait {
  width: 24px; height: 24px; border-radius: 50%;
  overflow: hidden; flex-shrink: 0;
  border: 1px solid var(--border-color, #333);
}
.strip-portrait-img { width: 100%; height: 100%; object-fit: cover; display: block; }

.status-strip {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 10px;
  height: 36px;
  background: var(--bg-card, #1a1d24);
  border-top: 1px solid var(--border-color, #333);
  flex-shrink: 0;
  cursor: pointer;
  user-select: none;
}
.status-strip:hover { background: var(--bg-hover, #22252f); }

.strip-hp { display: flex; align-items: center; gap: 4px; min-width: 80px; }
.strip-hp-bar { position: relative; flex: 1; height: 6px; background: var(--bg-active, #333); border-radius: var(--border-radius-sm); overflow: hidden; min-width: 40px; }
.strip-hp-fill { height: 100%; border-radius: var(--border-radius-sm); transition: width 0.2s; }
/* 0.8.363: temporary hit points, appended to the hit points' fill. */
/* 0.8.366 (NnqkYsRn): a dark divider at the join and light stripes on the temporary hit points, so the
   two read apart without telling green from blue (0.8.365 dropped the outline that had parted them). */
.strip-hp-temp { position: absolute; top: 0; height: 100%; min-width: 3px; background: #4aa8ff; box-shadow: inset 2px 0 0 rgba(0, 0, 0, 0.85); background-image: repeating-linear-gradient(135deg, rgba(255, 255, 255, 0.3) 0 2px, transparent 2px 5px); border-radius: 0 var(--border-radius-sm) var(--border-radius-sm) 0; transition: left 0.2s, width 0.2s; }
/* 0.8.365 (NnqkYsRn): one bar — a straight join, the outer end rounded (on the blue). */
.strip-hp-fill--joined { border-radius: var(--border-radius-sm) 0 0 var(--border-radius-sm); }
.strip-hp-temp-text { color: #7cc0ff; font-weight: 700; }
.strip-hp-text { font-size: var(--text-xs); font-weight: 700; color: var(--text-primary, #e8e8e8); white-space: nowrap; }
.strip-hp--bloodied { color: var(--accent-amber); }
.strip-hp--dying { color: var(--accent-red); }

.strip-conditions { display: flex; align-items: center; gap: 3px; }
.strip-conditions { flex-wrap: wrap; min-width: 0; }
.strip-cond {
  display: inline-flex; align-items: baseline; gap: 3px; max-width: 220px; padding: 1px 5px; flex-shrink: 1; min-width: 0;
  border: 1px solid rgba(255, 255, 255, 0.18); border-left-width: 3px; border-radius: var(--border-radius-sm);
  font-size: var(--text-2xs); color: var(--text-primary, #e8e8e8); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
}
.strip-cond b { font-weight: 700; }
.strip-cond-dur { color: var(--text-secondary, #bbb); }
.strip-cond--mark { border-left-color: #4488cc; }
.strip-cond-more { font-size: var(--text-2xs); color: var(--text-muted, #888); }
/* 0.8.365 (9siOEVMi): the fold is a phone's only. */
.strip-cond-fold {
  display: none; align-items: center; gap: 4px; padding: 2px 6px; border-radius: var(--border-radius-sm); cursor: pointer;
  background: rgba(255, 255, 255, 0.04); border: 1px solid var(--border-color, #444); color: var(--text-secondary, #bbb);
  font-size: var(--text-2xs); min-height: 28px;
}

.strip-resource { display: flex; align-items: center; gap: 2px; font-size: var(--text-2xs); color: var(--text-secondary, #bbb); }
.strip-resource-icon { font-size: var(--text-2xs); display: none; color: var(--accent-red); }
.strip-resource-val { font-weight: 700; }
.strip-resource--ap .strip-resource-val { color: var(--accent-gold); }

.strip-connected { font-size: var(--text-3xs); margin-left: auto; }
.strip-connected.is-online { color: var(--accent-green); }

@media (max-width: 767px) {
  /* 0.8.357 (P1) made a phone's strip wrap instead of scrolling sideways (735px of controls in a 390px row). 0.8.363
     (etUhBrwi): everything a turn reads is on ONE line — the name gives way first (an ellipsis), then the hit point
     bar (never under 28px: its temporary hit points are drawn on it); "Surges" and "Move" are an icon and the number.
     Conditions take a line of their own under it, only while there are any; the rests come after, out of a fight. */
  .status-strip {
    height: auto; min-height: 40px; padding: 4px 8px; gap: 4px 8px;
    flex-wrap: wrap;
  }
  .status-strip > * { flex-shrink: 0; }
  .strip-portrait { display: none; }
  .strip-char-select, .strip-char-name { flex: 0 1 auto; min-width: 2.5em; max-width: 30vw; }
  .strip-hp { flex: 1 1 64px; min-width: 64px; }
  .strip-hp-bar { min-width: 28px; }
  .strip-resource-label { display: none; }
  .strip-resource-icon { display: inline-flex; }
  .strip-connected { margin-left: 0; }
  .status-strip > .strip-conditions { order: 5; flex: 1 1 100%; max-width: 100%; }
  .strip-cond { max-width: 100%; }
  .strip-cond-fold { display: inline-flex; }
  .strip-conditions--folded .strip-cond, .strip-conditions--folded .strip-cond-more { display: none; }
  .strip-rest-btn { order: 6; }
  /* The full sheet is the Table menu's "Your character sheet" on a phone (no room on the line). */
  .strip-sheet-btn { display: none; }
  /* The picker is as wide as its longest option on a desktop; here it is as wide as the word it shows. */
  .strip-move-select { max-width: 92px; }
}
@media (max-width: 767px) and (pointer: coarse) {
  .strip-char-select, .strip-move-select, .strip-rest-btn { min-height: 32px; font-size: var(--text-xs); padding: 2px 6px; }
}
</style>
