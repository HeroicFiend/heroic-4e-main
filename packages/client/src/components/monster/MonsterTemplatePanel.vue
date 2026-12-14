<script setup lang="ts">
/**
 * Apply a functional template to the current monster draft —
 * "select a goblin and make him a Bodyguard".
 */
import { ref, computed, watch } from 'vue';
import { useMonsterBuilderStore } from '../../stores/monsterBuilder.js';
import {
  applyFunctionalTemplate, meetsPrereq, useFunctionalTemplates, type FunctionalTemplate,
} from '../../data/monsterFunctionalTemplates.js';
import { siteContentNotice } from '../../data/siteContent.js';
import type { Monster } from '@heroic4e/shared';

const store = useMonsterBuilderStore();
const selectedId = ref('');
const justApplied = ref('');
const applyFailed = ref(false);

// 0.8.369: the templates are site content, loaded from the server; until they arrive (or if this site has none)
// the panel says so in one line and the rest of the builder works as before.
const { data: templateData, state: templatesState } = useFunctionalTemplates();
const templates = computed<FunctionalTemplate[]>(() => templateData.value ?? []);
const templatesNotice = computed(() => siteContentNotice(templatesState.value, 'Monster templates'));

// Deep link (?template= from a compendium entry): preselect the dropdown so
// the preview is already open — applying still takes an explicit click.
// Waits for the list, so a deep link opened before it loads still lands.
watch(templates, list => {
  if (store.pendingTemplateId && list.some(t => t.id === store.pendingTemplateId)) {
    selectedId.value = store.pendingTemplateId;
    store.pendingTemplateId = null;
  }
}, { immediate: true });

const selected = computed(() => templates.value.find(t => t.id === selectedId.value) ?? null);

/** Picker groups — untagged templates are the original DMG functional set. */
const groupedTemplates = computed(() => {
  const groups = new Map<string, FunctionalTemplate[]>();
  for (const t of templates.value) {
    const label = t.group ?? 'Functional Templates (DMG)';
    if (!groups.has(label)) groups.set(label, []);
    groups.get(label)!.push(t);
  }
  return [...groups.entries()];
});
const appliedTags = computed(() => {
  const names = new Set(templates.value.map(t => t.name));
  return (store.monster.tags ?? []).filter(t => names.has(t));
});
const alreadyApplied = computed(() =>
  !!selected.value && appliedTags.value.includes(selected.value.name),
);

/** Everything the selected template WILL do, computed by applying it to a
 *  throwaway clone and diffing — users had to apply blind to find out what
 *  a template even was. Always exact: it runs the same code as
 *  the real apply. */
const preview = computed(() => {
  const t = selected.value;
  if (!t || alreadyApplied.value) return null;
  let clone: Monster;
  try {
    clone = JSON.parse(JSON.stringify(store.monster)) as Monster;
  } catch { return null; }
  const beforeRole = clone.groupRole;
  const beforePowerIds = new Set(clone.powers.map(p => p.id));
  const beforeTraitIds = new Set((clone.traits ?? []).map(tr => tr.id));
  const beforeImm = new Set(clone.immunities);
  const beforeRes = new Set(clone.resistances.map(r => `${r.type}`));
  const beforeSenses = new Set(clone.senses);
  try {
    applyFunctionalTemplate(clone, t, {
      hp: store.effectiveHP,
      ac: store.effectiveAC,
      fortitude: store.effectiveFort,
      reflex: store.effectiveRef,
      will: store.effectiveWill,
    }, templates.value);
  } catch { return null; }
  const defParts = (['ac', 'fortitude', 'reflex', 'will'] as const)
    .filter(k => t.defenses[k])
    .map(k => `${k === 'ac' ? 'AC' : k === 'fortitude' ? 'Fort' : k === 'reflex' ? 'Ref' : 'Will'} +${t.defenses[k]}`);
  return {
    roleBefore: beforeRole,
    roleAfter: clone.groupRole,
    hp: clone.hp,
    hpDelta: clone.hp - store.effectiveHP,
    defenses: defParts,
    keyword: t.keyword ?? null,
    immunities: clone.immunities.filter(i => !beforeImm.has(i)),
    resistances: clone.resistances.filter(r => !beforeRes.has(r.type)).map(r => `${r.type} ${r.value}`),
    senses: clone.senses.filter(s => !beforeSenses.has(s)),
    powers: clone.powers.filter(p => !beforePowerIds.has(p.id)),
    traits: (clone.traits ?? []).filter(tr => !beforeTraitIds.has(tr.id)),
  };
});

function usageLabel(p: { usage: string; rechargeValue?: number }): string {
  if (p.usage === 'recharge') return `Recharge ${p.rechargeValue ?? 5}+`;
  return p.usage.replace(/\b\w/g, c => c.toUpperCase());
}

