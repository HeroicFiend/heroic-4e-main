<script setup lang="ts">
/**
 * Playable notes, steps 2–4 (plans/proving-grounds/PLAYABLE-NOTES-PLAN.md): the lines the delve did not automate for
 * your creatures, when they happen. Each offer read from the line's words applies with one tap ("by hand" in the
 * log); a line with no offer — or a player who wants something else — has the manual floor: a condition with its
 * clock, damage, healing, temporary hit points, a bonus or penalty with its clock, or a push / pull / slide / shift.
 * The floor builds its effects the way the offers do — a plain sentence the grammar reads (one grammar).
 */
import { computed, reactive, ref, watch } from 'vue';
import type { Effect, DurationWord, ConditionKind } from '@heroic4e/shared/combat/types.js';
import { CLOCK_CHOICES, suggestFromNote, withClock, type NoteSuggestion } from '@heroic4e/shared/combat/noteSuggestions.js';
import { explainUnreadTriggerNote } from '@heroic4e/shared/combat/triggerReasons.js';
import type { PlayableNote, RecipientChoice } from '../../composables/usePlayableNotes.js';

const props = defineProps<{
  notes: PlayableNote[];
  busy: boolean;
  recipientsFor: (note: PlayableNote, offer: NoteSuggestion) => RecipientChoice[];
  /** 0.8.351 (O-FLOW-UX): a phone — the panel folds to one line (tap to open) so the map keeps its strip. */
  compact?: boolean;
  /** 0.8.353 (T-TOUCH2, decision 5): folded, the line shrinks to a chip ("✋ 2") at the end of the Targets line's row. */
  chip?: boolean;
}>();
/** 0.8.351: folded on a phone until tapped open (the line says how many uses are waiting); it stays as the player left it. */
const open = ref(false);
const folded = computed(() => props.compact === true && !open.value);
const emit = defineEmits<{
  (e: 'apply', note: PlayableNote, offer: NoteSuggestion, targetIds: string[], clock: DurationWord | null): void;
  (e: 'manual', note: PlayableNote, effect: Effect, targetId: string): void;
  (e: 'dismiss', useKey: string): void;
  /** 0.8.353 (T-TOUCH2): the fold state, so the page knows whether the notes are one line in its bottom stack. */
  (e: 'folded', folded: boolean): void;
}>();
watch(folded, (f) => emit('folded', f), { immediate: true });

const ALL_TARGETS = '__targets__';
/** Per offer: the creature picked and the clock picked (keyed note id + offer key). */
const picks = reactive<Record<string, { to: string; clock: DurationWord }>>({});
function pick(note: PlayableNote, offer: NoteSuggestion) {
  const k = `${note.id}:${offer.key}`;
  if (!picks[k]) {
    // The creature the line names; with none on record (no use before the line), the first on the board.
    const list = props.recipientsFor(note, offer);
    const first = list.find(r => r.suggested) ?? list[0];
    picks[k] = { to: offer.to === 'targets' && note.targetIds.length > 1 ? ALL_TARGETS : first?.id ?? '', clock: 'saveEnds' };
  }
  return picks[k];
}
function apply(note: PlayableNote, offer: NoteSuggestion) {
  const p = pick(note, offer);
  const ids = p.to === ALL_TARGETS ? note.targetIds : p.to ? [p.to] : [];
  if (ids.length) emit('apply', note, offer, ids, offer.needsClock ? p.clock : null);
}

const CONDITIONS: ConditionKind[] = ['dazed', 'stunned', 'blinded', 'deafened', 'immobilized', 'restrained', 'slowed', 'weakened', 'marked', 'prone', 'dominated', 'unconscious', 'helpless', 'petrified'];
type ManualKind = 'condition' | 'damage' | 'heal' | 'tempHp' | 'bonus' | 'push' | 'pull' | 'slide' | 'shift' | 'stabilize';
const STATS = ['attack rolls', 'damage rolls', 'AC', 'all defenses', 'saving throws'] as const;
/** One entry per use, its lines in reading order (the composable keeps a use's lines together). */
interface Group { key: string; head: PlayableNote; lines: PlayableNote[] }
const groups = computed<Group[]>(() => {
  const out: Group[] = [];
  for (const n of props.notes) {
    const g = out.find(x => x.key === n.useKey);
    if (g) g.lines.push(n); else out.push({ key: n.useKey, head: n, lines: [n] });
  }
  return out;
});
/** The manual floor, one per use. */
const manual = reactive<Record<string, { open: boolean; to: string; kind: ManualKind; condition: ConditionKind; clock: DurationWord; amount: number; stat: typeof STATS[number] }>>({});
function floor(g: Group) {
  // Open only for "By hand…" itself (no line): a card's descriptive lines (Wild Shape prints seven) stay compact.
  // 0.8.348: a Personal card's only target is its user — default to a creature it names other than you when there is one.
  const firstOther = g.head.targetIds.find(id => id !== g.head.actorId);
  return (manual[g.head.id] ??= { open: !g.head.text, to: firstOther ?? g.head.targetIds[0] ?? g.head.actorId, kind: 'condition', condition: 'dazed', clock: 'saveEnds', amount: 5, stat: 'attack rolls' });
}
function everyone(note: PlayableNote): RecipientChoice[] {
  return props.recipientsFor(note, { key: '', label: '', to: 'targets', effect: { kind: 'knockProne' } as Effect });
}
/** The floor's "who it goes to": everyone, except that a mark lists everyone but you (0.8.348, Mark of the Vigilante —
 *  the floor offered the hero herself and the engine refused "a creature cannot mark itself"). */
