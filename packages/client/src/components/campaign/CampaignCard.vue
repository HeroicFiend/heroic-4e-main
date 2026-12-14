<script setup lang="ts">
/**
 * One campaign in the Campaigns list. 0.8.363 (Discord D-3): the card has its own "Open the table" link —
 * the table was two pages deep (this list, then the campaign page, where a player saw no way in until the DM had
 * started a session).
 */
import type { FirestoreCampaign } from '@heroic4e/shared';

defineProps<{
  campaign: FirestoreCampaign;
  currentUid?: string;
}>();

const emit = defineEmits<{
  (e: 'click'): void;
}>();
</script>

<template>
  <div class="camp-card" @click="emit('click')">
    <div class="camp-card-left">
      <div class="camp-name">{{ campaign.name }}</div>
      <div class="camp-meta">
        <span class="camp-role" :class="campaign.dmUid === currentUid ? 'camp-role--dm' : 'camp-role--player'">
          {{ campaign.dmUid === currentUid ? 'DM' : 'Player' }}
        </span>
        <span class="camp-dm">DM: {{ campaign.dmUsername }}</span>
        <span class="camp-members">{{ campaign.memberUids.length }} members</span>
      </div>
      <p v-if="campaign.description" class="camp-desc">{{ campaign.description }}</p>
    </div>
    <div class="camp-card-right">
      <span class="camp-code">{{ campaign.inviteCode }}</span>
      <router-link
        :to="`/campaign/${campaign.id}/vtt`"
        class="camp-table"
        :aria-label="`Open the table for ${campaign.name}`"
        data-testid="campaign-card-open-table"
        @click.stop
      ><UiGlyph name="map" /> Open the table</router-link>
    </div>
  </div>
</template>

<style scoped>
.camp-card {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: var(--space-4);
  cursor: pointer;
  display: flex;
  align-items: flex-start;
  gap: var(--space-4);
  transition: background 0.1s;
}
.camp-card:hover { background: var(--bg-hover); }

.camp-card-left { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
.camp-card-right { flex-shrink: 0; display: flex; flex-direction: column; align-items: flex-end; gap: var(--space-2); }
.camp-table {
  display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px;
  border-radius: var(--border-radius); background: var(--accent-gold); color: var(--accent-ink);
  font-size: var(--text-sm); font-weight: 700; text-decoration: none; white-space: nowrap;
}
.camp-table:hover { filter: brightness(1.08); }
.camp-table:focus-visible { outline: none; box-shadow: var(--focus-ring); }

.camp-name { font-size: var(--text-base); font-weight: 600; color: var(--text-primary); }

.camp-meta { display: flex; gap: var(--space-2); align-items: center; flex-wrap: wrap; }
.camp-role {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;
  padding: 1px 6px; border-radius: var(--border-radius-sm); border: 1px solid;
}
.camp-role--dm { color: var(--accent-gold); border-color: rgba(212,160,23,0.4); background: rgba(212,160,23,0.1); }
.camp-role--player { color: var(--accent-blue); border-color: rgba(91,141,217,0.35); background: rgba(91,141,217,0.08); }
.camp-dm, .camp-members { font-size: var(--text-2xs); color: var(--text-muted); }

.camp-desc {
  font-size: var(--text-sm); color: var(--text-secondary); margin: 0;
  overflow: hidden; display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical;
}

.camp-code {
  font-family: monospace;
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--accent-purple);
  background: rgba(155,109,217,0.1);
  border: 1px solid rgba(155,109,217,0.25);
  padding: 3px 8px;
  border-radius: var(--border-radius-sm);
  letter-spacing: 0.1em;
}
</style>
