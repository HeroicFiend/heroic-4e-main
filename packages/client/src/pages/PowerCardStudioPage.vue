<script setup lang="ts">
/**
 * Power Card Studio — find, create, and collect 4e power cards, then export
 * them as images or print the whole set.
 *
 *  • Create   — blank card, edit freely (homebrew)
 *  • Find     — search the official compendium, add finished cards
 *  • Import   — pull every power from your current character build
 *  • Collect  — cards live on a board (a "deck"), auto-saved to this browser
 *  • Export   — PNG per card, or print the whole deck as a card sheet
 */
import { normalizeBuild } from '../utils/normalizeBuild.js';
import { ref, computed, watch, onMounted, onUnmounted, nextTick } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import type { PowerCard, CardStyle } from '../components/powercards/types.js';
import { blankCard, cardFromEntry, newCardId } from '../components/powercards/types.js';
import { ghostCardsFor } from '../components/powercards/ghostCards.js';
import { loadCharacterTemplates } from '../data/characterTemplates.js';
import { siteContentNotice } from '../data/siteContent.js';
import PowerCardComp from '../components/powercards/PowerCard.vue';
import PowerCardEditor from '../components/powercards/PowerCardEditor.vue';
import { nodeToPngDataUrl, downloadDataUrl, safeFileName } from '../components/powercards/exportImage.js';
import { parseOmnichron, cardToOmnichronHtml } from '../components/powercards/omnichronFormat.js';
import { useBuilderV3Store } from '../stores/builder-v3.js';
import { useSheetData } from '../composables/useSheetData.js';
import { usePowerMath, formatWorkupLines } from '../composables/usePowerMath.js';
import { usePageStyle } from '../composables/usePageStyle.js';
import { useSheetPowerCards } from '../composables/useSheetPowerCards.js';
import { annotatePowerText, type PowerTextMathContext } from '@heroic4e/shared/rules/powerText.js';
import { useAuthStore } from '../stores/auth.js';
import { useBuilderHomebrew, ensureHomebrewPacksLoaded } from '../composables/useBuilderHomebrew.js';
import {
  listCharacters, listDecks, saveDeck as fbSaveDeck, deleteDeck as fbDeleteDeck,
  type FirestoreCharacter, type PowerCardDeck,
} from '../firebase.js';
import { confirmDialog, promptDialog } from '../composables/useConfirmDialog.js';
import SavedChip from '../components/common/SavedChip.vue';
import { copyText as copyToClipboard } from '../utils/clipboard.js';

const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';
const STORAGE_KEY = 'heroic4e_powercard_deck';
const auth = useAuthStore();
const route = useRoute();
const router = useRouter();

const cards = ref<PowerCard[]>([]);
const selectedId = ref<string | null>(null);
const globalStyle = ref<CardStyle>('classic');
// Hide "Increase … at 21st level" scaling text — handy for low-level
// one-shots (tracker NJVM3KZc7Kr4K37SxMZ1). Persists with the deck.
const hideHigherLevel = ref(false);
// Uniform print size: every card prints at 2.5x3.5in (standard playing
// card) in a 3x3 grid with cut guides, long cards scaled down to fit —
// print-and-slice physical decks (tracker BYmlNHBL).
// Local print preference, not deck data — persists in this browser only.
const uniformCardSize = ref(false);
// SB1 (Discord): the uniform sheet's cut layout — a gutter between cards (so a blade has room), crop
// marks in the gutters at each trim corner, and a bleed that runs the card's border past the trim line so a
// slightly-off cut never leaves a white edge. Local print preferences like `uniformCardSize`.
type PrintGutter = 'none' | 'eighth' | 'quarter';
const printGutter = ref<PrintGutter>('eighth');
const printCropMarks = ref(true);
const printBleed = ref(false);
// SB1: a second sheet of card BACKS, one per card in mirrored column order so a double-sided print
// lines each back up with its front; the back wears the card's usage colour, or the image you choose.
const printBacks = ref(false);
const printBackImage = ref<string | null>(null);
// 0.8.347 (Discord): the coloured name bars and usage badges print as they look on screen — the book look —
// without the browser's own "background graphics" box. Off = ink saver: black on white with a thin coloured rule.
const printColorHeaders = ref(true);
const printCols = computed(() => (printBleed.value ? 2 : 3));
const backRows = computed(() => {
  const out: PowerCard[][] = [];
  for (let i = 0; i < cards.value.length; i += printCols.value) out.push(cards.value.slice(i, i + printCols.value).reverse());
  return out;
});
// 0.8.337 (Discord — Safari on a Mac split cards across pages with Uniform card size on): WebKit does not
// honour `break-inside: avoid` on the children of a CSS grid, so the ninth card's row broke mid-card. The uniform
// sheet is laid out row by row — each row a block of its own that carries the rule — so every browser breaks between
// rows. The card's index in `cards` rides along for the measured scale-to-fit.
const frontRows = computed(() => {
  const out: Array<Array<{ card: PowerCard; index: number }>> = [];
  for (let i = 0; i < cards.value.length; i += printCols.value) out.push(cards.value.slice(i, i + printCols.value).map((card, j) => ({ card, index: i + j })));
  return out;
});
async function pickBackImage(ev: Event) {
  const file = (ev.target as HTMLInputElement).files?.[0];
  if (!file) return;
  if (file.size > 1_500_000) { await confirmDialog({ title: 'That image is too large', message: 'Pick one under 1.5 MB — it is stored in this browser with your board.', confirmLabel: 'Close', cancelLabel: '' }); return; }
  const url = await new Promise<string>((resolve, reject) => { const fr = new FileReader(); fr.onload = () => resolve(String(fr.result)); fr.onerror = () => reject(fr.error); fr.readAsDataURL(file); });
  printBackImage.value = url;
}
const PRINT_GUTTER_IN: Record<PrintGutter, number> = { none: 0, eighth: 0.125, quarter: 0.25 };
const PRINT_CARD_IN = { w: 2.5, h: 3.5 };
const PRINT_BLEED_IN = 0.0625;
const CSS_PX_PER_IN = 96;
const printBleedIn = computed(() => (uniformCardSize.value && printBleed.value ? PRINT_BLEED_IN : 0));
// Crop marks need a gutter to live in: with marks on, "none" prints as an eighth.
const printGutterIn = computed(() => (printCropMarks.value ? Math.max(PRINT_GUTTER_IN[printGutter.value], 0.125) : PRINT_GUTTER_IN[printGutter.value]));
const printSheetStyle = computed(() => ({
  '--print-gutter': `${printGutterIn.value}in`,
  '--print-bleed': `${printBleedIn.value}in`,
  '--print-cols': String(printCols.value),
}));
const exporting = ref(false);
// Whose cards the board holds — makes the per-character scoping (0.7.003)
// visible instead of implicit. 'Mixed' once imports from two sources land.
const boardCharName = ref<string | null>(null);
// Their level too — "Hide higher-level text" resolves scaling text to the
// tier the character has EARNED, not the level-1 text (a user's Magic
// Missile). Null (mixed/unknown board) falls back to strip-to-base.
const boardCharLevel = ref<number | null>(null);
const lastSavedAt = ref<number | null>(null);

const selectedCard = computed(() => cards.value.find(c => c.id === selectedId.value) || null);
const previewRef = ref<HTMLElement | null>(null);

// ── Persistence (this browser) ───────────────────────────────
function persist() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ style: globalStyle.value, hideHigherLevel: hideHigherLevel.value, uniformCardSize: uniformCardSize.value, printGutter: printGutter.value, printCropMarks: printCropMarks.value, printBleed: printBleed.value, printBacks: printBacks.value, printBackImage: printBackImage.value, printColorHeaders: printColorHeaders.value, cards: cards.value, boardCharName: boardCharName.value, boardCharLevel: boardCharLevel.value }));
    lastSavedAt.value = Date.now();
  } catch { /* quota / private mode — non-fatal */ }
}
watch([cards, globalStyle, hideHigherLevel, uniformCardSize, printGutter, printCropMarks, printBleed, printBacks, printBackImage, printColorHeaders, boardCharName, boardCharLevel], persist, { deep: true });

const { searchHomebrewByName } = useBuilderHomebrew();

/** Homebrew powers matching the current search — appended to both search
 *  branches so users can find their own creations (tracker 7B5PnJxB). */
function homebrewMatches(): Array<{ id: string; name: string; sub: string }> {
  const q = searchQuery.value.trim();
  if (q.length < 2) return [];
  return searchHomebrewByName(q, 'power').map(p => ({
    id: String(p.internalId ?? p.id),
    name: p.name,
    sub: [p.level != null ? `L${p.level}` : null, p.powerUsage, 'Homebrew'].filter(Boolean).join(' · '),
  }));
}