function floorChoices(g: Group): RecipientChoice[] {
  const m = floor(g);
  return m.kind === 'condition' && m.condition === 'marked'
    ? props.recipientsFor(g.head, { key: '', label: '', to: 'targets', effect: { kind: 'mark', duration: 'eont', who: 'target' } as Effect })
    : everyone(g.head);
}
// A pick the list no longer holds (you, once "marked" is chosen) moves to the list's first suggestion.
watch(() => groups.value.map(g => { const m = manual[g.head.id]; return m ? `${g.key}|${m.kind}|${m.condition}|${m.to}` : ''; }).join(';'), () => {
  for (const g of groups.value) {
    const m = manual[g.head.id];
    if (!m) continue;
    const list = floorChoices(g);
    if (list.length && !list.some(r => r.id === m.to)) m.to = (list.find(r => r.suggested) ?? list[0]).id;
  }
});
/** A line that starts mid-sentence ("during this forced movement", "into the space you occupied") is the part of a longer
 *  line the grammar could not read — the leading "…" says so. */
const shown = (text: string): string => {
  // Update 2 (Track G): a trigger sentence the table does not read is shown as the sentence itself; why it is not
  // read is said under it (`whyOf`), not as the words "trigger not understood".
  const unread = explainUnreadTriggerNote(text);
  const t = unread ? unread.head : text;
  return /^[a-z]/.test(t) ? `…${t}` : t;
};
const whyOf = (text: string): string => explainUnreadTriggerNote(text)?.why ?? '';
// Every row's picks exist before the row renders (a render that creates them would render twice).
watch(groups, gs => { for (const g of gs) { floor(g); for (const n of g.lines) for (const o of n.offers) pick(n, o); } }, { immediate: true });

function applyManual(g: Group) {
  const note = g.head;
  const m = floor(g);
  if (!m.to) return;
  const raw = Math.trunc(Number(m.amount) || 0);
  const n = Math.max(0, raw);
  /** The effect the grammar reads from a plain sentence (the offers' own path), on the picked clock. */
  const read = (sentence: string, clock?: DurationWord): Effect | null => {
    const [o] = suggestFromNote(sentence, { sourceLabel: note.powerName || 'by hand' });
    return o ? (clock ? withClock(o, clock) : o.effect) : null;
  };
  let effect: Effect | null = null;
  switch (m.kind) {
    case 'condition':
      effect = m.condition === 'prone' ? { kind: 'knockProne', who: 'target' } : m.condition === 'marked' ? { kind: 'mark', duration: m.clock, who: 'target' } : { kind: 'condition', condition: m.condition, duration: m.clock, who: 'target' };
      break;
    case 'damage': effect = n ? { kind: 'damage', damage: { flat: n, type: [], auto: true }, who: 'target' } : null; break;
    case 'heal': effect = n ? { kind: 'heal', amount: n, who: 'target' } : null; break;
    case 'tempHp': effect = n ? { kind: 'heal', tempHp: n, who: 'target' } : null; break;
    case 'bonus':
      effect = raw > 0 ? read(`You gain a +${raw} bonus to ${m.stat} until the end of your next turn.`, m.clock)
        : raw < 0 ? read(`The target takes a ${raw} penalty to ${m.stat} until the end of your next turn.`, m.clock) : null;
      break;
    case 'push': case 'pull': case 'slide': effect = n ? read(`You ${m.kind} the target ${n} squares.`) : null; break;
    case 'shift': effect = n ? read(`You shift ${n} squares.`) : null; break;
    // 0.8.351 (T-RULES): a power or an item that stabilizes a dying creature without the Heal check (the
    // engine notes and leaves alone a creature that is not dying).
    case 'stabilize': effect = { kind: 'stabilize', who: 'target' }; break;
  }
  if (effect) emit('manual', note, effect, m.to);
}
</script>

