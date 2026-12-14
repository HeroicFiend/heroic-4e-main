<script setup lang="ts">
/**
 * ProvingActionBanner — the current beat, front and center.
 *
 * 4e is built on seeing actions and reacting to them; autopilot combat
 * resolved at machine speed with the log as the only witness (the maintainer:
 * "it happens VERY fast and it's hard to see what's happening…a player
 * with interrupt powers would never have a chance"). Every engine beat
 * gets a readable moment here:
 *
 *   declare  — the monster's intent, draining bar, Skip to hurry it
 *   decision — the engine's `Decision`: legal options only, Hold to stop
 *              the clock, a countdown when the window has a deadline
 *   result   — what happened, toned, skippable
 *   confirm  — a yes/no the engine needs before it proceeds
 *
 * The composable owns the queue and the state machine; this renders one
 * `BannerBeat` and emits intents.
 */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { bannerDocks, damagePartsText, mapPickBanner, type BannerBeat } from './engineUi.js';
import StatBreakdown from '../common/StatBreakdown.vue';

const props = withDefaults(defineProps<{
  beat: BannerBeat | null;
  /** Player's delve-pace multiplier, applied by the parent to the real
   *  timer — the progress bar has to match it or it empties early. */
  holdScale?: number;
  /** 0.8.351 (O-FLOW-UX, decision 11): where a docked window sits — the top edge on a phone, the map's corner on a desktop,
   *  or the place the player moved it to (remembered; `pickDockPlace`). */
  dockPlace?: 'top' | 'bottom' | 'corner';
  /** The dock toggle's words ("Move to the bottom"); no toggle without them. */
  dockToggleLabel?: string | null;
}>(), { holdScale: 1, dockPlace: 'corner', dockToggleLabel: null });

const emit = defineEmits<{
  (e: 'choose', key: string): void;
  (e: 'hold'): void;
  (e: 'continue'): void;
  (e: 'skip'): void;
  /** 0.8.351: move the docked window to its other place (the page remembers it). */
  (e: 'dock-toggle'): void;
}>();

// Narrowing helpers — the template reads one variant at a time.
const declareBeat = computed(() => {
  const b = props.beat;
  return b && b.kind === 'declare' ? b : null;
});
const decisionBeat = computed(() => {
  const b = props.beat;
  return b && b.kind === 'decision' ? b : null;
});
const resultBeat = computed(() => {
  const b = props.beat;
  return b && b.kind === 'result' ? b : null;
});
const confirmBeat = computed(() => {
  const b = props.beat;
  return b && b.kind === 'confirm' ? b : null;
});

const toneClass = computed(() => {
  const b = props.beat;
  if (!b) return 'pab--neutral';
  if (b.kind === 'result') return `pab--${b.tone}`;
  if (b.kind === 'decision') return b.held ? 'pab--held' : 'pab--decision';
  if (b.kind === 'confirm') return 'pab--decision';
  return 'pab--neutral';
});

/** S9 (C15, iVIsEb83): a beat with a long option list (Ready an action's triggers, "which power?") stacks
 *  the options under the title as wrapping chips — beside it, they squeezed the title to a word a line.
 *
 *  KJyp48kzhJss2sSwdXRO: the short rest asked "Spend nothing (45/45 hp) | Let the delve
 *  decide | H…" and the last button was cut off the end of the bar. Two counts were wrong here: Hold is a
 *  button in the row and was never counted, and a decision's own labels are often whole sentences — only a
 *  confirm's were measured. Both are counted now, so a row that cannot fit beside the title goes under it. */
const stacked = computed(() => {
  const b = props.beat;
  if (!b) return false;
  if (b.kind !== 'decision' && b.kind !== 'confirm') return false;
  const hold = b.kind === 'decision' && (b.canHold || b.held) ? 1 : 0;
  return b.options.length + hold > 2 || b.options.some(o => o.label.length > 18);
});

