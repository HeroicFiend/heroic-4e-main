<script setup lang="ts">
/**
 * TokenInfoPopup — Tap-to-view overlay for token details on mobile.
 *
 * Shows all active conditions, HP, marks, and alignment in readable text.
 * Appears when tapping a token (since ring segments may be too small to read on phone).
 */
import { computed, ref, onMounted, onBeforeUnmount, nextTick, watch } from 'vue';
import { clampPanelPosition, keepPanelInView, samePanelPoint } from '../../utils/floatingPanel.js';
import type { MapToken, TokenAlignment } from '../../engine/types.js';
import type { TokenVisualState } from '../../composables/useTokenVisuals.js';
import { CONDITIONS_4E, DESIGNATION_CONDITIONS } from '../../data/conditions4e.js';
import { hpBarSegments } from '../../utils/hpBarSegments.js';
import { DERIVED_STATES } from '../../utils/conditionTiming.js';
import { DEFENSE_KEYS, DEFENSE_SHORT, numberWithParts, type CurrentDefenses } from '../../utils/currentDefenses.js';
import HpAdjustRow from './HpAdjustRow.vue';
import { DM_MOVE_HINT, DM_MOVE_LABEL, type DmCreatureTools, type DmMoveChoice } from '../../utils/dmCreatureMove.js';
import {
  creatureFacts, creatureView, isSecretKeeper, knowledgeHint, REVEAL_PARTS, shownFacts, type CreatureNaming, type CreatureReveal, type RevealPart,
} from '../../utils/creatureView.js';

const props = defineProps<{
  token: MapToken;
  visuals: TokenVisualState;
  isDm: boolean;
  /** Screen position to anchor the popup near the token. */
  anchorX: number;
  anchorY: number;
  /** 0.8.353 (V-PERM-C, decision 8): whether this viewer may see the token's hit point numbers (a hero: the DM, its
   *  own player, or everyone when the campaign shows party HP). Absent = the old rule (the DM or a player's token). */
  hpVisible?: boolean | null;
  /** 0.8.353 (V-PERM-C): a hero's state as the table sees it — "Bloodied", "Dying (unconscious)", its conditions. */
  stateWords?: readonly string[] | null;
  /** 0.8.363 (ItSEXW7T, WnFIAblZ; utils/creatureView): the campaign's Show Monster Names, for what the players know of a
   *  creature. Absent = the popup shows no reveal steps (a delve). */
  naming?: CreatureNaming | null;
  /** 0.8.365 (0CEZCxuG): this viewer may take a condition off this token — its own player, while the campaign
   *  lets players remove conditions from their own heroes. Each removal goes to the table log (the page's handler). */
  canRemoveConditions?: boolean;
  /** 0.8.365 (MqG1lVK8): the token's defenses now, after effects (VttPage currentDefensesOf — the numbers an
   *  attack is compared against); null when this viewer may not see them (a monster to a player) or in a delve. */
  defenses?: Partial<CurrentDefenses> | null;
  /** 0.8.366 (5fqCFbAg, 5V131eLp; 4YRbloIv; g5LRC5Yc): what the DM can do with this
   *  creature from the creature itself, in a by-hand fight and in one the table runs — how its next drag moves it, its
   *  hit points and temporary hit points, acting as a hero, its whole stat block. Null = not the DM (or a delve). */
  dmTools?: DmCreatureTools | null;
  /** 0.8.366 (aU27VzgN): the DM's offer to retrace this creature's movement on its latest turn — the words
   *  for it, whether the line is on the map now, whether any is kept. Null = not offered (a player, a delve). */
  lastMove?: { summary: string; shown: boolean; has: boolean } | null;
}>();

const emit = defineEmits<{
  (e: 'close'): void;
  /** 0.8.365 (0CEZCxuG): take this condition or effect off the token (and off its hero). */
  (e: 'remove-condition', tokenId: string, conditionId: string): void;
  /** Cycle the carried light source (0 = unlit). */
  (e: 'set-light', tokenId: string, radius: number): void;
  /** 0.8.363 (WnFIAblZ): the DM changes what the players know of this creature. */
  (e: 'set-reveal', tokenId: string, patch: CreatureReveal): void;
  (e: 'set-alias', tokenId: string, alias: string): void;
  /** 0.8.363 (ItSEXW7T): the DM shows or hides the name of every creature of this kind, or of every creature. */
  (e: 'reveal-kind', tokenId: string, show: boolean): void;
  (e: 'reveal-all', show: boolean): void;
  /** 0.8.363 (Discord Dec 1): the DM shows a creature placed hidden. */
  (e: 'show-token', tokenId: string): void;
  /** 0.8.366: the DM's tools on this creature (see `dmTools`). */
  (e: 'dm-move', tokenId: string, mode: DmMoveChoice): void;
  (e: 'dm-adjust', tokenId: string, kind: 'damage' | 'heal' | 'temp', amount: number): void;
  (e: 'dm-act-as', tokenId: string): void;
  (e: 'dm-stat-block', tokenId: string): void;
  /** 0.8.366 (aU27VzgN): show or hide this creature's last move on the map. */
  (e: 'toggle-last-move', tokenId: string): void;
}>();

