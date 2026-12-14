<script setup lang="ts">
/**
 * ProvingRunHud — the Proving Grounds overlay on the VTT.
 *
 * Purely presentational: the whole delve spine — lobby → rooms 1..3 with
 * rests → result — comes in as one spoiler-safe `RunHudModel` computed by
 * `useDelveRun`, and every control is an emit the page handles (host gating
 * included there). The engine owns room advancement now, so there is no
 * "Onward" button: clearing a room moves the party on.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { bossRoomLine, hudShowsEndTurn, legendInPlay, objectiveHudLine, restChipFor, SHOW_SHEET_COVERAGE_LINE, type RunHudModel } from './engineUi.js';
import { roomCardFolds, roomFoldLine, type LegendTrapRow } from './flowUx1105.js';
import { isPartialClear, roomsLabel } from '@heroic4e/shared/proving/runTypes.js';
import { FOLLOW_GAP_MAX } from '@heroic4e/shared/proving/hostLoop.js';
import ProvingLootPanel from './ProvingLootPanel.vue';
import type { LootRow } from '../../proving/delveLoot.js';

const props = defineProps<{
  model: RunHudModel;
  /** S9 (C4): a phone layout — the Actor panel is a strip there, so the room card carries End my turn. */
  compact?: boolean;
  /** 0.8.330 (rVbW4vGDYo5ojsYDCW32): the zones and auras on the map, listed under the Legend. */
  areas?: Array<{ id: string; title: string; detail: string; color: number }>;
  /** 0.8.330 (WsWmnyiuDTrt46rdx9X6 #5): "Hide the fallen" is on (this screen), and how many it hides. */
  fallenHidden?: boolean;
  fallenCount?: number;
  /** U-FLOW (NYbTJDuf): the terrain marker types this map carries — the legend leads with them. */
  terrainTypes?: string[];
  /** 0.8.351 (O-FLOW-UX): the traps and hazards the party knows of, as legend rows (`legendTrapRows`). */
  traps?: Array<LegendTrapRow & { kind: 'trap' | 'hazard' }>;
  /** 0.8.351 (O-FLOW-UX, a user's NrlHWRwA): the creatures in sight, each a tap away from the target pane (Look). */
  lookables?: Array<{ id: string; name: string; wound: string }>;
  /** 0.8.353 (T-LOOT): the run's loot list as this seat sees it (proving/delveLoot.ts `lootRows`). */
  lootRows?: LootRow[];
  lootBusyId?: string | null;
  /** 0.8.353 (T-LOOT): the end summary's found / kept lines. */
  lootSummary?: string[];
}>();

/** A pixi colour number as a CSS colour for the legend swatch. */
function hexColor(n: number): string {
  return `#${(n >>> 0).toString(16).padStart(6, '0').slice(-6)}`;
}

/** S9 (C9): the map legend, folded under its button. */
const legendOpen = ref(false);
/** U-FLOW: what is on THIS map first; the other markings fold under one more tap. */
// 0.8.351 (lane O-GEN): a run with an objective to use lists its gold label too.
const legend = computed(() => legendInPlay([...(props.terrainTypes ?? []), ...(props.model.objective?.usable ? ['objective'] : [])], (props.traps ?? []).map(t => t.kind)));

/** 0.8.351 (O-FLOW-UX — T-TOUCH's open question): on a phone in a fight the card folds to one line (tap to open), so
 *  the strip of map between the cards is most of the screen rather than two or three squares. It folds again whenever
 *  a fight starts. */
// 0.8.361 (Qbz3PeaexRu1lDEVXROM — "the panel that gives the overview for the delve is getting in the way
// of the map; it needs a button to minimize it"): the fold is the player's on every screen and in every phase. A phone
// in a fight still STARTS folded (the 0.8.351 rule); anywhere else the card starts whole and the button folds it.
const autoFold = computed(() => roomCardFolds(props.compact === true, props.model.phase));
const foldChoice = ref<boolean | null>(null);
const folded = computed(() => foldChoice.value ?? autoFold.value);
watch(autoFold, (on) => { if (on) foldChoice.value = null; });
const foldLine = computed(() => roomFoldLine(props.model));
const legendMoreOpen = ref(false);

// SB1 (Discord): the HUD publishes its own bottom edge as a CSS variable on the document, so the Actor
// panel — pinned at the top-left — docks UNDER it at the widths where the centred HUD reaches over it (a tablet
// window, a zoomed browser) instead of the two sitting on each other with neither movable.
const prhRoot = ref<HTMLElement | null>(null);
let prhObserver: ResizeObserver | null = null;
function publishHudBottom(): void {
  const el = prhRoot.value;
  if (!el) return;
  document.documentElement.style.setProperty('--prh-bottom', `${Math.round(el.offsetTop + el.offsetHeight)}px`);
}
onMounted(() => {
  publishHudBottom();
  if (typeof ResizeObserver !== 'undefined' && prhRoot.value) { prhObserver = new ResizeObserver(publishHudBottom); prhObserver.observe(prhRoot.value); }
  window.addEventListener('resize', publishHudBottom);
});
onBeforeUnmount(() => {
  prhObserver?.disconnect(); prhObserver = null;
  window.removeEventListener('resize', publishHudBottom);
  document.documentElement.style.removeProperty('--prh-bottom');
});