/** 0.8.348 D-RUNS (iVg9UzWNZlzKN0uEwGWS — Shadow Step: "creates a pop up that blocks the map, making it difficult to move
 *  the character because there is a tight time limit"): a window answered ON THE MAP (a square to move to, a square to push
 *  to, where a blast lands) docks at the top edge, out of the way of the lit squares around the hero, instead of sitting over
 *   the middle of the board. `mapPickBanner` (engineUi) says which windows those are. */
const mapPick = computed(() => { const b = props.beat; return !!b && b.kind === 'decision' && mapPickBanner(b.decision.kind); });

/** U-FLOW (iVg9UzWNZlzKN0uEwGWS #4): the general rule over D-RUNS's map picks — a pick answered on the map, or a long
 *  choice list, docks beside the map on a desktop and in the bottom sheet on a phone, so the board stays tappable under
 *  the clock (`bannerDocks`, which reads `mapPickBanner`). */
const docked = computed(() => bannerDocks(props.beat, stacked.value));

/** Wall-clock duration of an auto-advancing beat, pace applied. */
const scaledHoldMs = computed(() => {
  const b = props.beat;
  if (!b || (b.kind !== 'declare' && b.kind !== 'result')) return null;
  return b.holdMs > 0 ? Math.round(b.holdMs * props.holdScale) : null;
});

// ── Decision countdown ────────────────────────────────────────────────────
// A held window has no clock at all: Hold is the player's "stop, I want to
// read this" and nothing may expire under them while it is on.
const deadlineAt = computed(() => {
  const b = decisionBeat.value;
  return b && !b.held ? b.deadlineAt : null;
});

const now = ref(Date.now());
const windowMs = ref(1);
let timer: ReturnType<typeof setInterval> | null = null;

function stopTimer(): void {
  if (timer) { clearInterval(timer); timer = null; }
}

watch(deadlineAt, (at) => {
  stopTimer();
  if (at == null) return;
  now.value = Date.now();
  windowMs.value = Math.max(1, decisionBeat.value?.deadlineMs ?? (at - now.value));
  timer = setInterval(() => {
    now.value = Date.now();
    if (deadlineAt.value == null || now.value >= deadlineAt.value) stopTimer();
  }, 100);
}, { immediate: true });

onBeforeUnmount(stopTimer);

const countdownPct = computed(() => {
  const at = deadlineAt.value;
  if (at == null) return null;
  return Math.max(0, Math.min(100, ((at - now.value) / windowMs.value) * 100));
});

const countdownSecs = computed(() => {
  const at = deadlineAt.value;
  return at == null ? null : Math.max(0, Math.ceil((at - now.value) / 1000));
});

// ── The result's rolls (cJ1ROyht1CSkeFJl4pOY, 8G95fyWI83Fpfxx2OvNQ) ───────────────
// "the toasts move fast and are hard to parse": the verdict was a word buried in the
// sub-line, the modifier was missing from the arithmetic entirely, a two-attack card
// showed one summary over several rolls, and nothing was toned by whose swing it was.

function verdictWord(outcome: 'hit' | 'crit' | 'miss'): string {
  return outcome === 'crit' ? 'CRIT' : outcome === 'hit' ? 'HIT' : 'MISS';
}

/** Green when the party landed it, red when the party is on the receiving end, muted
 *  for a miss whoever swung. `byParty` is absent on an older beat: stay neutral. */
function verdictTone(outcome: 'hit' | 'crit' | 'miss'): string {
  if (outcome === 'miss') return 'pab-v--miss';
  const mine = resultBeat.value?.byParty;
  if (mine == null) return 'pab-v--neutral';
  if (outcome === 'crit') return mine ? 'pab-v--crit' : 'pab-v--bad';
  return mine ? 'pab-v--good' : 'pab-v--bad';
}

function signed(n: number): string {
  return `${n >= 0 ? '+' : '−'}${Math.abs(n)}`;
}
</script>

