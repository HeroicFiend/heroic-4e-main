<script setup lang="ts">
/**
 * PlayerHud — Context-sensitive overlay for players during combat.
 *
 * Shows "YOUR TURN" flash, quick action buttons (Second Wind, Action Point, Delay, Ready),
 * and turn timer progress bar. Buttons appear/hide based on game state (progressive disclosure).
 *
 * 0.8.363 (etUhBrwi — "The 'Your Turn' banner takes up way too much room"): on a 411px phone the banner and
 * its buttons were 143px — a pulsing full-width YOUR TURN row, then five buttons wrapping onto two more rows. They are
 * ONE row now: a "Your turn" pill, the turn's buttons (Powers on a desktop, Decks on a phone at a table that uses
 * them, Second Wind, the action point, Delay, Ready) and End my turn (lane D's, the same write as the Initiative panel's) held at the row's end; on a narrow
 * screen the middle of the row scrolls sideways instead of wrapping. 44px tall on a touch screen, 36px with a mouse.
 */
import { computed } from 'vue';
import { vOverflowFlag } from '../../directives/overflowFlag.js';

const props = defineProps<{
  isMyTurn: boolean;
  isInCombat: boolean;
  /** Turn timer progress (0-1). 0 = expired, 1 = full. Null if timer disabled. */
  timerProgress: number | null;
  timerDisplay: string;
  timerWarning: boolean;
  // Resources
  actionPoints: number;
  secondWindUsed: boolean;
  surgesRemaining: number;
  canInterrupt: boolean;
  /** 0.8.363: the seat may end the turn that is up (its own creature's) — End my turn shows. */
  canEndTurn?: boolean;
  /** The End my turn write is on its way. */
  endingTurn?: boolean;
  /** A desktop's Powers button (opens the Powers panel); a phone has the power strip right under the row. */
  showPowers?: boolean;
  /** A phone's Decks button, for a table that uses decks (the Decks tab is under More otherwise). */
  showCards?: boolean;
  /** 0.8.365 (lane TA leftover): Second Wind may be marked unused again by hand here (a table run by hand). */
  canUndoSecondWind?: boolean;
  /** 0.8.365 (lane K2): what a feature granted this turn (an extra action, a free basic attack, a free shift, a reroll
   *  waiting) — one marker each, pressed to use (VttPage onUseGrant). */
  grants?: Array<{ id: string; label: string; title: string }>;
}>();

const emit = defineEmits<{
  (e: 'second-wind'): void;
  (e: 'undo-second-wind'): void;
  (e: 'open-powers'): void;
  (e: 'open-cards'): void;
  /** 0.8.366 (IHIJlJ9x): the seat hides the Decks button (remembered by the page). */
  (e: 'hide-cards'): void;
  (e: 'action-point'): void;
  (e: 'delay'): void;
  (e: 'ready'): void;
  (e: 'interrupt'): void;
  (e: 'short-rest'): void;
  (e: 'extended-rest'): void;
  (e: 'end-turn'): void;
  (e: 'use-grant', id: string): void;
}>();

const showOnTurnActions = computed(() => props.isMyTurn && props.isInCombat);
const showOutOfCombatActions = computed(() => !props.isInCombat);
</script>

