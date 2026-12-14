<script setup lang="ts">
/**
 * PowerCardsPanel — the Power Card Studio's book-look cards at the VTT table.
 *
 * Two sources, one professional flow:
 *  - "My character": the powers of the VTT-selected character, grouped by
 *    usage with used-state tracking. Clicking a row opens the full classic
 *    card in a centered overlay with Use / Attack / Damage roll buttons
 *    wired into the shared dice log.
 *  - Saved Studio decks (cloud) and the local Studio board: the exact cards
 *    the user built — baked numbers, rider lines, customizations intact.
 *    Attack/damage rolls are parsed from the card text when present.
 *
 * The sidebar is 240–280px; the card renders at its native 340px inside a
 * Teleported overlay that scales down on narrow viewports.
 */
import { ref, computed, watch, onMounted, onBeforeUnmount } from 'vue';
import PowerCardComp from '../powercards/PowerCard.vue';
import { cardFromEntry, type PowerCard, type CardStyle } from '../powercards/types.js';

/** Panel-side usage colors — brightened for the dark VTT chrome. The book
 *  palette (usageColor) stays on the cards; its near-black Daily is
 *  invisible against the sidebar. */
const UI_USAGE_COLORS: Record<string, string> = {
  'at-will': '#6aa84f', 'encounter': '#e06666', 'daily': 'var(--power-daily)', 'utility': '#6fa8dc',
};
const uiUsageColor = (u: string): string => UI_USAGE_COLORS[u.toLowerCase()] ?? UI_USAGE_COLORS['utility'];
import { listDecks, type PowerCardDeck } from '../../firebase.js';
import type { VttPower } from '../../composables/usePowerUsage.js';
import { zoneHintFromText } from '@heroic4e/shared/rules/zones.js';
import { zoneTextFromFields } from '../../utils/zoneTiming.js';
import { BASIC_ACTIONS_GROUP, splitUniversalActions } from '../../utils/basicActions.js';
import { usePreferencesStore } from '../../stores/preferences.js';

const props = defineProps<{
  atWillPowers: VttPower[];
  encounterPowers: VttPower[];
  dailyPowers: VttPower[];
  utilityPowers: VttPower[];
  usedPowerIds: Set<string>;
  /** 0.8.314 (arBv94a3JRySAwmpfwt6): the engine's own use state per power id — see PowerBar. */
  engineUse?: Record<string, import('../proving/engineUi.js').PowerUseMark>;
  powerDetails: Map<string, { fields: Record<string, string>; flavor?: string; fieldOrder?: string[] | null }>;
  signedIn: boolean;
  uid: string | null;
  /** A character IS picked (status strip) — distinguishes "no character"
   *  from "character with zero saved powers" in the empty state. */
  hasSelectedCharacter?: boolean;
  /** All the player's shared characters — the source dropdown offers one
   *  deck per character when they run more than one (PC + companion). */
  characters?: Array<{ id: string; name: string }>;
  selectedCharacterId?: string | null;
  /** S9 (C1): a delve names the verb on the card from the engine's view (Choose targets / Use / Place
   *  template / Used) and the card closes on use; absent, the table's Target + Use Power + dice. */
  buttonLabelFor?: (p: VttPower) => { label: string; enabled: boolean; hint: string; refusal?: string | null; poolNote?: string | null };
  /** 06nbmB45nFn8sdPZFevE: the character's own powers are on the Powers bar at the bottom of the screen,
   *  so this panel holds Power Card Studio decks only. A DM with no bar keeps the character mode. */
  characterElsewhere?: boolean;
  /** 0.8.354 (0nhOdAXo — "The option to use second wind does not appear in the 'cards' panel"): every
   *  character has Second Wind, and at a by-hand table this panel is where its cards are — so it is listed here, with
   *  its state (once per encounter, a healing surge left to spend, the hit points it gives). Null: not shown. */
  secondWind?: { used: boolean; surges: number; value: number } | null;
  /** 0.8.354 (uUt8YDIx): a word on a card that is not used but not open either — the spellbook twin of the
   *  spell prepared today ("not prepared (Sleep is)"). Keyed by power id. */
  cardNotes?: Record<string, string>;
}>();

