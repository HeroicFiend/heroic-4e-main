<script setup lang="ts">
/**
 * EngineActorPanel — "the creature you control" (ENCOUNTER-ENGINE-PLAN §3.17).
 *
 * Top-left of the map, below the top bar. Purely presentational: every value
 * comes from the spoiler-safe `ActorPanelModel` the composables compute from
 * the engine's PlayerView, and every control is an emit. Nothing here reaches
 * into engine state, so the panel can never leak what the view withholds.
 *
 * The action chips are the 4e action economy made visible — a player who can
 * see their standard/move/minor grey out as they spend them stops guessing
 * what the turn still owes them.
 */
import { computed, ref, watch } from 'vue';
import type {
  ActorButton, ActorButtonKind, ActorConditionChip, ActorConditional, ActorPanelModel,
} from './engineUi.js';
import { moveChip } from './engineUi.js';
import StatBreakdown from '../common/StatBreakdown.vue';
import { markEffectWords, markPenaltyNumber } from '../../utils/markWords.js';
import { engineDefenceBreakdown, unavailable } from '../../utils/statBreakdowns.js';
import type { StatBreakdownData } from '@heroic4e/shared/rules/statBreakdown.js';
import { safeImageUrl } from '../../utils/safeUrl.js';

const props = defineProps<{
  model: ActorPanelModel;
  /** Mobile: collapse to a one-line strip that expands on tap. */
  compact?: boolean;
  /** A command is in flight: every action button is off until it lands. */
  busy?: boolean;
}>();

const emit = defineEmits<{
  (e: 'action', kind: ActorButtonKind, button: ActorButton): void;
  (e: 'toggle-conditional', id: string, state: 'auto' | 'on' | 'off'): void;
  /** Update 1 (S6): end the stance (or the effect whose clock is yours) the chip carries. */
  (e: 'end-effect', id: string, cost: 'free' | 'minor' | 'standard'): void;
  (e: 'open-sheet'): void;
  /** JAM6xcDQc3UFK9WYWYG0: act as another of this seat's heroes. */
  (e: 'pick-hero', id: string): void;
  /** 0.8.351 (F-MISC): open "Misc defense…" on this hero. */
  (e: 'misc-defense'): void;
}>();

/** "End Storm of Blades stance (free action)" — what the chip's End control costs; S7: a conjuration or a summon says "Dismiss" instead (endTitle). */
function endChipTitle(c: ActorConditionChip): string {
  return c.endTitle ?? `End ${c.label} (${c.canEnd} action)`;
}

const TRI_STATES = ['auto', 'on', 'off'] as const;

// ── Identity ──────────────────────────────────────────────────────────────
/** 0.8.363 (E, SVo3WfPA "can't end turn"): End my turn is pinned under the hero's name, outside the list
 *  of context buttons at the card's foot — on a short map the card scrolls inside itself and the list's end (where the
 *  button was) could sit out of sight, and on the hero tab the tab strip's own End my turn is hidden. */
const pinnedButtons = computed(() => props.model.buttons.filter(b => b.kind === 'endTurn'));
const listButtons = computed(() => props.model.buttons.filter(b => b.kind !== 'endTurn'));

const initials = computed(() => props.model.name
  .split(/\s+/)
  .filter(Boolean)
  .slice(0, 2)
  .map(w => w[0]?.toUpperCase() ?? '')
  .join('') || '?');

const subtitle = computed(() => {
  const cls = props.model.className;
  return cls ? `${cls} · Level ${props.model.level}` : `Level ${props.model.level}`;
});

// ── Health ────────────────────────────────────────────────────────────────
const hpPct = computed(() => props.model.maxHp > 0
  ? Math.max(0, Math.min(100, (props.model.hp / props.model.maxHp) * 100))
  : 0);

/** Temp hp rides on top of the bar as its own lighter segment, clipped to
 *  whatever room is left — 4e temps are a shield, not extra max hp. */
const tempPct = computed(() => {
  if (props.model.tempHp <= 0 || props.model.maxHp <= 0) return 0;
  const raw = (props.model.tempHp / props.model.maxHp) * 100;
  return Math.max(0, Math.min(100 - hpPct.value, raw));
});

const hpTone = computed(() => {
  if (props.model.dead) return 'dead';
  if (props.model.dying) return 'dying';
  if (props.model.bloodied) return 'bloodied';
  return 'ok';
});

const hpTitle = computed(() => {
  const t = props.model.tempHp > 0 ? ` (+${props.model.tempHp} temp)` : '';
  return `${props.model.hp} of ${props.model.maxHp} hit points${t}`;
});

const surgeTitle = computed(() =>
  `Healing surges — ${props.model.surges} of ${props.model.surgesPerDay} left, `
  + `each restores ${props.model.surgeValue} hp`);

