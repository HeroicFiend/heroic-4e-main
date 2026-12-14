<script setup lang="ts">
/**
 * F-TABLE (0.8.348): the DM's panel while the table runs the rules of a fight.
 *
 * The DM (the run's host) gets the monsters' cards: the creature whose turn it is (or the one picked), its hit
 * points with a by-hand Set, its actions left, its cards with the engine's own usability, and for a card the legal
 * targets — each a button that sends the exact command `propose()` accepted. "Play one action for it" lets the brain
 * take a single step; "The table plays it" hands the creature to the brain. Below: every creature with its switch,
 * tokens placed after Start (Add to the fight), and End. A player sees one status line.
 *
 * 0.8.351 (V-TABLE-A): an area card (burst, blast, wall) has "Place on the map" — the delve's template flow aimed
 * from the creature (`place-template`, VttPage `tableStartDmTemplate`); a DM-run creature's reactions and opportunity
 * attacks are the DM's to answer on the banner (the panel says one is waiting); the switch is a replayable engine
 * command (`SetController`).
 *
 * Update 2 (C1, D1): on the kit (tokens, the one button family, 36/44 px targets, both themes), in the product's own
 * words ("the table", not "the engine"), with one switch for every monster at once, and on a phone it is one line
 * under the top bar until it is opened — it used to open over the whole map.
 *
 * 0.8.366 (lane A — Discord Dec 10: "I have this window with the 'Monsters' header … I can't move it or
 * close it, only minimize it"): it is dragged by its grip to anywhere on the map and closed with ×; the top bar's
 * Monsters button (and the Encounter panel) bring it back. The same fold-only answer had been given to the same user's delve report
 * Qbz3Peae (0.8.361: "folds to one line") — folding was never moving or closing. It also carries the DM's switch for
 * players' tokens off their turn (the campaign's "Lock to turn"), and a DM tab that does not run the fight can still
 * End it from the status line (a run whose host tab is gone must never hold the table).
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { ChevronDown, ChevronUp, Cog, GripVertical, MapPin, Swords, X } from 'lucide-vue-next';
import type { TableEngine } from '../../composables/useTableEngine.js';
import type { TableFloors } from '../../composables/useTableFloors.js';
import type { Command } from '@heroic4e/shared/combat/types.js';
import { isTemplateCard } from '../../proving/tableTemplates.js';
import MiscRollFields from '../common/MiscRollFields.vue';
import { withMiscOptions, brainMiscLine } from '../proving/miscUi.js';
import { conditionDisplayName } from '../../utils/conditionDisplayName.js';
import { monsterHands } from '../../proving/tableMonsters.js';

const props = defineProps<{
  engine: TableEngine;
  /** 0.8.351 (V-SIGHT-SEAT): the creatures this seat is kept from — the player's status pill does not name them. */
  seatHiddenIds?: readonly string[] | null;
  /** 0.8.351 (V-TABLE-B, plan decision 26): the creatures seated away on other floors, and "Bring to this floor". */
  floors?: TableFloors | null;
  /** 0.8.351 (V-TABLE-B): a player whose character waits on another floor is told so on the status line. */
  awayNote?: string | null;
  /** 0.8.366 (lane A): this seat is a DM of the table (a tab that does not run the fight still gets End). */
  isDm?: boolean;
  /** 0.8.366 (lane A): the campaign's "Lock to turn" — players' tokens stay put off their turn while it is on. */
  lockToTurn?: boolean;
  /** 0.8.366 (fix lane F1, utils/tableAuthority `decisionsWait`): no clock answers a window here (the Turn Timer is off). */
  clocksOff?: boolean;
  /** 0.8.366 (fix lane F1): where the DM's move of the panel is kept on this device (one key per campaign). */
  storageKey?: string | null;
  /** 0.8.367 (lane X): under a player's open window, whether Discord was asked and if not why (composables/useDiscordAsks
   *  `lineFor`) — "Mira's player has no linked Discord account, so Discord was not asked." Null = say nothing. */
  discordLine?: ((forId: string) => string | null) | null;
  /** 0.8.367 (lane C fix round): the device that ran the fight has stopped beating (VttPage `tableHostQuiet`). */
  hostQuiet?: boolean;
}>();
const emit = defineEmits<{
  (ev: 'place-template', actorId: string, powerId: string): void;
  (ev: 'close'): void;
  (ev: 'set-lock-to-turn', on: boolean): void;
  /** 0.8.366 (fix lane F1): this DM device takes the running of the fight over from the tab that runs it. */
  (ev: 'run-here'): void;
}>();
const e = props.engine;
const statusTurnName = computed(() => {
  const id = e.turnId.value;
  if (id && props.seatHiddenIds?.includes(id)) return 'an unseen creature';
  return e.turnName.value;
});

const confirmEnd = ref(false);
const openPower = ref<string | null>(null);
const hpDraft = ref<Record<string, string>>({});
/** Update 2 (D1): a phone opens it as one line (the map is the screen); a wider screen opens it whole. */
const narrowQuery = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(max-width: 640px)') : null;
const collapsed = ref(!!narrowQuery?.matches);
const listOpen = ref(false);

watch(() => e.focusId.value, () => { openPower.value = null; });

const focus = computed(() => e.focusRow.value);
const isFocusTurn = computed(() => !!focus.value && e.turnActor.value?.id === focus.value.id);
const focusBrain = computed(() => e.creatures.value.find(c => c.id === focus.value?.id)?.brain ?? false);
/** 0.8.366 (4YRbloIv): the DM acts as this hero (its token's "Act as") — its cards show off its turn too (the
 *  engine rules on each: an immediate or opportunity card when its trigger is open, the rest on its turn). */
