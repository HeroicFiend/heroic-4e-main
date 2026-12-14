<script setup lang="ts">
/**
 * 0.8.369 (WHpMxJ74 — "Quick-apply campaign source settings"): on the campaign page, every member sees which books
 * the campaign uses (its source rules, CampaignSourceRulesPanel) and can switch their OWN Sources choices to match in
 * one press — told first how many turn on and off, with Undo while the page stays open — or save the campaign's books
 * as one of their presets. "Match" is the campaign's own check (utils/sourcePresets.ts planCampaignMatch); homebrew
 * keeps the person's own choice. Shown only when the campaign has switched books off.
 */
import { ref, computed, watch } from 'vue';
import { loadCampaignSourceRules } from '../../firebaseCampaigns.js';
import { campaignVerdict, type CampaignSourceRules } from '../../utils/campaignSourceRules.js';
import { describeSourceChange, cleanPresetName } from '../../utils/sourcePresets.js';
import { useSourcePresets } from '../../composables/useSourcePresets.js';
import { confirmDialog, promptDialog } from '../../composables/useConfirmDialog.js';

const props = defineProps<{ campaignId: string; campaignName: string }>();

const sp = useSourcePresets();
const rules = ref<CampaignSourceRules | null>(null);
const ready = ref(false);
const status = ref('');
const error = ref('');

watch(() => props.campaignId, async (cid) => {
  rules.value = null; ready.value = false; status.value = ''; error.value = '';
  if (!cid) return;
  const [r] = await Promise.all([loadCampaignSourceRules(cid).catch(() => null), sp.ready().catch(() => undefined)]);
  if (cid !== props.campaignId) return;
  rules.value = r;
  ready.value = true;
}, { immediate: true });

const shown = computed(() => ready.value && !!rules.value?.excludedBooks.length);
const books = computed(() => sp.rows.value.filter(r => !r.isHomebrew));
const allowed = computed(() => {
  const r = rules.value;
  return r ? books.value.filter(b => campaignVerdict(r, { sourceBook: b.name }) !== 'book-off').length : 0;
});
const plan = computed(() => (rules.value ? sp.campaignPlan(rules.value) : null));
const matches = computed(() => !!plan.value && !plan.value.turnOn.length && !plan.value.turnOff.length);

async function match(): Promise<void> {
  const p = plan.value;
  if (!p || matches.value) return;
  error.value = '';
  const ok = await confirmDialog({
    title: 'Match this campaign’s books?',
    message: `Your own Sources choices change to match ${props.campaignName || 'this campaign'}. ${describeSourceChange(p)} Homebrew keeps your own choice. You can change any of them afterwards.`,
    confirmLabel: 'Match',
  });
  if (!ok) return;
  const summary = describeSourceChange(p, 'did');
  sp.apply(p, props.campaignName || 'this campaign', summary);
  status.value = summary;
}

function undo(): void {
  sp.undo();
  status.value = 'Your earlier sources are back.';
}

async function saveAsPreset(): Promise<void> {
  if (!rules.value) return;
  error.value = '';
  const name = await promptDialog({
    title: 'Save as a preset',
    message: 'A preset of your own with this campaign’s books (homebrew as you have it now). Apply it later from Sources.',
    confirmLabel: 'Save',
    input: { initial: cleanPresetName(props.campaignName), placeholder: 'Preset name' },
  });
  if (name == null) return;
  const e = sp.saveCampaign(name, rules.value);
  if (e) { error.value = e; return; }
  status.value = `Saved as the preset “${cleanPresetName(name)}”.`;
}
</script>

<template>
  <div v-if="shown" class="info-card csc" data-testid="campaign-sources-card">
    <div class="csc-label"><UiGlyph name="library" /> Campaign sources</div>
    <p class="csc-text">This campaign uses {{ allowed }} of {{ books.length }} books.</p>
    <p v-if="plan" class="csc-hint" data-testid="campaign-sources-diff">
      {{ matches ? 'Your own Sources choices match it.' : `To match it: ${describeSourceChange(plan)}` }}
    </p>
    <div class="csc-actions">
      <button type="button" class="csc-btn csc-btn--main" :disabled="!plan || matches" data-testid="campaign-sources-match" @click="match">
        <UiGlyph name="refresh-cw" /> Match my sources
      </button>
      <button type="button" class="csc-btn" data-testid="campaign-sources-save" @click="saveAsPreset">
        <UiGlyph name="save" /> Save as a preset
      </button>
    </div>
    <p v-if="error" class="csc-hint csc-hint--bad" role="alert">{{ error }}</p>
    <p v-else-if="status" class="csc-hint" role="status">
      {{ status }}
      <button v-if="sp.lastChange.value" type="button" class="csc-link" data-testid="campaign-sources-undo" @click="undo">
        <UiGlyph name="undo-2" /> Undo
      </button>
    </p>
  </div>
</template>

<style scoped>
.csc { display: flex; flex-direction: column; gap: 6px; min-width: 0; }
.csc-label { font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase; color: var(--text-muted); display: flex; align-items: center; gap: 4px; }
.csc-text { margin: 0; font-size: var(--text-sm); color: var(--text-primary); }
.csc-hint { margin: 0; font-size: var(--text-xs); color: var(--text-muted); overflow-wrap: anywhere; }
.csc-hint--bad { color: var(--accent-red); }
.csc-actions { display: flex; gap: 8px; flex-wrap: wrap; }
.csc-btn {
  display: inline-flex; align-items: center; gap: 4px; padding: 4px 10px; cursor: pointer;
  background: none; border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
  color: var(--text-secondary); font-size: var(--text-xs); font-family: inherit;
}
.csc-btn:hover:not(:disabled) { background: var(--bg-hover); color: var(--text-primary); }
.csc-btn--main { border-color: var(--accent-gold, #c9a227); color: var(--accent-gold, #c9a227); }
.csc-btn:disabled { opacity: 0.5; cursor: not-allowed; }
.csc-link { display: inline-flex; align-items: center; gap: 3px; background: none; border: none; padding: 0; color: var(--accent-blue); font-size: var(--text-xs); cursor: pointer; text-decoration: underline; }
@media (pointer: coarse) { .csc-btn { min-height: 40px; padding: 6px 14px; } }
</style>