const emit = defineEmits<{
  (e: 'start'): void;
  (e: 'rest'): void;
  (e: 'end-turn'): void;
  (e: 'submit'): void;
  (e: 'abandon'): void;
  /** 0.8.353 (lane O-GEN2; WHPqRE6JY5tX1MzHbTER): the host ends a won delve (the boss room cleared). */
  (e: 'finish'): void;
  (e: 'report'): void;
  (e: 'copy-code'): void;
  (e: 'copy-result'): void;
  (e: 'center'): void;
  (e: 'exit'): void;
  (e: 'challenge-roll', skill: string): void;
  /** S10 (D6): the banner's button — drop and re-create the table listeners now. */
  (e: 'reconnect'): void;
  /** 0.8.330 (WsWmnyiuDTrt46rdx9X6 #5): hide or show the fallen foes on this screen. */
  (e: 'toggle-fallen'): void;
  /** 0.8.351 (O-FLOW-UX): open this creature in the target pane without marking it. */
  (e: 'look', id: string): void;
  /** 0.8.353 (T-LOOT): the loot list's controls. */
  (e: 'loot-give', lootId: string, toId: string): void;
  (e: 'loot-equip', lootId: string): void;
  (e: 'loot-take-off', lootId: string): void;
  (e: 'loot-keep', lootId: string): void;
  /** 0.8.354 (riuKjlpJ #2): the host sets how far back the companions follow. */
  (e: 'follow-gap', squares: number): void;
}>();

/** S10 (D6): the connection banner's words, or null when the table is live. */
const connectionLine = computed<string | null>(() => {
  switch (props.model.connection) {
    case 'reconnecting': return 'Reconnecting to the table — what you see may be a beat behind.';
    case 'offline': return 'No connection to the table — this is the last state received, not the live fight.';
    case 'publishFailing': return 'Your moves are not reaching the party — reconnecting. The table is paused for them until it does.';
    default: return null;
  }
});

const isGauntlet = computed(() => props.model.mode === 'gauntlet');
const inCombat = computed(() => props.model.phase === 'combat' || props.model.phase === 'surprise');

/** S12: which board this gauntlet run lands on, said before Start — the seats' clones decide it the same way
 *  the server does at submit. A practice run says nothing (nothing lands anywhere). */
const boardLine = computed<string | null>(() => {
  const b = props.model.board;
  if (!isGauntlet.value || !b) return null;
  if (b.legality === 'official') return 'This run lands on the Official board — every seated sheet is official content.';
  const why = b.reasons[0] ? ` ${b.reasons[0]}${b.reasons.length > 1 ? ` (+${b.reasons.length - 1} more)` : ''}.` : '';
  return `This run lands on the Homebrew board.${why}`;
});

const phaseChip = computed(() => {
  const m = props.model;
  switch (m.phase) {
    case 'exploration': return 'Exploring';
    case 'surprise': return 'Combat · surprise round';
    case 'combat': return `Combat · round ${m.round}`;
    case 'cleared': return 'Room cleared';
    case 'ended': return 'Ended';
    case 'setup': return 'Setting up';
    default: return null;
  }
});

/**
 * The rest chip (aghgnNITqPLIfxtZXDOt): what the party can still SPEND,
 * not what its sheet still carries. A short rest happens in a break between rooms,
 * and the delve is over the moment the last room is credited — so a rest carried
 * into the final room has nowhere to go, and the old chip's "1 rest left" sent the
 * reporter hunting for an offer that never existed. The chip names the spendable
 * number; the tooltip carries the whole arithmetic.
 */
/** One copy of the wording, in engineUi.ts where it is unit-tested: this component used
 *  to carry a second, identical one, and the side-chamber sentence would have had to be
 *  written into both. */
const restChip = computed(() => restChipFor(props.model));

/** A lone sight-gated guard in a big room read as "the dungeon has no
 *  monsters" (2026-08-31), so the count is never rendered as absence:
 *  0 foes while exploring means "keep looking", not "nothing here". */
const foesLine = computed(() => {
  const m = props.model;
  if (m.foesLeft <= 0) {
    return m.phase === 'exploration' ? 'Find the next room.' : null;
  }
  const location = m.phase === 'exploration' || m.phase === 'cleared' ? 'in the next encounter' : 'in this room';
  const base = `${m.foesLeft} foe${m.foesLeft === 1 ? '' : 's'} ${location}`;
  return m.foesUnseen > 0 ? `${base} · ${m.foesUnseen} not yet found.` : `${base}.`;
});

/** 0.8.354 (riuKjlpJ #2): the follow distances offered — close, and 1 to the cap squares back. */
const FOLLOW_GAPS = Array.from({ length: FOLLOW_GAP_MAX + 1 }, (_, i) => i);
const companionsLine = computed(() => {
  const cs = props.model.companions;
  if (!cs.length) return null;
  const parts = cs.map(c => (c.wound === 'healthy' ? c.name : `${c.name} (${c.wound})`));
  return `with ${parts.join(', ')}`;
});

/** "Sheet: 41 automated · 2 controls · 5 no play effect · 7 noted" — the
 *  verdict surface's headline; the Log has the list. S8b: the "no play
 *  effect" part links to /proving-grounds/coverage, the published residual
 *  with the rule for every line. */