onMounted(() => {
  void ensureHomebrewPacksLoaded();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const data = JSON.parse(raw);
      if (Array.isArray(data.cards)) cards.value = dedupeBoard(data.cards);
      if (data.style === 'classic' || data.style === 'modern') globalStyle.value = data.style;
      if (typeof data.hideHigherLevel === 'boolean') hideHigherLevel.value = data.hideHigherLevel;
      if (typeof data.uniformCardSize === 'boolean') uniformCardSize.value = data.uniformCardSize;
      if (data.printGutter === 'none' || data.printGutter === 'eighth' || data.printGutter === 'quarter') printGutter.value = data.printGutter;
      if (typeof data.printCropMarks === 'boolean') printCropMarks.value = data.printCropMarks;
      if (typeof data.printBleed === 'boolean') printBleed.value = data.printBleed;
      if (typeof data.printBacks === 'boolean') printBacks.value = data.printBacks;
      if (typeof data.printColorHeaders === 'boolean') printColorHeaders.value = data.printColorHeaders;
      if (typeof data.printBackImage === 'string' && data.printBackImage.startsWith('data:image/')) printBackImage.value = data.printBackImage;
      if (typeof data.boardCharName === 'string') boardCharName.value = data.boardCharName;
      if (typeof data.boardCharLevel === 'number') boardCharLevel.value = data.boardCharLevel;
    }
  } catch { /* ignore */ }
  loadClasses();
  if (auth.isSignedIn) refreshDecks();

  // Deep link from the character sheet: /power-cards?importCurrent=1 pulls
  // the current character's powers straight onto the board — the CB-style
  // "print my cards" flow (a user couldn't find the studio from the
  // sheet). Query cleared BEFORE the async import: a remount with the
  // param still present would import every power twice.
  if (route.query.importCurrent) {
    const newQuery = { ...route.query };
    delete newQuery.importCurrent;
    void router.replace({ query: newQuery }).then(() => {
      if (hasCurrentCharacter.value) void importFromCurrent({ exclusive: true });
    });
  } else if (route.query.addPower) {
    // Deep link from a compendium power entry ("Make a card" — the
    // skeptic gauntlet found power pages were dead ends while the
    // reverse path existed). Same clear-before-async rule as above.
    const powerId = String(route.query.addPower);
    const newQuery = { ...route.query };
    delete newQuery.addPower;
    void router.replace({ query: newQuery }).then(() => {
      void hydrateAndAdd(powerId);
    });
  } else {
    // Self-heal: stale baked cards refresh from the active character.
    void refreshBoardFromCharacter();
  }
});

watch(() => auth.isSignedIn, (v) => { if (v) refreshDecks(); else decks.value = []; });

// ── Board actions ────────────────────────────────────────────
function addCard(card: PowerCard, opts?: { replaceByName?: boolean }) {
  // Character imports refresh in place instead of stacking (
  // bouncing between the builder and the studio duplicated the whole
  // power list up to 8×; re-import also carries fresh baked math).
  // Cards the user customized (or authored from blank) are never replaced.
  if (opts?.replaceByName && card.name) {
    const i = cards.value.findIndex(c =>
      c.name === card.name && !!c.sourceBook && !(c as any).custom);
    if (i >= 0) {
      card.id = cards.value[i].id;
      cards.value.splice(i, 1, card);
      selectedId.value = card.id;
      return;
    }
  }
  // Entry-derived card ids collide when the same power is added twice —
  // the v-for key doubled up and one removal deleted BOTH copies (gate
  // observation, 0.8.173). Every board card gets a unique id.
  if (cards.value.some(c => c.id === card.id)) {
    card.id = crypto.randomUUID();
  }
  cards.value.push(card);
  selectedId.value = card.id;
}

/** Same-name official duplicates keep only the newest copy — heals boards
 *  that stacked up before v0.6.136's replace-on-import, with zero user
 *  action (the maintainer: never ask users to rebuild their data). */
function dedupeBoard(list: PowerCard[]): PowerCard[] {
  const lastIdx = new Map<string, number>();
  list.forEach((c, i) => {
    if (c.sourceBook && !(c as any).custom && c.name) lastIdx.set(c.name, i);
  });
  return list.filter((c, i) =>
    !(c.sourceBook && !(c as any).custom && c.name) || lastIdx.get(c.name) === i);
}

/** Silently re-bake the board's official cards from the ACTIVE character —
 *  baked text freezes at import time, so cards imported before an engine
 *  fix keep stale numbers forever otherwise (a user's missing Energized
 *  +2). Refresh-only: never adds cards the user removed, never touches
 *  customized or authored cards. */
async function refreshBoardFromCharacter() {
  if (!hasCurrentCharacter.value || cards.value.length === 0) return;
  const groups = sheet.powersByUsage?.value || {};
  const byName = new Map<string, string>();
  for (const usage of Object.keys(groups)) {
    for (const p of (groups as any)[usage] || []) if (p.id && p.name) byName.set(p.name, p.id);
  }
  const stale = cards.value.filter(c => c.sourceBook && !(c as any).custom && byName.has(c.name));
  if (stale.length === 0) return;
  const keepSelection = selectedId.value;
  for (const c of stale) await hydrateAndAdd(byName.get(c.name)!, undefined, bakeNumbers.value, true);
  selectedId.value = keepSelection;
}
function createBlank() {
  addCard(blankCard());
}

// With a character's powers imported, the always-open editor at the
// bottom of the pane read as "create your own custom powers" — out of place
// for official cards. Cards that came from the books (they carry a
// sourceBook) start with the editor collapsed behind an explicit Customize
// action; blank cards you author here keep it open.
const editorOpenFor = ref<Set<string>>(new Set());
const editorOpen = computed(() => {
  const c = selectedCard.value;
  return !!c && (!c.sourceBook || editorOpenFor.value.has(c.id));
});
function openEditor() {
  const c = selectedCard.value;
  if (!c) return;
  editorOpenFor.value = new Set([...editorOpenFor.value, c.id]);
  // Customized official cards opt out of auto-refresh/replace forever —
  // the user's edits must never be clobbered by a re-import.
  (c as any).custom = true;
}
function selectCard(id: string) { selectedId.value = id; }
function deleteCard(id: string) {
  const i = cards.value.findIndex(c => c.id === id);
  if (i >= 0) cards.value.splice(i, 1);
  if (selectedId.value === id) selectedId.value = cards.value[Math.max(0, i - 1)]?.id ?? null;
}
function duplicateCard(id: string) {
  const c = cards.value.find(x => x.id === id);
  if (c) addCard({ ...JSON.parse(JSON.stringify(c)), id: newCardId(), name: `${c.name} (copy)` });
}
async function clearDeck() {
  if (cards.value.length && !(await confirmDialog({ title: 'Clear the board?', message: 'Removes every card. Your saved characters and decks are not affected.', confirmLabel: 'Clear' }))) return;
  cards.value = [];
  selectedId.value = null;
}

// ── Find: search + browse by class ───────────────────────────
const showSearch = ref(false);
const searchQuery = ref('');
const searchResults = ref<Array<{ id: string; name: string; sub: string }>>([]);
const searching = ref(false);
let searchTimer: ReturnType<typeof setTimeout>;

const classList = ref<string[]>([]);
const filterClass = ref('');           // '' = any class (name search)
const filterUsage = ref('');           // '' = any usage
const filterLevel = ref('');           // '' = any level (max level)
const USAGES = ['At-Will', 'Encounter', 'Daily', 'Utility'];

watch([searchQuery, filterClass, filterUsage, filterLevel], () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(runSearch, 300);
});

// SB1 (Discord): every power of a class, a race, a paragon path or a theme without a character on the
// board — the compendium files racial powers under "<Race> Racial" and path and theme powers under their own
// names, so the one class browse reaches them all. Racial powers carry no level (they are asked for unleveled).
const browseGroups = ref<Array<{ label: string; items: string[] }>>([]);
async function loadClasses() {
  if (classList.value.length) return;
  const names = async (path: string): Promise<string[]> => {
    try {
      const res = await fetch(`${BASE}${path}`);
      if (!res.ok) return [];
      const data = await res.json();
      return ((data.items || data) as Array<{ name?: string }>).map(c => c.name ?? '').filter(Boolean);
    } catch { return []; }
  };
  const [classes, races, paths, themes] = await Promise.all([
    names('/api/builder/classes'), names('/api/builder/races'), names('/api/builder/paragon-paths'), names('/api/builder/themes'),
  ]);
  const skip = new Set(['Any Class', 'Controller', 'Defender', 'Leader', 'Striker', 'Hybrid']);
  classList.value = classes.filter(n => !n.startsWith('Hybrid') && !skip.has(n)).sort();
  browseGroups.value = [
    { label: 'Classes', items: classList.value },
    { label: 'Races', items: [...new Set(races)].sort().map(r => `${r} Racial`) },
    { label: 'Paragon paths', items: [...new Set(paths)].sort() },
    { label: 'Themes', items: [...new Set(themes)].sort() },
  ].filter(g => g.items.length > 0);
}

async function runSearch() {
  searching.value = true;
  try {
    if (filterClass.value) {
      // Browse by class: pull that class's powers, optionally usage/level filtered.
      const params = new URLSearchParams({ className: filterClass.value, level: filterLevel.value || '30', limit: '200', excludeSubvariants: 'true' });
      if (/ Racial$/.test(filterClass.value)) params.set('includeUnleveled', 'true');
      if (filterUsage.value === 'Utility') params.set('powerType', 'Utility');
      else if (filterUsage.value) { params.set('powerUsage', filterUsage.value); params.set('powerType', 'Attack'); }
      const res = await fetch(`${BASE}/api/builder/powers?${params}`);
      if (res.ok) {
        const data = await res.json();
        let items = (data.items || data);
        const q = searchQuery.value.trim().toLowerCase();
        if (q) items = items.filter((p: any) => p.name.toLowerCase().includes(q));
        searchResults.value = [
          ...items.map((p: any) => ({ id: p.id, name: p.name, sub: [`L${p.level ?? '?'}`, p.powerUsage].filter(Boolean).join(' · ') })),
          ...homebrewMatches(),
        ];
      }
    } else {
      const q = searchQuery.value.trim();
      if (q.length < 2) { searchResults.value = []; return; }
      const res = await fetch(`${BASE}/api/search?q=${encodeURIComponent(q)}&mode=typeahead&category=power&limit=30`);
      if (res.ok) {
        const data = await res.json();
        searchResults.value = [
          ...(data.items || []).map((it: any) => {
            const e = it.entry || it;
            return { id: e.id, name: e.name, sub: [e.className, e.powerUsage].filter(Boolean).join(' · ') };
          }),
          ...homebrewMatches(),
        ];
      }
    }
  } catch { searchResults.value = []; }
  finally { searching.value = false; }
}