<template>
  <div v-if="beat" class="pab" :class="[toneClass, docked ? `pab--at-${dockPlace}` : '', { 'pab--stacked': stacked, 'pab--dock': docked, 'pab--rolls': (resultBeat?.rolls?.length ?? 0) > 0, 'pab--mappick': mapPick, 'pab--flash': !!resultBeat || !!declareBeat }]" :data-docked="docked ? dockPlace : undefined" :data-toast-avoid="confirmBeat || beat.kind === 'decision' ? '' : undefined">
    <div class="pab-text">
      <div class="pab-title" :title="beat.title">{{ beat.title }}</div>
      <div v-if="beat.sub" class="pab-sub">{{ beat.sub }}</div>
      <div v-if="declareBeat?.intent" class="pab-intent">{{ declareBeat.intent }}</div>
      <!-- The two-stage roll reveal (Update 1, Phase 1): the die is shown as
           it stands — natural, bonus, total, the defense — so a reroll or an
           interrupt is decided on the numbers, not on a guess. -->
      <div v-if="decisionBeat?.roll" class="pab-roll" data-testid="pab-roll">
        <span class="pab-die">d20 {{ decisionBeat.roll.natural }}</span>
        <span class="pab-math">{{ decisionBeat.roll.bonus >= 0 ? '+' : '−' }}{{ Math.abs(decisionBeat.roll.bonus) }} = {{ decisionBeat.roll.total }}</span>
        <span class="pab-vs">vs {{ decisionBeat.roll.vs }}</span>
        <span class="pab-verdict">{{ decisionBeat.roll.verdict }}</span>
      </div>
      <!-- The result's own rolls, one row per target. The TOTAL is the handle:
           hover on a desktop, tap on a phone, and the named terms the engine
           used open underneath it. Without this the feed said "MISS" and the
           player had no way to learn which −2 decided it. -->
      <div
        v-for="(roll, i) in (resultBeat?.rolls ?? [])" :key="`${resultBeat!.id}-${i}`"
        class="pab-roll pab-roll--result" data-testid="pab-result-roll"
      >
        <!-- One verdict PER SWING, large and toned (cJ1ROyht1CSkeFJl4pOY /
             8G95fyWI83Fpfxx2OvNQ): a two-attack card used to carry one summary over
             both rolls, and nothing on the bar said at a glance whether the hit was
             yours or theirs. -->
        <span class="pab-hitword" :class="verdictTone(roll.outcome)">{{ verdictWord(roll.outcome) }}</span>
        <span v-if="(resultBeat!.rolls ?? []).length > 1" class="pab-vs">{{ roll.target }}</span>
        <span class="pab-die" :class="verdictTone(roll.outcome)">d20 {{ roll.natural }}</span>
        <!-- The whole arithmetic, not just the die and the total: the modifier was the
             piece a reader had to guess at. -->
        <span class="pab-math">{{ signed(roll.total - roll.natural) }}</span>
        <StatBreakdown :data="roll.data" label="Attack" class="pab-bd">
          <span class="pab-math">= {{ roll.total }}</span>
        </StatBreakdown>
        <!-- The space before the defence and before the damage type is written as part
             of the interpolation on purpose. Inside a `<template>` Vue's whitespace
             condensing strips a leading space, and the bar read "vs AC15" and "5poison"
             on every roll of every delve, at 1440x900 and at 390x844 alike. -->
        <span class="pab-vs">vs {{ roll.vs }}{{ roll.defenceValue != null ? ' ' + roll.defenceValue : '' }}</span>
        <!-- The dash is load-bearing too: a bare number after the defence read as part of
             it ("vs AC 15  5"), which is the opposite of the ask that put it there. -->
        <span v-if="roll.damage != null" class="pab-dmg" :class="verdictTone(roll.outcome)"
        >{{ '— ' }}<template v-if="roll.damageParts.length > 1">{{ damagePartsText(roll.damageParts, roll.damageLabels, beat.title.split(' — ').slice(1).join(' — ')) }} = </template>{{ roll.damage }}{{ roll.damageType ? ' ' + roll.damageType : '' }}{{ roll.fate }}</span>
      </div>
      <div v-if="decisionBeat?.held" class="pab-sub pab-sub--hint">
        Held — decide when ready.
      </div>
      <div v-else-if="countdownSecs != null" class="pab-sub pab-sub--hint">
        {{ countdownSecs }}s to decide.
      </div>
    </div>

    <div class="pab-actions">
      <!-- ── Declare: watch it land, or hurry it along ── -->
      <template v-if="declareBeat">
        <button type="button" class="pab-btn" title="Show the next beat now" @click="emit('skip')">Skip →</button>
      </template>

      <!-- ── Decision: only legal options, plus Hold ── -->
      <template v-else-if="decisionBeat">
        <button
          v-for="o in decisionBeat.options" :key="o.key"
          type="button"
          class="pab-btn"
          :class="{ 'pab-btn--primary': o.primary, 'pab-btn--wrap': o.wrap }"
          :title="o.hint ?? o.label"
          @click="emit('choose', o.key)"
        >{{ o.label }}</button>
        <button
          v-if="decisionBeat.canHold && !decisionBeat.held"
          type="button"
          class="pab-btn"
          title="Stop the clock — the window stays open until you continue"
          @click="emit('hold')"
        >Hold</button>
        <button
          v-else-if="decisionBeat.held"
          type="button"
          class="pab-btn pab-btn--primary"
          title="Release the hold and let the beat resume"
          @click="emit('continue')"
        >Continue</button>
        <!-- 0.8.351 (O-FLOW-UX, decision 11): the docked window moves to its other place; the choice is remembered. -->
        <button
          v-if="docked && dockToggleLabel"
          type="button"
          class="pab-btn pab-btn--dock"
          data-testid="pab-dock-toggle"
          :title="`${dockToggleLabel} (remembered on this device)`"
          :aria-label="dockToggleLabel"
          @click="emit('dock-toggle')"
        >{{ dockPlace === 'bottom' ? '⇡' : dockPlace === 'top' ? (dockToggleLabel.includes('corner') ? '⇲' : '⇣') : '⇡' }}</button>
      </template>

      <!-- ── Result: the flashes queue up, so Skip advances now ── -->
      <template v-else-if="resultBeat">
        <button type="button" class="pab-btn" title="Show the next beat now" @click="emit('skip')">Skip →</button>
      </template>

      <!-- ── Confirm ── -->
      <template v-else-if="confirmBeat">
        <button
          v-for="o in confirmBeat.options" :key="o.key"
          type="button"
          class="pab-btn"
          :class="{ 'pab-btn--primary': o.primary, 'pab-btn--wrap': o.wrap }"
          :title="o.hint ?? o.label"
          @click="emit('choose', o.key)"
        >{{ o.label }}</button>
      </template>
    </div>

    <!-- Auto-advance drain (declare / result). The :key restarts the CSS
         animation whenever a new beat takes the banner. -->
    <div
      v-if="scaledHoldMs"
      :key="`${beat.id}:${scaledHoldMs}`"
      class="pab-progress"
      :style="{ animationDuration: `${scaledHoldMs}ms` }"
    />
    <!-- Decision countdown drains on a real clock, not an animation, so a
         reopened tab shows the truth. -->
    <div v-else-if="countdownPct != null" class="pab-countdown" :style="{ width: `${countdownPct}%` }" />
  </div>