const emit = defineEmits<{
  (e: 'use-power', power: VttPower): void;
  (e: 'toggle-used', powerId: string): void;
  (e: 'roll', expression: string, label?: string): void;
  (e: 'target-power', power: VttPower): void;
  /** Player picked a different character deck — switch the play context. */
  (e: 'select-character', charId: string): void;
  (e: 'second-wind'): void;
  /** 0.8.365 (59bDBpCL): Second Wind marked unused again by hand (no short rest), logged at the table. */
  (e: 'undo-second-wind'): void;
  /** Card describes a zone/aura/wall — hand placement to the map. */
  (e: 'place-zone', payload: { hint: { kind: 'zone' | 'aura'; shape: 'burst' | 'wall'; size: number }; powerName: string; fields: Record<string, string>; powerId?: string | null }): void;
}>();

// ── Source selection ─────────────────────────────────────────
const STUDIO_KEY = 'heroic4e_powercard_deck';
type Source = { kind: 'character' } | { kind: 'deck'; deckId: string } | { kind: 'studio' };

const hasCharacter = computed(() =>
  props.atWillPowers.length + props.encounterPowers.length
  + props.dailyPowers.length + props.utilityPowers.length > 0);

const decks = ref<PowerCardDeck[]>([]);
const decksLoaded = ref(false);
async function loadDecks(): Promise<void> {
  if (decksLoaded.value || !props.signedIn || !props.uid) return;
  decksLoaded.value = true;
  try { decks.value = await listDecks(props.uid); }
  catch (e) { console.error('Failed to load decks:', e); decks.value = []; }
}
onMounted(loadDecks);
watch(() => props.uid, loadDecks);

const studioBoard = ref<{ style?: string; cards: PowerCard[] } | null>(null);
onMounted(() => {
  try {
    const raw = localStorage.getItem(STUDIO_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { style?: string; cards?: PowerCard[] };
      if (parsed.cards?.length) studioBoard.value = { style: parsed.style, cards: parsed.cards };
    }
  } catch (e) { console.error('Failed to load studio board:', e); studioBoard.value = null; }
});

const source = ref<Source>({ kind: 'character' });
// A DM (or a player who hasn't picked a character) lands on their most
// useful available source instead of an empty character list. With the
// character's powers on the Powers bar, the character mode is not offered.
watch([hasCharacter, decks, studioBoard, () => props.characterElsewhere], () => {
  if (source.value.kind === 'character' && (!hasCharacter.value || props.characterElsewhere)) {
    if (decks.value.length > 0) source.value = { kind: 'deck', deckId: decks.value[0].id };
    else if (studioBoard.value) source.value = { kind: 'studio' };
  }
}, { immediate: true });
const decksOnly = computed(() => !!props.characterElsewhere);
/** 0.8.351 (V-CTABLE — C-TABLE's owed item): the per-character list shows with two or more characters, and ALSO with
 *  exactly one that is not the one selected — a DM with no character of their own and one player's character in the
 *  party had no way to pick it (the list needed two), so the drawer never opened for it. */
const listCharacters = computed(() => {
  const n = props.characters?.length ?? 0;
  // 0.8.366 (lane A): decks-only, even ONE character stays listed — "My character" is not offered there, so without it a
  // DM with no saved deck had an empty select again.
  return n > 1 || (n === 1 && (decksOnly.value || props.characters![0].id !== props.selectedCharacterId));
});

// 0.8.366 (lane A — Discord Dec 10: "if I use the Decks window to pick a character, that drop-down empties
// afterward and I can't use it at all"): picking a character makes the DM RUN it, its powers move to the Powers bar, and
// this panel turns decks-only (`characterElsewhere`). The character entries were offered only while NOT decks-only — so
// the pick took the list away with it, and a DM with no saved deck was left a select with nothing in it and no way to
// pick another character. The characters stay in the list whatever mode the panel is in; picking one switches who the
// table plays, and the cards show on the Powers bar.
const sourceKey = computed({
  get: () => source.value.kind === 'deck' ? `deck:${source.value.deckId}`
    : source.value.kind === 'character' && listCharacters.value
      ? `char:${props.selectedCharacterId ?? ''}`
      : source.value.kind,
  set: (v: string) => {
    if (v.startsWith('deck:')) source.value = { kind: 'deck', deckId: v.slice(5) };
    else if (v.startsWith('char:')) {
      source.value = { kind: 'character' };
      const id = v.slice(5);
      if (id && id !== props.selectedCharacterId) emit('select-character', id);
    }
    else source.value = { kind: v as 'character' | 'studio' };
  },
});