async function hydrateAndAdd(id: string, fallbackName?: string, bake = false, replace = false) {
  const opts = replace ? { replaceByName: true } : undefined;
  try {
    if (id.startsWith('homebrew:')) {
      const { getHomebrewEntryDetail } = await import('../utils/homebrewResolve.js');
      const data = await getHomebrewEntryDetail(id);
      const card = cardFromEntry(data.entry as any);
      if (bake) bakeComputed(card, data.entry as any);
      addCard(card, opts);
      return;
    }
    const res = await fetch(`${BASE}/api/entries/${encodeURIComponent(id)}`);
    if (res.ok) {
      const data = await res.json();
      const entry = data.entry || data;
      // Select-targeted keyword additions (Arcane Admixture) reach studio
      // cards too — the bake below folds keyword-scoped bonuses.
      const added = (store as any).powerKeywordAdditions?.[id] ?? [];
      if (added.length) {
        entry.keywords = [...(entry.keywords ?? []), ...added.filter((k: string) => !(entry.keywords ?? []).includes(k))];
      }
      const card = cardFromEntry(entry);
      if (bake) bakeComputed(card, entry);
      addCard(card, opts);
      return;
    }
  } catch { /* fall through */ }
  if (fallbackName) addCard({ ...blankCard(), name: fallbackName }, opts);
}
const addFromSearch = (id: string, name: string) => hydrateAndAdd(id, name);

const addingAll = ref(false);
async function addAllResults() {
  addingAll.value = true;
  try {
    for (const r of searchResults.value) await hydrateAndAdd(r.id, r.name);
  } finally { addingAll.value = false; }
}

// ── Import: current or saved character ───────────────────────
const store = useBuilderV3Store();
const sheet = useSheetData();
const characterName = computed(() => store.characterName || null);
const hasCurrentCharacter = computed(() => !!(store.className || store.raceName));

// A character becoming active while the studio is open (loaded via the
// import menu, or SPA-arrival from the builder) also refreshes the board.
// MUST sit below the `store` declaration: a watch source is evaluated at
// creation, and referencing `store` from above its const TDZ-crashed setup
// on every load from v0.6.137 until v0.6.153 (silently — Vue's error
// handler caught it, so the page rendered but this watcher never armed).
watch(hasCurrentCharacter, (now, was) => {
  if (now && !was) void refreshBoardFromCharacter();
});

const showCharMenu = ref(false);
const savedChars = ref<FirestoreCharacter[]>([]);
const loadingChars = ref(false);

async function openCharMenu() {
  showCharMenu.value = !showCharMenu.value;
  if (showCharMenu.value && auth.isSignedIn && auth.currentUser && savedChars.value.length === 0) {
    loadingChars.value = true;
    try { savedChars.value = await listCharacters(auth.currentUser.uid); }
    catch { savedChars.value = []; }
    finally { loadingChars.value = false; }
  }
}

async function importPowerIds(ids: string[], bake = false) {
  // Character imports replace same-name cards in place — re-importing
  // refreshes baked math instead of duplicating the board.
  for (const id of ids) await hydrateAndAdd(id, undefined, bake, true);
}

/** Bake the CURRENT character's actual numbers into a card — 3[W] +
 *  Strength modifier becomes 3d8 + 6 (printed cards beat a
 *  sheet at the table, but only with real numbers). Same workup the
 *  sheet's lightning-bolt toggle uses; fails closed to book text. */
const powerMath = usePowerMath();
// manualLoad: only the character-scoped line builders are needed here —
// skip the sheet pipeline's on-mount detail fetches.
const sheetCards = useSheetPowerCards({ manualLoad: true });
const bakeNumbers = ref(true);
function bakeComputed(card: PowerCard, entry: {
  id?: string; name?: string; keywords?: string[] | null;
  attackTypeDetail?: string | null; attackType?: string | null;
  fields?: Record<string, string> | null;
}) {
  try {
    const wu = powerMath.workupFor({
      id: entry.id ?? null,
      name: entry.name ?? null,
      keywords: entry.keywords ?? [],
      attackType: entry.attackTypeDetail ?? entry.fields?.['Attack Type'] ?? entry.attackType ?? null,
      fields: entry.fields ?? {},
      className: (entry as any).className ?? (entry as any).class_name ?? null,
      usage: (entry as any).powerUsage ?? (entry as any).power_usage ?? null,
    });
    const lines = formatWorkupLines(wu, entry.fields?.['Hit'] ?? null, null);
    if (lines.computedAttack) card.attack = lines.computedAttack;
    if (lines.computedHit) card.hit = lines.computedHit;
  } catch { /* book text stays */ }
  // The sheet cards' character-scoped riders (healing bonuses, temp-HP,
  // feat reminders, area-size math) reach studio cards too — before this,
  // the studio's own renderer silently dropped a whole layer the sheet
  // shows (the v0.6.183 healing sweep's named follow-up).
  try {
    const { lines: riders, rangeLine } = sheetCards.riderLinesForEntry(entry as never);
    if (rangeLine) card.attackType = rangeLine;
    if (riders.length) {
      const have = new Set((card.extraLines ?? []).map(l => l.key));
      // rider: true → renderers draw these below a divider, homebrew export
      // skips them (character math, not the power's rules).
      card.extraLines = [...(card.extraLines ?? []), ...riders.filter(l => !have.has(l.key)).map(l => ({ ...l, rider: true }))];
    }
  } catch { /* riders are additive — card stays book-accurate */ }
  // Inline math for the REST of the card text — the same annotator the
  // sheet runs ("10 + one-half your level" → "… (13)", "your Intelligence
  // modifier" → "… (+4)"). The workup above only covers attack/damage
  // lines; baked studio cards left every other phrase as book text
  // (Call Spirit Companion's thresholds, Sudden Call's Int mod).
  // Additive + fail-closed, same contract as annotatePowerText itself.
  try {
    const a = store.totalAbilities;
    const mod = (v: number) => Math.floor(((v ?? 10) - 10) / 2);
    const ctx: PowerTextMathContext = {
      level: store.level,
      abilityMods: {
        Str: mod(a.Str), Con: mod(a.Con), Dex: mod(a.Dex),
        Int: mod(a.Int), Wis: mod(a.Wis), Cha: mod(a.Cha),
      },
      surgeValue: store.surgeValue ?? null,
    };
    const annot = (s: string | undefined) => (s ? annotatePowerText(s, ctx) : s);
    card.requirement = annot(card.requirement);
    card.trigger = annot(card.trigger);
    card.target = annot(card.target);
    card.hit = annot(card.hit);
    card.miss = annot(card.miss);
    card.effect = annot(card.effect);
    card.sustain = annot(card.sustain);
    card.special = annot(card.special);
    card.extraLines = card.extraLines?.map(l => ({ ...l, text: annotatePowerText(l.text, ctx) }));
  } catch { /* book text stays */ }
}

/** Board provenance: exclusive/first import names the board after the
 *  character; a second source on a mixed board relabels it 'Mixed board'
 *  (and drops the level — no single tier applies to a mixed board). */
function stampBoardChar(name: string, own: boolean, level?: number | null) {
  if (own || !boardCharName.value || boardCharName.value === name) {
    boardCharName.value = name;
    boardCharLevel.value = level ?? null;
  } else {
    boardCharName.value = 'Mixed board';
    boardCharLevel.value = null;
  }
}

async function importFromCurrent(opts?: { exclusive?: boolean }) {
  showCharMenu.value = false;
  // The sheet's "Cards" deep link means THIS character's cards: clear the
  // official imports left by whichever character used the board last —
  // the shared board made every character show the first character's
  // cards ("my fighter and cleric have my wizard's cards").
  // Custom-authored and user-edited cards are the user's work, not an
  // import — they always stay. The character-menu import stays ADDITIVE
  // so mixed boards built on purpose keep working.
  if (opts?.exclusive) {
    cards.value = cards.value.filter(c => !c.sourceBook || (c as any).custom);
  }
  const wasEmpty = cards.value.length === 0;
  // The studio's manualLoad skips the sheet pipeline's on-mount fetches,
  // so load the detail maps explicitly: entry details feed the feat
  // reminders (Spirit of Vigor never reached studio cards),
  // power details discover companion sub-powers (Shrieking Wind Attack).
  try { await Promise.all([sheetCards.loadPowerDetails(), sheetCards.loadEntryDetails()]); }
  catch { /* riders and companions degrade gracefully — book cards still import */ }
  const groups = sheet.powersByUsage?.value || {};
  const ids: string[] = [];
  const seenIds = new Set<string>();
  const push = (id: string) => { if (!seenIds.has(id)) { seenIds.add(id); ids.push(id); } };
  for (const usage of Object.keys(groups)) {
    for (const p of (groups as any)[usage] || []) {
      if (!p.id) continue;
      push(p.id);
      // Follow-up powers a parent grants (Shrieking Wind Spirits → the
      // Shrieking Wind Attack the zone lets you use) slot in right after
      // their parent, same as the sheet.
      for (const c of sheetCards.companionsByParent.value.get(p.id) ?? []) if (c.id) push(c.id);
    }
  }
  await importPowerIds(ids, bakeNumbers.value);
  stampBoardChar(characterName.value || 'Current build', opts?.exclusive || wasEmpty, store.level);
  await addGhostCards((store as any).characterTemplate, store.level);
}

