<script setup lang="ts">
/**
 * /dm-tools/encounter-builder — DM prep tools.
 *
 * Tab 1: Encounter Builder — party XP budget (DMG p.56), roster from
 *         compendium search / your homebrew monsters / custom rows,
 *         live difficulty, cloud saves, print sheet.
 * Tab 2: Skill Challenge Builder — complexity → successes, RC DCs by
 *         level, primary/secondary skills, outcomes, cloud saves, print.
 */
import { ref, shallowRef, computed, watch, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { useToast } from '../composables/useToast.js';
import MasterplanImportDialog from '../components/dmtools/MasterplanImportDialog.vue';
import EncounterMapPlanner from '../components/dmtools/EncounterMapPlanner.vue';
import { readEncounterMap, planForSave, type EncounterMapPlan } from '../utils/encounterMap.js';
import FoundryImportDialog from '../components/dmtools/FoundryImportDialog.vue';
import {
  calculateEncounterBudget, getEncounterDifficulty,
  DIFFICULTY_COLORS, DIFFICULTY_LABELS,
} from '../data/encounterBudgets.js';
import { calculateXP } from '../engine/monsterMath.js';
import {
  dcsForLevel, COMPLEXITY_SUCCESSES, XP_BY_LEVEL, SKILL_NAMES,
  // (XP_BY_LEVEL re-exports from monsterMath)
} from '../data/skillChallengeDCs.js';
import { DAMAGE_BY_LEVEL } from '../engine/monsterMath.js';
import { healRosterEntryIds, needsEntryId } from '../utils/rosterEntryIds.js';
import { readEncounterNotes } from '../utils/encounterNotes.js';
import {
  listPrepDocs, savePrepDoc, deletePrepDoc, getPrepDoc, type SavedPrepDoc,
} from '../firebase.js';
import {
  PREP_DRAFT_ID_KEYS, readDraftDocId, confirmDraftDocId, parsePrepOpenQuery, type PrepKind,
} from '../utils/prepDocIdentity.js';
import { listMyPacks, listHomebrewEntries } from '../firebaseHomebrew.js';
import type { Monster, MonsterGroupRole, FirestoreHomebrewPack } from '@heroic4e/shared';

const auth = useAuthStore();
const route = useRoute();
const router = useRouter();
const toast = useToast();
const tab = ref<'encounter' | 'skill' | 'trap' | 'loot'>('encounter');

// ═══════════════════════ ENCOUNTER BUILDER ═══════════════════════

interface RosterRow {
  key: string;
  name: string;
  level: number;
  groupRole: MonsterGroupRole;
  role?: string;
  xp: number;      // per single monster
  qty: number;
  source: 'compendium' | 'homebrew' | 'custom';
  /** Compendium entry UUID — lets "Print statblocks" fetch the full block.
   *  Absent on custom/homebrew rows and on saves from before 0.8.171. */
  entryId?: string;
  /** Builder-monster JSON (homebrew rows) — lets "Print statblocks" render
   *  monsters that have no compendium entry (customs printed
   *  as "Not printable"). Only ever set to a string — never undefined. */
  monsterData?: string;
  /** A companion or NPC that fights WITH the party (G9HYolsS6ytjAaeA4bUm): worth no XP against
   *  the budget, and the VTT spawns it on the party's side. */
  ally?: boolean;
  /** 0.8.367 (ohCi0atm): the creature's size, so its starting square on the encounter's map covers its whole space
   *  (a Large creature 2x2). Absent on rows saved before; filled from the entry when the map planner needs it. */
  size?: string;
}

const encName = ref('Untitled Encounter');
const encId = ref<string | null>(null);
const partySize = ref(5);
const partyLevel = ref(1);
const roster = ref<RosterRow[]>([]);
const encNotes = ref('');
// lane V (Discord): an encounter's own notes the way a published adventure lays them out — tactics,
// terrain and features, and the free note above (utils/encounterNotes.ts). Saved with it, carried to the tracker.
const encTactics = ref('');
const encTerrain = ref('');
const encStatus = ref('');
// 0.8.367 (ohCi0atm): the encounter's own map, its creatures' starting squares and the notes pinned to
// squares (utils/encounterMap). Null = no map (the encounter as it always was).
const encMap = ref<EncounterMapPlan | null>(null);

const budget = computed(() => calculateEncounterBudget(partySize.value, partyLevel.value));
// An ally fights WITH the party: no XP against the budget (0.8.349 — a reloaded companion row used to have its XP
// recomputed on load and count against the budget).
const totalXp = computed(() => roster.value.reduce((s, r) => s + (r.ally ? 0 : r.xp * r.qty), 0));
const difficulty = computed(() => getEncounterDifficulty(totalXp.value, budget.value));
const budgetPercent = computed(() =>
  budget.value.standard > 0 ? Math.min(200, Math.round((totalXp.value / budget.value.standard) * 100)) : 0,
);
const levelWarnings = computed(() =>
  roster.value
    .filter(r => Math.abs(r.level - partyLevel.value) > 4)
    .map(r => `${r.name} (level ${r.level}) is more than 4 levels from the party — 4e math gets swingy there.`),
);

const DRAFT_KEY = 'heroic4e_encounter_draft';
function snapshotEncounter() {
  // An encounter with no map saves exactly what it saved before (no `map` key).
  const map = planForSave(encMap.value, roster.value);
  return {
    name: encName.value, partySize: partySize.value, partyLevel: partyLevel.value,
    roster: roster.value, notes: encNotes.value, tactics: encTactics.value, terrain: encTerrain.value,
    ...(map ? { map } : {}),
  };
}
function restoreEncounter(p: Record<string, unknown>) {
  encName.value = (p.name as string) || 'Untitled Encounter';
  partySize.value = (p.partySize as number) || 5;
  partyLevel.value = (p.partyLevel as number) || 1;
  // Heal-on-load: XP was baked at save time — recompute from level + group
  // role so errata'd monster data reaches old saved encounters on its own.
  roster.value = ((p.roster as RosterRow[]) || []).map(r => ({
    ...r,
    xp: r.level != null && r.groupRole ? calculateXP(r.level, r.groupRole) : r.xp,
  }));
  const n = readEncounterNotes(p);
  encNotes.value = n.notes;
  encTactics.value = n.tactics;
  encTerrain.value = n.terrain;
  encMap.value = readEncounterMap(p);
  void healRoster();
}
/** Rows the random generator made before 0.8.358 hold a name and no entry (6yk0xdU9yDe8BFS15ohh): find
 *  each one's entry by its name and level, so its stat block prints and the tracker and the table can read it.
 *  Quiet: a row that cannot be found stays as it was. */
async function healRoster(): Promise<void> {
  if (!roster.value.some(needsEntryId)) return;
  try {
    const { searchEntryHits } = await import('../utils/compendiumMonster.js');
    await healRosterEntryIds(roster.value, searchEntryHits);
  } catch { /* offline — the rows keep their names */ }
}
watch([encName, partySize, partyLevel, roster, encNotes, encTactics, encTerrain, encMap], () => {
  try { localStorage.setItem(DRAFT_KEY, JSON.stringify(snapshotEncounter())); } catch { /* fine */ }
}, { deep: true });

// Compendium search + filters (role multi-select, level range
// defaulting off the party level, elite/solo/minion). Level bounds go
// to the server; role facets filter the parsed results client-side.
const monsterQuery = ref('');
const monsterResults = ref<Monster[]>([]);
const monsterSearching = ref(false);
const MONSTER_ROLES = ['Artillery', 'Brute', 'Controller', 'Lurker', 'Skirmisher', 'Soldier'];
const { isPinned } = usePins();
const collections = useCollections();
const pinnedOnly = ref(false);
const collectionFilter = ref('');
const monsterCollections = computed(() =>
  collections.myCollections.value.filter(c => c.entries.some(e => e.category === 'monster')));
async function loadCollectionMonsters(): Promise<void> {
  const c = collections.myCollections.value.find(x => x.id === collectionFilter.value);
  if (!c) return;
  monsterSearching.value = true;
  try {
    const { loadCompendiumMonster } = await import('../utils/compendiumMonster.js');
    const ids = c.entries.filter(e => e.category === 'monster').map(e => e.id).slice(0, 30);
    const loaded = await Promise.all(ids.map(id => loadCompendiumMonster(id)));
    monsterResults.value = loaded.filter((m): m is NonNullable<typeof m> => !!m);
  } finally { monsterSearching.value = false; }
}
const roleFilters = ref<Set<string>>(new Set());
const groupRoleFilter = ref<'' | 'standard' | 'minion' | 'elite' | 'solo'>('');
// Sensible defaults from party level (DMG encounter band), editable/clearable.
const levelMin = ref<number | null>(Math.max(1, partyLevel.value - 1));
const levelMax = ref<number | null>(partyLevel.value + 4);
watch(partyLevel, (L, oldL) => {
  // Follow the party level only while the fields still hold the previous defaults.
  if (levelMin.value === Math.max(1, (oldL ?? L) - 1)) levelMin.value = Math.max(1, L - 1);
  if (levelMax.value === (oldL ?? L) + 4) levelMax.value = L + 4;
});
function toggleRoleFilter(r: string): void {
  const next = new Set(roleFilters.value);
  if (next.has(r)) next.delete(r); else next.add(r);
  roleFilters.value = next;
}
const filteredMonsterResults = computed(() => monsterResults.value.filter(m => {
  if (pinnedOnly.value && !(m.entryUuid && isPinned(m.entryUuid))) return false;
  // Substring, case-insensitive: parsed roles carry qualifiers ("Brute
  // (Leader)", "Artillery") and casing varies — exact Set.has() zeroed
  // the list whenever a chip was active (gate catch, 0.8.178).
  if (roleFilters.value.size) {
    const role = (m.role ?? '').toLowerCase();
    if (![...roleFilters.value].some(r => role.includes(r.toLowerCase()))) return false;
  }
  if (groupRoleFilter.value && m.groupRole !== groupRoleFilter.value) return false;
  return true;
}));
async function searchMonsters(): Promise<void> {
  const q = monsterQuery.value.trim();
  if (!q || monsterSearching.value) return;
  monsterSearching.value = true;
  try {
    const { searchCompendiumMonsters } = await import('../utils/compendiumMonster.js');
    monsterResults.value = await searchCompendiumMonsters(q, 40, {
      // A cleared number input holds '' — only real numbers reach the API.
      levelMin: typeof levelMin.value === 'number' ? levelMin.value : null,
      levelMax: typeof levelMax.value === 'number' ? levelMax.value : null,
    });
  } finally {
    monsterSearching.value = false;
  }
}
function addFromCompendium(m: Monster): void {
  addRow({
    name: m.name, level: m.level, groupRole: m.groupRole, role: m.role,
    xp: m.xp || calculateXP(m.level, m.groupRole), source: 'compendium',
    entryId: m.entryUuid,
    ...(m.size ? { size: m.size } : {}),
  });
}

/** 0.8.367 (ohCi0atm): what the map planner needs of the roster. */
const planRows = computed(() => roster.value.map(r => ({ key: r.key, name: r.name, qty: r.qty, size: r.size ?? null, ally: !!r.ally })));
/** Rows saved before rows carried a size (and the random generator's) get theirs from the entry once a map is chosen,
 *  so a Large creature's starting square covers 2x2. Quiet: a row whose entry cannot be read stays Medium. */
let sizing = false;
async function fillRowSizes(): Promise<void> {
  if (sizing || !encMap.value) return;
  const need = roster.value.filter(r => !r.size && (r.entryId || r.monsterData));
  if (!need.length) return;
  sizing = true;
  try {
    const { loadCompendiumMonster } = await import('../utils/compendiumMonster.js');
    for (const r of need) {
      try {
        if (r.monsterData) { const m = JSON.parse(r.monsterData) as { size?: string }; if (m.size) r.size = m.size; continue; }
        const m = r.entryId ? await loadCompendiumMonster(r.entryId) : null;
        if (m?.size) r.size = m.size;
      } catch { /* stays Medium */ }
    }
  } finally { sizing = false; }
}
watch([encMap, () => roster.value.length], () => { void fillRowSizes(); });

/** Print every compendium-linked monster's statblock, deduped with ×qty,
 *  plus the encounter header (party, XP, notes) — sessionStorage handoff
 *  because drafts live in localStorage, not the cloud. */
async function printStatblocks(): Promise<void> {
  await healRoster();
  try {
    sessionStorage.setItem('h4e-print-encounter', JSON.stringify({
      name: encName.value,
      partySize: partySize.value,
      partyLevel: partyLevel.value,
      totalXp: totalXp.value,
      notes: encNotes.value,
      tactics: encTactics.value,
      terrain: encTerrain.value,
      rows: roster.value.map(r => ({
        entryId: r.entryId, name: r.name, level: r.level, qty: r.qty, xp: r.xp,
        // JSON.stringify drops undefined — homebrew rows carry their block.
        monsterData: r.monsterData,
      })),
    }));
  } catch { /* storage full — page will show its empty state */ }
  router.push({ path: '/print/statblocks', query: { src: 'encounter' } });
}

// Homebrew monsters
const myPacks = ref<FirestoreHomebrewPack[]>([]);
const homebrewMonsters = ref<Array<{ name: string; level: number; groupRole: MonsterGroupRole; role?: string; xp: number; monsterData: string; ally?: boolean; size?: string }>>([]);
const homebrewLoaded = ref(false);
async function loadHomebrewMonsters(): Promise<void> {
  if (homebrewLoaded.value || !auth.currentUser) return;
  homebrewLoaded.value = true;
  try {
    myPacks.value = await listMyPacks(auth.currentUser.uid);
    const all: typeof homebrewMonsters.value = [];
    for (const pack of myPacks.value) {
      const entries = await listHomebrewEntries(pack.id);
      for (const e of entries) {
        // Companions built in the Monster Builder save under 'companion'; they join as allies.
        const companion = e.category === 'companion';
        if ((e.category !== 'monster' && !companion) || !e.fields?.monsterData) continue;
        try {
          const m = JSON.parse(e.fields.monsterData);
          const ally = companion || !!m.isCompanion;
          all.push({
            ...(typeof m.size === 'string' ? { size: m.size } : {}),
            name: m.name, level: m.level ?? 1,
            groupRole: (m.groupRole ?? 'standard') as MonsterGroupRole,
            role: m.role,
            xp: ally ? 0 : (m.xp || calculateXP(m.level ?? 1, (m.groupRole ?? 'standard') as MonsterGroupRole)),
            // Kept whole so encounter rows can print the real statblock.
            monsterData: e.fields.monsterData,
            ...(ally ? { ally: true } : {}),
          });
        } catch { /* not a builder monster */ }
      }
    }
    all.sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
    homebrewMonsters.value = all;
  } catch (e) {
    console.warn('homebrew monsters load failed:', e);
  }
}

// ── Random encounter generator ────────────────────
// Rolls a party-appropriate encounter against the XP budget: pick a
// composition, then fill each slot with a random compendium monster via
// the server's filtered random pick (level band × role × group role).
import { api } from '../api/client.js';
import { useSourceFilter, sourcesReady } from '../composables/useSourceFilter.js';
import { useConfirmDialog } from '../composables/useConfirmDialog.js';
import LootRoller from '../components/prep/LootRoller.vue';
import { usePins } from '../composables/usePins.js';
import { useCollections } from '../composables/useCollections.js';

const { excludeSourcesParam } = useSourceFilter();
const { confirmDialog } = useConfirmDialog();
const genOpen = ref(false);
const genDifficulty = ref<'easy' | 'standard' | 'hard'>('standard');
const genType = ref<'monsters' | 'mixed' | 'traps'>('monsters');
const GEN_GROUP_ROLES = ['Standard', 'Minion', 'Elite', 'Solo'] as const;
const genGroupRoles = ref<string[]>(['Standard', 'Minion', 'Elite', 'Solo']);
const GEN_ROLES = ['Artillery', 'Brute', 'Controller', 'Lurker', 'Skirmisher', 'Soldier'] as const;
const genRoles = ref<string[]>([...GEN_ROLES]);
const generating = ref(false);

function toggleIn(list: string[], v: string): string[] {
  return list.includes(v) ? list.filter(x => x !== v) : [...list, v];
}

const rand = (arr: readonly string[] | string[]) => arr[Math.floor(Math.random() * arr.length)];
const randInt = (lo: number, hi: number) => lo + Math.floor(Math.random() * (hi - lo + 1));

/** One random monster matching the slot; falls back to any allowed role. */
async function rollMonster(opts: { groupRole: string; role?: string; levelMin: number; levelMax: number }) {
  await sourcesReady();
  const body: Record<string, unknown> = {
    category: 'monster', random: true, limit: 1,
    level_min: Math.max(1, opts.levelMin), level_max: Math.min(35, opts.levelMax),
    include: { groupRole: [opts.groupRole] },
    excludeSources: excludeSourcesParam.value || undefined,
    ...(opts.role ? { combatRoleBase: opts.role } : {}),
  };
  try {
    const data = await api.getEntries(body);
    if (data.items[0]) return data.items[0];
    if (opts.role) return (await api.getEntries({ ...body, combatRoleBase: undefined })).items[0] ?? null;
  } catch { /* offline */ }
  return null;
}

async function rollTrap(levelMin: number, levelMax: number) {
  await sourcesReady();
  try {
    const data = await api.getEntries({
      category: 'trap', random: true, limit: 1,
      level_min: Math.max(1, levelMin), level_max: levelMax,
      excludeSources: excludeSourcesParam.value || undefined,
    });
    return data.items[0] ?? null;
  } catch { return null; }
}

async function generateEncounter() {
  if (generating.value) return;
  const allowedGroups = genGroupRoles.value.length > 0 ? genGroupRoles.value : ['Standard'];
  const allowedRoles = genRoles.value.length > 0 ? genRoles.value : [...GEN_ROLES];
  if (roster.value.length > 0) {
    const ok = await confirmDialog({
      title: 'Replace the roster?',
      message: 'Generating rolls a fresh encounter over your current monster list.',
      confirmLabel: 'Generate',
      skipKey: 'encounter-generate-replace',
    });
    if (!ok) return;
  }
  generating.value = true;
  try {
    const L = partyLevel.value;
    const budgetXp = budget.value[genDifficulty.value];
    const rows: Array<Omit<RosterRow, 'key' | 'qty'> & { qty: number }> = [];
    let remaining = budgetXp;

    // The entry's id rides on the row: Print Statblocks, the tracker and the table find the block by it.
    const pushMonster = (m: { id: string; name: string; level: number | null; combatRole?: string | null; groupRole?: string | null }, qty: number) => {
      const gr = (m.groupRole ?? 'Standard').toLowerCase() as MonsterGroupRole;
      const xp = calculateXP(m.level ?? L, gr);
      rows.push({ name: m.name, level: m.level ?? L, groupRole: gr, role: m.combatRole ?? undefined, xp, source: 'compendium', entryId: m.id, qty });
      remaining -= xp * qty;
    };

    // Traps: their own show, or ~a quarter of a mixed budget (trap XP ≈
    // a standard monster of its level, per the DMG's guidance).
    if (genType.value !== 'monsters') {
      const trapBudget = genType.value === 'traps' ? remaining : Math.round(remaining * 0.25);
      let trapRemaining = trapBudget;
      for (let i = 0; i < 4 && trapRemaining > 0; i++) {
        const t = await rollTrap(L - 1, L + 3);
        if (!t) break;
        const xp = calculateXP(t.level ?? L, 'standard');
        rows.push({ name: t.name, level: t.level ?? L, groupRole: 'standard', role: 'Trap/Hazard', xp, source: 'compendium', entryId: t.id, qty: 1 });
        trapRemaining -= xp;
        remaining -= xp;
        if (genType.value === 'mixed') break; // one trap is plenty in a mix
      }
    }

    if (genType.value !== 'traps') {
      // Solo route: a boss fight, sometimes, when the budget carries it.
      const soloXp = calculateXP(L + 1, 'solo');
      if (allowedGroups.includes('Solo') && remaining >= soloXp * 0.8 && Math.random() < 0.3) {
        const solo = await rollMonster({ groupRole: 'Solo', role: rand(allowedRoles), levelMin: L - 1, levelMax: L + 3 });
        if (solo) pushMonster(solo, 1);
      }
      // Fill: elites, minion batches, and standards until the budget is
      // spent (within tolerance), max 5 distinct stat blocks.
      let guard = 0;
      while (remaining > calculateXP(Math.max(1, L - 2), 'minion') * 3 && rows.length < 6 && guard++ < 10) {
        const wantElite = allowedGroups.includes('Elite') && remaining >= calculateXP(L, 'elite') && Math.random() < 0.35;
        const wantMinions = allowedGroups.includes('Minion') && Math.random() < 0.3;
        if (wantElite) {
          const m = await rollMonster({ groupRole: 'Elite', role: rand(allowedRoles), levelMin: L - 1, levelMax: L + 2 });
          if (m) { pushMonster(m, 1); continue; }
        }
        if (wantMinions) {
          const m = await rollMonster({ groupRole: 'Minion', role: rand(allowedRoles), levelMin: L, levelMax: L + 3 });
          if (m) {
            const xpEach = calculateXP(m.level ?? L, 'minion');
            const qty = Math.min(randInt(4, 6), Math.max(4, Math.floor(remaining / Math.max(1, xpEach))));
            pushMonster(m, qty);
            continue;
          }
        }
        if (allowedGroups.includes('Standard')) {
          const m = await rollMonster({ groupRole: 'Standard', role: rand(allowedRoles), levelMin: L - 1, levelMax: L + 2 });
          if (m) {
            const xpEach = calculateXP(m.level ?? L, 'standard');
            const qty = Math.max(1, Math.min(randInt(1, 3), Math.floor(remaining / Math.max(1, xpEach))));
            pushMonster(m, qty);
            continue;
          }
        }
        break; // nothing rollable under the current constraints
      }
    }

    if (rows.length === 0) {
      toast.error('Nothing matched those constraints — loosen the roles and try again');
      return;
    }
    roster.value = rows.map(r => ({ ...r, key: Math.random().toString(36).slice(2) }));
    if (encName.value === 'Untitled Encounter' || !encName.value.trim()) {
      encName.value = `Random encounter (L${L})`;
    }
  } finally { generating.value = false; }
}

function addRow(r: Omit<RosterRow, 'key' | 'qty'>): void {
  const existing = roster.value.find(x => x.name === r.name && x.level === r.level && x.source === r.source);
  if (existing) { existing.qty += 1; return; }
  roster.value.push({ ...r, key: Math.random().toString(36).slice(2), qty: 1 });
}
function addCustomRow(): void {
  roster.value.push({
    key: Math.random().toString(36).slice(2),
    name: 'Custom Monster', level: partyLevel.value, groupRole: 'standard',
    xp: calculateXP(partyLevel.value, 'standard'), qty: 1, source: 'custom',
  });
}
function recalcRowXp(r: RosterRow): void {
  r.xp = calculateXP(r.level, r.groupRole);
}
/** 0.8.349 (owed from G9HYolsS6ytjAaeA4bUm): ANY row can fight with the party — a compendium monster as a hired
 *  guard, a custom NPC — not only Monster Builder companions. The VTT places it on the party's side and rolls it into
 *  initiative as it lands. */
function toggleRowAlly(r: RosterRow): void {
  if (r.ally) {
    delete r.ally;
    if (!r.xp) recalcRowXp(r);
  } else {
    r.ally = true;
  }
}
function removeRow(key: string): void {
  roster.value = roster.value.filter(r => r.key !== key);
}
function newEncounter(): void {
  encId.value = null;
  encName.value = 'Untitled Encounter';
  roster.value = [];
  encNotes.value = '';
  encTactics.value = '';
  encTerrain.value = '';
  encMap.value = null;
  encStatus.value = '';
}

// ═══════════════════════ SKILL CHALLENGE BUILDER ═══════════════════════

interface SkillRow { key: string; skill: string; tier: 'easy' | 'moderate' | 'hard'; note: string }

const scName = ref('Untitled Skill Challenge');
const scId = ref<string | null>(null);
const scLevel = ref(1);
const scComplexity = ref(1);
const primarySkills = ref<SkillRow[]>([]);
const secondarySkills = ref<SkillRow[]>([]);
const scGoal = ref('');
const scSuccess = ref('');
const scFailure = ref('');
const scStatus = ref('');

const scTarget = computed(() => COMPLEXITY_SUCCESSES[scComplexity.value - 1] ?? 4);
const scDCs = computed(() => dcsForLevel(scLevel.value));
const scXp = computed(() => (XP_BY_LEVEL[Math.max(1, Math.min(40, scLevel.value))] ?? 100) * scComplexity.value);

const SC_DRAFT_KEY = 'heroic4e_skillchallenge_draft';
function snapshotChallenge() {
  return {
    name: scName.value, level: scLevel.value, complexity: scComplexity.value,
    primarySkills: primarySkills.value, secondarySkills: secondarySkills.value,
    goal: scGoal.value, success: scSuccess.value, failure: scFailure.value,
  };
}
function restoreChallenge(p: Record<string, unknown>) {
  scName.value = (p.name as string) || 'Untitled Skill Challenge';
  scLevel.value = (p.level as number) || 1;
  scComplexity.value = (p.complexity as number) || 1;
  primarySkills.value = (p.primarySkills as SkillRow[]) || [];
  secondarySkills.value = (p.secondarySkills as SkillRow[]) || [];
  scGoal.value = (p.goal as string) || '';
  scSuccess.value = (p.success as string) || '';
  scFailure.value = (p.failure as string) || '';
}
watch([scName, scLevel, scComplexity, primarySkills, secondarySkills, scGoal, scSuccess, scFailure], () => {
  try { localStorage.setItem(SC_DRAFT_KEY, JSON.stringify(snapshotChallenge())); } catch { /* fine */ }
}, { deep: true });

function addSkill(list: SkillRow[], tier: SkillRow['tier'] = 'moderate'): void {
  list.push({ key: Math.random().toString(36).slice(2), skill: 'Athletics', tier, note: '' });
}
function removeSkill(list: SkillRow[], key: string): void {
  const i = list.findIndex(s => s.key === key);
  if (i >= 0) list.splice(i, 1);
}
function newChallenge(): void {
  scId.value = null;
  scName.value = 'Untitled Skill Challenge';
  primarySkills.value = [];
  secondarySkills.value = [];
  scGoal.value = ''; scSuccess.value = ''; scFailure.value = '';
  scStatus.value = '';
}

// ═══════════════════════ TRAP DESIGNER (roadmap B4) ═══════════════════════
// 4e trap math, auto-filled: attack = level+5 vs AC / level+3 vs NADs,
// damage from the MM3 table, detect/disable DCs from the RC table, XP =
// one standard monster of the trap's level. No trap content exists in CB
// data at all — this designer (plus prep-doc saves) IS the trap library.

interface TrapAttackRow {
  key: string;
  trigger: string;
  vs: 'AC' | 'Fortitude' | 'Reflex' | 'Will';
  /** 'none' = effect-only attack (a river current that slides
   *  creatures but deals no damage — module-faithful hazards). */
  damageTier: 'low' | 'medium' | 'high' | 'none';
  effect: string;
  /** Masterplan imports carry the PRINTED numbers — rendered verbatim,
   *  never re-derived from level (faithfulness rule). */
  bonusOverride?: number;
  hitText?: string;
}

const trapName = ref('Untitled Trap');
const trapId = ref<string | null>(null);
const trapLevel = ref(1);
const trapType = ref<'trap' | 'hazard'>('trap');
const trapFlavor = ref('');
const trapPerceptionTier = ref<'easy' | 'moderate' | 'hard'>('moderate');
const trapDisableSkill = ref('Thievery');
const trapDisableTier = ref<'easy' | 'moderate' | 'hard'>('moderate');
const trapCountermeasures = ref('');
const trapAttacks = ref<TrapAttackRow[]>([]);
const trapStatus = ref('');

const trapDCs = computed(() => dcsForLevel(trapLevel.value));
const trapXp = computed(() => XP_BY_LEVEL[Math.max(1, Math.min(40, trapLevel.value))] ?? 100);
const trapDamage = computed(() => DAMAGE_BY_LEVEL[Math.max(1, Math.min(30, trapLevel.value))]);
function trapAttackBonus(vs: TrapAttackRow['vs']): number {
  return trapLevel.value + (vs === 'AC' ? 5 : 3);
}

const TRAP_DRAFT_KEY = 'heroic4e_trap_draft';
function snapshotTrap() {
  return {
    name: trapName.value, level: trapLevel.value, type: trapType.value,
    flavor: trapFlavor.value, perceptionTier: trapPerceptionTier.value,
    disableSkill: trapDisableSkill.value, disableTier: trapDisableTier.value,
    countermeasures: trapCountermeasures.value, attacks: trapAttacks.value,
  };
}
function restoreTrap(p: Record<string, unknown>) {
  trapName.value = (p.name as string) || 'Untitled Trap';
  trapLevel.value = (p.level as number) || 1;
  trapType.value = p.type === 'hazard' ? 'hazard' : 'trap';
  trapFlavor.value = (p.flavor as string) || '';
  trapPerceptionTier.value = (p.perceptionTier as 'easy' | 'moderate' | 'hard') || 'moderate';
  trapDisableSkill.value = (p.disableSkill as string) || 'Thievery';
  trapDisableTier.value = (p.disableTier as 'easy' | 'moderate' | 'hard') || 'moderate';
  trapCountermeasures.value = (p.countermeasures as string) || '';
  trapAttacks.value = (p.attacks as TrapAttackRow[]) || [];
}
watch([trapName, trapLevel, trapType, trapFlavor, trapPerceptionTier, trapDisableSkill, trapDisableTier, trapCountermeasures, trapAttacks], () => {
  try { localStorage.setItem(TRAP_DRAFT_KEY, JSON.stringify(snapshotTrap())); } catch { /* fine */ }
}, { deep: true });

function addTrapAttack(): void {
  trapAttacks.value.push({
    key: Math.random().toString(36).slice(2),
    trigger: '', vs: 'Reflex', damageTier: 'medium', effect: '',
  });
}
function removeTrapAttack(key: string): void {
  const i = trapAttacks.value.findIndex(a => a.key === key);
  if (i >= 0) trapAttacks.value.splice(i, 1);
}
function newTrap(): void {
  trapId.value = null;
  trapName.value = 'Untitled Trap';
  trapFlavor.value = ''; trapCountermeasures.value = '';
  trapAttacks.value = [];
  trapStatus.value = '';
}

// ── Masterplan import (roadmap B2): .library/.masterplan → prep docs ──
const mpBusy = ref(false);
const mpInput = ref<HTMLInputElement | null>(null);
// v2 project import (monsters/encounters/story) — dialog-driven.
const mpV2Open = ref(false);
const mpV2Result = shallowRef<import('../utils/masterplanImportV2.js').MasterplanProjectV2 | null>(null);
// Foundry world import (Migration Kit phase 1, beta).
const fvBusy = ref(false);
const fvOpen = ref(false);
const fvInput = ref<HTMLInputElement | null>(null);
const fvResult = shallowRef<import('../utils/foundryImport.js').FoundryImportResult | null>(null);

function onFoundryPicked(e: Event): void {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) void importFoundry(file);
}

