<script setup lang="ts">
import { promptDialog } from '../../composables/useConfirmDialog.js';
/**
 * InitiativeTracker — Full 4e initiative system.
 *
 * DM: roll initiative, manage turns, delay/ready, add/remove combatants,
 *     trigger interrupts, toggle group initiative.
 * Player: compact read-only view, "Your Turn" indicator, "Interrupt!" button.
 * Mobile-first: compact rows, touch-friendly, scrollable.
 */
import { ref, computed, watch, nextTick, onMounted } from 'vue';
import { followTurnRows, scrollRowIntoView, readTurnView, saveTurnView, type TurnView } from '../../utils/initiativeFollow.js';
import type { DeepReadonly } from 'vue';
import type { EncounterCombatant } from '@heroic4e/shared';
import { deathSaveOrdinal } from '@heroic4e/shared/rules/deathSaves.js';

/** Read-only view of a combatant as exposed by useInitiative's readonly state. */
type ReadonlyCombatant = DeepReadonly<EncounterCombatant>;
import type { PartyCharacter } from '../../composables/usePartyState.js';
import { conditionIdName } from '../../utils/conditionDisplayName.js';
import ConditionPicker from '../vtt/ConditionPicker.vue';
import { isCustomConditionId, type PickedCondition, type PickerCreature } from '../../utils/conditionTiming.js';
import { useInitiative } from '../../composables/useInitiative.js';
import { allEnemiesDown, delayHeld, hpDeltaPatch, rowsWithHeroHp, type RowUndo } from '../../utils/encounterLifecycle.js';
import { omitHiddenCombatants } from '../../utils/campaignRoster.js';
import { useToast } from '../../composables/useToast.js';
import type { TableEncounterState } from '../../utils/encounterLifecycle.js';

const props = defineProps<{
  campaignId: string;
  isDm: boolean;
  currentUserId: string;
  partyChars?: readonly PartyCharacter[];
  /** Campaign-settings enforcement (players only): mask monster names / HP. */
  maskMonsterNames?: boolean;
  hideMonsterHp?: boolean;
  /** The player's own PC token (VTT): enables the self-roll button —
   *  "roll it from your sheet" stranded players outside the VTT
   *  (a user's table). */
  myToken?: { name: string; initiativeModifier: number } | null;
  /** 0.8.363 (lane T1): an initiative roll this player sent that the DM's tab has not taken yet (the pending prompt). */
  initiativeSent?: number | null;
  /** 0.8.363 (lane T1): the campaign's Turn Timer for the turn now running (utils/turnClock), the same on every seat. */
  turnClock?: { label: string; warning: boolean; expired: boolean } | null;
  /** Proving Grounds: token ids of monsters the party has never SEEN —
   *  their rows don't render at all ("9 enemies in the tracker
   *  even though I see 6, and I'm not supposed to see them"). Combatant
   *  math (turnIndex, rounds) is untouched; this is display-only. */
  unseenTokenIds?: readonly string[] | null;
  /** 0.8.351 (V-SIGHT-SEAT): token ids THIS seat is kept from (hidden from every one of its own creatures) — masked as
   *  "???" like a row the whole party cannot see; the other seats keep the row. Display-only. */
  seatMaskedTokenIds?: readonly string[] | null;
  /** Token ids on the PARTY's side (allies, companions) — their initiative
   *  numbers show for everyone; only ENEMY numbers are DM information. */
  alliedTokenIds?: readonly string[] | null;
  /** A delve: the engine rolls death saves itself — no button to click. */
  engineDriven?: boolean;
  /** 0.8.366 (lane U, item 9): a practice delve (rooms to find) — not a fight the engine runs at a campaign table. */
  inDelve?: boolean;
  /** Characters the DM has hidden from the players (campaign
   *  hiddenCharacterIds). Their rows are dropped from a player's list —
   *  masking one to "???" would still announce that somebody is there.
   *  The character's OWN player keeps their row (see viewerUid). */
  hiddenCharIds?: ReadonlySet<string> | null;
  /** The signed-in viewer, for that owner exception. Defaults to
   *  currentUserId, which every host already passes. */
  viewerUid?: string | null;
  /** Token ids on the map now: Start / Roll Initiative from an ENDED tracker drop monster rows whose token
   *  is gone (4hrKEeXigA2eIxN6VKwe). Absent = keep them. */
  mapTokenIds?: readonly string[] | null;
  /** 0.8.351 (V-PERM): failed death saves as the character's LIVE doc holds them (the one place a player may write
   *  them and a reload keeps them), keyed by character id and by `tok:<tokenId>` — a row added from a player's own
   *  initiative roll carries only its token. A known value wins over the encounter row's count. */
  liveDeathFails?: Readonly<Record<string, number>> | null;
  /** 0.8.360: failed death saves that kill a character, where its build says four (Former Gladiator, Death's Brink
   *  Armor …) — by character id and by `tok:<tokenId>`, as `liveDeathFails`. A row not named here dies at three. */
  deathSavesToDie?: Readonly<Record<string, number>> | null;
  /** 0.8.351 (V-PERM): a player's 💀 Death Save goes to the host page (`player-death-save`), which rolls it into the
   *  shared dice log and keeps the count on the character's live doc. Absent = the old on-this-screen count. */
  relayPlayerDeathSaves?: boolean;
  /** 0.8.363 (oQKmwddx: "the Initiative list needs it *more* because that's what I'm generally looking at
   *  during a combat encounter"): each token's conditions as the table shows them — the token is the one place a
   *  condition lives at a campaign table, so the row reads it there, in the same words as the token panel. Keyed by
   *  token id; the host leaves out anything this screen may not see. Absent (a delve) = the row's own list. */
  tokenConditions?: Readonly<Record<string, ReadonlyArray<{ conditionId: string; title: string; words: string; color: string }>>> | null;
  /** The condition picker's creatures and whose turn it is (the same picker as the token panel's). */
  conditionCreatures?: readonly PickerCreature[] | null;
  currentTurnTokenId?: string | null;
  /** 0.8.363 (tGwam74Z): the tokens and characters this viewer runs (their hero, a companion) — the creature
   *  whose turn it is may be ended from here by its player (End my turn), as the rules allow its owner. */
  ownedTokenIds?: readonly string[] | null;
  ownedCharIds?: readonly string[] | null;
  /** 0.8.363 (ItSEXW7T, LRvHIAVI; utils/creatureView): what the players read for each token — a row with a token reads
   *  it (a player's list), and the DM's row shows it beside the true name when they differ. */
  shownNames?: Readonly<Record<string, string>> | null;
  /** 0.8.363: the creatures the players may or may not know by name (token id → named), for the DM's row toggle. */
  secretNamed?: Readonly<Record<string, boolean>> | null;
  /** 0.8.363 (WnFIAblZ): what this player knows of a creature beyond its name (the steps the DM ticked), by token id. */
  knownFacts?: Readonly<Record<string, readonly string[]>> | null;
  /** 0.8.365 (lane TA): a character's hit points as its token carries them (copied from its live doc — what its strip
   *  reads), by token id. Its row prints these instead of the row's own lagging copy (utils/encounterLifecycle
   *  rowsWithHeroHp). Absent (a delve) = the rows' own numbers. */
  heroHp?: Readonly<Record<string, { hp: number; maxHp?: number | null }>> | null;
}>();

const emit = defineEmits<{
  /** Player interrupt request — the encounter doc is DM-writable only, so
   *  the parent relays this to the DM via the prompts channel. */
  (e: 'request-interrupt', combatantId: string, combatantName: string): void;
  /** Death save rolled — parent announces it to the table log. */
  (e: 'death-save', name: string, roll: number, outcome: string): void;
  /** 0.8.351 (V-PERM): a player's own death save, for the host page to roll and persist (relayPlayerDeathSaves). */
  (e: 'player-death-save', row: { id: string; name: string; charId: string | null; tokenId: string | null }): void;
  /** 0.8.351 (V-PERM): the DM rolled a row's death save — the host page mirrors the count onto the character's live
   *  doc, so the player's drawer and a reload agree with the tracker. */
  (e: 'death-fails', row: { id: string; charId: string | null; tokenId: string | null }, fails: number): void;
  /** Player rolled their own initiative — parent relays to the DM's
   *  client via the prompts channel (encounter doc is DM-writable). */
  (e: 'self-roll', total: number, modifier: number): void;
  /** 0.8.349: a DM hand edit on a row (HP typed or stepped, a condition toggled) — `before` is the row as it was, so
   *  the host can offer it to Ctrl+Z. */
  (e: 'row-edit', before: RowUndo, label: string): void;
  /** 0.8.363: a condition added from a row whose creature has a token — the host puts it on the token (one source). */
  (e: 'add-token-condition', tokenId: string, picked: PickedCondition): void;
  /** 0.8.363: a token condition's chip tapped by the DM — the host takes it off the token. */
  (e: 'remove-token-condition', tokenId: string, conditionId: string): void;
  /** 0.8.363 (ItSEXW7T): the DM shows or hides one creature's name to the players. */
  (e: 'set-name-shown', tokenId: string, show: boolean): void;
  /** 0.8.363: the DM shows or hides every creature's name. */
  (e: 'set-all-names-shown', show: boolean): void;
  /** 0.8.366 lane F2 (1lD3s05x, "enemies that had been marked as defeated" came back): Defeat on a creature's row — the
   *  host puts its token at 0 hit points (down on the map for every seat, left out of the next fight) and flags the row;
   *  'undefeat' puts it back. */
  (e: 'defeat', row: { id: string; name: string; tokenId: string | null; type: EncounterCombatant['type']; hp: number | null; maxHp: number | null }): void;
  (e: 'undefeat', row: { id: string; name: string; tokenId: string | null; type: EncounterCombatant['type']; hp: number | null; maxHp: number | null }): void;
}>();
function defeatRow(c: ReadonlyCombatant) {
  return { id: c.id, name: c.name, tokenId: c.tokenId ?? null, type: c.type, hp: c.hp, maxHp: c.maxHp };
}