// 0.8.369: ghost powers are site content. Wait for it before adding the cards, so a print never lacks them;
// if this site does not have it, say so beside the board instead of adding nothing silently.
const ghostNote = ref('');
async function addGhostCards(template: { id: string; causeOfDeath?: string } | null | undefined, level: number) {
  ghostNote.value = '';
  if (template?.id !== 'ghost') return;
  const loaded = await loadCharacterTemplates();
  if (loaded.state !== 'ready') {
    ghostNote.value = siteContentNotice(loaded.state, 'Ghost power cards');
    return;
  }
  for (const c of ghostCardsFor(template, level, loaded.content)) {
    addCard(c, { replaceByName: true });
  }
}

const importingChar = ref(false);
async function importFromSaved(char: FirestoreCharacter) {
  // Baking needs the character's evaluated context (weapon, stats, feats),
  // so with the toggle on we LOAD the character into the builder first —
  // the site-wide "active character" move (the compendium lens does the
  // same) — then import from it. A user expected baking to work at
  // this stage, and they were right to.
  if (bakeNumbers.value && char.id !== store.charId) {
    const hasUnsaved = !store.charId && !!store.classInternalId;
    const proceed = !hasUnsaved
      || await confirmDialog({ title: 'Load this character into the builder?', message: 'Baking numbers loads the character, replacing the unsaved one in the builder. Cancel imports book text instead.', confirmLabel: 'Load & bake' });
    if (proceed) {
      importingChar.value = true; // menu stays open to show the loading hint
      try {
        const ok = await store.load(char.id);
        if (ok) { await importFromCurrent(); return; }
      } finally { importingChar.value = false; }
      // load failed — fall through to book-text import
    }
  } else if (bakeNumbers.value && char.id === store.charId) {
    await importFromCurrent();
    return;
  }
  showCharMenu.value = false;
  // Normalizer handles all payload generations (v1/v2 arrays, v3 maps).
  const wasEmpty = cards.value.length === 0;
  const ids = normalizeBuild(char.payload)?.powers.map(p => p.id) ?? [];
  await importPowerIds(ids);
  const payload = char.payload as { characterTemplate?: { id: string; causeOfDeath?: string }; level?: number } | undefined;
  stampBoardChar(char.name || 'Unnamed', wasEmpty, payload?.level ?? null);
  await addGhostCards(payload?.characterTemplate, payload?.level ?? 30);
}

// ── Export ───────────────────────────────────────────────────
async function downloadPng() {
  if (!previewRef.value || !selectedCard.value) return;
  exporting.value = true;
  try {
    const dataUrl = await nodeToPngDataUrl(previewRef.value.querySelector('.pc-classic, .pm') as HTMLElement || previewRef.value, 2);
    downloadDataUrl(dataUrl, `${safeFileName(selectedCard.value.name)}.png`);
  } catch (e) {
    await confirmDialog({ title: 'The card was not exported', message: 'It could not be made into an image. Print → Save as PDF still works.', confirmLabel: 'Close', cancelLabel: '' });
  } finally { exporting.value = false; }
}

// Per-card scale-to-fit for uniform print mode. Cards render at their
// native 340px width; the 2.5x3.5in slot is 240x336 css-px, so each card
// scales by min(240/w, 336/h) — measured, never guessed, because a wordy
// Daily silently clipped by overflow:hidden would be lost rules text.
// Transforms don't affect offsetWidth/Height, so re-measuring is safe.
const printScales = ref<number[]>([]);
// SB1: the sheet printed the slots at card size but the CARDS at their natural height — the scale
// was a reactive style binding measured on `beforeprint`, and the browser snapshots the page before Vue's
// next render, so a print started from the browser's own menu (or from a freshly restored board) went out
// unscaled. The scale is now written straight onto each card's element the moment it is measured — the
// reactive binding only repeats it — and measured against the slot the preferences describe (trim plus
// bleed), so the card fills its slot whatever the gutter or the bleed.
function measurePrintCards() {
  if (!uniformCardSize.value) { printScales.value = []; return; }
  const scalers = document.querySelectorAll<HTMLElement>('.print-card-scaler');
  const slotW = (PRINT_CARD_IN.w + 2 * printBleedIn.value) * CSS_PX_PER_IN;
  const slotH = (PRINT_CARD_IN.h + 2 * printBleedIn.value) * CSS_PX_PER_IN;
  const out: number[] = [];
  scalers.forEach(el => {
    // The card's own box, not the scaler's: a flex slot can stretch the wrapper past the card.
    const card = (el.firstElementChild as HTMLElement | null) ?? el;
    const w = card.offsetWidth || 340;
    const h = card.offsetHeight || 1;
    const s = Math.min(slotW / w, slotH / h, 1);
    out.push(s);
    el.style.transform = `scale(${s})`;
  });
  printScales.value = out;
}
watch([cards, globalStyle, hideHigherLevel, uniformCardSize, printBleed], () => {
  void nextTick().then(measurePrintCards);
}, { deep: true });
onMounted(() => {
  window.addEventListener('beforeprint', measurePrintCards);
  void nextTick().then(measurePrintCards);
});
onUnmounted(() => window.removeEventListener('beforeprint', measurePrintCards));
// 0.8.262: three rows of 3.5in cards with an eighth-inch gutter need 10.75in — a quarter-inch page margin
// left 10.5 and the ninth card fell to a second page. 0.8.317: the rule lives only while the studio is open; in the
// stylesheet it outlived the route and squeezed every later printout (the sheet, the MM3 block) to 0.1in.
usePageStyle(() => '@page { size: auto; margin: 0.1in; }', 'data-card-studio-page');

async function printSheet() {
  measurePrintCards();
  await nextTick();
  window.print();
}

// ── Import / export: omnichron (old power-card tool) format ───
const showImport = ref(false);
const importText = ref('');
const importError = ref('');

function doImport() {
  importError.value = '';
  const parsed = parseOmnichron(importText.value);
  if (parsed.length === 0) {
    importError.value = "Couldn't read that. Paste an omnichron power card — either its <data> block or the HTML the tool generates.";
    return;
  }
  for (const c of parsed) addCard(c);
  importText.value = '';
  showImport.value = false;
}

const copiedHtml = ref(false);
async function copyOmnichronHtml() {
  if (!selectedCard.value) return;
  const html = cardToOmnichronHtml(selectedCard.value);
  // 0.8.351: utils/clipboard (timeout + fallback; never an unhandled rejection). The prompt stays the failure UI.
  if (await copyToClipboard(html, { failure: null })) {
    copiedHtml.value = true;
    setTimeout(() => { copiedHtml.value = false; }, 1500);
  } else {
    // Clipboard blocked — surface the HTML so the user can copy manually.
    await promptDialog({ title: 'Copy this HTML', message: 'The clipboard is blocked here: select the text and copy it.', input: { initial: html }, confirmLabel: 'Done', cancelLabel: '' });
  }
}

// ── Save card to a homebrew pack ─────────────────────────────
// The bridge to characters: a saved card becomes a pack POWER entry, which
// the builder's power picker merges in (Homebrew toggle + Sources).
const showHbMenu = ref(false);
const hbPacks = ref<Array<{ id: string; name: string }>>([]);
const hbSaving = ref(false);
const hbSavedTo = ref<{ packId: string; packName: string } | null>(null);

async function toggleHbMenu() {
  showHbMenu.value = !showHbMenu.value;
  hbSavedTo.value = null;
  if (!showHbMenu.value || !auth.currentUser || hbPacks.value.length > 0) return;
  try {
    const { listMyPacks } = await import('../firebaseHomebrew.js');
    hbPacks.value = (await listMyPacks(auth.currentUser.uid)).map(p => ({ id: p.id, name: p.name }));
  } catch { hbPacks.value = []; }
}

async function saveCardToPack(packId: string | null, packName?: string) {
  if (!selectedCard.value || !auth.currentUser || hbSaving.value) return;
  hbSaving.value = true;
  try {
    const { saveHomebrewEntry, createHomebrewPack } = await import('../firebaseHomebrew.js');
    let targetId = packId;
    let targetName = packName ?? '';
    if (!targetId) {
      targetId = await createHomebrewPack(
        auth.currentUser.uid,
        auth.userProfile?.username ?? auth.userProfile?.displayName ?? 'me',
        { name: 'My Power Cards', description: 'Powers created in the Power Card Maker.', visibility: 'private', tags: ['power-cards'] },
      );
      targetName = 'My Power Cards';
      hbPacks.value.push({ id: targetId, name: targetName });
    }
    const { cardToHomebrewEntry } = await import('../components/powercards/types.js');
    await saveHomebrewEntry(targetId, null, cardToHomebrewEntry(selectedCard.value) as Parameters<typeof saveHomebrewEntry>[2]);
    // Refresh the homebrew singleton so the builder sees the power now.
    try {
      const { useBuilderHomebrew } = await import('../composables/useBuilderHomebrew.js');
      await useBuilderHomebrew().reloadPacks();
    } catch { /* picker refreshes on next reload */ }
    hbSavedTo.value = { packId: targetId, packName: targetName };
  } catch {
    await confirmDialog({ title: 'Not saved to homebrew', message: 'Something went wrong on the way. Please try again.', confirmLabel: 'Close', cancelLabel: '' });
  } finally {
    hbSaving.value = false;
  }
}

// ── Cloud decks (signed-in) ──────────────────────────────────
const showDeckMenu = ref(false);
const decks = ref<PowerCardDeck[]>([]);
const currentDeckId = ref<string | null>(null);
const currentDeckName = ref<string | null>(null);
const savingDeck = ref(false);

async function refreshDecks() {
  if (!auth.currentUser) return;
  // Don't swallow failures into "No saved decks yet" — a missing Firestore
  // index hid exactly that way for weeks (found 2026-08-03).
  try { decks.value = await listDecks(auth.currentUser.uid); }
  catch (e) { console.error('Failed to load decks:', e); decks.value = []; }
}

