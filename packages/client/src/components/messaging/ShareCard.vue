<script setup lang="ts">
/**
 * ShareCard — something shared into a conversation, shown as a card:
 *   material   a campaign handout. The card reads the materials doc AS THE READER: the materials rules refuse a
 *              player it isn't shared with, which shows "Not shared with you" (a DM sharing one in a conversation
 *              also added the recipients to its sharedWith, so they can open it).
 *   entry      a compendium entry; "Open" shows the same entry modal the campaign log and journal use.
 *   character  one of the sender's characters: its sheet for the owner (and, as on the campaign's Characters tab,
 *              for the DM team or when "Show Other Characters" is on); otherwise the campaign's Characters tab.
 */
import { ref, computed, onMounted } from 'vue';
import type { MessageShare } from '@heroic4e/shared';
import { getSharedMaterial } from '../../firebaseMessaging.js';
import { formatBytes, httpUrlOrNull } from '../../utils/messagingFiles.js';
import EntryDetailModal from '../common/EntryDetailModal.vue';

const props = defineProps<{
  share: MessageShare;
  cid: string;
  senderUid: string;
  myUid: string;
  isDmTeam: boolean;
  showOtherCharacters: boolean;
}>();

type MaterialState =
  | { status: 'loading' }
  | { status: 'ok'; name: string; url: string; contentType: string; size: number }
  | { status: 'denied' }
  | { status: 'missing' }
  | { status: 'error' };

const material = ref<MaterialState>({ status: 'loading' });

async function loadMaterial(): Promise<void> {
  material.value = { status: 'loading' };
  try {
    const r = await getSharedMaterial(props.cid, props.share.id);
    material.value = r.status === 'ok'
      ? { status: 'ok', name: r.material.name, url: r.material.url, contentType: r.material.contentType, size: r.material.size }
      : r;
  } catch {
    material.value = { status: 'error' };
  }
}

onMounted(() => { if (props.share.type === 'material') void loadMaterial(); });

const icon = computed(() => {
  if (props.share.type === 'entry') return '📖';
  if (props.share.type === 'character') return '🛡';
  const m = material.value;
  return m.status === 'ok' && m.contentType.startsWith('image/') ? '🖼' : '📄';
});
const kindLabel = computed(() => (props.share.type === 'material' ? 'Handout' : props.share.type === 'entry' ? 'Compendium' : 'Character'));

/** The handout's link, only when it is http(s): the materials doc is member-written, so a javascript: or data:
 *  url never reaches the href. */
const materialHref = computed(() => (material.value.status === 'ok' ? httpUrlOrNull(material.value.url) : null));

const entryOpenId = ref<string | null>(null);

const characterLink = computed<{ href?: string; to?: string; label: string } | null>(() => {
  if (props.share.type !== 'character') return null;
  const mine = props.senderUid === props.myUid;
  if (mine || props.isDmTeam || props.showOtherCharacters) {
    return { href: `/sheet?load=${encodeURIComponent(props.share.id)}`, label: mine ? 'Open your sheet' : 'View sheet' };
  }
  return { to: `/campaign/${encodeURIComponent(props.cid)}?tab=characters`, label: 'See the party' };
});
</script>

<template>
  <div class="share-card" :class="`share-card--${share.type}`">
    <span class="share-icon" aria-hidden="true"><UiGlyph :glyph="icon" /></span>
    <div class="share-body">
      <span class="share-kind">{{ kindLabel }}</span>
      <span class="share-title">{{ share.type === 'material' && material.status === 'ok' ? material.name : share.title }}</span>
      <span v-if="share.sub" class="share-sub">{{ share.sub }}</span>

      <template v-if="share.type === 'material'">
        <span v-if="material.status === 'loading'" class="share-note">Checking access…</span>
        <span v-else-if="material.status === 'denied'" class="share-note share-note--warn">Not shared with you</span>
        <span v-else-if="material.status === 'missing'" class="share-note share-note--warn">This handout was deleted.</span>
        <span v-else-if="material.status === 'error'" class="share-note share-note--warn">
          Couldn't check this handout.
          <button type="button" class="share-link-btn" @click="loadMaterial">Try again</button>
        </span>
        <span v-else class="share-actions">
          <a v-if="materialHref" class="share-btn" :href="materialHref" target="_blank" rel="noopener noreferrer">Open</a>
          <span v-else class="share-note">Open it from the campaign's Materials tab.</span>
          <span class="share-meta">{{ formatBytes(material.size) }}</span>
        </span>
      </template>

      <span v-else-if="share.type === 'entry'" class="share-actions">
        <button type="button" class="share-btn" @click="entryOpenId = share.id">Open</button>
      </span>

      <span v-else-if="characterLink" class="share-actions">
        <a v-if="characterLink.href" class="share-btn" :href="characterLink.href" target="_blank" rel="noopener">{{ characterLink.label }}</a>
        <router-link v-else class="share-btn" :to="characterLink.to!">{{ characterLink.label }}</router-link>
      </span>
    </div>

    <EntryDetailModal
      v-if="entryOpenId"
      :entry-id="entryOpenId"
      :entry-name="share.title"
      @close="entryOpenId = null"
      @navigate="id => entryOpenId = id"
    />
  </div>
</template>

<style scoped>
.share-card {
  display: flex; gap: 10px; align-items: flex-start;
  min-width: 200px; max-width: 100%;
  padding: 8px 10px;
  border: 1px solid var(--border-primary);
  border-left: 3px solid var(--accent-gold);
  border-radius: 8px;
  background: var(--bg-secondary);
}
.share-card--entry { border-left-color: var(--accent-blue); }
.share-card--character { border-left-color: var(--accent-purple); }
.share-icon { font-size: 1.2rem; line-height: 1.2; flex-shrink: 0; }
.share-body { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.share-kind { font-size: 10px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; color: var(--text-muted); }
.share-title { font-weight: 600; color: var(--text-primary); overflow-wrap: anywhere; }
.share-sub { font-size: var(--text-xs); color: var(--text-secondary); overflow-wrap: anywhere; }
.share-note { font-size: var(--text-xs); color: var(--text-muted); }
.share-note--warn { color: var(--accent-red); }
.share-actions { display: flex; align-items: center; gap: 8px; margin-top: 4px; flex-wrap: wrap; }
.share-btn {
  display: inline-flex; align-items: center; justify-content: center;
  min-height: 28px; padding: 0 10px;
  border: 1px solid var(--border-primary); border-radius: 6px;
  background: var(--bg-surface); color: var(--text-primary);
  font-size: var(--text-xs); font-weight: 600; font-family: inherit;
  text-decoration: none; cursor: pointer;
}
.share-btn:hover { background: var(--bg-hover); color: var(--accent-gold); text-decoration: none; }
.share-link-btn { background: none; border: none; padding: 0; color: var(--accent-gold); font: inherit; cursor: pointer; text-decoration: underline; }
.share-meta { font-size: var(--text-xs); color: var(--text-muted); }
@media (pointer: coarse) {
  .share-btn { min-height: 44px; padding: 0 14px; }
}
</style>