async function importFoundry(file: File): Promise<void> {
  if (fvBusy.value) return;
  if (!auth.currentUser) { auth.openAuthModal(); return; }
  fvBusy.value = true;
  try {
    const { parseFoundryExport } = await import('../utils/foundryImport.js');
    const json = JSON.parse(await file.text());
    fvResult.value = parseFoundryExport(json);
    fvOpen.value = true;
  } catch (err) {
    console.error('Foundry import failed:', err);
    trapStatus.value = `Import failed: ${(err as Error).message}`;
    setTimeout(() => { trapStatus.value = ''; }, 6000);
  } finally {
    fvBusy.value = false;
  }
}

function onMasterplanPicked(e: Event): void {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) void importMasterplan(file);
}

async function importMasterplan(file: File): Promise<void> {
  if (mpBusy.value) return;
  if (!auth.currentUser) { auth.openAuthModal(); return; }
  mpBusy.value = true;
  try {
    const { parseMasterplanFile } = await import('../utils/masterplanImport.js');
    const buf = new Uint8Array(await file.arrayBuffer());

    // PROJECT files get the full v2 treatment (monsters, encounters,
    // story) via a dedicated dialog; .library files keep the v1 flow.
    if (/\.masterplan$/i.test(file.name)) {
      try {
        const { parseMasterplanProjectV2 } = await import('../utils/masterplanImportV2.js');
        mpV2Result.value = parseMasterplanProjectV2(buf);
        mpV2Open.value = true;
        return;
      } catch { /* not a project after all — fall through to v1 */ }
    }

    const res = parseMasterplanFile(buf);
    const skippedNote = [
      res.skipped.creatures ? `${res.skipped.creatures} creatures` : '',
      res.skipped.magicItems ? `${res.skipped.magicItems} magic items` : '',
      res.skipped.tiles ? `${res.skipped.tiles} map tiles` : '',
    ].filter(Boolean).join(', ');
    const ok = await confirmDialog({
      title: `Import "${res.name}"?`,
      message: `Adds ${res.traps.length} trap(s)/hazard(s) and ${res.challenges.length} skill challenge(s) to your saved prep — printed stats kept verbatim.`
        + (skippedNote ? ` Not imported yet (coming later): ${skippedNote}.` : ''),
      confirmLabel: 'Import',
    });
    if (!ok) return;
    let n = 0;
    for (const t of res.traps) {
      await savePrepDoc(auth.currentUser.uid, 'trap', null, { name: t.name, payload: t as unknown as Record<string, unknown> });
      n++;
    }
    for (const cch of res.challenges) {
      await savePrepDoc(auth.currentUser.uid, 'skillChallenge', null, { name: cch.name, payload: cch.payload });
      n++;
    }
    await refreshSaved();
    trapStatus.value = `Imported ${n} from ${res.name}!`;
    setTimeout(() => { trapStatus.value = ''; }, 4000);
  } catch (err) {
    console.error('Masterplan import failed:', err);
    trapStatus.value = `Import failed: ${(err as Error).message}`;
    setTimeout(() => { trapStatus.value = ''; }, 5000);
  } finally {
    mpBusy.value = false;
  }
}

