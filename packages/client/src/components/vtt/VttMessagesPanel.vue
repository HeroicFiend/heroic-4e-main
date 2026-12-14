<script setup lang="ts">
/**
 * VttMessagesPanel — the VTT's Messages panel (sidebar PanelId 'messages', and the phone's Msgs tab sheet):
 * the campaign's conversations in one pane (MessagesView compact), plus "Message the DM" for players.
 * The page owns which conversation is open (v-model:thread) so the chat's private lines and the arrival toast
 * can open one here. Never mounted in a Proving Grounds run (D6).
 */
import MessagesView from '../messaging/MessagesView.vue';

defineProps<{
  campaignId: string;
  thread: { cid: string; tid: string } | null;
  /** Players get "Message the DM" (the DM team writes to each other in the DM team conversation). */
  showMessageDm?: boolean;
  busy?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:thread', value: { cid: string; tid: string } | null): void;
  (e: 'message-dm'): void;
}>();
</script>

<template>
  <section class="vtt-messages" aria-label="Messages">
    <div v-if="showMessageDm && !thread" class="vm-bar">
      <button type="button" class="vm-dm" :disabled="busy" @click="emit('message-dm')">
        <span aria-hidden="true"><UiGlyph name="mail" /></span> {{ busy ? 'Opening…' : 'Message the DM' }}
      </button>
    </div>
    <div class="vm-body">
      <MessagesView
        :campaign-id="campaignId"
        compact
        :thread="thread"
        @update:thread="emit('update:thread', $event)"
      />
    </div>
  </section>
</template>

<style scoped>
.vtt-messages {
  display: flex; flex-direction: column; flex: 1 1 auto;
  min-height: 0; min-width: 0; height: 100%; overflow: hidden;
}
.vm-bar {
  display: flex; justify-content: flex-end; gap: 6px; flex-shrink: 0;
  padding: 6px 8px; border-bottom: 1px solid var(--border-color, #333);
}
.vm-dm {
  padding: 4px 12px; min-height: 32px; font: inherit; font-size: var(--text-xs); font-weight: 600; cursor: pointer;
  background: none; color: var(--accent, #c4a35a);
  border: 1px solid var(--accent, #c4a35a); border-radius: var(--border-radius);
}
.vm-dm:hover:not(:disabled) { background: color-mix(in srgb, var(--accent, #c4a35a) 14%, transparent); }
.vm-dm:disabled { opacity: 0.5; cursor: wait; }
.vm-dm:focus-visible { outline: 2px solid var(--accent, #c4a35a); outline-offset: 2px; }
@media (pointer: coarse) { .vm-dm { min-height: 44px; } }
/* MessagesView fills the rest; nothing in the panel may widen the page (375px phones). */
.vm-body {
  flex: 1 1 auto; min-height: 0; min-width: 0; overflow: hidden;
  display: flex; flex-direction: column;
}
.vm-body > :deep(*) { flex: 1 1 auto; min-height: 0; min-width: 0; max-width: 100%; }
</style>
