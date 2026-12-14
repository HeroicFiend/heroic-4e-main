<script setup lang="ts">
/**
 * TokenEffectsPanel — the DM's Targets panel for one or many selected
 * tokens. Damage / heal / ongoing with a damage-type picker, plus the
 * condition picker (ConditionPicker — 0.8.363: grouped, searchable, asks how
 * long it lasts; a custom effect too). Every action applies to ALL passed tokens, which is what makes
 * "breath weapon hits three goblins → ongoing 5 fire (save ends) on each"
 * a two-click operation.
 *
 * Update 1, S9 (Phase 9 C2 — a user's write-up NrlHWRwA, 1QSQsD6e): the same
 * shape as the delve's Targets panel. What is ON each creature comes first
 * (a row per target: name, level and role, wound word with the DM's numbers,
 * the conditions it carries), the damage controls get room, the wall of
 * conditions waits behind "Add condition" with a Cancel beside it, and the
 * panel drags by its eyebrow and remembers where it was put — it used to
 * land on the sidebar's first panel, the one holding the creature just
 * selected, and could not be moved.
 */
import { ref, computed, nextTick, onBeforeUnmount, onMounted } from 'vue';
import { clampPanelPosition, keepPanelInView, samePanelPoint } from '../../utils/floatingPanel.js';
import type { MapToken } from '../../engine/types.js';
import { CONDITIONS_4E } from '../../data/conditions4e.js';
import ConditionPicker from './ConditionPicker.vue';
import HpAdjustRow from './HpAdjustRow.vue';
import {
  conditionTitle, durationWords, tokenConditionEntries, type ConditionEntryLike, type PickedCondition, type PickerCreature,
} from '../../utils/conditionTiming.js';
import CreatureNowCard from '../proving/CreatureNowCard.vue';
import { creatureNowFromToken } from '../../utils/tokenCreatureNow.js';
import { markEffectWords, markPenaltyFor, markerNameOf, type MarkConditionLike } from '../../utils/markPenalty.js';

const props = defineProps<{
  tokens: MapToken[];
  /** 0.8.351 (V-CTABLE): a character token's sheet misc defense (its live doc), by token id — shown on the card. */
  sheetMisc?: Record<string, Partial<Record<'ac' | 'fort' | 'ref' | 'will', number>> | null>;
  /** 0.8.363 (JzXmCCTn): the creatures a turn duration can be tied to (the initiative order, else the map's)
   *  and whose turn it is — the picker's "whose turn" list and its first suggestion. */
  creatures?: PickerCreature[];
  currentTurnTokenId?: string | null;
  /** A token's name by id, for the duration words. */
  nameOf?: (tokenId: string) => string | null | undefined;
  /** 0.8.366 (Enr252Ol): a marker's mark penalty by name, when known (useMarkPenalties). */
  markPenaltyByMarker?: (markerName: string) => number | null | undefined;
}>();

const emit = defineEmits<{
  (e: 'apply-damage', amount: number, damageType: string,
    opts?: { halvings?: string[]; extraResistances?: Array<{ label: string; value: number }> }): void;
  (e: 'apply-heal', amount: number): void;
  (e: 'add-ongoing', amount: number, damageType: string): void;
  (e: 'add-condition', picked: PickedCondition): void;
  (e: 'clear-effects'): void;
  (e: 'prompt-surge'): void;
  (e: 'close'): void;
  /** 0.8.351 (V-CTABLE — OWED 23): the target card's own tools, on ONE creature. */
  (e: 'adjust-one', tokenId: string, kind: 'damage' | 'heal' | 'temp', amount: number): void;
  (e: 'remove-condition-one', tokenId: string, conditionId: string): void;
  (e: 'misc-defense', tokenId: string): void;
  (e: 'deselect', tokenId: string): void;
}>();