const actingAs = computed(() => !!focus.value && e.actAsId.value === focus.value.id);
const focusIsHero = computed(() => focus.value?.kind === 'pc');
/** 0.8.366 (LbzLhnpu): the basic actions every creature has — Bull Rush, Grab, Total Defense — with the
 *  engine's targets (tableMonsters `basicActionOptions`). Charge is its token's drag with Charge picked. */
const openBasic = ref<string | null>(null);
watch(() => e.focusId.value, () => { openBasic.value = null; });
const basicActions = computed(() => (focus.value && (isFocusTurn.value || actingAs.value) && !focusBrain.value ? e.basicActionsFor(focus.value.id) : []));
async function sendBasic(cmd: Command): Promise<void> {
  if (await e.dmSend(cmd)) openBasic.value = null;
}
const actionsLeft = computed(() => {
  const a = focus.value?.actions;
  if (!a) return '';
  const parts = [`${a.standard ? 1 : 0} standard`, `${a.move ? 1 : 0} move`, `${a.minor ? 1 : 0} minor`];
  return parts.join(' · ');
});
const powers = computed(() => (focus.value?.powers ?? []).filter(p => p.usage.kind !== 'removed'));
const targets = computed(() => (focus.value && openPower.value ? e.targetsFor(focus.value.id, openPower.value) : []));
const selfUse = computed(() => (focus.value && openPower.value ? e.selfUse(focus.value.id, openPower.value) : null));
const openIsTemplate = computed(() => !!powers.value.find(p => p.id === openPower.value && isTemplateCard(p)));
/** The DM-run creatures' windows waiting on the DM (they are answered on the banner, like a seat's). */
const waiting = computed(() => {
  const ds = e.dmDecisions();
  if (!ds.length) return null;
  const names = [...new Set(ds.map(d => e.creatures.value.find(c => c.id === d.forId)?.name ?? 'A creature'))];
  return `${names.join(', ')} ${names.length === 1 ? 'has' : 'have'} a window open — answer it on the banner${props.clocksOff ? ' (it waits for you: this table has no turn timer)' : ' (left alone, the table answers when it runs out)'}.`;
});
/** 0.8.366 (fix lane F1): a hero's window its player has not answered — the DM answers it for them by acting as the hero. */
const seatWindows = computed(() => e.seatWindows());
const WINDOW_WORD: Record<string, string> = { opportunityAttack: 'an opportunity attack', reaction: 'a reaction', chooseEffect: 'a choice', chooseTarget: 'a target', forcedMoveDestination: 'a square to move to', restSurges: 'healing surges' };
function windowWord(kind: string): string { return WINDOW_WORD[kind] ?? 'a choice'; }
/** 0.8.366 (fix lane F1, the verifier's 26a): the monster whose turn it is while the DM acts as a hero. */
const turnRow = computed(() => e.turnRow.value);
const turnRowActions = computed(() => {
  const a = turnRow.value?.actions;
  return a ? `${a.standard ? 1 : 0} standard · ${a.move ? 1 : 0} move · ${a.minor ? 1 : 0} minor` : '';
});
async function endTurnOf(id: string): Promise<void> { await e.dmSend({ type: 'EndTurn', actorId: id }); }
/** Update 2 (C1): who is playing the monsters, in one line, and the one switch for all of them. */
const hands = computed(() => monsterHands(e.creatures.value));
const switchingAll = ref(false);
async function setAll(on: boolean): Promise<void> {
  if (switchingAll.value) return;
  switchingAll.value = true;
  try { await e.setAllBrains(on); } finally { switchingAll.value = false; }
}
/** The header's one line: whose turn, and whether it waits on the DM. */
const turnLine = computed(() => {
  const name = e.turnName.value;
  if (!name) return `Round ${e.round.value}`;
  const mine = !!e.turnActor.value && !focusBrain.value;
  return `Round ${e.round.value} · ${name}'s turn${mine ? ' — yours to play' : ''}`;
});
const waitsOnDm = computed(() => (!!e.turnActor.value && !focusBrain.value) || !!waiting.value);

function placeOnMap(): void {
  const f = focus.value;
  if (!f || !openPower.value) return;
  emit('place-template', f.id, openPower.value);
  if (narrowQuery?.matches) collapsed.value = true; // the template is aimed on the map
}

/** 0.8.351 (V-TABLE-B, F-MISC's gap): the DM's per-roll misc numbers for the monster's attack being sent. */
const miscAtk = ref(0);
const miscDmg = ref(0);
watch(openPower, () => { miscAtk.value = 0; miscDmg.value = 0; });
const openIsAttack = computed(() => powers.value.find(p => p.id === openPower.value)?.kind === 'attack');
async function send(cmd: Command): Promise<void> {
  const ok = await e.dmSend(withMiscOptions(cmd, miscAtk.value, miscDmg.value));
  if (ok) { openPower.value = null; miscAtk.value = 0; miscDmg.value = 0; }
}
/** 0.8.353 (F-SCHED2, F-MISC's gap): the DM's numbers for a TABLE-played creature's next attack (or every attack
 *  until cleared) — useTableEngine.setBrainMisc; the brain's command carries them. */