// ── Rows ─────────────────────────────────────────────────────
interface CardRow {
  key: string;
  name: string;
  usage: string;          // display group / dot color
  level: number | null;
  card: PowerCard;
  power: VttPower | null; // present in character mode — enables Use/tracking
  style: CardStyle;
}

function cardFromVttPower(p: VttPower): PowerCard {
  const detail = props.powerDetails.get(p.id);
  const card = cardFromEntry({
    name: p.name,
    keywords: p.keywords,
    className: p.className,
    powerUsage: p.usageRaw,
    powerType: p.type,
    flavor: p.flavor,
    fields: detail?.fields ?? {},
    fieldOrder: detail?.fieldOrder ?? null,
  });
  // The character's computed numbers beat book prose at the table — same
  // priority the sheet's ⚡ toggle uses.
  if (p.computedAttackExpression) card.attack = `${p.computedAttackExpression}${p.attackLine ? ` (${p.attackLine})` : ''}`;
  return card;
}

const deckStyle = (s: string | undefined): CardStyle => (s === 'modern' ? 'modern' : 'classic');

// Action-type quick filter (rmxVYMaA): "what can I use with the
// minor action I have left" — same buckets as the sheet's filter bar.
type ActionFilter = 'standard' | 'move' | 'minor' | 'free' | 'offturn';
const ACTION_FILTERS: Array<{ id: ActionFilter; label: string; title: string }> = [
  { id: 'standard', label: 'Std', title: 'Standard-action powers' },
  { id: 'move', label: 'Move', title: 'Move-action powers' },
  { id: 'minor', label: 'Minor', title: 'Minor-action powers' },
  { id: 'free', label: 'Free', title: 'Free-action powers' },
  { id: 'offturn', label: 'Off-Turn', title: 'Immediate interrupts, immediate reactions, and opportunity actions' },
];
const actionFilter = ref<ActionFilter | null>(null);
function toggleActionFilter(a: ActionFilter): void {
  actionFilter.value = actionFilter.value === a ? null : a;
}
function matchesAction(p: VttPower): boolean {
  if (!actionFilter.value) return true;
  const at = (p.actionType ?? '').toLowerCase();
  if (!at) return false;
  if (actionFilter.value === 'offturn') return at.includes('immediate') || at.includes('opportunity');
  return at.startsWith(actionFilter.value);
}

// 0.8.363 (mKZD36FJ): the six actions every character has get the sheets' Basic Actions group here too — first,
// closed until opened, and open or closed together with the sheets and the power bar (preferences.basicActionsOpen).
const prefs = usePreferencesStore();
const characterGroups = computed((): Array<{ label: string; usage: string; rows: CardRow[]; basic?: boolean }> => {
  const g = (label: string, usage: string, powers: VttPower[]) => ({
    label, usage,
    // 0.8.354: by level, then name — the list came out in whatever order the cards' details arrived in, so the same
    // character's cards sat in a different order on every load (seen on the walk of a user's table).
    rows: powers.filter(matchesAction).map(p => ({
      key: p.id, name: p.name, usage, level: p.level,
      card: cardFromVttPower(p), power: p, style: 'classic' as CardStyle,
    })).sort((a, b) => (Number(a.level) || 0) - (Number(b.level) || 0) || a.name.localeCompare(b.name)),
  });
  const split = splitUniversalActions<VttPower>({
    'at-will': props.atWillPowers, encounter: props.encounterPowers, daily: props.dailyPowers, utility: props.utilityPowers,
  });
  return [
    { ...g(BASIC_ACTIONS_GROUP, 'at-will', split[BASIC_ACTIONS_GROUP] ?? []), basic: true },
    g('At-Will', 'at-will', split['at-will'] ?? []),
    g('Encounter', 'encounter', split.encounter ?? []),
    g('Daily', 'daily', split.daily ?? []),
    g('Utility', 'utility', split.utility ?? []),
  ].filter(x => x.rows.length > 0);
});