async function saveDeckAs(asNew: boolean) {
  if (!auth.isSignedIn || !auth.currentUser) return;
  const suggested = currentDeckName.value || `Deck (${cards.value.length} cards)`;
  const name = await promptDialog({ title: asNew ? 'Save as a new deck' : 'Save the deck', message: 'Its name.', input: { initial: asNew ? '' : suggested }, confirmLabel: 'Save' });
  if (name === null) return;
  const finalName = name.trim() || suggested;
  savingDeck.value = true;
  try {
    const id = await fbSaveDeck(auth.currentUser.uid, asNew ? null : currentDeckId.value, {
      name: finalName, style: globalStyle.value, hideHigherLevel: hideHigherLevel.value, cards: JSON.parse(JSON.stringify(cards.value)),
    });
    currentDeckId.value = id;
    currentDeckName.value = finalName;
    await refreshDecks();
  } catch { await confirmDialog({ title: 'The deck was not saved', message: 'Something went wrong on the way. Please try again.', confirmLabel: 'Close', cancelLabel: '' }); }
  finally { savingDeck.value = false; showDeckMenu.value = false; }
}

async function loadDeck(deck: PowerCardDeck) {
  showDeckMenu.value = false;
  if (cards.value.length && !(await confirmDialog({ title: `Load "${deck.name}"?`, message: 'This replaces the cards on your board.', confirmLabel: 'Load' }))) return;
  cards.value = dedupeBoard((deck.cards as PowerCard[]).map(c => ({ ...c })));
  if (deck.style === 'classic' || deck.style === 'modern') globalStyle.value = deck.style;
  hideHigherLevel.value = deck.hideHigherLevel ?? false;
  currentDeckId.value = deck.id;
  currentDeckName.value = deck.name;
  boardCharName.value = null;
  boardCharLevel.value = null;
  selectedId.value = cards.value[0]?.id ?? null;
  // Saved decks freeze baked math at save time — same self-heal as the
  // board: refresh official cards from the active character (refresh-only,
  // customized cards exempt). Re-saving the deck persists the fresh math.
  void refreshBoardFromCharacter();
}

async function removeDeck(deck: PowerCardDeck) {
  if (!(await confirmDialog({ title: `Delete deck "${deck.name}"?`, message: 'This can\'t be undone.', confirmLabel: 'Delete' }))) return;
  try {
    await fbDeleteDeck(deck.id);
    if (currentDeckId.value === deck.id) { currentDeckId.value = null; currentDeckName.value = null; }
    await refreshDecks();
  } catch { await confirmDialog({ title: 'The deck was not deleted', message: 'Something went wrong on the way. Please try again.', confirmLabel: 'Close', cancelLabel: '' }); }
}
</script>