// ── 0.8.363 (WnFIAblZ — "check-boxes on certain parts of a monster's stat block that would make that element
// visible to the players"): what the players know of this creature, in steps. A player reads the ticked parts here; the
// DM ticks them, names it for the players (an alias), and reads the monster-knowledge DCs beside the boxes.
// 0.8.365 (MqG1lVK8): the four defenses now, under the hit point bar; one changed by an effect is marked and
// says what changed it (on hover, and in the line under the row for a tap).
const defenseRow = computed(() => DEFENSE_KEYS.flatMap(k => {
  const n = props.defenses?.[k];
  return n ? [{ key: k, short: DEFENSE_SHORT[k], total: n.total, changed: n.parts.length > 0, why: `${DEFENSE_SHORT[k]} ${numberWithParts(n)}` }] : [];
}));
const defenseWhy = computed(() => defenseRow.value.filter(d => d.changed).map(d => d.why).join(' · '));

const secret = computed(() => !!props.naming && isSecretKeeper(props.token));
const view = computed(() => (props.naming ? creatureView({ isDm: props.isDm }, props.token, props.naming) : null));
const facts = computed(() => creatureFacts(props.token.monsterData));
const playerFacts = computed(() => (!props.isDm && secret.value && view.value ? shownFacts(facts.value, view.value.parts) : []));
const hint = computed(() => knowledgeHint(facts.value));
const aliasDraft = ref(props.token.alias ?? '');
watch(() => props.token.alias, (a) => { aliasDraft.value = a ?? ''; });
function commitAlias(): void {
  if ((aliasDraft.value.trim() || null) !== (props.token.alias ?? null)) emit('set-alias', props.token.id, aliasDraft.value);
}
function partOn(k: RevealPart): boolean { return props.token.reveal?.[k] === true; }
function togglePart(k: RevealPart): void { emit('set-reveal', props.token.id, { [k]: !partOn(k) }); }

/** PHB light sources: torch/lantern bright 5/10, sunrod 20. */
const LIGHT_STEPS = [
  { radius: 0, label: 'No light' },
  { radius: 5, label: 'Torch (5)' },
  { radius: 10, label: 'Lantern (10)' },
  { radius: 20, label: 'Sunrod (20)' },
];
function cycleLight() {
  const cur = props.token.lightRadius ?? 0;
  const idx = LIGHT_STEPS.findIndex(s => s.radius === cur);
  const next = LIGHT_STEPS[(idx + 1) % LIGHT_STEPS.length];
  emit('set-light', props.token.id, next.radius);
}
const lightLabel = () => LIGHT_STEPS.find(s => s.radius === (props.token.lightRadius ?? 0))?.label ?? `Light (${props.token.lightRadius})`;

// ── Floating behavior (MuDm1i0r) ──────────────────────
// The old full-screen backdrop ate every click, so the popup blocked the
// panels behind it and couldn't be moved. Now: events pass through
// everywhere except the popup itself, the header drags it, and the
// dragged spot persists — the popup reopens where the table put it.
const POS_KEY = 'h4e-token-popup-pos';
const dragPos = ref<{ x: number; y: number } | null>(null);
const popupEl = ref<HTMLElement | null>(null);
try {
  const saved = JSON.parse(localStorage.getItem(POS_KEY) ?? 'null') as { x: number; y: number } | null;
  if (saved && typeof saved.x === 'number' && typeof saved.y === 'number') dragPos.value = saved;
} catch { /* anchor fallback */ }

/** Clamp a candidate left/top so the popup's REAL rendered box (its CSS
 *  transform shifts it above-and-centered on the point) stays on screen —
 *  fixed-margin clamps let the header (the only drag handle) escape the
 *  viewport and the bad spot then persisted (pre-ship review). */