const flatDeckRows = computed((): CardRow[] => {
  let cards: PowerCard[] = [];
  let style: CardStyle = 'classic';
  if (source.value.kind === 'deck') {
    const deck = decks.value.find(d => d.id === (source.value as { deckId: string }).deckId);
    cards = (deck?.cards ?? []) as PowerCard[];
    style = deckStyle(deck?.style);
  } else if (source.value.kind === 'studio') {
    cards = studioBoard.value?.cards ?? [];
    style = deckStyle(studioBoard.value?.style);
  }
  return cards.map((c, i) => ({
    key: c.id || `${c.name}_${i}`,
    name: c.name || 'Unnamed', usage: (c.usage || '').toLowerCase() || 'utility',
    level: c.level ?? null, card: c, power: null,
    style: c.style ?? style,
  }));
});

// ── Overlay ──────────────────────────────────────────────────
const openRow = ref<CardRow | null>(null);
const overlayScale = ref(1);
function fitOverlay(): void {
  // Native card is 340px + padding; scale down when the viewport is narrower.
  overlayScale.value = Math.min(1, (window.innerWidth - 48) / 340);
}
function openCard(row: CardRow): void {
  fitOverlay();
  openRow.value = row;
}
function closeCard(): void { openRow.value = null; }
function onKey(e: KeyboardEvent): void { if (e.key === 'Escape') closeCard(); }
onMounted(() => window.addEventListener('keydown', onKey));
onBeforeUnmount(() => window.removeEventListener('keydown', onKey));
window.addEventListener('resize', fitOverlay);
onBeforeUnmount(() => window.removeEventListener('resize', fitOverlay));

// ── Rolls ────────────────────────────────────────────────────
/** Parse a rollable attack out of card text — "+9 vs. AC" → 1d20+9. */
function parsedAttack(card: PowerCard): { expr: string; label: string } | null {
  const m = card.attack?.match(/([+-]\d+)\s*(?:vs\.?|versus)\s*(AC|Fortitude|Fort|Reflex|Ref|Will)/i);
  if (!m) return null;
  return { expr: `1d20${m[1]}`, label: `${card.name} Attack vs ${m[2]}` };
}
/** Parse rollable damage dice out of the Hit line — "3d8 + 6 …" → 3d8+6.
 *  Accepts dice chains ("1d12 + 1d8 + 5", Devastating Strike). */
function parsedDamage(card: PowerCard): { expr: string; label: string } | null {
  const m = card.hit?.match(/(\d+d\d+(?:\s*[+-]\s*\d+(?:d\d+)?)*)/i);
  if (!m) return null;
  return { expr: m[1].replace(/\s+/g, ''), label: `${card.name} Damage` };
}

const overlayAttack = computed(() => {
  const row = openRow.value;
  if (!row) return null;
  if (row.power?.computedAttackExpression) {
    const p = row.power;
    return { expr: `1d20+${p.computedAttackBonus}`, label: `${p.name} Attack vs ${p.targetDefense ?? '?'}` };
  }
  return parsedAttack(row.card);
});
const overlayDamage = computed(() => {
  const row = openRow.value;
  if (!row) return null;
  if (row.power?.computedDamageExpression) {
    return { expr: row.power.computedDamageExpression, label: `${row.power.name} Damage` };
  }
  return parsedDamage(row.card);
});

/** arBv94a3JRySAwmpfwt6: the panel and the bar read the same derivation; the hand toggle is the fallback
 *  for a card no engine tracks (a session at a physical table). */
function usedById(id: string | undefined | null): boolean {
  if (!id) return false;
  const mark = props.engineUse?.[id];
  return mark?.engineTracked ? mark.used : props.usedPowerIds.has(id);
}
function noteById(id: string | undefined | null): string | null {
  return (id && (props.engineUse?.[id]?.note || props.cardNotes?.[id])) || null;
}

const overlayUsed = computed(() => usedById(openRow.value?.power?.id));
const overlayTrackable = computed(() =>
  !!openRow.value?.power && ['encounter', 'daily'].includes(openRow.value.power.usage));

function usePower(): void {
  const p = openRow.value?.power;
  if (!p) return;
  // S9 (C1, ibHSVUm4): in a delve the card closes on use so the Targets panel is in front, not behind it.
  if (props.buttonLabelFor) openRow.value = null;
  emit('use-power', p);
}
/** Template targeting (table-complete): closes the card overlay so the
 *  map is visible while aiming. */