<template>
  <div class="studio">
    <div class="studio-header">
    <!-- Toolbar -->
    <div class="studio-toolbar">
      <div class="tb-title">Power Card Studio</div>
      <button
        v-if="boardCharName && cards.length"
        class="tb-board-char"
        title="Whose cards this board holds — click to import from another character"
        @click="openCharMenu"
      >Cards: {{ boardCharName }}</button>
      <SavedChip :saved-at="lastSavedAt" />
      <span v-if="ghostNote" class="tb-ghost-note" data-testid="ghost-notice">{{ ghostNote }}</span>
      <div class="tb-actions">
        <button class="tb-btn tb-primary" @click="createBlank">+ Create card</button>
        <button class="tb-btn" @click="showSearch = !showSearch" :class="{ active: showSearch }">Find powers</button>
        <button class="tb-btn" @click="showImport = true" title="Paste a power card from the old omnichron tool">Paste import</button>

        <!-- Import from character (current build or a saved character) -->
        <div class="tb-menu">
          <button class="tb-btn" @click="openCharMenu" :class="{ active: showCharMenu }">Import from character ▾</button>
          <div v-if="showCharMenu" class="tb-dropdown" @click.stop>
            <label class="tb-dd-bake" title="Replace attack and damage lines with the character's actual math — 3[W] + Strength modifier becomes 3d8 + 6. Importing a saved character loads it into the builder first so its weapon and stats are known.">
              <input type="checkbox" v-model="bakeNumbers" />
              <span>Bake in the character's numbers</span>
            </label>
            <div v-if="importingChar" class="tb-dd-hint">Loading character…</div>
            <button v-if="hasCurrentCharacter" class="tb-dd-item" @click="importFromCurrent()">
              Current build <span class="tb-dd-sub">{{ characterName || 'unsaved' }}</span>
            </button>
            <div v-if="!auth.isSignedIn" class="tb-dd-hint">Sign in to import from your saved characters.</div>
            <template v-else>
              <div v-if="loadingChars" class="tb-dd-hint"><UiLoading /></div>
              <div v-else-if="savedChars.length === 0 && !hasCurrentCharacter" class="tb-dd-hint">No saved characters yet.</div>
              <button v-for="ch in savedChars" :key="ch.id" class="tb-dd-item" @click="importFromSaved(ch)">
                {{ ch.name || 'Unnamed' }} <span class="tb-dd-sub">{{ [ch.raceName, ch.className, 'Lv' + ch.level].filter(Boolean).join(' ') }}</span>
              </button>
            </template>
          </div>
        </div>

        <!-- Decks -->
        <div class="tb-menu">
          <button class="tb-btn" @click="showDeckMenu = !showDeckMenu" :class="{ active: showDeckMenu }">
            {{ currentDeckName ? currentDeckName : 'Decks' }} ▾
          </button>
          <div v-if="showDeckMenu" class="tb-dropdown" @click.stop>
            <template v-if="auth.isSignedIn">
              <button class="tb-dd-item" @click="saveDeckAs(false)" :disabled="savingDeck || cards.length === 0">
                {{ currentDeckId ? 'Save changes' : 'Save deck…' }}
              </button>
              <button v-if="currentDeckId" class="tb-dd-item" @click="saveDeckAs(true)" :disabled="cards.length === 0">Save as new…</button>
              <div class="tb-dd-divider" />
              <div class="tb-dd-title">Your decks</div>
              <div v-if="decks.length === 0" class="tb-dd-hint">No saved decks yet.</div>
              <div v-for="d in decks" :key="d.id" class="tb-dd-deck">
                <button class="tb-dd-item tb-dd-grow" @click="loadDeck(d)">{{ d.name }}</button>
                <button class="tb-dd-del" title="Delete" @click.stop="removeDeck(d)">✕</button>
              </div>
            </template>
            <div v-else class="tb-dd-hint">Sign in to save named decks to your account. Your current board is saved in this browser.</div>
          </div>
        </div>

        <span class="tb-sep" />
        <div class="tb-style">
          <button class="tb-toggle" :class="{ on: globalStyle === 'classic' }" @click="globalStyle = 'classic'">Classic</button>
          <button class="tb-toggle" :class="{ on: globalStyle === 'modern' }" @click="globalStyle = 'modern'">Modern</button>
        </div>
        <span class="tb-sep" />
        <button
          class="tb-toggle tb-toggle--wide"
          :class="{ on: hideHigherLevel }"
          title="Hide 'Increase … at 21st level' scaling text — useful for low-level one-shots"
          @click="hideHigherLevel = !hideHigherLevel"
        >{{ hideHigherLevel ? '✓ ' : '' }}Hide higher-level text</button>
        <button
          class="tb-toggle tb-toggle--wide"
          :class="{ on: uniformCardSize }"
          title="Print every card at standard playing-card size (2.5×3.5in) in a 3×3 grid with cut guides — long cards shrink to fit"
          @click="uniformCardSize = !uniformCardSize"
        >{{ uniformCardSize ? '✓ ' : '' }}Uniform card size</button>
        <button
          class="tb-toggle tb-toggle--wide"
          :class="{ on: printColorHeaders }"
          title="Print the coloured name bars and usage badges as they look on screen — the book look — without ticking the browser's own 'background graphics' box. Off saves ink: black on white with a thin coloured rule."
          @click="printColorHeaders = !printColorHeaders"
        >{{ printColorHeaders ? '✓ ' : '' }}Colour headers in print</button>
        <template v-if="uniformCardSize">
          <label class="tb-print-opt" title="Space between cards on the sheet — room for the blade">
            Gap
            <select v-model="printGutter" class="tb-print-select">
              <option value="none">none</option>
              <option value="eighth">⅛ in</option>
              <option value="quarter">¼ in</option>
            </select>
          </label>
          <label class="tb-print-opt" title="Short ticks at every corner, in the gap, on the trim lines">
            <input v-model="printCropMarks" type="checkbox"> Crop marks
          </label>
          <label class="tb-print-opt" title="Run the card's border 1/16 in past the trim line so an off cut never leaves a white edge">
            <input v-model="printBleed" type="checkbox"> Bleed
          </label>
          <label class="tb-print-opt" title="A second sheet of card backs in mirrored order — print double-sided, flip on the long edge">
            <input v-model="printBacks" type="checkbox"> Card backs
          </label>
          <label v-if="printBacks" class="tb-print-opt" title="An image for the backs (under 1.5 MB; kept in this browser). Without one the back wears the card's usage colour.">
            <input type="file" accept="image/*" class="tb-print-file" @change="pickBackImage"> {{ printBackImage ? 'image set' : 'back image…' }}
            <button v-if="printBackImage" class="tb-link" type="button" @click.prevent="printBackImage = null">clear</button>
          </label>
        </template>
        <span class="tb-sep" />
        <button class="tb-btn" @click="printSheet" :disabled="cards.length === 0">Print sheet</button>
        <button class="tb-btn tb-danger" @click="clearDeck" :disabled="cards.length === 0">Clear</button>
      </div>
    </div>
    <div v-if="showCharMenu || showDeckMenu" class="menu-backdrop" @click="showCharMenu = false; showDeckMenu = false" />

    <!-- Compendium search / browse panel -->
    <div v-if="showSearch" class="search-panel">
      <input
        v-model="searchQuery"
        type="text"
        class="search-input"
        :placeholder="filterClass ? `Filter ${filterClass} powers by name…` : 'Search official powers (e.g. Twin Strike, Magic Missile)…'"
        autofocus
      />
      <div class="search-filters">
        <select v-model="filterClass" class="sf-select" aria-label="Class, race, paragon path or theme">
          <option value="">Any class</option>
          <optgroup v-for="g in browseGroups" :key="g.label" :label="g.label">
            <option v-for="c in g.items" :key="c" :value="c">{{ c }}</option>
          </optgroup>
        </select>
        <select v-model="filterUsage" class="sf-select" :disabled="!filterClass" aria-label="Usage">
          <option value="">Any usage</option>
          <option v-for="u in USAGES" :key="u" :value="u">{{ u }}</option>
        </select>
        <input v-model="filterLevel" class="sf-level" :disabled="!filterClass" type="number" min="1" max="30" placeholder="Max lvl" aria-label="Max level" />
        <button
          v-if="searchResults.length > 1"
          class="sf-addall"
          @click="addAllResults"
          :disabled="addingAll"
        >{{ addingAll ? 'Adding…' : `Add all (${searchResults.length})` }}</button>
      </div>
      <div class="search-results" v-if="filterClass || searchQuery.trim().length >= 2">
        <div v-if="searching" class="search-hint">Searching…</div>
        <div v-else-if="searchResults.length === 0" class="search-hint">No powers found.</div>
        <button
          v-for="r in searchResults"
          :key="r.id"
          class="search-result"
          @click="addFromSearch(r.id, r.name)"
        >
          <span class="sr-name">{{ r.name }}</span>
          <span class="sr-sub">{{ r.sub }}</span>
          <span class="sr-add">+ Add</span>
        </button>
      </div>
    </div>
    <div v-if="showSearch" class="search-scrim" @click="showSearch = false" />
    </div>

    <div class="studio-main">
      <!-- Board -->
      <div class="board-pane">
        <div v-if="cards.length === 0" class="board-empty">
          <p class="be-title">Your board is empty</p>
          <p class="be-hint">Create a card, search the official compendium, or import your character's powers to get started.</p>
          <div class="be-actions">
            <button class="tb-btn tb-primary" @click="createBlank">+ Create a card</button>
            <button class="tb-btn" @click="showSearch = true">Search official powers</button>
          </div>
        </div>
        <div v-else class="board-grid">
          <div
            v-for="card in cards"
            :key="card.id"
            class="board-card"
            :class="{ selected: card.id === selectedId }"
            @click="selectCard(card.id)"
          >
            <PowerCardComp :card="card" :style="globalStyle" :hide-higher-level="hideHigherLevel" :char-level="boardCharLevel" />
            <div class="card-actions" @click.stop>
              <button class="ca-btn" title="Duplicate" @click="duplicateCard(card.id)">⧉</button>
              <button class="ca-btn ca-del" title="Remove" @click="deleteCard(card.id)">✕</button>
            </div>
          </div>
        </div>
      </div>

      <!-- Editor + preview -->
      <div class="side-pane" v-if="selectedCard">
        <div class="side-preview" ref="previewRef">
          <PowerCardComp :card="selectedCard" :style="globalStyle" :hide-higher-level="hideHigherLevel" :char-level="boardCharLevel" />
        </div>
        <div class="side-export">
          <button class="tb-btn tb-primary" @click="downloadPng" :disabled="exporting">
            {{ exporting ? 'Exporting…' : 'Download PNG' }}
          </button>
          <button class="tb-btn" @click="copyOmnichronHtml" title="Copy this card as HTML in the classic power-card format">
            {{ copiedHtml ? 'Copied!' : 'Copy HTML' }}
          </button>
          <button
            v-if="auth.isSignedIn"
            class="tb-btn"
            @click="toggleHbMenu"
            title="Save this card as a homebrew power — usable in the character builder via your pack"
          ><UiGlyph name="hammer" /> Save to Homebrew</button>
        </div>
        <div v-if="showHbMenu" class="hb-save-menu">
          <div v-if="hbSavedTo" class="hb-saved-note">
            ✓ Saved! It's a power in
            <router-link :to="`/homebrew/${hbSavedTo.packId}`">{{ hbSavedTo.packName }}</router-link>
            — with the Homebrew toggle on, the builder's power picker offers it.
          </div>
          <template v-else>
            <div class="hb-save-label">Save "{{ selectedCard.name || 'this card' }}" into:</div>
            <button
              v-for="p in hbPacks" :key="p.id"
              class="hb-pack-btn" :disabled="hbSaving"
              @click="saveCardToPack(p.id, p.name)"
            >{{ p.name }}</button>
            <button class="hb-pack-btn hb-pack-btn--new" :disabled="hbSaving" @click="saveCardToPack(null)">
              ＋ New pack "My Power Cards"
            </button>
            <div v-if="hbSaving" class="hb-save-label">Saving…</div>
          </template>
        </div>
        <div v-if="editorOpen" class="side-editor">
          <PowerCardEditor :card="selectedCard" />
        </div>
        <button
          v-else
          class="tb-btn side-customize"
          title="Edit this card's text — changes only affect your copy, never the compendium"
          @click="openEditor"
        ><UiGlyph name="pencil" /> Customize this card</button>
      </div>
      <div class="side-pane side-pane--empty" v-else>
        <p>Select a card to edit it, or create one to begin.</p>
      </div>
    </div>

    <!-- Import modal (paste from the old omnichron tool) -->
    <div v-if="showImport" class="import-overlay" @click.self="showImport = false">
      <div class="import-modal">
        <div class="import-head">
          <h3>Paste a power card</h3>
          <button class="import-close" @click="showImport = false" aria-label="Close">&times;</button>
        </div>
        <p class="import-hint">
          Paste a card from the classic omnichron Power Card Creator — either its
          <code>&lt;data&gt;</code> block or the HTML it generates. It becomes an editable card here.
        </p>
        <textarea
          v-model="importText"
          class="import-textarea"
          rows="8"
          placeholder="<data> … </data>   or   <div style=&quot;font-family:arial…&quot;> … </div>"
        />
        <div v-if="importError" class="import-error">{{ importError }}</div>
        <div class="import-actions">
          <button class="tb-btn" @click="showImport = false">Cancel</button>
          <button class="tb-btn tb-primary" @click="doImport" :disabled="!importText.trim()">Add card</button>
        </div>
      </div>
    </div>

    <!-- Print-only card sheet (all cards). Rendered off-screen (not
         display:none) so uniform mode can MEASURE each card's natural
         size for scale-to-fit. -->
    <div
      class="print-sheet"
      :class="{ 'print-sheet--uniform': uniformCardSize, 'print-sheet--marks': uniformCardSize && printCropMarks, 'print-sheet--bleed': uniformCardSize && printBleed, 'print-sheet--color': printColorHeaders, 'print-sheet--ink': !printColorHeaders }"
      :style="printSheetStyle"
    >
      <!-- slot = the bleed box (trim + bleed each side); the frame carries the crop marks at the trim corners,
           the clip hides what runs past the bleed box; the scaler holds the measured scale-to-fit. -->
      <template v-if="uniformCardSize">
        <!-- 0.8.337: one block per row so Safari breaks between rows, never through a card. -->
        <div v-for="(row, ri) in frontRows" :key="'print-row-' + ri" class="print-row">
          <div v-for="{ card, index } in row" :key="'print-' + card.id" class="print-card-slot">
            <div class="print-card-frame">
              <div class="print-card-clip">
                <div
                  class="print-card-scaler"
                  :style="printScales[index] ? { transform: `scale(${printScales[index]})` } : undefined"
                >
                  <PowerCardComp :card="card" :style="globalStyle" :hide-higher-level="hideHigherLevel" :char-level="boardCharLevel" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </template>
      <div v-for="card in (uniformCardSize ? [] : cards)" v-else :key="'print-' + card.id" class="print-card-slot">
        <div class="print-card-frame">
          <div class="print-card-clip">
            <div class="print-card-scaler">
              <PowerCardComp :card="card" :style="globalStyle" :hide-higher-level="hideHigherLevel" :char-level="boardCharLevel" />
            </div>
          </div>
        </div>
      </div>
    </div>
    <!-- SB1: the backs — the same slots, each row's cards in mirrored order, on pages after the fronts. -->
    <div
      v-if="uniformCardSize && printBacks"
      class="print-sheet print-sheet--uniform print-sheet--backs"
      :class="{ 'print-sheet--marks': printCropMarks, 'print-sheet--bleed': printBleed, 'print-sheet--color': printColorHeaders, 'print-sheet--ink': !printColorHeaders }"
      :style="printSheetStyle"
    >
      <div v-for="(row, ri) in backRows" :key="'backrow-' + ri" class="print-row">
        <div v-for="card in row" :key="'back-' + card.id" class="print-card-slot">
          <div class="print-card-frame">
            <div class="print-card-clip">
              <div class="print-back" :class="'print-back--' + (card.usage || 'Utility').toLowerCase().replace('-', '')" :style="printBackImage ? { backgroundImage: `url(${printBackImage})` } : undefined">
                <div v-if="!printBackImage" class="print-back-inner">
                  <div class="print-back-mark">4e</div>
                  <div class="print-back-usage">{{ card.usage || 'Utility' }}</div>
                </div>
              </div>
            </div>
          </div>
        </div>
        <div v-for="k in (printCols - row.length)" :key="'backpad-' + ri + '-' + k" class="print-card-slot print-card-slot--blank" />
      </div>
    </div>
  </div>
</template>

