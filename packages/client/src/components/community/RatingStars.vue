<script setup lang="ts">
import { ref, computed } from 'vue';

const props = defineProps<{
  /** Current average rating (0-5) */
  average?: number;
  /** Total number of ratings */
  count?: number;
  /** User's current rating (null = not rated) */
  userRating?: number | null;
  /** Whether the user can rate (false = display only) */
  interactive?: boolean;
  /** Whether this is the user's own pack (can't rate own) */
  isOwner?: boolean;
}>();

const emit = defineEmits<{
  (e: 'rate', stars: number): void;
}>();

const hoverStar = ref(0);

const displayStars = computed(() => {
  if (hoverStar.value > 0) return hoverStar.value;
  if (props.userRating) return props.userRating;
  return props.average ?? 0;
});

function onStarClick(star: number): void {
  if (!props.interactive || props.isOwner) return;
  emit('rate', star);
}

function formatAverage(avg: number | undefined): string {
  if (!avg || avg === 0) return 'No ratings';
  return avg.toFixed(1);
}
</script>

<template>
  <div class="rating-stars" :class="{ interactive: interactive && !isOwner }">
    <div class="stars-row">
      <button
        v-for="star in 5"
        :key="star"
        class="star-btn"
        :class="{
          filled: star <= displayStars,
          half: star - 0.5 <= displayStars && star > displayStars,
        }"
        @mouseenter="interactive && !isOwner ? hoverStar = star : null"
        @mouseleave="hoverStar = 0"
        @click="onStarClick(star)"
      >
        ★
      </button>
    </div>
    <span class="rating-text">
      {{ formatAverage(average) }}
      <span v-if="count" class="rating-count">({{ count }})</span>
    </span>
    <span v-if="userRating" class="your-rating">Your rating: {{ userRating }}★</span>
    <span v-if="isOwner && interactive" class="owner-note">Can't rate your own pack</span>
  </div>
</template>

<style scoped>
.rating-stars {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-wrap: wrap;
}
.stars-row { display: flex; gap: 1px; }
.star-btn {
  background: none;
  border: none;
  font-size: var(--text-lg2);
  color: var(--border-color, #444);
  cursor: default;
  padding: 0 1px;
  line-height: 1;
  transition: color 0.1s;
}
.star-btn.filled { color: var(--accent-amber); }
.star-btn.half { color: #c89a20; }

.interactive .star-btn { cursor: pointer; }
.interactive .star-btn:hover { color: #f0c040; transform: scale(1.15); }

.rating-text { font-size: var(--text-xs); color: var(--text-secondary, #aaa); }
.rating-count { color: var(--text-muted, #666); }
.your-rating { font-size: var(--text-2xs); color: var(--accent-light, #9e7fcb); }
.owner-note { font-size: var(--text-2xs); color: var(--text-muted, #666); font-style: italic; }
</style>