</template>

<style scoped>
.pab {
  position: absolute;
  /* Above the turn-economy strip and targeting bar — at 18px the enemy
     declaration covered the player's own action row, hiding Hold
     */
  bottom: 132px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 92;
  min-width: 320px;
  max-width: min(560px, calc(100vw - 24px));
  display: flex;
  align-items: center;
  /* The buttons drop under the text rather than off the end of the bar
     (KJyp48kzhJss2sSwdXRO) — the banner is clipped (`overflow: hidden`), so a
     row that cannot shrink loses its last button entirely. */
  flex-wrap: wrap;
  gap: 14px;
  padding: 10px 16px;
  border-radius: var(--border-radius-md);
  background: rgba(16, 18, 24, 0.95);
  border: 1px solid rgba(255, 255, 255, 0.16);
  color: #e8e6df;
  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(4px);
  overflow: hidden;
}
/* 0.8.330 (client review): a DECISION outranks the expanded hero card on a phone (`.eap--compact:not(.eap--collapsed)`
   is 95 so the sheet is not half-covered by an idle banner) — the free Stand up lives on the expanded card, and the
   short-rest window that follows opened under it, where its button could not be pressed until the 43 s timer gave up. */
.pab.pab--decision { z-index: 96; }
/* 0.8.348 D-RUNS: a map-answered window docks at the top edge (see `mapPick`). */
.pab.pab--mappick { top: 12px; bottom: auto; max-width: min(460px, calc(100vw - 24px)); padding: 8px 12px; }
.pab--hit { border-color: rgba(220, 110, 100, 0.55); }
.pab--bad { border-color: rgba(220, 110, 100, 0.55); }
.pab--miss { border-color: rgba(120, 160, 220, 0.45); }
.pab--crit { border-color: rgba(232, 180, 64, 0.7); }
.pab--good { border-color: rgba(140, 210, 120, 0.55); }
.pab--neutral { border-color: rgba(255, 255, 255, 0.16); }
.pab--decision { border-color: rgba(232, 180, 64, 0.55); }
.pab--held { border-color: rgba(143, 199, 255, 0.6); }