const sheetParts = computed(() => {
  const s = props.model.sheet;
  if (!s) return null;
  const parts: Array<{ text: string; link?: string }> = [{ text: `${s.automated} automated` }];
  if (s.manual) parts.push({ text: `${s.manual} control${s.manual === 1 ? '' : 's'}` });
  if (s.noPlayEffect) parts.push({ text: `${s.noPlayEffect} no play effect`, link: '/proving-grounds/coverage' });
  parts.push({ text: `${s.noted} noted` });
  if (s.noted) parts.push({ text: 'see the Log' });
  return parts;
});
const sheetLine = computed(() => sheetParts.value ? `Sheet: ${sheetParts.value.map(p => p.text).join(' · ')}` : null);

const roomsClearedCount = computed(() =>
  props.model.result?.roomsCleared ?? props.model.roomsCleared);

const startLabel = computed(() => {
  const m = props.model;
  if (m.starting) return 'Starting…';
  return m.startReady ? 'Start the Delve' : 'Setting the table…';
});

const doneTitle = computed(() => {
  const m = props.model;
  // Nov 3: the finale cleared with a main room standing is a victory too — a partial clear.
  if (m.state === 'complete') return isPartialClear(m.state, roomsClearedCount.value) ? 'The finale falls — a partial clear!' : 'Delve complete!';
  return m.result?.retreat ? 'The party lives to fight again.' : 'The delve wins this one.';
});