<template>
  <div class="player-hud">
    <!-- Turn timer bar (top of screen, thin) -->
    <div v-if="timerProgress !== null && isInCombat" class="hud-timer">
      <div
        class="hud-timer-bar"
        :class="{ 'hud-timer-bar--warning': timerWarning }"
        :style="{ width: (timerProgress * 100) + '%' }"
      ></div>
      <span v-if="timerDisplay" class="hud-timer-text" :class="{ 'hud-timer-text--warning': timerWarning }">
        {{ timerDisplay }}
      </span>
    </div>

    <!-- Your turn: one row — the pill, the turn's buttons, End my turn at the end. -->
    <div v-if="showOnTurnActions" class="hud-row" role="group" aria-label="Your turn" data-testid="hud-turn-row">
      <span class="hud-your-turn" role="status"><span class="hud-dot" aria-hidden="true"></span>Your turn</span>
      <div v-overflow-flag class="hud-actions">
        <button v-if="showPowers" type="button" class="hud-btn hud-btn--cards" title="Open your powers" @click="emit('open-powers')">
          <UiGlyph name="zap" /> Powers
        </button>
        <button
          type="button"
          class="hud-btn hud-btn--sw"
          :disabled="secondWindUsed || surgesRemaining <= 0"
          :title="secondWindUsed ? 'Second Wind is used this encounter' : 'Second Wind — a standard action: spend a healing surge, +2 to all defenses until the start of your next turn'"
          @click="emit('second-wind')"
        >
          {{ secondWindUsed ? 'Wind used' : 'Second Wind' }}
        </button>
        <!-- 0.8.365 (lane TA leftover): the same "Undo used" as the Vitals panel and the power cards, while it is spent. -->
        <button
          v-if="secondWindUsed && canUndoSecondWind"
          type="button"
          class="hud-btn hud-btn--undo"
          data-testid="hud-undo-second-wind"
          title="Mark Second Wind unused again without a short rest (a mis-click put right). The table log says so; the surge and hit points are changed by hand."
          @click="emit('undo-second-wind')"
        >Undo used</button>
        <button
          type="button"
          class="hud-btn hud-btn--ap"
          :disabled="actionPoints <= 0"
          :title="`Spend an action point for an extra action (${actionPoints} left)`"
          :aria-label="`Spend an action point, ${actionPoints} left`"
          @click="emit('action-point')"
        >
          AP {{ actionPoints }}
        </button>
        <button
          v-for="g in grants ?? []"
          :key="g.id"
          type="button"
          class="hud-btn hud-btn--grant"
          data-testid="hud-grant"
          :title="g.title"
          @click="emit('use-grant', g.id)"
        >{{ g.label }}</button>
        <button type="button" class="hud-btn" title="Delay — tell the DM you are holding your turn (the DM moves you in the order)" @click="emit('delay')">Delay</button>
        <button type="button" class="hud-btn" title="Ready an action — tell the DM what you are waiting for (the DM marks it in the order)" @click="emit('ready')">Ready</button>
        <!-- 0.8.366 (IHIJlJ9x — "Could you move it to the end … Or (better yet) allow us to turn it off?"): last on
             the row, and a seat can hide it (the Table menu brings it back). -->
        <span v-if="showCards" class="hud-decks" data-testid="hud-decks">
          <button type="button" class="hud-btn hud-btn--cards" title="Open your decks of power cards" @click="emit('open-cards')">Decks</button>
          <button type="button" class="hud-btn hud-btn--hide" data-testid="hud-decks-hide" title="Hide the Decks button (the Table menu shows it again; Decks stays under More)" aria-label="Hide the Decks button" @click="emit('hide-cards')"><UiGlyph name="x" /></button>
        </span>
      </div>
      <button
        v-if="canEndTurn"
        type="button"
        class="hud-btn hud-btn--end"
        :disabled="endingTurn"
        title="End my turn — the next creature in the order acts"
        data-testid="hud-end-turn" data-toast-avoid
        @click="emit('end-turn')"
      >End my turn <UiGlyph name="play" /></button>
    </div>

    <!-- 0.8.365 (lane K2): a grant off the hero's turn (an immediate reaction's free basic attack, a reroll waiting). -->
    <div v-if="!showOnTurnActions && isInCombat && (grants ?? []).length" class="hud-row" role="group" aria-label="Granted" data-testid="hud-grant-row">
      <div class="hud-actions">
        <button v-for="g in grants ?? []" :key="g.id" type="button" class="hud-btn hud-btn--grant" data-testid="hud-grant" :title="g.title" @click="emit('use-grant', g.id)">{{ g.label }}</button>
      </div>
    </div>

    <!-- Off-turn interrupt button -->
    <div v-if="!isMyTurn && isInCombat && canInterrupt" class="hud-actions hud-actions--interrupt">
      <button class="hud-btn hud-btn--interrupt" @click="emit('interrupt')">
        Interrupt!
      </button>
    </div>

    <!-- Rest buttons live in the PlayerStatusStrip now (next to HP/surges) -->
  </div>
</template>

<style scoped>
.player-hud {
  display: flex;
  flex-direction: column;
  gap: 0;
  pointer-events: none; /* Pass through to map, buttons re-enable */
}
.player-hud > * { pointer-events: auto; }