function rowBefore(c: ReadonlyCombatant): RowUndo {
  return { id: c.id, tokenId: c.tokenId ?? null, hp: c.hp, isDefeated: c.isDefeated, conditions: [...c.conditions], deathSaveFails: c.deathSaveFails ?? 0 };
}

const tracker = useInitiative(props.campaignId);
const toast = useToast();
tracker.setMapTokenSource(() => (props.mapTokenIds ? new Set(props.mapTokenIds) : null));

/** Autofocus + select for the inline HP input. */
const vFocus = {
  mounted: (el: HTMLInputElement) => { el.focus(); el.select(); },
};

// Start Firestore listener
tracker.start();

// ── Add combatant modal ──────────────────────────────────────

const showAddModal = ref(false);
const addForm = ref({
  name: '',
  type: 'npc' as EncounterCombatant['type'],
  initiative: 0,
  initiativeModifier: 0,
  hp: '' as number | '',
  maxHp: '' as number | '',
  charId: '' as string,
  isHidden: false,
});

// ── Computed ─────────────────────────────────────────────────

const encounter = tracker.encounter;
/** 0.8.365 (Rules Compendium 241): still waiting with a delayed turn — not one lost when its initiative came round. */
function held(c: { id: string; isDelayed?: boolean }): boolean {
  return delayHeld(c, encounter.value as TableEncounterState | null);
}
const sortedCombatants = computed(() => {
  const all = omitHiddenCombatants(
    rowsWithHeroHp(encounter.value?.combatants ?? [], props.heroHp),
    props.hiddenCharIds,
    props.isDm,
    props.viewerUid ?? props.currentUserId);
  if (!props.unseenTokenIds || props.unseenTokenIds.length === 0) return all;
  const hidden = new Set(props.unseenTokenIds);
  return all.filter(c => !(c.tokenId && hidden.has(c.tokenId)));
});

const currentTurnId = computed(() => {
  if (!encounter.value?.active) return null;
  const idx = encounter.value.turnIndex;
  return encounter.value.combatants[idx]?.id ?? null;
});

// 0.8.366 (v7bm3hyz — "Once you have a full encounter with five PCs and half a dozen monsters (or more), the
// Initiative list gets very very long … a check-box … that either rearranges the list so that the active token is at the
// top, or to automatically scroll down to whomever's active"): the seat picks how the list keeps the turn in view —
// scrolled to (the default), at the top (the order read from the creature up now, round the end), or left alone.
// Remembered per browser (utils/initiativeFollow).
const turnView = ref<TurnView>(readTurnView());
watch(turnView, (v) => saveTurnView(v));
const listEl = ref<HTMLElement | null>(null);
async function showCurrentRow(): Promise<void> {
  await nextTick();
  const list = listEl.value;
  if (!list || turnView.value === 'off') return;
  if (turnView.value === 'top') { scrollRowIntoView(list.querySelector('.combatant-row')); return; }
  scrollRowIntoView(list.querySelector('.combatant-row--current'));
}
/** 0.8.363 (ItSEXW7T, LRvHIAVI): a tokenless row the DM added "Hidden from players" — numbered, never "???". */
function unknownRowName(c: ReadonlyCombatant): string {
  const hidden = sortedCombatants.value.filter(x => !x.tokenId && x.isHidden && x.type !== 'pc');
  const n = hidden.findIndex(x => x.id === c.id);
  return hidden.length > 1 ? `Unknown creature ${n + 1}` : 'Unknown creature';
}

/** Combatants visible to the current player (hidden monsters masked). */
const visibleCombatants = computed(() => {
  if (props.isDm) return sortedCombatants.value;
  const seatMasked = new Set(props.seatMaskedTokenIds ?? []);
  // 0.8.363 (ItSEXW7T, LRvHIAVI — "all the players see is '???' for every enemy … They can see the
  // names on the tokens but have no idea which one is acting when"): at a campaign table a row reads what the players
  // are shown of its creature (utils/creatureView, the same name as its token: true name, alias or "Creature A"). The
  // row's old `isHidden` flag, which every monster row was written with, no longer decides the name. A row whose token
  // this player is not shown at all is left out.
  if (!props.engineDriven) {
    // 0.8.363 (lane T1): a player's screen holds only the tokens the rules let it read (firestore.rules /tokens) — a
    // creature the DM has hidden never arrives. Its row is left out too, never printed under the true name the
    // encounter row carries. (The DM's screen holds every token; this list is the player's.)
    const known = props.mapTokenIds ? new Set(props.mapTokenIds) : null;
    return sortedCombatants.value.flatMap(c => {
      const mine = c.ownerId === props.currentUserId && c.type === 'pc';
      if (known && c.tokenId && !known.has(c.tokenId) && c.ownerId !== props.currentUserId) return [];
      const shown = c.tokenId ? props.shownNames?.[c.tokenId] : undefined;
      const name = mine || c.type === 'pc' ? c.name : shown ?? (!c.tokenId && c.isHidden ? unknownRowName(c) : c.name);
      const out = { ...c, name };
      if (!!c.tokenId && seatMasked.has(c.tokenId) && !mine) return [{ ...out, hp: null, maxHp: null, conditions: [], condsMasked: true }];
      if (c.type !== 'pc' && props.hideMonsterHp) { out.hp = null; out.maxHp = null; }
      return [out];
    });
  }
  // 0.8.363 (lane T1): at a table run with the engine, a row whose token this player was not sent (one the DM hid) is
  // left out, as at a table run by hand — never printed under the true name the row carries.
  const sent = props.shownNames ? props.shownNames : null;
  return sortedCombatants.value.filter(c => !(sent && c.tokenId && !(c.tokenId in sent) && c.ownerId !== props.currentUserId)).map(c => {
    if ((c.isHidden || (!!c.tokenId && seatMasked.has(c.tokenId))) && c.ownerId !== props.currentUserId) {
      return { ...c, name: '???', hp: null, maxHp: null, conditions: [], condsMasked: true };
    }
    // Campaign settings: players may not see monster names/HP even when the
    // token itself is visible (enforced for non-PC combatants only).
    if (!props.isDm && c.type !== 'pc') {
      const masked = { ...c };
      // 0.8.363 (lane T1): at a table run with the engine (shownNames given; a delve passes none) a creature the party
      // sees reads what the players are shown of it (utils/creatureView: its true name, the DM's alias or "Creature A"),
      // the same name as its token, never "???" — the row the encounter mirror writes carries the true name.
      const shown = props.shownNames && c.tokenId ? props.shownNames[c.tokenId] : undefined;
      if (shown !== undefined) masked.name = shown;
      else if (props.maskMonsterNames) masked.name = '???';
      if (shown !== undefined && !props.hideMonsterHp) return masked;
      if (props.hideMonsterHp) { masked.hp = null; masked.maxHp = null; }
      if (props.maskMonsterNames || props.hideMonsterHp) return masked;
    }
    return c;
  });
});

/** Whether the current user has an immediate action available. */
const canInterrupt = computed(() => {
  if (!encounter.value?.active) return false;
  if (encounter.value.interruptingCombatantId) return false; // Already interrupting
  // Find the user's combatant
  const myCombatant = encounter.value.combatants.find(c => c.ownerId === props.currentUserId && c.type === 'pc');
  if (!myCombatant) return false;
  // Can't interrupt on your own turn
  if (myCombatant.id === currentTurnId.value) return false;
  return !myCombatant.immediateUsedThisRound && !myCombatant.isDefeated;
});

/** The current user's combatant (for "Your Turn" detection). */
const myTurnCombatantId = computed(() => {
  const me = encounter.value?.combatants.find(c => c.ownerId === props.currentUserId);
  return me?.id ?? null;
});

/** 0.8.363 (tGwam74Z): a row this viewer runs — their own row, a token they own (a companion), a character of theirs. */
function ownsRow(c: { ownerId?: string | null; tokenId?: string | null; charId?: string | null }): boolean {
  if (!props.currentUserId) return false;
  if (c.ownerId && c.ownerId === props.currentUserId) return true;
  if (c.tokenId && (props.ownedTokenIds ?? []).includes(c.tokenId)) return true;
  return !!c.charId && (props.ownedCharIds ?? []).includes(c.charId);
}

const isMyTurn = computed(() => {
  if (currentTurnId.value === null) return false;
  if (currentTurnId.value === myTurnCombatantId.value) return true;
  const cur = encounter.value?.combatants.find(c => c.id === currentTurnId.value);
  return !props.isDm && !!cur && ownsRow(cur);
});

/** 0.8.363 (tGwam74Z — "that player doesn't have the ability to end the turn and pass to the next character (GM
 *  has to do it)"): the player whose creature is up ends the turn themself, with or without the DM's tab open. The
 *  advance is the DM's Next (useInitiative.endMyTurn → advanceTurnPatch); one DM tab then works the boundary. */