// ═══════════════════════ CLOUD SAVES ═══════════════════════

const savedEncounters = ref<SavedPrepDoc[]>([]);
const savedChallenges = ref<SavedPrepDoc[]>([]);
const savedTraps = ref<SavedPrepDoc[]>([]);
const saving = ref(false);

// (B6DEiPSb): the draft above survives a reload but the id of the saved doc it came from did not, so a
// DM who came back to a saved encounter saw "Save to Cloud" and made a second copy. Each id now lives beside its
// draft (its own key — never in the saved payload) and is confirmed against the saved list once that loads.
function idRefOf(kind: PrepKind) {
  return kind === 'encounter' ? encId : kind === 'trap' ? trapId : scId;
}
for (const kind of ['encounter', 'skillChallenge', 'trap'] as const) {
  watch(idRefOf(kind), (v) => {
    try {
      if (v) localStorage.setItem(PREP_DRAFT_ID_KEYS[kind], v);
      else localStorage.removeItem(PREP_DRAFT_ID_KEYS[kind]);
    } catch { /* fine */ }
  });
}

async function refreshSaved(): Promise<void> {
  if (!auth.currentUser) return;
  try {
    [savedEncounters.value, savedChallenges.value, savedTraps.value] = await Promise.all([
      listPrepDocs(auth.currentUser.uid, 'encounter'),
      listPrepDocs(auth.currentUser.uid, 'skillChallenge'),
      listPrepDocs(auth.currentUser.uid, 'trap'),
    ]);
    // A restored id whose doc is gone (deleted from the campaign page, or another account on this browser) is let
    // go: saving then makes a new encounter, as the button says.
    encId.value = confirmDraftDocId(encId.value, savedEncounters.value);
    scId.value = confirmDraftDocId(scId.value, savedChallenges.value);
    trapId.value = confirmDraftDocId(trapId.value, savedTraps.value);
  } catch (e) { console.warn('load saved prep failed:', e); }
}

