<script setup lang="ts">
import { computed } from 'vue';
import type { ListItem } from '../api/client.js';
import type { FeatEligibility } from '../composables/useCharacterLens.js';
import { usePins } from '../composables/usePins.js';
import { useWishlist, canWishlist } from '../composables/useWishlist.js';
import CollectionMenu from './CollectionMenu.vue';

const props = defineProps<{
  entry: ListItem;
  /** Character-lens verdict (compendium feat lists). Confidence honesty:
   *  'partial'/'unchecked' render as "?" — never as a green check. */
  eligibility?: FeatEligibility;
}>();
const { isPinned, toggle } = usePins();
// 0.8.363 (KEHaSnwt): the wishlist's own button on every item row — a gift, not the pin's star.
const wishlist = useWishlist();
const wishable = computed(() => wishlist.signedIn.value && canWishlist(props.entry.category) && !String(props.entry.id ?? '').startsWith('homebrew:'));

const elig = computed(() => {
  const e = props.eligibility;
  if (!e) return null;
  if (e.eligible === false) {
    return { symbol: '✗', cls: 'card-elig--no', note: e.note || 'Prerequisites not met' };
  }
  if (e.confidence === 'partial' || e.confidence === 'unchecked') {
    return { symbol: '?', cls: 'card-elig--maybe', note: e.note || 'Eligibility could not be fully verified' };
  }
  if (e.eligible === true) {
    return { symbol: '✓', cls: 'card-elig--yes', note: 'Your character qualifies' };
  }
  return null;
});

function tierClass(tier: string | null): string {
  return tier ? `tier-${tier}` : '';
}

function usageClass(usage: string | null): string {
  if (!usage) return 'chip';
  if (usage.startsWith('At-Will')) return 'chip chip--green';
  if (usage.startsWith('Encounter')) return 'chip chip--red';
  if (usage.startsWith('Daily')) return 'chip chip--daily';
  return 'chip';
}

// Homebrew entries (id scheme homebrew:packId:entryId) live in Firestore,
// not the server API — their detail view is the homebrew page.
const linkTarget = computed(() => {
  const id = String(props.entry.id ?? '');
  if (id.startsWith('homebrew:')) {
    const [, packId, ...rest] = id.split(':');
    return { name: 'homebrew-view-entry', params: { packId, entryId: rest.join(':') } };
  }
  return { name: 'entry-detail', params: { id } };
});

</script>

<template>
  <router-link :to="linkTarget" class="entry-card">
    <div class="card-row-1">
      <span class="card-name">{{ entry.name }}</span>
      <span class="card-right">
        <span v-if="elig" class="card-elig" :class="elig.cls" :title="elig.note">{{ elig.symbol }}</span>
        <span v-if="entry.level !== null" class="card-level" :class="tierClass(entry.tier)">{{ entry.level }}</span>
        <span v-if="entry.goldCost" class="card-gold">{{ entry.goldCost.toLocaleString() }} gp</span>
        <button
          class="card-pin"
          :class="{ 'card-pin--on': isPinned(entry.id) }"
          :aria-label="isPinned(entry.id) ? `Unpin ${entry.name}` : `Pin ${entry.name}`"
          :title="isPinned(entry.id) ? 'Unpin' : 'Pin to your shortlist'"
          @click.prevent.stop="toggle(entry)"
          @mousedown.stop
          @pointerdown.stop
        >{{ isPinned(entry.id) ? '★' : '☆' }}</button>
        <button
          v-if="wishable"
          class="card-pin card-wish"
          :class="{ 'card-wish--on': wishlist.isWishlisted(entry.id) }"
          :aria-pressed="wishlist.isWishlisted(entry.id)"
          :aria-label="wishlist.isWishlisted(entry.id) ? `Take ${entry.name} off your wishlist` : `Add ${entry.name} to your wishlist`"
          :title="wishlist.isWishlisted(entry.id) ? 'On your wishlist (your DM sees the lists of the party). Click to take it off' : 'Add to your wishlist: your DM sees the lists of the party when planning treasure'"
          @click.prevent.stop="wishlist.toggle(entry)"
          @mousedown.stop
          @pointerdown.stop
        ><UiGlyph name="gift" /></button>
        <CollectionMenu :entry="{ id: entry.id, name: entry.name, category: entry.category, level: entry.level }" compact />
      </span>
    </div>

    <div class="card-row-2">
      <!-- Primary descriptor: display text or short description or prereqs -->
      <span v-if="entry.displayText" class="card-desc">{{ entry.displayText }}</span>
      <span v-else-if="entry.shortDescription" class="card-desc">{{ entry.shortDescription }}</span>
      <span v-else-if="entry.printPrereqs" class="card-desc card-prereqs">{{ entry.printPrereqs }}</span>
    </div>

    <div class="card-row-3">
      <!-- Chips: usage, attack, rarity, category, keywords -->
      <span v-if="entry.powerUsage" :class="usageClass(entry.powerUsage)">{{ entry.powerUsage }}</span>
      <span v-if="entry.attackType" class="chip">{{ entry.attackType }}</span>
      <span v-if="entry.rarity" class="chip chip--gold">{{ entry.rarity }}</span>
      <span v-if="entry.magicItemType" class="chip">{{ entry.magicItemType }}</span>
      <span v-if="entry.itemSlot" class="chip">{{ entry.itemSlot }}</span>
      <template v-if="entry.keywords?.length">
        <span v-for="kw in entry.keywords.slice(0, 3)" :key="kw" class="chip chip--blue">{{ kw }}</span>
        <span v-if="entry.keywords.length > 3" class="chip">+{{ entry.keywords.length - 3 }}</span>
      </template>

      <span class="card-spacer"></span>
      <span v-if="entry.isHomebrew" class="chip chip--homebrew" title="Homebrew content">HB</span>
      <span class="card-source">{{ entry.sourceBook }}<template v-if="entry.homebrewSource"> (by {{ entry.homebrewSource }})</template></span>
    </div>
  </router-link>
