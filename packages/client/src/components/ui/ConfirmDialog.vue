<script setup lang="ts">
/** App-wide confirm modal — see useConfirmDialog. Mounted once in AppLayout. */
import ModalBase from './ModalBase.vue';
import { useConfirmDialog, CONFIRM_DIALOG_Z } from '../../composables/useConfirmDialog.js';

const { confirmState, settle } = useConfirmDialog();
/** lane V: above every other dialog it can be opened from (the Map Builder's Load list sits at 2000). */
const CONFIRM_LAYER = CONFIRM_DIALOG_Z;

// Auto-focus + select the prompt input so typing replaces the suggestion.
const vFocus = {
  mounted: (el: HTMLInputElement) => { el.focus(); el.select(); },
};
</script>

<template>
  <ModalBase
    v-if="confirmState.req"
    :open="confirmState.open"
    :title="confirmState.req.title"
    size="sm"
    :z-index="CONFIRM_LAYER"
    @update:open="v => { if (!v) settle(false); }"
  >
    <p class="confirm-msg">{{ confirmState.req.message }}</p>
    <input
      v-if="confirmState.req.input"
      v-model="confirmState.inputValue"
      class="confirm-input"
      type="text"
      :placeholder="confirmState.req.input.placeholder"
      @keydown.enter="settle(true)"
      v-focus
    />
    <label v-if="confirmState.req.skipKey" class="confirm-skip">
      <input type="checkbox" v-model="confirmState.dontAsk" />
      <span>Don't ask me again</span>
    </label>
    <template #footer>
      <div class="confirm-actions">
        <!-- An empty cancel label makes it a notice: one button. -->
        <button v-if="confirmState.req.cancelLabel !== ''" class="btn" @click="settle(false)">{{ confirmState.req.cancelLabel ?? 'Cancel' }}</button>
        <button class="btn btn--primary" @click="settle(true)">{{ confirmState.req.confirmLabel ?? 'OK' }}</button>
      </div>
    </template>
  </ModalBase>
</template>

<style scoped>
.confirm-msg { margin: 0; line-height: 1.5; }
.confirm-input {
  width: 100%;
  margin-top: 12px;
  padding: 8px 12px;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
}
.confirm-input:focus { outline: none; border-color: var(--accent-gold); }
.confirm-skip {
  display: flex; align-items: center; gap: 8px; margin-top: 14px;
  font-size: var(--text-base); opacity: 0.75; cursor: pointer; user-select: none;
}
.confirm-actions { display: flex; justify-content: flex-end; gap: 8px; width: 100%; }
</style>