const canEndMyTurn = computed(() => !props.isDm && !props.engineDriven && !!encounter.value?.active && isMyTurn.value);
const endingTurn = ref(false);
async function onEndMyTurn(): Promise<void> {
  if (endingTurn.value) return;
  endingTurn.value = true;
  try {
    const out = await tracker.endMyTurn(c => ownsRow(c));
    if (out === 'not-yours') toast.info('Your turn had already ended — the order has moved on.');
    else if (out === 'failed') toast.error('Your turn could not be ended — check your connection and try again.');
  } finally {
    endingTurn.value = false;
  }
}
/** 0.8.363 (lane V1): a player's own delayed row steps back in / readied row acts — one write, no DM tab needed. */
const movingHeld = ref(false);
async function onMoveHeld(kind: 'return' | 'act', rowId: string): Promise<void> {
  if (movingHeld.value) return;
  movingHeld.value = true;
  try {
    const ok = await tracker.moveHeld(kind, rowId);
    if (!ok) toast.info(kind === 'return' ? 'Your delayed turn could not be taken now — the order has changed. Try again.' : 'Your readied action could not be taken now — the order has changed. Try again.');
  } finally {
    movingHeld.value = false;
  }
}
/** The DM's Next, pressed on the turn on screen: a press that lands after a player's End my turn does nothing. */
async function onNext(): Promise<void> {
  const out = await tracker.nextTurn({ expectSeq: (encounter.value as TableEncounterState | null)?.turnSeq ?? 0 });
  if (out === 'stale') toast.info('The turn had already moved on — Next did nothing. Press it again to advance.');
}

// Player self-roll: visible until their combatant exists in the tracker.
const canSelfRoll = computed(() =>
  !props.isDm && !!props.myToken && myTurnCombatantId.value === null && props.initiativeSent == null);
/** 0.8.363 (lane T1): the roll is in, the DM has not added it yet — said instead of offering the roll again. */
const selfRollPending = computed(() =>
  !props.isDm && !!props.myToken && myTurnCombatantId.value === null && props.initiativeSent != null);
function selfRoll(): void {
  const mod = props.myToken?.initiativeModifier ?? 0;
  const raw = Math.floor(Math.random() * 20) + 1;
  emit('self-roll', raw + mod, mod);
}

// ── Helpers ──────────────────────────────────────────────────

function hpPercent(c: ReadonlyCombatant): number {
  if (!c.hp || !c.maxHp) return 100;
  return Math.max(0, Math.min(100, (c.hp / c.maxHp) * 100));
}

function hpColor(c: ReadonlyCombatant): string {
  const p = hpPercent(c);
  if (p <= 25) return '#e05252';
  if (p <= 50) return '#d97706';
  return '#5bbd72';
}

// ── Actions ──────────────────────────────────────────────────

const editingId = ref<string | null>(null);
const editInitiative = ref(0);
const addConditionFor = ref<string | null>(null);

async function submitAdd() {
  if (!addForm.value.name.trim()) return;
  const isPartyChar = addForm.value.type === 'pc' && addForm.value.charId;
  const partyChar = isPartyChar
    ? props.partyChars?.find(c => c.charId === addForm.value.charId)
    : null;

  await tracker.addCombatant({
    name: partyChar ? partyChar.name : addForm.value.name.trim(),
    type: addForm.value.type,
    initiative: Number(addForm.value.initiative),
    initiativeModifier: Number(addForm.value.initiativeModifier),
    charId: partyChar ? partyChar.charId : null,
    tokenId: null,
    hp: addForm.value.hp === '' ? (partyChar?.liveState?.currentHp ?? null) : Number(addForm.value.hp),
    maxHp: addForm.value.maxHp === '' ? (partyChar?.liveState?.maxHp ?? null) : Number(addForm.value.maxHp),
    conditions: [],
    isDelayed: false,
    isReadied: false,
    isHidden: addForm.value.isHidden,
    isDefeated: false,
    immediateUsedThisRound: false,
    ownerId: partyChar ? '' : '', // DM-created; updated when linked to player
  });
  showAddModal.value = false;
  addForm.value = { name: '', type: 'npc', initiative: 0, initiativeModifier: 0, hp: '', maxHp: '', charId: '', isHidden: false };
}

function startEditInitiative(c: ReadonlyCombatant) {
  editingId.value = c.id;
  editInitiative.value = c.initiative;
}

async function saveInitiative(id: string) {
  await tracker.setInitiative(id, editInitiative.value);
  editingId.value = null;
}

async function adjustHp(c: ReadonlyCombatant, delta: number) {
  if (c.hp === null) return;
  emit('row-edit', rowBefore(c), `${c.name} HP ${delta > 0 ? '+' : ''}${delta}`);
  await applyHpDelta(c, delta);
}
/** Against the FRESH row (hpDeltaPatch): back above 0 = conscious again — the death-save track resets. 0.8.365: a
 *  character's row counts from the number it shows (its token's), not the row's own copy, which may lag behind. */
async function applyHpDelta(c: ReadonlyCombatant, delta: number): Promise<void> {
  const patch = c.tokenId && props.heroHp?.[c.tokenId] ? hpDeltaPatch(c, delta) : null;
  if (patch) await tracker.updateCombatant(c.id, patch);
  else await tracker.adjustCombatantHp(c.id, delta);
}

/** Every monster in the fight is down: say so beside End (the struck-through rows clear there). */
const enemiesAllDown = computed(() => allEnemiesDown(encounter.value as Parameters<typeof allEnemiesDown>[0], props.alliedTokenIds));

/** Death saving throw for a dying PC (4e: d20 on their turn; 9 or lower
 *  is a failure, three failures until rest = dead, natural 20 lets them
 *  spend a healing surge). The parent logs the outcome to the table. */
/** 0.8.349 (C-PERM): a player's own death-save failures. The encounter document is the DM's to write
 *  (firestore.rules), so a player's roll wrote nothing — a refused write — and the pips never moved; the count now
 *  lives on the player's screen and the roll goes to the table log as before. */
const localDeathFails = ref<Record<string, number>>({});
function liveFails(c: ReadonlyCombatant): number | null {
  const m = props.liveDeathFails;
  if (!m) return null;
  const v = (c.charId ? m[c.charId] : undefined) ?? (c.tokenId ? m[`tok:${c.tokenId}`] : undefined);
  return typeof v === 'number' ? v : null;
}
function failsToDie(c: ReadonlyCombatant): number {
  const m = props.deathSavesToDie;
  const v = m ? (c.charId ? m[c.charId] : undefined) ?? (c.tokenId ? m[`tok:${c.tokenId}`] : undefined) : undefined;
  return typeof v === 'number' && v > 3 ? v : 3;
}
function deathFails(c: ReadonlyCombatant): number {
  // 0.8.351 (V-PERM): the character's live doc is the count a reload keeps and both sides can see.
  const live = liveFails(c);
  if (live != null) return live;
  return Math.max(c.deathSaveFails ?? 0, localDeathFails.value[c.id] ?? 0);
}

async function rollDeathSave(c: ReadonlyCombatant): Promise<void> {
  if (!props.isDm && props.relayPlayerDeathSaves) {
    emit('player-death-save', { id: c.id, name: c.name, charId: c.charId ?? null, tokenId: c.tokenId ?? null });
    return;
  }
  const roll = Math.ceil(Math.random() * 20);
  let fails = deathFails(c);
  let outcome: string;
  // 0.8.351 (O-TRAITS, decision 14): the tracker does not know the row's surges — the 20 spends one if there is one.
  if (roll === 20) outcome = 'natural 20! Spend a healing surge if you have one — back in the fight (with none, nothing happens)';
  else if (roll >= 10) outcome = 'holds on';
  else {
    fails += 1;
    const toDie = failsToDie(c);
    outcome = fails >= toDie ? `${deathSaveOrdinal(toDie).toUpperCase()} FAILURE — dead` : `failure (${fails}/${toDie})`;
  }
  if (props.isDm) {
    await tracker.updateCombatant(c.id, { deathSaveFails: fails });
    emit('death-fails', { id: c.id, charId: c.charId ?? null, tokenId: c.tokenId ?? null }, fails);
  } else localDeathFails.value = { ...localDeathFails.value, [c.id]: fails };
  emit('death-save', c.name, roll, outcome);
}

// Click-to-type HP: the −/+ spinners are agony when a monster takes 17
// damage. Click the number, type the new value (or "-17"/"+5" for a
// delta), Enter commits — fast bulk entry down the initiative list.
const editingHpId = ref<string | null>(null);
const editingHpValue = ref('');
function startHpEdit(c: ReadonlyCombatant): void {
  if (!props.isDm || c.hp === null) return;
  editingHpId.value = c.id;
  editingHpValue.value = String(c.hp);
}
async function commitHpEdit(c: ReadonlyCombatant): Promise<void> {
  const raw = editingHpValue.value.trim();
  editingHpId.value = null;
  if (!raw || c.hp === null) return;
  if (/^[+-]/.test(raw)) {
    const delta = parseInt(raw, 10) || 0;
    if (delta !== 0) {
      emit('row-edit', rowBefore(c), `${c.name} HP ${delta > 0 ? '+' : ''}${delta}`);
      await applyHpDelta(c, delta);
    }
    return;
  }
  let hp = parseInt(raw, 10);
  if (Number.isNaN(hp)) return;
  if (Math.max(0, hp) !== c.hp) emit('row-edit', rowBefore(c), `${c.name} HP set to ${Math.max(0, hp)}`);
  hp = Math.max(0, hp);
  await tracker.updateCombatant(c.id, { hp, isDefeated: hp <= 0, ...(hp > 0 ? { deathSaveFails: 0 } : {}) });
}

