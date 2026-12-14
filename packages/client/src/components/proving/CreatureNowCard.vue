<script setup lang="ts">
/**
 * CreatureNowCard — ONE target surface (U-FLOW, a user's NrlHWRwA write-up).
 *
 * A user's screenshot showed three places for one creature: the token popup, the TARGETS card and the right-hand pane
 * with the whole condition grid. This card is the one: what is ON the creature now first (conditions with their
 * clocks, the mark, designations, temporary hit points), then whatever the table does with it (the default slot —
 * the delve puts the attack preview there), and the "add or adjust" tools folded away behind one button (the
 * `adjust` slot — the delve offers By hand…; a DM's table can put its condition grid there).
 *
 * It takes a plain `CreatureNow` and slots: no engine import, so a DM's campaign table can reuse it (F-TABLE).
 */
import { computed, ref } from 'vue';
import { effectChipText, nowCount, woundWord, type CreatureNow } from './creatureNow.js';
import { markEffectWords, markPenaltyNumber, markReminderWords } from '../../utils/markWords.js';

// 0.8.351 (U-VERIFY-VTT): `removable` defaults to TRUE. Vue casts an absent Boolean prop to `false`, so the head's ✕
// (`v-if="removable !== false"`) never rendered for a parent that left it out — the delve Targets panel's cards and the
// DM's by-hand target cards had no way to drop one target (found headless: no `.cnc-x` on the DM's card).
const props = withDefaults(defineProps<{
  creature: CreatureNow;
  /** Shown in red under the head (the engine's refusal for this target). */
  warning?: string | null;
  /** Shown under the head in amber (who gets an opportunity attack). */
  caution?: string | null;
  /** Label of the folded tools; no button when the parent gives no `adjust` slot. */
  adjustLabel?: string;
  /** The head's ✕ (emits `remove`); pass `false` for a card that is not a target (the creature look). */
  removable?: boolean;
}>(), { removable: true });

const emit = defineEmits<{ (e: 'remove', id: string): void }>();
defineSlots<{ default?: () => unknown; adjust?: () => unknown }>();

const adjustOpen = ref(false);
const lit = computed(() => {
  const w = props.creature.wound;
  return w === 'healthy' ? 3 : w === 'bloodied' ? 2 : w === 'down' ? 1 : 0;
});
const empty = computed(() => nowCount(props.creature) === 0);
</script>

<template>
  <div class="cnc" :class="[`cnc--${creature.side}`, { 'cnc--warn': !!warning }]" :data-creature="creature.id">
    <div class="cnc-head">
      <span class="cnc-pips" :title="woundWord(creature.wound)" :aria-label="woundWord(creature.wound)">
        <span v-for="i in 3" :key="i" class="cnc-pip" :class="[`cnc-pip--${creature.wound}`, { 'cnc-pip--lit': i <= lit }]" />
      </span>
      <span class="cnc-name" :title="creature.name">{{ creature.name }}</span>
      <span v-if="creature.hp != null && creature.maxHp != null" class="cnc-hp">{{ creature.hp }}<span class="cnc-dim">/{{ creature.maxHp }}</span></span>
      <span v-else class="cnc-wound">{{ woundWord(creature.wound) }}</span>
      <!-- 0.8.354 (6k5P60cC): its compendium entry, in a new tab — the fight stays where it is. -->
      <a
        v-if="creature.entryHref"
        class="cnc-entry" :href="creature.entryHref" target="_blank" rel="noopener"
        data-testid="creature-entry-link"
        :title="`Open ${creature.name} in the compendium (new tab)`" :aria-label="`Open ${creature.name} in the compendium, in a new tab`"
        @click.stop
      >Entry <UiGlyph name="arrow-up-right" /></a>
      <button
        v-if="removable !== false"
        type="button" class="cnc-x"
        :aria-label="`Remove ${creature.name} from the target set`" title="Remove this target"
        @click="emit('remove', creature.id)"
      >✕</button>
    </div>
    <div v-if="warning" class="cnc-why">{{ warning }}</div>
    <div v-else-if="caution" class="cnc-why cnc-why--caution">{{ caution }}</div>

    <!-- What is on it now: the first thing read, before any roll. -->
    <div class="cnc-now" data-testid="tcs-now">
      <span class="cnc-now-head">On it now</span>
      <span v-if="empty" class="cnc-dim cnc-none">Nothing on it.</span>
      <template v-else>
        <span v-if="(creature.tempHp ?? 0) > 0" class="cnc-chip cnc-chip--temp" title="Temporary hit points: lost first">{{ creature.tempHp }} temp HP</span>
        <span v-if="creature.miscDefense" class="cnc-chip cnc-chip--misc" data-testid="cnc-misc" :title="`Misc defense by hand: ${creature.miscDefense} — in every attack against it until changed`">± {{ creature.miscDefense }}</span>
        <span v-if="creature.markedBy" class="cnc-chip cnc-chip--mark" :title="`Marked by ${creature.markedBy}: ${markEffectWords(markPenaltyNumber(creature.markPenalty), creature.markedBy)}`"><UiGlyph name="pin" /> Marked by {{ creature.markedBy }}<span class="cnc-mark-words" data-testid="cnc-mark-words"> · {{ markReminderWords(markPenaltyNumber(creature.markPenalty), null) }}</span></span>
        <span v-for="(d, i) in creature.designations" :key="`d${i}`" class="cnc-chip cnc-chip--dim">{{ d }}</span>
        <span
          v-for="(e, i) in creature.effects" :key="`e${i}`"
          class="cnc-chip"
          :title="e.source ? `${e.label} — from ${e.source}${e.clock ? ` (${e.clock})` : ''}` : (e.clock ? `${e.label} (${e.clock})` : e.label)"
        >{{ effectChipText(e) }}</span>
      </template>
    </div>

    <slot />

    <div v-if="$slots.adjust" class="cnc-adjust">
      <button type="button" class="cnc-adjust-btn" :aria-expanded="adjustOpen" @click="adjustOpen = !adjustOpen">
        {{ adjustOpen ? '▾' : '▸' }} {{ adjustLabel ?? 'Add or adjust by hand' }}
      </button>
      <div v-if="adjustOpen" class="cnc-adjust-body" data-testid="tcs-cond-grid"><slot name="adjust" /></div>
    </div>
  </div>
