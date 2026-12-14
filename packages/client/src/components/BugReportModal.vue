<script setup lang="ts">
import { ref, computed } from 'vue';
import { submitBugReport } from '../firebase.js';
import { useFirebaseAuth } from '../firebase.js';
import { useAnalytics } from '../composables/useAnalytics.js';
import { STORAGE_KEYS } from '../constants.js';
import ModalBase from './ui/ModalBase.vue';

const emit = defineEmits<{ close: [] }>();

const { currentUser } = useFirebaseAuth();
const { trackBugReportSubmitted } = useAnalytics();

const RATE_LIMIT_KEY = STORAGE_KEYS.LAST_BUG_REPORT;
const RATE_LIMIT_MS = 24 * 60 * 60 * 1000; // 24 hours

const description = ref('');
const screenshotFile = ref<File | null>(null);
const screenshotPreview = ref<string | null>(null);
const screenshotError = ref('');
const submitting = ref(false);
const submitted = ref(false);
const submitError = ref('');

const stored = localStorage.getItem(RATE_LIMIT_KEY);
const lastReportTime = ref<number | null>(stored ? parseInt(stored, 10) : null);

const rateLimitRemaining = computed(() => {
  if (!lastReportTime.value) return null;
  const elapsed = Date.now() - lastReportTime.value;
  if (elapsed >= RATE_LIMIT_MS) return null;
  const remaining = RATE_LIMIT_MS - elapsed;
  const hours = Math.floor(remaining / 3600000);
  const minutes = Math.ceil((remaining % 3600000) / 60000);
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`;
});

const canSubmit = computed(() =>
  description.value.trim().length >= 10 &&
  !submitting.value &&
  !rateLimitRemaining.value
);

async function resizeImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      URL.revokeObjectURL(url);
      // The report is stored as ONE Firestore document, so the whole data URL
      // must stay well under Firestore's hard 1 MiB doc limit. The old code
      // accepted up to 800 KB decoded — which is ~1,067 KB as base64, i.e. an
      // image could PASS the check here and then fail the actual save. Budget
      // 600 KB decoded (~820 KB base64) to leave room for the description.
      // Phone screenshots are also TALL (scroll captures hit 6,000px+), so cap
      // the long side as well as the width, then compress adaptively instead
      // of telling a phone user to go crop their screenshot.
      const MAX_WIDTH = 800;
      const MAX_HEIGHT = 2400;
      const BUDGET_KB = 600;
      let { width, height } = img;
      if (width > MAX_WIDTH) {
        height = Math.round((height * MAX_WIDTH) / width);
        width = MAX_WIDTH;
      }
      if (height > MAX_HEIGHT) {
        width = Math.round((width * MAX_HEIGHT) / height);
        height = MAX_HEIGHT;
      }
      const render = (w: number, h: number, quality: number): string => {
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d')!.drawImage(img, 0, 0, w, h);
        return canvas.toDataURL('image/jpeg', quality);
      };
      const sizeKbOf = (dataUrl: string): number =>
        Math.round((dataUrl.split(',')[1].length * 3) / 4 / 1024);
      // Quality ladder first (cheap), then scale the image down.
      for (const quality of [0.8, 0.7, 0.6, 0.5]) {
        const dataUrl = render(width, height, quality);
        if (sizeKbOf(dataUrl) <= BUDGET_KB) { resolve(dataUrl); return; }
      }
      let w = width, h = height;
      for (let i = 0; i < 5; i++) {
        w = Math.round(w * 0.75);
        h = Math.round(h * 0.75);
        const dataUrl = render(w, h, 0.6);
        if (sizeKbOf(dataUrl) <= BUDGET_KB) { resolve(dataUrl); return; }
      }
      reject(new Error('Could not compress this image enough to attach it. Try a normal (non-scrolling) screenshot.'));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read image')); };
    img.src = url;
  });
}

async function onFileChange(e: Event) {
  screenshotError.value = '';
  screenshotPreview.value = null;
  screenshotFile.value = null;
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  if (!file) return;
  if (!file.type.startsWith('image/')) {
    screenshotError.value = 'Only image files are accepted.';
    return;
  }
  try {
    const dataUrl = await resizeImage(file);
    screenshotFile.value = file;
    screenshotPreview.value = dataUrl;
  } catch (err: unknown) {
    screenshotError.value = err instanceof Error ? err.message : 'Failed to process image.';
  }
}

function removeScreenshot() {
  screenshotFile.value = null;
  screenshotPreview.value = null;
  screenshotError.value = '';
}

async function submit() {
  if (!canSubmit.value) return;
  submitting.value = true;
  submitError.value = '';
  try {
    await submitBugReport({
      description: description.value.trim(),
      screenshotDataUrl: screenshotPreview.value ?? undefined,
      url: window.location.href,
      userAgent: navigator.userAgent,
      userId: currentUser.value?.uid ?? null,
    });
    localStorage.setItem(RATE_LIMIT_KEY, String(Date.now()));
    lastReportTime.value = Date.now();
    trackBugReportSubmitted(!!screenshotPreview.value);
    submitted.value = true;
  } catch (err: unknown) {
    submitError.value = err instanceof Error ? err.message : 'Failed to submit report. Please try again.';
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <ModalBase :open="true" @update:open="val => { if (!val) $emit('close') }" title="Report a Bug" size="md">
    <!-- Success state -->
    <div v-if="submitted" class="bug-submitted">
      <div class="bug-submitted-icon">✓</div>
      <p class="bug-submitted-msg">Bug report submitted! Thanks for helping improve Heroic 4e.</p>
      <button class="bug-btn bug-btn--primary" @click="$emit('close')">Close</button>
    </div>

    <!-- Rate limited -->
    <div v-else-if="rateLimitRemaining" class="bug-ratelimited">
      <p>You already submitted a bug report recently.</p>
      <p class="bug-ratelimited-time">You can submit another in <strong>{{ rateLimitRemaining }}</strong>.</p>
      <button class="bug-btn" @click="$emit('close')">Close</button>
    </div>

    <!-- Form -->
    <template v-else>
      <label class="bug-label" for="bug-description">
        Description <span class="bug-required">*</span>
      </label>
      <textarea
        id="bug-description"
        v-model="description"
        class="bug-textarea"
        placeholder="Describe what happened and what you expected to happen. Include steps to reproduce if possible."
        rows="5"
        maxlength="2000"
      />
      <div class="bug-char-count">{{ description.length }} / 2000</div>

      <label class="bug-label">Screenshot <span class="bug-optional">(optional)</span></label>

      <div v-if="screenshotPreview" class="bug-preview">
        <img :src="screenshotPreview" alt="Screenshot preview" class="bug-preview-img" />
        <button class="bug-preview-remove" @click="removeScreenshot" title="Remove screenshot">✕</button>
      </div>

      <div v-else class="bug-upload-area">
        <label class="bug-upload-label" for="bug-screenshot">
          <span>Click to attach a screenshot</span>
          <span class="bug-upload-hint">PNG, JPG, WebP — resized to 800px wide</span>
        </label>
        <input
          id="bug-screenshot"
          type="file"
          accept="image/*"
          class="bug-upload-input"
          @change="onFileChange"
        />
      </div>

      <p v-if="screenshotError" class="bug-error">{{ screenshotError }}</p>
      <p v-if="submitError" class="bug-error">{{ submitError }}</p>

      <p v-if="description.trim().length > 0 && description.trim().length < 10" class="bug-hint">
        Please provide at least 10 characters.
      </p>
    </template>

    <template #footer>
      <template v-if="!submitted && !rateLimitRemaining">
        <button class="bug-btn" @click="$emit('close')">Cancel</button>
        <button
          class="bug-btn bug-btn--submit"
          :disabled="!canSubmit"
          @click="submit"
        >
          {{ submitting ? 'Submitting…' : 'Submit Report' }}
        </button>
      </template>
    </template>
  </ModalBase>
</template>

<style scoped>
.bug-label {
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--text-secondary);
  display: block;
}
.bug-required { color: var(--accent-red); margin-left: 2px; }
.bug-optional { color: var(--text-muted); font-weight: 400; margin-left: 4px; }

.bug-textarea {
  width: 100%;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  font-size: var(--text-sm);
  font-family: inherit;
  padding: 8px 10px;
  resize: vertical;
  min-height: 100px;
  box-sizing: border-box;
}
.bug-textarea:focus { border-color: rgba(91,141,217,0.5); }

.bug-char-count {
  font-size: var(--text-2xs);
  color: var(--text-muted);
  text-align: right;
  margin-top: -4px;
}

.bug-upload-area {
  position: relative;
  border: 1px dashed var(--border-primary);
  border-radius: var(--border-radius-sm);
  background: var(--bg-primary);
}

.bug-upload-label {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  padding: 16px;
  cursor: pointer;
  font-size: var(--text-sm);
  color: var(--text-secondary);
}
.bug-upload-label:hover { background: var(--bg-hover); }
.bug-upload-hint { font-size: var(--text-2xs); color: var(--text-muted); }

.bug-upload-input {
  position: absolute;
  inset: 0;
  opacity: 0;
  cursor: pointer;
  width: 100%;
  height: 100%;
}

.bug-preview {
  position: relative;
  display: inline-block;
  max-width: 100%;
}
.bug-preview-img {
  max-width: 100%;
  max-height: 200px;
  border-radius: var(--border-radius-sm);
  border: 1px solid var(--border-primary);
  display: block;
}
.bug-preview-remove {
  position: absolute;
  top: 4px;
  right: 4px;
  background: rgba(0,0,0,0.6);
  border: none;
  color: #fff;
  border-radius: 50%;
  width: 22px;
  height: 22px;
  font-size: var(--text-2xs);
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
}

.bug-error { color: var(--accent-red); font-size: var(--text-sm); margin: 0; }
.bug-hint { color: var(--text-muted); font-size: var(--text-xs); margin: 0; }

.bug-btn {
  padding: 6px 16px;
  border-radius: var(--border-radius-sm);
  font-size: var(--text-sm);
  font-weight: 500;
  cursor: pointer;
  border: 1px solid var(--border-primary);
  background: var(--bg-active);
  color: var(--text-secondary);
}
.bug-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.bug-btn--submit {
  background: rgba(200, 50, 50, 0.15);
  border-color: rgba(200, 50, 50, 0.4);
  color: var(--accent-red);
}
.bug-btn--submit:hover:not(:disabled) {
  background: rgba(200, 50, 50, 0.25);
  color: #ff6b6b;
}
.bug-btn--submit:disabled {
  opacity: 0.4;
  cursor: not-allowed;
}
.bug-btn--primary {
  background: rgba(91,141,217,0.15);
  border-color: rgba(91,141,217,0.3);
  color: var(--accent-blue);
}

/* Success state */
.bug-submitted {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 32px 20px;
  text-align: center;
}
.bug-submitted-icon {
  width: 48px; height: 48px;
  border-radius: 50%;
  background: rgba(74, 180, 100, 0.15);
  border: 2px solid rgba(74, 180, 100, 0.4);
  color: #4ab464;
  font-size: var(--text-2xl);
  display: flex; align-items: center; justify-content: center;
}
.bug-submitted-msg { color: var(--text-secondary); font-size: var(--text-sm); margin: 0; }

/* Rate limited */
.bug-ratelimited {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  padding: 28px 20px;
  text-align: center;
  color: var(--text-secondary);
  font-size: var(--text-sm);
}
.bug-ratelimited p { margin: 0; }
.bug-ratelimited-time { color: var(--text-muted); }
</style>
