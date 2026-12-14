<script setup lang="ts">
/** Renders a power card in the chosen style (per-card override wins). */
import { computed } from 'vue';
import type { PowerCard, CardStyle } from './types.js';
import { stripCardLevels } from './types.js';
import PowerCardClassic from './PowerCardClassic.vue';
import PowerCardModern from './PowerCardModern.vue';

const props = defineProps<{ card: PowerCard; style: CardStyle; hideHigherLevel?: boolean;
  /** Board character's level: scaling text resolves to the tier they've
   *  earned instead of stripping to the level-1 text. */
  charLevel?: number | null }>();
const effectiveStyle = computed(() => props.card.style || props.style);
// Strip level-scaling text when hidden — applies to on-screen AND PNG export
// (both render this same DOM).
const displayCard = computed(() => props.hideHigherLevel ? stripCardLevels(props.card, props.charLevel ?? null) : props.card);
</script>

<template>
  <PowerCardClassic v-if="effectiveStyle === 'classic'" :card="displayCard" />
  <PowerCardModern v-else :card="displayCard" />
</template>