async function saveCurrent(kind: 'encounter' | 'skillChallenge' | 'trap'): Promise<void> {
  if (!auth.currentUser) { auth.openAuthModal(); return; }
  saving.value = true;
  try {
    if (kind === 'encounter') {
      encId.value = await savePrepDoc(auth.currentUser.uid, kind, encId.value, {
        name: encName.value.trim() || 'Untitled Encounter', payload: snapshotEncounter(),
      });
      encStatus.value = 'Saved!';
      setTimeout(() => { encStatus.value = ''; }, 2000);
    } else if (kind === 'trap') {
      trapId.value = await savePrepDoc(auth.currentUser.uid, kind, trapId.value, {
        name: trapName.value.trim() || 'Untitled Trap', payload: snapshotTrap(),
      });
      trapStatus.value = 'Saved!';
      setTimeout(() => { trapStatus.value = ''; }, 2000);
    } else {
      scId.value = await savePrepDoc(auth.currentUser.uid, kind, scId.value, {
        name: scName.value.trim() || 'Untitled Skill Challenge', payload: snapshotChallenge(),
      });
      scStatus.value = 'Saved!';
      setTimeout(() => { scStatus.value = ''; }, 2000);
    }
    await refreshSaved();
  } catch (e) {
    console.error(e);
    (kind === 'encounter' ? encStatus : kind === 'trap' ? trapStatus : scStatus).value = 'Save failed.';
  } finally {
    saving.value = false;
  }
}

function loadSaved(docItem: SavedPrepDoc): void {
  if (docItem.kind === 'encounter') {
    restoreEncounter(docItem.payload);
    encId.value = docItem.id;
    tab.value = 'encounter';
  } else if (docItem.kind === 'trap') {
    restoreTrap(docItem.payload);
    trapId.value = docItem.id;
    tab.value = 'trap';
  } else {
    restoreChallenge(docItem.payload);
    scId.value = docItem.id;
    tab.value = 'skill';
  }
}

/** Load a saved doc as a fresh COPY — the template workflow. Without it,
 *  loading + saving silently overwrote the original (no way to fork a
 *  base encounter into variants). */
function duplicateSaved(docItem: SavedPrepDoc): void {
  if (docItem.kind === 'encounter') {
    restoreEncounter(docItem.payload);
    encId.value = null;
    encName.value = `${docItem.name} (copy)`;
    tab.value = 'encounter';
  } else if (docItem.kind === 'trap') {
    restoreTrap(docItem.payload);
    trapId.value = null;
    trapName.value = `${docItem.name} (copy)`;
    tab.value = 'trap';
  } else {
    restoreChallenge(docItem.payload);
    scId.value = null;
    scName.value = `${docItem.name} (copy)`;
    tab.value = 'skill';
  }
}

/** Save the CURRENT roster as a new doc, leaving the loaded original alone. */
async function saveAsCopy(kind: 'encounter' | 'skillChallenge' | 'trap'): Promise<void> {
  if (kind === 'encounter') { encId.value = null; encName.value = `${encName.value.trim() || 'Untitled Encounter'} (copy)`; }
  else if (kind === 'trap') { trapId.value = null; trapName.value = `${trapName.value.trim() || 'Untitled Trap'} (copy)`; }
  else { scId.value = null; scName.value = `${scName.value.trim() || 'Untitled Skill Challenge'} (copy)`; }
  await saveCurrent(kind);
}

async function deleteSaved(docItem: SavedPrepDoc): Promise<void> {
  await deletePrepDoc(docItem.kind, docItem.id);
  if (docItem.kind === 'encounter' && encId.value === docItem.id) encId.value = null;
  if (docItem.kind === 'skillChallenge' && scId.value === docItem.id) scId.value = null;
  if (docItem.kind === 'trap' && trapId.value === docItem.id) trapId.value = null;
  await refreshSaved();
}

function printSheet(): void { window.print(); }

