<script setup lang="ts">
import { ref, computed, onMounted, watch } from 'vue';
import type { DeepReadonly } from 'vue';
import type { FirestoreCampaign, FirestoreCampaignMember, CampaignRole } from '@heroic4e/shared';
import { getEffectivePermissions } from '@heroic4e/shared';
import { loadCharacter, type FirestoreCharacter } from '../../firebase.js';
import { listHomebrewEntries } from '../../firebaseHomebrew.js';
import type { FirestoreHomebrewEntry } from '@heroic4e/shared';
import { hiddenCharacterSet, visibleCharacterIds, isRosterDm } from '../../utils/campaignRoster.js';
import { getEditorMapCard } from '../../api/editorMaps.js';
import { mapCardView, type MapCardData } from '../../utils/campaignMapCards.js';
import { removeMapFromCampaign, previewMapRemoval } from '../../firebaseCampaigns.js';
import { mapRemovalWords } from '../../utils/mapRemoval.js';
import { confirmDialog } from '../../composables/useConfirmDialog.js';
import { useToast } from '../../composables/useToast.js';
import { safeImageUrl } from '../../utils/safeUrl.js';

const props = defineProps<{
  campaign: DeepReadonly<FirestoreCampaign>;
  members: readonly DeepReadonly<FirestoreCampaignMember>[];
  currentUid: string;
}>();

const activeTab = ref<'characters' | 'monsters' | 'maps'>('characters');

// ── Permissions ──────────────────────────────────────────────────────────────

const currentMember = computed(() => props.members.find(m => m.uid === props.currentUid));
const permissions = computed(() => {
  const role = currentMember.value?.role ?? 'spectator';
  return getEffectivePermissions(role as CampaignRole, currentMember.value?.permissionOverrides);
});
const canViewMonsters = computed(() => permissions.value.canViewMonsterStats);
/** Same test the dashboard roster uses (useCampaign.canDm): the owner OR a
 *  member holding the 'dm'/'co-dm' role. A co-DM who could not see the DM's
 *  private NPCs on the dashboard could not see them here either, which made
 *  "hidden" mean "hidden from the people running the table" as well. */
const isDm = computed(() => isRosterDm(
  props.campaign, props.currentUid,
  props.members.map(m => ({ uid: m.uid, role: m.role, characterIds: [] }))));

// ── Characters ───────────────────────────────────────────────────────────────

const sharedCharacters = ref<FirestoreCharacter[]>([]);
const loadingChars = ref(false);

onMounted(async () => {
  loadingChars.value = true;
  try {
    // Load each shared character by id. Listing ANOTHER member's whole
    // character collection is (correctly) denied by security rules — that
    // old approach meant shared characters never loaded for anyone but
    // yourself. Per-id reads pass for campaign-shared characters, and
    // unreadable ones are skipped individually.
    // Characters the DM has hidden from the players stay off this tab too
    // — it renders for every member, so an unfiltered flatMap here handed
    // back the private NPC the dashboard roster had just dropped.
    const hidden = hiddenCharacterSet(props.campaign);
    const allCharIds = props.members.flatMap(
      m => visibleCharacterIds(m.characterIds, hidden, isDm.value));
    const loaded = await Promise.all(allCharIds.map(async (id) => {
      try { return await loadCharacter(id); } catch (e) { console.error(`Campaign library: failed to load character ${id}:`, e); return null; }
    }));
    sharedCharacters.value = loaded.filter((c): c is FirestoreCharacter => !!c);
  } finally {
    loadingChars.value = false;
  }
});

// ── Monsters ─────────────────────────────────────────────────────────────────

const sharedMonsters = ref<FirestoreHomebrewEntry[]>([]);
const loadingMonsters = ref(false);

async function loadMonsters(): Promise<void> {
  if (sharedMonsters.value.length > 0 || !props.campaign.sharedMonsterPackIds?.length) return;
  loadingMonsters.value = true;
  try {
    for (const packId of props.campaign.sharedMonsterPackIds) {
      const entries = await listHomebrewEntries(packId);
      const monsters = entries.filter(e => e.category === 'monster' || e.category === 'companion');
      sharedMonsters.value.push(...monsters);
    }
  } catch (err) {
    console.error('Failed to load shared monsters:', err);
  } finally {
    loadingMonsters.value = false;
  }
}