// ── 0.8.351 (V-CTABLE — OWED 23, U-FLOW's gap): the one target card at a by-hand DM table ─────────────────────────
// Each selected creature is the delve's CreatureNowCard, built from its token (utils/tokenCreatureNow); its `adjust`
// slot holds the tools for THAT creature (damage / heal / temporary hit points by the amount, a condition off, the
// standing misc defense). The panel's own buttons below still act on every selected token.
const cards = computed(() => props.tokens.map(t => ({
  token: t,
  now: creatureNowFromToken(t, id => CONDITIONS_4E[id]?.label ?? id, props.sheetMisc?.[t.id] ?? null, props.nameOf, props.markPenaltyByMarker),
  // 0.8.363: every condition on it (a character's too — its sheet's, from the public mirror), each removable here. The
  // mark laid through the mark fields is shown on the card itself.
  conds: tokenConditionEntries({ ...t, markedBy: null }),
})));
/** The condition's rules line for the hover — a mark's with its marker's number (Mark of Warding: -3). */
function condEffect(c: ConditionEntryLike): string {
  if (c.note) return c.note;
  if (c.conditionId === 'marked') return markEffectWords(markPenaltyFor(c as MarkConditionLike, props.markPenaltyByMarker), markerNameOf(c as MarkConditionLike));
  return CONDITIONS_4E[c.conditionId]?.effect ?? '';
}
function wordsOf(t: MapToken, c: ConditionEntryLike): string {
  return durationWords(c.duration ?? null, { nameOf: props.nameOf, afflictedId: t.id, afflictedName: t.name }, c.conditionId);
}
function actOne(id: string, kind: 'damage' | 'heal' | 'temp', n: number): void {
  const v = Math.max(0, Math.floor(n || 0));
  if (v > 0 || kind === 'temp') emit('adjust-one', id, kind, v);
}

const amount = ref<number>(5);
const damageType = ref('untyped');
const DAMAGE_TYPES = [
  'untyped', 'acid', 'cold', 'fire', 'force', 'lightning',
  'necrotic', 'poison', 'psychic', 'radiant', 'thunder',
];

const title = computed(() =>
  props.tokens.length === 1 ? 'Target' : `Targets · ${props.tokens.length} selected`);

/** The stat block's headline, read from the token's monster payload when it has one (a JSON string of the
 *  compendium's shape); every field is optional and an unreadable payload reads as nothing. */
function kindLineOf(t: MapToken): string | null {
  const raw = t.monsterData;
  if (!raw) return null;
  try {
    const m = JSON.parse(raw) as Record<string, unknown>;
    const s = (k: string): string | null => (typeof m[k] === 'string' && (m[k] as string).trim() ? (m[k] as string).trim() : null);
    const n = (k: string): number | null => (typeof m[k] === 'number' ? (m[k] as number) : null);
    const level = n('level') ?? (s('level') ? Number(s('level')) : null);
    const role = s('role') ?? s('combatRole');
    const groupRole = s('groupRole') ?? s('secondaryRole');
    const origin = s('origin');
    const type = s('type') ?? s('creatureType');
    const head = [level != null && Number.isFinite(level) ? `Level ${level}` : null, role ? role.toLowerCase() : null].filter(Boolean).join(' ');
    const parts = [
      head || null,
      groupRole && groupRole.toLowerCase() !== 'standard' ? groupRole.toLowerCase() : null,
      [origin, type].filter(Boolean).join(' ') || null,
    ].filter((x): x is string => !!x);
    return parts.length ? parts.join(' · ') : null;
  } catch {
    return null;
  }
}

/** The ids already on the target (one token), for the picker's ticks. */
const activeIds = computed((): string[] => (props.tokens.length === 1 ? tokenConditionEntries(props.tokens[0]).map(c => c.conditionId) : []));
const targetLabel = computed(() => (props.tokens.length === 1 ? props.tokens[0].name : `${props.tokens.length} creatures`));

const hasPcTargets = computed(() => props.tokens.some(t => !!t.characterId));

// ── The conditions wall waits behind one button ───────────────────────
const gridOpen = ref(false);
function onAddCondition(picked: PickedCondition): void {
  emit('add-condition', picked);
  // One tap sets it on every target and the wall folds away again (a user's blueprint).
  gridOpen.value = false;
}

// ── Damage intake order: resist → halve → temp HP ──────────
// Known resist/vuln/temp apply automatically in the pipeline; halvings
// and table rulings are per-application state, so they live here as
// toggles. Order matters and is enforced downstream.
const showIntake = ref(false);
const halveOnce = ref(false);   // Scattered Form, missed half-damage, …
const halveTwice = ref(false);  // + Insubstantial
const extraLabel = ref('');
const extraValue = ref<number | ''>('');