function powerLines(p: Record<string, any>): string[] {
  const out: string[] = [];
  if (p.triggerCondition) out.push(`Trigger: ${p.triggerCondition}`);
  const rt = [p.range, p.targets].filter(Boolean).join(' · ');
  if (rt) out.push(rt);
  if (p.defense) out.push(`Attack vs. ${p.defense}${p.hitDamage ? ` — Hit: ${p.hitDamage}` : ''}`);
  else if (p.hitDamage) out.push(`Hit: ${p.hitDamage}`);
  if (p.hitEffect) out.push(p.hitEffect);
  if (p.effect) out.push(`Effect: ${p.effect}`);
  if (p.auraEffect) out.push(`Aura ${p.auraRange ?? 1}: ${p.auraEffect}`);
  return out;
}

function apply(): void {
  if (!selected.value || alreadyApplied.value) return;
  // Content is checked when it loads, so this does not throw; if it ever does, say so instead of breaking the page.
  try {
    applyFunctionalTemplate(store.monster as Monster, selected.value, {
      hp: store.effectiveHP,
      ac: store.effectiveAC,
      fortitude: store.effectiveFort,
      reflex: store.effectiveRef,
      will: store.effectiveWill,
    }, templates.value);
  } catch (e) {
    console.warn('Template could not be applied:', (e as Error).message);
    applyFailed.value = true;
    setTimeout(() => { applyFailed.value = false; }, 4000);
    return;
  }
  justApplied.value = selected.value.name;
  setTimeout(() => { justApplied.value = ''; }, 2500);
}
</script>

<template>
  <div class="template-panel">
    <div class="tp-title">Apply Template</div>
    <p class="tp-hint">Promote this monster with a classic template — makes it elite and grants signature powers. Everything stays editable.</p>

    <p v-if="templatesNotice" class="tp-notice" data-testid="templates-notice">{{ templatesNotice }}</p>
    <select v-else v-model="selectedId" class="tp-select">
      <option value="" disabled>Choose a template…</option>
      <optgroup v-for="[label, list] in groupedTemplates" :key="label" :label="label">
        <option v-for="t in list" :key="t.id" :value="t.id">{{ t.name }}</option>
      </optgroup>
    </select>

    <p v-if="selected" class="tp-summary">{{ selected.summary }}</p>
    <p v-if="selected" class="tp-meta">{{ selected.roleLine }} · Prereq: {{ selected.prerequisite }}</p>
    <p v-if="selected && !meetsPrereq(selected, store.monster as Monster)" class="tp-warn">
      <UiGlyph name="triangle-alert" /> This monster doesn't meet the prerequisite — applying anyway is the DM's call.
    </p>

    <!-- Full what-you-get preview BEFORE applying -->
    <div v-if="preview" class="tp-preview">
      <div class="tp-prev-row">
        <span class="tp-prev-role">{{ preview.roleBefore }} → <b>{{ preview.roleAfter }}</b></span>
        <span>HP {{ preview.hp }} <span class="tp-prev-delta">({{ preview.hpDelta >= 0 ? '+' : '' }}{{ preview.hpDelta }})</span></span>
      </div>
      <div v-if="preview.defenses.length || preview.keyword || preview.senses.length" class="tp-prev-line">
        <template v-if="preview.defenses.length">{{ preview.defenses.join(' · ') }}</template>
        <template v-if="preview.keyword"> · gains the <b>{{ preview.keyword }}</b> keyword</template>
        <template v-if="preview.senses.length"> · {{ preview.senses.join(', ') }}</template>
      </div>
      <div v-if="preview.immunities.length || preview.resistances.length" class="tp-prev-line">
        <template v-if="preview.immunities.length">Immune {{ preview.immunities.join(', ') }}</template>
        <template v-if="preview.immunities.length && preview.resistances.length"> · </template>
        <template v-if="preview.resistances.length">Resist {{ preview.resistances.join(', ') }}</template>
      </div>
      <div v-for="tr in preview.traits" :key="tr.id" class="tp-prev-power">
        <div class="tp-prev-power-head"><b>{{ tr.name }}</b><span class="tp-prev-usage">Trait</span></div>
        <div class="tp-prev-power-line">{{ tr.description }}</div>
      </div>
      <div v-for="p in preview.powers" :key="p.id" class="tp-prev-power">
        <div class="tp-prev-power-head">
          <b>{{ p.name }}</b>
          <span class="tp-prev-usage">{{ usageLabel(p) }} · {{ p.actionType }}</span>
        </div>
        <div v-for="(line, i) in powerLines(p)" :key="i" class="tp-prev-power-line">{{ line }}</div>
      </div>
    </div>

    <button
      class="tp-apply"
      :disabled="!selected || alreadyApplied"
      @click="apply"
    >
      {{ alreadyApplied ? 'Already applied'
        : preview && preview.roleAfter !== preview.roleBefore ? `Apply — becomes ${preview.roleAfter[0].toUpperCase()}${preview.roleAfter.slice(1)}`
        : 'Apply to Monster' }}
    </button>
    <p class="tp-stack-hint">Templates stack: the first makes a standard monster Elite, a second makes it Solo (DMG "Multiple Templates" — double HP, +5 saving throws).</p>

    <div v-if="applyFailed" class="tp-warn">This template could not be applied. Check the monster before saving.</div>
    <div v-if="justApplied" class="tp-status">✓ {{ justApplied }} applied — review the granted powers</div>

    <div v-if="appliedTags.length" class="tp-badges">
      <span v-for="tag in appliedTags" :key="tag" class="tp-badge">{{ tag }}</span>
    </div>
    <!-- Templates stack by the book — say so, or nobody tries -->
    <p v-if="appliedTags.length === 1" class="tp-stack-hint">
      Templates stack: applying a second one promotes this elite to a solo
      (DMG p.174), with the DMG2 stacking rules for HP and defenses handled.
    </p>
  </div>
