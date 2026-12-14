<script setup lang="ts">
/**
 * MessagesView — the whole messaging surface: the conversation list and the open conversation.
 * Two panes on wide screens, one pane with back navigation on phones and whenever `compact` is set (the VTT
 * panel and its mobile sheet).
 *
 * FROZEN CONTRACT (plans/messaging/MESSAGING-PLAN.md step 1; Lane C embeds it in the VTT):
 *   props
 *     campaignId?: string | null   one campaign's conversations; absent/null = every campaign, grouped (/messages)
 *     thread?: { cid: string; tid: string } | null   the open conversation (v-model:thread); null = the list
 *     compact?: boolean            always one pane (VTT)
 *   emits
 *     update:thread                the user opened / closed a conversation
 * Lane B owns everything inside; it may add optional props, never change these.
 *
 * With a campaign, the list is that campaign's live threads joined with your inbox rows (useThreadList); without
 * one, every conversation across your campaigns from the messaging store, grouped by campaign. The open
 * conversation (ConversationPane) loads its own campaign's context (who can send, names, the composer's reasons).
 * The view works controlled (v-model:thread) or on its own. It holds the attachment object-URL cache while
 * mounted; the URLs are revoked when the last messaging surface closes. Proving Grounds runs have no messaging (D6).
 */
import { ref, computed, watch, onMounted, onUnmounted } from 'vue';
import { useBreakpoints } from '../../composables/useBreakpoints.js';
import { useMessagingStore } from '../../stores/messaging.js';
import { useCampaignMessaging } from '../../composables/useCampaignMessaging.js';
import { useThreadList } from '../../composables/useThreadList.js';
import { holdAttachmentUrls } from '../../firebaseMessaging.js';
import type { ThreadListItem } from '../../utils/messagingView.js';
import ThreadList from './ThreadList.vue';
import ConversationPane from './ConversationPane.vue';
import NewConversationDialog from './NewConversationDialog.vue';
import PushOptIn from './PushOptIn.vue';

const props = defineProps<{
  campaignId?: string | null;
  thread?: { cid: string; tid: string } | null;
  compact?: boolean;
}>();
const emit = defineEmits<{
  (e: 'update:thread', value: { cid: string; tid: string } | null): void;
}>();

const bp = useBreakpoints();
const store = useMessagingStore();

// Controlled through v-model:thread when the host binds it; works on its own otherwise.
const current = ref<{ cid: string; tid: string } | null>(props.thread ?? null);
watch(() => props.thread, (t) => {
  const same = t && current.value && t.cid === current.value.cid && t.tid === current.value.tid;
  if (!same) current.value = t ?? null;
});

function open(t: { cid: string; tid: string } | null): void {
  current.value = t;
  emit('update:thread', t);
}

const onePane = computed(() => !!props.compact || bp.isMobile.value);

/** Campaign mode: this campaign's members, names and D6. */
const ctx = useCampaignMessaging(() => props.campaignId ?? null);
const list = useThreadList(() => props.campaignId ?? null, {
  nameOf: (u, hints) => ctx.nameFor(u, hints),
  campaignName: () => ctx.campaign.value?.name ?? '',
});
const proving = computed(() => !!props.campaignId && ctx.proving.value);

const selectedKey = computed(() => (current.value ? `${current.value.cid}__${current.value.tid}` : null));
const canCompose = computed(() => (props.campaignId ? ctx.ready.value && !ctx.proving.value && !!ctx.me.value : store.ready));

/** The open conversation's campaign name (the /messages page mixes campaigns). */
const openCampaignName = computed(() => {
  if (props.campaignId || !current.value) return '';
  const c = current.value.cid;
  return store.rows.find(r => r.campaignId === c)?.campaignName ?? '';
});

function onOpenItem(item: ThreadListItem): void {
  open({ cid: item.cid, tid: item.tid });
}

const showNew = ref(false);

let release: (() => void) | null = null;
onMounted(() => { release = holdAttachmentUrls(); });
onUnmounted(() => { release?.(); release = null; });
</script>

<template>
  <div class="mv" :class="{ 'mv--one': onePane, 'mv--compact': compact }">
    <div v-if="proving" class="mv-off" role="note">Messaging is off in Proving Grounds runs.</div>

    <template v-else>
      <section v-show="!onePane || !current" class="mv-list" aria-label="Conversations">
        <ThreadList
          :items="list.visible.value"
          :hidden="list.hidden.value"
          :grouped="!campaignId"
          :selected-key="selectedKey"
          :loading="list.loading.value"
          :error="list.error.value"
          :can-compose="canCompose"
          :compact="compact"
          @open="onOpenItem"
          @new="showNew = true"
        />
        <!-- web push opt-in (0.8.349); 0.8.351: the VTT's compact panel shows the device's state as one chip -->
        <PushOptIn :compact="compact" />
      </section>

      <div v-if="current" class="mv-conv">
        <ConversationPane
          :key="`${current.cid}/${current.tid}`"
          :cid="current.cid"
          :tid="current.tid"
          :compact="compact"
          :show-back="onePane"
          :campaign-name="openCampaignName"
          @back="open(null)"
          @closed="open(null)"
        />
      </div>
      <div v-else-if="!onePane" class="mv-empty">
        <p>Pick a conversation, or start one with <strong>New message</strong>.</p>
        <p class="mv-empty-sub">Only the people in a conversation can read it — the DM can't read conversations they aren't in.</p>
      </div>
    </template>

    <NewConversationDialog
      v-if="showNew"
      v-model:open="showNew"
      :campaign-id="campaignId ?? null"
      @opened="open"
    />
  </div>
</template>

<style scoped>
.mv {
  display: flex;
  height: 100%;
  min-height: 0;
  min-width: 0;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  overflow: hidden;
  background: var(--bg-primary);
}
.mv--compact { border: none; border-radius: 0; }
.mv-list {
  flex: 0 0 300px;
  min-width: 0; min-height: 0;
  display: flex; flex-direction: column;
  border-right: 1px solid var(--border-primary);
}
.mv-list > :first-child { flex: 1 1 0; min-height: 0; }
.mv-conv { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
.mv-conv > * { flex: 1; }
.mv-empty {
  flex: 1; min-width: 0;
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 6px;
  padding: 24px; text-align: center;
  color: var(--text-secondary); font-size: var(--text-sm);
}
.mv-empty p { margin: 0; max-width: 360px; }
.mv-empty-sub { font-size: var(--text-xs); color: var(--text-muted); }
.mv-off { padding: 24px; color: var(--text-muted); font-size: var(--text-sm); }

/* One pane: the list OR the conversation fills the view */
.mv--one .mv-list { flex: 1 1 auto; border-right: none; }
.mv--one .mv-conv { flex: 1 1 auto; }

@media (min-width: 768px) and (max-width: 1023px) {
  .mv:not(.mv--one) .mv-list { flex-basis: 260px; }
}
</style>