// ── Maps ─────────────────────────────────────────────────────────────────────
// lane V (ET5feUeG): each shared map's saved name and thumbnail (the cards showed the first eight
// characters of the map's id under a blank glyph), and a card opens that map on the table. Shared maps are the
// owner's (only the owner may write sharedMapIds), read from users/{dmUid}/editorMaps like the table does.
const mapCards = ref(new Map<string, MapCardData | null>());
async function loadMapCards(): Promise<void> {
  const ids = (props.campaign.sharedMapIds ?? []).filter(id => !mapCards.value.has(id));
  if (!ids.length || !props.campaign.dmUid) return;
  const got = await Promise.all(ids.map(async id => [id, await getEditorMapCard(props.campaign.dmUid, id)] as const));
  const next = new Map(mapCards.value);
  for (const [id, card] of got) next.set(id, card);
  mapCards.value = next;
}
const mapViews = computed(() => (props.campaign.sharedMapIds ?? []).map(id =>
  mapCardView(props.campaign.id, id, mapCards.value.has(id) ? mapCards.value.get(id) : undefined)));
// 0.8.366 (vSSK5Xoj): "once I have saved a map in the Map Builder and added it to my campaign, I'm stuck
// with it". Removal was only an unticked box in Share Content (since the first commit); each card now has its own Remove,
// for the campaign's owner (only the owner may change the campaign's maps). It is safe on the map in play and on a map
// with tokens (firebaseCampaigns.removeMapFromCampaign). lane F2: the heroes on it are never removed — they go to the map the
// table lands on — and the confirmation names what is removed and where the table goes (utils/mapRemoval).
const toast = useToast();
const isOwner = computed(() => props.currentUid === props.campaign.dmUid);
const removingMap = ref<string | null>(null);
async function removeMap(mapId: string, title: string): Promise<void> {
  if (removingMap.value) return;
  removingMap.value = mapId;
  try {
    const nameOf = (id: string): string => mapViews.value.find(v => v.id === id)?.title ?? 'another of the campaign\'s maps';
    let words = 'If the players are on it, the table moves to another of the campaign\'s maps, and the heroes with it.';
    try {
      const plan = await previewMapRemoval(props.campaign.id, mapId);
      if (plan.blockedByFight) { toast.info(`The table is running a fight on ${title}. End it from the Monsters panel first, then remove the map.`); return; }
      words = mapRemovalWords(plan, nameOf);
    } catch { /* worked out again on removal */ }
    const ok = await confirmDialog({
      title: `Remove ${title} from this campaign?`,
      message: `The map stays in your My Content and can be added again. ${words}`,
      confirmLabel: 'Remove from the campaign',
    });
    if (!ok) return;
    const done = await removeMapFromCampaign(props.campaign.id, mapId);
    const parts = [
      done.heroesMoved && done.landing ? `${done.heroesMoved} hero${done.heroesMoved === 1 ? '' : 'es'} moved to ${nameOf(done.landing)}` : '',
      done.removed ? `${done.removed} token${done.removed === 1 ? '' : 's'} removed` : '',
    ].filter(Boolean);
    toast.success(`${title} is no longer in this campaign${parts.length ? ` (${parts.join('; ')})` : ''}.`);
  } catch (err) {
    console.error('Could not remove the map:', err);
    toast.error('The map could not be removed. Try again in a moment.');
  } finally {
    removingMap.value = null;
  }
}

watch(() => [activeTab.value, (props.campaign.sharedMapIds ?? []).join(',')] as const, ([tab]) => {
  if (tab === 'maps') void loadMapCards();
});

function switchTab(tab: typeof activeTab.value): void {
  activeTab.value = tab;
  if (tab === 'monsters' && sharedMonsters.value.length === 0) {
    void loadMonsters();
  }
}