/* The title keeps a readable column whatever the buttons need (S9, C15: "Ready which power?" was 60px wide). */
.pab-text { flex: 1; min-width: 160px; }
/* S9 (C15): a long option list stacks under the title and wraps as chips; the banner may grow to a column.
   `flex-wrap: nowrap` is load-bearing: wrapping a COLUMN with a bounded height (the phone band's
   `max-height`) spills into a second COLUMN, which put every button off the right edge of the banner. */
.pab--stacked { flex-direction: column; flex-wrap: nowrap; align-items: stretch; max-width: min(640px, calc(100vw - 24px)); }
.pab--stacked .pab-actions { justify-content: flex-start; }
.pab-title { font-weight: 700; font-size: var(--text-lg); line-height: 1.25; }
.pab-sub { font-size: var(--text-sm); opacity: 0.8; margin-top: 2px; }
.pab-sub--hint { color: var(--accent-blue); opacity: 1; }
.pab-intent { font-size: var(--text-xs); font-style: italic; opacity: 0.62; margin-top: 2px; }
.pab-roll { display: flex; gap: 8px; align-items: baseline; margin-top: 4px; font-size: var(--text-sm); flex-wrap: wrap; }
.pab-bd { display: inline-flex; }
.pab-die {
  font-weight: 800; font-size: var(--text-lg); color: #ffd257;
  padding: 1px 7px; border: 1px solid rgba(255, 210, 87, 0.55); border-radius: var(--border-radius);
}
.pab-math { opacity: 0.9; font-variant-numeric: tabular-nums; }
.pab-vs { opacity: 0.7; }
.pab-verdict { color: var(--accent-blue); font-weight: 600; }

/* The swing's verdict, per roll. Bigger than the rest of the row on purpose: it is the
   one thing a player reads while the banner is still on screen. */