// ── Phase ─────────────────────────────────────────────────────────────────
const phaseLine = computed(() => {
  const m = props.model;
  switch (m.phase) {
    case 'exploration': return 'Exploring';
    case 'surprise': return `Surprise round · ${m.isTurn ? 'your turn' : m.turnHeroName ? `${m.turnHeroName}'s turn` : 'waiting'}`;
    case 'combat': return `Round ${m.round} · ${m.isTurn ? 'your turn' : m.turnHeroName ? `${m.turnHeroName}'s turn` : 'waiting'}`;
    case 'cleared': return 'Room cleared';
    case 'ended': return 'Ended';
    default: return 'Setting the table…';
  }
});

// ── Action economy ────────────────────────────────────────────────────────
const charged = computed(() => props.model.actions?.charged === true);

interface ActionChip {
  key: 'standard' | 'move' | 'minor';
  glyph: string;
  label: string;
  spent: boolean;
  title: string;
}

const actionChips = computed<ActionChip[]>(() => {
  const a = props.model.actions;
  if (!a) return [];
  // 0.8.370 (IAUOuRYM): the squares left in the open move and the move actions still in hand (engineUi `moveChip`).
  const mv = moveChip(a, props.model.speed);
  return [
    {
      key: 'standard',
      glyph: '⚔',
      label: a.standard > 1 ? `Standard ×${a.standard}` : 'Standard',
      spent: charged.value || a.standard <= 0,
      title: charged.value
        ? 'Charging — the charge spends the whole turn'
        : `Standard actions remaining: ${a.standard}`,
    },
    {
      key: 'move',
      glyph: '👣',
      label: mv.label,
      spent: charged.value || mv.spent,
      title: mv.title,
    },
    {
      key: 'minor',
      glyph: '✦',
      label: a.minor > 1 ? `Minor ×${a.minor}` : 'Minor',
      spent: charged.value || a.minor <= 0,
      title: `Minor actions remaining: ${a.minor}`,
    },
  ];
});

const DEF_KEYS = [['ac', 'AC'], ['fort', 'Fort'], ['ref', 'Ref'], ['will', 'Will']] as const;
const defenseCells = computed(() => {
  const d = props.model.defenses;
  if (!d) return null;
  return DEF_KEYS.map(([key, short]) => ({
    key, short, value: d[key],
    // The engine builds each defence from named terms and view.ts keeps only
    // the number; until it carries them through, say so rather than guess.
    data: engineDefenceBreakdown(props.model.defenseTerms?.[key], d[key], short),
  }));
});

/** Hit points arrive as a bare number on the player view, and they are the
 *  hero's CURRENT total rather than a sum of sources — there is no
 *  decomposition to show, only the sheet to point at. Surges are seated the
 *  same way: the view publishes the count and the value, not their parts. */
const hpBd = computed(() => unavailable('engineHp'));
/** oIKToGyb2AcSQAGblyl7: the surge VALUE on the card, with what it is made of. The rule
 *  is one quarter of maximum hit points (rounded down); anything above that is the sheet's own bonuses
 *  (Durable-style feats, items), which the view carries only as the finished number. */
const surgesBd = computed<StatBreakdownData>(() => {
  const m = props.model;
  const base = Math.floor(m.maxHp / 4);
  const extra = m.surgeValue - base;
  return {
    total: m.surgeValue,
    terms: [
      { label: '¼ of max hp', value: base, type: 'base', source: `${m.maxHp} max hp` },
      ...(extra !== 0 ? [{ label: extra > 0 ? 'bonuses (feats, items)' : 'penalties', value: extra, type: 'untyped' as const, source: 'from the sheet' }] : []),
    ],
    caption: `Surge value: hit points regained per surge spent. ${m.surges} of ${m.surgesPerDay} left.`,
  };
});

function signed(n: number): string {
  return n >= 0 ? `+${n}` : `${n}`;
}

function conditionalTitle(c: ActorConditional): string {
  const applies = c.applies === 'manual'
    ? 'The engine cannot tell — you decide.'
    : c.applies ? 'Applies right now.' : 'Does not apply right now.';
  return `${c.source} — ${applies}`;
}

// ── Compact strip ─────────────────────────────────────────────────────────
const expanded = ref(false);
watch(() => props.compact, (isCompact) => { if (!isCompact) expanded.value = false; });
const collapsed = computed(() => props.compact === true && !expanded.value);
</script>