onMounted(async () => {
  try {
    const d = localStorage.getItem(DRAFT_KEY);
    if (d) { restoreEncounter(JSON.parse(d)); encId.value = readDraftDocId(localStorage.getItem(PREP_DRAFT_ID_KEYS.encounter)); }
    const s = localStorage.getItem(SC_DRAFT_KEY);
    if (s) { restoreChallenge(JSON.parse(s)); scId.value = readDraftDocId(localStorage.getItem(PREP_DRAFT_ID_KEYS.skillChallenge)); }
    const t = localStorage.getItem(TRAP_DRAFT_KEY);
    if (t) { restoreTrap(JSON.parse(t)); trapId.value = readDraftDocId(localStorage.getItem(PREP_DRAFT_ID_KEYS.trap)); }
  } catch { /* fresh start */ }
  if (auth.isSignedIn) { refreshSaved(); loadHomebrewMonsters(); }

  // "Open" from the campaign's Encounter Library: ?open=encounter:<id> loads that saved doc WITH its id, so Save
  // updates it rather than making a copy.
  const open = parsePrepOpenQuery(route.query.open);
  if (open) {
    const newQuery = { ...route.query };
    delete newQuery.open;
    await router.replace({ query: newQuery });
    if (!auth.isAuthReady) {
      await new Promise<void>((resolve) => {
        const stop = watch(() => auth.isAuthReady, (v) => { if (v) { stop(); resolve(); } });
      });
    }
    try {
      const docItem = await getPrepDoc(open.kind, open.id);
      if (docItem && auth.currentUser && docItem.ownerUid === auth.currentUser.uid) loadSaved(docItem);
      else toast.error('That saved encounter could not be opened.');
    } catch {
      toast.error('That saved encounter could not be opened.');
    }
  }

  // "Add to Encounter" deep link from the compendium (entry pages and the
  // pinboard's bulk send): ?addMonster=<entryId>[,<entryId>…]. Runs AFTER
  // the draft restore so the new rows append to the roster in progress.
  // Clear the query before any other navigation — a remount with the param
  // still present would add every monster a second time (the ?addEquip=
  // lesson from BuilderPage).
  const addMonster = route.query.addMonster;
  if (addMonster && typeof addMonster === 'string') {
    tab.value = 'encounter';
    const ids = addMonster.split(',').filter(Boolean).slice(0, 30);
    const newQuery = { ...route.query };
    delete newQuery.addMonster;
    await router.replace({ query: newQuery });
    const { loadCompendiumMonster } = await import('../utils/compendiumMonster.js');
    const addedNames: string[] = [];
    let failed = 0;
    for (const id of ids) {
      const m = await loadCompendiumMonster(id);
      if (m) { addFromCompendium(m); addedNames.push(m.name); }
      else failed++;
    }
    if (addedNames.length === 1) toast.success(`Added ${addedNames[0]} to the encounter`);
    else if (addedNames.length > 1) toast.success(`Added ${addedNames.length} monsters to the encounter`);
    if (failed > 0) toast.error(`${failed} ${failed === 1 ? 'entry' : 'entries'} couldn't be added (not a readable monster stat block)`);
  }
});
watch(() => auth.isSignedIn, (v) => { if (v) { refreshSaved(); loadHomebrewMonsters(); } });
</script>

