<script setup lang="ts">
import { ref, computed, watch, nextTick, onMounted, onUnmounted } from 'vue';
import { useTutorial } from '../../composables/useTutorial.js';

const {
  isVisible, currentStep, stepIndex, totalSteps,
  isFirstStep, isLastStep, nextStep, prevStep, skipTutorial,
} = useTutorial();

// ── Spotlight positioning ─────────────────────────────────────────────────────

interface Rect { top: number; left: number; width: number; height: number; }

const PADDING = 8;         // px extra space around the target element
const CARD_W  = 360;       // px — matches CSS
const CARD_H  = 210;       // px — approximate
const GAP     = 14;        // px between spotlight and card

const spotlightRect = ref<Rect | null>(null);
const cardPos = ref({ top: '50%', left: '50%', transform: 'translate(-50%,-50%)' });

async function updatePositions() {
  await nextTick();

  const step = currentStep.value;
  if (!step || !isVisible.value) {
    spotlightRect.value = null;
    cardPos.value = { top: '50%', left: '50%', transform: 'translate(-50%,-50%)' };
    return;
  }

  // No selector or explicit centre → centred card, no spotlight
  if (!step.selector || step.position === 'center') {
    spotlightRect.value = null;
    cardPos.value = { top: '50%', left: '50%', transform: 'translate(-50%,-50%)' };
    return;
  }

  const el = document.querySelector(step.selector);
  if (!el) {
    spotlightRect.value = null;
    cardPos.value = { top: '50%', left: '50%', transform: 'translate(-50%,-50%)' };
    return;
  }

  const r = el.getBoundingClientRect();
  const sr: Rect = {
    top:    r.top    - PADDING,
    left:   r.left   - PADDING,
    width:  r.width  + PADDING * 2,
    height: r.height + PADDING * 2,
  };
  spotlightRect.value = sr;

  const winH = window.innerHeight;
  const winW = window.innerWidth;
  const pos  = step.position ?? 'bottom';

  let top: number;
  let left: number;

  if (pos === 'bottom') {
    top  = sr.top + sr.height + GAP;
    left = sr.left + sr.width / 2 - CARD_W / 2;
  } else if (pos === 'top') {
    top  = sr.top - CARD_H - GAP;
    left = sr.left + sr.width / 2 - CARD_W / 2;
  } else if (pos === 'right') {
    top  = sr.top + sr.height / 2 - CARD_H / 2;
    left = sr.left + sr.width + GAP;
  } else { // left
    top  = sr.top + sr.height / 2 - CARD_H / 2;
    left = sr.left - CARD_W - GAP;
  }

  // Clamp to viewport
  top  = Math.max(12, Math.min(top,  winH - CARD_H - 12));
  left = Math.max(12, Math.min(left, winW - CARD_W - 12));

  cardPos.value = { top: `${top}px`, left: `${left}px`, transform: 'none' };
}

watch([isVisible, stepIndex], updatePositions, { immediate: true });
onMounted(() => window.addEventListener('resize', updatePositions));
onUnmounted(() => window.removeEventListener('resize', updatePositions));

// ── Computed styles ───────────────────────────────────────────────────────────

const spotlightStyle = computed(() => {
  if (!spotlightRect.value) return {};
  const r = spotlightRect.value;
  return {
    position: 'fixed' as const,
    top:    `${r.top}px`,
    left:   `${r.left}px`,
    width:  `${r.width}px`,
    height: `${r.height}px`,
  };
});

const cardStyle = computed(() => ({
  position: 'fixed' as const,
  top:       cardPos.value.top,
  left:      cardPos.value.left,
  transform: cardPos.value.transform,
  width:     `${CARD_W}px`,
}));
</script>