function signed(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

/** 0.8.353 (lane O-GEN2): the boss-room line (`bossRoomLine`). */
const bossLine = computed(() => bossRoomLine(props.model));
// Retreat is a two-tap: arm, then confirm inside the window. No dialog.
const retreatArmed = ref(false);
let retreatTimer: ReturnType<typeof setTimeout> | null = null;
function onRetreatClick(): void {
  if (retreatArmed.value) {
    retreatArmed.value = false;
    if (retreatTimer) { clearTimeout(retreatTimer); retreatTimer = null; }
    emit('abandon');
    return;
  }
  retreatArmed.value = true;
  retreatTimer = setTimeout(() => { retreatArmed.value = false; }, 4000);
}
onBeforeUnmount(() => { if (retreatTimer) clearTimeout(retreatTimer); });
</script>

<template>
  <div ref="prhRoot" class="prh" :class="[`prh--${model.state}`, { 'prh--folded': model.state === 'active' && folded }]">
    <!-- ── Lobby ── -->
    <template v-if="model.state === 'lobby'">
      <div class="prh-head">
        <span class="prh-title">Proving Grounds</span>
        <span class="prh-chip">{{ model.tierLabel }} · L{{ model.level }}</span>
        <span v-if="isGauntlet && model.weekId" class="prh-chip prh-chip--gold">Gauntlet {{ model.weekId }}</span>
      </div>
      <div class="prh-body">
        <p class="prh-line">
          {{ model.memberCount }} hero{{ model.memberCount === 1 ? '' : 'es' }} in the party
          <span v-if="model.seatedCount > 0"> · {{ model.seatedCount }} on the map</span>
          — starting seats everyone at the entrance.
        </p>
        <p v-if="model.inviteCode" class="prh-line prh-line--dim">
          Party code: <b class="prh-code">{{ model.inviteCode }}</b>
          <button class="prh-btn prh-btn--ghost" @click="emit('copy-code')">copy</button>
        </p>
        <p class="prh-line prh-line--dim">
          Three rooms. {{ model.restsRemaining }} short rest{{ model.restsRemaining === 1 ? '' : 's' }},
          taken in the breaks between rooms — the delve ends when the third room falls, so there is no
          break after it. Surges and dailies must last the delve.
        </p>
        <p v-if="boardLine" class="prh-line" :class="model.board?.legality === 'homebrew' ? 'prh-line--dim' : ''" :title="model.board?.reasons.join('\n') || ''">
          {{ boardLine }}
        </p>
        <p class="prh-line prh-line--dim">
          Drag your hero to move, tap a monster to target it, roll from your powers.
          An illegal move snaps back and says why; the ? button has the rundown.
        </p>
      </div>
      <div class="prh-actions">
        <button
          v-if="model.isHost"
          class="prh-btn prh-btn--primary"
          :disabled="!model.startReady || model.starting"
          @click="emit('start')"
        >{{ startLabel }}</button>
        <span v-else class="prh-line prh-line--dim">Waiting for the host to start…</span>
      </div>
    </template>

    <!-- ── Active, folded to one line (0.8.351: a phone, in a fight) ── -->
    <template v-else-if="model.state === 'active' && folded">
      <p v-if="connectionLine" class="prh-conn" role="status" aria-live="polite">
        <span class="prh-dot prh-dot--warn" /> {{ connectionLine }}
        <button v-if="model.connection !== 'publishFailing'" class="prh-btn prh-btn--ghost" @click="emit('reconnect')">Reconnect</button>
      </p>
      <div class="prh-foldrow">
        <button type="button" class="prh-fold prh-fold--line" :aria-expanded="false" title="Open the room card" data-testid="delve-room-fold" @click="foldChoice = false">
          <span class="prh-fold-text" :class="{ 'prh-line--go': model.myTurn && !model.actingName, 'prh-line--acting': !!model.actingName }">{{ foldLine }}</span>
          <span class="prh-fold-caret" aria-hidden="true">▾</span>
        </button>
        <button class="prh-center" title="Center the camera on your hero" @click="emit('center')">Center</button>
        <button
          v-if="hudShowsEndTurn({ phone: compact === true, myTurn: model.myTurn, inCombat })"
          class="prh-btn prh-btn--primary prh-btn--slim"
          data-toast-avoid
          @click="emit('end-turn')"
        >End turn</button>
      </div>
    </template>

    <!-- ── Active ── -->
    <template v-else-if="model.state === 'active'">
      <p v-if="connectionLine" class="prh-conn" role="status" aria-live="polite">
        <span class="prh-dot prh-dot--warn" /> {{ connectionLine }}
        <button v-if="model.connection !== 'publishFailing'" class="prh-btn prh-btn--ghost" @click="emit('reconnect')">Reconnect</button>
      </p>
      <div class="prh-head">
        <span class="prh-title">Room {{ model.currentRoom }}<span class="prh-of">/{{ model.roomTotal || 3 }}</span><span v-if="!model.finaleWon && model.currentRoom >= (model.roomTotal || 3)" class="prh-chip prh-chip--boss" data-testid="delve-boss-chip" title="Clearing this room wins the delve">Boss room</span></span>
        <span class="prh-chip">{{ model.tierLabel }}</span>
        <!-- aghgnNITqPLIfxtZXDOt: the chip counts rests that can still be TAKEN, not
             rests on the sheet. The old chip read "1 rest left" through the final room,
             where no break follows, and the reporter went looking for an offer that had
             never existed. The full arithmetic is on the tooltip. -->
        <span class="prh-chip" :class="{ 'prh-chip--spent': restChip.spent }" :title="restChip.title">
          {{ restChip.text }}
        </span>
        <span v-if="phaseChip" class="prh-chip prh-chip--phase">{{ phaseChip }}</span>
        <button type="button" class="prh-fold prh-fold--up" :aria-expanded="true" title="Fold this card to one line — more of the map shows" aria-label="Fold the room card" data-testid="delve-room-fold" @click="foldChoice = true">▴</button>
        <!-- S9 (C9, NYbTJDuf): what the map's markings mean — a phone has no hover title. -->
        <button data-testid="delve-legend-toggle" class="prh-center prh-legend-btn" :class="{ 'prh-legend-btn--on': legendOpen }" title="What the map's markings mean" :aria-expanded="legendOpen" @click="legendOpen = !legendOpen">Legend</button>
        <button class="prh-center" title="Center the camera on your hero" @click="emit('center')">Center</button>
        <button
          class="prh-report"
          title="Something acted illegal or just plain dumb? File it with this run attached."
          @click="emit('report')"
        >Report</button>
      </div>

      <div v-if="legendOpen" class="prh-legend" role="region" aria-label="Map legend" data-testid="delve-legend">
        <p class="prh-legend-head">Markings on this map</p>
        <div v-for="l in legend.inPlay" :key="l.label" class="prh-legend-row" data-in-play="1">
          <span class="prh-legend-swatch" :style="{ background: l.swatch }" aria-hidden="true" />
          <span class="prh-legend-label">{{ l.label }}</span>
          <span class="prh-legend-meaning">{{ l.meaning }}</span>
        </div>
        <!-- 0.8.330 (rVbW4vGDYo5ojsYDCW32): the zones and auras on the map now, with their cards — the list a phone
             reads without hovering (a tap on an empty square inside one shows the same card on the map). -->
        <!-- 0.8.351 (O-FLOW-UX): the traps and hazards the party knows of, by name and state. -->
        <template v-if="traps && traps.length">
          <p class="prh-legend-head">Traps and hazards</p>
          <div v-for="t in traps" :key="t.id" class="prh-legend-row" data-testid="delve-legend-trap">
            <span class="prh-legend-swatch" :style="{ background: t.swatch }" aria-hidden="true" />
            <span class="prh-legend-label">{{ t.label }}</span>
            <span class="prh-legend-meaning">{{ t.meaning }}</span>
          </div>
        </template>
        <template v-if="areas && areas.length">
          <p class="prh-legend-head">On the map now</p>
          <div v-for="a in areas" :key="a.id" class="prh-legend-row">
            <span class="prh-legend-swatch" :style="{ background: hexColor(a.color) }" aria-hidden="true" />
            <span class="prh-legend-label">{{ a.title }}</span>
            <span class="prh-legend-meaning">{{ a.detail }}</span>
          </div>
        </template>
        <template v-if="legend.elsewhere.length">
          <button class="prh-btn prh-btn--ghost prh-legend-more" :aria-expanded="legendMoreOpen" @click="legendMoreOpen = !legendMoreOpen">
            {{ legendMoreOpen ? '▾' : '▸' }} Not on this map ({{ legend.elsewhere.length }})
          </button>
          <template v-if="legendMoreOpen">
            <div v-for="l in legend.elsewhere" :key="l.label" class="prh-legend-row">
              <span class="prh-legend-swatch" :style="{ background: l.swatch }" aria-hidden="true" />
              <span class="prh-legend-label">{{ l.label }}</span>
              <span class="prh-legend-meaning">{{ l.meaning }}</span>
            </div>
          </template>
        </template>
        <!-- 0.8.330 (WsWmnyiuDTrt46rdx9X6 #5): the fallen off the map and out of the tap — this browser only. -->
        <p class="prh-legend-fallen">
          <button
            class="prh-btn prh-btn--ghost"
            :aria-pressed="!!fallenHidden"
            :title="fallenHidden ? 'Draw the fallen foes again' : 'Take the fallen foes off the map so a tap reaches the living (only on this screen; the run is unchanged)'"
            @click="emit('toggle-fallen')"
          >{{ fallenHidden ? 'Show the fallen' : 'Hide the fallen' }}</button>
          <span class="prh-legend-meaning">{{ fallenHidden ? `${fallenCount ?? 0} fallen foe${fallenCount === 1 ? '' : 's'} hidden on this screen.` : 'Fallen foes are drawn grey with a red cross.' }}</span>
        </p>
      </div>

      <div class="prh-body">
        <p v-if="model.actingName" class="prh-line prh-line--acting">
          <span class="prh-dot" /> {{ model.actingName }} is acting…
        </p>
        <p v-else-if="model.myTurn" class="prh-line prh-line--go">Your turn.</p>
        <!-- 0.8.317 (round 2): one seat, several heroes — the picked one waits while another of yours is up. -->
        <p v-else-if="model.turnHeroName" class="prh-line prh-line--dim">{{ model.turnHeroName }}'s turn — tap {{ model.turnHeroName }} to act.</p>

        <p v-if="model.phase === 'cleared'" class="prh-line prh-line--go">
          Room {{ model.roomsCleared }} cleared!
        </p>
        <!-- 0.8.353 (lane O-GEN2; WHPqRE6JY5tX1MzHbTER): which room is the boss room, before it is entered, and
             once it falls that the run waits for Finish the delve. -->
        <p v-if="bossLine" class="prh-line" :class="model.finaleWon ? 'prh-line--go' : 'prh-line--dim'" data-testid="delve-boss-line">{{ bossLine }}</p>

        <p v-if="foesLine" class="prh-line prh-line--dim">{{ foesLine }}</p>
        <!-- 0.8.351 (O-FLOW-UX, a user's NrlHWRwA): any creature in sight, open in the target pane without marking it. -->
        <p v-if="lookables && lookables.length" class="prh-line prh-looks">
          <span class="prh-line--dim">Look at:</span>
          <button
            v-for="c in lookables" :key="c.id" type="button" class="prh-look" data-testid="delve-look"
            :title="`What is on ${c.name} right now — no target marked`"
            @click="emit('look', c.id)"
          >{{ c.name }}<span v-if="c.wound !== 'healthy'" class="prh-look-wound"> · {{ c.wound }}</span></button>
        </p>

        <p v-if="model.wardAlive" class="prh-line prh-line--acting">
          A Ward-stone empowers the foes (+1 to their attacks) — shatter it!
        </p>
        <!-- 0.8.353 (lane O-GEN3; GoPke1AXj3i6Sx4in7qG): a room that joined the fight on now — said on the card. -->
        <p v-if="model.joinedLine && inCombat" class="prh-line prh-line--acting" data-testid="delve-joined">{{ model.joinedLine }}</p>
        <!-- 0.8.348 (G-GEN): the run's optional objective room (v12+). -->
        <p v-if="model.objective" class="prh-line" :class="(model.objective.usable ? model.objective.used : model.objective.reached) ? 'prh-line--go' : 'prh-line--dim'">
          {{ objectiveHudLine(model.objective, 'running') }}
        </p>

        <p v-if="companionsLine" class="prh-line prh-line--dim">{{ companionsLine }}</p>
        <!-- 0.8.354 (riuKjlpJ #2): how far back the companions follow while you explore. -->
        <div v-if="model.followGap != null && model.state === 'active'" class="prh-follow" data-testid="delve-follow-gap">
          <span class="prh-follow-label">Companions follow</span>
          <button
            v-for="g in FOLLOW_GAPS" :key="g" type="button" class="prh-follow-btn"
            :class="{ 'prh-follow-btn--on': model.followGap === g }" :aria-pressed="model.followGap === g"
            :title="g === 0 ? 'Right behind you (one step back on your own road)' : `Keeps ${g} square${g === 1 ? '' : 's'} between you while you explore — room for a close burst, and it is not in the doorway with you`"
            @click="emit('follow-gap', g)"
          >{{ g === 0 ? 'close' : `${g} back` }}</button>
        </div>
        <!-- Hidden behind SHOW_SHEET_COVERAGE_LINE (hotfix/hide-coverage-20260912, the maintainer, 2026-09-12):
             players found this line confusing. sheetParts/sheetLine are computed unconditionally above —
             only the render is gated — so flipping the flag in engineUi.ts is the whole rollback. -->
        <p v-if="SHOW_SHEET_COVERAGE_LINE && sheetParts" class="prh-line prh-line--dim prh-sheet" :title="`${sheetLine} — every line of combat text on the seated sheets, by verdict. The Log lists the controls, the residual with its rule, and every noted line.`">
          Sheet:
          <template v-for="(part, i) in sheetParts" :key="i">
            <span v-if="i > 0"> · </span>
            <router-link v-if="part.link" :to="part.link" class="prh-sheet-link" title="What “no play effect” means: the published list, with the rule for every line">{{ part.text }}</router-link>
            <span v-else>{{ part.text }}</span>
          </template>
        </p>

        <ul v-if="model.loot.length" class="prh-loot">
          <li v-for="(item, i) in model.loot" :key="i">{{ item }}</li>
        </ul>
        <ProvingLootPanel
          v-if="lootRows && lootRows.length"
          :rows="lootRows" :busy-id="lootBusyId ?? null"
          @give="(id, to) => emit('loot-give', id, to)" @equip="id => emit('loot-equip', id)"
          @take-off="id => emit('loot-take-off', id)" @keep="id => emit('loot-keep', id)"
        />

        <p v-if="model.hint" class="prh-line prh-line--hint">{{ model.hint }}</p>
      </div>

      <!-- ── Skill challenge ── -->
      <div v-if="model.challenge" class="prh-body prh-challenge">
        <p class="prh-line prh-line--go">{{ model.challenge.name }}</p>
        <p class="prh-line prh-line--dim">{{ model.challenge.flavor }}</p>
        <p class="prh-line">
          <span class="prh-pips prh-pips--good">
            <span
              v-for="i in 4" :key="`s${i}`"
              class="prh-pip"
              :class="{ 'prh-pip--lit': i <= model.challenge.successes }"
            />
          </span>
          {{ model.challenge.successes }}/4 successes ·
          <span class="prh-pips prh-pips--bad">
            <span
              v-for="i in 3" :key="`f${i}`"
              class="prh-pip"
              :class="{ 'prh-pip--lit': i <= model.challenge.failures }"
            />
          </span>
          {{ model.challenge.failures }}/3 failures · DC {{ model.challenge.dc }}
        </p>
        <p v-if="model.challenge.done === 'success'" class="prh-line prh-line--go">Overcome!</p>
        <p v-else-if="model.challenge.done === 'failed'" class="prh-line prh-line--acting">
          Failed — everyone pays a surge.
        </p>
        <div v-else class="prh-actions">
          <button
            v-for="s in model.challenge.skills" :key="s"
            class="prh-btn"
            :title="`Roll ${s} against DC ${model.challenge.dc}`"
            @click="emit('challenge-roll', s)"
          >{{ s }} {{ signed(model.challenge.mods[s] ?? 0) }}</button>
        </div>
      </div>

      <div class="prh-actions">
        <button
          v-if="model.canRest"
          class="prh-btn"
          title="Spend surges and recover encounter powers — the delve allows a limited number."
          @click="emit('rest')"
        >Short rest</button>
        <!-- S9 (C4, hEXjvjr6): once per layout — the Actor panel carries End my turn on a desktop; the room
             card keeps it on a phone, where the Actor panel is a collapsed strip. -->
        <button
          v-if="hudShowsEndTurn({ phone: compact === true, myTurn: model.myTurn, inCombat })"
          class="prh-btn prh-btn--primary"
          data-toast-avoid
          @click="emit('end-turn')"
        >End my turn</button>
        <button
          v-if="model.isHost && model.finaleWon"
          class="prh-btn prh-btn--primary"
          data-testid="delve-finish"
          title="End the run — the victory the board records. Hand out the loot first if you want it kept."
          @click="emit('finish')"
        >Finish the delve</button>
        <button
          v-if="model.isHost && !model.finaleWon"
          class="prh-btn prh-btn--ghost prh-retreat"
          :class="{ 'prh-retreat--armed': retreatArmed }"
          title="Call the run — recorded as a loss with the rooms you cleared."
          @click="onRetreatClick"
        >{{ retreatArmed ? 'Confirm retreat?' : 'Retreat' }}</button>
      </div>
    </template>

    <!-- ── Done ── -->
    <template v-else>
      <div class="prh-head">
        <span class="prh-title">{{ doneTitle }}</span>
        <span class="prh-chip">{{ model.tierLabel }} · L{{ model.level }}</span>
      </div>
      <div v-if="model.result" class="prh-body">
        <div class="prh-stats">
          <div class="prh-stat"><b>{{ roomsLabel(roomsClearedCount) }}</b><span>rooms</span></div>
          <div class="prh-stat"><b>{{ model.result.rounds }}</b><span>rounds</span></div>
          <div class="prh-stat"><b>{{ model.result.surgesSpent }}</b><span>surges</span></div>
          <div class="prh-stat"><b>{{ model.result.knockouts }}</b><span>knockouts</span></div>
        </div>
        <!-- 0.8.353 (07AClHb0syD0X1sHfv6l): why "2/3 rooms" after three fights — the side chamber counts apart. -->
        <p v-if="model.partialLine" class="prh-line prh-line--dim" data-testid="delve-partial-line">{{ model.partialLine }}</p>
        <p v-if="model.objective" class="prh-line" :class="(model.objective.usable ? model.objective.used : model.objective.reached) ? 'prh-line--go' : 'prh-line--dim'">
          {{ objectiveHudLine(model.objective, 'end') }}
        </p>
        <!-- 0.8.353 (lane O-GEN3): the difficulty line — XP planned against XP fought, per room. -->
        <ul v-if="model.difficulty && model.difficulty.length" class="prh-loot prh-difficulty" data-testid="delve-difficulty">
          <li v-for="(line, i) in model.difficulty" :key="i">{{ line }}</li>
        </ul>
        <ProvingLootPanel
          v-if="lootRows && lootRows.length"
          :rows="lootRows" :busy-id="lootBusyId ?? null" :ended="true" :summary="lootSummary ?? []"
          @keep="id => emit('loot-keep', id)"
        />
        <p v-if="model.submitState === 'accepted'" class="prh-line prh-line--go">
          On the {{ model.board ? (model.board.legality === 'homebrew' ? 'Homebrew' : 'Official') + ' ' : '' }}board — see the weekly leaderboard.
        </p>
        <p v-else-if="model.submitState === 'failed'" class="prh-line">
          Submission failed — try again or report it.
        </p>
      </div>
      <div class="prh-actions">
        <button
          v-if="isGauntlet && model.isHost && model.submitState !== 'accepted'"
          class="prh-btn prh-btn--primary"
          :disabled="model.submitting"
          @click="emit('submit')"
        >{{ model.submitting ? 'Submitting…' : 'Submit to the board' }}</button>
        <button class="prh-btn" @click="emit('copy-result')">Copy result</button>
        <button class="prh-btn" @click="emit('exit')">Back to Proving Grounds</button>
        <button class="prh-btn prh-btn--ghost" @click="emit('report')">Report weirdness</button>
      </div>
    </template>
    <!-- 5q7iSrscb83CUyYVhOXR #9: a grab bar along the foot as well as the heading (the table drags by either). -->
    <div v-if="!compact" class="float-grip" title="Drag to move" aria-hidden="true">⠿</div>
  </div>
</template>

<style scoped>
.float-grip {
  position: sticky; bottom: -10px; z-index: 2;
  margin: 8px -14px -10px; min-height: 16px;
  display: flex; align-items: center; justify-content: center;
  font-size: var(--text-xs); opacity: 0.6; cursor: grab; user-select: none; touch-action: none;
  background: rgba(20, 22, 28, 0.98); border-top: 1px solid rgba(255, 255, 255, 0.1); border-radius: 0 0 10px 10px;
}
.float-grip:active { cursor: grabbing; }
@media (pointer: coarse) { .float-grip { min-height: 44px; } }
@media (max-width: 767px) { .float-grip { display: none; } }
.prh {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 40;
  min-width: 300px;
  max-width: min(480px, calc(100vw - 24px));
  background: rgba(20, 22, 28, 0.94);
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: var(--border-radius-md);
  padding: 10px 14px;
  color: #e8e6df;
  font-size: var(--text-base);
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.45);
  backdrop-filter: blur(4px);
}

/* Tablet widths: the Actor (280px, left) and Target (300px, right) panels sit
   at top 56px, so the centred HUD must fit between them or it overlaps both. */
@media (min-width: 768px) and (max-width: 1100px) {
  .prh { min-width: 0; max-width: max(220px, min(400px, calc(100vw - 632px))); }
}
.prh--complete { border-color: rgba(140, 210, 120, 0.5); }
.prh--wiped { border-color: rgba(220, 110, 100, 0.5); }
.prh-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.prh-title { font-weight: 700; font-size: var(--text-lg); }
.prh-of { opacity: 0.55; font-weight: 400; }
.prh-chip {
  font-size: var(--text-2xs); padding: 2px 8px; border-radius: 999px;
  background: rgba(255, 255, 255, 0.09); white-space: nowrap;
}
.prh-chip--boss { margin-left: 6px; background: rgba(192, 80, 77, 0.24); color: #f3b0ae; }
.prh-chip--gold { background: rgba(212, 175, 55, 0.22); color: #ecd9a0; }
.prh-chip--spent { opacity: 0.62; }
.prh-chip--phase { background: rgba(143, 199, 255, 0.18); color: #cfe6ff; }
.prh-report, .prh-center {
  background: none; border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: var(--border-radius); color: var(--text-secondary); cursor: pointer;
  font-size: var(--text-2xs); padding: 2px 8px; white-space: nowrap;
}
.prh-center { margin-left: auto; }
.prh-legend-btn { margin-left: auto; }
.prh-legend-btn + .prh-center { margin-left: 0; }
.prh-legend-btn--on { color: var(--accent-blue); border-color: rgba(143, 199, 255, 0.5); }
/* S9 (C9): the legend — a swatch, the name, what it does to a move or an attack. */
.prh-legend { margin-top: 6px; padding: 6px 8px; border-radius: var(--border-radius); background: rgba(0, 0, 0, 0.28); display: flex; flex-direction: column; gap: 3px; }
.prh-legend-row { display: grid; grid-template-columns: 12px 92px minmax(0, 1fr); gap: 8px; align-items: baseline; font-size: var(--text-xs); line-height: 1.35; }
.prh-legend-swatch { width: 12px; height: 12px; border-radius: var(--border-radius-sm); display: inline-block; position: relative; top: 2px; }
.prh-legend-label { font-weight: 600; }
.prh-legend-meaning { opacity: 0.7; }
/* 0.8.330: the zones/auras list and the Hide the fallen control under the legend. */
.prh-legend-head { margin: 6px 0 0; font-size: var(--text-2xs); font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; opacity: 0.8; }
.prh-legend-fallen { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin: 6px 0 0; font-size: var(--text-xs); }
.prh-report:hover { color: #e8b440; border-color: rgba(232, 180, 64, 0.5); }
.prh-center:hover { color: var(--accent-blue); border-color: rgba(143, 199, 255, 0.5); }
.prh-line--hint { opacity: 0.55; font-size: var(--text-xs); }
.prh-body { margin-top: 6px; }
.prh-body:empty { display: none; }
.prh-challenge { border-top: 1px solid rgba(255, 255, 255, 0.09); padding-top: 6px; }
.prh-line { margin: 4px 0; }
.prh-line--dim { opacity: 0.65; }
.prh-follow { display: flex; align-items: center; flex-wrap: wrap; gap: 4px; margin: 2px 0 4px; font-size: var(--text-2xs); }
.prh-follow-label { opacity: 0.65; margin-right: 2px; }
.prh-follow-btn { background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.16); color: inherit; border-radius: var(--border-radius-md); padding: 1px 8px; font-size: var(--text-2xs); cursor: pointer; }
.prh-follow-btn--on { background: rgba(201, 162, 74, 0.22); border-color: rgba(201, 162, 74, 0.7); font-weight: 700; }
.prh-line--go { color: #a9dd94; font-weight: 600; }
.prh-line--acting { color: var(--accent-gold); }
.prh-dot {
  display: inline-block; width: 8px; height: 8px; border-radius: 50%;
  background: var(--accent-gold); margin-right: 4px; animation: prh-pulse 1.1s ease-in-out infinite;
}
@keyframes prh-pulse { 50% { opacity: 0.25; } }
.prh-code { letter-spacing: 0.12em; }
.prh-loot { margin: 4px 0 2px; padding-left: 18px; }
.prh-loot li { margin: 2px 0; }
.prh-stats { display: flex; gap: 14px; margin: 6px 0 2px; }
.prh-stat { display: flex; flex-direction: column; align-items: center; }
.prh-stat b { font-size: var(--text-lg2); }
.prh-stat span { font-size: var(--text-2xs); opacity: 0.6; text-transform: uppercase; letter-spacing: 0.06em; }
.prh-actions { display: flex; align-items: center; gap: 8px; margin-top: 8px; flex-wrap: wrap; }
.prh-actions:empty { display: none; }
.prh-btn {
  background: rgba(255, 255, 255, 0.1); border: 1px solid rgba(255, 255, 255, 0.18);
  color: inherit; border-radius: var(--border-radius); padding: 5px 12px; cursor: pointer; font-size: var(--text-sm);
}
.prh-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.16); }
.prh-btn:disabled { opacity: 0.45; cursor: default; }
.prh-btn--primary { background: #3f6fae; border-color: var(--accent-blue); }
.prh-btn--primary:hover:not(:disabled) { background: var(--accent-blue); }
.prh-btn--ghost { background: none; border-color: transparent; opacity: 0.75; }
.prh-retreat { margin-left: auto; font-size: var(--text-xs); }
.prh-retreat--armed { color: #e8917c; border-color: rgba(232, 145, 124, 0.5); opacity: 1; }
.prh-pips { display: inline-flex; gap: 3px; margin-right: 4px; vertical-align: middle; }
.prh-pip {
  width: 9px; height: 9px; border-radius: 50%;
  background: rgba(255, 255, 255, 0.14); display: inline-block;
}
.prh-pips--good .prh-pip--lit { background: #a9dd94; }
.prh-pips--bad .prh-pip--lit { background: #e8917c; }

/* ── Phone: the HUD owns a bounded band at the top of the map and scrolls
      inside it, so it can never grow down over the Actor strip. The bands
      are documented in EngineTargetPanel's phone block; this one is
      `top: 8px` with a `38%` ceiling. ─────────────────────────────────── */
@media (max-width: 767px) {
  .prh {
    top: 8px;
    left: 8px; right: 8px;
    transform: none;
    min-width: 0;
    max-width: none;
    max-height: 38%;
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 8px 10px;
    font-size: var(--text-sm);
  }
  .prh-title { font-size: var(--text-base); }
  .prh-line { margin: 3px 0; }
  /* Center and Report keep their own row rather than being pushed off the
     end of a wrapped head — they are the two controls a tester needs most. */
  .prh-head { gap: 6px; row-gap: 4px; }
  .prh-center { margin-left: auto; }
  .prh-center, .prh-report { padding: 5px 10px; min-height: 32px; font-size: var(--text-2xs); }
  .prh-chip { font-size: var(--text-2xs); }
  .prh-btn { padding: 7px 12px; min-height: 38px; font-size: var(--text-sm); }
  .prh-retreat { margin-left: 0; }
  .prh-stats { gap: 10px; flex-wrap: wrap; }
  /* Before the delve and after it there is no Actor strip, no banner and no
     Target panel, so the HUD may have the whole map: Start the Delve and
     Submit are the only controls on screen and must not need a scroll. */
  .prh--lobby, .prh--complete, .prh--wiped { max-height: calc(100% - 16px); }
}

/* 0.8.351 (O-FLOW-UX): the folded card — one line (room, round, whose turn), Center and End turn. */
.prh-foldrow { display: flex; align-items: center; gap: 6px; }
.prh-fold { background: none; border: none; color: inherit; cursor: pointer; font: inherit; padding: 0; }
.prh-fold--line { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; text-align: left; min-height: 32px; }
.prh-fold-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; font-weight: 600; }
.prh-fold-caret { opacity: 0.7; flex: none; }
.prh-fold--up { opacity: 0.8; font-size: var(--text-base); padding: 2px 10px; min-height: 32px; border: 1px solid rgba(255, 255, 255, 0.16); border-radius: var(--border-radius); }
.prh-foldrow .prh-center { margin-left: 0; }
.prh-btn--slim { padding: 4px 10px; min-height: 32px; }
.prh.prh--folded { padding: 4px 8px; }
.prh-looks { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; }
.prh-look { background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.16); border-radius: 999px; color: inherit; cursor: pointer; font-size: var(--text-2xs); padding: 2px 8px; }
.prh-look:hover { border-color: rgba(143, 199, 255, 0.5); color: #cfe6ff; }
.prh-look-wound { opacity: 0.65; }

/* S10 (D6): the connection banner — above the room card's head, unmissable, never covering a control. */
.prh-conn { margin: 0 0 6px; padding: 6px 8px; border-radius: var(--border-radius); background: rgba(200, 120, 20, 0.18); border: 1px solid rgba(220, 150, 40, 0.55); color: var(--text-primary, #f3e9d2); font-size: var(--text-sm); display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.prh-dot--warn { background: #e0a030; }
</style>