<template>
  <aside v-if="notes.length" class="pnp" :class="{ 'pnp--folded': folded }" aria-label="Not automated — apply by hand">
    <!-- 0.8.351 (O-FLOW-UX): on a phone, one line until tapped — the cards left the map a strip two or three squares tall. -->
    <button v-if="folded" type="button" class="pnp-fold" data-testid="notes-fold" :aria-expanded="false" @click="open = true">
      <span v-if="chip" class="pnp-fold-text" :title="`Not automated · ${groups.length} to apply by hand`"><UiGlyph name="hand" /> {{ groups.length }}</span>
      <span v-else class="pnp-fold-text"><UiGlyph name="hand" /> Not automated · {{ groups.length }} to apply by hand</span><span aria-hidden="true">▴</span>
    </button>
    <div v-else class="pnp-eyebrow">
      Not automated — apply by hand
      <button v-if="compact" type="button" class="pnp-x pnp-unfold" data-testid="notes-fold" :aria-expanded="true" title="Fold to one line" @click="open = false">▾</button>
    </div>
    <template v-if="!folded">
    <section v-for="g in groups" :key="g.key" class="pnp-note">
      <header class="pnp-head">
        <span class="pnp-power">{{ g.head.powerName || (g.head.text ? g.head.actorName : `By hand — ${g.head.actorName}`) }}</span>
        <button class="pnp-x" type="button" title="Dismiss" @click="emit('dismiss', g.key)">✕</button>
      </header>
      <template v-for="note in g.lines" :key="note.id">
        <p v-if="note.text" class="pnp-text" :class="{ 'pnp-text--quiet': !note.offers.length }">{{ shown(note.text) }}</p>
        <p v-if="note.text && whyOf(note.text)" class="pnp-why" data-testid="pnp-why">{{ whyOf(note.text) }}</p>
        <div v-for="offer in note.offers" :key="offer.key" class="pnp-offer">
          <span class="pnp-label">{{ offer.label }}</span>
          <select v-if="offer.needsClock" v-model="pick(note, offer).clock" class="pnp-sel" title="The line prints no clock: pick one">
            <option v-for="c in CLOCK_CHOICES" :key="c.word" :value="c.word">{{ c.label }}</option>
          </select>
          <select v-model="pick(note, offer).to" class="pnp-sel" title="Who it goes to">
            <option v-if="offer.to === 'targets' && note.targetIds.length > 1" :value="ALL_TARGETS">all {{ note.targetIds.length }} targets</option>
            <option v-for="r in recipientsFor(note, offer)" :key="r.id" :value="r.id">{{ r.suggested ? '' : '· ' }}{{ r.name }}</option>
          </select>
          <button class="pnp-go" type="button" :disabled="busy" @click="apply(note, offer)">Apply</button>
        </div>
      </template>
      <button v-if="!floor(g).open" class="pnp-more" type="button" @click="floor(g).open = true">{{ g.lines.some(n => n.offers.length) ? 'Something else…' : 'By hand…' }}</button>
      <div v-if="floor(g).open" class="pnp-offer pnp-floor">
        <select v-model="floor(g).kind" class="pnp-sel" title="What to apply">
          <option value="condition">Condition</option>
          <option value="damage">Damage</option>
          <option value="heal">Heal</option>
          <option value="tempHp">Temp HP</option>
          <option value="bonus">Bonus / penalty</option>
          <option value="push">Push</option>
          <option value="pull">Pull</option>
          <option value="slide">Slide</option>
          <option value="shift">Shift</option>
          <option value="stabilize">Stabilize (dying)</option>
        </select>
        <template v-if="floor(g).kind === 'condition'">
          <select v-model="floor(g).condition" class="pnp-sel"><option v-for="c in CONDITIONS" :key="c" :value="c">{{ c }}</option></select>
          <select v-if="floor(g).condition !== 'prone'" v-model="floor(g).clock" class="pnp-sel"><option v-for="c in CLOCK_CHOICES" :key="c.word" :value="c.word">{{ c.label }}</option></select>
        </template>
        <template v-else-if="floor(g).kind === 'bonus'">
          <input v-model.number="floor(g).amount" class="pnp-num" type="number" min="-20" max="20" aria-label="Bonus (negative for a penalty)" title="+ for a bonus, − for a penalty" />
          <select v-model="floor(g).stat" class="pnp-sel"><option v-for="st in STATS" :key="st" :value="st">{{ st }}</option></select>
          <select v-model="floor(g).clock" class="pnp-sel"><option v-for="c in CLOCK_CHOICES" :key="c.word" :value="c.word">{{ c.label }}</option></select>
        </template>
        <input v-else-if="floor(g).kind !== 'stabilize'" v-model.number="floor(g).amount" class="pnp-num" type="number" min="0" max="999" :aria-label="['push', 'pull', 'slide', 'shift'].includes(floor(g).kind) ? 'Squares' : 'Amount'" :title="['push', 'pull', 'slide', 'shift'].includes(floor(g).kind) ? 'squares' : 'amount'" />
        <select v-model="floor(g).to" class="pnp-sel" title="Who it goes to">
          <option v-for="r in floorChoices(g)" :key="r.id" :value="r.id">{{ r.name }}</option>
        </select>
        <button class="pnp-go" type="button" :disabled="busy" @click="applyManual(g)">Apply</button>
      </div>
    </section>
    </template>
  </aside>
