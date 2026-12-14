<script setup lang="ts">
import { ref } from 'vue';
import { submitContentReport } from '../../firebase.js';
import { useAuthStore } from '../../stores/auth.js';

const props = defineProps<{
  targetType: 'pack' | 'entry' | 'user' | 'character' | 'map' | 'campaign' | 'comment' | 'lfg';
  targetId: string;
  targetName: string;
  packId?: string;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
}>();

const auth = useAuthStore();
const reason = ref<'copyright' | 'offensive' | 'spam' | 'other'>('offensive');
const description = ref('');
const submitting = ref(false);
const submitted = ref(false);

const REASONS = [
  { value: 'offensive', label: 'Offensive or inappropriate content' },
  { value: 'copyright', label: 'Copyright / IP violation' },
  { value: 'spam', label: 'Spam or misleading' },
  { value: 'other', label: 'Other' },
] as const;

async function submit() {
  const uid = auth.currentUser?.uid;
  const username = auth.userProfile?.username ?? auth.userProfile?.displayName ?? 'Anonymous';
  if (!uid || !description.value.trim()) return;
  submitting.value = true;
  try {
    await submitContentReport({
      reporterUid: uid,
      reporterUsername: username,
      targetType: props.targetType,
      targetId: props.targetId,
      parentId: props.packId ?? null,
      reason: reason.value,
      description: description.value.trim(),
    });
    submitted.value = true;
  } finally {
    submitting.value = false;
  }
}
</script>

<template>
  <div class="modal-backdrop" @click.self="emit('close')">
    <div class="modal">
      <div class="modal-header">
        <h3 class="modal-title">Report Content</h3>
        <button class="modal-close" @click="emit('close')">✕</button>
      </div>

      <div v-if="submitted" class="modal-body modal-body--center">
        <div class="submitted-icon">✓</div>
        <p class="submitted-msg">Report submitted. Thank you for helping keep the community safe.</p>
        <button class="btn btn--primary" @click="emit('close')">Close</button>
      </div>

      <template v-else>
        <div class="modal-body">
          <p class="report-target">
            Reporting: <strong>{{ targetName }}</strong>
          </p>
          <div class="form-group">
            <label class="form-label">Reason</label>
            <div class="reason-list">
              <label
                v-for="r in REASONS"
                :key="r.value"
                class="reason-option"
                :class="{ 'reason-option--selected': reason === r.value }"
              >
                <input type="radio" :value="r.value" v-model="reason" class="reason-radio" />
                {{ r.label }}
              </label>
            </div>
          </div>
          <div class="form-group">
            <label class="form-label">Description</label>
            <textarea
              v-model="description"
              class="form-textarea"
              placeholder="Describe the issue in more detail…"
              rows="4"
              maxlength="500"
            />
          </div>
        </div>
        <div class="modal-footer">
          <button class="btn btn--secondary" @click="emit('close')">Cancel</button>
          <button
            class="btn btn--danger"
            :disabled="submitting || !description.trim()"
            @click="submit"
          >
            {{ submitting ? 'Submitting…' : 'Submit Report' }}
          </button>
        </div>
      </template>
    </div>
  </div>
</template>

<style scoped>
.modal-backdrop {
  position: fixed; inset: 0;
  background: rgba(0,0,0,0.6);
  display: flex; align-items: center; justify-content: center;
  z-index: 200;
}
.modal {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  width: 420px; max-width: 95vw;
  display: flex; flex-direction: column;
}
.modal-header {
  display: flex; align-items: center; justify-content: space-between;
  padding: var(--space-4);
  border-bottom: 1px solid var(--border-primary);
}
.modal-title { font-size: var(--text-base); font-weight: 700; color: var(--text-primary); margin: 0; }
.modal-close { background: none; border: none; color: var(--text-muted); cursor: pointer; font-size: var(--text-lg); }
.modal-body { padding: var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); }
.modal-body--center { align-items: center; text-align: center; padding: var(--space-6); }
.modal-footer {
  display: flex; justify-content: flex-end; gap: var(--space-2);
  padding: var(--space-4); border-top: 1px solid var(--border-primary);
}

.report-target { font-size: var(--text-sm); color: var(--text-secondary); margin: 0; }
.report-target strong { color: var(--text-primary); }

.form-group { display: flex; flex-direction: column; gap: 6px; }
.form-label { font-size: var(--text-sm); font-weight: 600; color: var(--text-secondary); }

.reason-list { display: flex; flex-direction: column; gap: 6px; }
.reason-option {
  display: flex; align-items: center; gap: var(--space-2);
  font-size: var(--text-sm); color: var(--text-secondary);
  padding: 7px 10px;
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  cursor: pointer;
  transition: background 0.1s;
}
.reason-option:hover { background: var(--bg-hover); }
.reason-option--selected { border-color: rgba(91,141,217,0.4); background: rgba(91,141,217,0.06); color: var(--text-primary); }
.reason-radio { accent-color: var(--accent-blue); cursor: pointer; }

.form-textarea {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  padding: 7px 10px;
  color: var(--text-primary);
  font-size: var(--text-sm);
  font-family: inherit;
 
  resize: vertical;
  min-height: 80px;
}
.form-textarea:focus { border-color: var(--accent); }

.submitted-icon {
  width: 48px; height: 48px;
  background: rgba(91,189,114,0.12);
  border: 2px solid rgba(91,189,114,0.4);
  border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  font-size: var(--text-2xl); color: var(--accent-green);
  margin-bottom: var(--space-2);
}
.submitted-msg { font-size: var(--text-sm); color: var(--text-secondary); margin: 0 0 var(--space-4); }

/* .btn chrome comes from main.css (global family). */
</style>