</template>

<style scoped>
.template-panel {
  padding: 10px 12px;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.tp-title {
  font-size: var(--text-2xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.05em;
  color: var(--text-muted, #666);
}
.tp-notice { margin: 0; font-size: var(--text-2xs); color: var(--text-secondary, #aaa); }
.tp-hint {
  margin: 0;
  font-size: var(--text-2xs);
  line-height: 1.45;
  color: var(--text-muted, #777);
}
.tp-select {
  width: 100%;
  padding: 5px 8px;
  border: 1px solid var(--border-color, #2a2d35);
  border-radius: var(--border-radius);
  background: var(--bg-surface, #191c22);
  color: var(--text-primary, #e8e8e8);
  font-size: var(--text-xs);
}
.tp-summary {
  margin: 0;
  font-size: var(--text-2xs);
  font-style: italic;
  color: var(--text-secondary, #aaa);
  line-height: 1.4;
}
.tp-meta {
  margin: 0;
  font-size: var(--text-2xs);
  color: var(--text-muted, #777);
}

.tp-preview {
  border: 1px solid var(--border-color, #2a2d35);
  border-left: 3px solid var(--accent-gold, #c4a35a);
  border-radius: var(--border-radius);
  padding: 8px 10px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  max-height: 320px;
  overflow-y: auto;
}
.tp-prev-row {
  display: flex;
  justify-content: space-between;
  font-size: var(--text-2xs);
  color: var(--text-primary, #e8e8e8);
}
.tp-prev-role { text-transform: capitalize; }
.tp-prev-delta { color: var(--accent-green, #6a5); }
.tp-prev-line {
  font-size: var(--text-2xs);
  color: var(--text-secondary, #aaa);
  line-height: 1.4;
}
.tp-prev-power {
  border-top: 1px solid var(--border-subtle, #23262d);
  padding-top: 6px;
}
.tp-prev-power-head {
  display: flex;
  justify-content: space-between;
  gap: 8px;
  font-size: var(--text-2xs);
  color: var(--text-primary, #e8e8e8);
}
.tp-prev-usage {
  font-size: var(--text-3xs);
  color: var(--text-muted, #777);
  white-space: nowrap;
}
.tp-prev-power-line {
  font-size: var(--text-2xs);
  color: var(--text-secondary, #aaa);
  line-height: 1.45;
}
.tp-stack-hint {
  margin: 0;
  font-size: var(--text-3xs);
  color: var(--text-muted, #777);
  line-height: 1.4;
}
.tp-warn {
  margin: 0;
  font-size: var(--text-2xs);
  color: var(--accent-amber);
  line-height: 1.4;
}
.tp-apply {
  padding: 6px 10px;
  border: 1px solid var(--accent, #7b5ea7);
  border-radius: var(--border-radius);
  background: color-mix(in srgb, var(--accent, #7b5ea7) 18%, transparent);
  color: var(--accent-light, #9e7fcb);
  font-size: var(--text-xs);
  font-weight: 600;
  cursor: pointer;
}
.tp-apply:hover:not(:disabled) { background: color-mix(in srgb, var(--accent, #7b5ea7) 30%, transparent); }
.tp-apply:disabled { opacity: 0.45; cursor: default; }
.tp-status { font-size: var(--text-2xs); color: var(--accent-green); }
.tp-badges { display: flex; flex-wrap: wrap; gap: 4px; }
.tp-stack-hint { margin: 4px 0 0; font-size: var(--text-2xs); color: var(--text-muted, #888); line-height: 1.4; }
.tp-badge {
  font-size: var(--text-3xs);
  font-weight: 600;
  padding: 2px 8px;
  border-radius: var(--border-radius-md);
  border: 1px solid var(--accent, #7b5ea7);
  color: var(--accent-light, #9e7fcb);
}
</style>