<template>
  <Teleport to="body">
    <div v-if="isVisible && currentStep" class="tut-root" aria-live="polite">

      <!-- Full-screen pointer-capture backdrop (keeps users from clicking the UI) -->
      <div class="tut-backdrop"></div>

      <!-- Spotlight hole: box-shadow creates the dark vignette, border highlights the element -->
      <div v-if="spotlightRect" class="tut-spotlight" :style="spotlightStyle"></div>

      <!-- Fallback dim when there is no spotlight target -->
      <div v-else class="tut-dim"></div>

      <!-- Step card -->
      <div class="tut-card" :style="cardStyle" role="dialog" aria-modal="true">
        <!-- Header row: progress dots + skip -->
        <div class="tut-card-head">
          <div class="tut-dots" aria-hidden="true">
            <span
              v-for="i in totalSteps"
              :key="i"
              class="tut-dot"
              :class="{ 'tut-dot--active': i - 1 === stepIndex }"
            ></span>
          </div>
          <button class="tut-skip" @click="skipTutorial" aria-label="Skip tutorial">Skip tour ✕</button>
        </div>

        <h3 class="tut-title">{{ currentStep.title }}</h3>
        <p class="tut-text">{{ currentStep.text }}</p>

        <div class="tut-foot">
          <span class="tut-step-label">{{ stepIndex + 1 }} / {{ totalSteps }}</span>
          <div class="tut-foot-btns">
            <button v-if="!isFirstStep" class="tut-btn tut-btn--back" @click="prevStep">← Back</button>
            <button class="tut-btn tut-btn--next" @click="nextStep">
              {{ isLastStep ? 'Done ✓' : 'Next →' }}
            </button>
          </div>
        </div>
      </div>

    </div>
  </Teleport>
</template>

<style scoped>
.tut-root {
  position: fixed;
  inset: 0;
  z-index: 3000;
  pointer-events: none; /* children opt-in */
}

/* Intercepts all pointer events so users can't click through to the page */
.tut-backdrop {
  position: absolute;
  inset: 0;
  pointer-events: all;
}

/* When no spotlight: solid dark overlay */
.tut-dim {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.75);
  pointer-events: none;
}

/* Spotlight: the box-shadow creates a full-screen dark overlay with a "hole"
   over the target element. The element itself stays at full brightness. */
.tut-spotlight {
  border-radius: var(--border-radius-md);
  border: 2px solid rgba(123, 94, 167, 0.85);
  box-shadow: 0 0 0 9999px rgba(0, 0, 0, 0.75);
  pointer-events: none;
}

/* ── Step card ─────────────────────────────────────────────────────────────── */
.tut-card {
  background: var(--bg-card, #1e2228);
  border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius-lg);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(123, 94, 167, 0.25);
  padding: 20px;
  pointer-events: all;
}

.tut-card-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 12px;
}

.tut-dots {
  display: flex;
  gap: 5px;
  align-items: center;
}
.tut-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: var(--border-color, #444);
  transition: all 0.2s;
}
.tut-dot--active {
  background: var(--accent, #c9a227);
  width: 18px;
  border-radius: var(--border-radius-sm);
}

/* A real button, not ghost text — impatient users (and audit scripts)
   were missing that skipping is possible at all (F7). */
.tut-skip {
  background: none;
  border: 1px solid var(--border-color, #3a3d45);
  border-radius: var(--border-radius);
  color: var(--text-secondary, #bbb);
  cursor: pointer;
  font-size: var(--text-sm);
  padding: 2px 8px;
  border-radius: var(--border-radius-sm);
}
.tut-skip:hover { color: var(--text-primary, #e8e8e8); background: var(--bg-hover, #2a2d35); }

.tut-title {
  margin: 0 0 8px;
  font-size: var(--text-lg);
  font-weight: 600;
  color: var(--text-primary, #e8e8e8);
}
.tut-text {
  margin: 0 0 16px;
  font-size: var(--text-base);
  color: var(--text-secondary, #aaa);
  line-height: 1.55;
}

.tut-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.tut-step-label {
  font-size: var(--text-xs);
  color: var(--text-muted, #888);
}
.tut-foot-btns {
  display: flex;
  gap: 8px;
}

.tut-btn {
  padding: 7px 16px;
  border-radius: var(--border-radius);
  font-size: var(--text-base);
  cursor: pointer;
  border: 1px solid transparent;
  font-weight: 500;
  transition: background 0.15s, color 0.15s;
}
.tut-btn--back {
  background: none;
  color: var(--text-muted, #888);
  border-color: var(--border-color, #444);
}
.tut-btn--back:hover { color: var(--text-primary, #e8e8e8); background: var(--bg-hover, #2a2d35); }
.tut-btn--next {
  background: var(--accent, #c9a227);
  border-color: var(--accent, #c9a227);
  color: #fff;
}
.tut-btn--next:hover { background: var(--accent-light, #d8bd7e); }
</style>
