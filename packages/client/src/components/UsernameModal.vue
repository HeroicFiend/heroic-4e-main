<script setup lang="ts">
import { ref, computed, watch } from 'vue';
import { isUsernameTaken, claimUsername } from '../firebase.js';
import { useAuthStore } from '../stores/auth.js';
import { useAnalytics } from '../composables/useAnalytics.js';
import ModalBase from './ui/ModalBase.vue';

const emit = defineEmits<{ close: [] }>();

const authStore = useAuthStore();
const { trackUsernameClaimed } = useAnalytics();

const username = ref('');
const checking = ref(false);
const available = ref<boolean | null>(null);
const submitting = ref(false);
const error = ref('');

const USERNAME_RE = /^[a-z0-9_]{3,20}$/;

const validationMsg = computed(() => {
  const v = username.value;
  if (!v) return '';
  if (v.length < 3) return 'At least 3 characters';
  if (v.length > 20) return 'Max 20 characters';
  if (!/^[a-z0-9_]+$/.test(v)) return 'Only lowercase letters, numbers, and underscores';
  return '';
});

const isValidFormat = computed(() => USERNAME_RE.test(username.value));

let checkTimer: ReturnType<typeof setTimeout> | null = null;
watch(username, (val) => {
  available.value = null;
  error.value = '';
  if (checkTimer) clearTimeout(checkTimer);
  if (!USERNAME_RE.test(val)) return;
  checking.value = true;
  checkTimer = setTimeout(async () => {
    try {
      const taken = await isUsernameTaken(val, authStore.currentUser?.uid);
      available.value = !taken;
    } catch {
      available.value = null;
    } finally {
      checking.value = false;
    }
  }, 500);
});

function onInput(e: Event) {
  username.value = (e.target as HTMLInputElement).value.toLowerCase().replace(/[^a-z0-9_]/g, '');
}

const canSubmit = computed(() => isValidFormat.value && available.value === true && !submitting.value);

async function submit() {
  if (!canSubmit.value || !authStore.currentUser) return;
  submitting.value = true;
  error.value = '';
  try {
    await claimUsername(authStore.currentUser.uid, username.value);
    trackUsernameClaimed('profile');
    await authStore.refreshProfile();
    emit('close');
  } catch (err: unknown) {
    error.value = err instanceof Error ? err.message : 'Failed to set username.';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <ModalBase :open="true" @update:open="val => { if (!val) $emit('close') }" title="Choose Username" size="sm" :persistent="true"
    description="Your username lets others find and share content with you. It's permanent once set."
  >
    <div class="username-field">
      <div class="username-input-wrap">
        <span class="username-prefix">@</span>
        <input
          class="username-input"
          type="text"
          :value="username"
          @input="onInput"
          placeholder="your_username"
          maxlength="20"
          autocomplete="off"
          autocorrect="off"
          autocapitalize="off"
          spellcheck="false"
        />
        <span v-if="checking" class="username-status username-status--checking">...</span>
        <span v-else-if="available === true && isValidFormat" class="username-status username-status--ok">✓</span>
        <span v-else-if="available === false" class="username-status username-status--taken">✗</span>
      </div>

      <div class="username-hint" :class="{
        'username-hint--error': validationMsg || available === false,
        'username-hint--ok': available === true && isValidFormat,
      }">
        <template v-if="validationMsg">{{ validationMsg }}</template>
        <template v-else-if="available === false">That username is already taken.</template>
        <template v-else-if="available === true && isValidFormat">Available!</template>
        <template v-else>3-20 characters, letters, numbers, and underscores only.</template>
      </div>
    </div>

    <p v-if="error" class="username-error">{{ error }}</p>

    <template #footer>
      <button class="username-btn" @click="$emit('close')">Skip for now</button>
      <button class="username-btn username-btn--primary" :disabled="!canSubmit" @click="submit">
        {{ submitting ? 'Saving...' : 'Confirm Username' }}
      </button>
    </template>
  </ModalBase>
</template>

<style scoped>
.username-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.username-input-wrap {
  display: flex;
  align-items: center;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  padding: 0 10px;
  gap: 4px;
}
.username-input-wrap:focus-within {
  border-color: rgba(91, 141, 217, 0.5);
}

.username-prefix {
  color: var(--text-muted);
  font-size: var(--text-sm);
  user-select: none;
}

.username-input {
  flex: 1;
  background: none;
  border: none;
 
  color: var(--text-primary);
  font-size: var(--text-sm);
  padding: 9px 0;
  font-family: monospace;
  letter-spacing: 0.03em;
}

.username-status {
  font-size: var(--text-base);
  font-weight: 700;
  flex-shrink: 0;
}
.username-status--checking { color: var(--text-muted); }
.username-status--ok { color: var(--power-at-will); }
.username-status--taken { color: var(--accent-red); }

.username-hint {
  font-size: var(--text-xs);
  color: var(--text-muted);
}
.username-hint--error { color: var(--accent-red); }
.username-hint--ok { color: var(--power-at-will); }

.username-error {
  color: var(--accent-red);
  font-size: var(--text-sm);
  margin: 0;
}

.username-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
  margin-top: 4px;
}

.username-btn {
  padding: 6px 16px;
  border-radius: var(--border-radius-sm);
  font-size: var(--text-sm);
  font-weight: 500;
  cursor: pointer;
  border: 1px solid var(--border-primary);
  background: var(--bg-active);
  color: var(--text-secondary);
}
.username-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.username-btn--primary {
  background: rgba(91, 141, 217, 0.15);
  border-color: rgba(91, 141, 217, 0.3);
  color: var(--accent-blue);
}
.username-btn--primary:hover:not(:disabled) {
  background: rgba(91, 141, 217, 0.25);
}
.username-btn--primary:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
</style>
