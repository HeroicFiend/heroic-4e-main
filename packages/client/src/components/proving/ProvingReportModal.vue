<script setup lang="ts">
/**
 * ProvingReportModal — the delve's Report button, with a text box.
 *
 * The button used to file the issue at once with a placeholder line
 * ("What happened (edit me): ") and no way to edit it: ten of the last
 * twelve delve reports on the tracker were unreadable. Now the report is
 * one required field — what happened — and the run context (id, seed,
 * tier, room, phase, round, the last log lines) still rides along
 * underneath it.
 */
import { computed, nextTick, ref, watch } from 'vue';

const props = defineProps<{
  modelValue: boolean;
  /** The context lines that ride along (shown, not editable). */
  context: string[];
  busy?: boolean;
}>();

const emit = defineEmits<{
  (e: 'update:modelValue', v: boolean): void;
  (e: 'submit', text: string): void;
}>();

const text = ref('');
const box = ref<HTMLTextAreaElement | null>(null);
const MIN = 8;
const canSend = computed(() => text.value.trim().length >= MIN && !props.busy);

watch(() => props.modelValue, async (open) => {
  if (open) { text.value = ''; await nextTick(); box.value?.focus(); }
});

function close(): void {
  emit('update:modelValue', false);
}

function send(): void {
  if (!canSend.value) return;
  emit('submit', text.value.trim());
}
</script>

<template>
  <Teleport to="body">
    <div v-if="modelValue" class="prm-backdrop" @click.self="close">
      <div class="prm-modal" role="dialog" aria-label="Report a delve problem">
        <div class="prm-header">
          <h3>Report a problem</h3>
          <button class="prm-close" aria-label="Close" @click="close">✕</button>
        </div>
        <label class="prm-label" for="prm-text">What happened?</label>
        <textarea
          id="prm-text"
          ref="box"
          v-model="text"
          class="prm-text"
          rows="5"
          placeholder="A monster did something illegal, a button did nothing, a number looked wrong… say what you saw and what you expected."
          :maxlength="2000"
        />
        <p class="prm-hint">
          {{ text.trim().length < MIN ? `A sentence or two (at least ${MIN} characters).` : 'Thank you — the run context below rides along.' }}
        </p>
        <details class="prm-context">
          <summary>Attached run context</summary>
          <pre>{{ context.join('\n') }}</pre>
        </details>
        <div class="prm-actions">
          <button class="prm-btn prm-btn--ghost" @click="close">Cancel</button>
          <button class="prm-btn prm-btn--primary" :disabled="!canSend" @click="send">{{ busy ? 'Filing…' : 'File the report' }}</button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.prm-backdrop {
  position: fixed; inset: 0; z-index: 1200;
  background: rgba(0, 0, 0, 0.6);
  display: flex; align-items: center; justify-content: center;
  padding: 16px;
}
.prm-modal {
  background: var(--bg-secondary, #1a1d24);
  border: 1px solid var(--border-primary, #333);
  border-radius: var(--border-radius-md);
  width: min(520px, 100%);
  max-height: min(86vh, 720px);
  display: flex; flex-direction: column; gap: 8px;
  padding: 14px 16px 16px;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
  color: var(--text-primary, #e8e6df);
}
.prm-header { display: flex; align-items: center; justify-content: space-between; }
.prm-header h3 { margin: 0; font-size: var(--text-lg); }
.prm-close { background: none; border: none; color: inherit; cursor: pointer; font-size: var(--text-lg); padding: 2px 6px; }
.prm-label { font-weight: 600; font-size: var(--text-base); }
.prm-text {
  width: 100%; box-sizing: border-box; resize: vertical; min-height: 96px;
  font: inherit; font-size: var(--text-base); line-height: 1.4;
  background: var(--bg-primary, #0f1115); color: inherit;
  border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius-md); padding: 8px 10px;
}
.prm-text:focus { outline: 2px solid rgba(143, 199, 255, 0.5); outline-offset: 1px; }
.prm-hint { margin: 0; font-size: var(--text-xs); opacity: 0.65; }
.prm-context { font-size: var(--text-xs); opacity: 0.8; }
.prm-context summary { cursor: pointer; }
.prm-context pre {
  margin: 6px 0 0; white-space: pre-wrap; word-break: break-word;
  font-size: var(--text-2xs); line-height: 1.35; max-height: 160px; overflow: auto;
  background: rgba(0, 0, 0, 0.25); border-radius: var(--border-radius); padding: 6px 8px;
}
.prm-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 4px; }
.prm-btn {
  border-radius: var(--border-radius); padding: 7px 14px; cursor: pointer; font: inherit; font-weight: 600;
  border: 1px solid var(--border-primary, #333); background: rgba(255, 255, 255, 0.08); color: inherit;
}
.prm-btn:disabled { opacity: 0.45; cursor: default; }
.prm-btn--ghost { background: none; border-color: transparent; opacity: 0.8; }
.prm-btn--primary { background: #3f6fae; border-color: var(--accent-blue); color: #fff; }
.prm-btn--primary:hover:not(:disabled) { background: var(--accent-blue); }
@media (max-width: 767px) {
  .prm-backdrop { align-items: flex-end; padding: 0; }
  .prm-modal { width: 100%; border-radius: 12px 12px 0 0; max-height: 92vh; padding-bottom: max(16px, env(safe-area-inset-bottom)); }
}
</style>
