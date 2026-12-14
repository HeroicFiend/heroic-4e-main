<script setup lang="ts">
import { ref, onMounted } from 'vue';
import { listPackRatings, type FirestorePackRating } from '../../firebaseRatings.js';
import { useAuthStore } from '../../stores/auth.js';

const props = defineProps<{
  packId: string;
}>();

const auth = useAuthStore();
const reviews = ref<FirestorePackRating[]>([]);
const loading = ref(true);

onMounted(async () => {
  try {
    const all = await listPackRatings(props.packId);
    // Only show ratings that have a text review
    reviews.value = all.filter(r => r.review && r.review.trim().length > 0);
  } finally {
    loading.value = false;
  }
});

function formatDate(ts: unknown): string {
  if (!ts) return '';
  const d = (ts as { toDate?: () => Date })?.toDate?.() ?? new Date(ts as number);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function starsDisplay(count: number): string {
  return '★'.repeat(count) + '☆'.repeat(5 - count);
}
</script>

<template>
  <div class="review-list">
    <h4 class="review-title">Reviews ({{ reviews.length }})</h4>

    <div v-if="loading" class="review-loading">Loading reviews...</div>

    <div v-else-if="reviews.length === 0" class="review-empty">
      No written reviews yet. Be the first to leave one!
    </div>

    <div v-else class="reviews">
      <div v-for="review in reviews" :key="review.id" class="review-card">
        <div class="review-header">
          <router-link :to="`/user/${review.username}`" class="review-author">@{{ review.username }}</router-link>
          <span class="review-stars" :title="`${review.stars} stars`">{{ starsDisplay(review.stars) }}</span>
          <span class="review-date">{{ formatDate(review.createdAt) }}</span>
        </div>
        <p class="review-text">{{ review.review }}</p>
      </div>
    </div>
  </div>
</template>

<style scoped>
.review-list { margin-top: 16px; }
.review-title { margin: 0 0 10px; font-size: var(--text-base); font-weight: 700; }
.review-loading, .review-empty {
  font-size: var(--text-sm); color: var(--text-muted); padding: 12px 0;
}

.reviews { display: flex; flex-direction: column; gap: 10px; }
.review-card {
  padding: 10px 14px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
}
.review-header {
  display: flex; align-items: center; gap: 8px; margin-bottom: 4px;
}
.review-author {
  font-weight: 600; font-size: var(--text-sm);
  color: var(--accent-blue); text-decoration: none;
}
.review-author:hover { text-decoration: underline; }
.review-stars { color: var(--accent-amber); font-size: var(--text-sm); letter-spacing: 1px; }
.review-date { font-size: var(--text-2xs); color: var(--text-muted); margin-left: auto; }
.review-text {
  margin: 0; font-size: var(--text-base); color: var(--text-secondary);
  line-height: 1.6;
}
</style>