const brainAtk = ref(0);
const brainDmg = ref(0);
const brainKeep = ref(false);
watch(() => focus.value?.id, () => { brainAtk.value = 0; brainDmg.value = 0; brainKeep.value = false; });
const brainPending = computed(() => (focus.value ? brainMiscLine(e.brainMisc.value[focus.value.id]) : ''));
function setBrainMisc(): void {
  const f = focus.value;
  if (!f) return;
  e.setBrainMisc(f.id, brainAtk.value, brainDmg.value, brainKeep.value);
  brainAtk.value = 0; brainDmg.value = 0;
}
async function setHp(id: string): Promise<void> {
  const raw = hpDraft.value[id];
  const n = Number(raw);
  if (raw == null || raw === '' || !Number.isFinite(n)) return;
  if (await e.setHp(id, n)) hpDraft.value = { ...hpDraft.value, [id]: '' };
}
async function endFight(): Promise<void> {
  confirmEnd.value = false;
  await e.end();
}
function usageWord(kind: string): string {
  return kind === 'atWill' ? 'at-will' : kind === 'encounter' ? 'encounter' : kind === 'daily' ? 'daily' : kind === 'recharge' ? 'recharge' : kind;
}
function pick(id: string): void {
  e.pickedId.value = id;
}
/** 0.8.367 (lane C): a monster's printed attack pressed on its panel or stat block opens that card here, with the engine's
 *  targets (useTableEngine `powerAsk`). After the focus watchers above (they close the open card on a new focus). */
function takePowerAsk(): void {
  const a = e.powerAsk.value;
  const f = focus.value;
  if (!a || !f || a.creatureId !== f.id) return;
  if (a.pick.startsWith('basic:')) openBasic.value = a.pick.slice('basic:'.length);
  else openPower.value = a.pick;
  collapsed.value = false;
  e.powerAsk.value = null;
  void nextTick(() => root.value?.querySelector('[aria-expanded="true"]')?.scrollIntoView({ block: 'nearest' }));
}
watch([() => e.powerAsk.value, () => focus.value?.id], takePowerAsk, { flush: 'post' });
onMounted(takePowerAsk);
function onNarrow(ev: MediaQueryListEvent): void { if (ev.matches) collapsed.value = true; }

/** 0.8.366 (lane A): where the DM dragged the panel (null = its corner). Kept inside the map, on a resize too. */
const root = ref<HTMLElement | null>(null);
const pos = ref<{ left: number; top: number } | null>(readPos());
/** 0.8.366 (fix lane F1, the verifier's 28a/28b): the panel reopens where the DM put it — kept per campaign, on this device. */
function readPos(): { left: number; top: number } | null {
  if (!props.storageKey) return null;
  try {
    const raw = localStorage.getItem(props.storageKey);
    const v = raw ? JSON.parse(raw) as { left?: unknown; top?: unknown } : null;
    return v && typeof v.left === 'number' && typeof v.top === 'number' && Number.isFinite(v.left) && Number.isFinite(v.top) ? { left: v.left, top: v.top } : null;
  } catch { return null; }
}
function keepPos(): void {
  if (!props.storageKey) return;
  try {
    if (pos.value) localStorage.setItem(props.storageKey, JSON.stringify(pos.value));
    else localStorage.removeItem(props.storageKey);
  } catch { /* private mode: it opens in its corner */ }
}
let drag: { id: number; dx: number; dy: number } | null = null;
function clampTo(left: number, top: number): { left: number; top: number } {
  const el = root.value;
  const box = el?.offsetParent as HTMLElement | null;
  const w = el?.offsetWidth ?? 300, h = el?.offsetHeight ?? 40;
  const maxL = Math.max(0, (box?.clientWidth ?? window.innerWidth) - w);
  const maxT = Math.max(0, (box?.clientHeight ?? window.innerHeight) - Math.min(h, 44));
  return { left: Math.min(maxL, Math.max(0, left)), top: Math.min(maxT, Math.max(0, top)) };
}
function onGripDown(ev: PointerEvent): void {
  const el = root.value;
  if (!el) return;
  ev.preventDefault();
  drag = { id: ev.pointerId, dx: ev.clientX - el.offsetLeft, dy: ev.clientY - el.offsetTop };
  try { (ev.currentTarget as Element).setPointerCapture(ev.pointerId); } catch { /* fine */ }
}
function onGripMove(ev: PointerEvent): void {
  if (!drag || ev.pointerId !== drag.id) return;
  pos.value = clampTo(ev.clientX - drag.dx, ev.clientY - drag.dy);
}
function onGripUp(ev: PointerEvent): void {
  if (drag && ev.pointerId === drag.id) { drag = null; keepPos(); }
}
function onGripKey(ev: KeyboardEvent): void {
  const el = root.value;
  if (!el) return;
  const step = ev.shiftKey ? 40 : 10;
  const at = pos.value ?? { left: el.offsetLeft, top: el.offsetTop };
  const d = ev.key === 'ArrowLeft' ? [-step, 0] : ev.key === 'ArrowRight' ? [step, 0] : ev.key === 'ArrowUp' ? [0, -step] : ev.key === 'ArrowDown' ? [0, step] : null;
  if (!d) return;
  ev.preventDefault();
  pos.value = clampTo(at.left + d[0], at.top + d[1]);
  keepPos();
}
function onResize(): void { if (pos.value) pos.value = clampTo(pos.value.left, pos.value.top); }
onMounted(() => window.addEventListener('resize', onResize));
// A remembered place from a wider screen is pulled back inside this one once the panel has its size.
onMounted(() => { if (pos.value) requestAnimationFrame(() => { if (pos.value) pos.value = clampTo(pos.value.left, pos.value.top); }); });
onBeforeUnmount(() => window.removeEventListener('resize', onResize));
const panelStyle = computed(() => (pos.value ? { left: `${pos.value.left}px`, top: `${pos.value.top}px`, right: 'auto' } : undefined));
const confirmEndHere = ref(false);
const confirmRunHere = ref(false);
async function endHere(): Promise<void> {
  confirmEndHere.value = false;
  await e.end();
}
onMounted(() => narrowQuery?.addEventListener?.('change', onNarrow));
onBeforeUnmount(() => narrowQuery?.removeEventListener?.('change', onNarrow));
</script>