.pab-hitword {
  font-weight: 800; font-size: var(--text-lg); line-height: 1; letter-spacing: 0.04em;
  padding: 2px 8px; border-radius: var(--border-radius); border: 1px solid currentColor;
  font-variant-numeric: tabular-nums;
}
.pab-dmg { font-weight: 700; font-variant-numeric: tabular-nums; }
/* Tones, shared by the verdict chip, the die and the damage on the same row. */
.pab-v--good { color: #8cd278; border-color: rgba(140, 210, 120, 0.7); }
.pab-v--bad { color: #e8917c; border-color: rgba(232, 145, 124, 0.7); }
.pab-v--crit { color: #ffd257; border-color: rgba(255, 210, 87, 0.75); }
.pab-v--miss { color: #9aa4b4; border-color: rgba(154, 164, 180, 0.5); opacity: 0.82; }
.pab-v--neutral { color: var(--text-primary); border-color: rgba(255, 255, 255, 0.35); }
/* The tone classes come after `.pab-die` and match it for specificity, so the die takes
   the row's colour instead of the fixed gold. */
.pab-roll--result { row-gap: 2px; }

/* `flex-shrink: 0` here kept the row at its one-line width whatever the banner
   could give it, so `flex-wrap` never fired and the overflow was clipped. It
   shrinks now, and wraps inside itself when it must — down to its widest button
   and no further (`min-width: auto`, left alone deliberately: at `0` the row
   collapses to nothing on a phone and every button lands off the right edge). */
.pab-actions { display: flex; gap: 8px; flex-shrink: 1; flex-wrap: wrap; justify-content: flex-end; }
.pab-btn {
  background: none;
  border: 1px solid rgba(255, 255, 255, 0.22);
  border-radius: var(--border-radius);
  color: #d8d4c8;
  cursor: pointer;
  font-size: var(--text-xs);
  font-weight: 600;
  padding: 5px 12px;
  white-space: nowrap;
}
.pab-btn:hover { background: rgba(255, 255, 255, 0.08); }
/* A button whose label is the card's own printed sentence (GAP-7's either/or
   branches): it wraps and is never clipped — `white-space: nowrap` above would
   push a long branch off the bar. */
.pab-btn--wrap {
  white-space: normal;
  text-align: left;
  max-width: min(42ch, 44vw);
  line-height: 1.3;
  padding: 6px 12px;
}
.pab-btn--primary {
  border-color: rgba(143, 199, 255, 0.6);
  color: var(--accent-blue);
}
.pab-btn--primary:hover { background: rgba(143, 199, 255, 0.12); }

.pab-progress {
  position: absolute;
  left: 0; bottom: 0;
  height: 3px;
  background: linear-gradient(90deg, var(--accent-blue), #ffd257);
  animation: pab-drain linear forwards;
}
@keyframes pab-drain {
  from { width: 100%; }
  to { width: 0%; }
}
.pab-countdown {
  position: absolute;
  left: 0; bottom: 0;
  height: 3px;
  background: linear-gradient(90deg, #ffd257, #e8917c);
  transition: width 0.1s linear;
}

/* ── Phone: the banner's own band (see EngineTargetPanel's phone note).
      It sits directly above the Actor strip — §11: nothing the banner
      shows may cover your own controls — with the buttons wrapping under
      the text and the text truncating rather than growing the band. */
/* U-FLOW: docked beside the map (desktop and tablet) — the map's top-right corner, where the Targets panel sits and
   which a pick has no use for while it is open; it scrolls inside itself and never reaches the board's middle. */
@media (min-width: 768px) {
  .pab.pab--dock {
    top: 56px; right: 12px; bottom: auto; left: auto;
    transform: none;
    width: 340px; min-width: 0; max-width: min(340px, calc(100% - 24px));
    max-height: calc(100% - 200px);
    overflow-y: auto;
    flex-direction: column; flex-wrap: nowrap; align-items: stretch;
  }
  .pab.pab--dock .pab-actions { justify-content: flex-start; }
  .pab.pab--dock .pab-btn--wrap { max-width: none; }
  /* 0.8.351 (O-FLOW-UX, decision 11): moved to the top edge by the player — centred along the map's top, short. */
  .pab.pab--dock.pab--at-top {
    top: 12px; left: 50%; right: auto; transform: translateX(-50%);
    width: min(560px, calc(100% - 24px)); max-width: min(560px, calc(100% - 24px));
    max-height: min(40%, 320px);
  }
  /* A narrow map (a tablet beside the rail and the sidebar): no corner is clear of the centre at 340px, so the pick
     takes a bounded band along the map's foot instead — the phone's bottom sheet, scrolling inside. */
  @container proving-map (max-width: 700px) {
    /* Every beat, not only the picks: on a map this narrow the centred banner sat on the tabbed panel's buttons. */
    .pab { bottom: 64px; left: 8px; right: 8px; transform: none; min-width: 0; max-width: none; width: auto; }
    .pab.pab--dock {
      top: auto; bottom: 64px; left: 8px; right: 8px;
      width: auto; max-width: none;
      max-height: 30%;
    }
  }
}
@media (max-width: 767px) {
  .pab {
    /* 0.8.351 (O-FLOW-UX): above the hero strip AND the folded notes line (VttPage sets --delve-notes-h).
       0.8.351 (O-ROUTE-UX): and above the folded Targets line (--delve-targets-h). */
    bottom: calc(56px + var(--delve-notes-h, 0px) + var(--delve-targets-h, 0px));
    left: 8px; right: 8px;
    transform: none;
    min-width: 0; max-width: none; width: auto;
    max-height: 112px;
    overflow-y: auto;
    overscroll-behavior: contain;
    flex-wrap: wrap;
    gap: 8px;
    padding: 8px 12px;
  }
  .pab-title { font-size: var(--text-base); }
  /* Two lines, then an ellipsis: a long declaration never pushes the
     buttons out of the band. */
  .pab-sub, .pab-intent {
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2;
    line-clamp: 2; overflow: hidden;
  }
  .pab-actions { flex-basis: 100%; justify-content: flex-start; }
  /* 0.8.351 (O-FLOW-UX): a declaration or a result has one button (Skip) — it sits beside the text instead of taking a
     row of its own, which made every flash ~50 px taller over the map. */
  .pab.pab--flash { flex-wrap: nowrap; align-items: flex-start; padding: 6px 10px; gap: 6px; }
  .pab.pab--flash .pab-actions { flex-basis: auto; }
  .pab.pab--flash .pab-btn { min-height: 30px; padding: 3px 8px; }
  .pab.pab--flash .pab-text { min-width: 0; }
  .pab.pab--flash .pab-intent { display: none; }
  /* One line for the flash's title ("Matrix swordmage auto L15 — Melee Basic Attack" took two); the whole title is its hover. */
  .pab.pab--flash .pab-title { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .pab.pab--flash .pab-hitword { font-size: var(--text-base); padding: 1px 5px; }
  .pab.pab--flash .pab-die { font-size: var(--text-sm); padding: 0 5px; }
  /* A stacked window (a rest, a Ready trigger list) is a column of choices: it gets the height it needs
     rather than hiding half of them behind a 112px scroll. It still stops above your own controls. */
  .pab--stacked { max-height: min(52vh, 420px); }
  /* U-FLOW (iVg9UzWNZlzKN0uEwGWS #4): a pick or a choice list is the bottom sheet — it scrolls inside a band that stops
     short of the map's middle, so the square to tap (Shadow Step's) stays in reach under the clock. */
  /* 0.8.351 (O-FLOW-UX, decision 11 + "the phone pick list is a 220 px scroll"): a window answered on the map docks at
     the TOP EDGE, under the folded room card, short, so the lit squares below stay in reach under the clock; the player
     can move it to the foot (remembered). A long choice list that is not a map pick (the short rest's surges, Ready's
     triggers) fits the screen instead of scrolling inside 220 px — the map is not what it needs. */
  .pab.pab--dock { top: auto; bottom: calc(56px + var(--delve-notes-h, 0px) + var(--delve-targets-h, 0px)); max-height: calc(100% - 64px - var(--delve-notes-h, 0px) - var(--delve-targets-h, 0px) - var(--prh-bottom, 48px)); }
  .pab.pab--dock.pab--at-top { top: calc(var(--prh-bottom, 48px) + 6px); bottom: auto; }
  .pab.pab--dock.pab--mappick { max-height: min(30%, 240px); }
  .pab-btn--dock { min-height: 32px; padding: 4px 10px; }
  /* A result carrying its rolls is taller than one line per swing now (verdict, die,
     modifier, total, defence, damage) and every row of it is worth reading: give it the
     room rather than hiding the second swing behind a scroll. It still stops above your
     own controls. */
  .pab--rolls { max-height: min(40vh, 300px); }
  /* The rows wrap inside themselves on a narrow phone; the verdict stays first. */
  .pab-hitword { font-size: var(--text-lg); padding: 1px 6px; }
  .pab-roll--result { font-size: var(--text-xs); column-gap: 6px; }
  .pab-btn { padding: 7px 12px; min-height: 38px; }
}
</style>
