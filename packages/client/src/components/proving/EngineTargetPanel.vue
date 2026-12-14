<script setup lang="ts">
/**
 * EngineTargetPanel — "what you have marked" (ENCOUNTER-ENGINE-PLAN §3.17).
 *
 * Right side of the map. One card per marked target with the engine's own
 * pre-roll reasoning: the attack bonus and its terms, cover/concealment/CA
 * with the reasons behind them, marks, designations, wound state, and the
 * per-target conditionals as ✓/✗ (the engine decided) or a tri-state control
 * (only the player can know). Enemy defenses stay hidden — "vs AC", never
 * the number — because the model itself withholds them.
 *
 * Replaces the token-popup wall of chips. No Apply button lives here: the
 * Roll button hands the command to the engine and the events do the rest.
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { clampPanelPosition, keepPanelInView, samePanelPoint } from '../../utils/floatingPanel.js';
import type { DefenseKey } from '@heroic4e/shared/combat/types.js';
import { primaryButtonState, type TargetCard, type TargetPanelModel, type TargetPreviewModel } from './engineUi.js';
import CreatureNowCard from './CreatureNowCard.vue';
import MiscRollFields from '../common/MiscRollFields.vue';
import type { CreatureNow } from './creatureNow.js';
import { foldedTargetsLine } from './routeUx1105.js';

const props = defineProps<{
  model: TargetPanelModel;
  /** A command is in flight: every button that would send another is off. */
  busy?: boolean;
  /** 0.8.351 (O-FLOW-UX, a user's NrlHWRwA): a creature opened to look at — no card primed, nothing marked. Shown first,
   *  with Mark as target and ✕; absent when it is already one of the marked targets. */
  look?: CreatureNow | null;
  /** 0.8.351 (O-ROUTE-UX): a phone — the panel folds into the bottom stack instead of taking its own band of the map. */
  compact?: boolean;
  /** 0.8.351 (O-ROUTE-UX): on a phone, folded to one line (the card, the count, the primary button). VttPage owns it. */
  folded?: boolean;
}>();

const emit = defineEmits<{
  (e: 'roll'): void;
  (e: 'remove', id: string): void;
  (e: 'clear'): void;
  (e: 'toggle-conditional', targetId: string, id: string, state: 'auto' | 'on' | 'off'): void;
  (e: 'place-template'): void;
  /** Update 1 (S4): the augment tier the seat picked, in power points (0 = the card as printed). 0.8.330: `from` = the
   *  card whose stance grants the picked augmentation (a Battlemind aspect), null for the card's own tier. */
  (e: 'pick-augment', cost: number, from: string | null): void;
  /** 0.8.331: the hand a basic attack is made with, when both can make it. */
  (e: 'pick-weapon', hand: 'main' | 'offHand'): void;
  /** U-FLOW (NrlHWRwA): open the by-hand tools on this creature (the delve's manual floor). */
  (e: 'by-hand', id: string, name: string): void;
  /** 0.8.351 (F-MISC): the misc numbers for the next roll changed. */
  (e: 'misc', attack: number, damage: number): void;
  /** 0.8.351 (F-MISC): open "Misc defense…" on this creature. */
  (e: 'misc-defense', id: string, name: string): void;
  /** 0.8.351 (O-FLOW-UX): the looked-at creature becomes a marked target; or the look is put away. */
  (e: 'mark', id: string): void;
  (e: 'unlook'): void;
  /** 0.8.351 (O-ROUTE-UX): the phone line opened (false) or folded again (true). */
  (e: 'fold', folded: boolean): void;
}>();

/** 0.8.351: the look card, unless the creature is already a marked target (its card below says the same, and more). */
const lookCard = computed(() => (props.look && !props.model.targets.some(t => t.id === props.look!.id) ? props.look : null));

/** U-FLOW: the primary button as one state machine — Choose targets (off, with the reason), the roll, or busy. */
const primary = computed(() => primaryButtonState({ canRoll: props.model.canRoll, whyNot: props.model.whyNot, rollLabel: props.model.rollLabel }, !!props.model.power, !!props.busy));

/** The one target surface's creature: the panel's card as the plain model (older models carry no `now`). */
function nowOf(t: TargetCard): CreatureNow {
  return t.now ?? {
    id: t.id, name: t.name, side: t.side, wound: t.wound,
    ...(t.hp != null && t.maxHp != null ? { hp: t.hp, maxHp: t.maxHp } : {}),
    markedBy: t.markedBy, designations: t.designations,
    effects: t.conditions.map(label => ({ label, clock: null, source: null })),
  };
}

const TRI_STATES = ['auto', 'on', 'off'] as const;

const DEFENSE_LABEL: Record<DefenseKey, string> = {
  ac: 'AC', fort: 'Fort', ref: 'Ref', will: 'Will',
};

