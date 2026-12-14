<script setup lang="ts">
/**
 * XpAwardDialog — the DM hands out experience from the table (roadmap A1).
 * Seeded with the last spawned encounter's XP total so the common case is
 * "fight ends → open → Award". Even split across checked characters via
 * the shared splitXpEvenly (deterministic remainder), with the per-head
 * share previewed live. Totals persist in campaign characterState — the
 * campaign dashboard turns them into "level up available" flags.
 */
import { ref, computed, watch } from 'vue';
import { rules } from '@heroic4e/shared';

const props = defineProps<{
  party: Array<{ charId: string; name: string }>;
  seedXp: number | null;
  seedLabel: string | null;
  busy: boolean;
}>();
const emit = defineEmits<{
  (e: 'confirm', v: { label: string; totalXp: number; perCharacter: Record<string, number> }): void;
  (e: 'cancel'): void;
}>();

const total = ref<number>(props.seedXp ?? 0);
const label = ref<string>(props.seedLabel ?? '');
const checked = ref<Set<string>>(new Set(props.party.map(p => p.charId)));

watch(() => props.seedXp, (v) => { if (v != null) total.value = v; });

function toggle(charId: string): void {
  const next = new Set(checked.value);
  if (next.has(charId)) next.delete(charId);
  else next.add(charId);
  checked.value = next;
}

const recipients = computed(() => props.party.filter(p => checked.value.has(p.charId)));
const split = computed(() =>
  rules.splitXpEvenly(total.value, recipients.value.map(r => r.charId)));
const perHead = computed(() => {
  const shares = Object.values(split.value);
  if (!shares.length) return 0;
  return shares[shares.length - 1]; // floor share (remainder goes to the front)
});

const canAward = computed(() =>
  !props.busy && recipients.value.length > 0 && Math.round(total.value) > 0);

function confirm(): void {
  if (!canAward.value) return;
  emit('confirm', {
    label: label.value.trim() || 'XP award',
    totalXp: Math.round(total.value),
    perCharacter: split.value,
  });
}
</script>

<template>
  <Teleport to="body">
    <div class="xa-backdrop" @click.self="emit('cancel')">
      <div class="xa-modal" role="dialog" aria-label="Award XP">
        <div class="xa-header">
          <h3>Award XP</h3>
          <button class="xa-close" aria-label="Close" @click="emit('cancel')">✕</button>
        </div>

        <div class="xa-body">
          <label class="xa-field">
            <span>Total XP</span>
            <input v-model.number="total" type="number" min="0" step="25" @keydown.enter="confirm" />
          </label>
          <p v-if="seedXp != null" class="xa-hint">Seeded from the last encounter ({{ seedXp }} XP) — edit freely.</p>

          <label class="xa-field">
            <span>For</span>
            <input v-model="label" type="text" maxlength="80" placeholder="Irontooth's lair / Quest: seal the rift" @keydown.enter="confirm" />
          </label>

          <div class="xa-field">
            <span>Recipients — even split{{ recipients.length ? ` (~${perHead} XP each)` : '' }}</span>
            <div class="xa-party">
              <label v-for="p in party" :key="p.charId" class="xa-char">
                <input type="checkbox" :checked="checked.has(p.charId)" @change="toggle(p.charId)" />
                <span class="xa-char-name">{{ p.name }}</span>
                <span v-if="split[p.charId]" class="xa-char-xp">+{{ split[p.charId] }}</span>
              </label>
              <p v-if="party.length === 0" class="xa-hint">No linked characters in this campaign yet.</p>
            </div>
          </div>
        </div>

        <div class="xa-actions">
          <button class="xa-btn" :disabled="busy" @click="emit('cancel')">Cancel</button>
          <button class="xa-btn xa-btn--primary" :disabled="!canAward" @click="confirm">
            {{ busy ? 'Awarding…' : `Award ${Math.max(0, Math.round(total) || 0)} XP` }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.xa-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.6);
  z-index: 1200;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: var(--space-4);
}

.xa-modal {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  width: min(420px, 100%);
  max-height: min(85vh, 640px);
  display: flex;
  flex-direction: column;
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.5);
}

.xa-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--border-primary);
}

.xa-header h3 { margin: 0; font-size: var(--text-lg); }

.xa-close {
  background: none;
  border: none;
  color: var(--text-secondary);
  font-size: var(--text-lg);
  cursor: pointer;
  padding: var(--space-1);
}

.xa-body {
  padding: var(--space-3) var(--space-4);
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.xa-field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  font-size: var(--text-base);
}

.xa-field > span { color: var(--text-secondary); }

.xa-field input[type='number'],
.xa-field input[type='text'] {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: var(--space-2);
  font-size: var(--text-base);
}

.xa-hint {
  margin: 0;
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

.xa-party {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  max-height: 220px;
  overflow-y: auto;
}

.xa-char {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-1) var(--space-2);
  border-radius: var(--border-radius-sm);
  cursor: pointer;
}

.xa-char:hover { background: var(--bg-primary); }

.xa-char-name { flex: 1; }

.xa-char-xp {
  color: var(--accent-green);
  font-variant-numeric: tabular-nums;
}

.xa-actions {
  display: flex;
  justify-content: flex-end;
  gap: var(--space-2);
  padding: var(--space-3) var(--space-4);
  border-top: 1px solid var(--border-primary);
}

.xa-btn {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: var(--space-2) var(--space-3);
  cursor: pointer;
  font-size: var(--text-base);
}

.xa-btn--primary {
  background: var(--accent);
  border-color: var(--accent);
  color: var(--accent-ink);
}

.xa-btn:disabled {
  opacity: 0.6;
  cursor: default;
}
</style>
