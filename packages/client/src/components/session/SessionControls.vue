<script setup lang="ts">
/**
 * Session controls panel — HP, surges, action points, conditions, death saves.
 * Sits at the top of session mode view.
 */
import { ref, computed } from 'vue';
import { useLiveState } from '../../composables/useLiveState.js';
import { useTableTokenConditions } from '../../composables/useTableTokenConditions.js';
import { tableConditionLines } from '../../utils/tableTokenConditions.js';
import { CONDITIONS, CONDITION_BY_ID } from '../../data/conditions.js';
import ShortRestModal from './ShortRestModal.vue';
import ExtendedRestModal from './ExtendedRestModal.vue';
import { deathSaveLine, healCheckStabilizes } from '@heroic4e/shared/rules/deathSaves.js';

/** Ids of encounter-recharge powers (from the sheet page's hydrated power
 *  groups) — forwarded to the Short Rest modal so it can reset used ones. */
const props = defineProps<{ encounterPowerIds?: string[] }>();

const live = useLiveState();
const showShortRest = ref(false);
const showExtendedRest = ref(false);
const showConditionPicker = ref(false);
// Tap a condition name to show its rules text inline (touch-friendly)
const expandedCondition = ref<string | null>(null);
const hpInput = ref('');
const tempHpInput = ref('');
const ongoingAmount = ref(5);
const ongoingType = ref('fire');

const state = computed(() => live.liveState.value);

// 0.8.363 (lane V1; 6xzbnASO): what the character's token carries at the table — a custom effect, or a
// condition with numbers — listed with its duration in words (utils/tableTokenConditions.ts). Removed at the table.
const tableTokens = useTableTokenConditions(computed(() => live.activeCharId.value));
const tableConditions = computed(() => tableConditionLines(tableTokens.tokens.value, state.value?.conditions ?? []));

// ── Save-ends tracking ──────────────────────────────────────
const saveResults = ref<Record<string, { roll: number; saved: boolean }>>({});

function isSaveEnds(conditionId: string): boolean {
  return (state.value?.saveEnds ?? []).includes(conditionId);
}

async function doRollSave(conditionId: string): Promise<void> {
  const result = await live.rollSave(conditionId);
  saveResults.value = { ...saveResults.value, [conditionId]: result };
  // Flash the result, then clear (on success the chip is already gone)
  setTimeout(() => {
    const { [conditionId]: _, ...rest } = saveResults.value;
    saveResults.value = rest;
  }, 5000);
}

// ── Death saves (0.8.351, B-RULES2) ─────────────────────────
const healCheckInput = ref<number | '' | null>(null);
const deathSaveMessage = ref('');
let deathMsgTimer: ReturnType<typeof setTimeout> | null = null;
function flashDeathMessage(text: string): void {
  deathSaveMessage.value = text;
  if (deathMsgTimer) clearTimeout(deathMsgTimer);
  deathMsgTimer = setTimeout(() => { deathSaveMessage.value = ''; }, 8000);
}

async function doDeathSave(): Promise<void> {
  const roll = 1 + Math.floor(Math.random() * 20);
  const { judgement, surgeSpent } = await live.rollDeathSave(roll);
  flashDeathMessage(judgement ? deathSaveLine('', judgement, { surgeSpent }).replace(/^The character death save/, 'Death save') : '');
}

async function doStabilize(): Promise<void> {
  const total = Number(healCheckInput.value);
  if (!Number.isFinite(total)) return;
  if (!healCheckStabilizes(total)) {
    flashDeathMessage(`Heal check ${total} is under DC 15 — not stabilized; death saves go on.`);
    return;
  }
  const ok = await live.stabilize(total);
  flashDeathMessage(ok ? `Heal check ${total} vs DC 15 — stabilized.` : 'Not dying, so there is nothing to stabilize.');
  healCheckInput.value = null;
}

function hpBgStyle() {
  const pct = live.hpPercent.value;
  return `background: linear-gradient(to right, ${live.hpColor.value} ${pct}%, var(--bg-secondary) ${pct}%)`;
}

async function applyDamage() {
  const v = parseInt(hpInput.value);
  if (isNaN(v)) return;
  await live.applyDamage(Math.abs(v));
  hpInput.value = '';
}

async function applyHeal() {
  const v = parseInt(hpInput.value);
  if (isNaN(v)) return;
  await live.applyHealing(Math.abs(v));
  hpInput.value = '';
}

async function applyTempHp() {
  const v = parseInt(tempHpInput.value);
  if (isNaN(v)) return;
  await live.setTempHp(v);
  tempHpInput.value = '';
}

// ── Two-tap confirm for surge spends ────────────────────────
// One accidental tap used to burn a surge with no undo. First tap arms the
// button ("tap again"), second tap fires; auto-disarms after a moment.
const armedAction = ref<string | null>(null);
let disarmTimer: ReturnType<typeof setTimeout> | null = null;

function confirmTap(key: string, fn: () => void | Promise<void>): void {
  if (armedAction.value === key) {
    armedAction.value = null;
    if (disarmTimer) clearTimeout(disarmTimer);
    void fn();
  } else {
    armedAction.value = key;
    if (disarmTimer) clearTimeout(disarmTimer);
    disarmTimer = setTimeout(() => { armedAction.value = null; }, 2500);
  }
}

async function secondWind() {
  // Second Wind: spend a surge + regain surge value + +2 to all defenses until next turn
  await live.spendHealingSurge(0);
  // Note: defense bonus is handled narratively — tracked as a condition reminder
  await live.addCondition('second-wind-defense');
}

// ── Action point tap-to-edit override ───────────────────────
const editingAp = ref(false);
const apInput = ref('');

function startApEdit() {
  apInput.value = String(state.value?.actionPoints ?? 0);
  editingAp.value = true;
}

async function commitApEdit() {
  editingAp.value = false;
  const v = parseInt(apInput.value);
  if (isNaN(v)) return;
  await live.setActionPoints(v);
}

// ── Milestone flash reminder ────────────────────────────────
const milestoneFlash = ref(false);

async function milestoneReached() {
  await live.addMilestone();
  milestoneFlash.value = true;
  setTimeout(() => { milestoneFlash.value = false; }, 4000);
}

function activeConditionName(id: string): string {
  return CONDITION_BY_ID.get(id)?.name ?? id;
}

const availableConditions = computed(() => {
  const active = new Set(state.value?.conditions ?? []);
  return CONDITIONS.filter(c => !active.has(c.id));
});

const ONGOING_TYPES = ['fire', 'cold', 'acid', 'lightning', 'poison', 'necrotic', 'psychic', 'radiant', 'untyped'];

// ── Turn engine ─────────────────────────────────────────────
type ActionKind = 'standard' | 'move' | 'minor' | 'immediate';
const ACTION_CHIPS: Array<{ kind: ActionKind; label: string }> = [
  { kind: 'standard', label: 'Std' },
  { kind: 'move', label: 'Move' },
  { kind: 'minor', label: 'Minor' },
  { kind: 'immediate', label: 'Imm' },
];

const turn = computed(() => state.value?.turnState ?? null);

/** Dazed/stunned action hints — reminders only, chips stay interactive. */
const actionHint = computed(() => {
  const c = state.value?.conditions ?? [];
  if (c.includes('stunned')) return 'stunned: no actions';
  if (c.includes('dazed')) return 'dazed: one action total';
  return null;
});

function toggleActionChip(kind: ActionKind) {
  if (!turn.value) return;
  if (turn.value.actions[kind]) void live.useAction(kind);
  else void live.restoreAction(kind);
}