<template>
  <div
    class="eap"
    :class="[`eap--${hpTone}`, { 'eap--compact': compact, 'eap--collapsed': collapsed, 'eap--busy': busy }]"
    :aria-busy="busy ? 'true' : undefined"
  >
    <!-- ── Collapsed mobile strip ── -->
    <!-- 0.8.351 (V-TABLE-B, F-MISC's gap): a phone's collapsed strip has no defence row, so its "± misc" sits beside it. -->
    <div v-if="collapsed" class="eap-strip-row">
    <button
      class="eap-strip"
      :class="{ 'eap-strip--go': model.isTurn && model.phase === 'combat' }"
      :aria-expanded="false"
      :aria-label="`${model.name} — show your character panel`"
      @click="expanded = true"
    >
      <span class="eap-strip-name">{{ model.name }}</span>
      <span class="eap-bar eap-bar--mini" :title="hpTitle">
        <span class="eap-bar-hp" :style="{ width: `${hpPct}%` }" />
        <span v-if="tempPct > 0" class="eap-bar-temp" :style="{ left: `${hpPct}%`, width: `${tempPct}%` }" />
      </span>
      <span class="eap-strip-hp">{{ model.hp }}<span class="eap-dim">/{{ model.maxHp }}</span></span>
      <span v-for="c in actionChips" :key="c.key" class="eap-act eap-act--mini" :class="{ 'eap-act--spent': c.spent }" :title="c.title">
        <UiGlyph :glyph="c.glyph" />
      </span>
      <span v-if="busy" class="eap-strip-busy" title="Working…" aria-hidden="true">…</span>
      <span class="eap-strip-more" aria-hidden="true">▾</span>
    </button>
    <button
      type="button" class="eap-misc eap-strip-misc" data-testid="eap-strip-misc-defense"
      :class="{ 'eap-misc--on': !!model.miscDefense }"
      :aria-label="model.miscDefense ? `Misc defense by hand: ${model.miscDefense} — change it` : 'Misc defense — set a standing bonus or penalty to your defenses by hand'"
      @click="emit('misc-defense')"
    >± {{ model.miscDefense ?? 'misc' }}</button>
    </div>

    <template v-else>
      <div class="eap-eyebrow">{{ model.heroes?.length ? 'Your heroes' : 'Your hero' }}</div>
      <!-- JAM6xcDQc3UFK9WYWYG0: one player, several heroes — the strip picks who the card and the bar speak for -->
      <div v-if="model.heroes?.length" class="eap-heroes" role="tablist" aria-label="Your heroes">
        <button
          v-for="h in model.heroes" :key="h.id"
          class="eap-hero-tab"
          :class="{ 'eap-hero-tab--active': h.active, 'eap-hero-tab--turn': h.isTurn }"
          type="button"
          role="tab"
          :aria-selected="h.active"
          :title="h.isTurn ? `${h.name} — its turn` : `Act as ${h.name}`"
          @click="emit('pick-hero', h.id)"
        ><img v-if="h.portraitUrl" :src="safeImageUrl(h.portraitUrl) ?? undefined" alt="" class="eap-hero-pic" /><span v-else-if="h.initials" class="eap-hero-pic eap-hero-pic--initials" :class="{ 'eap-hero-pic--creature': h.creature }" aria-hidden="true">{{ h.initials }}</span>{{ h.name }}<span v-if="h.isTurn" class="eap-hero-turn" aria-hidden="true"> ●</span></button>
      </div>
      <!-- ── Identity ── -->
      <div class="eap-head">
        <button
          class="eap-portrait"
          :title="`${model.name} — open the character sheet`"
          :aria-label="`Open ${model.name}'s character sheet`"
          @click="emit('open-sheet')"
        >
          <img v-if="model.portraitUrl" :src="safeImageUrl(model.portraitUrl) ?? undefined" alt="" class="eap-portrait-img" />
          <span v-else class="eap-initials">{{ initials }}</span>
        </button>
        <div class="eap-ident">
          <div class="eap-name" :title="model.name">{{ model.name }}</div>
          <div class="eap-sub">{{ subtitle }}</div>
        </div>
        <button
          v-if="compact"
          class="eap-collapse"
          aria-label="Collapse the character panel"
          title="Collapse"
          @click="expanded = false"
        >▴</button>
        <span v-else-if="busy" class="eap-busy-note" title="Working…">working…</span>
      </div>

      <!-- 0.8.363 (E, SVo3WfPA): End my turn, pinned (sticky while the card scrolls), with its reason when it is refused. -->
      <div v-if="pinnedButtons.length" class="eap-pinned">
        <button
          v-for="b in pinnedButtons" :key="`pin:${b.kind}`"
          type="button"
          class="eap-btn eap-btn--primary"
          data-testid="eap-end-turn"
          data-toast-avoid
          :disabled="!b.enabled || busy"
          :title="busy ? 'Working… (the last action has not been answered yet)' : (b.hint ?? b.label)"
          @click="emit('action', b.kind, b)"
        >
          <span class="eap-btn-label">{{ b.label }}<span v-if="busy" class="eap-btn-dots" aria-hidden="true"> …</span></span>
          <span v-if="busy" class="eap-btn-why">waiting on the last action</span>
          <span v-else-if="!b.enabled && b.why" class="eap-btn-why">{{ b.why }}</span>
        </button>
      </div>

      <!-- ── Health ── -->
      <div class="eap-hp">
        <span class="eap-bar" :class="{ 'eap-bar--pulse': model.dying }" :title="hpTitle">
          <span class="eap-bar-hp" :style="{ width: `${hpPct}%` }" />
          <span v-if="tempPct > 0" class="eap-bar-temp" :style="{ left: `${hpPct}%`, width: `${tempPct}%` }" />
        </span>
        <span class="eap-hp-text" :title="hpTitle">
          <StatBreakdown :data="hpBd" label="Hit points">
            {{ model.hp }}<span class="eap-dim">/{{ model.maxHp }}</span>
          </StatBreakdown>
          <span v-if="model.tempHp > 0" class="eap-temp-text" :title="`${model.tempHp} temporary hit points`">
            +{{ model.tempHp }}
          </span>
        </span>
      </div>

      <div v-if="model.dying || model.dead" class="eap-dying">
        <span v-if="model.dead" class="eap-chip eap-chip--bad">Dead</span>
        <template v-else>
          <span class="eap-chip eap-chip--bad">Dying</span>
          <!-- 0.8.351 (O-TRAITS): Unnatural Vitality keeps a dying revenant conscious (dazed) — it acts, and a failed save drops it. -->
          <!-- 0.8.363 (E, IAPhojSU): "dazed" only while a daze is on (Superior Will can end Unnatural Vitality's). -->
          <span v-if="model.consciousDying" class="eap-chip eap-chip--warn" :title="model.consciousDyingDazed === false ? 'Conscious while dying (Unnatural Vitality): the daze is gone, so your turn has its usual actions; you still make death saving throws, and a failed one knocks you unconscious' : 'Conscious while dying (Unnatural Vitality): you are dazed and can act; you still make death saving throws, and a failed one knocks you unconscious'">
            {{ model.consciousDyingDazed === false ? 'Conscious · not dazed' : 'Conscious · dazed' }}
          </span>
          <span v-if="model.stable" class="eap-chip eap-chip--good" title="Stable — no more death saves until you take damage">
            Stable
          </span>
          <span class="eap-pips" :title="`${model.deathFailures} of ${model.deathSavesToDie ?? 3} death-save failures`" aria-label="Death save failures">
            <span
              v-for="i in (model.deathSavesToDie ?? 3)" :key="`df${i}`"
              class="eap-pip"
              :class="{ 'eap-pip--lit': i <= model.deathFailures }"
            />
          </span>
        </template>
      </div>

      <!-- ── Resources ── -->
      <div class="eap-res">
        <span class="eap-chip" :title="surgeTitle">
          <StatBreakdown :data="surgesBd" label="Surge value">
            Surges <b>{{ model.surges }}</b><span class="eap-dim">/{{ model.surgesPerDay }}</span><span class="eap-dim"> · {{ model.surgeValue }} hp each</span>
          </StatBreakdown>
        </span>
        <span v-if="model.actionPoints > 0" class="eap-chip eap-chip--ap" title="Action points">
          <b>{{ model.actionPoints }}</b> AP
        </span>
        <span v-if="model.potions > 0" class="eap-chip" :title="`Healing potions on your belt: ${model.potions}`">
          <UiGlyph name="flask-conical" /> {{ model.potions }}
        </span>
        <!-- Update 1 (S4): every use pool the hero carries, beside AP and surges. -->
        <span v-for="pool in model.pools" :key="pool.key" class="eap-chip eap-chip--pool" :title="pool.title">
          {{ pool.label }} <b>{{ pool.value }}</b><span class="eap-dim">/{{ pool.max }}</span>
        </span>
      </div>

      <!-- ── Phase + action economy ── -->
      <div class="eap-phase" :class="{ 'eap-phase--go': model.isTurn && model.phase === 'combat' }">
        {{ phaseLine }}
      </div>

      <div v-if="model.actions" class="eap-acts" :class="{ 'eap-acts--charged': charged }">
        <span
          v-for="c in actionChips" :key="c.key"
          class="eap-act"
          :class="{ 'eap-act--spent': c.spent }"
          :title="c.title"
        >
          <span class="eap-act-glyph" aria-hidden="true"><UiGlyph :glyph="c.glyph" /></span>{{ c.label }}
        </span>
        <span
          class="eap-act"
          :class="{ 'eap-act--spent': model.actions.immediateUsed }"
          :title="model.actions.immediateUsed
            ? 'Immediate action already used — it comes back at the start of your next turn'
            : 'Immediate action available — one interrupt or reaction between your turns'"
        >Immediate</span>
        <span v-if="charged" class="eap-act-note">charged</span>
      </div>

      <!-- 0.8.351 (V-TABLE-B): with no defence row to sit in (no defences in the view), the misc editor still opens here. -->
      <div v-if="!defenseCells" class="eap-def">
        <button type="button" class="eap-misc" data-testid="eap-misc-defense" :class="{ 'eap-misc--on': !!model.miscDefense }" @click="emit('misc-defense')">± {{ model.miscDefense ?? 'misc' }}</button>
      </div>
      <div v-if="defenseCells" class="eap-def" title="Your effective defenses right now">
        <template v-for="(c, i) in defenseCells" :key="c.key">
          <span v-if="i" class="eap-def-sep" aria-hidden="true">·</span>
          <StatBreakdown :data="c.data" :label="c.short">
            <span>{{ c.short }} {{ c.value }}</span>
          </StatBreakdown>
        </template>
        <!-- 0.8.351 (F-MISC): the table's standing misc number on my defences — set or change it by hand. -->
        <button
          type="button" class="eap-misc" data-testid="eap-misc-defense"
          :class="{ 'eap-misc--on': !!model.miscDefense }"
          :title="model.miscDefense ? `Misc defense by hand: ${model.miscDefense} (already in the numbers) — change it` : 'Misc defense… — a standing bonus or penalty to your defenses by hand (DM fiat)'"
          @click="emit('misc-defense')"
        >± {{ model.miscDefense ?? 'misc' }}</button>
      </div>

      <!-- ── Conditions, marks, designations ── -->
      <div v-if="model.conditions.length" class="eap-conds">
        <span
          v-for="c in model.conditions" :key="c.id"
          class="eap-cond"
          :class="`eap-cond--${c.tone}`"
          :title="c.sourceName ? `From ${c.sourceName}` : c.kind"
        >
          {{ c.label }}<span v-if="c.durationLabel" class="eap-dim"> · {{ c.durationLabel }}</span>
          <button
            v-if="c.canEnd"
            class="eap-cond-end"
            type="button"
            :disabled="busy"
            :title="endChipTitle(c)"
            :aria-label="endChipTitle(c)"
            @click.stop="emit('end-effect', c.id, c.canEnd)"
          >{{ c.endLabel ?? 'End' }}</button>
        </span>
      </div>

      <div v-if="model.markedBy" class="eap-note eap-note--mark" :title="`Marked — ${markEffectWords(markPenaltyNumber(model.markPenalty))}`">
        <UiGlyph name="pin" /> Marked by {{ model.markedBy }}
      </div>
      <div v-for="(d, i) in model.designations" :key="`dg${i}`" class="eap-note">{{ d }}</div>

      <!-- ── Self-only conditionals ── -->
      <div v-if="model.conditionals.length" class="eap-section">
        <div class="eap-section-title">Conditional bonuses</div>
        <div v-for="c in model.conditionals" :key="c.id" class="eap-cnd" :title="conditionalTitle(c)">
          <span class="eap-cnd-label">
            {{ c.label }}<span v-if="c.value" class="eap-cnd-val"> {{ signed(c.value) }}</span>
          </span>
          <span
            v-if="c.applies !== 'manual'"
            class="eap-badge"
            :class="c.applies ? 'eap-badge--yes' : 'eap-badge--no'"
            :aria-label="c.applies ? 'Applies' : 'Does not apply'"
          >{{ c.applies ? '✓' : '✗' }}</span>
          <span class="eap-tri" role="group" :aria-label="`${c.label} — auto, on or off`">
            <button
              v-for="s in TRI_STATES" :key="s"
              type="button"
              class="eap-tri-btn"
              :class="{ 'eap-tri-btn--on': c.state === s }"
              :aria-pressed="c.state === s"
              :title="s === 'auto' ? 'Let the engine decide' : s === 'on' ? 'Always apply' : 'Never apply'"
              @click="emit('toggle-conditional', c.id, s)"
            >{{ s === 'auto' ? 'Auto' : s === 'on' ? 'On' : 'Off' }}</button>
          </span>
        </div>
      </div>

      <!-- ── Context buttons ── -->
      <div v-if="listButtons.length" class="eap-btns">
        <button
          v-for="b in listButtons" :key="`${b.kind}:${b.targetId ?? b.objectId ?? b.effectId ?? b.powerId ?? ''}:${b.altitude ?? ''}`"
          type="button"
          class="eap-btn"
          :class="{ 'eap-btn--primary': b.primary }"
          :disabled="!b.enabled || busy"
          :title="busy ? 'Working…' : (b.hint ?? b.label)"
          @click="emit('action', b.kind, b)"
        >
          <span class="eap-btn-label">{{ b.label }}<span v-if="busy" class="eap-btn-dots" aria-hidden="true"> …</span></span>
          <span v-if="!busy && !b.enabled && b.why" class="eap-btn-why">{{ b.why }}</span>
        </button>
      </div>
    </template>
    <!-- 5q7iSrscb83CUyYVhOXR #9: a grab bar along the foot as well as the heading (the table drags by either). -->
    <div v-if="!compact" class="float-grip" title="Drag to move" aria-hidden="true">⠿</div>
  </div>
</template>

<style scoped>
.float-grip {
  position: sticky; bottom: -10px; z-index: 2;
  margin: 8px -12px -10px; min-height: 16px;
  display: flex; align-items: center; justify-content: center;
  font-size: var(--text-xs); opacity: 0.6; cursor: grab; user-select: none; touch-action: none;
  background: rgba(20, 22, 28, 0.98); border-top: 1px solid rgba(255, 255, 255, 0.1); border-radius: 0 0 10px 10px;
}
.float-grip:active { cursor: grabbing; }
@media (pointer: coarse) { .float-grip { min-height: 44px; } }
@media (max-width: 767px) { .float-grip { display: none; } }
.eap {
  position: absolute;
  top: 56px;
  left: 12px;
  width: 280px;
  z-index: 40;
  /* (2026-09-12): in combat the action list makes the card tall enough to reach the Powers bar's
     detail sheet; it stops at ~60% of the viewport and scrolls inside instead. */
  max-height: min(calc(100vh - 240px), 62vh);
  /* Update 2 (D1): …and never past the map it floats over. On a short laptop screen (554 px of page) the map is
     about 300 px tall under the table's bars: the card ran under the Powers bar and its last rows could not be
     reached. The percentage is of the map's own box. */
  max-height: min(calc(100% - 64px), calc(100vh - 240px), 62vh);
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
.eap--bloodied { border-color: rgba(217, 119, 6, 0.45); }
.eap--dying { border-color: rgba(224, 82, 82, 0.6); }
.eap--dead { border-color: rgba(255, 255, 255, 0.1); opacity: 0.85; }
.eap--collapsed { width: auto; max-width: calc(100vw - 24px); padding: 0; overflow: hidden; }

/* ── Collapsed strip ── */
/* 0.8.351 (V-TABLE-B): the strip and its "± misc" share one row; the misc button is a thumb-sized target. */
.eap-strip-row { display: flex; align-items: stretch; gap: 6px; }
.eap-strip-row .eap-strip { flex: 1 1 auto; min-width: 0; }
.eap-strip-misc { flex: 0 0 auto; min-width: 44px; min-height: 40px; }
.eap-strip {
  display: flex; align-items: center; gap: 8px;
  background: none; border: none; color: inherit;
  padding: 7px 10px; cursor: pointer; font: inherit; width: 100%;
}
.eap-strip-name { font-weight: 700; max-width: 96px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.eap-strip-hp { font-weight: 700; white-space: nowrap; }
.eap-strip-more { opacity: 0.5; margin-left: auto; }
.eap-strip-busy { color: var(--accent-blue); font-weight: 700; letter-spacing: 0.1em; }
.eap-strip--go .eap-strip-name { color: #a9dd94; }

/* Eyebrow: which of the two panels you are looking at, at a glance. */
.eap-eyebrow {
  font-size: var(--text-3xs); text-transform: uppercase; letter-spacing: 0.08em;
  opacity: 0.45; margin-bottom: 4px;
}
.eap-heroes { display: flex; flex-wrap: wrap; gap: 4px; margin: -2px 0 6px; }
/* 0.8.353 (V-CTABLE2): each tab carries its portrait (a creature's token image) or the initials placeholder. */
.eap-hero-pic { width: 18px; height: 18px; border-radius: 50%; object-fit: cover; margin-right: 4px; vertical-align: middle; display: inline-block; }
.eap-hero-pic--initials { background: rgba(143, 199, 255, 0.18); color: inherit; font-size: var(--text-3xs); line-height: 18px; text-align: center; font-weight: 700; }
.eap-hero-pic--creature { background: rgba(180, 140, 90, 0.25); }
.eap-hero-tab {
  background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.16); border-radius: var(--border-radius-lg);
  color: inherit; font-size: var(--text-2xs); font-weight: 600; padding: 3px 9px; cursor: pointer; min-height: 28px;
  max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
}
.eap-hero-tab:hover { background: rgba(255, 255, 255, 0.12); }
.eap-hero-tab--active { border-color: var(--accent, #c4a35a); color: var(--accent, #c4a35a); background: rgba(196, 163, 90, 0.14); }
.eap-hero-turn { color: #8fe08f; }
.eap-busy-note {
  font-size: var(--text-3xs); color: var(--accent-blue); opacity: 0.9; white-space: nowrap; flex-shrink: 0;
}

/* ── Identity ── */
.eap-head { display: flex; align-items: center; gap: 8px; }
.eap-portrait {
  width: 34px; height: 34px; border-radius: 50%; flex-shrink: 0;
  background: rgba(255, 255, 255, 0.08);
  border: 1px solid rgba(255, 255, 255, 0.18);
  color: inherit; cursor: pointer; padding: 0; overflow: hidden;
  display: flex; align-items: center; justify-content: center;
}
.eap-portrait:hover { border-color: rgba(143, 199, 255, 0.6); }
.eap-portrait-img { width: 100%; height: 100%; object-fit: cover; display: block; }
.eap-initials { font-size: var(--text-sm); font-weight: 700; letter-spacing: 0.02em; }
.eap-ident { min-width: 0; flex: 1; }
.eap-name { font-weight: 700; font-size: var(--text-base); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.eap-sub { font-size: var(--text-2xs); opacity: 0.62; }
.eap-collapse {
  background: none; border: none; color: var(--text-secondary); cursor: pointer;
  font-size: var(--text-base); padding: 2px 4px; line-height: 1;
}

/* ── Health ── */
.eap-hp { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.eap-bar {
  position: relative; flex: 1; height: 8px; min-width: 40px;
  background: rgba(255, 255, 255, 0.12); border-radius: var(--border-radius-sm); overflow: hidden;
}
.eap-bar--mini { flex: none; width: 54px; height: 6px; }
.eap-bar-hp {
  position: absolute; left: 0; top: 0; bottom: 0;
  background: var(--accent-green); border-radius: var(--border-radius-sm); transition: width 0.18s;
}
.eap--bloodied .eap-bar-hp { background: var(--accent-amber); }
.eap--dying .eap-bar-hp, .eap--dead .eap-bar-hp { background: var(--accent-red); }
.eap-bar-temp {
  position: absolute; top: 0; bottom: 0;
  background: rgba(143, 199, 255, 0.65);
}
.eap-bar--pulse { animation: eap-pulse 1.1s ease-in-out infinite; }
@keyframes eap-pulse { 50% { opacity: 0.4; } }
.eap-hp-text { font-weight: 700; white-space: nowrap; }
.eap--bloodied .eap-hp-text { color: #e0a350; }
.eap--dying .eap-hp-text, .eap--dead .eap-hp-text { color: #e8917c; }
.eap-temp-text { color: var(--accent-blue); font-size: var(--text-xs); margin-left: 3px; }
.eap-dim { opacity: 0.55; font-weight: 400; }

.eap-dying { display: flex; align-items: center; gap: 6px; margin-top: 6px; flex-wrap: wrap; }
.eap-pips { display: inline-flex; gap: 3px; }
.eap-pip { width: 9px; height: 9px; border-radius: 50%; background: rgba(255, 255, 255, 0.14); }
.eap-pip--lit { background: var(--accent-red); }

/* ── Chips ── */
.eap-res { display: flex; align-items: center; gap: 6px; margin-top: 8px; flex-wrap: wrap; }
.eap-chip {
  font-size: var(--text-2xs); padding: 2px 8px; border-radius: 999px;
  background: rgba(255, 255, 255, 0.09); white-space: nowrap;
}
.eap-chip--ap { color: #ecd9a0; background: rgba(212, 175, 55, 0.22); }
.eap-chip--pool { color: #cbb8f0; background: rgba(140, 110, 220, 0.22); }
.eap-chip--good { color: #a9dd94; background: rgba(140, 210, 120, 0.18); }
.eap-chip--warn { color: #f0c27a; background: rgba(230, 160, 70, 0.18); }
.eap-chip--bad { color: #e8917c; background: rgba(224, 82, 82, 0.2); }

/* ── Phase + actions ── */
.eap-phase { margin-top: 8px; font-size: var(--text-xs); opacity: 0.7; }
.eap-phase--go { color: #a9dd94; opacity: 1; font-weight: 600; }
.eap-acts { display: flex; align-items: center; gap: 5px; margin-top: 5px; flex-wrap: wrap; }
.eap-act {
  font-size: var(--text-2xs); padding: 2px 7px; border-radius: var(--border-radius);
  border: 1px solid rgba(255, 255, 255, 0.2);
  background: rgba(255, 255, 255, 0.07); white-space: nowrap;
}
.eap-act--mini { padding: 1px 4px; }
.eap-act-glyph { margin-right: 4px; opacity: 0.85; }
.eap-act--spent { opacity: 0.32; text-decoration: line-through; }
.eap-acts--charged .eap-act { opacity: 0.32; }
.eap-act-note { font-size: var(--text-2xs); color: var(--accent-gold); text-transform: uppercase; letter-spacing: 0.05em; }
.eap-def-sep { color: var(--text-muted); margin: 0 4px; }
.eap-def { margin-top: 6px; font-size: var(--text-2xs); opacity: 0.66; }
.eap-misc { margin-left: 6px; padding: 0 5px; border-radius: var(--border-radius-sm); border: 1px dashed rgba(255, 255, 255, 0.25); background: none; color: inherit; font: inherit; font-size: var(--text-2xs); cursor: pointer; opacity: 0.8; }
.eap-misc--on { border-style: solid; border-color: rgba(201, 162, 74, 0.7); color: #e0c27a; opacity: 1; }
@media (pointer: coarse) { .eap-misc { padding: 4px 8px; } }

/* ── Conditions ── */
.eap-conds { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 8px; }
.eap-cond {
  font-size: var(--text-2xs); padding: 2px 7px; border-radius: var(--border-radius);
  border: 1px solid rgba(255, 255, 255, 0.22);
  background: rgba(255, 255, 255, 0.05);
  /* The End control sits inside the chip; the chip still wraps as one piece,
     so a phone's chip list never re-flows around it. */
  display: inline-flex; align-items: center; flex-wrap: wrap; gap: 2px 5px; max-width: 100%;
}
/* Update 1 (S6): "end stance" — inline, never wider than its word. */
.eap-cond-end {
  flex-shrink: 0; font: inherit; font-size: var(--text-3xs); line-height: 1;
  padding: 2px 5px; border-radius: var(--border-radius-sm); cursor: pointer;
  border: 1px solid currentColor; background: rgba(255, 255, 255, 0.08);
  color: inherit; opacity: 0.8;
}
.eap-cond-end:hover:not(:disabled) { opacity: 1; background: rgba(255, 255, 255, 0.16); }
.eap-cond-end:disabled { opacity: 0.4; cursor: default; }
.eap-cond--bad { border-color: rgba(224, 82, 82, 0.55); color: #f0b3a6; }
.eap-cond--good { border-color: rgba(140, 210, 120, 0.55); color: #b7e2a6; }
.eap-cond--neutral { border-color: rgba(255, 255, 255, 0.22); opacity: 0.85; }
.eap-note { margin-top: 5px; font-size: var(--text-2xs); opacity: 0.72; }
.eap-note--mark { color: var(--accent-gold); opacity: 1; }

/* ── Conditionals ── */
.eap-section { margin-top: 9px; border-top: 1px solid rgba(255, 255, 255, 0.09); padding-top: 7px; }
.eap-section-title {
  font-size: var(--text-3xs); text-transform: uppercase; letter-spacing: 0.06em;
  opacity: 0.5; margin-bottom: 4px;
}
.eap-cnd { display: flex; align-items: center; gap: 6px; margin: 4px 0; }
.eap-cnd-label { flex: 1; min-width: 0; font-size: var(--text-xs); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.eap-cnd-val { color: var(--accent-blue); font-weight: 700; }
.eap-badge { font-size: var(--text-xs); width: 14px; text-align: center; flex-shrink: 0; }
.eap-badge--yes { color: #a9dd94; }
.eap-badge--no { color: #e8917c; opacity: 0.75; }
.eap-tri { display: inline-flex; flex-shrink: 0; border: 1px solid rgba(255, 255, 255, 0.18); border-radius: var(--border-radius); overflow: hidden; }
.eap-tri-btn {
  background: none; border: none; color: var(--text-secondary); cursor: pointer;
  font-size: var(--text-3xs); padding: 2px 5px; line-height: 1.5;
  border-right: 1px solid rgba(255, 255, 255, 0.12);
}
.eap-tri-btn:last-child { border-right: none; }
.eap-tri-btn:hover { background: rgba(255, 255, 255, 0.08); }
.eap-tri-btn--on { background: rgba(143, 199, 255, 0.22); color: #cfe6ff; }

/* ── Buttons ── */
.eap-btns { display: flex; flex-direction: column; gap: 5px; margin-top: 9px; }
/* 0.8.363 (E, SVo3WfPA): End my turn stays in view while the card scrolls (the card's own padding is 10px). */
.eap-pinned { position: sticky; top: -10px; z-index: 2; margin: 6px -12px 0; padding: 4px 12px; background: rgba(20, 22, 28, 0.97); }
.eap-btn {
  display: flex; flex-direction: column; align-items: flex-start; gap: 1px;
  background: rgba(255, 255, 255, 0.1);
  border: 1px solid rgba(255, 255, 255, 0.18);
  color: inherit; border-radius: var(--border-radius); padding: 5px 10px;
  cursor: pointer; font-size: var(--text-sm); text-align: left; width: 100%;
}
.eap-btn:hover:not(:disabled) { background: rgba(255, 255, 255, 0.16); }
.eap-btn:disabled { opacity: 0.45; cursor: default; }
.eap-btn--primary { background: #3f6fae; border-color: var(--accent-blue); }
.eap-btn--primary:hover:not(:disabled) { background: var(--accent-blue); }
.eap-btn-label { font-weight: 600; }
.eap-btn-dots { color: var(--accent-blue); }
.eap-btn-why { font-size: var(--text-3xs); opacity: 0.7; line-height: 1.3; }

/* ── Phone: the Actor panel is the bottom band of the map (the bands are
      documented in EngineTargetPanel's phone block).

      Collapsed it is a 40px strip at `bottom: 8px` — name, HP bar, HP text
      and the ⚔ 👣 ✦ glyphs — so the HUD above it and the banner above that
      never land on it. Tapping the strip opens the full panel as a sheet in
      the same corner: at most 46% of the map, scrolling inside, with ▴ to
      put it back. Nothing under it becomes unreachable — the sheet is one
      tap away from being a strip again. */
/* SB1: between phone and desktop widths the centred HUD can reach over this panel's column, and
   neither could be moved. The HUD publishes its bottom edge (--prh-bottom); at those widths the panel docks
   under it instead of beside it. */
@media (min-width: 768px) {
  .eap { top: calc(var(--prh-bottom, 44px) + 12px); max-height: calc(100vh - var(--prh-bottom, 44px) - 200px); }
}
@media (max-width: 767px) {
  .eap {
    top: auto; bottom: 8px; left: 8px; right: 8px;
    width: auto;
    max-height: 46%;
    font-size: var(--text-xs);
    overscroll-behavior: contain;
  }
  /* Expanded on a phone it is a sheet: it must sit over the banner and the
     Target panel it grew into, not be half-covered by them. */
  .eap--compact:not(.eap--collapsed) {
    z-index: 95;
    box-shadow: 0 -8px 30px rgba(0, 0, 0, 0.6);
  }
  .eap--collapsed { width: auto; max-width: none; }
  .eap-strip { height: 40px; padding: 0 10px; gap: 10px; }
  .eap-strip-name { max-width: 40%; }
  .eap-bar--mini { width: 64px; height: 7px; }
  .eap-act--mini { padding: 2px 5px; font-size: var(--text-xs); }
  .eap-collapse { font-size: var(--text-lg2); padding: 6px 10px; }
  .eap-tri-btn { padding: 5px 8px; font-size: var(--text-2xs); }
  .eap-btn { padding: 8px 10px; min-height: 40px; }
  .eap-portrait { width: 30px; height: 30px; }
}
</style>