<template>
  <div class="prep-page">
    <header class="prep-header">
      <h1>DM Prep Tools</h1>
      <div class="prep-tabs" role="tablist">
        <button role="tab" class="prep-tab" :class="{ active: tab === 'encounter' }" :aria-selected="tab === 'encounter'" @click="tab = 'encounter'"><UiGlyph name="swords" /> Encounter Builder</button>
        <button role="tab" class="prep-tab" :class="{ active: tab === 'skill' }" :aria-selected="tab === 'skill'" @click="tab = 'skill'"><UiGlyph name="dices" /> Skill Challenge Builder</button>
        <button role="tab" class="prep-tab" :class="{ active: tab === 'trap' }" :aria-selected="tab === 'trap'" @click="tab = 'trap'"><UiGlyph name="skull" /> Trap Designer</button>
        <button role="tab" class="prep-tab" :class="{ active: tab === 'loot' }" :aria-selected="tab === 'loot'" @click="tab = 'loot'"><UiGlyph name="coins" /> Loot Roller</button>
      </div>
    </header>

    <!-- ═════════════ ENCOUNTER TAB ═════════════ -->
    <div v-if="tab === 'encounter'" class="prep-layout">
      <main class="prep-main print-sheet">
        <div class="sheet-head">
          <input v-model="encName" class="name-input" maxlength="80" aria-label="Encounter name" />
          <div class="head-actions no-print">
            <button class="btn" @click="newEncounter">New</button>
            <button class="btn" @click="printSheet">Print</button>
            <button class="btn" title="Print the full monster statblocks, packed onto as few pages as possible" :disabled="roster.length === 0" @click="printStatblocks">Print Statblocks</button>
            <button class="btn btn--primary" :disabled="saving" @click="saveCurrent('encounter')">
              {{ saving ? 'Saving…' : (encId ? 'Save' : 'Save to Cloud') }}
            </button>
            <button v-if="encId" class="btn btn--ghost" :disabled="saving" title="Save as a new encounter, leaving the original untouched" @click="saveAsCopy('encounter')">
              Save as Copy
            </button>
            <span v-if="encStatus" class="status">{{ encStatus }}</span>
          </div>
        </div>

        <!-- The hallway to the table was invisible (skeptic gauntlet):
             saved encounters load straight into the VTT, but nothing here
             said so. -->
        <p class="table-hint no-print">
          Saved encounters are ready for the table: open your campaign's
          <b>VTT → Encounter panel</b> to place these monsters as tokens
          with their stat blocks attached, roll initiative, and play.
        </p>

        <!-- Party + budget -->
        <section class="panel">
          <div class="party-row">
            <label>Party size
              <input type="number" min="1" max="8" v-model.number="partySize" />
            </label>
            <label>Party level
              <input type="number" min="1" max="30" v-model.number="partyLevel" />
            </label>
            <div class="budget-nums">
              <span>Easy <b>{{ budget.easy.toLocaleString() }}</b></span>
              <span>Standard <b>{{ budget.standard.toLocaleString() }}</b></span>
              <span>Hard <b>{{ budget.hard.toLocaleString() }}</b></span>
            </div>
          </div>
          <div class="budget-bar" :title="`${totalXp.toLocaleString()} XP of ${budget.standard.toLocaleString()} standard`">
            <div class="budget-fill" :style="{ width: Math.min(100, budgetPercent) + '%', background: DIFFICULTY_COLORS[difficulty] }" />
          </div>
          <div class="budget-line">
            <span class="difficulty-chip" :style="{ borderColor: DIFFICULTY_COLORS[difficulty], color: DIFFICULTY_COLORS[difficulty] }">
              {{ DIFFICULTY_LABELS[difficulty] }}
            </span>
            <span class="total-xp">{{ totalXp.toLocaleString() }} XP ({{ budgetPercent }}% of standard)</span>
          </div>
          <p v-for="w in levelWarnings" :key="w" class="level-warning"><UiGlyph name="triangle-alert" /> {{ w }}</p>
        </section>

        <!-- Roster -->
        <section class="panel">
          <div class="panel-title">Monsters</div>
          <table v-if="roster.length" class="roster-table">
            <thead><tr><th>Name</th><th>Lvl</th><th>Role</th><th>XP</th><th>Qty</th><th>Total</th><th class="no-print"></th></tr></thead>
            <tbody>
              <tr v-for="r in roster" :key="r.key">
                <td><input v-if="r.source === 'custom'" v-model="r.name" class="cell-input" /><template v-else>{{ r.name }}</template></td>
                <td>
                  <input v-if="r.source === 'custom'" type="number" min="1" max="40" v-model.number="r.level" class="cell-input cell-num" @change="recalcRowXp(r)" />
                  <template v-else>{{ r.level }}</template>
                </td>
                <td>
                  <select v-if="r.source === 'custom'" v-model="r.groupRole" class="cell-input" @change="recalcRowXp(r)">
                    <option value="minion">Minion</option><option value="standard">Standard</option>
                    <option value="elite">Elite</option><option value="solo">Solo</option>
                  </select>
                  <template v-else>{{ [r.ally ? 'ally' : '', r.groupRole !== 'standard' ? r.groupRole : '', r.role].filter(Boolean).join(' ') || 'standard' }}</template>
                  <button
                    class="ally-chip no-print"
                    :class="{ on: r.ally }"
                    :title="r.ally ? 'Fights WITH the party (no XP) — click to make it an enemy again' : 'Make this an ally: it fights with the party, is worth no XP, and joins initiative when placed at the table'"
                    @click="toggleRowAlly(r)"
                  >{{ r.ally ? 'Ally ✓' : 'Ally' }}</button>
                </td>
                <td class="num">{{ r.ally ? '—' : r.xp.toLocaleString() }}</td>
                <td>
                  <div class="qty-controls">
                    <button class="qty-btn no-print" @click="r.qty = Math.max(1, r.qty - 1)">−</button>
                    <span class="qty">{{ r.qty }}</span>
                    <button class="qty-btn no-print" @click="r.qty += 1">+</button>
                  </div>
                </td>
                <td class="num"><b>{{ r.ally ? '—' : (r.xp * r.qty).toLocaleString() }}</b></td>
                <td class="no-print"><button class="row-x" title="Remove" @click="removeRow(r.key)">✕</button></td>
              </tr>
            </tbody>
          </table>
          <p v-else class="empty-hint">No monsters yet — search the compendium, pick from your homebrew, or add a custom row.</p>
          <button class="btn no-print" @click="addCustomRow">+ Custom monster</button>
        </section>

        <!-- Notes -->
        <section class="panel">
          <div class="panel-title">Encounter notes</div>
          <p class="notes-hint no-print">Saved with the encounter and shown in the Encounter Tracker when you import it there.</p>
          <label class="notes-label" for="enc-tactics">Tactics</label>
          <textarea id="enc-tactics" v-model="encTactics" rows="3" class="notes" data-testid="enc-tactics" placeholder="How the monsters fight — who opens, who guards whom, when they flee…" />
          <label class="notes-label" for="enc-terrain">Terrain and features</label>
          <textarea id="enc-terrain" v-model="encTerrain" rows="3" class="notes" data-testid="enc-terrain" placeholder="Obstacles, hazards, things to interact with — the rubble, the brazier, the lever that opens the pit…" />
          <label class="notes-label" for="enc-notes">Notes</label>
          <textarea id="enc-notes" v-model="encNotes" rows="3" class="notes" placeholder="Read-aloud text, treasure, anything else…" />
        </section>

        <!-- 0.8.367 (ohCi0atm): the encounter's map, starting squares and notes pinned to squares. -->
        <EncounterMapPlanner v-model:plan="encMap" class="no-print" :rows="planRows" :uid="auth.currentUser?.uid ?? null" />
      </main>

      <aside class="prep-side no-print">
        <!-- Random encounter generator -->
        <section class="panel">
          <button class="panel-title gen-title" :aria-expanded="genOpen" @click="genOpen = !genOpen">
            <UiGlyph name="dices" /> Random Encounter <span class="gen-arrow">{{ genOpen ? '▾' : '▸' }}</span>
          </button>
          <template v-if="genOpen">
            <div class="gen-row">
              <label class="gen-label">Difficulty</label>
              <select v-model="genDifficulty" class="gen-select">
                <option value="easy">Easy ({{ budget.easy.toLocaleString() }} XP)</option>
                <option value="standard">Standard ({{ budget.standard.toLocaleString() }} XP)</option>
                <option value="hard">Hard ({{ budget.hard.toLocaleString() }} XP)</option>
              </select>
            </div>
            <div class="gen-row">
              <label class="gen-label">Contents</label>
              <select v-model="genType" class="gen-select">
                <option value="monsters">Monsters only</option>
                <option value="mixed">Monsters + a trap</option>
                <option value="traps">Traps &amp; hazards only</option>
              </select>
            </div>
            <div class="gen-chips" v-if="genType !== 'traps'">
              <span class="gen-label">Mix</span>
              <button
                v-for="g in GEN_GROUP_ROLES" :key="g" type="button"
                class="gen-chip" :class="{ on: genGroupRoles.includes(g) }"
                @click="genGroupRoles = toggleIn(genGroupRoles, g)"
              >{{ g }}</button>
            </div>
            <div class="gen-chips" v-if="genType !== 'traps'">
              <span class="gen-label">Roles</span>
              <button
                v-for="r in GEN_ROLES" :key="r" type="button"
                class="gen-chip" :class="{ on: genRoles.includes(r) }"
                @click="genRoles = toggleIn(genRoles, r)"
              >{{ r }}</button>
            </div>
            <button class="btn btn--primary gen-go" :disabled="generating" @click="generateEncounter">
              <UiGlyph v-if="!generating" name="dices" /> {{ generating ? 'Rolling…' : (roster.length > 0 ? 'Reroll encounter' : 'Generate encounter') }}
            </button>
            <p class="empty-hint">Built for {{ partySize }} PCs at level {{ partyLevel }}. Rolls real stat blocks from your enabled sources.</p>
          </template>
        </section>

        <!-- Add monsters -->
        <section class="panel">
          <div class="panel-title">Add from Compendium</div>
          <form class="search-row" @submit.prevent="searchMonsters">
            <input v-model="monsterQuery" placeholder="Search monsters…" />
            <button class="btn" :disabled="monsterSearching">{{ monsterSearching ? '…' : 'Search' }}</button>
          </form>
          <div class="mfilter-row">
            <label class="mfilter-lvl">Lvl
              <input v-model.number="levelMin" type="number" min="1" max="40" placeholder="–" @change="searchMonsters" />
              –
              <input v-model.number="levelMax" type="number" min="1" max="40" placeholder="–" @change="searchMonsters" />
            </label>
            <select v-model="groupRoleFilter" class="mfilter-group" aria-label="Filter by monster kind">
              <option value="">Any kind</option>
              <option value="standard">Standard</option>
              <option value="minion">Minion</option>
              <option value="elite">Elite</option>
              <option value="solo">Solo</option>
            </select>
            <button
              type="button"
              class="mfilter-chip"
              :class="{ on: pinnedOnly }"
              title="Only monsters you've pinned (★) in the compendium"
              @click="pinnedOnly = !pinnedOnly"
            >★ Pinned</button>
            <select
              v-if="monsterCollections.length"
              v-model="collectionFilter"
              class="mfilter-group"
              aria-label="Load monsters from a collection"
              title="Pull every monster from one of your collections"
              @change="collectionFilter ? loadCollectionMonsters() : undefined"
            >
              <option value="">From collection…</option>
              <option v-for="c in monsterCollections" :key="c.id" :value="c.id">{{ c.name }}</option>
            </select>
          </div>
          <div class="mfilter-roles">
            <button
              v-for="r in MONSTER_ROLES"
              :key="r"
              type="button"
              class="mfilter-chip"
              :class="{ on: roleFilters.has(r) }"
              @click="toggleRoleFilter(r)"
            >{{ r }}</button>
          </div>
          <p v-if="monsterResults.length && !filteredMonsterResults.length" class="mfilter-empty">
            No matches with these filters — widen the level range or clear a role.
          </p>
          <ul v-if="filteredMonsterResults.length" class="pick-list">
            <li v-for="m in filteredMonsterResults" :key="m.id">
              <button class="pick" @click="addFromCompendium(m)">
                <span class="pick-name">{{ m.name }}</span>
                <span class="pick-meta">Lvl {{ m.level }} {{ m.groupRole !== 'standard' ? m.groupRole : '' }} {{ m.role }} · {{ (m.xp || calculateXP(m.level, m.groupRole)).toLocaleString() }} XP</span>
              </button>
            </li>
          </ul>
        </section>

        <section class="panel">
          <div class="panel-title">Your Homebrew Monsters</div>
          <p v-if="!auth.isSignedIn" class="empty-hint">Sign in to use monsters you built.</p>
          <p v-else-if="homebrewMonsters.length === 0" class="empty-hint">No builder monsters or companions in your packs yet — make one in the Monster Builder.</p>
          <ul v-else class="pick-list">
            <li v-for="(m, i) in homebrewMonsters" :key="i">
              <button class="pick" @click="addRow({ name: m.name, level: m.level, groupRole: m.groupRole, role: m.role, xp: m.xp, source: 'homebrew', monsterData: m.monsterData, ...(m.ally ? { ally: true } : {}), ...(m.size ? { size: m.size } : {}) })">
                <span class="pick-name">{{ m.name }}</span>
                <span class="pick-meta">Lvl {{ m.level }} {{ m.groupRole !== 'standard' ? m.groupRole : '' }} {{ m.role }} · {{ m.ally ? 'companion / ally · no XP' : `${m.xp.toLocaleString()} XP` }}</span>
              </button>
            </li>
          </ul>
        </section>

        <section v-if="auth.isSignedIn" class="panel">
          <div class="panel-title">Saved Encounters</div>
          <p v-if="savedEncounters.length === 0" class="empty-hint">Nothing saved yet.</p>
          <ul class="saved-list">
            <li v-for="d in savedEncounters" :key="d.id" :class="{ editing: d.id === encId }" :title="d.id === encId ? 'Open now: Save updates this one' : undefined">
              <button class="saved-name" @click="loadSaved(d)">{{ d.name }}</button>
              <button class="row-x" title="Load as a copy (template)" @click="duplicateSaved(d)">⧉</button>
              <button class="row-x" title="Delete" @click="deleteSaved(d)">✕</button>
            </li>
          </ul>
        </section>
      </aside>
    </div>

    <!-- ═════════════ SKILL CHALLENGE TAB ═════════════ -->
    <div v-else-if="tab === 'skill'" class="prep-layout">
      <main class="prep-main print-sheet">
        <div class="sheet-head">
          <input v-model="scName" class="name-input" maxlength="80" aria-label="Skill challenge name" />
          <div class="head-actions no-print">
            <button class="btn" @click="newChallenge">New</button>
            <button class="btn" @click="printSheet">Print</button>
            <button class="btn btn--primary" :disabled="saving" @click="saveCurrent('skillChallenge')">
              {{ saving ? 'Saving…' : (scId ? 'Save' : 'Save to Cloud') }}
            </button>
            <span v-if="scStatus" class="status">{{ scStatus }}</span>
          </div>
        </div>

        <section class="panel">
          <div class="party-row">
            <label>Level
              <input type="number" min="1" max="30" v-model.number="scLevel" />
            </label>
            <label>Complexity
              <select v-model.number="scComplexity">
                <option v-for="c in 5" :key="c" :value="c">{{ c }}</option>
              </select>
            </label>
            <div class="budget-nums">
              <span>Needs <b>{{ scTarget }} successes</b> before <b>3 failures</b></span>
              <span>XP <b>{{ scXp.toLocaleString() }}</b></span>
            </div>
          </div>
          <div class="budget-line dc-line">
            <span class="dc-chip">Easy DC {{ scDCs.easy }}</span>
            <span class="dc-chip">Moderate DC {{ scDCs.moderate }}</span>
            <span class="dc-chip">Hard DC {{ scDCs.hard }}</span>
          </div>
        </section>

        <section class="panel">
          <div class="panel-title">Goal</div>
          <textarea v-model="scGoal" rows="2" class="notes" placeholder="What the party is trying to accomplish, and the stakes…" />
        </section>

        <section class="panel">
          <div class="panel-title">Primary Skills <span class="title-hint">(count toward successes)</span></div>
          <div v-for="s in primarySkills" :key="s.key" class="skill-row">
            <select v-model="s.skill" class="cell-input">
              <option v-for="name in SKILL_NAMES" :key="name" :value="name">{{ name }}</option>
            </select>
            <select v-model="s.tier" class="cell-input">
              <option value="easy">Easy (DC {{ scDCs.easy }})</option>
              <option value="moderate">Moderate (DC {{ scDCs.moderate }})</option>
              <option value="hard">Hard (DC {{ scDCs.hard }})</option>
            </select>
            <input v-model="s.note" class="cell-input skill-note" placeholder="How this skill helps…" />
            <button class="row-x no-print" @click="removeSkill(primarySkills, s.key)">✕</button>
          </div>
          <button class="btn no-print" @click="addSkill(primarySkills)">+ Primary skill</button>
        </section>

        <section class="panel">
          <div class="panel-title">Secondary Skills <span class="title-hint">(assist — grant bonuses, don't count)</span></div>
          <div v-for="s in secondarySkills" :key="s.key" class="skill-row">
            <select v-model="s.skill" class="cell-input">
              <option v-for="name in SKILL_NAMES" :key="name" :value="name">{{ name }}</option>
            </select>
            <select v-model="s.tier" class="cell-input">
              <option value="easy">Easy (DC {{ scDCs.easy }})</option>
              <option value="moderate">Moderate (DC {{ scDCs.moderate }})</option>
              <option value="hard">Hard (DC {{ scDCs.hard }})</option>
            </select>
            <input v-model="s.note" class="cell-input skill-note" placeholder="What a success grants…" />
            <button class="row-x no-print" @click="removeSkill(secondarySkills, s.key)">✕</button>
          </div>
          <button class="btn no-print" @click="addSkill(secondarySkills, 'easy')">+ Secondary skill</button>
        </section>

        <div class="outcome-grid">
          <section class="panel">
            <div class="panel-title">On Success</div>
            <textarea v-model="scSuccess" rows="3" class="notes" placeholder="What the party earns…" />
          </section>
          <section class="panel">
            <div class="panel-title">On Failure</div>
            <textarea v-model="scFailure" rows="3" class="notes" placeholder="Consequences — failure should move the story, not stop it…" />
          </section>
        </div>
      </main>

      <aside class="prep-side no-print">
        <section v-if="auth.isSignedIn" class="panel">
          <div class="panel-title">Saved Skill Challenges</div>
          <p v-if="savedChallenges.length === 0" class="empty-hint">Nothing saved yet.</p>
          <ul class="saved-list">
            <li v-for="d in savedChallenges" :key="d.id" :class="{ editing: d.id === scId }" :title="d.id === scId ? 'Open now: Save updates this one' : undefined">
              <button class="saved-name" @click="loadSaved(d)">{{ d.name }}</button>
              <button class="row-x" title="Load as a copy (template)" @click="duplicateSaved(d)">⧉</button>
              <button class="row-x" title="Delete" @click="deleteSaved(d)">✕</button>
            </li>
          </ul>
        </section>
        <section v-else class="panel">
          <p class="empty-hint">Sign in to save skill challenges to the cloud. Your work is kept as a local draft meanwhile.</p>
        </section>
      </aside>
    </div>

    <!-- ═════════════ TRAP TAB ═════════════ -->
    <div v-else-if="tab === 'trap'" class="prep-layout">
      <main class="prep-main print-sheet">
        <div class="sheet-head">
          <input v-model="trapName" class="name-input" maxlength="80" aria-label="Trap name" />
          <div class="head-actions no-print">
            <button class="btn" @click="newTrap">New</button>
            <button class="btn" @click="printSheet">Print</button>
            <button class="btn btn--primary" :disabled="saving" @click="saveCurrent('trap')">
              {{ saving ? 'Saving…' : (trapId ? 'Save' : 'Save to Cloud') }}
            </button>
            <button class="btn" :disabled="mpBusy" title="Import traps & skill challenges from a Masterplan .library or .masterplan file" @click="mpInput?.click()">
              <UiGlyph v-if="!(mpBusy)" name="arrow-up" /> {{ mpBusy ? 'Importing…' : 'Masterplan' }}
            </button>
            <input ref="mpInput" type="file" accept=".library,.masterplan" style="display: none" @change="onMasterplanPicked" />
            <MasterplanImportDialog v-model="mpV2Open" :result="mpV2Result" @imported="refreshSaved" />
            <button class="btn" :disabled="fvBusy" title="Import a Foundry VTT world export (beta) — run the export macro from the guide inside your world first" @click="fvInput?.click()">
              <UiGlyph v-if="!(fvBusy)" name="arrow-up" /> {{ fvBusy ? 'Importing…' : 'Foundry (beta)' }}
            </button>
            <input ref="fvInput" type="file" accept=".json" style="display: none" @change="onFoundryPicked" />
            <FoundryImportDialog v-model="fvOpen" :result="fvResult" @imported="refreshSaved" />
            <span v-if="trapStatus" class="status">{{ trapStatus }}</span>
          </div>
        </div>

        <section class="panel">
          <div class="party-row">
            <label>Level
              <input type="number" min="1" max="30" v-model.number="trapLevel" />
            </label>
            <label>Type
              <select v-model="trapType">
                <option value="trap">Trap</option>
                <option value="hazard">Hazard</option>
              </select>
            </label>
            <div class="budget-nums">
              <span class="trap-kind-line">{{ trapType === 'trap' ? 'Trap' : 'Hazard' }} · Level {{ trapLevel }}</span>
              <span>XP <b>{{ trapXp.toLocaleString() }}</b> (one standard monster)</span>
            </div>
          </div>
          <div class="budget-line dc-line">
            <span class="dc-chip">Attack +{{ trapLevel + 5 }} vs AC</span>
            <span class="dc-chip">+{{ trapLevel + 3 }} vs Fort/Ref/Will</span>
            <span class="dc-chip">Dmg {{ trapDamage.low }} / {{ trapDamage.medium }} / {{ trapDamage.high }}</span>
          </div>
        </section>

        <section class="panel">
          <div class="panel-title">Description</div>
          <textarea v-model="trapFlavor" rows="2" class="notes" placeholder="What the party sees the round it triggers…" />
        </section>

        <section class="panel">
          <div class="panel-title">Detect &amp; Disable</div>
          <div class="trap-dc-row">
            <label>Perception
              <select v-model="trapPerceptionTier">
                <option value="easy">Easy (DC {{ trapDCs.easy }})</option>
                <option value="moderate">Moderate (DC {{ trapDCs.moderate }})</option>
                <option value="hard">Hard (DC {{ trapDCs.hard }})</option>
              </select>
            </label>
            <label>Disable with
              <select v-model="trapDisableSkill">
                <option v-for="name in SKILL_NAMES" :key="name" :value="name">{{ name }}</option>
              </select>
            </label>
            <label>Disable DC
              <select v-model="trapDisableTier">
                <option value="easy">Easy (DC {{ trapDCs.easy }})</option>
                <option value="moderate">Moderate (DC {{ trapDCs.moderate }})</option>
                <option value="hard">Hard (DC {{ trapDCs.hard }})</option>
              </select>
            </label>
          </div>
        </section>

        <section class="panel">
          <div class="panel-title">Attacks <span class="title-hint">(bonus and damage stay on-math as the level changes)</span></div>
          <div v-for="a in trapAttacks" :key="a.key" class="trap-attack">
            <div class="trap-attack-grid">
              <input v-model="a.trigger" class="cell-input trap-trigger" placeholder="Trigger — a creature enters the marked square…" />
              <select v-model="a.vs" class="cell-input">
                <option value="AC">vs AC (+{{ trapLevel + 5 }})</option>
                <option value="Fortitude">vs Fortitude (+{{ trapLevel + 3 }})</option>
                <option value="Reflex">vs Reflex (+{{ trapLevel + 3 }})</option>
                <option value="Will">vs Will (+{{ trapLevel + 3 }})</option>
              </select>
              <select v-model="a.damageTier" class="cell-input">
                <option value="low">Low ({{ trapDamage.low }})</option>
                <option value="medium">Medium ({{ trapDamage.medium }})</option>
                <option value="high">High ({{ trapDamage.high }})</option>
                <option value="none">No damage (effect only)</option>
              </select>
              <button class="row-x no-print" @click="removeTrapAttack(a.key)">✕</button>
            </div>
            <input v-model="a.effect" class="cell-input trap-effect" placeholder="Rider — and the target falls prone / ongoing 5 fire (save ends)…" />
            <div class="trap-attack-line">
              <UiGlyph name="skull" /> <b>+{{ a.bonusOverride ?? trapAttackBonus(a.vs) }} vs {{ a.vs }}</b> ·
              <template v-if="a.hitText">Hit: <b>{{ a.hitText }}</b>{{ a.effect ? ` — ${a.effect}` : '' }}</template>
              <template v-else-if="a.damageTier === 'none'">Hit: <b>{{ a.effect || 'no damage — effect only' }}</b></template>
              <template v-else>Hit: <b>{{ trapDamage[a.damageTier] }}</b> damage{{ a.effect ? ` — ${a.effect}` : '' }}</template>
              <span v-if="a.bonusOverride != null" class="title-hint">(printed values)</span>
            </div>
          </div>
          <button class="btn no-print" @click="addTrapAttack">+ Attack</button>
        </section>

        <section class="panel">
          <div class="panel-title">Countermeasures</div>
          <textarea v-model="trapCountermeasures" rows="3" class="notes" placeholder="Athletics DC {{ trapDCs.moderate }} to jump the pit · attacking the mechanism (AC {{ trapLevel + 5 }}, 40 hp) jams it · a disabled trap can be re-armed…" />
        </section>
      </main>

      <aside class="prep-side no-print">
        <section v-if="auth.isSignedIn" class="panel">
          <div class="panel-title">Saved Traps &amp; Hazards</div>
          <p v-if="savedTraps.length === 0" class="empty-hint">Nothing saved yet.</p>
          <ul class="saved-list">
            <li v-for="d in savedTraps" :key="d.id" :class="{ editing: d.id === trapId }" :title="d.id === trapId ? 'Open now: Save updates this one' : undefined">
              <button class="saved-name" @click="loadSaved(d)">{{ d.name }}</button>
              <button class="row-x" title="Load as a copy (template)" @click="duplicateSaved(d)">⧉</button>
              <button class="row-x" title="Delete" @click="deleteSaved(d)">✕</button>
            </li>
          </ul>
        </section>
        <section v-else class="panel">
          <p class="empty-hint">Sign in to save traps to the cloud. Your work is kept as a local draft meanwhile.</p>
        </section>
        <section class="panel">
          <div class="panel-title">Trap math crib</div>
          <p class="empty-hint">A trap is worth one standard monster of its level in the XP budget. Elite-feeling trap? Double the XP and give it two attacks. Countermeasures should always exist — a trap with no answer is a tax, not a scene.</p>
        </section>
      </aside>
    </div>

    <!-- ═════════════ LOOT TAB ═════════════ -->
    <div v-else class="prep-layout prep-layout--single">
      <LootRoller :initial-level="partyLevel" :party-size="partySize" />
    </div>
  </div>
</template>

<style scoped>
.prep-page { max-width: 1180px; margin: 0 auto; padding: 20px 16px 48px; }
.prep-header { display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap; margin-bottom: 16px; }
.prep-header h1 { margin: 0; font-size: var(--text-xl); }
.prep-tabs { display: flex; gap: 6px; flex-wrap: wrap; }

/* Trap designer */
.trap-dc-row { display: flex; gap: 14px; flex-wrap: wrap; }
.trap-dc-row label { display: flex; flex-direction: column; gap: 4px; font-size: var(--text-sm); color: var(--text-secondary); }
.trap-attack { border: 1px solid var(--border-primary); border-radius: var(--border-radius); padding: 8px; margin-bottom: 8px; display: flex; flex-direction: column; gap: 6px; }
.trap-attack-grid { display: grid; grid-template-columns: minmax(0, 1fr) auto auto auto; gap: 6px; align-items: center; }
.trap-trigger { min-width: 0; }
.trap-effect { width: 100%; }
.trap-attack-line { font-size: var(--text-base); color: var(--text-secondary); }
.trap-kind-line { font-weight: 600; }
@media (max-width: 640px) { .trap-attack-grid { grid-template-columns: 1fr 1fr; } .trap-trigger { grid-column: 1 / -1; } }

/* Random encounter generator */
.gen-title {
  display: flex; align-items: center; justify-content: space-between; width: 100%;
  background: none; border: none; cursor: pointer; padding: 0;
  font: inherit; color: inherit; font-weight: 600; text-align: left;
}
.gen-arrow { opacity: 0.6; font-size: 0.85em; }
.gen-row { display: flex; align-items: center; gap: 8px; margin-top: 8px; }
.gen-label { font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.04em; opacity: 0.65; min-width: 62px; }
.gen-select {
  flex: 1; padding: 5px 8px; border-radius: var(--border-radius);
  border: 1px solid var(--border-primary); background: var(--bg-primary); color: inherit;
}
.gen-chips { display: flex; flex-wrap: wrap; align-items: center; gap: 5px; margin-top: 8px; }
.gen-chip {
  padding: 3px 9px; border-radius: 999px; font-size: var(--text-xs); cursor: pointer;
  border: 1px solid var(--border-primary); background: transparent; color: inherit; opacity: 0.55;
}
.gen-chip.on { opacity: 1; border-color: var(--accent, #7c5cff); background: color-mix(in srgb, var(--accent, #7c5cff) 18%, transparent); }
.gen-go { width: 100%; margin-top: 10px; }
.prep-layout--single { display: block; }
.prep-tab {
  padding: 7px 14px; border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius-md);
  background: none; color: var(--text-secondary, #aaa); font-size: var(--text-base); font-weight: 600; cursor: pointer;
}
.prep-tab.active { border-color: var(--accent-gold, #c4a35a); color: var(--accent-gold, #c4a35a); background: rgba(196,163,90,0.08); }

.prep-layout { display: grid; grid-template-columns: 1fr 320px; gap: 16px; align-items: start; }
.prep-main { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.prep-side { display: flex; flex-direction: column; gap: 12px; position: sticky; top: 12px; }

.sheet-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.table-hint {
  margin: 8px 0 0;
  font-size: var(--text-xs);
  color: var(--text-muted, #9a9a9a);
}
.table-hint b { color: var(--text-secondary, #c0c0c0); }
.name-input {
  flex: 1; min-width: 220px; font-size: var(--text-lg); font-weight: 700;
  padding: 8px 12px; background: var(--bg-surface, #191c22);
  border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius-md); color: var(--text-primary, #e8e8e8);
}
.head-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }

/* Add-from-compendium filters */
.mfilter-row { display: flex; gap: 8px; align-items: center; margin-top: 6px; flex-wrap: wrap; }
.mfilter-lvl { display: flex; gap: 4px; align-items: center; font-size: var(--text-xs); color: var(--text-muted, #8b90a0); }
.mfilter-lvl input {
  width: 44px; padding: 3px 6px; font-size: var(--text-sm);
  background: var(--bg-primary, #12141a); border: 1px solid var(--border-primary, #2a2d35);
  border-radius: var(--border-radius); color: var(--text-primary, #e6e8ee);
}
.mfilter-group {
  padding: 3px 6px; font-size: var(--text-sm);
  background: var(--bg-primary, #12141a); border: 1px solid var(--border-primary, #2a2d35);
  border-radius: var(--border-radius); color: var(--text-primary, #e6e8ee);
}
.mfilter-roles { display: flex; gap: 4px; flex-wrap: wrap; margin-top: 6px; }
.mfilter-chip {
  padding: 2px 9px; font-size: var(--text-2xs); font-weight: 600;
  background: none; border: 1px solid var(--border-primary, #2a2d35);
  border-radius: 999px; color: var(--text-muted, #8b90a0); cursor: pointer;
}
.mfilter-chip:hover { border-color: var(--accent, #c4a35a); }
.mfilter-chip.on { border-color: var(--accent, #c4a35a); color: var(--accent, #c4a35a); }
.mfilter-empty { font-size: var(--text-xs); color: var(--text-muted, #8b90a0); margin: 8px 0 0; }
.status { font-size: var(--text-sm); color: var(--accent-green); }

.panel {
  background: var(--bg-secondary, #1a1d24); border: 1px solid var(--border-primary, #2a2d35);
  border-radius: var(--border-radius-md); padding: 12px 14px; display: flex; flex-direction: column; gap: 8px;
}
.panel-title { font-size: var(--text-2xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted, #888); }
.title-hint { text-transform: none; letter-spacing: 0; font-weight: 400; }

.party-row { display: flex; align-items: end; gap: 14px; flex-wrap: wrap; }
.party-row label { display: flex; flex-direction: column; gap: 4px; font-size: var(--text-2xs); font-weight: 600; text-transform: uppercase; color: var(--text-muted, #888); }
.party-row input, .party-row select {
  width: 84px; padding: 6px 8px; background: var(--bg-surface, #191c22);
  border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8); font-size: var(--text-base);
}
.budget-nums { display: flex; gap: 14px; font-size: var(--text-sm); color: var(--text-secondary, #aaa); margin-left: auto; flex-wrap: wrap; }
.budget-nums b { color: var(--text-primary, #e8e8e8); }

.budget-bar { height: 10px; border-radius: var(--border-radius); background: var(--bg-surface, #14161b); overflow: hidden; border: 1px solid var(--border-primary, #2a2d35); }
.budget-fill { height: 100%; transition: width 0.2s ease; }
.budget-line { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.difficulty-chip { font-size: var(--text-xs); font-weight: 700; padding: 2px 10px; border-radius: var(--border-radius-md); border: 1px solid; }
.total-xp { font-size: var(--text-sm); color: var(--text-secondary, #aaa); }
.level-warning { margin: 0; font-size: var(--text-xs); color: var(--accent-amber); }

.roster-table { width: 100%; border-collapse: collapse; font-size: var(--text-sm); }
.ally-chip {
  margin-left: 6px; padding: 1px 7px; border-radius: var(--border-radius-md); font-size: var(--text-2xs); cursor: pointer;
  border: 1px solid var(--border-primary, #333); background: none; color: var(--text-muted, #888);
}
.ally-chip.on { border-color: rgba(91, 189, 114, 0.6); color: var(--accent-green); }
.roster-table th { text-align: left; font-size: var(--text-2xs); text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted, #888); padding: 4px 6px; border-bottom: 1px solid var(--border-primary, #2a2d35); }
.roster-table td { padding: 5px 6px; border-bottom: 1px solid var(--border-subtle, #22252c); vertical-align: middle; }
.roster-table .num { text-align: right; font-variant-numeric: tabular-nums; }
.cell-input { padding: 4px 6px; background: var(--bg-surface, #191c22); border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8); font-size: var(--text-sm); width: 100%; box-sizing: border-box; }
.cell-num { width: 64px; }
.qty-controls { display: flex; align-items: center; gap: 4px; }
.qty { min-width: 20px; text-align: center; font-weight: 700; }
.qty-btn { width: 22px; height: 22px; border-radius: var(--border-radius); border: 1px solid var(--border-primary, #333); background: none; color: var(--text-secondary, #aaa); cursor: pointer; line-height: 1; }
.qty-btn:hover { color: var(--text-primary, #e8e8e8); background: var(--bg-hover, #252830); }
.row-x { background: none; border: none; color: var(--text-muted, #777); cursor: pointer; font-size: var(--text-sm); padding: 2px 6px; border-radius: var(--border-radius-sm); }
.row-x:hover { color: var(--accent-red); background: rgba(229,85,85,0.1); }

.empty-hint { margin: 0; font-size: var(--text-xs); color: var(--text-muted, #888); line-height: 1.5; }
.notes-hint { margin: 0 0 6px; font-size: var(--text-xs); color: var(--text-muted, #888); }
.notes-label { display: block; margin: 8px 0 4px; font-size: var(--text-xs); font-weight: 600; color: var(--text-secondary, #aaa); }
.notes { width: 100%; box-sizing: border-box; padding: 8px 10px; background: var(--bg-surface, #191c22); border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8); font-size: var(--text-sm); font-family: inherit; resize: vertical; }

/* .btn chrome from main.css; keep only this page's layout tweak. */
.btn { align-self: flex-start; }

.search-row { display: flex; gap: 6px; }
.search-row input { flex: 1; padding: 6px 10px; background: var(--bg-surface, #191c22); border: 1px solid var(--border-primary, #333); border-radius: var(--border-radius); color: var(--text-primary, #e8e8e8); font-size: var(--text-sm); }

.pick-list, .saved-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 2px; max-height: 300px; overflow-y: auto; }
.pick { width: 100%; text-align: left; background: none; border: none; padding: 6px 8px; border-radius: var(--border-radius); cursor: pointer; display: flex; flex-direction: column; gap: 1px; }
.pick:hover { background: var(--bg-hover, #252830); }
.pick-name { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary, #e8e8e8); }
.pick-meta { font-size: var(--text-2xs); color: var(--text-muted, #888); text-transform: capitalize; }
.saved-list li { display: flex; align-items: center; gap: 4px; }
.saved-name { flex: 1; text-align: left; background: none; border: none; padding: 6px 8px; border-radius: var(--border-radius); cursor: pointer; font-size: var(--text-sm); color: var(--text-primary, #e8e8e8); }
.saved-name:hover { background: var(--bg-hover, #252830); }
.saved-list li.editing .saved-name { box-shadow: inset 3px 0 0 var(--accent-gold); font-weight: 700; }

.skill-row { display: grid; grid-template-columns: 150px 170px 1fr 28px; gap: 6px; align-items: center; }
.skill-note { min-width: 0; }
.dc-line { gap: 8px; }
.dc-chip { font-size: var(--text-xs); font-weight: 600; padding: 2px 10px; border-radius: var(--border-radius-md); border: 1px solid var(--border-primary, #333); color: var(--text-secondary, #aaa); }
.outcome-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }

@media (max-width: 1023px) {
  .prep-layout { grid-template-columns: 1fr; }
  .prep-side { position: static; }
  .outcome-grid { grid-template-columns: 1fr; }
  .skill-row { grid-template-columns: 1fr 1fr; }
  .skill-row .skill-note { grid-column: 1 / -1; }
}

@media print {
  .no-print { display: none !important; }
  .prep-page { max-width: none; padding: 0; }
  .prep-header { display: none; }
  .prep-layout { grid-template-columns: 1fr; }
  .panel { border-color: var(--border-primary); background: #fff; color: #000; break-inside: avoid; }
  .name-input, .notes, .cell-input { background: #fff; color: #000; border-color: var(--border-primary); }
}
</style>