</template>

<style scoped>
/* Builder row language (v0.6.071): 54px rows on bg-surface with a 3px
   left accent that carries the selection/cursor state. */
.entry-card {
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 2px;
  min-height: 54px;
  padding: var(--space-2) var(--space-4);
  background: var(--bg-surface);
  border-bottom: 1px solid var(--border-subtle);
  border-left: 3px solid transparent;
  text-decoration: none;
  color: inherit;
  transition: background 0.15s ease, border-color 0.15s ease;
}
.entry-card:hover {
  background: var(--bg-hover);
  text-decoration: none;
}

.card-row-1 {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
}

.card-name {
  font-weight: 600;
  font-size: var(--text-base);
  color: var(--text-primary);
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.card-right {
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  flex-shrink: 0;
}

.card-level {
  font-size: var(--text-sm);
  font-weight: 700;
  font-variant-numeric: tabular-nums;
  min-width: 20px;
  text-align: right;
}

.card-gold {
  font-size: var(--text-xs);
  color: var(--accent-gold);
  white-space: nowrap;
}

.card-pin {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  margin: -4px -4px -4px 0;
  background: none;
  border: none;
  border-radius: var(--border-radius-sm);
  color: var(--text-muted);
  font-size: var(--text-base);
  cursor: pointer;
}
.card-pin:hover { color: var(--accent-gold); background: var(--bg-active); }
.card-pin--on { color: var(--accent-gold); }
@media (pointer: coarse) { .card-pin { width: 40px; height: 40px; } }
/* The wishlist's gift: its own colour, so it never reads as the pin's gold star. */
.card-wish:hover, .card-wish--on { color: var(--accent-blue); }

/* Character-lens verdict (✓ / ✗ / ?) */
.card-elig {
  font-size: var(--text-sm);
  font-weight: 700;
  min-width: 16px;
  text-align: center;
}
.card-elig--yes { color: var(--accent-green, #3fa860); }
.card-elig--no { color: var(--accent-red, #d95b5b); }
.card-elig--maybe { color: var(--accent-amber); }

.card-row-2 {
  min-height: 0;
}

.card-desc {
  font-size: var(--text-xs);
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  display: block;
}
.card-prereqs { color: var(--text-muted); font-style: italic; }

.card-row-3 {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 3px;
  margin-top: 1px;
}

.card-spacer { flex: 1; }

.card-source {
  font-size: var(--text-3xs);
  color: var(--text-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  max-width: 160px;
}

@media (max-width: 767px) {
  .entry-card { padding: var(--space-2) var(--space-3); }
  .card-source { max-width: 100px; }
}
</style>
