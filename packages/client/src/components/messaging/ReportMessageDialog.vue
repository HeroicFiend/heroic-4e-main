<script setup lang="ts">
/**
 * ReportMessageDialog — report someone else's message to the site admin queue (reports, targetType 'message').
 * The report names the message (its id and the conversation's path) and carries the reason — no copy of the
 * message from this screen. A Cloud Function reads that one message from the conversation and keeps a copy
 * (its text, sender, time, attachment names) that only the site owner can read; nothing else of the conversation
 * leaves it.
 */
import { ref, watch, useId } from 'vue';
import { previewOf, type FirestoreThreadMessage } from '@heroic4e/shared';
import ModalBase from '../ui/ModalBase.vue';
import { CONTENT_POLICY } from '../../data/contentPolicy.js';
import { reportMessage } from '../../firebaseMessaging.js';
import { useAuthStore } from '../../stores/auth.js';

const props = defineProps<{
  open: boolean;
  cid: string;
  tid: string;
  message: FirestoreThreadMessage | null;
  /** The sender as the conversation shows them (the member-row name, not the stored senderName). */
  senderName?: string;
}>();

const emit = defineEmits<{ 'update:open': [value: boolean] }>();

const auth = useAuthStore();
const uid = useId();
const reason = ref<string>('harassment');
const details = ref('');
const busy = ref(false);
const done = ref(false);
const errorText = ref('');

watch(() => props.open, (o) => {
  if (!o) return;
  reason.value = 'harassment';
  details.value = '';
  done.value = false;
  errorText.value = '';
});

async function submit(): Promise<void> {
  const me = auth.currentUser?.uid;
  if (!me || !props.message || busy.value) return;
  busy.value = true;
  errorText.value = '';
  try {
    await reportMessage({
      campaignId: props.cid,
      threadId: props.tid,
      messageId: props.message.id,
      reporterUid: me,
      reporterUsername: auth.userProfile?.username ?? auth.userProfile?.displayName ?? 'Anonymous',
      reason: reason.value,
      description: details.value.trim().slice(0, 500),
    });
    done.value = true;
  } catch {
    errorText.value = "Couldn't send the report. Check your connection and try again.";
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <ModalBase
    :open="open"
    title="Report this message"
    description="The site owner gets a copy of this one message, taken from the conversation itself — what it says, who sent it and when. They can't open the rest of the conversation."
    size="md"
    @update:open="v => emit('update:open', v)"
  >
    <div v-if="done" class="rm-done" role="status">
      <p><strong>Reported.</strong> Thank you. The site owner reviews reports against the content policy.</p>
    </div>
    <div v-else-if="message" class="rm">
      <blockquote class="rm-quote">
        <span class="rm-quote-who">{{ senderName || message.senderName }}</span>
        <span class="rm-quote-text">{{ previewOf(message) }}</span>
      </blockquote>

      <fieldset class="rm-reasons">
        <legend class="rm-label">Reason</legend>
        <label v-for="r in CONTENT_POLICY.reportCategories" :key="r.id" class="rm-reason" :class="{ 'rm-reason--on': reason === r.id }">
          <input v-model="reason" type="radio" :value="r.id" name="rm-reason" />
          <span>
            <span class="rm-reason-label">{{ r.label }}</span>
            <span class="rm-reason-desc">{{ r.description }}</span>
          </span>
        </label>
      </fieldset>

      <div class="rm-field">
        <label class="rm-label" :for="`${uid}-details`">Anything the admin should know (optional)</label>
        <textarea :id="`${uid}-details`" v-model="details" class="rm-input" rows="3" maxlength="500" />
      </div>

      <p v-if="errorText" class="rm-err" role="alert">{{ errorText }}</p>
    </div>

    <template #footer>
      <div class="rm-foot">
        <button v-if="done" type="button" class="btn btn--primary" @click="emit('update:open', false)">Close</button>
        <template v-else>
          <button type="button" class="btn btn--secondary" @click="emit('update:open', false)">Cancel</button>
          <button type="button" class="btn btn--danger" :disabled="busy || !message" @click="submit">
            {{ busy ? 'Sending…' : 'Send report' }}
          </button>
        </template>
      </div>
    </template>
  </ModalBase>
</template>

<style scoped>
.rm { display: flex; flex-direction: column; gap: 12px; }
.rm-done p { margin: 0; color: var(--text-primary); }
.rm-quote {
  margin: 0; padding: 8px 10px;
  border-left: 3px solid var(--accent-red); border-radius: var(--border-radius-sm);
  background: var(--bg-secondary);
  display: flex; flex-direction: column; gap: 2px;
}
.rm-quote-who { font-size: var(--text-xs); font-weight: 700; color: var(--text-secondary); }
.rm-quote-text { font-size: var(--text-sm); color: var(--text-primary); overflow-wrap: anywhere; }
.rm-reasons { margin: 0; padding: 0; border: none; display: flex; flex-direction: column; gap: 4px; max-height: 40vh; overflow-y: auto; }
.rm-label { font-size: var(--text-xs); font-weight: 700; color: var(--text-secondary); margin-bottom: 4px; }
.rm-reason { display: flex; align-items: flex-start; gap: 8px; padding: 6px 8px; border: 1px solid var(--border-primary); border-radius: var(--border-radius); cursor: pointer; }
.rm-reason--on { border-color: var(--accent-red); background: color-mix(in srgb, var(--accent-red) 8%, transparent); }
.rm-reason input { margin-top: 3px; accent-color: var(--accent-red); flex-shrink: 0; }
.rm-reason > span { display: flex; flex-direction: column; }
.rm-reason-label { font-size: var(--text-sm); color: var(--text-primary); }
.rm-reason-desc { font-size: var(--text-2xs); color: var(--text-muted); }
.rm-field { display: flex; flex-direction: column; }
.rm-input {
  width: 100%; padding: 8px 10px; resize: vertical;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-primary); color: var(--text-primary); font: inherit; font-size: var(--text-sm);
}
.rm-err { margin: 0; font-size: var(--text-xs); color: var(--accent-red); }
.rm-foot { display: flex; justify-content: flex-end; gap: 8px; }
@media (pointer: coarse) {
  .rm-reason { min-height: 44px; }
  .rm-input { font-size: var(--text-lg); }
}
</style>