<style scoped>
.tb-ghost-note { font-size: var(--text-2xs); color: var(--text-secondary, #aaa); }
.studio { display: flex; flex-direction: column; height: 100%; min-height: 0; }

/* Header holds the toolbar; the search panel drops out of it as a floating
 * overlay (position:absolute) so it never reflows the board below. */
.studio-header { position: relative; z-index: 30; flex-shrink: 0; }

.studio-toolbar {
  display: flex; align-items: center; justify-content: space-between; gap: var(--space-4);
  padding: var(--space-3) var(--space-4); border-bottom: 1px solid var(--border-primary);
  flex-wrap: wrap; flex-shrink: 0;
}
.tb-title { font-size: var(--text-lg); font-weight: 700; font-family: var(--font-display, inherit); }
.tb-board-char {
  padding: 2px 10px;
  background: color-mix(in srgb, var(--accent-gold, #c9a227) 10%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent-gold, #c9a227) 35%, transparent);
  border-radius: 999px;
  color: var(--accent-gold, #c9a227);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
}
.tb-board-char:hover { background: color-mix(in srgb, var(--accent-gold, #c9a227) 18%, transparent); }
.tb-actions { display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap; }
.tb-btn {
  padding: var(--space-2) var(--space-3); min-height: 38px; background: var(--bg-surface);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm);
  color: var(--text-primary); font-size: var(--text-sm); font-weight: 600; cursor: pointer; white-space: nowrap;
}
.tb-btn:hover:not(:disabled) { border-color: var(--accent-gold); }
.tb-btn:disabled { opacity: 0.5; cursor: default; }
.tb-btn.active { border-color: var(--accent-gold); color: var(--accent-gold); }
.tb-primary { background: var(--accent-gold); color: #1a1209; border-color: var(--accent-gold); }
.tb-danger:hover:not(:disabled) { border-color: var(--accent-red, #c93535); color: var(--accent-red, #c93535); }
.tb-sep { width: 1px; height: 24px; background: var(--border-primary); }
/* Dropdown menus (import / decks) */
.tb-menu { position: relative; }
.tb-dropdown {
  position: absolute; top: calc(100% + 4px); left: 0; z-index: 32; min-width: 240px; max-width: 320px;
  max-height: 60vh; overflow-y: auto; padding: var(--space-1);
  background: var(--bg-primary, var(--bg-secondary)); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); box-shadow: 0 12px 32px rgba(0,0,0,0.35);
}
.menu-backdrop { position: fixed; inset: 0; z-index: 25; }
.tb-dd-item {
  display: flex; align-items: baseline; gap: var(--space-2); width: 100%; text-align: left;
  padding: var(--space-2) var(--space-3); background: none; border: none; border-radius: var(--border-radius-sm);
  color: var(--text-primary); font-size: var(--text-sm); cursor: pointer;
}
.tb-dd-item:hover:not(:disabled) { background: var(--bg-hover); }
.tb-dd-item:disabled { opacity: 0.5; cursor: default; }
.tb-dd-sub { color: var(--text-muted); font-size: var(--text-xs); }
.tb-dd-hint { padding: var(--space-2) var(--space-3); color: var(--text-muted); font-size: var(--text-xs); }
.tb-dd-bake {
  display: flex; align-items: center; gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  color: var(--text-secondary); font-size: var(--text-xs); cursor: pointer;
  border-bottom: 1px solid var(--border-subtle);
}
.tb-dd-bake input { accent-color: var(--accent-gold); }
.tb-dd-title { padding: var(--space-2) var(--space-3) 2px; color: var(--text-muted); font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; }
.tb-dd-divider { height: 1px; background: var(--border-subtle); margin: var(--space-1) 0; }
.tb-dd-deck { display: flex; align-items: center; }
.tb-dd-grow { flex: 1; min-width: 0; }
.tb-dd-del { width: 28px; flex-shrink: 0; background: none; border: none; color: var(--text-muted); cursor: pointer; border-radius: var(--border-radius-sm); }
.tb-dd-del:hover { background: var(--bg-hover); color: var(--accent-red, #c93535); }

/* Search filters row */
.search-filters { display: flex; gap: var(--space-2); margin-top: var(--space-2); flex-wrap: wrap; align-items: center; }
.sf-select, .sf-level {
  min-height: 34px; padding: var(--space-1) var(--space-2); background: var(--bg-surface);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm); color: var(--text-primary); font-size: var(--text-xs);
}
.sf-select:disabled, .sf-level:disabled { opacity: 0.5; }
.sf-level { width: 84px; }
.sf-addall { margin-left: auto; min-height: 34px; padding: 0 var(--space-3); background: var(--accent-gold); color: #1a1209; border: none; border-radius: var(--border-radius-sm); font-size: var(--text-xs); font-weight: 700; cursor: pointer; }
.sf-addall:disabled { opacity: 0.6; cursor: default; }

.tb-style { display: inline-flex; border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm); overflow: hidden; }
.tb-toggle { padding: var(--space-2) var(--space-3); min-height: 38px; background: var(--bg-surface); border: none; color: var(--text-secondary); font-size: var(--text-sm); font-weight: 600; cursor: pointer; }
.tb-toggle.on { background: var(--accent-gold); color: #1a1209; }
.tb-toggle--wide { border-radius: var(--border-radius-sm); white-space: nowrap; }
/* SB1: the uniform sheet's cut layout controls */
.tb-print-opt { display: inline-flex; align-items: center; gap: 4px; font-size: var(--text-xs); color: var(--text-secondary); white-space: nowrap; cursor: pointer; }
.tb-print-select { font-size: var(--text-xs); background: var(--bg-card); color: var(--text-primary); border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm); padding: 2px 4px; }
.tb-print-file { width: 1px; height: 1px; opacity: 0; position: absolute; }
.tb-link { background: none; border: none; color: var(--accent-gold); font-size: var(--text-xs); cursor: pointer; padding: 0 2px; text-decoration: underline; }

/* Floating search dropdown anchored under the toolbar. */
.search-panel {
  position: absolute;
  top: 100%;
  left: var(--space-4);
  width: min(540px, calc(100% - 2 * var(--space-4)));
  z-index: 31;
  padding: var(--space-3);
  background: var(--bg-primary, var(--bg-secondary));
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.35);
  max-height: min(60vh, 460px);
  display: flex;
  flex-direction: column;
}
.search-scrim { position: fixed; inset: 0; z-index: 20; }
.search-input {
  width: 100%; min-height: 42px; padding: var(--space-2) var(--space-3);
  background: var(--bg-surface); border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  color: var(--text-primary); font-size: var(--text-sm); flex-shrink: 0;
}
.search-results { margin-top: var(--space-2); overflow-y: auto; display: flex; flex-direction: column; gap: 1px; }
.search-hint { padding: var(--space-3); color: var(--text-muted); font-size: var(--text-sm); }
.search-result { display: flex; align-items: center; gap: var(--space-2); padding: var(--space-2) var(--space-3); background: var(--bg-surface); border: none; border-radius: var(--border-radius-sm); cursor: pointer; text-align: left; }
.search-result:hover { background: var(--bg-hover); }
.sr-name { font-weight: 600; color: var(--text-primary); font-size: var(--text-sm); }
.sr-sub { color: var(--text-muted); font-size: var(--text-xs); flex: 1; }
.sr-add { color: var(--accent-gold); font-size: var(--text-xs); font-weight: 700; }

.studio-main { flex: 1; min-height: 0; display: flex; }
.board-pane { flex: 1; min-width: 0; overflow-y: auto; padding: var(--space-4); }
.board-empty { max-width: 460px; margin: 8vh auto 0; text-align: center; }
.be-title { font-size: var(--text-lg); font-weight: 700; color: var(--text-secondary); }
.be-hint { color: var(--text-muted); margin: var(--space-2) 0 var(--space-4); }
.be-actions { display: flex; gap: var(--space-2); justify-content: center; }

.board-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr)); gap: var(--space-4); align-items: start; }
.board-card { position: relative; cursor: pointer; border-radius: 6px; outline: 2px solid transparent; outline-offset: 3px; justify-self: start; max-width: 100%; min-width: 0; }
.board-card.selected { outline-color: var(--accent-gold); }
.card-actions { position: absolute; top: 4px; right: 4px; display: flex; gap: 4px; opacity: 0; transition: opacity 0.12s; }
.board-card:hover .card-actions { opacity: 1; }
.ca-btn { width: 26px; height: 26px; border-radius: 4px; border: none; background: rgba(0,0,0,0.55); color: #fff; cursor: pointer; font-size: 13px; }
.ca-btn:hover { background: rgba(0,0,0,0.8); }
.ca-del:hover { background: #c93535; }

.side-pane { width: 380px; flex-shrink: 0; border-left: 1px solid var(--border-primary); overflow-y: auto; padding: var(--space-4); display: flex; flex-direction: column; gap: var(--space-3); }
.side-pane--empty { align-items: center; justify-content: center; color: var(--text-muted); text-align: center; }
.side-preview { display: flex; justify-content: center; padding: var(--space-3); background: var(--bg-secondary); border-radius: var(--border-radius); }
.side-export { display: flex; justify-content: center; gap: var(--space-2); flex-wrap: wrap; }

/* ── Save to Homebrew ── */
.hb-save-menu {
  margin: 4px auto 0;
  max-width: 320px;
  display: flex; flex-direction: column; gap: 4px;
  padding: 8px 10px;
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: 6px;
}
.hb-save-label { font-size: 0.78rem; color: var(--text-muted); }
.hb-pack-btn {
  text-align: left; padding: 5px 8px; font-size: 0.82rem;
  background: var(--bg-primary); border: 1px solid var(--border-subtle);
  border-radius: 5px; cursor: pointer; color: var(--text-primary);
}
.hb-pack-btn:hover:not(:disabled) { border-color: var(--accent-gold); }
.hb-pack-btn--new { color: var(--accent-gold); }
.hb-saved-note { font-size: 0.8rem; color: var(--power-at-will, #5bbd72); line-height: 1.5; }
.hb-saved-note a { color: var(--accent-gold); }

/* Import modal */
.import-overlay { position: fixed; inset: 0; z-index: 60; background: rgba(0,0,0,0.5); display: flex; align-items: center; justify-content: center; padding: var(--space-4); }
.import-modal { width: min(560px, 100%); background: var(--bg-primary, var(--bg-secondary)); border: 1px solid var(--border-primary); border-radius: var(--border-radius); box-shadow: 0 16px 48px rgba(0,0,0,0.45); padding: var(--space-4); }
.import-head { display: flex; align-items: center; justify-content: space-between; }
.import-head h3 { margin: 0; font-size: var(--text-base); }
.import-close { background: none; border: none; color: var(--text-muted); font-size: var(--text-xl); cursor: pointer; }
.import-hint { color: var(--text-muted); font-size: var(--text-xs); margin: var(--space-2) 0; }
.import-hint code { font-family: var(--font-mono, monospace); background: var(--bg-surface); padding: 0 4px; border-radius: 3px; }
.import-textarea { width: 100%; padding: var(--space-2); background: var(--bg-surface); border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm); color: var(--text-primary); font-family: var(--font-mono, monospace); font-size: var(--text-xs); resize: vertical; }
.import-error { color: var(--accent-red, #c93535); font-size: var(--text-xs); margin-top: var(--space-2); }
.import-actions { display: flex; justify-content: flex-end; gap: var(--space-2); margin-top: var(--space-3); }
.side-editor { border-top: 1px solid var(--border-subtle); padding-top: var(--space-3); }
.side-customize { align-self: flex-start; margin-top: var(--space-2); }

/* Print: show only the card sheet. Cards must never split across a page
   break, and nothing but WotC-data cards goes to paper (no chrome — the
   layout-level rules hide header/sidebar/footer). */
/* 0.8.262: a short card (an at-will) scaled to the slot's width came out shorter than the slot — the
   sheet's cards were not one size. In uniform mode every card is at least the slot's own shape before it is
   measured (340px wide is 476px tall at 2.5×3.5), so a short card fills its slot and a long one still scales down. */
.print-sheet--uniform .print-card-scaler > * { min-height: 476px; box-sizing: border-box; }
/* Off-screen instead of display:none — uniform mode measures each card's
   natural size here (offsetWidth/Height need layout to exist). */
.print-sheet {
  position: fixed; left: -100000px; top: 0;
  visibility: hidden; pointer-events: none;
  display: flex; flex-wrap: wrap; gap: 12px; padding: 8px;
}
/* Cards cap at their container width on screen (mobile clipping fix) —
   but the print sheet needs natural 340px: uniform mode's measured scale
   factors assume it, and a 240px print slot would otherwise re-wrap the
   card AFTER measurement and clip rules text. */
.print-sheet :deep(.pc-classic),
.print-sheet :deep(.pm) {
  max-width: none;
}
@media print {
  .studio-header, .studio-toolbar, .search-panel, .studio-main { display: none !important; }
  .print-sheet {
    position: static; left: auto; visibility: visible; pointer-events: auto;
    display: flex !important; flex-wrap: wrap; gap: 12px; padding: 8px;
  }
  .print-sheet > * { break-inside: avoid; page-break-inside: avoid; }

  /* 0.8.347: "Colour headers in print" — every background and colour prints as it looks on screen (the
     browser otherwise drops backgrounds unless its own box is ticked, which left white names on white bars). Ink
     saver swaps the name bar and usage badge for black on white with a rule in the card's colour. */
  .print-sheet--color, .print-sheet--color :deep(*) { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .print-sheet--ink :deep(.pc-header) {
    background: #fff !important; background-image: none !important; color: #111 !important;
    border-bottom: 2px solid var(--pc-header);
  }
  .print-sheet--ink :deep(.pc-name) { text-shadow: none !important; }
  .print-sheet--ink :deep(.pc-typeline) { color: #333 !important; }
  .print-sheet--ink :deep(.pm-bar) { height: 0 !important; background: none !important; border-top: 3px solid var(--pm-accent); }
  .print-sheet--ink :deep(.pm-usage) { background: #fff !important; color: #111 !important; border: 1px solid var(--pm-accent); }

  /* Uniform playing-card mode: 2.5×3.5in trim, plus the bleed the preferences
     add, in a wrapped grid with the chosen gutter (SB1: gutter, crop marks and
     bleed — a user's print-and-slice decks). Cards center in their slot;
     scale-to-fit is applied inline per card (measured, so nothing clips
     silently). Three columns fit a Letter page with a gutter up to ¼ in; rows
     break where they fall (a slot never splits). */
  .print-sheet--uniform {
    /* 0.8.337: rows are blocks (Safari breaks between them, never through a card); a fixed column count per row
       (3, or 2 with a bleed) so the backs sheet's mirrored rows line up with the fronts. */
    display: block !important; padding: 0;
  }
  /* 0.8.348 (P-PRINT): the 0.8.337 rows were FLEX boxes inside the page's own flex column (.studio), and WebKit
     does not honour a break rule inside a flex container on paper — a row could still split through its cards. In
     print the page is a plain block and each row a plain block (flow-root) whose slots float side by side: block
     boxes in normal flow, the one shape every print engine pages between rather than through. */
  .studio { display: block !important; height: auto !important; }
  .print-sheet--uniform .print-row {
    display: flow-root;
    margin-bottom: var(--print-gutter, 0in);
    break-inside: avoid; page-break-inside: avoid;
  }
  .print-sheet--uniform .print-row > .print-card-slot { float: left; }
  .print-sheet--uniform .print-row > .print-card-slot + .print-card-slot { margin-left: var(--print-gutter, 0in); }
  .print-sheet--backs { break-before: page; page-break-before: always; }
  .print-back { position: absolute; inset: 0; background-size: cover; background-position: center; display: flex; align-items: center; justify-content: center; }
  .print-back--atwill { background-color: #4f7a2f; }
  .print-back--encounter { background-color: #8f2322; }
  .print-back--daily { background-color: #2c2c2c; }
  .print-back--utility { background-color: #4a5566; }
  .print-back-inner { width: 78%; height: 84%; border: 3px double rgba(255, 255, 255, 0.75); border-radius: 10px; display: flex; flex-direction: column; align-items: center; justify-content: center; color: #fff; font-family: Georgia, 'Times New Roman', serif; }
  .print-back-mark { font-size: 2.6rem; font-weight: 700; letter-spacing: 0.04em; }
  .print-back-usage { font-size: 0.8rem; text-transform: uppercase; letter-spacing: 0.18em; margin-top: 6px; }
  .print-sheet--uniform .print-card-slot {
    width: calc(2.5in + 2 * var(--print-bleed, 0in)); height: calc(3.5in + 2 * var(--print-bleed, 0in));
    box-sizing: border-box; position: relative; break-inside: avoid; page-break-inside: avoid;
  }
  .print-sheet--uniform .print-card-frame { position: absolute; inset: 0; }
  .print-sheet--uniform .print-card-clip {
    position: absolute; inset: 0; display: flex; align-items: center; justify-content: center;
    overflow: hidden; border: 1px dashed #bbb;
  }
  /* With a bleed the dashed guide would sit on the bleed edge, not the trim — the crop marks show the trim. */
  .print-sheet--bleed .print-card-clip { border: none; }
  .print-sheet--uniform .print-card-scaler { transform-origin: center center; }
  /* Crop marks: a tick along each trim line at every corner, drawn in the gutter outside the bleed box.
     Two pseudo-elements per layer give four corners (slot: top-left and bottom-right; frame: the other two). */
  .print-sheet--marks .print-card-slot::before, .print-sheet--marks .print-card-slot::after,
  .print-sheet--marks .print-card-frame::before, .print-sheet--marks .print-card-frame::after {
    content: ''; position: absolute; pointer-events: none;
    width: calc(var(--print-gutter, 0in) + var(--print-bleed, 0in)); height: calc(var(--print-gutter, 0in) + var(--print-bleed, 0in));
  }
  .print-sheet--marks .print-card-slot::before {
    left: calc(-1 * var(--print-gutter, 0in)); top: calc(-1 * var(--print-gutter, 0in));
    border-right: 0.5pt solid #222; border-bottom: 0.5pt solid #222;
  }
  .print-sheet--marks .print-card-slot::after {
    right: calc(-1 * var(--print-gutter, 0in)); bottom: calc(-1 * var(--print-gutter, 0in));
    border-left: 0.5pt solid #222; border-top: 0.5pt solid #222;
  }
  .print-sheet--marks .print-card-frame::before {
    right: calc(-1 * var(--print-gutter, 0in)); top: calc(-1 * var(--print-gutter, 0in));
    border-left: 0.5pt solid #222; border-bottom: 0.5pt solid #222;
  }
  .print-sheet--marks .print-card-frame::after {
    left: calc(-1 * var(--print-gutter, 0in)); bottom: calc(-1 * var(--print-gutter, 0in));
    border-right: 0.5pt solid #222; border-top: 0.5pt solid #222;
  }
  /* 0.8.262: the 0.1in page margin the ninth card needs is set from the script while the studio is open
     (usePageStyle) — an @page here outlived the route and applied to every later print. The sheet's own padding
     goes too (the gutter is between cards only). A quarter-inch gutter still fits two rows. */
}

@media (max-width: 1023px) {
  .studio-main { flex-direction: column; }
  .side-pane { width: auto; border-left: none; border-top: 1px solid var(--border-primary); }
}
</style>
