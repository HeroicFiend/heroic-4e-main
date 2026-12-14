<script setup lang="ts">
/**
 * 0.8.369 (WHpMxJ74): the person's own named Sources presets, in the Sources modal — save the current choices under a
 * name, apply one, rename, delete — and, in the builder while the character is linked to campaigns with source rules,
 * "Match the campaign's books". Every change offers Undo while the page stays open. Names are plain text.
 */
import { ref, computed, onMounted } from 'vue';
import { useSourcePresets } from '../composables/useSourcePresets.js';
import { confirmDialog } from '../composables/useConfirmDialog.js';
import { describeSourceChange, MAX_PRESET_NAME, MAX_SOURCE_PRESETS, type SourcePreset } from '../utils/sourcePresets.js';
import type { CampaignSourceRules } from '../utils/campaignSourceRules.js';

const props = defineProps<{
  /** The rules of the campaigns the open character is linked to (builder only), with their names. */
  campaign?: { names: string; rules: CampaignSourceRules } | null;
}>();

const sp = useSourcePresets();
const loaded = ref(false);
onMounted(async () => { await sp.ready().catch(() => { /* offline: the list is what it is */ }); loaded.value = true; });

const newName = ref('');
const error = ref('');
const status = ref('');
const editing = ref<string | null>(null);
const editName = ref('');

const presets = computed(() => sp.presets.value);
const full = computed(() => presets.value.length >= MAX_SOURCE_PRESETS
  && !presets.value.some(p => p.name.toLocaleLowerCase() === newName.value.trim().toLocaleLowerCase()));
function isCurrent(p: SourcePreset): boolean {
  if (!loaded.value) return false;
  const plan = sp.presetPlan(p);
  return !plan.turnOn.length && !plan.turnOff.length;
}

function saveCurrent(): void {
  error.value = '';
  const name = newName.value;
  const replacing = presets.value.some(p => p.name.toLocaleLowerCase() === name.trim().toLocaleLowerCase());
  const e = sp.save(name);
  if (e) { error.value = e; return; }
  status.value = replacing ? 'Preset updated with your current sources.' : 'Preset saved.';
  newName.value = '';
}

function applyPreset(p: SourcePreset): void {
  error.value = '';
  const plan = sp.presetPlan(p);
  const summary = describeSourceChange(plan, 'did');
  if (plan.turnOn.length || plan.turnOff.length) sp.apply(plan, `the preset “${p.name}”`, summary);
  status.value = `${p.name}: ${summary}`;
}

function startRename(p: SourcePreset): void {
  editing.value = p.name;
  editName.value = p.name;
  error.value = '';
}
function finishRename(): void {
  if (editing.value == null) return;
  const e = sp.rename(editing.value, editName.value);
  if (e) { error.value = e; return; }
  editing.value = null;
}

async function removePreset(p: SourcePreset): Promise<void> {
  if (!(await confirmDialog({ title: 'Delete this preset?', message: `“${p.name}” is deleted. Your current sources do not change.`, confirmLabel: 'Delete' }))) return;
  sp.remove(p.name);
  if (editing.value === p.name) editing.value = null;
}

const campaignPlan = computed(() => (props.campaign && loaded.value ? sp.campaignPlan(props.campaign.rules) : null));
async function matchCampaign(): Promise<void> {
  const c = props.campaign;
  const plan = campaignPlan.value;
  if (!c || !plan) return;
  if (!plan.turnOn.length && !plan.turnOff.length) { status.value = describeSourceChange(plan); return; }
  const ok = await confirmDialog({
    title: 'Match the campaign’s books?',
    message: `Your own Sources choices change to match ${c.names}. ${describeSourceChange(plan)} Homebrew keeps your own choice. You can change any of them afterwards.`,
    confirmLabel: 'Match',
  });
  if (!ok) return;
  const summary = describeSourceChange(plan, 'did');
  sp.apply(plan, c.names, summary);
  status.value = summary;
}
</script>