</template>

<style scoped>
.cnc { margin-top: 8px; padding: 7px 8px; border-radius: var(--border-radius-md); background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(255, 255, 255, 0.08); border-left: 3px solid rgba(255, 255, 255, 0.2); }
.cnc--enemy { border-left-color: rgba(220, 110, 100, 0.6); }
.cnc--party { border-left-color: rgba(140, 210, 120, 0.6); }
.cnc--warn { opacity: 0.85; }
.cnc-head { display: flex; align-items: center; gap: 6px; min-width: 0; }
.cnc-pips { display: inline-flex; gap: 2px; flex: none; }
.cnc-pip { width: 7px; height: 7px; border-radius: 50%; background: rgba(255, 255, 255, 0.12); }
.cnc-pip--lit.cnc-pip--healthy { background: #6cc56b; }
.cnc-pip--lit.cnc-pip--bloodied { background: #e8c25a; }
.cnc-pip--lit.cnc-pip--down { background: #e06c5c; }
.cnc-name { font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; flex: 1; }
.cnc-hp { font-variant-numeric: tabular-nums; font-size: var(--text-xs); }
.cnc-wound { font-size: var(--text-2xs); opacity: 0.7; }
.cnc-dim { opacity: 0.55; }
.cnc-entry { flex: none; font-size: var(--text-2xs); color: var(--accent-blue); text-decoration: none; padding: 1px 5px; border-radius: var(--border-radius-md); border: 1px solid rgba(143, 199, 255, 0.35); white-space: nowrap; }
.cnc-entry:hover { background: rgba(143, 199, 255, 0.12); }
.cnc-x { background: none; border: none; color: inherit; opacity: 0.6; cursor: pointer; font-size: var(--text-sm); padding: 2px 4px; }
.cnc-x:hover { opacity: 1; }
.cnc-why { margin-top: 4px; font-size: var(--text-xs); color: #e8917c; line-height: 1.3; }
.cnc-why--caution { color: #e8c25a; }
.cnc-now { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin-top: 6px; }
.cnc-now-head { font-size: var(--text-3xs); text-transform: uppercase; letter-spacing: 0.08em; opacity: 0.5; margin-right: 2px; }
.cnc-none { font-size: var(--text-2xs); }
.cnc-chip { font-size: var(--text-2xs); padding: 1px 6px; border-radius: var(--border-radius-md); background: rgba(232, 180, 64, 0.14); border: 1px solid rgba(232, 180, 64, 0.35); line-height: 1.5; }
.cnc-chip--mark { background: rgba(143, 199, 255, 0.12); border-color: rgba(143, 199, 255, 0.4); }
.cnc-chip--temp { background: rgba(140, 210, 120, 0.12); border-color: rgba(140, 210, 120, 0.4); }
.cnc-chip--misc { background: rgba(201, 162, 74, 0.14); border-color: rgba(201, 162, 74, 0.5); }
.cnc-chip--dim { background: rgba(255, 255, 255, 0.05); border-color: rgba(255, 255, 255, 0.15); }
.cnc-adjust { margin-top: 6px; }
.cnc-adjust-btn { background: none; border: none; color: var(--accent-blue); font-size: var(--text-2xs); cursor: pointer; padding: 2px 0; }
.cnc-adjust-body { margin-top: 4px; }
</style>