function act(kind: 'damage' | 'heal' | 'ongoing'): void {
  const v = Math.max(0, Math.floor(amount.value || 0));
  if (v <= 0) return;
  if (kind === 'damage') {
    const halvings: string[] = [];
    if (halveOnce.value) halvings.push('Halved (form/effect)');
    if (halveTwice.value) halvings.push('Insubstantial');
    const extra = typeof extraValue.value === 'number' && extraValue.value > 0
      ? [{ label: extraLabel.value.trim() || 'Table ruling', value: Math.floor(extraValue.value) }]
      : [];
    emit('apply-damage', v, damageType.value,
      halvings.length || extra.length ? { halvings, extraResistances: extra } : undefined);
  }
  else if (kind === 'heal') emit('apply-heal', v);
  else emit('add-ongoing', v, damageType.value);
}

// ── Drag to move; the spot is remembered per device ───────────────────
const POS_KEY = 'h4e.table.targetsPanel.pos';
const dragPos = ref<{ left: number; top: number } | null>(null);
try {
  const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(POS_KEY) : null;
  if (raw) { const p = JSON.parse(raw) as { left: number; top: number }; if (Number.isFinite(p.left) && Number.isFinite(p.top)) dragPos.value = p; }
} catch { /* no storage: the default corner */ }
const panelStyle = computed(() => (dragPos.value ? { left: `${dragPos.value.left}px`, top: `${dragPos.value.top}px`, right: 'auto', bottom: 'auto' } : {}));
let dragFrom: { x: number; y: number; left: number; top: number } | null = null;
const rootEl = ref<HTMLElement | null>(null);
const isPhone = (): boolean => typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 767px)').matches;
/** The panel inside the map, whole when it fits (5q7iSrscb83CUyYVhOXR #9 — the old clamp let all but 48px of it hang
 *  below the map's edge, and a spot saved on a bigger screen was never brought back in). */
function clampTo(el: HTMLElement, left: number, top: number): { left: number; top: number } {
  const parent = el.offsetParent as HTMLElement | null;
  const at = clampPanelPosition({ x: left, y: top }, { w: el.offsetWidth, h: el.offsetHeight },
    { width: parent?.clientWidth ?? window.innerWidth, height: parent?.clientHeight ?? window.innerHeight }, 4);
  return { left: at.x, top: at.y };
}
function reclamp(): void {
  const el = rootEl.value;
  if (!el || !dragPos.value || dragFrom || isPhone()) return;
  const to = clampTo(el, dragPos.value.left, dragPos.value.top);
  if (!samePanelPoint({ x: to.left, y: to.top }, { x: dragPos.value.left, y: dragPos.value.top })) dragPos.value = to;
}
let stopKeeping: (() => void) | null = null;
onMounted(() => { void nextTick(() => { stopKeeping = keepPanelInView(rootEl.value, reclamp); }); });
onBeforeUnmount(() => { stopKeeping?.(); stopKeeping = null; });
/** Drags by the heading or by the grab bar along the foot; a press on a control inside never drags. */
function onGrab(e: PointerEvent): void {
  const el = (e.currentTarget as HTMLElement).closest('.tep') as HTMLElement | null;
  if (!el || isPhone() || (e.button ?? 0) !== 0 || (e.target as HTMLElement | null)?.closest?.('button, a, input, select')) return;
  dragFrom = { x: e.clientX, y: e.clientY, left: el.offsetLeft, top: el.offsetTop };
  try { (e.currentTarget as Element | null)?.setPointerCapture?.(e.pointerId); } catch { /* inactive pointer */ }
  const move = (ev: PointerEvent): void => {
    if (!dragFrom) return;
    dragPos.value = clampTo(el, dragFrom.left + ev.clientX - dragFrom.x, dragFrom.top + ev.clientY - dragFrom.y);
  };
  const up = (): void => {
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', up);
    window.removeEventListener('pointercancel', up);
    dragFrom = null;
    try { if (dragPos.value) localStorage.setItem(POS_KEY, JSON.stringify(dragPos.value)); } catch { /* fine */ }
  };
  window.addEventListener('pointermove', move);
  window.addEventListener('pointerup', up);
  window.addEventListener('pointercancel', up);
  e.preventDefault();
}
</script>