/** Full-sheet viewing: the DM always may (their table), owners always may
 *  (their character); other players only when the campaign's
 *  "Show Other Characters" setting is on. Reads are already permitted by
 *  the linked-campaign rules — this gates the AFFORDANCE to match the
 *  campaign's visibility settings. */
function canViewSheet(char: { ownerUid?: string }): boolean {
  if (props.currentUid && props.campaign.dmUid === props.currentUid) return true;
  if (char.ownerUid && char.ownerUid === props.currentUid) return true;
  return props.campaign.settings?.showOtherCharacters === true;
}
</script>

<template>
  <div class="campaign-library">
    <div class="lib-tabs">
      <button
        class="lib-tab"
        :class="{ active: activeTab === 'characters' }"
        @click="switchTab('characters')"
      >
        Characters ({{ sharedCharacters.length }})
      </button>
      <button
        v-if="canViewMonsters"
        class="lib-tab"
        :class="{ active: activeTab === 'monsters' }"
        @click="switchTab('monsters')"
      >
        Monsters ({{ campaign.sharedMonsterPackIds?.length ?? 0 }} packs)
      </button>
      <button
        v-if="canViewMonsters"
        class="lib-tab"
        :class="{ active: activeTab === 'maps' }"
        @click="switchTab('maps')"
      >
        Maps ({{ campaign.sharedMapIds?.length ?? 0 }})
      </button>
    </div>

    <!-- Characters tab -->
    <div v-if="activeTab === 'characters'" class="lib-content">
      <div v-if="loadingChars" class="lib-empty">Loading characters...</div>
      <div v-else-if="sharedCharacters.length === 0" class="lib-empty">
        No characters shared yet. Members can share characters from their Characters page.
      </div>
      <div v-else class="lib-grid">
        <div v-for="char in sharedCharacters" :key="char.id" class="char-card">
          <div class="char-name">{{ char.name }}</div>
          <div class="char-detail">
            {{ char.raceName ?? '?' }} {{ char.className ?? '?' }}
          </div>
          <div class="char-level">Level {{ char.level }}</div>
          <!-- DM (always) and players (when the campaign allows it) can
               open the full computed sheet read-only (a user's ask:
               "view players' sheets without going into the VTT"). New tab
               so the viewer's own character stays loaded here. -->
          <a
            v-if="canViewSheet(char)"
            class="char-sheet-link"
            :href="`/sheet?load=${char.id}`"
            target="_blank"
            rel="noopener"
          >View sheet →</a>
        </div>
      </div>
    </div>

    <!-- Monsters tab (DM/Co-DM only) -->
    <div v-if="activeTab === 'monsters'" class="lib-content">
      <div v-if="loadingMonsters" class="lib-empty">Loading monsters...</div>
      <div v-else-if="sharedMonsters.length === 0" class="lib-empty">
        No monster packs shared. Use "Share Content" to add homebrew monster packs.
      </div>
      <div v-else class="lib-list">
        <div v-for="monster in sharedMonsters" :key="monster.id" class="monster-row">
          <span class="monster-name">{{ monster.name }}</span>
          <span class="monster-meta">
            Level {{ monster.level ?? '?' }}
            <span v-if="monster.shortDescription" class="monster-desc">— {{ monster.shortDescription }}</span>
          </span>
        </div>
      </div>
    </div>

    <!-- Maps tab (DM/Co-DM only) -->
    <div v-if="activeTab === 'maps'" class="lib-content">
      <div v-if="(campaign.sharedMapIds?.length ?? 0) === 0" class="lib-empty">
        No maps shared. Use "Share Content" to add saved maps.
      </div>
      <div v-else class="lib-grid">
        <div v-for="m in mapViews" :key="m.id" class="map-tile">
          <component
            :is="m.to ? 'router-link' : 'div'"
            class="map-card"
            :class="{ 'map-card--open': !!m.to, 'map-card--missing': m.missing }"
            v-bind="m.to ? { to: m.to, title: `Open ${m.title} on the table` } : {}"
            data-testid="library-map-card"
          >
            <img v-if="m.thumb" class="map-thumb" :src="safeImageUrl(m.thumb) ?? undefined" alt="" loading="lazy" />
            <div v-else class="map-thumb-placeholder"><UiGlyph name="map" /></div>
            <div class="map-name">{{ m.title }}</div>
            <div v-if="m.to" class="map-open">Open on the table →</div>
          </component>
          <button
            v-if="isOwner"
            type="button"
            class="map-remove"
            :disabled="removingMap !== null"
            :title="`Take ${m.title} out of this campaign (it stays in My Content)`"
            data-testid="library-map-remove"
            @click="removeMap(m.id, m.title)"
          >{{ removingMap === m.id ? 'Removing…' : 'Remove from campaign' }}</button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.campaign-library {
  display: flex;
  flex-direction: column;
  gap: 0;
}
.lib-tabs {
  display: flex;
  gap: 0;
  border-bottom: 1px solid var(--border-color, #2a2d35);
}
.lib-tab {
  flex: 1;
  padding: 8px 12px;
  background: none;
  border: none;
  border-bottom: 2px solid transparent;
  color: var(--text-muted, #888);
  font-size: var(--text-sm);
  font-weight: 500;
  cursor: pointer;
  transition: all 0.12s;
}
.lib-tab:hover { color: var(--text-primary, #e8e8e8); }
.lib-tab.active {
  color: var(--accent-light, #9e7fcb);
  border-bottom-color: var(--accent, #7b5ea7);
}
.lib-content {
  padding: 12px;
  min-height: 100px;
}
.lib-empty {
  text-align: center;
  color: var(--text-muted, #666);
  font-size: var(--text-sm);
  padding: 24px 0;
}
.lib-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(160px, 1fr));
  gap: 8px;
}
.char-card, .map-card {
  padding: 10px;
  background: var(--bg-surface, #191c22);
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius);
}
.char-name { font-weight: 600; font-size: var(--text-base); }
.char-detail { font-size: var(--text-xs); color: var(--text-secondary, #aaa); }
.char-level { font-size: var(--text-2xs); color: var(--text-muted, #666); margin-top: 4px; }
.char-sheet-link {
  display: inline-block;
  margin-top: 6px;
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--accent-gold, #b8860b);
  text-decoration: none;
}
.char-sheet-link:hover { text-decoration: underline; }

.lib-list { display: flex; flex-direction: column; gap: 4px; }
.monster-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 6px 8px;
  border-radius: var(--border-radius-sm);
}
.monster-row:hover { background: var(--bg-hover, #252830); }
.monster-name { font-weight: 600; font-size: var(--text-base); }
.monster-meta { font-size: var(--text-xs); color: var(--text-muted, #666); }
.monster-desc { color: var(--text-secondary, #aaa); }

.map-thumb-placeholder {
  font-size: var(--text-3xl);
  text-align: center;
  padding: 8px 0;
  opacity: 0.4;
}
.map-card { display: flex; flex-direction: column; gap: 4px; color: inherit; text-decoration: none; }
.map-tile { display: flex; flex-direction: column; gap: 4px; }
.map-remove {
  align-self: center; padding: 3px 10px; border: 1px solid var(--border-color, #444); border-radius: var(--border-radius-sm);
  background: none; color: var(--text-secondary, #bbb); font-size: var(--text-xs); cursor: pointer;
}
.map-remove:hover:not(:disabled) { border-color: var(--accent-red); color: var(--text-primary, #e8e8e8); }
.map-remove:disabled { opacity: 0.5; cursor: not-allowed; }
.map-card--open { cursor: pointer; transition: border-color 0.12s; }
.map-card--open:hover, .map-card--open:focus-visible { border-color: var(--accent-gold, #b8860b); }
.map-card--missing { opacity: 0.6; }
.map-thumb { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: var(--border-radius-sm); background: var(--bg-primary, #131315); }
.map-name { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary, #e8e8e8); text-align: center; overflow-wrap: anywhere; }
.map-open { font-size: var(--text-xs); font-weight: 600; color: var(--accent-gold, #b8860b); text-align: center; }
</style>
