<script setup lang="ts">
/**
 * GamesBrowser — the Community "Games" tab (roadmap C4).
 * Every open recruitment listing, newest first. Each card links to the
 * public /play page where seat requests happen — this list is pure
 * discovery, no actions here.
 */
import { ref, onMounted } from 'vue';
import type { CampaignListing } from '@heroic4e/shared';
import { listOpenListings } from '../../firebaseCampaigns.js';

const listings = ref<CampaignListing[]>([]);
const loading = ref(true);

onMounted(async () => {
  try {
    listings.value = await listOpenListings(60);
  } catch { /* renders the empty state */ }
  loading.value = false;
});
</script>

<template>
  <div class="games-browser">
    <p v-if="loading" class="gb-state">Loading recruiting games…</p>
    <p v-else-if="listings.length === 0" class="gb-state">
      No games are recruiting right now — this corner of the site is newer
      than the tools, and the crowd is still arriving. Running a campaign?
      Publish a listing from your campaign dashboard's Settings tab and
      yours will be the one people find first.
    </p>

    <div v-else class="gb-grid">
      <router-link
        v-for="l in listings"
        :key="l.campaignId"
        :to="`/play/${l.campaignId}`"
        class="gb-card"
      >
        <div class="gb-head">
          <span class="gb-name">{{ l.name }}</span>
          <span class="gb-seats">{{ l.seatsOpen }} seat{{ l.seatsOpen === 1 ? '' : 's' }}</span>
        </div>
        <p class="gb-pitch">{{ l.pitch }}</p>
        <div class="gb-meta">
          <span>@{{ l.dmUsername }}</span>
          <span v-if="l.schedule">{{ l.schedule }}</span>
        </div>
      </router-link>
    </div>
  </div>
</template>

<style scoped>
.gb-state { color: var(--text-muted, #888); padding: var(--space-4) 0; }

.gb-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(280px, 1fr));
  gap: var(--space-3);
}

.gb-card {
  display: flex; flex-direction: column; gap: var(--space-1);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: var(--space-3);
  text-decoration: none;
  color: var(--text-primary);
  transition: border-color 0.15s;
}
.gb-card:hover { border-color: var(--accent); }

.gb-head { display: flex; justify-content: space-between; align-items: baseline; gap: var(--space-2); }
.gb-name { font-weight: 700; }
.gb-seats {
  flex-shrink: 0; font-size: var(--text-2xs); padding: 1px 8px; border-radius: 999px;
  border: 1px solid var(--accent-green); color: var(--accent-green);
}

.gb-pitch {
  margin: 0; font-size: var(--text-base); color: var(--text-secondary); line-height: 1.45;
  display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden;
}

.gb-meta { display: flex; gap: var(--space-2); font-size: var(--text-xs); color: var(--text-muted, #888); flex-wrap: wrap; }
</style>