<template>
  <section class="spr" data-testid="source-presets">
    <div class="spr-head">
      <span class="spr-title">Your presets</span>
      <span class="spr-count">{{ presets.length }} of {{ MAX_SOURCE_PRESETS }}</span>
    </div>

    <div v-if="campaign" class="spr-campaign">
      <span class="spr-campaign-text">Linked campaign: {{ campaign.names }}</span>
      <button type="button" class="spr-btn" :disabled="!campaignPlan" data-testid="source-match-campaign" @click="matchCampaign">
        <UiGlyph name="refresh-cw" /> Match the campaign’s books
      </button>
    </div>

    <ul v-if="presets.length" class="spr-list">
      <li v-for="p in presets" :key="p.name" class="spr-row">
        <template v-if="editing === p.name">
          <input v-model="editName" class="spr-input" type="text" :maxlength="MAX_PRESET_NAME" aria-label="New name for the preset"
                 @keydown.enter.prevent="finishRename" @keydown.esc.prevent="editing = null" />
          <button type="button" class="spr-btn" @click="finishRename">Save</button>
          <button type="button" class="spr-link" @click="editing = null">Cancel</button>
        </template>
        <template v-else>
          <button type="button" class="spr-chip" :class="{ 'is-on': isCurrent(p) }" :aria-pressed="isCurrent(p)"
                  :title="`Switch your sources to “${p.name}”`" data-testid="source-preset-apply" @click="applyPreset(p)">{{ p.name }}</button>
          <button type="button" class="spr-icon" :aria-label="`Rename “${p.name}”`" title="Rename" @click="startRename(p)"><UiGlyph name="pencil" /></button>
          <button type="button" class="spr-icon" :aria-label="`Delete “${p.name}”`" title="Delete" data-testid="source-preset-delete" @click="removePreset(p)"><UiGlyph name="trash-2" /></button>
        </template>
      </li>
    </ul>

    <div class="spr-save">
      <input v-model="newName" class="spr-input" type="text" :maxlength="MAX_PRESET_NAME" placeholder="Name your current sources"
             aria-label="Name for a new preset" data-testid="source-preset-name" @keydown.enter.prevent="saveCurrent" />
      <button type="button" class="spr-btn" :disabled="!newName.trim() || full" data-testid="source-preset-save" @click="saveCurrent">
        <UiGlyph name="save" /> Save as preset
      </button>
    </div>
    <p v-if="full" class="spr-note">You have {{ MAX_SOURCE_PRESETS }} presets. Delete one, or use a name you already have to update it.</p>
    <p v-if="error" class="spr-note spr-note--bad" role="alert">{{ error }}</p>
    <p v-else-if="status" class="spr-note" role="status">
      {{ status }}
      <button v-if="sp.lastChange.value" type="button" class="spr-link" data-testid="source-undo" @click="sp.undo(); status = 'Your earlier sources are back.'">
        <UiGlyph name="undo-2" /> Undo
      </button>
    </p>
  </section>
</template>

<style scoped>
.spr { display: flex; flex-direction: column; gap: 6px; }
.spr-head { display: flex; align-items: baseline; gap: 8px; }
.spr-title { font-size: var(--text-xs); color: var(--text-muted); }
.spr-count { font-size: var(--text-2xs, 11px); color: var(--text-muted); }
.spr-campaign { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: var(--text-xs); color: var(--text-secondary); }
.spr-campaign-text { min-width: 0; overflow-wrap: anywhere; }
.spr-list { list-style: none; margin: 0; padding: 0; display: flex; flex-wrap: wrap; gap: 6px; }
.spr-row { display: inline-flex; align-items: center; gap: 2px; max-width: 100%; flex-wrap: wrap; }
.spr-chip {
  padding: 3px 10px; max-width: 100%; overflow-wrap: anywhere; text-align: left;
  background: var(--bg-surface); border: 1px solid var(--border-primary); border-radius: var(--border-radius-lg);
  color: var(--text-secondary); font-size: var(--text-xs); font-family: inherit; cursor: pointer;
}
.spr-chip:hover { border-color: var(--accent-gold); color: var(--text-primary); }
.spr-chip.is-on { border-color: var(--accent-gold); color: var(--text-primary); }
.spr-icon {
  display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0;
  background: none; border: none; color: var(--text-muted); cursor: pointer; border-radius: var(--border-radius-sm);
}
.spr-icon:hover { color: var(--text-primary); background: var(--bg-hover); }
.spr-save { display: flex; gap: 6px; flex-wrap: wrap; }
.spr-input {
  flex: 1 1 12rem; min-width: 0; padding: 4px 8px; font-size: var(--text-sm);
  background: var(--bg-secondary); color: var(--text-primary);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
}
.spr-btn {
  display: inline-flex; align-items: center; gap: 4px; padding: 3px 10px;
  background: var(--bg-surface); border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
  color: var(--text-secondary); font-size: var(--text-xs); font-family: inherit; cursor: pointer;
}
.spr-btn:hover:not(:disabled) { border-color: var(--accent-gold); color: var(--text-primary); }
.spr-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.spr-link { display: inline-flex; align-items: center; gap: 3px; background: none; border: none; padding: 0; color: var(--accent-blue); font-size: var(--text-xs); cursor: pointer; text-decoration: underline; }
.spr-note { margin: 0; font-size: var(--text-xs); color: var(--text-muted); overflow-wrap: anywhere; }
.spr-note--bad { color: var(--accent-red); }
@media (pointer: coarse) {
  .spr-chip, .spr-btn { min-height: 38px; padding: 6px 14px; }
  .spr-icon { width: 38px; height: 38px; }
}
</style>