function clampPos(x: number, y: number): { x: number; y: number } {
  const el = popupEl.value;
  if (!el) return { x, y };
  const r = el.getBoundingClientRect();
  const cur = shownPos.value;
  const dx = r.left - cur.x, dy = r.top - cur.y;
  // 5q7iSrscb83CUyYVhOXR #9: the shared clamp — a card taller than the window keeps its header (the drag handle) in.
  const box = clampPanelPosition({ x: x + dx, y: y + dy }, { w: r.width, h: r.height }, { width: window.innerWidth, height: window.innerHeight }, 4);
  // 0.8.366 lane F2 (the verifier's item 8): never over the table's top bar and tools (the card had covered Maps and Add).
  const head = typeof document !== 'undefined' ? document.querySelector('.vtt-head') : null;
  const floor = head ? head.getBoundingClientRect().bottom + 4 : 0;
  const top = Math.max(box.y, Math.min(floor, window.innerHeight - 60));
  return { x: box.x - dx, y: top - dy };
}
/** An undragged card sits above its token; near the window's edge that spot is nudged in (not remembered). */
const anchorFix = ref<{ x: number; y: number } | null>(null);
const shownPos = computed(() => dragPos.value ?? anchorFix.value ?? { x: props.anchorX, y: props.anchorY });
function reclamp(): void {
  if (dragFrom) return;
  if (dragPos.value) {
    const to = clampPos(dragPos.value.x, dragPos.value.y);
    if (!samePanelPoint(to, dragPos.value)) dragPos.value = to;
    return;
  }
  const to = clampPos(props.anchorX, props.anchorY);
  anchorFix.value = samePanelPoint(to, { x: props.anchorX, y: props.anchorY }) ? null : to;
}
watch(() => [props.anchorX, props.anchorY], () => { anchorFix.value = null; void nextTick(reclamp); });
let stopKeeping: (() => void) | null = null;
let dragFrom: { px: number; py: number; x: number; y: number } | null = null;
function onDragStart(e: PointerEvent) {
  if ((e.button ?? 0) !== 0) return;
  const cur = shownPos.value;
  dragFrom = { px: e.clientX, py: e.clientY, x: cur.x, y: cur.y };
  // Capture so a fast drag off the window edge still delivers pointerup —
  // without it the move listener leaked and the popup chased the next
  // unrelated pointer.
  try { (e.currentTarget as Element | null)?.setPointerCapture?.(e.pointerId); } catch { /* inactive pointer */ }
  window.addEventListener('pointermove', onDragMove);
  window.addEventListener('pointerup', onDragEnd, { once: true });
  window.addEventListener('pointercancel', onDragEnd, { once: true });
}
function onDragMove(e: PointerEvent) {
  if (!dragFrom) return;
  dragPos.value = clampPos(dragFrom.x + e.clientX - dragFrom.px, dragFrom.y + e.clientY - dragFrom.py);
}
function onDragEnd() {
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointerup', onDragEnd);
  window.removeEventListener('pointercancel', onDragEnd);
  if (dragFrom && dragPos.value) {
    try { localStorage.setItem(POS_KEY, JSON.stringify(dragPos.value)); } catch { /* storage blocked */ }
  }
  dragFrom = null;
}
function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') emit('close');
}
onMounted(() => {
  window.addEventListener('keydown', onKey);
  // Re-clamp the restored position against the rendered box: a viewport
  // resize since last session can leave the saved spot off screen — and keep
  // it in when the window changes size or turns, or the card grows.
  stopKeeping = keepPanelInView(popupEl.value, reclamp);
});
onBeforeUnmount(() => {
  stopKeeping?.();
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('keydown', onKey);
});

/** Designations on this token, with who laid them. Reads activeConditions
 *  (which carry the source) rather than the ring list (which doesn't). */
const designations = computed(() =>
  (props.token.activeConditions ?? [])
    .filter(c => DESIGNATION_CONDITIONS[c.conditionId])
    .map(c => ({
      conditionId: c.conditionId,
      icon: CONDITIONS_4E[c.conditionId]?.icon ?? '◆',
      color: CONDITIONS_4E[c.conditionId]?.color ?? 'inherit',
      phrase: DESIGNATION_CONDITIONS[c.conditionId].phrase(c.source || 'someone'),
    })));

const hpPercent = computed(() => Math.round(props.visuals.hpPercent * 100));
/** 0.8.365 (v5GobxYW: "THP bar should be shown on the character pop-up panel like it is everywhere else"): the
 *  same bar as the token's and the status strip's (utils/hpBarSegments) — the hit points, then the temporary hit points
 *  in blue right after them, and "+N" beside the numbers. Shown only where the hit points are. */
const tempShown = computed(() => Math.max(0, Math.floor(props.token.tempHp ?? 0)));
const hpSeg = computed(() => hpBarSegments(props.token.currentHp, props.token.maxHp, props.token.tempHp));

const hpColor = computed(() => {
  if (props.visuals.isDead) return '#880000';
  if (hpPercent.value <= 25) return '#e05252';
  if (hpPercent.value <= 50) return '#d97706';
  return '#5bbd72';
});

const alignmentLabel = computed((): string => {
  const a = props.token.alignment ?? (props.token.isPlayerControlled ? 'ally' : 'enemy');
  const labels: Record<TokenAlignment, string> = {
    ally: 'Ally', enemy: 'Enemy', neutral: 'Neutral', controlled: 'Controlled',
  };
  return labels[a];
});

const ALIGNMENT_COLORS: Record<string, string> = {
  ally: '#44aa44', enemy: '#cc4444', neutral: '#ccaa44', controlled: '#4488cc',
};

const alignmentColor = computed(() => {
  const a = props.token.alignment ?? (props.token.isPlayerControlled ? 'ally' : 'enemy');
  return ALIGNMENT_COLORS[a] ?? '#888';
});

const showHp = computed(() => (typeof props.hpVisible === 'boolean' ? props.hpVisible : (props.isDm || props.token.isPlayerControlled)));
/** 0.8.353 (V-PERM-C): a hero's state words replace the HP badges (a hero at 0 is dying, not dead). */
const heroWords = computed(() => props.stateWords ?? null);