const isEmpty = computed(() => !props.model.power && props.model.targets.length === 0 && !lookCard.value);
/** Only the look card is up: no power header, no footer, no "Tap targets" line. */
const lookOnly = computed(() => !!lookCard.value && !props.model.power && props.model.targets.length === 0);
/** 0.8.351 (O-ROUTE-UX): the phone's one-line Targets band. */
const showFolded = computed(() => !!props.compact && !!props.folded && !isEmpty.value);
const foldLine = computed(() => foldedTargetsLine(props.model, lookCard.value?.name ?? null));

/** The reason the picked tier is out of reach, so the seat reads it once instead of hunting tooltips. */
const augmentWhy = computed(() => props.model.augment?.tiers.find(t => t.chosen && !t.enabled)?.why ?? null);

function signed(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

function defenseLabel(key: DefenseKey | null | undefined): string {
  return key ? DEFENSE_LABEL[key] : '';
}

// ── Roll breakdown (collapsed by default; the terms are the receipts) ─────
const openTerms = ref<Record<string, boolean>>({});
function toggleTerms(id: string): void {
  openTerms.value = { ...openTerms.value, [id]: !openTerms.value[id] };
}

// ── Per-target manual conditionals ────────────────────────────────────────
// Keyed by the conditional's own stable id — the key `manualOverrides` uses.
// (Before Session F this keyed by the label, so the override the page
// forwarded to the engine never matched any modifier and the toggle did
// nothing.) The panel holds the player's last choice optimistically until
// the next preview reflects it.
const manualState = ref<Record<string, 'auto' | 'on' | 'off'>>({});
watch(() => props.model.power?.id ?? null, () => { manualState.value = {}; openTerms.value = {}; });

function condKey(targetId: string, id: string): string {
  return `${targetId}::${id}`;
}
function condState(targetId: string, id: string): 'auto' | 'on' | 'off' {
  return manualState.value[condKey(targetId, id)] ?? 'auto';
}
function setCondState(targetId: string, id: string, state: 'auto' | 'on' | 'off'): void {
  manualState.value = { ...manualState.value, [condKey(targetId, id)]: state };
  emit('toggle-conditional', targetId, id, state);
}

// ── Badges ────────────────────────────────────────────────────────────────
interface Badge { text: string; tone: 'good' | 'bad'; title: string }

function badges(p: TargetPreviewModel): Badge[] {
  const out: Badge[] = [];
  if (p.ca) {
    out.push({
      text: 'CA',
      tone: 'good',
      title: p.caReasons.length
        ? `Combat advantage (+2): ${p.caReasons.join(', ')}`
        : 'Combat advantage (+2 to the attack)',
    });
  }
  if (p.cover === 'cover') out.push({ text: 'Cover', tone: 'bad', title: 'Target has cover (−2)' });
  else if (p.cover === 'superior') out.push({ text: 'Sup. cover', tone: 'bad', title: 'Target has superior cover (−5)' });
  if (p.concealment === 'partial') out.push({ text: 'Concealed', tone: 'bad', title: 'Target has concealment (−2)' });
  else if (p.concealment === 'total') out.push({ text: 'Total conc.', tone: 'bad', title: 'Target has total concealment (−5)' });
  return out;
}

// ── Drag to move (S9, C2 — NrlHWRwA, 1QSQsD6e: "pops up, covers panels, can't be moved") ──────────
// The panel drags by its eyebrow on a desktop; where it lands is remembered per device. A phone keeps the
// bands (nothing there is movable by design). Kept as a page offset so a reload puts it back.
const POS_KEY = 'h4e.delve.targetPanel.pos';
const dragPos = ref<{ left: number; top: number } | null>(null);
try {
  const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(POS_KEY) : null;
  if (raw) { const p = JSON.parse(raw) as { left: number; top: number }; if (Number.isFinite(p.left) && Number.isFinite(p.top)) dragPos.value = p; }
} catch { /* no storage: the default corner */ }
const panelStyle = computed(() => (dragPos.value ? { left: `${dragPos.value.left}px`, top: `${dragPos.value.top}px`, right: 'auto' } : {}));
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
  const el = (e.currentTarget as HTMLElement).closest('.etp') as HTMLElement | null;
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
  <div ref="rootEl" class="etp" :class="{ 'etp--busy': busy, 'etp--moved': !!dragPos, 'etp--folded': showFolded, 'etp--compact': compact }" :style="panelStyle" :aria-busy="busy ? 'true' : undefined">
    <!-- ── Empty ── -->
    <p v-if="isEmpty" class="etp-empty">Pick a power, then tap targets on the map.</p>

    <!-- 0.8.351 (O-ROUTE-UX): a phone with a card primed — one line in the bottom stack (the card, the count or what to do
         next, the primary button); a tap on the line opens the whole panel. Before, the panel took its own band of the map
         above the result banner. -->
    <div v-else-if="showFolded" class="etp-fold-line">
      <button type="button" class="etp-fold-open" data-testid="etp-fold" :title="`${foldLine.title} — open the Targets panel`" aria-expanded="false" @click="emit('fold', false)">
        <span class="etp-fold-title"><UiGlyph name="target" /> {{ foldLine.title }}</span>
        <span v-if="foldLine.sub" class="etp-fold-sub">{{ foldLine.sub }}</span>
        <span class="etp-fold-caret" aria-hidden="true">▴</span>
      </button>
      <button
        v-if="model.needsTemplate && !(model.maxTargets != null && model.targets.length > 0)"
        type="button" class="etp-btn etp-btn--primary" :disabled="busy" data-testid="etp-roll"
        @click="emit('place-template')"
      >{{ busy ? 'Working…' : 'Place' }}</button>
      <button
        v-else-if="!lookOnly"
        type="button" class="etp-btn etp-btn--primary" data-testid="etp-roll"
        :disabled="!primary.enabled" :data-state="primary.state" :title="primary.why ?? primary.label"
        @click="primary.enabled && emit('roll')"
      >{{ primary.state === 'ready' ? 'Roll' : primary.label }}</button>
    </div>

    <template v-else>
      <div class="etp-eyebrow etp-grip" title="Drag to move the Targets panel" @pointerdown="onGrab">
        <span>{{ lookOnly ? 'Looking at' : 'Targets' }}</span>
        <span class="etp-grip-hint" aria-hidden="true">⠿</span>
        <button v-if="compact" type="button" class="etp-x etp-fold-btn" data-testid="etp-fold" title="Fold the Targets panel to one line" aria-expanded="true" @click.stop="emit('fold', true)">▾</button>
        <button type="button" class="etp-x etp-close" title="Put the panel away (the marked targets stay)" aria-label="Close the Targets panel" @click.stop="lookOnly ? emit('unlook') : emit('clear')">✕</button>
      </div>
      <!-- 0.8.351 (O-FLOW-UX, a user's NrlHWRwA): a creature opened to look at, any time — no card primed, nothing marked. -->
      <div v-if="lookCard" class="etp-look" data-testid="creature-now">
        <CreatureNowCard :creature="lookCard" :removable="false" adjust-label="Adjust by hand…">
          <div class="etp-look-actions">
            <button v-if="lookCard.side !== 'party'" type="button" class="etp-btn etp-btn--ghost" title="Mark it as a target for the power you choose" @click="emit('mark', lookCard.id)">Mark as target</button>
            <button type="button" class="etp-btn etp-btn--ghost" data-testid="creature-look-close" title="Put the look away" @click="emit('unlook')">Close</button>
          </div>
          <template #adjust>
            <button type="button" class="etp-btn etp-btn--ghost etp-byhand" title="Apply a condition, damage, healing or temporary hit points by hand — for what the delve did not automate. The log says by hand." @click="emit('by-hand', lookCard.id, lookCard.name)">By hand… on {{ lookCard.name }}</button>
          </template>
        </CreatureNowCard>
      </div>
      <!-- ── Power header ── -->
      <div v-if="model.power" class="etp-head">
        <div class="etp-power" :title="model.power.name">{{ model.power.name }}</div>
        <div class="etp-meta">
          <span v-if="model.power.usage" class="etp-chip">{{ model.power.usage }}</span>
          <span v-if="model.power.action" class="etp-chip etp-chip--dim">{{ model.power.action }}</span>
          <span v-if="model.power.vs" class="etp-chip etp-chip--vs">vs {{ defenseLabel(model.power.vs) }}</span>
        </div>
        <div v-if="model.power.areaText || model.power.targetText" class="etp-sub">
          <template v-if="model.power.areaText">{{ model.power.areaText }}</template>
          <template v-if="model.power.areaText && model.power.targetText"> · </template>
          <template v-if="model.power.targetText">{{ model.power.targetText }}</template>
        </div>
      </div>

      <!-- Update 1 (S4, resource.powerPoints): the augment tier, picked before targeting. A tier the
           pool cannot pay for is shown greyed with the reason, never hidden. -->
      <div v-if="model.augment" class="etp-aug">
        <div class="etp-aug-head">
          Augment
          <span class="etp-dim">{{ model.augment.poolLabel }} {{ model.augment.have }} left</span>
        </div>
        <div class="etp-aug-tiers">
          <button
            v-for="t in model.augment.tiers" :key="`${t.cost}:${t.from ?? ''}`"
            type="button"
            class="etp-aug-tier"
            :class="{ 'etp-aug-tier--on': t.chosen, 'etp-aug-tier--off': !t.enabled }"
            :disabled="!t.enabled || busy"
            :aria-pressed="t.chosen"
            :title="t.why ?? `${t.label} — ${t.cost === 0 ? 'no power points' : `${t.cost} ${model.augment.poolLabel}`}`"
            @click="emit('pick-augment', t.cost, t.from ?? null)"
          >{{ t.label }}</button>
        </div>
        <div v-if="augmentWhy" class="etp-aug-why">{{ augmentWhy }}</div>
      </div>

      <!-- 0.8.331 (5q7iSrscb83CUyYVhOXR #15): the weapon a basic attack is made with; a choice when both
           hands can make it. -->
      <div v-if="model.weapon" class="etp-aug etp-weapon">
        <div class="etp-aug-head">Weapon <span class="etp-dim">{{ model.weapon.label }}</span></div>
        <div v-if="model.weapon.choices.length > 1" class="etp-aug-tiers">
          <button
            v-for="c in model.weapon.choices" :key="c.hand"
            type="button"
            class="etp-aug-tier"
            :class="{ 'etp-aug-tier--on': c.chosen }"
            :disabled="busy"
            :aria-pressed="c.chosen"
            :title="`${c.name} (${c.hand === 'main' ? 'main hand' : 'off hand'})`"
            @click="emit('pick-weapon', c.hand)"
          >{{ c.name }}</button>
        </div>
      </div>

      <p v-if="model.targets.length === 0 && !lookOnly" class="etp-empty etp-empty--tight">
        {{ model.needsTemplate ? 'Place the template on the map.' : 'Tap targets on the map.' }}
      </p>
      <!-- 0.8.317 (round 2): a "Melee or Ranged weapon" card thrown at a far target provokes — said before the pick. -->
      <p v-if="model.targets.length === 0 && model.provokeHint" class="etp-why etp-why--provoke">{{ model.provokeHint }}</p>

      <!-- ── Target cards ── -->
      <div class="etp-cards">
        <CreatureNowCard
          v-for="t in model.targets" :key="t.id"
          class="etp-card"
          :class="{ 'etp-card--illegal': !t.legal }"
          :creature="nowOf(t)"
          :warning="!t.legal ? t.whyNot : null"
          :caution="t.legal ? (t.provokes ?? null) : null"
          adjust-label="Adjust by hand…"
          @remove="emit('remove', $event)"
        >
          <!-- 0.8.348 (F-ALT): how high the target is, above the roll preview. -->
          <div v-if="t.altitude" class="etp-line etp-line--alt" title="Height above the ground">{{ t.altitude }}</div>
          <!-- 0.8.348 (U-ROUTE): hidden from the acting hero, or from others of the party. -->
          <div v-if="t.hiddenLine" class="etp-line etp-line--hidden" data-testid="target-hidden-line">{{ t.hiddenLine }}</div>
          <!-- 0.8.353 (T-STACK): every other creature on this one's square — mark the one you meant. -->
          <div v-if="t.sameSquare?.length" class="etp-line etp-line--stack" data-testid="target-same-square">
            <span class="etp-dim">Same square:</span>
            <template v-for="o in t.sameSquare" :key="o.id">
              <span class="etp-stack-name">{{ o.name }}<span v-if="o.wound" class="etp-dim"> ({{ o.wound }})</span></span>
              <button v-if="!o.marked" type="button" class="etp-btn etp-btn--ghost etp-stack-mark" :title="`Mark ${o.name} as a target too`" @click="emit('mark', o.id)">Mark</button>
            </template>
          </div>
          <!-- 0.8.353 (O-CONJ-D): a conjuration target — what a blow does to it, about how much this hit deals. -->
          <div v-if="t.conjurationNote" class="etp-line" data-testid="target-conjuration-note">{{ t.conjurationNote }}</div>

          <!-- ── Pre-roll preview ── -->
          <template v-if="t.preview">
            <div class="etp-atk">
              <button
                type="button"
                class="etp-bonus"
                :aria-expanded="openTerms[t.id] === true"
                :title="openTerms[t.id] ? 'Hide the breakdown' : 'Show how this bonus is built'"
                @click="toggleTerms(t.id)"
              >
                <b>{{ signed(t.preview.attackBonus) }}</b>
                <span class="etp-dim"> vs {{ defenseLabel(t.preview.vs) }}</span>
                <span class="etp-caret" aria-hidden="true">{{ openTerms[t.id] ? '▴' : '▾' }}</span>
              </button>
              <span v-if="t.preview.hitOn != null" class="etp-hiton">hits on {{ t.preview.hitOn }}+</span>
            </div>

            <div v-if="openTerms[t.id]" class="etp-terms">
              <div v-for="(term, i) in t.preview.terms" :key="`t${i}`" class="etp-term">
                <span class="etp-term-label">{{ term.label }}</span>
                <span class="etp-term-val">{{ signed(term.value) }}</span>
              </div>
            </div>

            <div v-if="badges(t.preview).length" class="etp-badges">
              <span
                v-for="(b, i) in badges(t.preview)" :key="`b${i}`"
                class="etp-badge"
                :class="`etp-badge--${b.tone}`"
                :title="b.title"
              >{{ b.text }}</span>
            </div>

            <div v-if="t.preview.conditionals.length" class="etp-cnds">
              <div v-for="(c, i) in t.preview.conditionals" :key="c.id || `cn${i}`" class="etp-cnd" :title="c.reason">
                <span class="etp-cnd-label">
                  {{ c.label }}<span v-if="c.value" class="etp-cnd-val"> {{ signed(c.value) }}</span>
                </span>
                <span
                  v-if="c.applies !== 'manual'"
                  class="etp-mark"
                  :class="c.applies ? 'etp-mark--yes' : 'etp-mark--no'"
                  :aria-label="c.applies ? 'Applies' : 'Does not apply'"
                >{{ c.applies ? '✓' : '✗' }}</span>
                <span v-else class="etp-tri" role="group" :aria-label="`${c.label} — auto, on or off`">
                  <button
                    v-for="s in TRI_STATES" :key="s"
                    type="button"
                    class="etp-tri-btn"
                    :class="{ 'etp-tri-btn--on': condState(t.id, c.id) === s }"
                    :aria-pressed="condState(t.id, c.id) === s"
                    :title="s === 'auto' ? 'Let the engine decide' : s === 'on' ? 'Always apply' : 'Never apply'"
                    @click="setCondState(t.id, c.id, s)"
                  >{{ s === 'auto' ? 'Auto' : s === 'on' ? 'On' : 'Off' }}</button>
                </span>
              </div>
            </div>
          </template>
          <template #adjust>
            <button v-if="t.canEditMisc" type="button" class="etp-btn etp-btn--ghost etp-byhand" data-testid="etp-misc-defense" title="A standing bonus or penalty to its defenses, by hand (DM fiat) — in every attack against it until changed" @click="emit('misc-defense', t.id, t.name)">Misc defense… on {{ t.name }}</button>
            <button type="button" class="etp-btn etp-btn--ghost etp-byhand" title="Apply a condition, damage, healing or temporary hit points by hand — for what the delve did not automate. The log says by hand." @click="emit('by-hand', t.id, t.name)">By hand… on {{ t.name }}</button>
          </template>
        </CreatureNowCard>
      </div>

      <!-- 0.8.351 (F-MISC): the table's misc number for THIS roll — "by hand +2" in the roll and the log;
           both reset to 0 once the roll is made. -->
      <div v-if="model.misc && model.power" class="etp-misc">
        <MiscRollFields
          :attack="model.misc.attack" :damage="model.misc.damage" :disabled="busy" compact
          @update:attack="(v: number) => emit('misc', v, model.misc!.damage)"
          @update:damage="(v: number) => emit('misc', model.misc!.attack, v)"
        />
      </div>

      <!-- ── Footer ── -->
      <div v-if="!lookOnly" class="etp-foot">
        <button
          v-if="model.needsTemplate"
          type="button"
          class="etp-btn etp-btn--primary"
          :disabled="busy"
          :title="busy ? 'Working…' : 'Drop the burst or blast on the map — the engine picks up everything inside it'"
          @click="emit('place-template')"
        >{{ busy ? 'Working…' : 'Place template' }}</button>
        <!-- 0.8.290 (7FG3ENxW0rlMCtfOil89): a blast or burst whose target line COUNTS creatures
             ("One creature in the blast" — Death Angel) rolls from a tapped target too: the seat finds a
             placement that covers the pick. Placing the template by hand stays available beside it. -->
        <button
          v-if="!model.needsTemplate || (model.maxTargets != null && model.targets.length > 0)"
          type="button"
          class="etp-btn etp-btn--primary"
          :disabled="!primary.enabled"
          :data-state="primary.state"
          :title="primary.why ?? primary.label"
          @click="primary.enabled && emit('roll')"
        >{{ primary.label }}</button>
        <button type="button" class="etp-btn etp-btn--ghost" title="Drop every marked target" @click="emit('clear')">Clear</button>
      </div>
      <p v-if="!model.canRoll && model.whyNot && !lookOnly" class="etp-foot-why">{{ model.whyNot }}</p>
      <p v-if="model.approximate" class="etp-foot-note">Preview is approximate — the engine decides on the roll.</p>
      <!-- 5q7iSrscb83CUyYVhOXR #9: a grab bar along the foot as well as the heading. -->
      <div class="float-grip" title="Drag to move the Targets panel" aria-hidden="true" @pointerdown="onGrab">⠿</div>
    </template>
  </div>
</template>

<style scoped>
.float-grip {
  position: sticky; bottom: -10px; z-index: 2; flex-shrink: 0;
  margin: 8px -12px -10px; min-height: 16px;
  display: flex; align-items: center; justify-content: center;
  font-size: var(--text-xs); opacity: 0.6; cursor: grab; user-select: none; touch-action: none;
  background: rgba(20, 22, 28, 0.98); border-top: 1px solid rgba(255, 255, 255, 0.1); border-radius: 0 0 10px 10px;
}
.float-grip:active { cursor: grabbing; }
@media (pointer: coarse) { .float-grip { min-height: 44px; } }
@media (max-width: 767px) { .float-grip { display: none; } }
.etp {
  position: absolute;
  top: 56px;
  right: 12px;
  width: 300px;
  z-index: 40;
  max-height: calc(100vh - 240px);
  overflow-y: auto;
  background: rgba(20, 22, 28, 0.94);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: var(--border-radius-md);
  padding: 10px 12px;
  color: #e8e6df;
  font-size: var(--text-sm);
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(4px);
  scrollbar-width: thin;
}

.etp-empty { margin: 4px 2px; font-size: var(--text-xs); opacity: 0.55; line-height: 1.4; }
/* 0.8.351 (O-FLOW-UX): the look card's own two buttons under the "On it now" block. */
.etp-look-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 6px; }
.etp-empty--tight { margin: 8px 2px 2px; }

/* Eyebrow: which of the two panels you are looking at, at a glance. */
.etp-eyebrow {
  font-size: var(--text-3xs); text-transform: uppercase; letter-spacing: 0.08em;
  opacity: 0.45; margin-bottom: 4px;
}
/* S9 (C2): the eyebrow is the grip — drag it, the panel follows and remembers. */
.etp-grip { display: flex; align-items: center; gap: 6px; cursor: grab; opacity: 0.7; user-select: none; touch-action: none; }
.etp-grip:active { cursor: grabbing; }
.etp-grip-hint { font-size: var(--text-sm); opacity: 0.6; }
.etp-close { margin-left: auto; opacity: 0.8; }
.etp--moved { right: auto; }

/* ── Power header ── */
.etp-head { border-bottom: 1px solid rgba(255, 255, 255, 0.09); padding-bottom: 7px; }
.etp-power { font-weight: 700; font-size: var(--text-base); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.etp-meta { display: flex; gap: 5px; flex-wrap: wrap; margin-top: 4px; }
.etp-chip {
  font-size: var(--text-2xs); padding: 2px 7px; border-radius: 999px;
  background: rgba(255, 255, 255, 0.09); white-space: nowrap;
}
.etp-chip--dim { opacity: 0.65; }
.etp-chip--vs { background: rgba(143, 199, 255, 0.18); color: #cfe6ff; }
.etp-sub { font-size: var(--text-2xs); opacity: 0.62; margin-top: 4px; line-height: 1.35; }

/* ── Cards ── */
.etp-cards { display: flex; flex-direction: column; gap: 7px; margin-top: 8px; }
.etp-byhand { margin-top: 2px; font-size: var(--text-xs); padding: 4px 8px; }
.etp-card {
  border: 1px solid rgba(255, 255, 255, 0.12);
  border-left-width: 3px;
  border-radius: var(--border-radius);
  padding: 6px 8px;
  background: rgba(255, 255, 255, 0.04);
}
.etp-card--enemy { border-left-color: rgba(224, 82, 82, 0.75); }
.etp-card--party { border-left-color: rgba(91, 189, 114, 0.75); }
.etp-card--neutral { border-left-color: rgba(255, 255, 255, 0.3); }
.etp-card--illegal { opacity: 0.45; }

.etp-card-head { display: flex; align-items: center; gap: 6px; }
.etp-name { flex: 1; min-width: 0; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.etp-hp { font-size: var(--text-xs); font-weight: 700; white-space: nowrap; }
.etp-dim { opacity: 0.55; font-weight: 400; }

/* Augment picker (Update 1, S4) */
.etp-aug { margin: 6px 0 8px; padding: 6px 8px; border: 1px solid rgba(140, 110, 220, 0.35); border-radius: var(--border-radius-md); background: rgba(140, 110, 220, 0.1); }
.etp-aug-head { display: flex; justify-content: space-between; gap: 8px; font-size: var(--text-2xs); letter-spacing: 0.04em; text-transform: uppercase; opacity: 0.85; }
.etp-aug-tiers { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 5px; }
.etp-aug-tier { padding: 3px 8px; border: 1px solid rgba(255, 255, 255, 0.18); border-radius: 999px; background: rgba(255, 255, 255, 0.05); color: inherit; font: inherit; font-size: var(--text-xs); cursor: pointer; }
.etp-aug-tier--on { border-color: rgba(180, 150, 255, 0.85); background: rgba(140, 110, 220, 0.32); }
.etp-aug-tier--off { opacity: 0.4; cursor: not-allowed; }
.etp-aug-why { margin-top: 4px; font-size: var(--text-2xs); opacity: 0.75; }
.etp-x {
  background: none; border: none; color: var(--text-secondary); cursor: pointer;
  font-size: var(--text-2xs); padding: 1px 3px; line-height: 1; flex-shrink: 0;
}
.etp-x:hover { color: #e8917c; }

.etp-pips { display: inline-flex; gap: 2px; flex-shrink: 0; }
.etp-pip { width: 7px; height: 7px; border-radius: 50%; background: rgba(255, 255, 255, 0.13); }
.etp-pip--lit.etp-pip--healthy { background: var(--accent-green); }
.etp-pip--lit.etp-pip--bloodied { background: #e8b93e; }
.etp-pip--lit.etp-pip--down { background: #cc2222; }
.etp-pip--dead { background: rgba(255, 255, 255, 0.22); }

.etp-why { margin-top: 4px; font-size: var(--text-2xs); color: #e8917c; line-height: 1.3; }
.etp-why--provoke { color: var(--accent-gold); }
.etp-line { margin-top: 4px; font-size: var(--text-2xs); }
.etp-line--dim { opacity: 0.65; }
.etp-line--mark { color: var(--accent-gold); }
.etp-line--alt { color: #8fc3e8; }
.etp-line--hidden { color: #c9b6f0; font-style: italic; }
.etp-line--stack { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; }
.etp-stack-name { font-weight: 600; }
.etp-stack-mark { padding: 1px 8px; font-size: var(--text-xs); }

.etp-conds { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 5px; }
.etp-cond {
  font-size: var(--text-2xs); padding: 1px 6px; border-radius: var(--border-radius-sm);
  border: 1px solid rgba(255, 255, 255, 0.2); opacity: 0.85;
}

/* ── Preview ── */
.etp-atk { display: flex; align-items: center; gap: 8px; margin-top: 6px; }
.etp-bonus {
  background: rgba(255, 255, 255, 0.07);
  border: 1px solid rgba(255, 255, 255, 0.18);
  border-radius: var(--border-radius); color: inherit; cursor: pointer;
  font-size: var(--text-sm); padding: 2px 8px; white-space: nowrap;
}
.etp-bonus:hover { background: rgba(255, 255, 255, 0.13); }
.etp-caret { opacity: 0.5; margin-left: 4px; font-size: var(--text-2xs); }
.etp-hiton { font-size: var(--text-2xs); color: #a9dd94; }

.etp-terms {
  margin-top: 5px; padding: 5px 7px; border-radius: var(--border-radius);
  background: rgba(0, 0, 0, 0.28); font-size: var(--text-2xs);
}
.etp-term { display: flex; justify-content: space-between; gap: 8px; padding: 1px 0; }
.etp-term-label { opacity: 0.7; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.etp-term-val { font-weight: 700; flex-shrink: 0; }

.etp-badges { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 5px; }
.etp-badge { font-size: var(--text-3xs); padding: 1px 6px; border-radius: var(--border-radius-sm); border: 1px solid; white-space: nowrap; }
.etp-badge--good { border-color: rgba(140, 210, 120, 0.55); color: #b7e2a6; }
.etp-badge--bad { border-color: rgba(224, 82, 82, 0.5); color: #f0b3a6; }

.etp-cnds { margin-top: 5px; }
.etp-cnd { display: flex; align-items: center; gap: 6px; margin: 3px 0; }
.etp-cnd-label { flex: 1; min-width: 0; font-size: var(--text-2xs); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.etp-cnd-val { color: var(--accent-blue); font-weight: 700; }
.etp-mark { font-size: var(--text-xs); width: 14px; text-align: center; flex-shrink: 0; }
.etp-mark--yes { color: #a9dd94; }
.etp-mark--no { color: #e8917c; opacity: 0.75; }
.etp-tri { display: inline-flex; flex-shrink: 0; border: 1px solid rgba(255, 255, 255, 0.18); border-radius: var(--border-radius); overflow: hidden; }
.etp-tri-btn {
  background: none; border: none; color: var(--text-secondary); cursor: pointer;
  font-size: var(--text-3xs); padding: 2px 5px; line-height: 1.5;
  border-right: 1px solid rgba(255, 255, 255, 0.12);
}
.etp-tri-btn:last-child { border-right: none; }
.etp-tri-btn:hover { background: rgba(255, 255, 255, 0.08); }
.etp-tri-btn--on { background: rgba(143, 199, 255, 0.22); color: #cfe6ff; }

/* 0.8.351 (F-MISC): the misc numbers for the next roll. */
.etp-misc { margin-top: 8px; padding-top: 6px; border-top: 1px solid rgba(255, 255, 255, 0.09); }

/* ── Footer ── */
.etp-foot { display: flex; align-items: center; gap: 8px; margin-top: 9px; }
.etp-btn {
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.18);
  color: inherit; border-radius: var(--border-radius); padding: 5px 12px;
  cursor: pointer; font-size: var(--text-sm); font-weight: 600; flex: 1;
}
.etp-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.16); }
.etp-btn:disabled { opacity: 0.45; cursor: default; }
.etp-btn--primary { background: #3f6fae; border-color: var(--accent-blue); }
.etp-btn--primary:hover:not(:disabled) { background: var(--accent-blue); }
.etp-btn--ghost { background: none; border-color: transparent; opacity: 0.75; flex: none; font-weight: 400; }
.etp-foot-why { margin: 5px 2px 0; font-size: var(--text-2xs); color: #e8917c; line-height: 1.3; }
.etp-foot-note { margin: 5px 2px 0; font-size: var(--text-2xs); opacity: 0.5; line-height: 1.3; }

/* ── Phone (PLAYER-EXPERIENCE §8/§9: legible at the tightest size, and
      nothing under the panels unreachable) ──────────────────────────────
   The map area is the containing block, so 100%/38%/62% here are the map,
   not the window — the top bar, the power bar and the tab bar are already
   out of it. The four delve surfaces share the map as bands, bottom-up:

       8 …  48px    the Actor strip   (bottom 8, 40 tall)
      56 … 168px    the action banner (bottom 56, max 112)
     176 … 38%+14   the Target panel  (bottom 176, capped so it stops here)
       8 …  38%+8   the HUD           (top 8, from the other end)

   The Target panel's cap is written as `62% − 190px` so its top lands 6px
   under the HUD's floor at EVERY map height — the two never race. Verified
   at 390×844 (iPhone 14) and 360×740. */
@media (max-width: 767px) {
  .etp {
    left: 8px; right: 8px; top: auto; bottom: 176px;
    width: auto; font-size: var(--text-xs);
    max-height: max(120px, calc(62% - 190px));
    padding: 8px 10px;
    overscroll-behavior: contain;
  }
  /* Thumb-sized controls (the tri-state and ✕ are 12px targets on desktop). */
  .etp-x { padding: 6px 8px; font-size: var(--text-sm); }
  .etp-tri-btn { padding: 5px 8px; font-size: var(--text-2xs); }
  .etp-bonus { padding: 5px 10px; }
  .etp-foot { position: sticky; bottom: -8px; padding-bottom: 2px; background: linear-gradient(to top, rgba(20, 22, 28, 0.98) 70%, transparent); }
  .etp-btn { padding: 8px 12px; min-height: 40px; }
  /* 0.8.351 (O-ROUTE-UX): opened from the phone line, the panel sits above the notes line too.
     0.8.353 (O-FLOW-UX2): and it takes the bottom stack's one row (T-TOUCH2's rule) — right on the hero strip, where the
     folded line was — instead of floating at 176px with a band of map under it: on a Pixel-sized screen the open map
     with the panel opened went from 23% to about 37%. */
  .etp.etp--compact { bottom: calc(56px + var(--delve-notes-h, 0px)); }
  /* Folded: one line in the bottom stack, right above the notes line (or the hero strip); the banner sits above it
     (VttPage sets --delve-targets-h). */
  .etp.etp--folded {
    bottom: calc(56px + var(--delve-notes-h, 0px)); max-height: none; overflow: hidden;
    padding: 3px 6px 3px 8px;
  }
  .etp-fold-line { display: flex; align-items: center; gap: 6px; min-height: 36px; }
  .etp-fold-open {
    flex: 1; min-width: 0; display: flex; align-items: baseline; gap: 6px;
    background: none; border: none; color: inherit; font: inherit; text-align: left; padding: 6px 2px; cursor: pointer;
  }
  .etp-fold-title { font-weight: 700; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 0 1 auto; }
  .etp-fold-sub { opacity: 0.7; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 1 1 auto; font-size: var(--text-2xs); }
  .etp-fold-caret { opacity: 0.6; flex: none; }
  .etp-fold-line .etp-btn { flex: none; min-height: 36px; padding: 4px 12px; }
}
</style>