<template>
  <section v-if="e.hosting.value" ref="root" class="tep" :class="{ 'tep--collapsed': collapsed, 'tep--waits': waitsOnDm }" :style="panelStyle" aria-label="The table's rules: the monsters" data-testid="table-engine-panel">
    <header class="tep__head">
      <span
        class="tep__grip" role="button" tabindex="0" aria-label="Move the Monsters panel — drag it, or use the arrow keys"
        title="Drag to move the panel" data-testid="table-engine-grip"
        @pointerdown="onGripDown" @pointermove="onGripMove" @pointerup="onGripUp" @pointercancel="onGripUp" @keydown="onGripKey"
      ><GripVertical :size="16" :stroke-width="2" aria-hidden="true" /></span>
      <button
        type="button" class="tep__headbtn" :aria-expanded="!collapsed"
        :title="collapsed ? 'Open the monsters\' panel' : 'Fold the panel down to this line'"
        data-testid="table-engine-fold" @click="collapsed = !collapsed"
      >
        <Cog class="tep__headicon" :size="16" :stroke-width="2" aria-hidden="true" />
        <span class="tep__headtext">
          <strong>Monsters</strong>
          <span class="tep__round" data-testid="table-engine-turn">{{ turnLine }}</span>
        </span>
        <component :is="collapsed ? ChevronDown : ChevronUp" :size="16" :stroke-width="2" aria-hidden="true" />
      </button>
      <button type="button" class="tep__close" title="Close the panel — the Monsters button in the top bar brings it back" aria-label="Close the Monsters panel" data-testid="table-engine-close" @click="emit('close')"><X :size="16" :stroke-width="2" aria-hidden="true" /></button>
    </header>
    <template v-if="!collapsed">
      <p v-if="waiting" class="tep__waiting" role="status" data-testid="table-engine-waiting">{{ waiting }}</p>
      <p v-for="w in seatWindows" :key="w.forId" class="tep__waiting" role="status" data-testid="table-engine-seat-window">
        {{ w.name }}'s player has {{ windowWord(w.kind) }} to answer{{ clocksOff ? ' — it waits for them' : '' }}.
        <button type="button" class="btn btn--ghost btn--sm" :data-testid="`table-engine-answer-for-${w.forId}`" @click="e.actAsId.value = w.forId">Answer for {{ w.name }}</button>
        <span v-if="discordLine?.(w.forId)" class="tep__discord" :data-testid="`table-engine-discord-${w.forId}`">{{ discordLine?.(w.forId) }}</span>
      </p>
      <div v-if="turnRow" class="tep__turnstrip" data-testid="table-engine-turnstrip">
        <span><strong>{{ turnRow.name }}</strong> <span class="tep__turn">its turn</span> <span class="tep__acts">{{ turnRowActions }} left</span></span>
        <span class="tep__row">
          <button type="button" class="btn btn--secondary btn--sm" data-testid="table-engine-turnstrip-step" @click="e.engineStep(turnRow.id)">Play one action for it</button>
          <button type="button" class="btn btn--primary btn--sm" data-testid="table-engine-turnstrip-end" @click="endTurnOf(turnRow.id)">End its turn</button>
          <button type="button" class="btn btn--ghost btn--sm" title="Stop acting as the hero and show this creature's cards" @click="e.actAsId.value = null">Its cards</button>
        </span>
      </div>
      <div v-if="focus" class="tep__focus" data-testid="table-engine-focus">
        <div class="tep__who">
          <strong class="tep__name">{{ focus.name }}</strong>
          <span class="tep__hp">{{ focus.hp }}/{{ focus.maxHp }} HP<template v-if="focus.tempHp"> (+{{ focus.tempHp }})</template></span>
          <span v-if="isFocusTurn" class="tep__turn">its turn</span>
        </div>
        <div v-if="focus.conditions.length" class="tep__conds">
          <span v-for="c in focus.conditions" :key="c.id" class="tep__chip" :title="c.durationLabel">{{ conditionDisplayName(c) }}</span>
        </div>
        <div v-if="isFocusTurn" class="tep__acts">{{ actionsLeft }} left</div>
        <p v-if="actingAs" class="tep__acting" data-testid="table-engine-acting">
          You act as {{ focus.name }} — its cards below; its opportunity attacks and interrupts come to your banner too.
          <button type="button" class="btn btn--ghost btn--sm" data-testid="table-engine-acting-stop" @click="e.actAsId.value = null">Stop</button>
        </p>
        <label v-if="!focusIsHero" class="tep__toggle tep__switch" data-testid="table-engine-brain">
          <input type="checkbox" :checked="focusBrain" @change="e.setBrain(focus.id, ($event.target as HTMLInputElement).checked)" />
          <span>The table plays it</span>
        </label>
        <div v-if="focusBrain" class="tep__brainmisc" data-testid="table-engine-brain-misc">
          <span class="tep__hint">Misc on its {{ brainKeep ? 'attacks' : 'next attack' }} (the table rolls it):</span>
          <MiscRollFields v-model:attack="brainAtk" v-model:damage="brainDmg" compact />
          <div class="tep__row">
            <label class="tep__toggle tep__switch"><input v-model="brainKeep" type="checkbox" /> <span>every attack until cleared</span></label>
            <button type="button" class="btn btn--secondary btn--sm" data-testid="table-engine-brain-misc-set" @click="setBrainMisc">Set</button>
          </div>
          <p v-if="brainPending" class="tep__pending" data-testid="table-engine-brain-misc-pending">
            By hand: {{ brainPending }}
            <button type="button" class="btn btn--ghost btn--sm" @click="e.setBrainMisc(focus.id, 0, 0, false)">Clear</button>
          </p>
        </div>
        <template v-if="(isFocusTurn || actingAs) && !focusBrain">
          <ul class="tep__powers">
            <li v-for="p in powers" :key="p.id">
              <button
                type="button"
                class="tep__power"
                :class="[{ on: openPower === p.id }, `tep__power--${p.usage.kind}`]"
                :disabled="!p.usable"
                :aria-expanded="openPower === p.id"
                :title="p.usable ? '' : (p.whyNot ?? 'not usable now')"
                :data-testid="`table-engine-power-${p.id}`"
                @click="openPower = openPower === p.id ? null : p.id"
              ><span class="tep__powername">{{ p.name }}</span> <small>{{ p.action }} · {{ usageWord(p.usage.kind) }}<template v-if="!p.usable"> · {{ p.whyNot ?? 'not now' }}</template></small></button>
              <div v-if="openPower === p.id" class="tep__targets">
                <MiscRollFields v-if="openIsAttack" v-model:attack="miscAtk" v-model:damage="miscDmg" compact data-testid="table-engine-misc" />
                <button v-if="openIsTemplate" type="button" class="btn btn--primary btn--sm tep__target tep__target--place" data-testid="table-engine-place" @click="placeOnMap"><MapPin :size="14" :stroke-width="2" aria-hidden="true" /> Place on the map</button>
                <button v-for="t in targets" :key="t.id" type="button" class="btn btn--secondary btn--sm tep__target" :data-testid="`table-engine-target-${t.id}`" @click="send(t.command)"><Swords :size="14" :stroke-width="2" aria-hidden="true" /> {{ t.name }}</button>
                <button v-if="selfUse" type="button" class="btn btn--secondary btn--sm tep__target" @click="send(selfUse.command)">Use it</button>
                <span v-if="!targets.length && !selfUse && !openIsTemplate" class="tep__none">No legal target from here — move it first, or pick another card.</span>
              </div>
            </li>
          </ul>
          <!-- 0.8.366 (LbzLhnpu): the basic actions every creature has, with its own numbers -->
          <div v-if="basicActions.length" class="tep__basic" data-testid="table-engine-basic">
            <span class="tep__hint">Basic actions</span>
            <ul class="tep__powers">
              <li v-for="b in basicActions" :key="b.kind">
                <button
                  type="button" class="tep__power tep__power--atWill" :class="{ on: openBasic === b.kind }"
                  :disabled="!b.targets.length && !b.self" :aria-expanded="openBasic === b.kind"
                  :data-testid="`table-engine-basic-${b.kind}`"
                  @click="openBasic = openBasic === b.kind ? null : b.kind"
                ><span class="tep__powername">{{ b.label }}</span> <small>standard · at-will<template v-if="!b.targets.length && !b.self"> · nobody in reach</template></small></button>
                <div v-if="openBasic === b.kind" class="tep__targets">
                  <button v-for="t in b.targets" :key="t.id" type="button" class="btn btn--secondary btn--sm tep__target" @click="sendBasic(t.command)"><Swords :size="14" :stroke-width="2" aria-hidden="true" /> {{ t.name }}</button>
                  <button v-if="b.self" type="button" class="btn btn--secondary btn--sm tep__target" @click="sendBasic(b.self.command)">Use it</button>
                </div>
              </li>
            </ul>
            <span class="tep__hint">Charge: pick Charge on its token (or the toolbar's Move) and drag it to the enemy.</span>
          </div>
          <div v-if="isFocusTurn" class="tep__row tep__row--turn">
            <button v-if="!focusIsHero" type="button" class="btn btn--secondary btn--sm" title="The table takes one action for it — a move or an attack it judges useful" data-testid="table-engine-step" @click="e.engineStep(focus.id)">Play one action for it</button>
            <button type="button" class="btn btn--primary btn--sm" data-testid="table-engine-endturn" @click="send({ type: 'EndTurn', actorId: focus.id })">End its turn</button>
          </div>
          <p class="tep__hint">Drag its token to move it (the path and its cost show as you drag; the table rules on the drop). Its reactions and opportunity attacks come to you on the banner.</p>
        </template>
        <div class="tep__row">
          <label class="tep__sethp">Set hit points
            <input v-model="hpDraft[focus.id]" type="number" inputmode="numeric" :placeholder="String(focus.hp)" @keydown.enter="setHp(focus.id)" />
          </label>
          <button type="button" class="btn btn--secondary btn--sm" @click="setHp(focus.id)">Set</button>
        </div>
      </div>
      <p v-else class="tep__hint">A hero is acting. Pick a creature below to look at it.</p>

      <details class="tep__list" :open="listOpen" @toggle="listOpen = ($event.target as HTMLDetailsElement).open">
        <summary class="tep__listhead" data-testid="table-engine-list">
          <component :is="listOpen ? ChevronUp : ChevronDown" :size="14" :stroke-width="2" aria-hidden="true" />
          <span>Creatures ({{ e.creatures.value.length }})</span>
          <span class="tep__hands" data-testid="table-engine-hands">{{ hands.line }}</span>
        </summary>
          <div v-if="hands.total > 1" class="tep__row tep__row--all">
            <button type="button" class="btn btn--secondary btn--sm" :disabled="switchingAll || hands.byHand === 0" data-testid="table-engine-all-table" @click="setAll(true)">The table plays them all</button>
            <button type="button" class="btn btn--secondary btn--sm" :disabled="switchingAll || hands.byTable === 0" data-testid="table-engine-all-hand" @click="setAll(false)">I play them all</button>
          </div>
          <ul>
            <li v-for="c in e.creatures.value" :key="c.id" :class="{ dead: c.dead, turn: c.isTurn }">
              <button type="button" class="tep__pick" :class="{ on: focus?.id === c.id }" @click="pick(c.id)">{{ c.name }}</button>
              <span class="tep__hp">{{ c.hp }}/{{ c.maxHp }}</span>
              <label class="tep__toggle tep__switch tep__switch--row" :title="`The table plays ${c.name}`"><input type="checkbox" :checked="c.brain" :disabled="c.dead" @change="e.setBrain(c.id, ($event.target as HTMLInputElement).checked)" /> <span>table</span></label>
            </li>
          </ul>
      </details>
      <div v-if="floors?.away.value.length" class="tep__out" data-testid="table-engine-away">
        <span>On other floors (away from this fight):</span>
        <button v-for="a in floors.away.value" :key="a.id" type="button" class="btn btn--secondary btn--sm" :title="`${a.name} is on ${a.floorName}`" @click="floors.bringHere(a.id)">Bring {{ a.name }} here <small>({{ a.floorName }})</small></button>
      </div>
      <div v-if="e.outsiders.value.length" class="tep__out">
        <span>Placed after the start:</span>
        <button v-for="t in e.outsiders.value" :key="t.id" type="button" class="btn btn--secondary btn--sm" @click="e.addToFight(t.id)">Add {{ t.name }}</button>
      </div>
      <label class="tep__toggle tep__switch tep__lock" data-testid="table-engine-free-move" title="Off: a player's token moves only on its own turn, by the rules. On: a player may also put their own token on another square between turns (it is not a move: no action, no opportunity attack). The campaign's Lock to turn setting, the other way round.">
        <input type="checkbox" :checked="!lockToTurn" @change="emit('set-lock-to-turn', !($event.target as HTMLInputElement).checked)" />
        <span>Players may move their own tokens off their turn</span>
      </label>
      <p class="tep__hint">You can move, edit, damage, heal and remove any token at any time — drag it, or right-click it. A creature in this fight takes the change in the fight.</p>
      <footer class="tep__foot">
        <template v-if="!confirmEnd">
          <button type="button" class="btn btn--secondary btn--sm tep__end" data-testid="table-engine-end" :disabled="e.ending.value" @click="confirmEnd = true">End the fight</button>
        </template>
        <template v-else>
          <span>Write hit points and conditions back to the sheets and return to free play?</span>
          <button type="button" class="btn btn--danger btn--sm" data-testid="table-engine-end-confirm" @click="endFight">Yes, end it</button>
          <button type="button" class="btn btn--ghost btn--sm" @click="confirmEnd = false">Not yet</button>
        </template>
      </footer>
    </template>
  </section>
  <div v-else-if="e.active.value" class="tep-status" role="status" data-testid="table-engine-status">
    The table runs this fight · Round {{ e.round.value }}<template v-if="statusTurnName"> · {{ statusTurnName }}'s turn</template>
    <template v-if="awayNote"><br /><span data-testid="table-engine-away-note">{{ awayNote }}</span></template>
    <!-- 0.8.367 (lane C fix round, the verifier's item 3): the device running the fight went quiet (its tab closed, a phone
         slept) — said in plain words at every seat; the players' turns wait until a DM device runs it again. -->
    <template v-if="hostQuiet && !isDm"><br /><span data-testid="table-engine-host-quiet">The device that was running this fight has gone quiet. Your turn waits until the DM's table is back.</span></template>
    <!-- 0.8.366 (lane A): a DM whose tab does not run the fight (another tab does, or the one that did is gone) can end
         it from here and carry on by hand; the tokens keep what the fight left on them. -->
    <template v-if="isDm">
      <br />
      <!-- 0.8.366 (fix lane F1, the verifier's 43a): what a second DM device can do, said plainly. The tab that runs the
           fight has the monsters' cards, their windows and the turn controls; this one watches, can move the running of
           the fight here (the fight goes on from its saved record), or end it. -->
      <span v-if="hostQuiet && !confirmEndHere" data-testid="table-engine-host-quiet">The device that was running this fight has gone quiet — nothing is playing the monsters or moving the turns, and the players are waiting.
        <button type="button" class="btn btn--primary btn--sm" data-testid="table-engine-run-here" @click="confirmRunHere = false; emit('run-here')">Run it here</button>
        <button type="button" class="btn btn--ghost btn--sm" data-testid="table-engine-end-here" @click="confirmEndHere = true">End it here</button></span>
      <span v-else-if="confirmRunHere" data-testid="table-engine-run-here-ask">Run the fight on this device? The other tab stops running it and this one carries on from the fight's saved record.
        <button type="button" class="btn btn--primary btn--sm" data-testid="table-engine-run-here-confirm" @click="confirmRunHere = false; emit('run-here')">Run it here</button>
        <button type="button" class="btn btn--ghost btn--sm" @click="confirmRunHere = false">Not now</button>
      </span>
      <span v-else-if="!confirmEndHere" data-testid="table-engine-elsewhere">Your other tab (or a co-DM's) runs this fight: the monsters' cards, their windows and End its turn are there.
        <button type="button" class="btn btn--secondary btn--sm" data-testid="table-engine-run-here" @click="confirmRunHere = true">Run it here</button>
        <button type="button" class="btn btn--ghost btn--sm" data-testid="table-engine-end-here" @click="confirmEndHere = true">End it here</button></span>
      <span v-else>End the fight and carry on by hand?
        <button type="button" class="btn btn--danger btn--sm" data-testid="table-engine-end-here-confirm" :disabled="e.ending.value" @click="endHere">Yes, end it</button>
        <button type="button" class="btn btn--ghost btn--sm" @click="confirmEndHere = false">Not yet</button>
      </span>
    </template>
  </div>
</template>

<style scoped>
.tep {
  position: absolute; right: 12px; top: 64px; z-index: 40; width: min(340px, calc(100vw - 24px)); max-height: min(70vh, calc(100% - 140px)); overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0 var(--space-3) var(--space-3); border-radius: var(--border-radius);
  background: var(--bg-secondary); color: var(--text-primary);
  border: 1px solid var(--border-primary); box-shadow: var(--shadow-md), 0 8px 24px rgba(0, 0, 0, 0.35);
  font-size: var(--text-sm); line-height: 1.4;
}
.tep--waits { border-color: var(--accent-gold); }
.tep--collapsed { max-height: none; padding-bottom: 0; overflow: visible; }
.tep__head { position: sticky; top: 0; z-index: 1; margin: 0 calc(-1 * var(--space-3)); background: var(--bg-secondary); border-radius: var(--border-radius); display: flex; align-items: stretch; }
.tep__grip, .tep__close {
  flex: none; display: inline-flex; align-items: center; justify-content: center; width: 32px; min-height: 40px;
  background: none; border: 0; color: var(--text-secondary); cursor: grab; border-radius: var(--border-radius);
  touch-action: none; -webkit-tap-highlight-color: transparent;
}
.tep__close { cursor: pointer; touch-action: manipulation; }
.tep__grip:hover, .tep__close:hover { background: var(--bg-hover); color: var(--text-primary); }
.tep__grip:active { cursor: grabbing; }
.tep__grip:focus-visible, .tep__close:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.tep__lock { margin-top: var(--space-2); font-size: var(--text-xs); }
.tep__headbtn {
  display: flex; align-items: center; gap: var(--space-2); flex: 1; min-width: 0; min-height: 40px; padding: 4px var(--space-3);
  background: none; border: 0; color: inherit; font: inherit; text-align: left; cursor: pointer; border-radius: var(--border-radius);
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
}
.tep__headbtn:hover { background: var(--bg-hover); }
.tep__headbtn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.tep__headicon { flex: none; color: var(--accent-gold); }
.tep__headtext { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.tep__headtext strong { font-size: var(--text-sm); }
.tep__round { color: var(--text-secondary); font-size: var(--text-xs); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.tep--waits .tep__round { color: var(--accent-gold); }
.tep__turnstrip { margin: var(--space-2) 0 0; padding: 6px 8px; border-radius: var(--border-radius-sm); background: var(--bg-surface); border-left: 3px solid var(--accent-gold); font-size: var(--text-xs); }
.tep__turnstrip .tep__row { margin: 4px 0 0; }
.tep__acting { margin: 4px 0; padding: 4px 8px; border-radius: var(--border-radius-sm); background: var(--bg-active); font-size: var(--text-xs); display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.tep__basic { margin-top: var(--space-2); }
.tep__focus { margin-top: var(--space-1); padding-top: var(--space-2); border-top: 1px solid var(--border-primary); }
.tep__who { display: flex; gap: var(--space-2); align-items: baseline; flex-wrap: wrap; }
.tep__name { font-size: var(--text-base); }
.tep__hp { color: var(--text-secondary); font-variant-numeric: tabular-nums; }
.tep__turn { color: var(--accent-gold); font-weight: 600; font-size: var(--text-xs); }
.tep__conds { display: flex; flex-wrap: wrap; gap: 4px; margin: 4px 0; }
.tep__chip { padding: 1px 8px; border-radius: 999px; background: var(--bg-active); font-size: var(--text-xs); }
.tep__acts { font-size: var(--text-xs); color: var(--text-secondary); margin: 2px 0 4px; }
.tep__row { display: flex; gap: var(--space-2); align-items: center; flex-wrap: wrap; margin: var(--space-2) 0; }
.tep__row--turn .btn { flex: 1 1 auto; }
.tep__row--all .btn { flex: 1 1 auto; }
.tep__sethp { display: flex; gap: var(--space-2); align-items: center; font-size: var(--text-xs); color: var(--text-secondary); }
.tep__sethp input {
  width: 64px; min-height: 28px; padding: 0 6px; border-radius: var(--border-radius-sm);
  background: var(--bg-primary); color: var(--text-primary); border: 1px solid var(--border-primary); font: inherit;
}
.tep__sethp input:focus-visible { outline: none; border-color: var(--accent-gold); box-shadow: var(--focus-ring); }
.tep__switch { display: inline-flex; gap: 6px; align-items: center; min-height: 28px; font-size: var(--text-sm); cursor: pointer; }
.tep__switch input { width: 16px; height: 16px; accent-color: var(--accent-gold); cursor: pointer; }
.tep__switch--row { font-size: var(--text-xs); color: var(--text-secondary); }
.tep__powers { list-style: none; margin: var(--space-2) 0; padding: 0; display: grid; gap: 4px; }
.tep__power, .tep__pick {
  border: 1px solid var(--border-primary); background: var(--bg-surface); color: inherit; font: inherit;
  border-radius: var(--border-radius-sm); padding: 5px 8px; min-height: 32px; cursor: pointer; text-align: left;
  transition: border-color var(--motion-base), background var(--motion-base);
  -webkit-tap-highlight-color: transparent; touch-action: manipulation;
}
.tep__power:hover:not(:disabled), .tep__pick:hover { background: var(--bg-hover); }
.tep__power:focus-visible, .tep__pick:focus-visible, .tep__listhead:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.tep__power { width: 100%; border-left-width: 3px; }
.tep__power--atWill { border-left-color: var(--power-at-will); }
.tep__power--encounter { border-left-color: var(--power-encounter); }
.tep__power--daily { border-left-color: var(--power-daily); }
.tep__power--recharge { border-left-color: var(--accent-blue); }
.tep__powername { font-weight: 600; }
.tep__power small { color: var(--text-secondary); margin-left: 4px; }
.tep__power.on { border-color: var(--accent-gold); background: var(--bg-active); }
.tep__power:disabled { opacity: 0.55; cursor: not-allowed; }
.tep__targets { display: flex; flex-wrap: wrap; gap: 6px; margin: 6px 0 6px 8px; }
.tep__target { text-align: left; }
.tep__waiting { margin: var(--space-2) 0 0; padding: 6px 8px; border-radius: var(--border-radius-sm); background: var(--bg-surface); border-left: 3px solid var(--accent-gold); font-size: var(--text-xs); }
.tep__discord { display: block; margin-top: 4px; color: var(--text-secondary); }
.tep__none, .tep__hint { font-size: var(--text-xs); color: var(--text-secondary); margin: 4px 0; }
.tep__brainmisc { margin: 4px 0; padding: 6px 0; border-top: 1px dashed var(--border-primary); }
.tep__pending { margin: 2px 0; font-size: var(--text-xs); color: var(--accent-gold); display: flex; gap: 6px; align-items: center; flex-wrap: wrap; }
.tep__list { margin-top: var(--space-2); border-top: 1px solid var(--border-primary); }
.tep__listhead {
  display: flex; align-items: center; gap: 6px; min-height: 36px; padding: 4px 0; list-style: none;
  font-weight: 600; cursor: pointer; border-radius: var(--border-radius-sm);
}
.tep__listhead::-webkit-details-marker { display: none; }
.tep__hands { flex: 1; text-align: right; font-weight: 400; font-size: var(--text-xs); color: var(--text-secondary); }
.tep__list ul { list-style: none; margin: 4px 0 0; padding: 0; display: grid; gap: 4px; }
.tep__list li { display: flex; gap: var(--space-2); align-items: center; }
.tep__list li.dead { opacity: 0.5; }
.tep__list li.turn .tep__pick { border-color: var(--accent-gold); }
.tep__pick { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tep__pick.on { background: var(--bg-active); }
.tep__out { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-top: var(--space-2); font-size: var(--text-xs); color: var(--text-secondary); }
.tep__foot { margin-top: var(--space-3); padding-top: var(--space-2); border-top: 1px solid var(--border-primary); display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; font-size: var(--text-xs); }
.tep__end { border-color: var(--accent-red); color: var(--accent-red); }
.tep-status {
  position: absolute; left: 50%; transform: translateX(-50%); top: 56px; z-index: 30; padding: 4px 14px; border-radius: 999px;
  background: var(--bg-secondary); border: 1px solid var(--border-primary); color: var(--text-primary); font-size: var(--text-sm);
  box-shadow: var(--shadow-md); max-width: calc(100vw - 32px); text-align: center;
}
/* Touch: every control a finger can hit. */
@media (pointer: coarse) {
  .tep__headbtn, .tep__grip, .tep__close { min-height: 44px; }
  .tep__grip, .tep__close { width: 44px; }
  .tep__power, .tep__pick { min-height: 40px; }
  .tep .btn--sm { min-height: 36px; }
  .tep__switch { min-height: 36px; }
  .tep__switch input { width: 20px; height: 20px; }
  .tep__sethp input { min-height: 36px; font-size: var(--text-lg); }
}
/* Update 2 (D1): on a phone the panel is a line under the top bar; opened, it takes the upper part of the screen and
   leaves the map and the bottom bar in reach. */
@media (max-width: 640px) {
  .tep { left: 8px; right: 8px; top: 52px; width: auto; max-height: 52vh; }
  .tep-status { top: 52px; font-size: var(--text-xs); }
}
/* A short laptop screen (554 px of page): the panel never runs under the bottom toolbar. */
@media (max-height: 620px) and (min-width: 641px) {
  .tep { top: 56px; max-height: calc(100% - 120px); }
}
@media (prefers-reduced-motion: reduce) {
  .tep__power, .tep__pick { transition: none; }
}
</style>