// Trap card (roadmap B4): trap tokens carry the trap-designer payload.
// DM-only — a revealed trap token shows players its NAME, never its DCs.
interface TrapCard {
  level: number;
  type: string;
  flavor: string;
  perception: string;
  disable: string;
  countermeasures: string;
  attacks: Array<{ trigger: string; vs: string; damageTier: string; effect: string }>;
}
const trapCard = computed((): TrapCard | null => {
  if (!props.isDm || !props.token.trapData) return null;
  try {
    const p = JSON.parse(props.token.trapData) as Record<string, unknown>;
    return {
      level: Number(p.level) || 1,
      type: p.type === 'hazard' ? 'Hazard' : 'Trap',
      flavor: String(p.flavor ?? ''),
      perception: String(p.perceptionTier ?? 'moderate'),
      disable: `${String(p.disableSkill ?? 'Thievery')} (${String(p.disableTier ?? 'moderate')} DC)`,
      countermeasures: String(p.countermeasures ?? ''),
      attacks: Array.isArray(p.attacks)
        ? (p.attacks as TrapCard['attacks']).map(a => ({
            trigger: String(a.trigger ?? ''), vs: String(a.vs ?? 'AC'),
            damageTier: String(a.damageTier ?? 'medium'), effect: String(a.effect ?? ''),
          }))
        : [],
    };
  } catch { return null; }
});
</script>

