<script setup lang="ts">
/**
 * "Override in my pack…" / "Add to this entry…" from a compendium entry.
 *
 * Discord #homebrew-workshop: "I would like the option to have a
 * personal over-ride of ones the compendium has … adjustments to classes
 * like adding a feature to the Warlord … And a full rewrite of the Monk
 * class so that it is considered martial."
 *
 * The overlay shapes already existed (a .part import makes them); this is
 * the door to them. It picks a pack, builds the draft with the official
 * rules and specifics already in it, saves it, and hands the user to the
 * entry editor they already know.
 */
import { ref, computed, onMounted } from 'vue';
import { useRouter } from 'vue-router';
import type { RuleNode } from '@heroic4e/shared';
import { listMyPacks, createHomebrewPack, saveHomebrewEntry } from '../../firebaseHomebrew.js';
import { replaceOverlayDraft, appendOverlayDraft, type OverlaySource } from '../../utils/overlayAuthoring.js';
import { useAuthStore } from '../../stores/auth.js';

const props = defineProps<{
  kind: 'replace' | 'append';
  /** The compendium entry being overridden. */
  entryName: string;
  internalId: string;
  category: string;
  description?: string | null;
  flavor?: string | null;
}>();
const emit = defineEmits<{ (e: 'close'): void }>();

const router = useRouter();
const auth = useAuthStore();

const packs = ref<Array<{ id: string; name: string }>>([]);
const selectedPackId = ref('');
const newPackName = ref('');
const loading = ref(true);
const saving = ref(false);
const status = ref('');

/** Starts at the button the user pressed, but a refused replace can fall
 *  back to append without making them close and reopen. */
const mode = ref<'replace' | 'append'>(props.kind);
const isReplace = computed(() => mode.value === 'replace');
const title = computed(() => isReplace.value
  ? `Override “${props.entryName}” in a pack`
  : `Add to “${props.entryName}”`);

onMounted(async () => {
  try {
    if (auth.currentUser?.uid) {
      const mine = await listMyPacks(auth.currentUser.uid);
      packs.value = mine.map(p => ({ id: p.id, name: p.name }));
      selectedPackId.value = packs.value[0]?.id ?? '';
    }
  } catch {
    status.value = 'Could not load your packs.';
  } finally {
    loading.value = false;
  }
});

/**
 * The official rules + specifics, so a replace overlay starts as a copy of
 * the real thing rather than a blank.
 *
 * Returns null when the official element has no interpreter row — roughly
 * 173 entries on the corpus (mostly items) have no raw_elements row, and
 * /api/interpreter/entry-bundle 404s for them. Writing a REPLACE with
 * `rules: []` in that case would INERT the official element: the user asks
 * to edit an item and silently deletes its rules instead. The caller
 * refuses the replace and offers the append, which is additive and safe.
 */
async function officialSource(): Promise<OverlaySource | null> {
  const base: OverlaySource = {
    internalId: props.internalId,
    name: props.entryName,
    elementType: props.category,
    description: props.description ?? null,
    flavor: props.flavor ?? null,
  };
  if (!isReplace.value) return base;
  try {
    const { loadEntryBundle } = await import('../../api/interpreter.js');
    const bundle = await loadEntryBundle(props.internalId);
    const row = bundle.find(e => e.internalId === props.internalId);
    if (!row) return null;          // bundle came back without our own id
    return {
      ...base,
      elementType: (row as { elementType?: string }).elementType ?? props.category,
      rules: (row.rules ?? []) as RuleNode[],
      specifics: (row.specifics ?? {}) as Record<string, string>,
    };
  } catch {
    return null;                     // 404, offline, or a malformed bundle
  }
}

/** Set when a replace is refused because the official element has no rules
 *  to copy — the modal then offers the append instead of failing shut. */
const replaceUnavailable = ref(false);

function switchToAppend(): void {
  replaceUnavailable.value = false;
  status.value = '';
  mode.value = 'append';
}