</template>

<style scoped>
/* 0.8.342: the panel sits in its wrapper (VttPage's `.sidebar-panel--notes`), which places it — docked above the
   powers bar, or floated where the player drags it. Positioned absolutely inside that 24px wrapper (0.8.337), it
   opened off the top of the screen under the top bar, where its buttons could not be pressed. */
.pnp {
  position: relative;
  max-height: 42vh;
  overflow-y: auto;
  z-index: 41;
  background: rgba(20, 22, 28, 0.94);
  border: 1px solid rgba(255, 196, 0, 0.35);
  border-radius: var(--border-radius-md);
  padding: 8px 10px;
  color: #e8e6df;
  font-size: var(--text-sm);
  box-shadow: 0 6px 24px rgba(0, 0, 0, 0.45);
  scrollbar-width: thin;
}
.pnp-eyebrow { font-size: var(--text-3xs); text-transform: uppercase; letter-spacing: 0.08em; opacity: 0.55; margin-bottom: 4px; }
.pnp-note { border-top: 1px solid rgba(255, 255, 255, 0.08); padding: 6px 0; }
.pnp-note:first-of-type { border-top: 0; }
.pnp-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; }
.pnp-power { font-weight: 600; }
.pnp-x { background: none; border: 0; color: inherit; opacity: 0.55; cursor: pointer; font-size: var(--text-sm); }
.pnp-x:hover { opacity: 1; }
.pnp-text { margin: 2px 0 6px; line-height: 1.35; opacity: 0.85; }
.pnp-text--quiet { font-size: var(--text-xs); opacity: 0.6; margin: 1px 0 3px; }
/* Update 2 (Track G): why a trigger sentence is not read. */
.pnp-why { margin: -2px 0 6px; font-size: var(--text-2xs); line-height: 1.35; opacity: 0.7; font-style: italic; }
.pnp-offer { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; margin: 3px 0; }
.pnp-label { flex: 1 1 100%; font-weight: 600; color: #ffd76a; }
.pnp-sel, .pnp-num { background: #1b1e25; color: inherit; border: 1px solid rgba(255, 255, 255, 0.18); border-radius: var(--border-radius); padding: 2px 4px; font-size: var(--text-xs); max-width: 170px; }
.pnp-num { width: 64px; }
.pnp-go { background: #3a6ea5; color: #fff; border: 0; border-radius: var(--border-radius); padding: 3px 10px; font-size: var(--text-xs); cursor: pointer; }
.pnp-go:disabled { opacity: 0.5; cursor: default; }
.pnp-more { background: none; border: 0; color: #9cc3ff; cursor: pointer; font-size: var(--text-xs); padding: 2px 0; }
.pnp-floor { padding-top: 4px; border-top: 1px dashed rgba(255, 255, 255, 0.1); }
@media (max-width: 640px) {
  .pnp { max-height: 36vh; }
}
/* 0.8.351 (O-FLOW-UX): the folded line on a phone. */
.pnp--folded { padding: 0; }
.pnp-fold { display: flex; align-items: center; justify-content: space-between; gap: 8px; width: 100%; min-height: 34px; padding: 4px 10px; background: none; border: 0; color: inherit; font: inherit; font-size: var(--text-xs); cursor: pointer; text-align: left; }
.pnp-fold-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: #ffd76a; font-weight: 600; }
.pnp-eyebrow { display: flex; align-items: center; justify-content: space-between; }
.pnp-unfold { font-size: var(--text-base); padding: 2px 8px; }
</style>
