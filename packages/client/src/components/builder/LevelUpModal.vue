<script setup lang="ts">
/**
 * Level-Up wizard — a focused "what did this level give me" modal.
 *
 * A lens, not a system: the summary is derived (useLevelUp), inline choices
 * resolve through InlineChoices (the same path the steps use), and rich picks
 * (feats/powers/paragon/epic) route to their builder step. Never blocks Done —
 * anything left unresolved stays in the pending-choices panel.
 */
import { useLevelUp } from '../../composables/useLevelUp.js';
import InlineChoices from './InlineChoices.vue';

const props = defineProps<{
  level: number;
  /** Automatic gains this level applied (HP/surges/defenses), diffed by the
   *  opener before/after the level bump. */
  autoGains: Array<{ label: string; delta: string }>;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  (e: 'navigate', step: string): void;
}>();

const { summary } = useLevelUp();

function stepLabel(step: string): string {
  return ({
    feats: 'Feats', powers: 'Powers', abilities: 'Abilities',
    paragon: 'Paragon', epic: 'Epic', details: 'Details', skills: 'Skills',
  } as Record<string, string>)[step] ?? 'Open';
}
</script>

<template>
  <Teleport to="body">
    <div class="lvl-overlay" @click.self="emit('close')">
      <div class="lvl-modal">
        <div class="lvl-header">
          <div>
            <div class="lvl-eyebrow">Level Up</div>
            <h3 class="lvl-title">You reached level {{ props.level }}</h3>
          </div>
          <button class="lvl-close" aria-label="Close" @click="emit('close')">×</button>
        </div>

        <div class="lvl-body">
          <!-- Automatic gains -->
          <section v-if="props.autoGains.length" class="lvl-section">
            <div class="lvl-section-title">Automatic</div>
            <div class="lvl-auto-grid">
              <div v-for="g in props.autoGains" :key="g.label" class="lvl-auto">
                <span class="lvl-auto-label">{{ g.label }}</span>
                <span class="lvl-auto-delta">{{ g.delta }}</span>
              </div>
            </div>
          </section>

          <!-- Inline choices (class-feature / build / trait picks that
               InlineChoices renders with its default selection types) -->
          <section v-if="summary.inlineChoices.length" class="lvl-section">
            <div class="lvl-section-title">Choose</div>
            <InlineChoices :only-level="props.level" :selection-types="['Class Feature', 'Trait Package', 'Build']" />
          </section>

          <!-- Rich picks routed to their step -->
          <section v-if="summary.richSlots.length" class="lvl-section">
            <div class="lvl-section-title">Pick in the builder</div>
            <button
              v-for="slot in summary.richSlots"
              :key="slot.kind + slot.slotLevel"
              class="lvl-rich-row"
              :class="{ 'lvl-rich-row--optional': slot.optional }"
              @click="emit('navigate', slot.step)"
            >
              <span>
                <span v-if="slot.optional" class="lvl-optional-pill">Optional</span>
                {{ slot.label }}
              </span>
              <span class="lvl-rich-go">{{ stepLabel(slot.step) }} →</span>
            </button>
          </section>

          <!-- Nothing new -->
          <div v-if="!props.autoGains.length && !summary.inlineChoices.length && !summary.richSlots.length" class="lvl-empty">
            No new choices at this level — your bonuses were applied automatically.
          </div>
        </div>

        <div class="lvl-footer">
          <span class="lvl-status" :class="{ done: summary.allResolved }">
            {{ summary.allResolved ? '✓ All set for this level' : 'Some choices still open (find them in the builder anytime)' }}
          </span>
          <button class="lvl-done" @click="emit('close')">Done</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.lvl-overlay {
  position: fixed; inset: 0; z-index: 2000;
  background: rgba(0,0,0,0.6);
  display: flex; align-items: center; justify-content: center;
  padding: var(--space-4);
}
.lvl-modal {
  width: 100%; max-width: 520px; max-height: 85vh; overflow-y: auto;
  background: var(--bg-secondary); border: 1px solid var(--accent-gold);
  border-radius: var(--border-radius-md); display: flex; flex-direction: column;
}
.lvl-header {
  display: flex; align-items: flex-start; justify-content: space-between;
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--border-primary);
}
.lvl-eyebrow {
  font-size: var(--text-3xs); font-weight: 700; letter-spacing: 0.1em; text-transform: uppercase;
  color: var(--accent-gold);
}
.lvl-title { margin: 2px 0 0; font-size: var(--text-lg); color: var(--text-primary); }
.lvl-close {
  background: none; border: none; color: var(--text-muted);
  font-size: var(--text-2xl); line-height: 1; cursor: pointer;
}
.lvl-close:hover { color: var(--text-primary); }
.lvl-body { padding: var(--space-3) var(--space-4); display: flex; flex-direction: column; gap: var(--space-4); }
.lvl-section { display: flex; flex-direction: column; gap: var(--space-2); }
.lvl-section-title {
  font-size: var(--text-xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.06em; color: var(--text-muted);
}
.lvl-auto-grid { display: flex; flex-wrap: wrap; gap: var(--space-2); }
.lvl-auto {
  display: flex; flex-direction: column; gap: 2px;
  padding: 6px 12px; background: var(--bg-primary);
  border: 1px solid var(--border-subtle); border-radius: var(--border-radius);
}
.lvl-auto-label { font-size: var(--text-3xs); color: var(--text-muted); text-transform: uppercase; }
.lvl-auto-delta { font-size: var(--text-base); font-weight: 700; color: var(--power-at-will); }
.lvl-rich-row {
  display: flex; align-items: center; justify-content: space-between; gap: var(--space-2);
  padding: 10px 12px; text-align: left; cursor: pointer;
  background: var(--bg-primary); border: 1px solid var(--accent-gold);
  border-radius: var(--border-radius); color: var(--text-primary); font-size: var(--text-sm);
}
.lvl-rich-row:hover { background: rgba(196,163,90,0.12); }
.lvl-rich-row--optional { border-color: var(--border-primary); }
.lvl-rich-row--optional .lvl-rich-go { color: var(--text-muted); }
.lvl-optional-pill {
  display: inline-block; margin-right: 6px; padding: 1px 7px;
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em;
  color: var(--text-muted); border: 1px solid var(--border-primary); border-radius: 999px;
}
.lvl-rich-go { color: var(--accent-gold); font-weight: 700; white-space: nowrap; }
.lvl-empty { font-size: var(--text-sm); color: var(--text-muted); font-style: italic; }
.lvl-footer {
  display: flex; align-items: center; justify-content: space-between; gap: var(--space-2);
  padding: var(--space-3) var(--space-4); border-top: 1px solid var(--border-primary);
}
.lvl-status { font-size: var(--text-xs); color: var(--text-muted); }
.lvl-status.done { color: var(--power-at-will); }
.lvl-done {
  padding: 8px 20px; border-radius: var(--border-radius); border: 1px solid var(--accent-gold);
  background: var(--accent-gold); color: var(--accent-ink);
  font-weight: 700; cursor: pointer;
}
.lvl-done:hover { filter: brightness(1.08); }
</style>