async function go(): Promise<void> {
  if (saving.value) return;
  if (!auth.currentUser?.uid) { status.value = 'Sign in to keep homebrew.'; return; }
  saving.value = true;
  status.value = '';
  replaceUnavailable.value = false;
  try {
    // Fetch BEFORE creating anything: a refused replace must not leave a
    // half-made pack or a stub entry behind.
    const src = await officialSource();
    if (!src) {
      replaceUnavailable.value = true;
      status.value = `Heroic 4e has no machine-readable rules for “${props.entryName}”, so there is nothing to copy into your version. `
        + 'Writing one anyway would blank the official entry for your characters.';
      return;
    }
    let packId = selectedPackId.value;
    if (!packId) {
      const name = newPackName.value.trim() || 'My Homebrew';
      packId = await createHomebrewPack(
        auth.currentUser.uid,
        auth.userProfile?.username ?? 'me',
        {
          name,
          description: 'Personal overrides of official content.',
          visibility: 'private',
          tags: [],
        },
      );
    }
    const draft = isReplace.value ? replaceOverlayDraft(src) : appendOverlayDraft(src);
    const entryId = await saveHomebrewEntry(packId, null, draft);
    emit('close');
    router.push(`/homebrew/${packId}/edit/${entryId}`);
  } catch (e) {
    status.value = `Could not create the overlay: ${String(e)}`;
  } finally {
    saving.value = false;
  }
}
</script>

<template>
  <div class="ov-backdrop" @click.self="emit('close')">
    <div class="ov-modal" role="dialog" aria-modal="true" :aria-label="title">
      <h2 class="ov-title">{{ title }}</h2>

      <p v-if="isReplace" class="ov-blurb">
        This copies the official entry into your pack as a <b>replacement</b>, with its
        text, fields and rules already filled in. Edit it there; while the pack is
        enabled and “Homebrew overrides” is on in Sources, your version is what your
        characters use. Nobody else's view changes.
      </p>
      <p v-else class="ov-blurb">
        This adds an <b>addition</b> to the official entry — the official version stays
        as it is and yours rides on top. Author what to add (a class feature grant, a
        bonus) in the editor that opens next.
      </p>

      <div v-if="loading" class="ov-status">Loading your packs…</div>
      <template v-else>
        <label class="ov-field">
          <span>Pack</span>
          <select v-model="selectedPackId" class="ov-select">
            <option v-for="p in packs" :key="p.id" :value="p.id">{{ p.name }}</option>
            <option value="">+ New pack…</option>
          </select>
        </label>
        <label v-if="!selectedPackId" class="ov-field">
          <span>New pack name</span>
          <input v-model="newPackName" class="ov-input" placeholder="My Homebrew" />
        </label>
      </template>

      <p v-if="status" class="ov-status ov-status--err">{{ status }}</p>

      <div class="ov-actions">
        <button class="ov-btn" @click="emit('close')">Cancel</button>
        <button v-if="replaceUnavailable" class="ov-btn ov-btn--primary" @click="switchToAppend">
          Add to it instead
        </button>
        <button v-else class="ov-btn ov-btn--primary" :disabled="saving || loading" @click="go">
          {{ saving ? 'Creating…' : 'Create and edit' }}
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.ov-backdrop {
  position: fixed; inset: 0; z-index: 900;
  background: rgba(0, 0, 0, 0.6);
  display: flex; align-items: center; justify-content: center;
  padding: 16px;
}
.ov-modal {
  width: min(460px, 100%);
  max-height: 90vh; overflow-y: auto;
  background: var(--bg-card, #1e2228);
  border: 1px solid var(--border-primary, #2a2d35);
  border-radius: var(--border-radius-md);
  padding: 18px;
}
.ov-title { margin: 0 0 10px; font-size: var(--text-lg); color: var(--text-primary, #e8e8e8); }
.ov-blurb { margin: 0 0 14px; font-size: var(--text-sm); line-height: 1.5; color: var(--text-secondary, #aaa); }
.ov-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 10px; font-size: var(--text-xs); color: var(--text-secondary, #aaa); }
.ov-select, .ov-input {
  padding: 7px 9px; font-size: var(--text-base);
  background: var(--bg-primary, #0f1115); color: var(--text-primary, #e8e8e8);
  border: 1px solid var(--border-primary, #2a2d35); border-radius: var(--border-radius);
}
.ov-status { font-size: var(--text-sm); color: var(--text-secondary, #aaa); margin: 6px 0; }
.ov-status--err { color: #d77; }
.ov-actions { display: flex; justify-content: flex-end; gap: 8px; margin-top: 14px; }
.ov-btn {
  padding: 8px 14px; min-height: 38px; font-size: var(--text-sm);
  background: none; color: var(--text-primary, #e8e8e8);
  border: 1px solid var(--border-primary, #2a2d35); border-radius: var(--border-radius); cursor: pointer;
}
.ov-btn--primary { border-color: var(--accent-gold, #e6a817); color: var(--accent-gold, #e6a817); }
.ov-btn:disabled { opacity: 0.55; cursor: default; }
</style>