function targetPower(): void {
  const p = openRow.value?.power;
  if (!p) return;
  openRow.value = null;
  emit('target-power', p);
}
function rollOne(r: { expr: string; label: string } | null): void {
  if (r) emit('roll', r.expr, r.label);
}
function toggleUsed(): void {
  const p = openRow.value?.power;
  if (p) emit('toggle-used', p.id);
}
// ── Zone placement (Wave 4 Bet 1 phase 1) ────────────────────
// A card whose text names a zone/aura/wall gets a Place-on-map action;
// the VTT arms the template tool with size + metadata prefilled.
const overlayZoneHint = computed(() => {
  const row = openRow.value;
  if (!row) return null;
  const detail = row.power ? props.powerDetails.get(row.power.id) : null;
  // 0.8.365 (lane Z): an attack made from another power's zone ("Requirement: The Grease power must be active") places none.
  if (zoneTextFromFields(detail?.fields).kind === 'fromZone') return null;
  const text = [row.name, ...Object.entries(detail?.fields ?? {}).map(([k, v]) => k + ' ' + v)].join(' • ');
  return zoneHintFromText(text);
});
function placeZoneFromCard(): void {
  const row = openRow.value;
  if (!row || !overlayZoneHint.value) return;
  const detail = row.power ? props.powerDetails.get(row.power.id) : null;
  emit('place-zone', { hint: overlayZoneHint.value, powerName: row.name, fields: detail?.fields ?? {}, powerId: row.power?.id ?? null });
  closeCard();
}

</script>