// Start-of-turn prompt panel: built from state BEFORE the reducer applies,
// so the player sees (and individually confirms) each automatic step.
const turnPrompt = ref<null | {
  kind: 'start' | 'end';
  ongoing: Array<{ amount: number; type: string; applied: boolean }>;
  regen: { amount: number; applied: boolean } | null;
  expired: string[];
  saves: string[];
}>(null);

function durationsOf(tag: string): string[] {
  const d = state.value?.conditionDurations ?? {};
  return (state.value?.conditions ?? []).filter(c => d[c] === tag);
}

async function doStartTurn() {
  if (!state.value) return;
  const s = state.value;
  const regenActive = !!s.regeneration && s.regeneration.amount > 0 && s.currentHp > 0
    && (!s.regeneration.whileBloodiedOnly || s.currentHp <= Math.floor(s.maxHp / 2));
  turnPrompt.value = {
    kind: 'start',
    ongoing: s.ongoingDamage.map(od => ({ ...od, applied: false })),
    regen: regenActive ? { amount: s.regeneration!.amount, applied: false } : null,
    expired: [
      ...durationsOf('startOfMyNextTurn').map(activeConditionName),
      ...customFxLabelsOf('startOfMyNextTurn'),
    ],
    saves: [],
  };
  await live.startTurn();
}

async function doEndTurn() {
  if (!state.value) return;
  turnPrompt.value = {
    kind: 'end',
    ongoing: [],
    regen: null,
    expired: [
      ...durationsOf('endOfMyNextTurn').map(activeConditionName),
      ...customFxLabelsOf('endOfMyNextTurn'),
    ],
    saves: [...(state.value.saveEnds ?? [])].filter(c => state.value!.conditions.includes(c)),
  };
  // The reducer (expiry + round advance) runs when the player finishes the
  // panel — save rolls happen first.
  if (turnPrompt.value.saves.length === 0) await finishEndTurn();
}

async function finishEndTurn() {
  await live.endTurn();
  if (turnPrompt.value?.kind === 'end' && turnPrompt.value.expired.length === 0) turnPrompt.value = null;
}

async function applyOngoing(i: number) {
  const p = turnPrompt.value;
  if (!p || p.ongoing[i].applied) return;
  await live.applyDamage(p.ongoing[i].amount);
  p.ongoing[i].applied = true;
}

async function applyRegen() {
  const p = turnPrompt.value;
  if (!p?.regen || p.regen.applied) return;
  await live.applyHealing(p.regen.amount);
  p.regen.applied = true;
}

// ── Condition durations (pop-out row) ───────────────────────
const DURATION_OPTIONS: Array<{ tag: 'startOfMyNextTurn' | 'endOfMyNextTurn' | 'encounter'; label: string }> = [
  { tag: 'startOfMyNextTurn', label: 'till my turn starts' },
  { tag: 'endOfMyNextTurn', label: 'till my turn ends' },
  { tag: 'encounter', label: 'this encounter' },
];

function durationOf(conditionId: string): string | null {
  return state.value?.conditionDurations?.[conditionId] ?? null;
}

function setDuration(conditionId: string, tag: 'startOfMyNextTurn' | 'endOfMyNextTurn' | 'encounter') {
  void live.setConditionDuration(conditionId, durationOf(conditionId) === tag ? null : tag);
}

// ── Custom timed effects (turn engine v2) ──────────────────
// Free-text table effects ("+2 from bard song") with the same turn-relative
// expiry the condition tags use, or manual removal. Expiry runs inside the
// existing startTurn/endTurn/endEncounter reducers.
const customEffects = computed(() => state.value?.customEffects ?? []);
const showEffectForm = ref(false);
const newFxLabel = ref('');
const newFxDuration = ref<'startOfMyNextTurn' | 'endOfMyNextTurn' | 'encounter' | 'manual'>('encounter');
const FX_DURATION_OPTIONS: Array<{ tag: typeof newFxDuration.value; label: string }> = [
  { tag: 'startOfMyNextTurn', label: 'till my turn starts' },
  { tag: 'endOfMyNextTurn', label: 'till my turn ends' },
  { tag: 'encounter', label: 'this encounter' },
  { tag: 'manual', label: 'until removed' },
];
const FX_DURATION_SHORT: Record<string, string> = {
  startOfMyNextTurn: '→ turn start', endOfMyNextTurn: '→ turn end',
  encounter: '→ encounter', manual: '',
};

async function addEffect() {
  if (!newFxLabel.value.trim()) return;
  await live.addCustomEffect(newFxLabel.value, newFxDuration.value);
  newFxLabel.value = '';
  showEffectForm.value = false;
}

/** Custom-effect labels expiring on a boundary — joins the prompt panels. */
function customFxLabelsOf(tag: 'startOfMyNextTurn' | 'endOfMyNextTurn'): string[] {
  return (state.value?.customEffects ?? []).filter(e => e.duration === tag).map(e => e.label);
}

// ── Regeneration entry ──────────────────────────────────────
const regenAmount = ref(0);
const regenBloodiedOnly = ref(false);

async function saveRegen() {
  if (regenAmount.value > 0) {
    await live.setRegeneration({ amount: regenAmount.value, whileBloodiedOnly: regenBloodiedOnly.value });
  } else {
    await live.setRegeneration(null);
  }
}

// ── Temp resistances / vulnerabilities ──────────────────────
const RESIST_TYPES = ['all', 'fire', 'cold', 'acid', 'lightning', 'thunder', 'poison', 'necrotic', 'psychic', 'radiant', 'force'];
const resistAmount = ref(5);
const resistType = ref('all');
const resistKind = ref<'resist' | 'vulnerable'>('resist');

async function addResist() {
  if (!resistAmount.value || resistAmount.value <= 0) return;
  await live.addTempResistance(resistType.value, resistAmount.value, resistKind.value);
}

// ── Disease tracking (DMG p.49: the disease track) ──────────
// Stage persists through rests; the extended-rest modal prompts the
// Endurance check. Add from the compendium (stages parsed from the entry)
// or free text for homebrew afflictions.
const diseases = computed(() => state.value?.diseases ?? []);
const showDiseaseForm = ref(false);
const expandedDisease = ref<string | null>(null);
const diseaseQuery = ref('');
const diseaseResults = ref<Array<{ id: string; name: string; level: number | null }>>([]);
const diseaseAdding = ref(false);
const manualDiseaseName = ref('');
const manualDiseaseMax = ref(3);
let diseaseSearchTimer: ReturnType<typeof setTimeout> | null = null;

function onDiseaseQuery(): void {
  if (diseaseSearchTimer) clearTimeout(diseaseSearchTimer);
  diseaseSearchTimer = setTimeout(() => void searchDiseases(), 250);
}

