<script setup lang="ts">
/**
 * PushOptIn — "Alert me on this device" for campaign messages (0.8.349). Sits under the conversation list.
 * The browser's permission prompt appears ONLY from the button click (enablePush); reading the state never prompts.
 * Hidden when this build has no VAPID key, and on browsers that can't do web push (except iPhone/iPad, which get
 * the Home Screen hint).
 *
 * 0.8.351:
 *   - "Hide message text": an account setting (users/{uid}.pushHideText, every device) — the alert then says only
 *     who wrote and "New message". Shown while this device is on.
 *   - `compact` (the VTT's Messages panel): one line with the device's state as a chip — On / Off / Blocked — and the
 *     same Turn on / Turn off button; nothing for a browser or build without web push.
 */
import { ref, computed, watch } from 'vue';
import { useAuthStore } from '../../stores/auth.js';
import {
  pushState, enablePush, disablePush, refreshPush, pushHidesText, setPushHidesText,
} from '../../firebasePush.js';
import { pushStateText, pushStateChip, type PushState } from '../../utils/pushNotifications.js';

const props = defineProps<{ compact?: boolean }>();

const auth = useAuthStore();
const uid = computed(() => auth.currentUser?.uid ?? '');
const state = ref<PushState | null>(null);
const busy = ref(false);
const error = ref<string | null>(null);
const hideText = ref(false);
const hideBusy = ref(false);

const iosLike = typeof navigator !== 'undefined'
  && (/iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && (navigator.maxTouchPoints ?? 0) > 1));

const text = computed(() => (state.value ? pushStateText(state.value, iosLike) : null));
const chip = computed(() => pushStateChip(state.value));
const canToggle = computed(() => state.value === 'on' || state.value === 'off');

watch(uid, async (u) => {
  error.value = null;
  state.value = null;
  hideText.value = false;
  if (!u) return;
  try {
    const s = await pushState(u);
    if (uid.value !== u) return;
    state.value = s;
    if (s === 'on') {
      void refreshPush(u).catch(() => { /* next visit tries again */ });
      if (!props.compact) {
        const hide = await pushHidesText(u);
        if (uid.value === u) hideText.value = hide;
      }
    }
  } catch {
    state.value = 'unsupported';
  }
}, { immediate: true });

async function toggle(): Promise<void> {
  const u = uid.value;
  if (!u || busy.value) return;
  busy.value = true;
  error.value = null;
  try {
    state.value = state.value === 'on' ? await disablePush(u) : await enablePush(u);
    if (state.value === 'on' && !props.compact) hideText.value = await pushHidesText(u);
  } catch (e) {
    error.value = (e as Error)?.message ? `Couldn't change alerts: ${(e as Error).message}` : "Couldn't change alerts.";
  } finally {
    busy.value = false;
  }
}

async function setHideText(hide: boolean): Promise<void> {
  const u = uid.value;
  if (!u || hideBusy.value) return;
  const was = hideText.value;
  hideText.value = hide;
  hideBusy.value = true;
  error.value = null;
  try {
    await setPushHidesText(u, hide);
  } catch {
    hideText.value = was;
    error.value = "Couldn't change what alerts show.";
  } finally {
    hideBusy.value = false;
  }
}
</script>

<template>
  <!-- the table's compact panel: the device's state in one chip -->
  <div v-if="compact && chip" class="po po--compact" data-test="push-chip">
    <span class="po-text">
      <span aria-hidden="true"><UiGlyph name="bell" /></span> Alerts on this device
      <span class="po-chip" :class="`po-chip--${chip.tone}`" :title="chip.hint" role="status" :aria-label="chip.hint">{{ chip.label }}</span>
    </span>
    <button
      v-if="canToggle"
      type="button"
      class="po-btn"
      :disabled="busy"
      :aria-pressed="state === 'on'"
      @click="toggle"
    >
      {{ busy ? 'Working…' : state === 'on' ? 'Turn off' : 'Turn on' }}
    </button>
    <p v-if="error" class="po-err" role="alert">{{ error }}</p>
  </div>
  <div v-else-if="!compact && text" class="po" :class="{ 'po--on': state === 'on' }">
    <p class="po-text">
      <span aria-hidden="true"><UiGlyph name="bell" /></span> {{ text }}
    </p>
    <button
      v-if="canToggle"
      type="button"
      class="po-btn"
      :disabled="busy"
      :aria-pressed="state === 'on'"
      @click="toggle"
    >
      {{ busy ? 'Working…' : state === 'on' ? 'Turn off' : 'Turn on' }}
    </button>
    <label v-if="state === 'on'" class="po-hide">
      <input
        type="checkbox"
        data-test="push-hide-text"
        :checked="hideText"
        :disabled="hideBusy"
        @change="setHideText(($event.target as HTMLInputElement).checked)"
      />
      <span>Hide message text — alerts say only who wrote and "New message" (on every device you've turned on)</span>
    </label>
    <p v-if="error" class="po-err" role="alert">{{ error }}</p>
  </div>
</template>

<style scoped>
.po {
  display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px;
  padding: 8px 12px;
  border-top: 1px solid var(--border-primary);
  background: var(--bg-secondary);
}
.po-text { flex: 1 1 160px; margin: 0; font-size: var(--text-xs); color: var(--text-muted); }
.po--on .po-text { color: var(--text-secondary); }
.po-btn {
  min-height: 30px; padding: 0 12px;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  background: var(--bg-primary); color: var(--text-primary);
  font: inherit; font-size: var(--text-xs); font-weight: 600; cursor: pointer; white-space: nowrap;
}
.po-btn:hover:not(:disabled) { background: var(--bg-hover); }
.po-btn:disabled { opacity: 0.6; cursor: default; }
.po-hide {
  flex-basis: 100%; display: flex; align-items: flex-start; gap: 8px; cursor: pointer;
  font-size: var(--text-xs); color: var(--text-secondary);
}
.po-hide input { margin-top: 1px; width: 16px; height: 16px; accent-color: var(--accent-gold); flex-shrink: 0; }
.po-err { flex-basis: 100%; margin: 0; font-size: var(--text-xs); color: var(--accent-red); }
.po--compact { padding: 4px 8px; flex-wrap: nowrap; min-width: 0; }
.po--compact .po-text { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.po--compact .po-err { flex-basis: auto; }
.po-chip {
  display: inline-block; margin-left: 4px; padding: 0 7px; border-radius: 999px;
  font-size: var(--text-2xs); font-weight: 700; line-height: 1.5; border: 1px solid currentColor;
}
.po-chip--on { color: var(--accent-green, #4caf50); }
.po-chip--off { color: var(--text-muted); }
.po-chip--blocked { color: var(--accent-red, #e05252); }
@media (pointer: coarse) { .po-btn { min-height: 40px; } }
</style>