<template>
  <div class="popup-backdrop">
    <div
      ref="popupEl"
      class="popup"
      :style="{ left: shownPos.x + 'px', top: shownPos.y + 'px' }"
    >
      <!-- Header (drag handle) -->
      <div class="popup-header" @pointerdown.prevent="onDragStart">
        <span class="popup-name">{{ token.name }}</span>
        <span class="popup-alignment" :style="{ color: alignmentColor }">{{ alignmentLabel }}</span>
        <button class="popup-close" @pointerdown.stop @click="emit('close')">×</button>
      </div>

      <!-- HP -->
      <div v-if="showHp && token.currentHp != null" class="popup-hp">
        <div class="popup-hp-bar" :title="tempShown > 0 ? `${token.currentHp}/${token.maxHp} hit points and ${tempShown} temporary hit points` : undefined">
          <div class="popup-hp-fill" :class="{ 'popup-hp-fill--joined': tempShown > 0 }" :style="{ width: (tempShown > 0 ? hpSeg.hp * 100 : hpPercent) + '%', background: hpColor }"></div>
          <div v-if="tempShown > 0" class="popup-hp-temp" data-popup-temp-hp :style="{ left: hpSeg.hp * 100 + '%', width: hpSeg.temp * 100 + '%' }"></div>
        </div>
        <span class="popup-hp-text" :style="{ color: hpColor }">
          {{ token.currentHp }}/{{ token.maxHp }}<span v-if="tempShown > 0" class="popup-hp-temp-text" :title="`${tempShown} temporary hit points`">+{{ tempShown }}</span>
          <span v-if="!heroWords && visuals.isBloodied" class="popup-badge popup-badge--bloodied">Bloodied</span>
          <span v-if="!heroWords && visuals.isDead" class="popup-badge popup-badge--dead">Dead</span>
        </span>
      </div>
      <!-- 0.8.365 (MqG1lVK8): defenses now (after effects), under the hit point bar -->
      <div v-if="defenseRow.length" class="popup-defenses" data-testid="popup-defenses">
        <div class="popup-def-row">
          <span v-for="d in defenseRow" :key="d.key" class="popup-def" :class="{ 'popup-def--now': d.changed }" :title="d.why">
            <span class="popup-def-name">{{ d.short }}</span> <b>{{ d.total }}</b>
          </span>
        </div>
        <div v-if="defenseWhy" class="popup-def-why">{{ defenseWhy }}</div>
      </div>
      <!-- 0.8.366 (5fqCFbAg / 5V131eLp / g5LRC5Yc, 4YRbloIv): the DM's hand on this creature, on the
           creature itself — how its next drag moves it, its hit points (damage, healing, temporary hit points), acting as
           a hero, its whole stat block. In a by-hand fight and in one the table runs. -->
      <div v-if="dmTools" class="popup-section popup-dm" data-testid="popup-dm">
        <div class="popup-section-label">As the DM</div>
        <div class="popup-dm-moves" role="group" :aria-label="`How the next drag moves ${token.name}`">
          <span class="popup-dm-moves-label">Its next drag:</span>
          <button
            v-for="m in dmTools.moveChoices" :key="m" type="button" class="popup-dm-move"
            :class="{ on: (dmTools.moveArmed ?? '') === m }" :aria-pressed="(dmTools.moveArmed ?? '') === m"
            :title="DM_MOVE_HINT[m]" :data-testid="`popup-dm-move-${m}`"
            @pointerdown.stop @click="emit('dm-move', token.id, m)"
          >{{ DM_MOVE_LABEL[m] }}</button>
        </div>
        <HpAdjustRow v-if="dmTools.hp" class="popup-dm-hp" :for-name="token.name" testid="popup-dm-hp" @apply="(kind, n) => emit('dm-adjust', token.id, kind, n)" />
        <div v-if="dmTools.actAs || dmTools.statBlock" class="popup-dm-row">
          <button v-if="dmTools.actAs" type="button" class="popup-mini-btn" data-testid="popup-dm-act-as" @pointerdown.stop @click="emit('dm-act-as', token.id)">
            <UiGlyph name="drama" /> {{ dmTools.actAs === 'stop' ? `Stop acting as ${token.name}` : `Act as ${token.name}` }}
          </button>
          <button v-if="dmTools.statBlock" type="button" class="popup-mini-btn" data-testid="popup-dm-stat-block" @pointerdown.stop @click="emit('dm-stat-block', token.id)">
            <UiGlyph name="book-open" /> Whole stat block
          </button>
        </div>
      </div>

      <!-- 0.8.366 (aU27VzgN): the DM retraces this creature's movement on its latest turn — on request only -->
      <div v-if="lastMove" class="popup-section popup-last-move" data-testid="popup-last-move">
        <span class="popup-last-move-words">{{ lastMove.summary }}</span>
        <button
          v-if="lastMove.has" type="button" class="popup-mini-btn" :aria-pressed="lastMove.shown"
          data-testid="popup-last-move-toggle" @pointerdown.stop @click="emit('toggle-last-move', token.id)"
        ><UiGlyph name="route" /> {{ lastMove.shown ? 'Hide last move' : 'Show last move' }}</button>
      </div>

      <!-- 0.8.353 (V-PERM-C, decision 8): a hero's state as a tabletop shows it — words, never numbers -->
      <div v-if="heroWords && heroWords.length > 0" class="popup-section popup-hero-state" data-hero-state>
        <span v-for="w in heroWords" :key="w" class="popup-badge" :class="{ 'popup-badge--bloodied': w === 'Bloodied', 'popup-badge--dead': w === 'Dead' || w.startsWith('Dying') }">{{ w }}</span>
      </div>

      <!-- Carried light source (DM or the token's owner) -->
      <div v-if="isDm || token.isPlayerControlled" class="popup-section">
        <button class="popup-light-btn" :class="{ lit: (token.lightRadius ?? 0) > 0 }" @click="cycleLight">
          <UiGlyph name="lightbulb" /> {{ lightLabel() }}
        </button>
      </div>

      <!-- 0.8.363 (WnFIAblZ): what the players know of this creature — the parts the DM has revealed -->
      <div v-if="playerFacts.length > 0" class="popup-section popup-known" data-testid="popup-known">
        <div class="popup-section-label">What you know</div>
        <div v-for="f in playerFacts" :key="f.key" class="popup-known-row" :data-part="f.key">{{ f.text }}</div>
      </div>

      <!-- 0.8.363 (ItSEXW7T, WnFIAblZ): the DM decides what the players know, from the table -->
      <div v-if="isDm && secret && view" class="popup-section popup-reveal" data-testid="popup-reveal">
        <div class="popup-section-label">What the players know</div>
        <div v-if="token.hidden" class="popup-reveal-hidden">
          Hidden from the players: they see nothing of it.
          <button class="popup-mini-btn" data-testid="popup-show-token" @click="emit('show-token', token.id)"><UiGlyph name="eye" /> Show it</button>
        </div>
        <div class="popup-reveal-shown">They see it as <b data-testid="popup-players-see">{{ view.playersSee }}</b></div>
        <label class="popup-reveal-row">
          <input type="checkbox" :checked="view.named" data-testid="reveal-name" @change="emit('set-reveal', token.id, { name: !view.named })" />
          Its name ({{ token.name }})
        </label>
        <div class="popup-reveal-kind">
          <button class="popup-mini-btn" data-testid="reveal-kind-show" @click="emit('reveal-kind', token.id, true)">Name all of this kind</button>
          <button class="popup-mini-btn" data-testid="reveal-kind-hide" @click="emit('reveal-kind', token.id, false)">Hide all of this kind</button>
          <button class="popup-mini-btn" data-testid="reveal-all-show" @click="emit('reveal-all', true)">Name everyone</button>
          <button class="popup-mini-btn" data-testid="reveal-all-hide" @click="emit('reveal-all', false)">Hide everyone</button>
        </div>
        <label class="popup-reveal-alias">
          <span>Name it for the players</span>
          <input
            v-model="aliasDraft" class="popup-alias-input" maxlength="60" :placeholder="token.label || 'Creature A'"
            data-testid="reveal-alias" @keydown.enter="commitAlias" @blur="commitAlias"
          />
        </label>
        <label v-for="p in REVEAL_PARTS" :key="p.key" class="popup-reveal-row">
          <input type="checkbox" :checked="partOn(p.key)" :data-testid="`reveal-${p.key}`" @change="togglePart(p.key)" />
          {{ p.label }}
        </label>
        <p class="popup-reveal-hint" data-testid="reveal-hint">{{ hint }}</p>
      </div>

      <!-- DM notes (Roll20 token gmnotes and future annotations) -->
      <div v-if="isDm && token.gmNotes" class="popup-section popup-gmnotes">
        <div class="popup-gmnotes-label">DM notes</div>
        <div class="popup-gmnotes-text">{{ token.gmNotes }}</div>
      </div>

      <!-- Trap card (DM only) -->
      <div v-if="trapCard" class="popup-section popup-trap">
        <div class="popup-section-label"><UiGlyph name="triangle-alert" /> {{ trapCard.type }} · Level {{ trapCard.level }}</div>
        <p v-if="trapCard.flavor" class="popup-trap-flavor">{{ trapCard.flavor }}</p>
        <div class="popup-trap-row"><b>Spot:</b> Perception, {{ trapCard.perception }} DC</div>
        <div class="popup-trap-row"><b>Disable:</b> {{ trapCard.disable }}</div>
        <div v-for="(a, i) in trapCard.attacks" :key="i" class="popup-trap-attack">
          <div v-if="a.trigger" class="popup-trap-row"><b>Trigger:</b> {{ a.trigger }}</div>
          <div v-if="a.damageTier === 'none'" class="popup-trap-row"><b>Attack:</b> vs {{ a.vs }}, no damage{{ a.effect ? ` — ${a.effect}` : '' }}</div>
          <div v-else class="popup-trap-row"><b>Attack:</b> vs {{ a.vs }}, {{ a.damageTier }} damage{{ a.effect ? ` — ${a.effect}` : '' }}</div>
        </div>
        <div v-if="trapCard.countermeasures" class="popup-trap-row"><b>Countermeasures:</b> {{ trapCard.countermeasures }}</div>
        <p v-if="token.hidden" class="popup-trap-note">Hidden from players — reveal via the token's visibility toggle when sprung or spotted.</p>
      </div>

      <!-- Conditions -->
      <div v-if="visuals.conditionRings.length > 0" class="popup-section">
        <div class="popup-section-label">Conditions</div>
        <div class="popup-conds">
          <div
            v-for="ring in visuals.conditionRings"
            :key="ring.conditionId"
            class="popup-cond"
            :style="{ borderColor: ring.color }"
          >
            <span class="popup-cond-icon"><UiGlyph :glyph="ring.icon" /></span>
            <span class="popup-cond-name">{{ ring.name }}</span>
            <span v-if="ring.label" class="popup-cond-dur">{{ ring.label }}</span>
            <button
              v-if="canRemoveConditions && !DERIVED_STATES.has(ring.conditionId)"
              class="popup-cond-remove"
              type="button"
              data-testid="popup-remove-condition"
              :aria-label="`Remove ${ring.name}`"
              :title="`Remove ${ring.name} from ${token.name} (written in the table log)`"
              @pointerdown.stop
              @click="emit('remove-condition', token.id, ring.conditionId)"
            ><UiGlyph name="x" /></button>
          </div>
        </div>
        <template v-for="ring in visuals.conditionRings" :key="'eff-' + ring.conditionId">
          <div v-if="ring.effect" class="popup-cond-effect"><b>{{ ring.name }}:</b> {{ ring.effect }}</div>
        </template>
      </div>

      <!-- Designations (quarry / curse / oath) — the SOURCE is the point:
           the table needs to read "whose quarry" at a glance. -->
      <div v-if="designations.length > 0" class="popup-section">
        <div class="popup-section-label">Designated</div>
        <div v-for="d in designations" :key="d.conditionId" class="popup-designation">
          <span class="popup-designation-icon"><UiGlyph :glyph="d.icon" /></span>
          <span :style="{ color: d.color }">{{ d.phrase }}</span>
        </div>
      </div>

      <!-- Mark -->
      <div v-if="visuals.mark" class="popup-section">
        <div class="popup-section-label">Marked</div>
        <div class="popup-mark">
          <span class="popup-mark-shield"><UiGlyph name="shield" /></span>
          <span>Marked by <strong>{{ visuals.mark.markerName }}</strong></span>
          <span class="popup-mark-source">({{ visuals.mark.source }})</span>
        </div>
        <div class="popup-mark-effect">-{{ visuals.mark.penalty ?? 2 }} to attacks not targeting {{ visuals.mark.markerName }}</div>
      </div>

      <!-- Elevation -->
      <!-- 0.8.367 (lane C): up in the air is the token's altitude (both kinds of fight); burrowing its elevation. -->
      <div v-if="(token.altitude ?? 0) > 0 || (token.elevation ?? 0) !== 0" class="popup-section" data-testid="popup-height">
        <span class="popup-elevation">
          <template v-if="(token.altitude ?? 0) > 0 || (token.elevation ?? 0) > 0">Flying {{ Math.max(0, token.altitude ?? 0) + Math.max(0, token.elevation ?? 0) }} sq up</template>
          <template v-else>Burrowing {{ Math.abs(token.elevation ?? 0) }} sq</template>
        </span>
      </div>
      <!-- 5q7iSrscb83CUyYVhOXR #9: a grab bar along the foot as well as the header. -->
      <div class="popup-grip" title="Drag to move" aria-hidden="true" @pointerdown.prevent="onDragStart">⠿</div>
    </div>
  </div>
</template>

<style scoped>
.popup-backdrop {
  position: fixed; inset: 0; z-index: 50;
  /* Pass-through layer: the popup floats WITHOUT blocking the panels and
     map behind it (MuDm1i0r) — close via ×, Escape, or tapping another
     token. Only the popup itself takes pointer events. */
  pointer-events: none;
}

.popup {
  position: absolute;
  pointer-events: auto;
  transform: translate(-50%, -100%) translateY(-12px); /* Above the token */
  background: var(--bg-card, #1e2228);
  border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius-md);
  min-width: 200px;
  max-width: 300px;
  /* Never taller than the window: the card scrolls inside, so its header and foot grab bar both stay reachable. */
  max-height: calc(100vh - 8px);
  max-height: calc(100dvh - 8px);
  overflow-y: auto;
  box-shadow: 0 4px 16px rgba(0,0,0,0.5);
  z-index: 51;
}
.popup-grip {
  position: sticky; bottom: 0; z-index: 2;
  display: flex; align-items: center; justify-content: center;
  min-height: 16px; font-size: var(--text-xs); color: var(--text-muted, #888);
  cursor: move; user-select: none; touch-action: none;
  background: var(--bg-card, #1e2228); border-top: 1px solid var(--border-color, #333); border-radius: 0 0 8px 8px;
}
@media (pointer: coarse) { .popup-grip { min-height: 44px; } }

.popup-header {
  display: flex; align-items: center; gap: 6px;
  padding: 8px 10px; border-bottom: 1px solid var(--border-color, #333);
  cursor: move; user-select: none; touch-action: none;
}
.popup-name { font-weight: 700; font-size: var(--text-base); color: var(--text-primary, #e8e8e8); flex: 1; }
.popup-alignment { font-size: var(--text-2xs); font-weight: 600; text-transform: uppercase; }
.popup-close { background: none; border: none; color: var(--text-muted, #888); cursor: pointer; font-size: var(--text-lg); padding: 0 4px; }

.popup-hp { padding: 6px 10px; }
.popup-hp-bar { position: relative; height: 8px; background: var(--bg-active, #333); border-radius: var(--border-radius-sm); overflow: hidden; }
/* 0.8.366 (NnqkYsRn): a dark divider at the join and light stripes on the temporary hit points, so the
   two read apart without telling green from blue (0.8.365 dropped the outline that had parted them). */
.popup-hp-temp { position: absolute; top: 0; height: 100%; min-width: 3px; background: #4aa8ff; box-shadow: inset 2px 0 0 rgba(0, 0, 0, 0.85); background-image: repeating-linear-gradient(135deg, rgba(255, 255, 255, 0.3) 0 2px, transparent 2px 5px); border-radius: 0 var(--border-radius-sm) var(--border-radius-sm) 0; }
.popup-hp-temp-text { color: #7cc0ff; font-weight: 700; }
.popup-dm { display: grid; gap: 6px; }
.popup-dm-moves { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.popup-dm-moves-label { font-size: var(--text-2xs); color: var(--text-secondary); margin-right: 2px; }
.popup-dm-move {
  min-height: 28px; padding: 0 9px; border-radius: 999px; border: 1px solid var(--border-color); background: var(--bg-primary);
  color: var(--text-primary); font-size: var(--text-xs); cursor: pointer;
}
.popup-dm-move:hover { background: var(--bg-hover); }
.popup-dm-move.on { border-color: var(--accent-gold); background: var(--bg-active); font-weight: 700; }
.popup-dm-move:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.popup-dm-row { display: flex; flex-wrap: wrap; gap: 6px; }
.popup-last-move { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; }
.popup-last-move-words { flex: 1 1 140px; font-size: var(--text-xs); color: var(--text-secondary); }
@media (pointer: coarse) { .popup-dm-move { min-height: 40px; } }
.popup-hp-fill { height: 100%; border-radius: var(--border-radius-sm); transition: width 0.2s; }
/* 0.8.365 (NnqkYsRn): one bar — a straight join, the outer end rounded (on the blue). */
.popup-hp-fill--joined { border-radius: var(--border-radius-sm) 0 0 var(--border-radius-sm); }
.popup-hp-text { font-size: var(--text-sm); font-weight: 700; display: flex; align-items: center; gap: 4px; margin-top: 2px; }
.popup-defenses { padding: 0 10px 6px; }
.popup-def-row { display: flex; gap: 10px; font-size: var(--text-xs); color: var(--text-muted, #a2a2a0); }
.popup-def b { color: var(--text-primary, #e8e6e1); }
.popup-def--now b { color: var(--accent-gold, #c4a35a); }
.popup-def-why { margin-top: 2px; font-size: var(--text-3xs); color: var(--text-muted, #a2a2a0); }
.popup-badge { font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; padding: 0 4px; border-radius: var(--border-radius-sm); }
.popup-badge--bloodied { background: rgba(217,119,6,0.15); color: var(--accent-amber); }
.popup-badge--dead { background: rgba(136,0,0,0.2); color: #880000; }
.popup-hero-state { display: flex; flex-wrap: wrap; gap: 4px; }
.popup-hero-state .popup-badge { background: var(--bg-active, rgba(255,255,255,0.08)); color: var(--text-primary, #ddd); }
.popup-hero-state .popup-badge--bloodied { background: rgba(217,119,6,0.15); color: var(--accent-amber); }
.popup-hero-state .popup-badge--dead { background: rgba(136,0,0,0.2); color: var(--accent-red); }

.popup-section { padding: 6px 10px; border-top: 1px solid var(--border-color, #333); }
.popup-section-label { font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; color: var(--text-muted, #888); margin-bottom: 3px; }

.popup-light-btn {
  background: none; border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius);
  color: var(--text-secondary, #aaa); padding: 3px 10px; font-size: var(--text-xs); cursor: pointer;
}
.popup-light-btn.lit { color: var(--accent-gold, #c4a35a); border-color: var(--accent-gold, #c4a35a); }

.popup-trap { border-left: 2px solid var(--accent-gold, #c9a227); padding-left: 8px; }
.popup-trap .popup-section-label { color: var(--accent-gold, #c9a227); }
.popup-trap-flavor { margin: 0 0 4px; font-style: italic; font-size: var(--text-2xs); color: var(--text-secondary, #aaa); }
.popup-trap-row { font-size: var(--text-2xs); line-height: 1.45; }
.popup-trap-attack { margin-top: 3px; }
.popup-trap-note { margin: 4px 0 0; font-size: var(--text-3xs); color: var(--text-muted, #888); }

.popup-conds { display: flex; flex-wrap: wrap; gap: 3px; margin-bottom: 4px; }
.popup-cond {
  display: flex; align-items: center; gap: 3px; padding: 2px 6px; border-radius: var(--border-radius-sm);
  border: 1px solid; background: rgba(255,255,255,0.03); font-size: var(--text-2xs);
}
.popup-cond-icon { font-size: var(--text-xs); }
.popup-cond-remove {
  display: inline-flex; align-items: center; justify-content: center; margin-left: 2px; min-width: 22px; min-height: 22px;
  padding: 0; border: none; border-radius: var(--border-radius-sm); background: none; color: var(--text-muted, #999); cursor: pointer;
}
.popup-cond-remove:hover { color: var(--accent-red, #e05252); background: rgba(255,255,255,0.06); }
.popup-cond-name { font-weight: 600; color: var(--text-primary, #e8e8e8); }
.popup-cond-dur { font-size: var(--text-2xs); color: var(--text-secondary, #bbb); }

.popup-cond-effect { font-size: var(--text-2xs); color: var(--text-muted, #999); line-height: 1.4; margin-bottom: 2px; }

.popup-designation { display: flex; align-items: center; gap: 5px; font-size: var(--text-xs); font-weight: 600; }
.popup-designation-icon { font-size: var(--text-base); }
.popup-mark { display: flex; align-items: center; gap: 4px; font-size: var(--text-xs); color: var(--text-primary, #e8e8e8); }
.popup-mark-shield { font-size: var(--text-base); }
.popup-mark-source { font-size: var(--text-2xs); color: var(--text-muted, #888); }
.popup-mark-effect { font-size: var(--text-2xs); color: #4488cc; margin-top: 2px; }

.popup-elevation { font-size: var(--text-xs); color: var(--text-muted, #888); }

/* 0.8.363 (WnFIAblZ): what the players know */
.popup-known-row { font-size: var(--text-xs); color: var(--text-primary, #e8e8e8); line-height: 1.45; }
.popup-reveal-shown, .popup-reveal-hidden { font-size: var(--text-xs); color: var(--text-secondary, #bbb); margin-bottom: 4px; }
.popup-reveal-row { display: flex; align-items: center; gap: 6px; font-size: var(--text-xs); color: var(--text-primary, #e8e8e8); min-height: 28px; cursor: pointer; }
.popup-reveal-row input { accent-color: var(--accent, #7b5ea7); }
.popup-reveal-kind { display: flex; flex-wrap: wrap; gap: 4px; margin: 2px 0 6px; }
.popup-mini-btn {
  background: none; border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius-sm);
  color: var(--text-secondary, #aaa); padding: 2px 6px; font-size: var(--text-2xs); cursor: pointer;
}
.popup-mini-btn:hover { color: var(--text-primary, #e8e8e8); }
.popup-reveal-alias { display: flex; flex-direction: column; gap: 2px; font-size: var(--text-2xs); color: var(--text-muted, #888); margin-bottom: 4px; }
.popup-alias-input {
  background: var(--bg-surface, #1a1d24); border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e8e8); padding: 3px 6px; font-size: var(--text-xs);
}
.popup-reveal-hint { margin: 4px 0 0; font-size: var(--text-3xs); color: var(--text-muted, #888); line-height: 1.4; }

@media (max-width: 767px) {
  .popup {
    /* On mobile, center horizontally and position near bottom */
    left: 50% !important;
    top: auto !important;
    bottom: 100px;
    transform: translateX(-50%);
    min-width: min(280px, 90vw);
  }
}
.popup-gmnotes-label { font-size: var(--text-2xs); text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted, #999); margin-bottom: 2px; }
.popup-gmnotes-text { font-size: var(--text-xs); color: var(--text-secondary, #ccc); white-space: pre-wrap; max-height: 140px; overflow-y: auto; }
</style>