async function searchDiseases(): Promise<void> {
  const q = diseaseQuery.value.trim();
  if (q.length < 2) { diseaseResults.value = []; return; }
  try {
    const API_BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
    const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(q)}&category=disease`);
    if (!res.ok) return;
    const data = await res.json();
    diseaseResults.value = (data.items ?? [])
      .map((i: { entry: { id: string; name: string; level: number | null; category: string } }) => i.entry)
      .filter((e: { category: string }) => e.category === 'disease')
      .slice(0, 8)
      .map((e: { id: string; name: string; level: number | null }) => ({ id: e.id, name: e.name, level: e.level }));
  } catch { /* network hiccough — keep prior results */ }
}

/** Pull "Stage N: …" lines and the "Check: …" block out of a compendium
 *  disease entry's HTML description. */
function parseDiseaseDescription(html: string): { stageText: string[]; checkText?: string; maxStage: number } {
  const text = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|h1|h2|div)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
  const stages: Record<number, string> = {};
  let maxStage = 1;
  for (const m of text.matchAll(/Stage (\d+)\s*:\s*([^\n]+)/g)) {
    const n = parseInt(m[1]);
    stages[n] = m[2].trim();
    if (n > maxStage) maxStage = n;
  }
  const checkMatch = /Check\s*:\s*([\s\S]*?)(?:\n\s*\n|$)/.exec(text);
  const checkText = checkMatch ? checkMatch[1].replace(/\s+/g, ' ').trim().slice(0, 300) : undefined;
  const stageText: string[] = [];
  for (let i = 0; i <= maxStage; i++) stageText.push(stages[i] ?? '');
  return { stageText, checkText, maxStage };
}

async function addDiseaseFromCompendium(r: { id: string; name: string; level: number | null }): Promise<void> {
  if (diseaseAdding.value) return;
  diseaseAdding.value = true;
  try {
    const API_BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
    const res = await fetch(`${API_BASE}/api/entries/${r.id}`);
    const detail = res.ok ? await res.json() : null;
    const desc: string = detail?.entry?.description ?? '';
    const parsed = desc ? parseDiseaseDescription(desc) : { stageText: [], checkText: undefined, maxStage: 3 };
    await live.addDisease({
      name: r.name,
      stage: 1,
      maxStage: parsed.maxStage,
      ...(r.level != null ? { level: r.level } : {}),
      entryId: r.id,
      ...(parsed.stageText.some(t => t) ? { stageText: parsed.stageText } : {}),
      ...(parsed.checkText ? { checkText: parsed.checkText } : {}),
    });
    showDiseaseForm.value = false;
    diseaseQuery.value = '';
    diseaseResults.value = [];
  } finally {
    diseaseAdding.value = false;
  }
}

async function addManualDisease(): Promise<void> {
  if (!manualDiseaseName.value.trim()) return;
  await live.addDisease({
    name: manualDiseaseName.value,
    stage: 1,
    maxStage: Math.max(1, manualDiseaseMax.value || 3),
  });
  manualDiseaseName.value = '';
  showDiseaseForm.value = false;
}
</script>

<template>
  <div v-if="state" class="sc">
    <!-- Turn engine -->
    <div class="sc-turn-section">
      <button v-if="!turn" class="sc-btn sc-btn--encounter" @click="live.startEncounter()">
        <UiGlyph name="swords" /> Start Encounter
      </button>
      <template v-else>
        <div class="sc-turn-bar">
          <span class="sc-round">Round {{ turn.round }}</span>
          <div class="sc-action-chips">
            <button
              v-for="c in ACTION_CHIPS" :key="c.kind"
              class="sc-action-chip"
              :class="{ spent: !turn.actions[c.kind] }"
              :title="turn.actions[c.kind] ? `${c.label} action available — tap to spend` : `${c.label} action spent — tap to restore`"
              @click="toggleActionChip(c.kind)"
            >{{ c.label }}</button>
          </div>
        </div>
        <div v-if="actionHint" class="sc-action-hint">{{ actionHint }}</div>
        <div class="sc-turn-buttons">
          <button class="sc-btn sc-btn--turn-start" @click="doStartTurn"><UiGlyph name="play" /> Start Turn</button>
          <button class="sc-btn sc-btn--turn-end" @click="doEndTurn"><UiGlyph name="square" /> End Turn</button>
          <button class="sc-btn sc-btn--rest" @click="live.endEncounter()">End Encounter</button>
        </div>
      </template>

      <!-- Turn prompt panel -->
      <div v-if="turnPrompt" class="sc-turn-prompt">
        <div class="sc-turn-prompt-title">
          {{ turnPrompt.kind === 'start' ? 'Start of turn' : 'End of turn' }}
          <button class="sc-cond-x" aria-label="Dismiss" @click="turnPrompt = null">×</button>
        </div>
        <div v-for="(od, i) in turnPrompt.ongoing" :key="'og' + i" class="sc-turn-prompt-row">
          <span>Ongoing {{ od.amount }} {{ od.type }}</span>
          <button class="sc-btn sc-btn--damage" :disabled="od.applied" @click="applyOngoing(i)">
            {{ od.applied ? 'Taken' : `Take ${od.amount}` }}
          </button>
        </div>
        <div v-if="turnPrompt.regen" class="sc-turn-prompt-row">
          <span>Regeneration {{ turnPrompt.regen.amount }}</span>
          <button class="sc-btn sc-btn--heal" :disabled="turnPrompt.regen.applied" @click="applyRegen">
            {{ turnPrompt.regen.applied ? 'Healed' : `Heal +${turnPrompt.regen.amount}` }}
          </button>
        </div>
        <div v-for="(name, i) in turnPrompt.expired" :key="'ex' + i" class="sc-turn-prompt-row sc-turn-prompt-row--info">
          <span>{{ name }} ended</span>
        </div>
        <template v-if="turnPrompt.kind === 'end'">
          <div v-for="cId in turnPrompt.saves.filter(c => (state?.conditions ?? []).includes(c))" :key="'sv' + cId" class="sc-turn-prompt-row">
            <span>{{ activeConditionName(cId) }} (save ends)</span>
            <button class="sc-btn sc-btn--save-roll" @click="doRollSave(cId)"><UiGlyph name="dices" /> Roll save</button>
          </div>
          <button v-if="turnPrompt.saves.length > 0" class="sc-btn sc-btn--turn-end sc-turn-finish" @click="finishEndTurn(); turnPrompt = null">
            Finish turn
          </button>
        </template>
      </div>
    </div>

    <!-- HP Bar -->
    <div class="sc-hp-section">
      <div class="sc-hp-bar-wrap">
        <div class="sc-hp-bar" :style="hpBgStyle()"></div>
        <div class="sc-hp-text">
          <span class="sc-hp-current">{{ state.currentHp }}</span>
          <span class="sc-hp-sep"> / </span>
          <span class="sc-hp-max">{{ state.maxHp }}</span>
          <span v-if="state.tempHp > 0" class="sc-temp-hp"> +{{ state.tempHp }} temp</span>
        </div>
      </div>

      <!-- HP Controls -->
      <div class="sc-hp-controls">
        <input
          v-model="hpInput"
          type="number"
          min="0"
          placeholder="Amount"
          class="sc-hp-input"
          @keydown.enter="applyDamage"
        />
        <button class="sc-btn sc-btn--damage" @click="applyDamage" title="Deal damage">Dmg</button>
        <button class="sc-btn sc-btn--heal" @click="applyHeal" title="Heal HP">Heal</button>
      </div>

      <!-- Temp HP -->
      <div class="sc-temp-row">
        <input
          v-model="tempHpInput"
          type="number"
          min="0"
          placeholder="Temp HP"
          class="sc-hp-input sc-hp-input--small"
        />
        <button class="sc-btn sc-btn--temp" @click="applyTempHp" title="Set temp HP">Set Temp</button>
      </div>
    </div>

    <!-- Surges & AP -->
    <div class="sc-resources">
      <div class="sc-resource">
        <span class="sc-res-label">Surges</span>
        <div class="sc-res-stepper">
          <button class="sc-step-btn" title="Mark a surge spent (no healing)" :disabled="live.surgesRemaining.value <= 0" @click="live.adjustSurgesUsed(1)">−</button>
          <span class="sc-res-value">{{ state.maxSurges - state.surgesUsed }} / {{ state.maxSurges }}</span>
          <button class="sc-step-btn" title="Undo a spent surge" :disabled="state.surgesUsed <= 0" @click="live.adjustSurgesUsed(-1)">+</button>
        </div>
        <span class="sc-res-sub">value {{ live.surgeValue.value }}</span>
      </div>
      <div class="sc-resource">
        <span class="sc-res-label">Action Points</span>
        <input
          v-if="editingAp"
          v-model="apInput"
          type="number" min="0"
          class="sc-ap-input"
          @keydown.enter="commitApEdit"
          @blur="commitApEdit"
        />
        <button v-else class="sc-res-value sc-res-value--tap" title="Tap to edit" @click="startApEdit">{{ state.actionPoints }}</button>
        <span class="sc-res-sub">standard action · 1/encounter</span>
      </div>
      <div class="sc-resource">
        <span class="sc-res-label">Milestones</span>
        <div class="sc-res-stepper">
          <button class="sc-step-btn" title="Undo milestone (removes its AP)" :disabled="state.milestones <= 0" @click="live.removeMilestone()">−</button>
          <span class="sc-res-value">{{ state.milestones }}</span>
          <button class="sc-step-btn" title="Milestone reached (grants +1 AP)" @click="milestoneReached">+</button>
        </div>
        <span class="sc-res-sub">every 2 encounters · +1 AP</span>
      </div>
    </div>
    <div v-if="milestoneFlash" class="sc-milestone-flash">Milestone! +1 action point.</div>

    <!-- Quick actions -->
    <div class="sc-actions">
      <button
        class="sc-btn sc-btn--surge"
        :class="{ 'sc-btn--armed': armedAction === 'surge-heal' }"
        :disabled="live.surgesRemaining.value <= 0"
        @click="confirmTap('surge-heal', () => live.spendHealingSurge())"
      >
        {{ armedAction === 'surge-heal' ? 'Tap again to confirm' : `Healing Surge (+${live.surgeValue.value})` }}
      </button>
      <button
        class="sc-btn sc-btn--surge-burn"
        :class="{ 'sc-btn--armed': armedAction === 'surge-burn' }"
        :disabled="live.surgesRemaining.value <= 0"
        title="Spend a surge with no healing (powers that cost a surge)"
        @click="confirmTap('surge-burn', () => live.spendSurgeWithoutHealing())"
      >
        {{ armedAction === 'surge-burn' ? 'Tap again to confirm' : 'Spend Surge (no heal)' }}
      </button>
      <button
        class="sc-btn sc-btn--second-wind"
        :class="{ 'sc-btn--armed': armedAction === 'second-wind' }"
        :disabled="live.surgesRemaining.value <= 0"
        @click="confirmTap('second-wind', secondWind)"
      >
        {{ armedAction === 'second-wind' ? 'Tap again to confirm' : 'Second Wind' }}
      </button>
      <button class="sc-btn sc-btn--ap" @click="live.spendActionPoint()" :disabled="state.actionPoints <= 0">
        Action Point
      </button>
    </div>

    <!-- Rests -->
    <div class="sc-rests">
      <button class="sc-btn sc-btn--rest" @click="showShortRest = true">Short Rest</button>
      <button class="sc-btn sc-btn--rest-ext" @click="showExtendedRest = true">Extended Rest</button>
    </div>

    <!-- Conditions -->
    <div class="sc-conditions-section">
      <div class="sc-section-header">
        <span class="sc-section-title">Conditions</span>
        <button class="sc-add-btn" @click="showConditionPicker = !showConditionPicker">+ Add</button>
      </div>

      <div v-if="state.conditions.length === 0 && tableConditions.length === 0" class="sc-empty">No active conditions</div>
      <div v-if="tableConditions.length > 0" class="sc-condition-chips" data-testid="sheet-table-conditions">
        <span
          v-for="c in tableConditions" :key="c.key"
          class="sc-condition-chip sc-table-chip"
          :title="c.note ? `${c.line}. ${c.note}. Removed at the table.` : `${c.line}. Removed at the table.`"
          data-testid="sheet-table-condition"
        >{{ c.line }}</span>
      </div>
      <div v-else class="sc-condition-chips">
        <!-- Tap the NAME for the rules pop-out; the × removes. Clicking a
             chip used to remove it instantly, and the description hid in a
             hover tooltip that never fires on touch. -->
        <template v-for="cId in state.conditions" :key="cId">
          <span class="sc-condition-chip">
            <button
              class="sc-cond-name"
              :title="CONDITION_BY_ID.get(cId)?.description ?? cId"
              @click="expandedCondition = expandedCondition === cId ? null : cId"
            >{{ activeConditionName(cId) }}<span v-if="isSaveEnds(cId)" class="sc-cond-se" title="Save ends"><UiGlyph name="hourglass" /></span></button>
            <button class="sc-cond-x" :aria-label="`Remove ${activeConditionName(cId)}`" @click="live.removeCondition(cId)">×</button>
          </span>
          <div v-if="expandedCondition === cId" class="sc-cond-pop">
            <strong>{{ activeConditionName(cId) }}</strong>
            {{ CONDITION_BY_ID.get(cId)?.description ?? 'No description available.' }}
            <div class="sc-cond-save-row">
              <label class="sc-se-toggle">
                <input type="checkbox" :checked="isSaveEnds(cId)" @change="live.toggleSaveEnds(cId)" />
                Save ends
              </label>
              <button
                v-if="isSaveEnds(cId)"
                class="sc-btn sc-btn--save-roll"
                @click="doRollSave(cId)"
              ><UiGlyph name="dices" /> Roll save</button>
            </div>
            <div class="sc-cond-duration-row">
              <span class="sc-duration-label">Ends:</span>
              <button
                v-for="d in DURATION_OPTIONS" :key="d.tag"
                class="sc-duration-chip"
                :class="{ active: durationOf(cId) === d.tag }"
                @click="setDuration(cId, d.tag)"
              >{{ d.label }}</button>
            </div>
          </div>
        </template>
      </div>

      <!-- Saving throw results (outlive the chip when a save clears it) -->
      <div v-for="(res, cid) in saveResults" :key="'sv-' + cid" class="sc-save-result" :class="{ 'sc-save-result--ok': res.saved }">
        {{ activeConditionName(String(cid)) }}: rolled {{ res.roll }} — {{ res.saved ? 'saved!' : 'not yet (need 10+)' }}
      </div>

      <!-- Condition picker dropdown -->
      <div v-if="showConditionPicker" class="sc-condition-picker">
        <button
          v-for="c in availableConditions"
          :key="c.id"
          class="sc-cond-option"
          :title="c.description"
          @click="live.addCondition(c.id); showConditionPicker = false"
        >
          {{ c.name }}
        </button>
      </div>

      <!-- Custom timed effects: table-invented, free text, same expiry tags -->
      <div class="sc-section-header sc-fx-header">
        <span class="sc-section-title">Effects</span>
        <button class="sc-add-btn" @click="showEffectForm = !showEffectForm">+ Add</button>
      </div>
      <div v-if="customEffects.length === 0 && !showEffectForm" class="sc-empty">No custom effects</div>
      <div v-else-if="customEffects.length > 0" class="sc-condition-chips">
        <span v-for="fx in customEffects" :key="fx.id" class="sc-condition-chip sc-fx-chip">
          <span class="sc-fx-label" :title="fx.note || fx.label">
            {{ fx.label }}<span v-if="FX_DURATION_SHORT[fx.duration]" class="sc-fx-tag">{{ FX_DURATION_SHORT[fx.duration] }}</span>
          </span>
          <button class="sc-cond-x" :aria-label="`Remove ${fx.label}`" @click="live.removeCustomEffect(fx.id)">×</button>
        </span>
      </div>
      <div v-if="showEffectForm" class="sc-fx-form">
        <input
          v-model="newFxLabel"
          class="sc-fx-input"
          placeholder="e.g. +2 from bard song"
          maxlength="80"
          @keydown.enter.prevent="addEffect"
        />
        <div class="sc-cond-duration-row">
          <span class="sc-duration-label">Ends:</span>
          <button
            v-for="d in FX_DURATION_OPTIONS" :key="d.tag"
            class="sc-duration-chip"
            :class="{ active: newFxDuration === d.tag }"
            @click="newFxDuration = d.tag"
          >{{ d.label }}</button>
        </div>
        <button class="sc-btn sc-fx-save" :disabled="!newFxLabel.trim()" @click="addEffect">Add effect</button>
      </div>
    </div>

    <!-- Ongoing damage -->
    <div class="sc-ongoing-section">
      <div class="sc-section-header">
        <span class="sc-section-title">Ongoing Damage</span>
      </div>
      <div v-if="state.ongoingDamage.length === 0" class="sc-empty">None</div>
      <div v-else class="sc-ongoing-list">
        <div v-for="(od, i) in state.ongoingDamage" :key="i" class="sc-ongoing-item">
          <span>{{ od.amount }} {{ od.type }}</span>
          <button class="sc-remove-btn" @click="live.removeOngoingDamage(i)" title="Remove">×</button>
        </div>
      </div>
      <div class="sc-ongoing-add">
        <input v-model.number="ongoingAmount" type="number" min="1" class="sc-tiny-input" placeholder="Amount" />
        <select v-model="ongoingType" class="sc-tiny-select">
          <option v-for="t in ONGOING_TYPES" :key="t" :value="t">{{ t }}</option>
        </select>
        <button class="sc-btn sc-btn--add-ongoing" @click="live.addOngoingDamage(ongoingAmount, ongoingType)">
          + Add
        </button>
      </div>
    </div>

    <!-- Regeneration -->
    <div class="sc-ongoing-section">
      <div class="sc-section-header">
        <span class="sc-section-title">Regeneration</span>
      </div>
      <div v-if="state.regeneration && state.regeneration.amount > 0" class="sc-ongoing-list">
        <div class="sc-ongoing-item sc-resist-item">
          <span>Regen {{ state.regeneration.amount }}{{ state.regeneration.whileBloodiedOnly ? ' (while bloodied)' : '' }} — applied at your turn start</span>
          <button class="sc-remove-btn" @click="live.setRegeneration(null)" title="Remove">×</button>
        </div>
      </div>
      <div v-else class="sc-ongoing-add">
        <input v-model.number="regenAmount" type="number" min="0" class="sc-tiny-input" placeholder="Amount" />
        <label class="sc-se-toggle">
          <input v-model="regenBloodiedOnly" type="checkbox" />
          only while bloodied
        </label>
        <button class="sc-btn sc-btn--heal" :disabled="!regenAmount || regenAmount <= 0" @click="saveRegen">Set</button>
      </div>
    </div>

    <!-- Temp resistances / vulnerabilities -->
    <div class="sc-ongoing-section">
      <div class="sc-section-header">
        <span class="sc-section-title">Temp Resist / Vulnerable</span>
      </div>
      <div v-if="!(state.tempResistances ?? []).length" class="sc-empty">None</div>
      <div v-else class="sc-ongoing-list">
        <div v-for="(tr, i) in state.tempResistances" :key="i" class="sc-ongoing-item" :class="{ 'sc-resist-item': tr.kind === 'resist' }">
          <span>{{ tr.kind === 'resist' ? 'Resist' : 'Vulnerable' }} {{ tr.amount }} {{ tr.type }}</span>
          <button class="sc-remove-btn" @click="live.removeTempResistance(i)" title="Remove">×</button>
        </div>
      </div>
      <div class="sc-ongoing-add">
        <select v-model="resistKind" class="sc-tiny-select">
          <option value="resist">resist</option>
          <option value="vulnerable">vulnerable</option>
        </select>
        <input v-model.number="resistAmount" type="number" min="1" class="sc-tiny-input" placeholder="Amount" />
        <select v-model="resistType" class="sc-tiny-select">
          <option v-for="t in RESIST_TYPES" :key="t" :value="t">{{ t }}</option>
        </select>
        <button class="sc-btn sc-btn--temp" @click="addResist">+ Add</button>
      </div>
    </div>

    <!-- Diseases (DMG disease track) -->
    <div class="sc-ongoing-section">
      <div class="sc-section-header">
        <span class="sc-section-title">Diseases</span>
        <button class="sc-add-btn" @click="showDiseaseForm = !showDiseaseForm">+ Add</button>
      </div>
      <div v-if="diseases.length === 0 && !showDiseaseForm" class="sc-empty">None</div>
      <div v-for="d in diseases" :key="d.id" class="sc-disease">
        <div class="sc-disease-head">
          <button
            class="sc-disease-name"
            :title="'Show all stages'"
            @click="expandedDisease = expandedDisease === d.id ? null : d.id"
          >{{ d.name }}<span v-if="d.level" class="sc-disease-level">L{{ d.level }}</span></button>
          <div class="sc-disease-stepper">
            <button class="sc-step-btn" :disabled="d.stage <= 0" title="Improve (stage −1)" @click="live.setDiseaseStage(d.id, d.stage - 1)">−</button>
            <span class="sc-disease-stage" :class="{ 'sc-disease-cured': d.stage === 0, 'sc-disease-final': d.stage === d.maxStage }">
              {{ d.stage === 0 ? 'Cured' : `Stage ${d.stage}/${d.maxStage}` }}
            </span>
            <button class="sc-step-btn" :disabled="d.stage >= d.maxStage" title="Worsen (stage +1)" @click="live.setDiseaseStage(d.id, d.stage + 1)">+</button>
          </div>
          <button class="sc-remove-btn" title="Remove" @click="live.removeDisease(d.id)">×</button>
        </div>
        <div v-if="d.stage > 0 && d.stageText?.[d.stage]" class="sc-disease-text">{{ d.stageText[d.stage] }}</div>
        <div v-if="expandedDisease === d.id" class="sc-disease-detail">
          <div
            v-for="(t, i) in (d.stageText ?? []).map((t, i) => ({ t, i })).filter(x => x.t)"
            :key="t.i"
            class="sc-disease-stage-line"
            :class="{ 'sc-disease-current': t.i === d.stage }"
          ><b>Stage {{ t.i }}:</b> {{ t.t }}</div>
          <div v-if="d.checkText" class="sc-disease-stage-line sc-disease-checkline"><b>Check:</b> {{ d.checkText }}</div>
          <div class="sc-disease-hint">Make the Endurance check at the end of each extended rest — the rest dialog will prompt you.</div>
        </div>
      </div>
      <div v-if="showDiseaseForm" class="sc-fx-form">
        <input
          v-model="diseaseQuery"
          class="sc-fx-input"
          placeholder="Search diseases (filth fever, mummy rot…)"
          @input="onDiseaseQuery"
        />
        <div v-if="diseaseResults.length" class="sc-condition-picker sc-disease-results">
          <button
            v-for="r in diseaseResults" :key="r.id"
            class="sc-cond-option"
            :disabled="diseaseAdding"
            @click="addDiseaseFromCompendium(r)"
          >{{ r.name }}<span v-if="r.level" class="sc-disease-level">L{{ r.level }}</span></button>
        </div>
        <div class="sc-ongoing-add">
          <input v-model="manualDiseaseName" class="sc-fx-input" placeholder="…or a custom name" maxlength="80" @keydown.enter.prevent="addManualDisease" />
          <input v-model.number="manualDiseaseMax" type="number" min="1" max="9" class="sc-tiny-input" title="Highest stage" />
          <button class="sc-btn sc-fx-save" :disabled="!manualDiseaseName.trim()" @click="addManualDisease">Add</button>
        </div>
      </div>
    </div>

    <!-- Death saves (shown when dying). 0.8.351 (B-RULES2): the 4e rule — 9 or lower fails (three before a rest =
         dead), 10–19 nothing, 20+ spends a surge; an ally's DC 15 Heal check stabilizes. No "success" track. -->
    <div v-if="live.isDying.value" class="sc-death-saves" data-test="death-saves">
      <div class="sc-section-title sc-death-title">Death Saving Throws</div>
      <div v-if="live.isStabilized.value" class="sc-death-stable" data-test="death-stabilized">
        <UiGlyph name="bandage" /> Stabilized — no death saving throws until you take damage. Still unconscious until healed.
        <button class="sc-btn sc-btn--ds-plain" @click="live.unstabilize()">Undo</button>
      </div>
      <div class="sc-death-row">
        <div class="sc-death-group">
          <span class="sc-death-label">Failures ({{ live.deathSavesToDie.value }} = dead)</span>
          <div class="sc-death-pips">
            <span
              v-for="n in live.deathSavesToDie.value" :key="n"
              class="sc-death-pip sc-death-pip--fail"
              :class="{ filled: n <= (state.deathSaves.failures) }"
            >●</span>
          </div>
        </div>
        <div v-if="!live.isStabilized.value && state.deathSaves.failures < live.deathSavesToDie.value" class="sc-death-group">
          <span class="sc-death-label">Death save (d20)</span>
          <div class="sc-death-actions">
            <button class="sc-btn sc-btn--ds-success" data-test="death-save-roll" @click="doDeathSave()">Roll</button>
            <button class="sc-btn sc-btn--ds-fail" title="You rolled 9 or lower at the table" @click="live.addDeathSaveFailure()">9 or lower</button>
          </div>
        </div>
      </div>
      <div v-if="!live.isStabilized.value && state.deathSaves.failures < live.deathSavesToDie.value" class="sc-death-heal">
        <label class="sc-death-label" for="sc-heal-check">An ally's Heal check (DC 15)</label>
        <input id="sc-heal-check" v-model.number="healCheckInput" class="sc-tiny-input" type="number" min="0" max="60" data-test="heal-check-input" />
        <button class="sc-btn sc-btn--ds-plain" data-test="heal-check-stabilize" :disabled="healCheckInput === null || healCheckInput === ''" @click="doStabilize()">Stabilize</button>
      </div>
      <div v-if="deathSaveMessage" class="sc-death-msg" data-test="death-save-msg">{{ deathSaveMessage }}</div>
    </div>
    <!-- 0.8.353 (B-RULES4, found by the death-save probe): a 20 wakes the character, which closes the panel above — the
         outcome line ("20 or higher, spends a healing surge and wakes") stays on screen for its 8 seconds here. -->
    <div v-if="deathSaveMessage && !live.isDying.value" class="sc-death-msg" data-test="death-save-msg">{{ deathSaveMessage }}</div>

    <!-- Notes -->
    <div class="sc-notes-section">
      <div class="sc-section-title">Session Notes</div>
      <textarea
        class="sc-notes"
        :value="state.notes"
        placeholder="Track anything you need for this session..."
        rows="3"
        @blur="live.updateNotes(($event.target as HTMLTextAreaElement).value)"
      />
    </div>

    <!-- Sync indicator -->
    <div v-if="live.hasPendingWrites.value" class="sc-sync">Syncing...</div>

    <!-- Modals -->
    <ShortRestModal v-if="showShortRest" :encounter-power-ids="props.encounterPowerIds" @close="showShortRest = false" />
    <ExtendedRestModal v-if="showExtendedRest" @close="showExtendedRest = false" />
  </div>
  <div v-else class="sc-empty-state">Session not started.</div>
</template>

<style scoped>
.sc {
  display: flex; flex-direction: column; gap: var(--space-3);
  padding: var(--space-3);
  background: var(--bg-secondary);
  border-radius: var(--border-radius-md);
  border: 1px solid var(--border-primary);
}

/* Turn engine */
.sc-turn-section { display: flex; flex-direction: column; gap: var(--space-2); }
.sc-btn--encounter {
  border-color: var(--accent-gold); color: var(--accent-gold);
  background: rgba(196,163,90,0.08); font-size: var(--text-sm); padding: 8px 14px;
}
.sc-btn--encounter:hover { background: rgba(196,163,90,0.18); }
.sc-turn-bar { display: flex; align-items: center; justify-content: space-between; gap: var(--space-2); }
.sc-round { font-size: var(--text-sm); font-weight: 700; color: var(--accent-gold); }
.sc-action-chips { display: flex; gap: 4px; }
.sc-action-chip {
  font-size: var(--text-xs); font-weight: 600; padding: 3px 10px;
  border: 1px solid var(--power-at-will); color: var(--power-at-will);
  border-radius: var(--border-radius-md); background: rgba(91,189,114,0.08); cursor: pointer;
  transition: all 0.15s;
}
.sc-action-chip.spent {
  border-color: var(--border-primary); color: var(--text-muted);
  background: transparent; text-decoration: line-through; opacity: 0.6;
}
.sc-action-hint {
  font-size: var(--text-xs); color: var(--power-encounter); font-weight: 600;
  text-align: center;
}
.sc-turn-buttons { display: flex; gap: var(--space-2); flex-wrap: wrap; }
.sc-btn--turn-start { border-color: var(--power-at-will); color: var(--power-at-will); background: transparent; }
.sc-btn--turn-start:hover { background: rgba(91,189,114,0.12); }
.sc-btn--turn-end { border-color: var(--accent-blue); color: var(--accent-blue); background: transparent; }
.sc-btn--turn-end:hover { background: rgba(74,144,226,0.12); }
.sc-turn-prompt {
  display: flex; flex-direction: column; gap: 6px;
  padding: 8px 10px; background: var(--bg-primary);
  border: 1px solid var(--accent-gold); border-radius: var(--border-radius);
}
.sc-turn-prompt-title {
  display: flex; justify-content: space-between; align-items: center;
  font-size: var(--text-xs); font-weight: 700; color: var(--accent-gold);
  text-transform: uppercase; letter-spacing: 0.05em;
}
.sc-turn-prompt-row {
  display: flex; justify-content: space-between; align-items: center; gap: var(--space-2);
  font-size: var(--text-xs); color: var(--text-primary);
}
.sc-turn-prompt-row--info { color: var(--text-muted); font-style: italic; }
.sc-turn-finish { align-self: flex-end; }

/* Condition duration chips */
.sc-cond-duration-row {
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap;
  margin-top: 6px;
}
.sc-duration-label { font-size: var(--text-xs); color: var(--text-muted); }
.sc-duration-chip {
  font-size: var(--text-3xs); padding: 2px 8px; border-radius: var(--border-radius-md);
  border: 1px solid var(--border-primary); color: var(--text-secondary);
  background: transparent; cursor: pointer;
}
.sc-duration-chip:hover { background: var(--bg-hover); }
.sc-duration-chip.active { border-color: var(--accent-gold); color: var(--accent-gold); background: rgba(196,163,90,0.12); }

/* HP */
.sc-hp-section { display: flex; flex-direction: column; gap: var(--space-2); }
.sc-hp-bar-wrap {
  position: relative; height: 36px; border-radius: var(--border-radius);
  overflow: hidden; border: 1px solid var(--border-primary);
}
.sc-hp-bar { position: absolute; inset: 0; transition: background 0.4s; }
.sc-hp-text {
  position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
  font-weight: 700; font-size: var(--text-base); gap: 2px;
}
.sc-hp-current { color: var(--text-primary); }
.sc-hp-sep, .sc-hp-max { color: var(--text-muted); }
.sc-temp-hp { font-size: var(--text-xs); color: var(--accent-blue); margin-left: 4px; }

.sc-hp-controls, .sc-temp-row {
  display: flex; gap: var(--space-2); align-items: center;
}
.sc-hp-input {
  width: 80px; padding: 4px 8px; font-size: var(--text-sm);
  background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-primary);
}
.sc-hp-input--small { width: 80px; }

/* Resources */
.sc-resources {
  display: grid; grid-template-columns: repeat(3, 1fr);
  gap: var(--space-2); text-align: center;
}
.sc-resource {
  background: var(--bg-primary); border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius); padding: var(--space-2);
}
.sc-res-label { display: block; font-size: var(--text-3xs); color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.05em; }
.sc-res-value { display: block; font-size: var(--text-base); font-weight: 700; color: var(--text-primary); }
.sc-res-sub { display: block; font-size: var(--text-3xs); color: var(--text-muted); margin-top: 1px; }
.sc-res-stepper { display: flex; align-items: center; justify-content: center; gap: 6px; }
.sc-step-btn {
  width: 22px; height: 22px; line-height: 1; padding: 0;
  border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
  background: transparent; color: var(--text-secondary);
  font-size: var(--text-sm); font-weight: 700; cursor: pointer;
}
.sc-step-btn:hover:not(:disabled) { background: var(--bg-hover); color: var(--text-primary); }
.sc-step-btn:disabled { opacity: 0.3; cursor: not-allowed; }
.sc-res-value--tap {
  background: none; border: none; cursor: pointer;
  text-decoration: underline dotted; text-underline-offset: 3px;
}
.sc-ap-input {
  width: 52px; padding: 2px 6px; font-size: var(--text-base); font-weight: 700;
  text-align: center; background: var(--bg-primary);
  border: 1px solid var(--accent-blue); border-radius: var(--border-radius-sm); color: var(--text-primary);
}
.sc-milestone-flash {
  font-size: var(--text-xs); font-weight: 600; text-align: center;
  color: var(--accent-gold); background: rgba(196,163,90,0.1);
  border: 1px solid var(--accent-gold); border-radius: var(--border-radius-sm); padding: 4px 8px;
}
.sc-btn--surge-burn { border-color: var(--text-muted); color: var(--text-secondary); background: transparent; }
.sc-btn--armed { background: rgba(196,163,90,0.18) !important; border-color: var(--accent-gold) !important; color: var(--accent-gold) !important; }

/* Action buttons */
.sc-actions, .sc-rests {
  display: flex; gap: var(--space-2); flex-wrap: wrap;
}

.sc-btn {
  padding: 5px 12px; border-radius: var(--border-radius); border: 1px solid;
  font-size: var(--text-xs); font-weight: 600; cursor: pointer; transition: all 0.15s;
}
.sc-btn:disabled { opacity: 0.4; cursor: not-allowed; }
.sc-btn--damage { border-color: var(--power-encounter); color: var(--power-encounter); background: transparent; }
.sc-btn--damage:hover { background: rgba(217,91,91,0.12); }
.sc-btn--heal { border-color: var(--power-at-will); color: var(--power-at-will); background: transparent; }
.sc-btn--heal:hover { background: rgba(91,189,114,0.12); }
.sc-btn--temp { border-color: var(--accent-blue); color: var(--accent-blue); background: transparent; }
.sc-btn--temp:hover { background: rgba(74,144,226,0.12); }
.sc-btn--surge { border-color: var(--power-at-will); color: var(--power-at-will); background: transparent; }
.sc-btn--second-wind { border-color: var(--accent-gold); color: var(--accent-gold); background: transparent; }
.sc-btn--ap { border-color: var(--accent-blue); color: var(--accent-blue); background: transparent; }
.sc-btn--rest { border-color: var(--border-primary); color: var(--text-secondary); background: transparent; }
.sc-btn--rest:hover { background: var(--bg-hover); }
.sc-btn--rest-ext { border-color: var(--accent-purple); color: var(--accent-purple); background: transparent; }
.sc-btn--rest-ext:hover { background: rgba(155,109,217,0.12); }
.sc-btn--add-ongoing { border-color: var(--power-encounter); color: var(--power-encounter); background: transparent; }
.sc-btn--ds-success { border-color: var(--power-at-will); color: var(--power-at-will); background: transparent; font-size: var(--text-xs); padding: 3px 8px; }
.sc-btn--ds-fail { border-color: var(--power-encounter); color: var(--power-encounter); background: transparent; font-size: var(--text-xs); padding: 3px 8px; }

/* Conditions */
.sc-conditions-section, .sc-ongoing-section, .sc-death-saves, .sc-notes-section {
  display: flex; flex-direction: column; gap: var(--space-2);
}
.sc-section-header { display: flex; align-items: center; justify-content: space-between; }
.sc-section-title { font-size: var(--text-xs); font-weight: 700; color: var(--text-muted); text-transform: uppercase; letter-spacing: 0.06em; }
.sc-add-btn {
  font-size: var(--text-xs); padding: 2px 8px; border-radius: var(--border-radius-sm);
  border: 1px solid var(--border-primary); color: var(--text-secondary);
  background: transparent; cursor: pointer;
}
.sc-add-btn:hover { background: var(--bg-hover); }
.sc-empty { font-size: var(--text-xs); color: var(--text-muted); font-style: italic; }
.sc-empty-state { padding: var(--space-4); text-align: center; color: var(--text-muted); }

.sc-condition-chips { display: flex; flex-wrap: wrap; gap: 4px; }
.sc-condition-chip {
  display: inline-flex; align-items: center; gap: 2px;
  font-size: var(--text-xs); border-radius: var(--border-radius-lg);
  border: 1px solid var(--power-encounter); color: var(--power-encounter);
  background: rgba(217,91,91,0.08); overflow: hidden;
}
.sc-cond-name {
  background: none; border: none; color: inherit; font-size: inherit;
  padding: 2px 4px 2px 10px; cursor: pointer;
  text-decoration: underline dotted; text-underline-offset: 2px;
}
.sc-cond-x {
  background: none; border: none; color: inherit; font-size: inherit;
  padding: 2px 8px 2px 4px; cursor: pointer; opacity: 0.7; min-width: 24px; min-height: 24px;
}
.sc-cond-x:hover { opacity: 1; background: rgba(217,91,91,0.2); }

/* 0.8.363 (lane V1): carried by the character's token at the table — read only, no remove button */
.sc-table-chip { padding: 2px 8px; font-size: var(--text-xs, 0.75rem); }
/* Custom timed effects — blue family to read distinct from (red) conditions */
.sc-fx-header { margin-top: var(--space-2); }
.sc-fx-chip {
  border-color: var(--accent-blue, #5b8dd9); color: var(--accent-blue, #5b8dd9);
  background: rgba(91,141,217,0.08);
}
.sc-fx-label { padding: 2px 4px 2px 10px; }
.sc-fx-tag { margin-left: 5px; opacity: 0.65; font-size: var(--text-3xs); }
.sc-fx-chip .sc-cond-x:hover { background: rgba(91,141,217,0.2); }
.sc-fx-form { display: flex; flex-direction: column; gap: var(--space-2); margin-top: var(--space-1); }
.sc-fx-input {
  min-height: 38px; padding: 6px 10px; background: var(--bg-surface);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
  color: var(--text-primary); font-size: var(--text-sm);
}
.sc-fx-input:focus { border-color: var(--accent-blue, #5b8dd9); outline: none; }
.sc-fx-save { align-self: flex-start; }
.sc-fx-save:disabled { opacity: 0.4; cursor: default; }
.sc-cond-pop {
  flex-basis: 100%;
  font-size: var(--text-xs); line-height: 1.5;
  color: var(--text-secondary);
  background: var(--bg-surface);
  border-left: 2px solid var(--power-encounter);
  border-radius: var(--border-radius-sm); padding: 6px 10px; margin: 2px 0;
}
.sc-cond-pop strong { display: block; color: var(--text-primary); margin-bottom: 2px; }

.sc-cond-se { margin-left: 3px; font-size: var(--text-3xs); }
.sc-cond-save-row {
  display: flex; align-items: center; gap: 10px; flex-wrap: wrap;
  margin-top: 6px; padding-top: 6px;
  border-top: 1px dashed var(--border-subtle);
}
.sc-se-toggle {
  display: flex; align-items: center; gap: 4px;
  font-size: var(--text-xs); color: var(--text-primary); cursor: pointer;
}
.sc-se-toggle input { cursor: pointer; }
.sc-btn--save-roll {
  font-size: var(--text-xs); padding: 2px 10px;
  border: 1px solid var(--accent-gold); color: var(--accent-gold);
  background: rgba(196,163,90,0.08); border-radius: var(--border-radius-sm); cursor: pointer;
}
.sc-btn--save-roll:hover { background: rgba(196,163,90,0.2); }
.sc-save-result {
  font-size: var(--text-xs); color: var(--power-encounter);
  padding: 3px 8px; margin-top: 3px;
  background: rgba(217,91,91,0.08); border-radius: var(--border-radius-sm);
}
.sc-save-result--ok { color: var(--power-at-will); background: rgba(91,189,114,0.1); }

.sc-condition-picker {
  display: flex; flex-wrap: wrap; gap: 4px;
  background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); padding: var(--space-2); max-height: 160px; overflow-y: auto;
}
.sc-cond-option {
  font-size: var(--text-xs); padding: 2px 8px; border-radius: var(--border-radius-sm);
  border: 1px solid var(--border-subtle); color: var(--text-secondary);
  background: transparent; cursor: pointer;
}
.sc-cond-option:hover { background: var(--bg-hover); border-color: var(--accent-blue); color: var(--text-primary); }

/* Ongoing */
.sc-ongoing-list { display: flex; flex-direction: column; gap: 4px; }
.sc-ongoing-item {
  display: flex; align-items: center; gap: var(--space-2);
  font-size: var(--text-xs); color: var(--power-encounter);
}
.sc-resist-item { color: var(--accent-blue); }
.sc-remove-btn {
  background: none; border: none; color: var(--text-muted); cursor: pointer;
  font-size: var(--text-sm); padding: 0 2px; line-height: 1;
}
.sc-remove-btn:hover { color: var(--power-encounter); }
.sc-ongoing-add { display: flex; gap: var(--space-2); align-items: center; }
.sc-tiny-input {
  width: 60px; padding: 3px 6px; font-size: var(--text-xs);
  background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-primary);
}
.sc-tiny-select {
  padding: 3px 6px; font-size: var(--text-xs);
  background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-primary);
}

/* Death saves */
.sc-death-title { color: var(--power-encounter); }
.sc-death-row { display: flex; gap: var(--space-4); }
.sc-death-group { display: flex; flex-direction: column; gap: 4px; align-items: center; }
.sc-death-label { font-size: var(--text-xs); color: var(--text-muted); }
.sc-death-pips { display: flex; gap: 4px; }
.sc-death-pip { font-size: var(--text-xl); color: var(--border-primary); }
.sc-death-pip.filled.sc-death-pip--success { color: var(--power-at-will); }
.sc-death-pip.filled.sc-death-pip--fail { color: var(--power-encounter); }
.sc-death-actions { display: flex; gap: 4px; }
.sc-btn--ds-plain { background: transparent; font-size: var(--text-xs); padding: 3px 8px; }
.sc-death-stable { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; font-size: var(--text-sm); color: var(--text-primary); margin-bottom: var(--space-2); }
.sc-death-heal { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; margin-top: var(--space-2); }
.sc-death-msg { margin-top: var(--space-2); font-size: var(--text-sm); color: var(--text-secondary); }

/* Notes */
.sc-notes {
  width: 100%; padding: var(--space-2); font-size: var(--text-xs);
  background: var(--bg-primary); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm); color: var(--text-primary); resize: vertical;
  font-family: inherit;
}

/* Diseases */
.sc-disease {
  display: flex; flex-direction: column; gap: 4px;
  padding: 6px 8px; border: 1px solid var(--border-subtle);
  border-radius: var(--border-radius); background: var(--bg-primary);
}
.sc-disease-head { display: flex; align-items: center; gap: var(--space-2); }
.sc-disease-name {
  background: none; border: none; padding: 0; cursor: pointer;
  font-size: var(--text-sm); font-weight: 600; color: var(--text-primary);
  text-align: left; flex: 1; min-width: 0;
}
.sc-disease-name:hover { color: var(--accent-purple); }
.sc-disease-level {
  margin-left: 6px; font-size: var(--text-xs); font-weight: 500;
  color: var(--text-muted);
}
.sc-disease-stepper { display: flex; align-items: center; gap: 4px; }
.sc-step-btn {
  width: 22px; height: 22px; border-radius: var(--border-radius-sm);
  border: 1px solid var(--border-primary); background: transparent;
  color: var(--text-secondary); cursor: pointer; font-size: var(--text-sm);
  line-height: 1;
}
.sc-step-btn:hover:not(:disabled) { background: var(--bg-hover); }
.sc-step-btn:disabled { opacity: 0.35; cursor: default; }
.sc-disease-stage {
  font-size: var(--text-xs); font-weight: 600; color: var(--accent-gold);
  min-width: 68px; text-align: center;
}
.sc-disease-cured { color: var(--power-at-will); }
.sc-disease-final { color: var(--power-encounter); }
.sc-disease-text { font-size: var(--text-xs); color: var(--text-secondary); line-height: 1.4; }
.sc-disease-detail {
  display: flex; flex-direction: column; gap: 3px;
  border-top: 1px solid var(--border-subtle); padding-top: 5px;
}
.sc-disease-stage-line { font-size: var(--text-xs); color: var(--text-muted); line-height: 1.4; }
.sc-disease-stage-line.sc-disease-current { color: var(--text-primary); }
.sc-disease-checkline { color: var(--text-secondary); }
.sc-disease-hint { font-size: var(--text-xs); color: var(--text-muted); font-style: italic; }
.sc-disease-results { position: static; margin-top: 4px; }

/* Sync */
.sc-sync {
  font-size: var(--text-xs); color: var(--text-muted); text-align: right;
  font-style: italic; animation: pulse 1s infinite;
}
@keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }
</style>