/** Inline rename (similar monster names truncate in the panel —
 *  shorten them to tell rows apart). Tooltip always shows the full name. */
async function renameCombatant(c: ReadonlyCombatant): Promise<void> {
  const name = (await promptDialog({ title: 'Rename in the tracker', message: `A new name for ${c.name}.`, input: { initial: c.name }, confirmLabel: 'Rename' }))?.trim();
  if (!name || name === c.name) return;
  void tracker.updateCombatant(c.id, { name });
}

async function onReadyClick(c: ReadonlyCombatant): Promise<void> {
  if (c.isReadied) { void tracker.unreadyCombatant(c.id); return; }
  const trigger = await promptDialog({ title: `${c.name} readies an action`, message: 'What triggers it (optional).', input: { initial: c.readiedTrigger ?? '', placeholder: 'when the door opens' }, confirmLabel: 'Ready' });
  if (trigger === null) return; // cancelled
  void tracker.readyCombatant(c.id, trigger.trim() || undefined);
}

/** 0.8.363: a row's conditions from its token (the table's one list, with how long each lasts) — none for a row this
 *  screen masks; null when the host gives no token list (a delve) or the row has no token. */
function tokenRowConds(c: ReadonlyCombatant & { condsMasked?: boolean }) {
  if (c.condsMasked) return [];
  if (!props.tokenConditions || !c.tokenId) return null;
  return props.tokenConditions[c.tokenId] ?? [];
}
/** The row's own list (a delve's mirror, a row with no token, or an id toggled here before 0.8.363), less what the
 *  token's list already says. */
function ownRowConds(c: ReadonlyCombatant & { condsMasked?: boolean }): readonly string[] {
  if (c.condsMasked) return [];
  const fromToken = tokenRowConds(c);
  if (!fromToken) return c.conditions;
  const shown = new Set(fromToken.map(x => x.conditionId));
  return c.conditions.filter(x => !shown.has(x));
}
/** The picker's answer on a row: onto its token when it has one at a table, else into the row's own list (no clock). */
function onPickCondition(c: ReadonlyCombatant, picked: PickedCondition): void {
  addConditionFor.value = null;
  if (props.tokenConditions && c.tokenId) { emit('add-token-condition', c.tokenId, picked); return; }
  const id = isCustomConditionId(picked.conditionId) ? (picked.label ?? 'Effect') : picked.conditionId;
  if (!c.conditions.includes(id)) void toggleCondition(c, id);
}

async function toggleCondition(c: ReadonlyCombatant, condition: string) {
  emit('row-edit', rowBefore(c), `${c.name} ${condition} ${c.conditions.includes(condition) ? 'removed' : 'added'}`);
  const conditions = c.conditions.includes(condition)
    ? c.conditions.filter(x => x !== condition)
    : [...c.conditions, condition];
  await tracker.updateCombatant(c.id, { conditions });
}

function onInterrupt() {
  const me = encounter.value?.combatants.find(c => c.ownerId === props.currentUserId && c.type === 'pc');
  if (!me) return;
  if (props.isDm) {
    tracker.triggerInterrupt(me.id);
  } else {
    // The encounter doc is DM-writable only — a player's direct write has
    // been silently REJECTED by Firestore rules since this button shipped
    // (audit 2026-08-03). Route the request through the prompts channel;
    // the DM's client applies it.
    emit('request-interrupt', me.id, me.name);
  }
}

function onPartyCharSelect() {
  const pc = props.partyChars?.find(c => c.charId === addForm.value.charId);
  if (pc) {
    addForm.value.name = pc.name;
    addForm.value.type = 'pc';
    if (pc.liveState) {
      addForm.value.hp = pc.liveState.currentHp;
      addForm.value.maxHp = pc.liveState.maxHp;
    }
  }
}


/** The rows as listed: in order, or from the creature up now when the seat keeps the turn at the top (each keeps its place
 *  number in the order). */
const shownRows = computed(() => followTurnRows(visibleCombatants.value, currentTurnId.value, turnView.value === 'top'));
// The turn moves on (or the view changes, or the panel opens): the creature up now is brought into view.
watch(() => [currentTurnId.value, turnView.value], () => { void showCurrentRow(); });
onMounted(() => { void showCurrentRow(); });
</script>