/* Timer bar */
.hud-timer {
  height: 4px;
  background: var(--bg-active, #333);
  position: relative;
  flex-shrink: 0;
}
.hud-timer-bar {
  height: 100%;
  background: var(--accent, #7b5ea7);
  transition: width 1s linear;
}
.hud-timer-bar--warning {
  background: var(--accent-red);
  animation: timer-pulse 0.5s ease-in-out infinite;
}
@keyframes timer-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.6; }
}
.hud-timer-text {
  position: absolute; right: 6px; top: 50%; transform: translateY(-50%);
  font-size: var(--text-3xs); font-weight: 700; color: var(--text-muted, #888);
}
.hud-timer-text--warning { color: var(--accent-red); }

/* 0.8.363 (etUhBrwi): Your turn — one row. The pill and End my turn hold their places; the buttons between them
   scroll sideways on a narrow screen rather than wrap onto more rows. */
.hud-decks { display: inline-flex; align-items: stretch; gap: 0; flex: none; }
.hud-decks .hud-btn--cards { border-top-right-radius: 0; border-bottom-right-radius: 0; }
.hud-btn--hide { border-top-left-radius: 0; border-bottom-left-radius: 0; border-left: none; padding-left: 6px; padding-right: 6px; color: var(--text-muted, #999); }
.hud-row {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 4px 8px;
  background: color-mix(in srgb, var(--accent-gold, #c4a35a) 7%, var(--bg-card, #1a1d24));
  border-top: 2px solid var(--accent-gold, #c4a35a);
  border-bottom: 1px solid var(--border-color, #333);
}
.hud-your-turn {
  flex: none;
  display: inline-flex; align-items: center; gap: 6px;
  font-weight: 800; font-size: var(--text-xs); letter-spacing: 0.06em; text-transform: uppercase; white-space: nowrap;
  color: var(--accent-gold, #c4a35a);
}
.hud-dot {
  width: 8px; height: 8px; border-radius: 50%; background: var(--accent-gold, #c4a35a);
  animation: your-turn-pulse 1.5s ease-in-out infinite;
}
@keyframes your-turn-pulse {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.35; }
}
@media (prefers-reduced-motion: reduce) { .hud-dot { animation: none; } }

/* Action buttons */
.hud-actions {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  gap: 4px;
  overflow-x: auto;
  scrollbar-width: none;
  -webkit-overflow-scrolling: touch;
}
.hud-actions::-webkit-scrollbar { display: none; }
/* A row cut by End my turn says so with a fading edge, only while it is cut (`v-overflow-flag`). */
.hud-actions[data-overflows] {
  -webkit-mask-image: linear-gradient(90deg, #000 0, #000 calc(100% - 24px), transparent);
  mask-image: linear-gradient(90deg, #000 0, #000 calc(100% - 24px), transparent);
}
.hud-actions > .hud-btn { flex: none; white-space: nowrap; }
.hud-actions--interrupt { flex: none; padding: 4px 8px; background: rgba(200,170,60,0.06); }
.hud-actions--rest { border-bottom: none; border-top: 1px solid var(--border-color, #333); }

.hud-btn {
  display: inline-flex; align-items: center; gap: 4px;
  padding: 4px 10px;
  border-radius: var(--border-radius);
  font-family: inherit;
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
  border: 1px solid var(--border-color, #444);
  background: var(--bg-hover, #2a2d35);
  color: var(--text-secondary, #bbb);
  min-height: 32px;
  transition: all 0.12s;
}
.hud-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.hud-btn--end {
  flex: none; white-space: nowrap;
  background: var(--accent-gold, #c4a35a); border-color: var(--accent-gold, #c4a35a); color: var(--accent-ink, #1a1a1a); font-weight: 700;
}
.hud-btn--end:hover:not(:disabled) { filter: brightness(1.08); background: var(--accent-gold, #c4a35a); color: var(--accent-ink, #1a1a1a); }
.hud-btn--end:disabled { opacity: 0.6; cursor: progress; }
.hud-btn:hover:not(:disabled) { background: var(--bg-active, #333); color: var(--text-primary, #e8e8e8); }
.hud-btn:disabled { opacity: 0.35; cursor: not-allowed; }

.hud-btn--cards {
  border-color: color-mix(in srgb, var(--accent-gold, #c9a227) 55%, transparent);
  color: var(--accent-gold, #c9a227);
}
.hud-btn--sw { border-color: rgba(91,189,114,0.3); color: var(--accent-green); }
.hud-btn--sw:hover:not(:disabled) { background: rgba(91,189,114,0.12); }
.hud-btn--undo { border-style: dashed; color: var(--text-secondary, #bbb); }

.hud-btn--ap { border-color: rgba(212,160,23,0.3); color: var(--accent-gold); }
.hud-btn--ap:hover:not(:disabled) { background: rgba(212,160,23,0.12); }
/* 0.8.365 (lane K2): a feature's grant — the same gold as the action point it usually rides. */
.hud-btn--grant { border-style: dashed; border-color: rgba(212,160,23,0.45); color: var(--accent-gold); }
.hud-btn--grant:hover { background: rgba(212,160,23,0.12); }

.hud-btn--interrupt {
  flex: 1;
  border-color: rgba(200,170,60,0.4);
  color: #ca8;
  background: rgba(200,170,60,0.08);
  font-size: var(--text-sm);
}
.hud-btn--interrupt:hover { background: rgba(200,170,60,0.15); }

.hud-btn--rest { border-color: rgba(91,141,217,0.3); color: var(--accent-blue); }
.hud-btn--rest:hover { background: rgba(91,141,217,0.1); }

@media (pointer: coarse) {
  .hud-btn { min-height: 44px; padding: 6px 12px; font-size: var(--text-sm); }
}
@media (max-width: 767px) {
  .hud-row { padding: 2px 6px; gap: 4px; }
  /* The pill is the dot and one word on a phone (the row's group label says the rest to a reader). */
  .hud-your-turn { font-size: var(--text-2xs); letter-spacing: 0.04em; }
}
</style>