<template>
  <div ref="rootEl" class="tep" :class="{ 'tep--moved': !!dragPos }" :style="panelStyle">
    <div class="tep-head tep-grip" title="Drag to move the Targets panel" @pointerdown="onGrab">
      <span class="tep-title">{{ title }}</span>
      <span class="tep-grip-hint" aria-hidden="true">⠿</span>
      <button class="tep-x" title="Close (deselects the targets)" aria-label="Close the Targets panel" @click.stop="emit('close')">✕</button>
    </div>

    <!-- What is ON each creature, first — the delve's one target card (0.8.351, V-CTABLE). -->
    <div class="tep-rows">
      <CreatureNowCard
        v-for="c in cards" :key="c.now.id"
        :creature="c.now"
        adjust-label="Adjust this one by hand"
        @remove="(id: string) => emit('deselect', id)"
      >
        <div v-if="!c.token.characterId && kindLineOf(c.token)" class="tep-row-kind">{{ kindLineOf(c.token) }}</div>
        <template #adjust>
          <!-- 0.8.365 (NG0ojI7L): the same one-box row as the hero's Vitals (components/vtt/HpAdjustRow). -->
          <HpAdjustRow class="tep-one" :for-name="c.token.name" :testid="`tep-one-${c.token.id}`" @apply="(kind, n) => actOne(c.token.id, kind, n)" />
          <div v-if="c.conds.length" class="tep-row-conds">
            <span
              v-for="cond in c.conds" :key="cond.conditionId + (cond.source ?? '')"
              class="tep-cond" :style="{ borderColor: CONDITIONS_4E[cond.conditionId]?.color ?? '#7a5fa8' }"
              :title="condEffect(cond)"
              :data-cond="cond.conditionId"
            >
              {{ conditionTitle(cond) }}<span v-if="wordsOf(c.token, cond)" class="tep-cond-dur">· {{ wordsOf(c.token, cond) }}</span>
              <button type="button" class="tep-cond-x" :aria-label="`Remove ${conditionTitle(cond)} from ${c.token.name}`" title="Remove from this one" @click.stop="emit('remove-condition-one', c.token.id, cond.conditionId)">✕</button>
            </span>
          </div>
          <div class="tep-actions">
            <button class="tep-btn tep-btn--ghost" title="A standing bonus or penalty to this creature's defenses, by hand — in every attack against it until changed" @click="emit('misc-defense', c.token.id)">± Misc defense…</button>
          </div>
        </template>
      </CreatureNowCard>
    </div>

    <div class="tep-row">
      <input v-model.number="amount" type="number" min="1" class="tep-amount" aria-label="Amount" />
      <select v-model="damageType" class="tep-type" aria-label="Damage type">
        <option v-for="t in DAMAGE_TYPES" :key="t" :value="t">{{ t }}</option>
      </select>
    </div>
    <div class="tep-actions tep-actions--main">
      <button class="tep-btn tep-btn--dmg" @click="act('damage')">Damage</button>
      <button class="tep-btn tep-btn--heal" @click="act('heal')">Heal</button>
      <button class="tep-btn" @click="act('ongoing')">Ongoing</button>
    </div>

    <!-- The conditions wall, behind one button (a user's blueprint). -->
    <div class="tep-actions">
      <button class="tep-btn tep-btn--add" :class="{ 'tep-btn--on': gridOpen }" :aria-expanded="gridOpen" @click="gridOpen = !gridOpen">
        <span>Add condition</span><span class="tep-caret" aria-hidden="true">{{ gridOpen ? '▾' : '▸' }}</span>
      </button>
      <button v-if="gridOpen" class="tep-btn tep-btn--cancel" @click="gridOpen = false">Cancel</button>
    </div>
    <ConditionPicker
      v-if="gridOpen"
      :creatures="creatures ?? []"
      :current-turn-token-id="currentTurnTokenId ?? null"
      :active-ids="activeIds"
      :target-label="targetLabel"
      @add="onAddCondition"
      @cancel="gridOpen = false"
    />

    <div class="tep-actions">
      <button class="tep-btn tep-btn--ghost" :class="{ 'tep-btn--on': showIntake }" title="Itemized intake: halvings and table rulings, applied in book order (resist → halve → temp HP)" @click="showIntake = !showIntake">Itemize intake</button>
      <button
        v-if="hasPcTargets"
        class="tep-btn tep-btn--ghost"
        title="Ask the owning player(s) to spend a healing surge — they get an actionable prompt"
        @click="emit('prompt-surge')"
      >Prompt surge</button>
      <button class="tep-btn tep-btn--ghost" @click="emit('clear-effects')">Clear effects</button>
    </div>
    <div v-if="showIntake" class="tep-intake">
      <label class="tep-check"><input v-model="halveOnce" type="checkbox" /> Halve damage (form / half-on-miss)</label>
      <label class="tep-check"><input v-model="halveTwice" type="checkbox" /> Halve again (Insubstantial)</label>
      <div class="tep-extra">
        <input v-model="extraLabel" type="text" placeholder="Extra reduction (label)" class="tep-extra-label" />
        <input v-model.number="extraValue" type="number" min="0" placeholder="0" class="tep-extra-val" />
      </div>
      <div class="tep-intake-hint">Known resistances, vulnerabilities, and temp HP apply automatically — book order: resist → halve → temp HP.</div>
    </div>
    <!-- 5q7iSrscb83CUyYVhOXR #9: a grab bar along the foot as well as the heading. -->
    <div class="float-grip" title="Drag to move the Targets panel" aria-hidden="true" @pointerdown="onGrab">⠿</div>
  </div>
</template>

<style scoped>
.float-grip {
  position: sticky; bottom: -10px; z-index: 2; flex-shrink: 0;
  margin: 8px -10px -10px; min-height: 16px;
  display: flex; align-items: center; justify-content: center;
  font-size: var(--text-xs); opacity: 0.6; cursor: grab; user-select: none; touch-action: none;
  background: var(--bg-card, #1a1d24); border-top: 1px solid var(--border-color, #333); border-radius: 0 0 10px 10px;
}
.float-grip:active { cursor: grabbing; }
@media (pointer: coarse) { .float-grip { min-height: 44px; } }
@media (max-width: 767px) { .float-grip { display: none; } }
.tep {
  position: absolute;
  /* S9 (C2, 1QSQsD6e): the default corner is the map's bottom-left, clear of the sidebar whose first panel
     it used to cover; the eyebrow drags it anywhere and the spot is kept. */
  bottom: 16px;
  left: 12px;
  z-index: 60;
  width: 300px;
  max-height: calc(100% - 70px);
  overflow-y: auto;
  background: var(--bg-card, #1a1d24);
  border: 1px solid var(--border-color, #333);
  border-radius: var(--border-radius-md);
  box-shadow: 0 8px 32px rgba(0, 0, 0, 0.5);
  padding: 10px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.tep--moved { bottom: auto; }
.tep-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.tep-grip { cursor: grab; user-select: none; touch-action: none; }
.tep-grip:active { cursor: grabbing; }
.tep-grip-hint { opacity: 0.5; font-size: var(--text-base); }
.tep-title {
  flex: 1; min-width: 0;
  font-size: var(--text-3xs); font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase;
  color: var(--text-muted, #a2a2a0);
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.tep-x {
  background: none; border: none; color: var(--text-muted, #888);
  cursor: pointer; font-size: var(--text-base); padding: 4px;
}
.tep-x:hover { color: var(--text-primary, #e8e8e8); }

/* The rows: one card per target, the delve's shape. */
.tep-rows { display: flex; flex-direction: column; gap: 6px; }
.tep-one { margin-bottom: 4px; }
.tep-row-card {
  border: 1px solid rgba(255, 255, 255, 0.12); border-left-width: 3px; border-radius: var(--border-radius);
  padding: 6px 8px; background: rgba(255, 255, 255, 0.04);
}
.tep-row-card--enemy { border-left-color: rgba(224, 82, 82, 0.75); }
.tep-row-card--party { border-left-color: rgba(91, 189, 114, 0.75); }
.tep-row-head { display: flex; align-items: baseline; gap: 6px; }
.tep-row-name { flex: 1; min-width: 0; font-weight: 700; font-size: var(--text-sm); color: var(--text-primary, #e8e8e8); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tep-row-wound { font-size: var(--text-2xs); white-space: nowrap; color: var(--text-secondary, #ccc); }
.tep-row-wound--bloodied { color: #e0a350; }
.tep-row-wound--down { color: #e8917c; }
.tep-row-hp { font-weight: 700; }
.tep-row-kind { font-size: var(--text-2xs); color: var(--text-muted, #999); margin-top: 2px; }
.tep-row-conds { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; }
.tep-row-none { font-size: var(--text-2xs); color: var(--text-muted, #777); margin-top: 3px; }
.tep-cond {
  display: inline-flex; align-items: center; gap: 4px;
  font-size: var(--text-2xs); padding: 1px 6px; border-radius: var(--border-radius-sm);
  border: 1px solid rgba(255, 255, 255, 0.25); color: var(--text-secondary, #ddd);
}
.tep-cond--mark { border-color: rgba(224, 181, 102, 0.6); color: var(--accent-gold); }
.tep-cond-dur { opacity: 0.75; margin-left: 3px; }
.tep-cond-x { background: none; border: none; color: inherit; opacity: 0.55; cursor: pointer; font-size: var(--text-3xs); padding: 0 2px; }
.tep-cond-x:hover { opacity: 1; color: #e8917c; }

.tep-row { display: flex; gap: 6px; }
.tep-amount {
  width: 72px; background: var(--bg-primary);
  border: 1px solid var(--border-color, #3a3d45); border-radius: var(--border-radius);
  color: var(--text-primary, #e8e8e8); padding: 6px 8px; font-size: var(--text-base);
}
.tep-type {
  flex: 1; min-width: 0; background: var(--bg-primary);
  border: 1px solid var(--border-color, #3a3d45); border-radius: var(--border-radius);
  color: var(--text-primary, #e8e8e8); font-size: var(--text-sm); padding: 4px 6px;
}

.tep-actions { display: flex; gap: 6px; flex-wrap: wrap; }
/* The three verbs get the room a user asked for. */
.tep-actions--main { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
.tep-actions--main .tep-btn { min-height: 40px; font-size: var(--text-sm); font-weight: 600; }
.tep-btn {
  flex: 1; min-width: 0; white-space: nowrap;
  background: var(--bg-surface, #22252d); color: var(--text-primary, #e8e8e8);
  border: 1px solid var(--border-color, #3a3d45); border-radius: var(--border-radius);
  font-size: var(--text-xs); padding: 7px 6px; cursor: pointer; min-height: 36px;
}
.tep-btn:hover { border-color: var(--accent, #7b5ea7); background: var(--bg-hover, #2a2d35); }
.tep-btn--dmg { border-color: #a55; background: rgba(224, 82, 82, 0.18); }
.tep-btn--dmg:hover { border-color: #e77; }
.tep-btn--heal { border-color: var(--accent-green); background: rgba(91, 189, 114, 0.16); }
.tep-btn--heal:hover { border-color: #6c6; }
.tep-btn--ghost { background: none; }
.tep-btn--on { border-color: var(--accent, #7b5ea7); color: var(--accent, #7b5ea7); }
.tep-btn--add { display: flex; align-items: center; justify-content: space-between; padding: 7px 10px; }
.tep-btn--cancel { flex: 0 0 auto; background: rgba(224, 82, 82, 0.3); border-color: var(--accent-red); color: #fff; }
.tep-caret { opacity: 0.6; }
.tep-intake {
  display: flex; flex-direction: column; gap: 5px;
  border: 1px dashed var(--border-color, #333); border-radius: var(--border-radius);
  padding: 7px 8px; margin: 4px 0;
}
.tep-check { display: flex; align-items: center; gap: 6px; font-size: var(--text-xs); color: var(--text-secondary, #ccc); min-height: 28px; }
.tep-extra { display: flex; gap: 5px; }
.tep-extra-label { flex: 1; min-width: 0; font-size: var(--text-2xs); padding: 4px 6px; background: var(--bg-hover); border: 1px solid var(--border-color, #333); border-radius: var(--border-radius-sm); color: inherit; }
.tep-extra-val { width: 56px; font-size: var(--text-2xs); padding: 4px 6px; background: var(--bg-hover); border: 1px solid var(--border-color, #333); border-radius: var(--border-radius-sm); color: inherit; }
.tep-intake-hint { font-size: var(--text-3xs); color: var(--text-muted, #999); line-height: 1.35; }

@media (max-width: 767px) {
  .tep { top: auto; bottom: 60px; right: 8px; left: 8px; width: auto; max-height: 55vh; }
  .tep-grip { cursor: default; }
  .tep-grip-hint { display: none; }
}
</style>