<template>
  <div class="pcp">
    <p v-if="!decksOnly" class="pcp-target-hint">Tap enemy tokens to mark targets — using an attack power then rolls against their real defenses.</p>
    <!-- 0.8.366 lane F2 (the verifier's item 7): there is no "Powers bar at the bottom" on a desktop — the powers are in the
         Powers panel (the left rail; a phone's Your turn row). -->
    <p v-else class="pcp-target-hint" data-testid="pcp-decks-hint">Your character's own powers are in the Powers panel (on a phone, the Your turn row). This panel holds your Power Card Studio decks.</p>
    <div class="pcp-head">
      <span class="pcp-title"><UiGlyph name="wallet-cards" /> {{ decksOnly ? 'Decks' : 'Power Cards' }}</span>
      <select v-model="sourceKey" class="pcp-source" title="Card source">
        <!-- One entry PER shared character — a player running two PCs
             (Roman + companion Splug) had cards only for whichever one
             was 'My character' (2026-08-12). Switching swaps the
             whole player context (status strip follows). -->
        <template v-if="listCharacters">
          <option v-if="!selectedCharacterId" value="char:" disabled>Pick a character…</option>
          <option v-for="c in characters" :key="c.id" :value="`char:${c.id}`">{{ c.name }}{{ decksOnly && c.id === selectedCharacterId ? ' — powers in the Powers panel' : '' }}</option>
        </template>
        <option v-else-if="!decksOnly && (hasCharacter || hasSelectedCharacter)" value="character">My character</option>
        <option v-for="d in decks" :key="d.id" :value="`deck:${d.id}`">Deck: {{ d.name }}</option>
        <option v-if="studioBoard" value="studio">Studio board</option>
      </select>
    </div>

    <div class="pcp-scroll">
      <!-- Character mode (not offered when the Powers bar carries the character) -->
      <template v-if="!decksOnly && (sourceKey === 'character' || sourceKey.startsWith('char:'))">
        <!-- Action-type filter: single-select, click again to clear -->
        <div v-if="hasCharacter" class="pcp-actionbar">
          <button
            v-for="a in ACTION_FILTERS" :key="a.id"
            class="pcp-act"
            :class="{ active: actionFilter === a.id }"
            :title="actionFilter === a.id ? 'Show every action type' : a.title"
            @click="toggleActionFilter(a.id)"
          >{{ a.label }}</button>
        </div>
        <div v-for="grp in characterGroups" :key="grp.label" class="pcp-group">
          <button
            v-if="grp.basic"
            type="button"
            class="pcp-group-label pcp-group-toggle"
            :aria-expanded="prefs.basicActionsOpen"
            data-testid="pcp-basic-actions-toggle"
            @click="prefs.basicActionsOpen = !prefs.basicActionsOpen"
          ><UiGlyph :name="prefs.basicActionsOpen ? 'chevron-down' : 'chevron-right'" /> {{ grp.label }} · {{ grp.rows.length }}</button>
          <div v-else class="pcp-group-label" :style="{ color: uiUsageColor(grp.usage) }">{{ grp.label }}</div>
          <button
            v-for="row in (grp.basic && !prefs.basicActionsOpen ? [] : grp.rows)" :key="row.key"
            class="pcp-row"
            :class="{ 'pcp-row--used': usedById(row.power?.id) }"
            @click="openCard(row)"
          >
            <span class="pcp-dot" :style="{ background: uiUsageColor(row.usage) }"></span>
            <span class="pcp-row-name">{{ row.name }}</span>
            <span v-if="usedById(row.power?.id)" class="pcp-used-tag">used</span>
            <span v-else-if="noteById(row.power?.id)" class="pcp-used-tag">{{ noteById(row.power?.id) }}</span>
          </button>
        </div>
        <div v-if="secondWind && (!actionFilter || actionFilter === 'standard')" class="pcp-group" data-testid="pcp-any-character">
          <div class="pcp-group-label pcp-group-label--any">Any character</div>
          <button
            class="pcp-row"
            :class="{ 'pcp-row--used': secondWind.used || secondWind.surges <= 0 }"
            :disabled="secondWind.used || secondWind.surges <= 0"
            data-testid="pcp-second-wind"
            title="Second Wind — a standard action, once per encounter: spend a healing surge (regain your surge value) and gain +2 to all defenses until the start of your next turn"
            @click="emit('second-wind')"
          >
            <span class="pcp-dot pcp-dot--any"></span>
            <span class="pcp-row-name">Second Wind</span>
            <span class="pcp-used-tag">{{ secondWind.used ? 'used' : secondWind.surges <= 0 ? 'no surges left' : `+${secondWind.value} HP, +2 defenses` }}</span>
          </button>
          <button
            v-if="secondWind.used"
            class="pcp-clear"
            type="button"
            data-testid="pcp-undo-second-wind"
            title="Mark Second Wind unused again without a short rest (a mis-click put right). The table log says so."
            @click="emit('undo-second-wind')"
          >Undo used</button>
        </div>
        <p v-if="characterGroups.length === 0" class="pcp-empty">
          <template v-if="actionFilter && hasCharacter">
            No powers of that action type.
            <button class="pcp-clear" @click="actionFilter = null">Show all</button>
          </template>
          <template v-else-if="hasSelectedCharacter">
            This character has no saved powers — open them in the builder,
            visit the Powers step, and save. The cards appear here after.
          </template>
          <template v-else>
            Pick your character from the status strip to see their power cards here
            — or choose a saved Power Card Studio deck above.
          </template>
        </p>
      </template>

      <!-- Deck / studio board mode -->
      <template v-else>
        <button
          v-for="row in flatDeckRows" :key="row.key"
          class="pcp-row"
          @click="openCard(row)"
        >
          <span class="pcp-dot" :style="{ background: uiUsageColor(row.usage) }"></span>
          <span class="pcp-row-name">{{ row.name }}</span>
          <span v-if="row.level" class="pcp-level">L{{ row.level }}</span>
        </button>
        <p v-if="flatDeckRows.length === 0 && decksOnly && decks.length === 0 && !studioBoard" class="pcp-empty">
          No saved decks yet. Build one in the Power Card Studio and it appears here; your character's own powers are in the Powers panel.
        </p>
        <p v-else-if="flatDeckRows.length === 0" class="pcp-empty">
          This deck is empty. Build cards in the Power Card Studio (Builders →
          Power Card Maker) and save them as a deck to play them here.
        </p>
      </template>
    </div>

    <!-- Full-card overlay -->
    <Teleport to="body">
      <div v-if="openRow" class="pcp-overlay" @click.self="closeCard">
        <div class="pcp-overlay-inner">
          <div class="pcp-card-wrap" :style="{ transform: `scale(${overlayScale})` }">
            <PowerCardComp :card="openRow.card" :style="openRow.style" />
          </div>
          <div class="pcp-actions" @click.stop>
            <!-- S9 (C1, ibHSVUm4): in a delve the card offers ONE verb, the engine's, and closes so the Targets
                 panel is not behind it; the loose dice buttons stay the table's. -->
            <button
              v-if="openRow.power && buttonLabelFor"
              class="pcp-btn pcp-btn--primary"
              :disabled="!buttonLabelFor(openRow.power).enabled"
              :title="buttonLabelFor(openRow.power).hint"
              @click="usePower"
            >{{ buttonLabelFor(openRow.power).label }}</button>
            <!-- 0.8.353 (T-ATWILL): the greyed verb's reason, on the card. -->
            <span v-if="openRow.power && buttonLabelFor && buttonLabelFor(openRow.power).refusal" class="pcp-why" role="note">{{ buttonLabelFor(openRow.power).refusal }}</span>
            <span v-else-if="openRow.power && buttonLabelFor && buttonLabelFor(openRow.power).poolNote" class="pcp-why pcp-why--info" role="note">{{ buttonLabelFor(openRow.power).poolNote }}</span>
            <button
              v-if="openRow.power && !buttonLabelFor"
              class="pcp-btn pcp-btn--primary"
              :disabled="overlayUsed"
              title="Aim this power on the map — its burst, blast, or range template highlights everyone it can hit"
              @click="targetPower"
            ><UiGlyph name="target" /> Target on map</button>
            <button
              v-if="overlayZoneHint"
              class="pcp-btn"
              title="Drop this power's zone/aura on the map — it tracks duration and sustain in the Zone Manager"
              @click="placeZoneFromCard"
            >◈ Place {{ overlayZoneHint.kind === 'aura' ? 'aura' : 'zone' }}</button>
            <button
              v-if="openRow.power && !buttonLabelFor"
              class="pcp-btn"
              :disabled="overlayUsed"
              :title="overlayUsed ? 'Already used — toggle below to reset'
                : (overlayAttack || overlayDamage)
                  ? 'Roll attack + damage and mark used'
                  : 'No dice on this one — logs the use and marks it spent'"
              @click="usePower"
            ><UiGlyph v-if="(overlayAttack || overlayDamage)" name="swords" /> {{ (overlayAttack || overlayDamage) ? 'Use Power' : '✦ Use Power' }}</button>
            <button v-if="overlayAttack && !buttonLabelFor" class="pcp-btn" @click="rollOne(overlayAttack)"><UiGlyph name="dices" /> {{ overlayAttack.expr }}</button>
            <button v-if="overlayDamage && !buttonLabelFor" class="pcp-btn" @click="rollOne(overlayDamage)"><UiGlyph name="flame" /> {{ overlayDamage.expr }}</button>
            <button
              v-if="overlayTrackable"
              class="pcp-btn pcp-btn--ghost"
              @click="toggleUsed"
            ><UiGlyph v-if="!(overlayUsed)" name="square-check" /> {{ overlayUsed ? '↺ Reset used' : 'Mark used' }}</button>
            <button class="pcp-btn pcp-btn--ghost" @click="closeCard">✕ Close</button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.pcp-target-hint {
  margin: 6px 10px 0;
  font-size: 11px;
  color: var(--text-muted, #999);
  line-height: 1.4;
}

.pcp { display: flex; flex-direction: column; height: 100%; min-height: 0; }

.pcp-head {
  display: flex; align-items: center; gap: 8px;
  padding: 8px 10px; border-bottom: 1px solid var(--border-color, #333);
  flex-shrink: 0;
}
.pcp-title { font-size: 0.82rem; font-weight: 700; color: var(--text-primary, #e8e8e8); white-space: nowrap; }
.pcp-source {
  flex: 1; min-width: 0;
  background: var(--bg-primary); color: var(--text-primary, #e8e8e8);
  border: 1px solid var(--border-color, #3a3d45); border-radius: 5px;
  font-size: 0.75rem; padding: 4px 6px;
}

.pcp-scroll { flex: 1; overflow-y: auto; min-height: 0; padding: 6px 8px 10px; }

/* Action-type filter pills */
.pcp-actionbar { display: flex; flex-wrap: wrap; gap: 3px; padding: 2px 2px 8px; }
.pcp-act {
  flex: 1; min-width: 44px;
  background: none; border: 1px solid var(--border-color, #30333b); border-radius: 10px;
  color: var(--text-muted, #999); font-size: 0.66rem; font-weight: 600;
  padding: 3px 6px; cursor: pointer; white-space: nowrap;
  transition: color 0.12s, border-color 0.12s, background 0.12s;
}
.pcp-act:hover { color: var(--text-primary, #e8e8e8); border-color: var(--accent, #7b5ea7); }
.pcp-act.active {
  border-color: var(--accent, #c4a35a); color: var(--accent, #c4a35a);
  background: color-mix(in srgb, var(--accent, #c4a35a) 12%, transparent);
  font-weight: 700;
}
.pcp-clear {
  background: none; border: none; padding: 0;
  color: var(--accent, #c4a35a); text-decoration: underline;
  font-size: inherit; cursor: pointer;
}

.pcp-group { margin-bottom: 8px; }
.pcp-group-label {
  font-size: 0.68rem; font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.06em; padding: 4px 2px 3px;
}
.pcp-group-toggle {
  display: inline-flex; align-items: center; gap: 3px; background: none; border: none; cursor: pointer;
  font-family: inherit; color: var(--text-muted, #a2a2a0);
}
.pcp-group-toggle:hover { color: var(--text-primary, #e8e6e1); }
.pcp-group-toggle:focus-visible { outline: none; box-shadow: var(--focus-ring); border-radius: var(--border-radius-sm); }

.pcp-row {
  display: flex; align-items: center; gap: 7px;
  width: 100%; text-align: left;
  background: var(--bg-card, #1e2128); color: var(--text-primary, #e8e8e8);
  border: 1px solid var(--border-color, #30333b); border-radius: 6px;
  padding: 6px 8px; margin-bottom: 4px;
  font-size: 0.78rem; cursor: pointer;
  transition: background 0.12s, border-color 0.12s;
}
.pcp-row:hover { background: var(--bg-hover, #2a2d35); border-color: var(--accent, #7b5ea7); }
.pcp-row--used { opacity: 0.5; }
.pcp-row:disabled { cursor: default; }
.pcp-group-label--any { color: var(--text-muted, #a2a2a0); }
.pcp-dot--any { background: #c9a84c; }
.pcp-row--used .pcp-row-name { text-decoration: line-through; }

.pcp-dot { width: 8px; height: 8px; border-radius: 50%; flex-shrink: 0; }
.pcp-row-name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.pcp-used-tag, .pcp-level {
  font-size: 0.64rem; color: var(--text-muted, #888);
  border: 1px solid var(--border-color, #3a3d45); border-radius: 4px;
  padding: 1px 5px; flex-shrink: 0;
}

.pcp-empty {
  font-size: 0.76rem; color: var(--text-muted, #888);
  padding: 10px 6px; line-height: 1.5;
}

/* ── Overlay ── */
.pcp-overlay {
  position: fixed; inset: 0; z-index: 200;
  background: rgba(8, 8, 12, 0.72);
  display: flex; align-items: center; justify-content: center;
  padding: 16px;
}
.pcp-overlay-inner {
  display: flex; flex-direction: column; align-items: center; gap: 12px;
  max-height: 100%;
}
.pcp-card-wrap {
  transform-origin: center bottom;
  max-height: calc(100vh - 120px); overflow-y: auto;
  border-radius: 4px;
  box-shadow: 0 12px 48px rgba(0, 0, 0, 0.6);
}
.pcp-actions {
  display: flex; flex-wrap: wrap; gap: 8px; justify-content: center;
  max-width: 420px;
}
.pcp-btn {
  background: var(--bg-card, #1e2128); color: var(--text-primary, #e8e8e8);
  border: 1px solid var(--border-color, #3a3d45); border-radius: 7px;
  font-size: 0.8rem; padding: 8px 14px; cursor: pointer;
  transition: background 0.12s, border-color 0.12s;
  min-height: 40px;
}
.pcp-btn:hover { background: var(--bg-hover, #2a2d35); border-color: var(--accent, #7b5ea7); }
.pcp-btn:disabled { opacity: 0.45; cursor: default; }
.pcp-why { flex-basis: 100%; text-align: center; font-size: 0.78rem; color: var(--accent-amber); }
.pcp-why--info { color: var(--text-muted, #a9a3b8); }
.pcp-btn--primary {
  background: var(--accent, #7b5ea7); border-color: var(--accent, #7b5ea7);
  color: #fff; font-weight: 700;
}
.pcp-btn--primary:hover:not(:disabled) { background: var(--accent-light, #9e7fcb); }
.pcp-btn--ghost { background: none; }
</style>