<template>
  <div class="tracker">
    <!-- Header bar -->
    <div class="tracker-header">
      <div class="tracker-status">
        <template v-if="encounter?.active">
          <span v-if="encounter.surpriseRound" class="tracker-round tracker-round--surprise" title="Surprised combatants are skipped and grant combat advantage; everyone else gets one standard action">Surprise Round</span>
          <span v-else class="tracker-round">Round {{ encounter.round }}</span>
          <span class="tracker-count">{{ sortedCombatants.length }}</span>
          <span v-if="turnClock" class="tracker-clock" :class="{ 'tracker-clock--warn': turnClock.warning }" data-testid="turn-clock"
            :title="turnClock.expired ? 'This turn has run past the campaign Turn Timer. Nothing is ended for you at a by-hand table.' : 'Time left on this turn (the campaign Turn Timer)'">
            <UiGlyph name="timer" /> {{ turnClock.label }}
          </span>
        </template>
        <!-- 0.8.366 lane F2: a fight run by hand whose order is being rolled (it starts at Start / Roll Initiative). -->
        <span v-else-if="!engineDriven && (encounter?.combatants?.length ?? 0) > 0" class="tracker-inactive tracker-setting-up" data-testid="tracker-setting-up">{{ isDm ? 'A fight is starting: players roll initiative, then Start' : 'A fight is starting: roll your initiative' }}</span>
        <span v-else class="tracker-inactive">{{ engineDriven && inDelve ? 'Exploring' : 'No encounter' }}</span>
      </div>
      <label v-if="encounter?.active && visibleCombatants.length > 1" class="tracker-follow" title="How the list keeps the creature whose turn it is in view (remembered on this device)">
        <span class="tracker-follow-label">Turn</span>
        <select v-model="turnView" class="tracker-follow-select" data-testid="turn-view" aria-label="Keep the current turn in view">
          <option value="scroll">Scroll to it</option>
          <option value="top">At the top</option>
          <option value="off">Don't move</option>
        </select>
      </label>
      <div v-if="isDm" class="tracker-controls">
        <template v-if="!encounter?.active">
          <button class="tracker-btn tracker-btn--start" title="Begin round 1 with whoever is in the tracker — turn order locks and the top combatant is up" @click="tracker.startEncounter()">Start</button>
          <button class="tracker-btn tracker-btn--roll" title="Roll initiative for everyone in the tracker (players can also roll from their sheets)" @click="tracker.rollInitiative()">Roll Initiative</button>
        </template>
        <template v-else>
          <button class="tracker-btn tracker-btn--prev" @click="tracker.prevTurn()"><UiGlyph name="chevron-left" /></button>
          <button class="tracker-btn tracker-btn--next" @click="onNext">Next <UiGlyph name="play" /></button>
          <button class="tracker-btn tracker-btn--end" title="End the fight: the order is cleared (the next fight rolls its own); a dying hero keeps its row" data-testid="tracker-end" @click="tracker.endEncounter()">End</button>
        </template>
        <button class="tracker-btn tracker-btn--add" @click="showAddModal = true">+</button>
      </div>
    </div>

    <!-- Interrupt banner -->
    <div v-if="tracker.isInterrupting.value" class="interrupt-banner">
      <span><UiGlyph name="zap" /> {{ visibleCombatants.find(x => x.id === tracker.interruptingCombatant.value?.id)?.name ?? 'A creature' }} is resolving an interrupt</span>
      <button v-if="isDm" class="interrupt-resolve-btn" @click="tracker.resolveInterrupt()">Resume</button>
    </div>

    <!-- Every monster down: End clears the struck-through rows (4hrKEeXigA2eIxN6VKwe). -->
    <div v-if="isDm && enemiesAllDown" class="tracker-alldown">
      <span>Every monster is down.</span>
      <button class="tracker-btn tracker-btn--end" title="End the fight: the order is cleared, the next fight starts clean" @click="tracker.endEncounter()">End encounter</button>
    </div>

    <!-- Your Turn banner (player) -->
    <div v-if="!isDm && isMyTurn && encounter?.active" class="your-turn-banner">
      YOUR TURN
    </div>
    <button
      v-if="canEndMyTurn"
      type="button"
      class="end-my-turn-btn"
      data-testid="end-my-turn"
      :disabled="endingTurn"
      title="End your turn: the next creature in the order is up (the DM does not need to be here)"
      @click="onEndMyTurn"
    >End my turn <UiGlyph name="play" /></button>

    <!-- Player self-roll: one tap, lands in the DM's tracker -->
    <button
      v-if="canSelfRoll"
      class="self-roll-btn"
      :title="`Roll 1d20 ${(myToken?.initiativeModifier ?? 0) >= 0 ? '+' : ''}${myToken?.initiativeModifier ?? 0} and send it to the DM's tracker`"
      @click="selfRoll"
    ><UiGlyph name="zap" /> Roll initiative ({{ (myToken?.initiativeModifier ?? 0) >= 0 ? '+' : '' }}{{ myToken?.initiativeModifier ?? 0 }})</button>
    <p v-else-if="selfRollPending" class="self-roll-sent" data-testid="self-roll-sent" role="status">
      Initiative {{ initiativeSent }} sent — the DM's tracker adds it when the DM's table is open.
    </p>

    <!-- Interrupt button (player, not their turn) -->
    <button
      v-if="!isDm && canInterrupt && encounter?.active"
      class="interrupt-btn"
      @click="onInterrupt"
    ><UiGlyph name="zap" /> Interrupt!</button>

    <!-- 0.8.363 (ItSEXW7T — "I currently don't have a way to do that in the VTT"): every creature's name, from the table -->
    <div v-if="isDm && !engineDriven && secretNamed && Object.keys(secretNamed).length > 0" class="names-toggle" data-testid="names-toggle">
      <span class="names-toggle-label">Creature names to players:</span>
      <button class="combatant-act-btn" data-testid="names-show-all" @click="emit('set-all-names-shown', true)"><UiGlyph name="eye" /> Show all</button>
      <button class="combatant-act-btn" data-testid="names-hide-all" @click="emit('set-all-names-shown', false)"><UiGlyph name="eye-off" /> Hide all</button>
    </div>

    <!-- Group initiative toggle (DM) -->
    <div v-if="isDm && encounter?.active" class="group-toggle">
      <label class="group-toggle-label">
        <input
          type="checkbox"
          :checked="encounter?.groupInitiative"
          @change="tracker.toggleGroupInitiative(!encounter?.groupInitiative)"
        />
        Group initiative
      </label>
    </div>

    <!-- Empty state: the flow was invisible (a user's walkthrough — "I don't
         know how to do something pretty fundamental"). Spell it out. -->
    <div v-if="visibleCombatants.length === 0" class="tracker-empty">
      <template v-if="isDm">
        <p class="tracker-empty-line"><b>Getting a fight going:</b></p>
        <p class="tracker-empty-line">1 · At the table, <b>Start a fight</b> in the top bar does it in one press: the table runs the rules, or the monsters are rolled in for a fight by hand. (The Tokens panel's <b><UiGlyph name="zap" /> Roll all</b> and a monster's <b>Add to Initiative</b> button fill this tracker too.)</p>
        <p class="tracker-empty-line">2 · Players roll from their sheets, or use <b>+</b> to add anyone by hand.</p>
        <p class="tracker-empty-line">3 · <b>Start</b> locks the order and begins round 1.</p>
      </template>
      <template v-else-if="engineDriven && inDelve">No fight yet. Find the next room, the tracker fills the moment a room wakes.</template>
      <!-- 0.8.366 (lane U, item 9): a fight a campaign table runs has no rooms. -->
      <template v-else-if="engineDriven">No fight yet. The order fills when the DM starts the fight.</template>
      <template v-else>Waiting for DM...</template>
    </div>

    <!-- Combatant list -->
    <div v-else ref="listEl" class="tracker-list" data-testid="tracker-list">
      <div
        v-for="{ c, idx } in shownRows"
        :key="c.id"
        :data-row-id="c.id"
        class="combatant-row"
        :class="{
          'combatant-row--current': c.id === currentTurnId,
          'combatant-row--mine': c.ownerId === currentUserId,
          'combatant-row--pc': c.type === 'pc',
          'combatant-row--delayed': held(c),
          'combatant-row--readied': c.isReadied,
          'combatant-row--defeated': c.isDefeated,
          'combatant-row--interrupting': c.id === encounter?.interruptingCombatantId,
        }"
      >
        <!-- Turn indicator -->
        <div class="combatant-turn">
          <span v-if="c.id === currentTurnId" class="combatant-arrow"><UiGlyph name="play" /></span>
          <span v-else class="combatant-pos">{{ idx + 1 }}</span>
        </div>

        <!-- Initiative -->
        <div class="combatant-init" @click="isDm && editingId !== c.id && startEditInitiative(c)">
          <template v-if="editingId === c.id">
            <input
              v-model.number="editInitiative"
              type="number"
              class="init-input"
              @blur="saveInitiative(c.id)"
              @keydown.enter="saveInitiative(c.id)"
              @keydown.escape="editingId = null"
            />
          </template>
          <!-- Monster initiative counts are DM information (the maintainer) —
               players see the ORDER, not the numbers. PARTY-side combatants
               aren't secret though: a delve companion rides the tracker as
               type 'monster' (that's what puts it on the autopilot's side),
               so the old type-only test dashed out the ally standing next
               to you (nbqXMVGX). Allied-token test, NOT
               ownerId — in proving the host's client rolls the enemy
               groups in, so every monster combatant carries the host's
               uid and an ownership test would unmask them all. -->
          <span v-else class="init-val">{{ isDm || c.type === 'pc' || (c.tokenId && alliedTokenIds?.includes(c.tokenId)) ? c.initiative : '–' }}</span>
        </div>

        <!-- Name + badges -->
        <div class="combatant-info">
          <span
            class="combatant-name"
            :title="isDm ? `${c.name} — double-click to rename` : c.name"
            @dblclick="isDm && renameCombatant(c)"
          >{{ c.name }}</span>
          <!-- 0.8.363 (ItSEXW7T): the DM reads what the players are shown of an unnamed creature -->
          <span
            v-if="isDm && !engineDriven && c.tokenId && secretNamed?.[c.tokenId] === false && shownNames?.[c.tokenId]"
            class="combatant-shown-as"
            data-testid="shown-as"
            :title="`Players see this creature as ${shownNames[c.tokenId]}`"
          >as {{ shownNames[c.tokenId] }}</span>
          <!-- PC rows only: a proving host "owns" every monster it rolled in,
               which stamped YOU on the whole enemy roster. -->
          <span v-if="c.type === 'pc' && c.ownerId === currentUserId && !isDm" class="combatant-you">YOU</span>
          <!-- 1 max HP on a monster row = a 4e minion; the chip lets players
               read the fight at a glance (one hit drops it). -->
          <span v-if="c.type !== 'pc' && c.maxHp === 1" class="combatant-badge combatant-badge--minion">minion</span>
          <span v-if="held(c)" class="combatant-badge combatant-badge--delayed">Delayed</span>
          <span
            v-if="c.isReadied"
            class="combatant-badge combatant-badge--readied"
            :title="c.readiedTrigger || 'Readied action'"
          >Readied{{ c.readiedTrigger ? ': ' + c.readiedTrigger : '' }}</span>
          <span v-if="c.isDefeated" class="combatant-badge combatant-badge--defeated">Defeated</span>
          <!-- 0.8.363 (WnFIAblZ): the parts of this creature the DM has let the players know -->
          <span
            v-if="!isDm && c.tokenId && knownFacts?.[c.tokenId]?.length"
            class="combatant-known"
            data-testid="row-known"
            :title="knownFacts[c.tokenId].join(' · ')"
          >{{ knownFacts[c.tokenId].join(' · ') }}</span>
          <span v-if="c.surprised && encounter?.surpriseRound" class="combatant-badge combatant-badge--surprised" title="Skipped during the surprise round; grants combat advantage">Surprised</span>
        </div>

        <!-- HP (DM or own character) -->
        <div v-if="c.hp !== null && (isDm || c.ownerId === currentUserId)" class="combatant-hp">
          <div class="combatant-hp-bar">
            <div class="combatant-hp-fill" :style="{ width: hpPercent(c) + '%', background: hpColor(c) }" />
          </div>
          <input
            v-if="editingHpId === c.id"
            class="combatant-hp-input"
            :value="editingHpValue"
            @input="editingHpValue = ($event.target as HTMLInputElement).value"
            @keydown.enter="commitHpEdit(c)"
            @keydown.escape="editingHpId = null"
            @blur="commitHpEdit(c)"
            v-focus
          />
          <span
            v-else
            class="combatant-hp-text"
            :class="{ 'combatant-hp-text--editable': isDm }"
            :title="isDm ? 'Click to type a value ( or +5 / -17 for a delta)' : undefined"
            @click="startHpEdit(c)"
          >{{ c.hp }}/{{ c.maxHp }}</span>
          <template v-if="isDm">
            <button class="combatant-hp-btn" @click="adjustHp(c, -1)">−</button>
            <button class="combatant-hp-btn" @click="adjustHp(c, 1)">+</button>
          </template>
        </div>

        <!-- Death saves — dying PCs keep their turn to roll one.
             Three failures = dead; nat 20 = spend a surge. -->
        <div v-if="c.type === 'pc' && c.isDefeated" class="death-saves">
          <button
            v-if="!engineDriven && (isDm || c.ownerId === currentUserId)"
            class="death-save-btn"
            title="Roll a death saving throw (d20: 9 or lower = failure, 20 = spend a healing surge)"
            @click="rollDeathSave(c)"
          ><UiGlyph name="skull" /> Death Save</button>
          <span class="ds-pips" :title="`${deathFails(c)} of ${failsToDie(c)} failed death saves`">
            <UiGlyph v-for="i in failsToDie(c)" :key="i" :name="i <= deathFails(c) ? 'x' : 'circle'" />
          </span>
        </div>

        <!-- Conditions: the token's, with how long each lasts (0.8.363), then the row's own -->
        <div v-if="(tokenRowConds(c)?.length ?? 0) > 0 || ownRowConds(c).length > 0" class="combatant-conds" :data-row-conds="c.id">
          <span
            v-for="tc in tokenRowConds(c) ?? []"
            :key="'t-' + tc.conditionId"
            class="combatant-cond combatant-cond--token"
            :class="{ 'combatant-cond--dm': isDm }"
            :style="{ borderLeftColor: tc.color }"
            :title="(tc.words ? `${tc.title} (${tc.words})` : tc.title) + (isDm ? ' — tap to remove' : '')"
            :data-cond="tc.conditionId"
            @click="isDm && c.tokenId && emit('remove-token-condition', c.tokenId, tc.conditionId)"
          >{{ tc.title }}<span v-if="tc.words" class="combatant-cond-dur"> · {{ tc.words }}</span></span>
          <span
            v-for="cond in ownRowConds(c)"
            :key="cond"
            class="combatant-cond"
            @click="isDm && toggleCondition(c, cond)"
          >{{ conditionIdName(cond) }}</span>
        </div>

        <!-- Condition picker (DM inline) — the token panel's own picker (0.8.363: one list, one set of choices) -->
        <div v-if="isDm && addConditionFor === c.id" class="condition-picker">
          <ConditionPicker
            :creatures="[...(conditionCreatures ?? [])]"
            :current-turn-token-id="currentTurnTokenId ?? null"
            :active-ids="[...(tokenRowConds(c) ?? []).map(x => x.conditionId), ...c.conditions]"
            :target-label="c.name"
            @add="(p: PickedCondition) => onPickCondition(c, p)"
            @cancel="addConditionFor = null"
          />
        </div>

        <!-- DM actions -->
        <div v-if="isDm" class="combatant-actions">
          <button class="combatant-act-btn" @click="addConditionFor = addConditionFor === c.id ? null : c.id">+cond</button>
          <button
            v-if="!engineDriven && c.tokenId && secretNamed && c.tokenId in secretNamed"
            class="combatant-act-btn"
            :class="{ 'combatant-act-btn--active': secretNamed[c.tokenId] }"
            data-testid="row-name-toggle"
            :title="secretNamed[c.tokenId] ? 'The players know this creature\'s name — hide it' : 'The players do not know this creature\'s name — reveal it'"
            @click="emit('set-name-shown', c.tokenId, !secretNamed[c.tokenId])"
          ><UiGlyph :name="secretNamed[c.tokenId] ? 'eye' : 'eye-off'" /> Name</button>
          <!-- 0.8.365: a creature delays as its turn starts (Rules Compendium 241), so Delay is on the creature whose turn it is. -->
          <button
            v-if="held(c) || c.id === currentTurnId"
            class="combatant-act-btn"
            :class="{ 'combatant-act-btn--active': held(c) }"
            :title="held(c) ? 'Step back in: this creature goes next, after the creature whose turn it is' : 'Delay the turn of this creature'"
            @click="held(c) ? tracker.insertDelayed(c.id) : tracker.delayCombatant(c.id)"
          >{{ held(c) ? 'Undelay' : 'Delay' }}</button>
          <button
            class="combatant-act-btn"
            :class="{ 'combatant-act-btn--active': c.isReadied }"
            @click="onReadyClick(c)"
          >Ready</button>
          <button
            v-if="c.isReadied && encounter?.active"
            class="combatant-act-btn combatant-act-btn--trigger"
            title="Trigger fired: resolve the readied action and move this combatant to directly before the current actor (4e RAW)"
            @click="tracker.resolveReadied(c.id)"
          >Trigger!</button>
          <button
            class="combatant-act-btn"
            :class="{ 'combatant-act-btn--surprised': c.surprised }"
            title="Toggle surprised: skipped during the surprise round, grants combat advantage. Mark before rolling initiative."
            @click="tracker.toggleSurprised(c.id, !c.surprised)"
          >Surprised</button>
          <button
            v-if="!c.isDefeated"
            class="combatant-act-btn combatant-act-btn--remove"
            data-testid="row-defeat"
            :title="c.type === 'pc' ? 'Mark this hero as down (dying)' : 'Defeated: its token goes to 0 hit points and shows as down on the map for everyone; it is not rolled into a later fight'"
            @click="emit('defeat', defeatRow(c))"
          >Defeat</button>
          <button
            v-else-if="c.type !== 'pc'"
            class="combatant-act-btn"
            data-testid="row-undefeat"
            title="Not defeated after all: its token gets its hit points back"
            @click="emit('undefeat', defeatRow(c))"
          >Undo defeat</button>
          <button
            class="combatant-act-btn combatant-act-btn--remove"
            @click="tracker.removeCombatant(c.id)"
          >✕</button>
        </div>
        <!-- 0.8.363 (lane V1): the player's own delayed / readied row — step back in, or act on the trigger -->
        <div v-if="!isDm && !engineDriven && encounter?.active && c.id !== currentTurnId && ownsRow(c) && (held(c) || c.isReadied)" class="combatant-actions">
          <button
            v-if="held(c)"
            class="combatant-act-btn combatant-act-btn--active"
            data-testid="row-take-turn"
            title="Take your delayed turn: you go next, after the creature whose turn it is, and keep that place in the order"
            :disabled="movingHeld"
            @click="onMoveHeld('return', c.id)"
          >Take my turn</button>
          <button
            v-if="c.isReadied"
            class="combatant-act-btn combatant-act-btn--trigger"
            data-testid="row-act-now"
            title="Your trigger happened: take the readied action now; your place in the order moves to just before the creature whose turn it is"
            :disabled="movingHeld"
            @click="onMoveHeld('act', c.id)"
          >Act now</button>
        </div>
      </div>
    </div>

    <!-- Add combatant modal -->
    <Teleport to="body">
      <div v-if="showAddModal" class="modal-overlay" @click.self="showAddModal = false">
        <div class="modal">
          <div class="modal-header">
            <h3>Add Combatant</h3>
            <button class="modal-close" @click="showAddModal = false">×</button>
          </div>
          <div class="modal-body">
            <div v-if="partyChars && partyChars.length > 0" class="form-field">
              <label class="form-label">Add from party</label>
              <select v-model="addForm.charId" class="form-select" @change="onPartyCharSelect">
                <option value="">— custom NPC/monster —</option>
                <option v-for="pc in partyChars" :key="pc.charId" :value="pc.charId">
                  {{ pc.name }}{{ pc.className ? ' (' + pc.className + ')' : '' }}
                </option>
              </select>
            </div>

            <div class="form-field">
              <label class="form-label">Name *</label>
              <input v-model="addForm.name" class="form-input" />
            </div>

            <div class="form-row">
              <div class="form-field">
                <label class="form-label">Type</label>
                <select v-model="addForm.type" class="form-select">
                  <option value="pc">PC</option>
                  <option value="npc">NPC</option>
                  <option value="monster">Monster</option>
                </select>
              </div>
              <div class="form-field">
                <label class="form-label">Init Modifier</label>
                <input v-model.number="addForm.initiativeModifier" type="number" class="form-input" />
              </div>
            </div>

            <div class="form-row">
              <div class="form-field">
                <label class="form-label">Current HP</label>
                <input v-model.number="addForm.hp" type="number" min="0" class="form-input" placeholder="—" />
              </div>
              <div class="form-field">
                <label class="form-label">Max HP</label>
                <input v-model.number="addForm.maxHp" type="number" min="0" class="form-input" placeholder="—" />
              </div>
            </div>

            <label class="checkbox-label">
              <input type="checkbox" v-model="addForm.isHidden" />
              Hidden from players
            </label>
          </div>
          <div class="modal-footer">
            <button class="modal-btn modal-btn--cancel" @click="showAddModal = false">Cancel</button>
            <button class="modal-btn modal-btn--confirm" @click="submitAdd">Add</button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.tracker { display: flex; flex-direction: column; height: 100%; overflow: hidden; }

.tracker-header {
  display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 6px;
  padding: 8px 10px; border-bottom: 1px solid var(--border-color, #333); flex-shrink: 0;
}
.tracker-status { display: flex; align-items: center; gap: 6px; }
.tracker-round { font-size: var(--text-base); font-weight: 700; color: var(--text-primary, #e8e8e8); }
.tracker-count { font-size: var(--text-2xs); color: var(--text-muted, #888); background: var(--bg-hover, #2a2d35); padding: 1px 5px; border-radius: var(--border-radius-md); }
.tracker-inactive { font-size: var(--text-sm); color: var(--text-muted, #888); font-style: italic; }

.tracker-controls { display: flex; gap: 4px; flex-wrap: wrap; }
.tracker-btn {
  padding: 4px 10px; border-radius: var(--border-radius); font-size: var(--text-xs); font-weight: 600;
  cursor: pointer; border: 1px solid var(--border-color, #444);
  background: var(--bg-hover, #2a2d35); color: var(--text-secondary, #bbb);
}
.tracker-btn:hover { background: var(--bg-active, #333); color: var(--text-primary, #e8e8e8); }
.tracker-btn--start { color: var(--accent-green); border-color: rgba(91,189,114,0.35); }
.tracker-btn--roll { color: var(--accent, #7b5ea7); border-color: rgba(123,94,167,0.35); }
.tracker-btn--next { color: var(--accent, #7b5ea7); border-color: rgba(123,94,167,0.35); }
.tracker-btn--end { color: var(--accent-red); border-color: rgba(200,50,50,0.3); }
.tracker-btn--add { color: var(--accent-blue, #5b8dd9); border-color: rgba(91,141,217,0.3); min-width: 28px; }

/* Interrupt banner */
.interrupt-banner {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 10px; background: rgba(200,170,60,0.12); border-bottom: 1px solid rgba(200,170,60,0.3);
  font-size: var(--text-xs); font-weight: 600; color: #ca8;
}
.interrupt-resolve-btn {
  padding: 2px 10px; border-radius: var(--border-radius-sm); border: 1px solid rgba(200,170,60,0.4);
  background: none; color: #ca8; font-size: var(--text-2xs); cursor: pointer;
}
.interrupt-resolve-btn:hover { background: rgba(200,170,60,0.15); }

/* Every monster down */
.tracker-alldown {
  display: flex; align-items: center; justify-content: space-between; gap: 8px;
  padding: 6px 10px; background: rgba(224,82,82,0.08); border-bottom: 1px solid rgba(224,82,82,0.25);
  font-size: var(--text-xs); font-weight: 600; color: #e08a8a;
}

/* Your Turn banner */
.end-my-turn-btn {
  display: flex; align-items: center; justify-content: center; gap: 6px; width: 100%; min-height: 40px;
  padding: 8px 12px; border: none; border-bottom: 1px solid var(--border-color, #333);
  background: var(--accent, #7b5ea7); color: #fff; font-weight: 700; font-size: var(--text-sm); cursor: pointer;
}
.end-my-turn-btn:disabled { opacity: 0.6; cursor: progress; }
.end-my-turn-btn:focus-visible { outline: 2px solid var(--accent-gold, #c4a35a); outline-offset: -2px; }
.your-turn-banner {
  padding: 8px; text-align: center; font-weight: 800; font-size: var(--text-base);
  background: rgba(123,94,167,0.15); color: var(--accent, #7b5ea7);
  border-bottom: 2px solid var(--accent, #7b5ea7);
  animation: pulse-turn 1.5s ease-in-out infinite;
}
@keyframes pulse-turn {
  0%, 100% { opacity: 1; }
  50% { opacity: 0.7; }
}

/* Interrupt button */
.interrupt-btn {
  margin: 6px 10px; padding: 8px; border-radius: var(--border-radius); text-align: center;
  font-weight: 700; font-size: var(--text-sm); cursor: pointer;
  background: rgba(200,170,60,0.1); border: 1px solid rgba(200,170,60,0.4); color: #ca8;
  min-height: 44px; /* touch target */
}
.interrupt-btn:hover { background: rgba(200,170,60,0.2); }

.self-roll-btn {
  margin: 6px 10px; padding: 8px; border-radius: var(--border-radius); text-align: center;
  font-weight: 700; font-size: var(--text-sm); cursor: pointer;
  background: rgba(91,189,114,0.1); border: 1px solid rgba(91,189,114,0.4); color: var(--accent-green);
  min-height: 44px; /* touch target */
}
.self-roll-sent { margin: 6px 0 0; font-size: var(--text-xs); color: var(--text-secondary); }
.self-roll-btn:hover { background: rgba(91,189,114,0.2); }

/* Group initiative toggle */
.group-toggle {
  padding: 4px 10px; border-bottom: 1px solid var(--border-color, #333); flex-shrink: 0;
}
.group-toggle-label {
  font-size: var(--text-2xs); color: var(--text-muted, #888); display: flex; align-items: center; gap: 6px; cursor: pointer;
}
.group-toggle-label input { accent-color: var(--accent, #7b5ea7); }
/* 0.8.363: every creature's name to the players, and what an unnamed one reads as */
.names-toggle {
  display: flex; align-items: center; gap: 6px; flex-wrap: wrap; padding: 4px 10px;
  border-bottom: 1px solid var(--border-color, #333); flex-shrink: 0;
}
.names-toggle-label { font-size: var(--text-2xs); color: var(--text-muted, #888); }
.combatant-known { flex-basis: 100%; font-size: var(--text-2xs); color: var(--text-secondary, #aaa); line-height: 1.35; }
.combatant-shown-as { font-size: var(--text-2xs); color: var(--text-muted, #888); font-style: italic; white-space: nowrap; }

.tracker-empty { text-align: center; color: var(--text-muted, #888); font-size: var(--text-sm); padding: 20px 10px; }
.tracker-empty-line { margin: 0 0 6px; text-align: left; line-height: 1.45; }
.tracker-empty-line b { color: var(--text-secondary, #aaa); }

.tracker-list { overflow-y: auto; flex: 1; }
.tracker-follow { display: inline-flex; align-items: center; gap: 4px; font-size: var(--text-2xs); color: var(--text-muted, #888); }
.tracker-follow-select { font-size: var(--text-2xs); padding: 1px 4px; min-height: 24px; background: var(--bg-hover, #22252f); color: var(--text-primary, #e8e8e8); border: 1px solid var(--border-color, #3a3d47); border-radius: var(--border-radius-sm); }

.combatant-row {
  display: flex; align-items: center; gap: 6px; padding: 8px 10px;
  border-bottom: 1px solid var(--border-color, #2a2d35); flex-wrap: wrap;
  min-height: 44px; /* touch target */
}
.combatant-row:hover { background: var(--bg-hover, #22252f); }
.combatant-row--current { background: rgba(123,94,167,0.1); border-left: 3px solid var(--accent, #7b5ea7); }
.combatant-row--mine { border-right: 2px solid var(--accent, #7b5ea7); }
.combatant-row--delayed { opacity: 0.5; }
.combatant-row--defeated { opacity: 0.35; text-decoration: line-through; }
.combatant-row--interrupting { background: rgba(200,170,60,0.08); border-left: 3px solid #ca8; }

.combatant-turn { width: 18px; flex-shrink: 0; text-align: center; }
.combatant-arrow { color: var(--accent, #7b5ea7); font-size: var(--text-sm); }
.combatant-pos { font-size: var(--text-2xs); color: var(--text-muted, #888); }

/* As wide as the initiative input it holds while editing, number plus stepper column (styles/main.css). */
.combatant-init { width: calc(32px + var(--ns-width)); flex-shrink: 0; text-align: center; }
.init-val { font-size: var(--text-sm); font-weight: 700; color: var(--text-primary, #e8e8e8); cursor: pointer; }
.init-input {
  /* Room for the number and the stepper column (styles/main.css). */
  width: calc(32px + var(--ns-width)); padding: 2px; background: var(--bg-surface, #1a1d24); border: 1px solid var(--accent, #7b5ea7);
  border-radius: var(--border-radius-sm); color: var(--text-primary, #e8e8e8); font-size: var(--text-sm); font-weight: 700; text-align: center;
}

.combatant-info { flex: 1; min-width: 0; display: flex; align-items: center; gap: 4px; flex-wrap: wrap; }
.combatant-name { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary, #e8e8e8); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.combatant-you {
  font-size: var(--text-3xs); font-weight: 800; padding: 0 4px; border-radius: var(--border-radius-sm);
  background: var(--accent, #7b5ea7); color: #fff; text-transform: uppercase;
}
.combatant-badge { font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; padding: 0 4px; border-radius: var(--border-radius-sm); }
.combatant-badge--delayed { background: rgba(91,141,217,0.12); color: var(--accent-blue); }
.combatant-badge--readied { background: rgba(91,189,114,0.12); color: var(--accent-green); }
.combatant-badge--defeated { background: rgba(200,50,50,0.12); color: var(--accent-red); }
.combatant-badge--minion { background: rgba(150,150,150,0.12); color: #9aa0a6; }
.combatant-badge--surprised { background: rgba(217,119,6,0.12); color: var(--accent-amber); }
.tracker-round--surprise { color: var(--accent-amber); }
.tracker-clock { display: inline-flex; align-items: center; gap: 4px; font-size: var(--text-sm); color: var(--text-secondary); white-space: nowrap; }
.tracker-clock--warn { color: var(--accent-red); font-weight: 600; }
.combatant-act-btn--surprised { background: rgba(217,119,6,0.1); border-color: rgba(217,119,6,0.3); color: var(--accent-amber); }

.combatant-hp { display: flex; align-items: center; gap: 3px; min-width: 90px; flex-shrink: 0; }
.combatant-hp-bar { flex: 1; height: 5px; background: var(--bg-active, #333); border-radius: var(--border-radius-sm); overflow: hidden; min-width: 40px; }
.combatant-hp-fill { height: 100%; border-radius: var(--border-radius-sm); transition: width 0.2s; }
.combatant-hp-text { font-size: var(--text-2xs); color: var(--text-secondary, #bbb); white-space: nowrap; }
.combatant-hp-input {
  width: 52px;
  background: var(--bg-primary, #16181d);
  border: 1px solid var(--accent, #7b5ea7);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary, #e8e8e8);
  font-size: var(--text-xs);
  padding: 1px 4px;
}
.combatant-hp-text--editable { cursor: pointer; }
.combatant-hp-text--editable:hover { text-decoration: underline dotted; }
.combatant-act-btn--trigger {
  border-color: var(--accent-gold, #c9a227);
  color: var(--accent-gold, #c9a227);
  font-weight: 700;
}

.combatant-hp-btn {
  width: 20px; height: 20px; border-radius: 50%; font-size: var(--text-base); font-weight: 700;
  border: 1px solid var(--border-color, #444); background: var(--bg-surface, #1a1d24); color: var(--text-secondary, #bbb);
  cursor: pointer; display: flex; align-items: center; justify-content: center; flex-shrink: 0;
}
.combatant-hp-btn:hover { background: var(--bg-hover, #2a2d35); color: var(--text-primary, #e8e8e8); }

.combatant-conds { display: flex; flex-wrap: wrap; gap: 2px; width: 100%; padding-left: 56px; }
.death-saves { display: flex; align-items: center; gap: 6px; width: 100%; padding-left: 56px; }
.death-save-btn {
  font-size: var(--text-2xs); padding: 2px 8px; border-radius: var(--border-radius-sm); cursor: pointer;
  background: rgba(160, 40, 40, 0.25); color: #e8b0b0; border: 1px solid rgba(200, 80, 80, 0.5);
}
.death-save-btn:hover { background: rgba(160, 40, 40, 0.45); }
.ds-pips { font-size: var(--text-2xs); color: #cc6666; letter-spacing: 2px; }
.combatant-cond {
  font-size: var(--text-3xs); font-weight: 600; text-transform: uppercase; padding: 1px 4px; border-radius: var(--border-radius-sm);
  background: rgba(217,119,6,0.1); border: 1px solid rgba(217,119,6,0.25); color: var(--accent-amber);
  cursor: pointer;
}

/* 0.8.363: a token's condition reads like the token panel's — its name in its own case, its colour on the left edge,
   how long it lasts after it. */
.combatant-cond--token {
  text-transform: none; font-size: var(--text-2xs); font-weight: 600; cursor: default;
  background: rgba(255, 255, 255, 0.05); border: 1px solid rgba(255, 255, 255, 0.18); border-left-width: 3px;
  color: var(--text-primary, #e8e8e8); padding: 1px 5px;
}
.combatant-cond--dm { cursor: pointer; }
.combatant-cond--dm:hover { border-color: var(--accent-red, #e05252); }
.combatant-cond-dur { font-weight: 400; color: var(--text-secondary, #bbb); }

.condition-picker {
  width: 100%; padding: 6px 0 4px 56px;
}
@media (max-width: 767px) { .condition-picker { padding-left: 0; } }

/* min-width 0 + shrink so the row wraps inside narrow panels instead of
 * clipping off the right edge (the maintainer, 2026-08-12 — the Surprised
 * button pushed Defeat/✕ past the panel). */
.combatant-actions { display: flex; gap: 3px; flex-shrink: 1; min-width: 0; flex-wrap: wrap; }
.combatant-act-btn {
  font-size: var(--text-3xs); padding: 2px 6px; border-radius: var(--border-radius-sm); cursor: pointer;
  border: 1px solid var(--border-color, #444); background: var(--bg-hover, #2a2d35); color: var(--text-muted, #888);
}
.combatant-act-btn:hover { background: var(--bg-active, #333); color: var(--text-primary, #e8e8e8); }
.combatant-act-btn--active { background: rgba(91,141,217,0.1); border-color: rgba(91,141,217,0.3); color: var(--accent-blue); }
.combatant-act-btn--remove { color: var(--accent-red); border-color: rgba(200,50,50,0.3); }
.combatant-act-btn--remove:hover { background: rgba(200,50,50,0.1); }

/* Modal */
.modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.6); z-index: 2000; display: flex; align-items: center; justify-content: center; }
.modal { background: var(--bg-card, #1e2228); border: 1px solid var(--border-color, #333); border-radius: var(--border-radius-md); width: 380px; max-width: 95vw; }
.modal-header { display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; border-bottom: 1px solid var(--border-color, #333); }
.modal-header h3 { margin: 0; font-size: var(--text-lg); }
.modal-close { background: none; border: none; font-size: var(--text-lg2); color: var(--text-muted, #888); cursor: pointer; }
.modal-body { padding: 14px 16px; display: flex; flex-direction: column; gap: 10px; }
.modal-footer { display: flex; gap: 8px; justify-content: flex-end; padding: 10px 16px; border-top: 1px solid var(--border-color, #333); }
.modal-btn { padding: 6px 14px; border-radius: var(--border-radius); font-size: var(--text-base); font-weight: 600; cursor: pointer; border: 1px solid; }
.modal-btn--cancel { border-color: var(--border-color, #444); color: var(--text-secondary, #bbb); background: none; }
.modal-btn--confirm { border-color: var(--accent, #7b5ea7); color: #fff; background: var(--accent, #7b5ea7); }
.modal-btn--confirm:hover { background: var(--accent-light, #9e7fcb); }

.form-field { display: flex; flex-direction: column; gap: 3px; }
.form-row { display: flex; gap: 10px; }
.form-row .form-field { flex: 1; }
.form-label { font-size: var(--text-2xs); font-weight: 600; color: var(--text-muted, #888); text-transform: uppercase; letter-spacing: 0.04em; }
.form-input, .form-select {
  padding: 6px 10px; background: var(--bg-surface, #1a1d24); border: 1px solid var(--border-color, #444);
  border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8); font-size: var(--text-base); font-family: inherit; width: 100%; box-sizing: border-box;
}
.form-input:focus, .form-select:focus { border-color: var(--accent, #7b5ea7); }

.checkbox-label { display: flex; align-items: center; gap: 6px; font-size: var(--text-sm); color: var(--text-primary, #e8e8e8); cursor: pointer; }
.checkbox-label input { accent-color: var(--accent, #7b5ea7); }

/* Mobile */
@media (max-width: 767px) {
  .combatant-actions { width: 100%; padding-left: 56px; }
  .combatant-hp { min-width: 70px; }
}

/* ── Update 2 (D6): the turn tracker on the kit ──────────────────────────────────────────────────────────────────
   The by-hand fight's main panel wore its own look: purple from an older accent, 10-pixel buttons six to a row,
   names cut to "Matrix …" with room to spare. Tokens, the kit's sizes, the name in full, a finger's targets. */
.tracker-header { border-bottom-color: var(--border-primary); padding: var(--space-2) var(--space-3); }
.tracker-controls { gap: 6px; }
.tracker-btn {
  display: inline-flex; align-items: center; justify-content: center; gap: 6px;
  min-height: 32px; padding: 0 12px; border-radius: var(--border-radius);
  font-family: inherit; font-size: var(--text-sm); font-weight: 600;
  border: 1px solid var(--border-primary); background: var(--bg-surface); color: var(--text-primary);
  transition: background var(--motion-base), border-color var(--motion-base), transform var(--motion-fast) var(--ease-out);
}
.tracker-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.tracker-btn:active { transform: translateY(1px); }
.tracker-btn:focus-visible, .combatant-act-btn:focus-visible, .combatant-hp-btn:focus-visible { outline: none; box-shadow: var(--focus-ring); }
.tracker-btn--start, .tracker-btn--next { background: var(--accent-gold); border-color: var(--accent-gold); color: var(--accent-ink); }
.tracker-btn--start:hover, .tracker-btn--next:hover { background: var(--accent-gold); color: var(--accent-ink); filter: brightness(1.08); }
.tracker-btn--roll { color: var(--text-primary); border-color: var(--border-primary); }
.tracker-btn--end { background: none; color: var(--accent-red); border-color: color-mix(in srgb, var(--accent-red) 45%, transparent); }
.tracker-btn--end:hover { background: color-mix(in srgb, var(--accent-red) 12%, transparent); color: var(--accent-red); }
.tracker-btn--add, .tracker-btn--prev { color: var(--text-primary); border-color: var(--border-primary); min-width: 32px; padding: 0 8px; }
.tracker-round { font-size: var(--text-base); }
.tracker-count { font-size: var(--text-xs); background: var(--bg-active); border-radius: 999px; padding: 1px 8px; }
.combatant-row { border-bottom-color: var(--border-primary); padding: var(--space-2) var(--space-3); gap: var(--space-2); }
.combatant-row:hover { background: var(--bg-hover); }
.combatant-row--current { background: color-mix(in srgb, var(--accent-gold) 10%, transparent); border-left-color: var(--accent-gold); }
.combatant-row--mine { border-right-color: var(--accent-gold); }
.combatant-arrow { color: var(--accent-gold); display: inline-flex; }
.combatant-you { background: var(--accent-gold); color: var(--accent-ink); }
/* The name has the row's free width and wraps at its spaces; the hit points keep what they need. */
.combatant-info { flex: 1 1 96px; }
.combatant-hp { flex: 0 1 auto; min-width: 0; }
.combatant-hp-bar { min-width: 28px; }
.combatant-name { font-size: var(--text-sm); white-space: normal; overflow: visible; text-overflow: clip; overflow-wrap: break-word; line-height: 1.25; }
.combatant-hp-text { font-size: var(--text-xs); }
.combatant-hp-btn { width: 26px; height: 26px; border-color: var(--border-primary); background: var(--bg-surface); }
.combatant-actions { gap: 4px; }
.combatant-act-btn {
  min-height: 26px; padding: 0 8px; border-radius: var(--border-radius-sm);
  font-family: inherit; font-size: var(--text-xs);
  border: 1px solid var(--border-primary); background: var(--bg-surface); color: var(--text-secondary);
}
.combatant-act-btn:hover { background: var(--bg-hover); color: var(--text-primary); }
.combatant-act-btn--remove { color: var(--accent-red); border-color: color-mix(in srgb, var(--accent-red) 40%, transparent); }
@media (pointer: coarse) {
  .tracker-btn { min-height: 40px; }
  .combatant-act-btn { min-height: 36px; padding: 0 10px; }
  .combatant-hp-btn { width: 36px; height: 36px; }
}
@media (prefers-reduced-motion: reduce) { .tracker-btn { transition: none; } .tracker-btn:active { transform: none; } }
</style>
