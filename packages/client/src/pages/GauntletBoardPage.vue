<script setup lang="ts">
/**
 * GauntletBoardPage — the Weekly Gauntlet leaderboard
 * (/proving-grounds/board). Reads gauntletBoards/{weekId}/entries directly
 * (public-read, server-written); tiers get their own boards, solo and
 * party rank separately — a lone hero and a five-stack aren't the same
 * sport. rankScore sorts everything in one pass.
 */
import { computed, onMounted, ref, watch } from 'vue';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { getDb } from '../firebase.js';
import {
  boardOf, gauntletWeekFor, isoWeekId, OBJECTIVE_POINTS, provenanceLine, roomsLabel, type GauntletBoardEntry, type RunLegality,
} from '@heroic4e/shared/proving/runTypes.js';
import { TIERS, TIER_ORDER, type ProvingTier } from '../proving/tiers.js';
import { levelBandLabel } from '@heroic4e/shared/proving/budget.js';
import { bestRunPerHero, type BestRun } from '@heroic4e/shared/proving/boardBest1105.js';
import { provingApi } from '../api/proving.js';
import { useAuthStore } from '../stores/auth.js';
import { boardOpenOn } from '../components/proving/boardOpen1106.js';

// Season memory (wave 4, META-5): every week back to the program's
// first — past boards stay browsable, Lair Assault style.
const GAUNTLET_LAUNCH_WEEK = '2026-W36';
const weekIds = computed(() => {
  const out: string[] = [];
  const now = new Date();
  for (let i = 0; i < 52; i++) {
    const w = isoWeekId(new Date(now.getTime() - i * 7 * 86400000));
    out.push(w);
    if (w === GAUNTLET_LAUNCH_WEEK) break;
  }
  return out;
});
const weekId = ref('');
const tier = ref<ProvingTier>('veteran');
const solo = ref(false);
// S12: two boards by legality. An entry is 'official' when every seated sheet was official content and no
// homebrew pack was stamped (the server decides at submit); entries from before the split carry no flag and
// sit on the Official board (`boardOf`).
const board = ref<RunLegality>('official');
const entries = ref<GauntletBoardEntry[]>([]);
const loading = ref(true);
// 0.8.351 (O-ROUTE-UX; O-GEN's finding — "Best run counts" over a list of every attempt): the board keeps each hero's
// (or party's) best run, with how many attempts it took; "All attempts" lists every run. Grouped by the server's board
// route, or here (the same rule, boardBest1105.ts) when the page read the entries itself.
const allAttempts = ref(false);
/** Whether the week's tier has any party run yet: the page opens on Solo when it has none and a solo run exists. */
const soloPicked = ref(false);

const filtered = computed<Array<GauntletBoardEntry & { attempts?: number }>>(() => {
  const mine = entries.value.filter(e => e.tier === tier.value && e.solo === solo.value && boardOf(e) === board.value);
  return (allAttempts.value ? [...mine] : bestRunPerHero(mine) as Array<BestRun<GauntletBoardEntry>>).sort((a, b) => b.rankScore - a.rankScore);
});
/** The page's default (0.8.353, lane O-GEN2 — `boardOpenOn`): a signed-in viewer with runs this week lands on the tier of
 *  their best run, on Solo when every run of theirs there is solo; anyone else on Parties, unless this tier's board has
 *  only solo runs this week (then Solo — said in the header). */
const auth = useAuthStore();
const tierPicked = ref(false);
watch([entries, tier, board, () => auth.currentUser?.uid ?? null], () => {
  if (soloPicked.value) return;
  const open = boardOpenOn(entries.value, { tier: tier.value, viewerUid: auth.currentUser?.uid ?? null, tierPicked: tierPicked.value, onBoard: e => boardOf(e) === board.value });
  if (open.tier !== tier.value) tier.value = open.tier as ProvingTier;
  solo.value = open.solo;
});
function pickSolo(v: boolean): void { soloPicked.value = true; solo.value = v; }
function pickTier(t: ProvingTier): void { tierPicked.value = true; tier.value = t; }
/** The week's level and band, for the header ("Level 15 · Paragon"). */
const weekLine = computed(() => (weekId.value ? levelBandLabel(gauntletWeekFor(weekId.value).level) : ''));
function packsLine(e: GauntletBoardEntry): string {
  const packs = e.homebrewPacks ?? [];
  return packs.length ? `Homebrew: ${packs.join(', ')}` : 'A homebrew element on a seated sheet';
}

async function load(): Promise<void> {
  loading.value = true;
  try {
    // 0.8.351 (O-ROUTE-UX): every attempt from the server's board route (the page groups it); the direct read below when
    // the route is not there (an API from before it).
    try {
      const res = await provingApi.get<{ entries: GauntletBoardEntry[] }>(`/api/proving/board/${encodeURIComponent(weekId.value)}?view=all`);
      if (Array.isArray(res?.entries)) { entries.value = res.entries; return; }
    } catch { /* fall back to the direct read */ }
    const q = query(
      collection(getDb(), 'gauntletBoards', weekId.value, 'entries'),
      orderBy('rankScore', 'desc'),
      limit(200),
    );
    const snap = await getDocs(q);
    entries.value = snap.docs.map(d => d.data() as GauntletBoardEntry);
  } catch {
    entries.value = [];
  } finally {
    loading.value = false;
  }
}

onMounted(() => { weekId.value = weekIds.value[0]; });
watch(weekId, load);

/** Nov 3: a victory with a main room standing — the finale cleared, scored by its rooms ("2/3"). Older entries
 *  carry no flag: a 3/3 was a clear, anything less a fall. */
function roomsTitle(e: GauntletBoardEntry): string {
  if (e.victory && e.roomsCleared < 3) {
    const left = 3 - e.roomsCleared;
    return `Cleared the finale with ${left} room${left === 1 ? '' : 's'} left standing — a partial clear ranks below every full clear`;
  }
  if (e.victory === false || (e.victory == null && e.roomsCleared < 3)) return `Fell or retreated after ${e.roomsCleared} room${e.roomsCleared === 1 ? '' : 's'}`;
  return 'Every room cleared';
}

/** 0.8.351 (lane O-GEN): the objective's mark, said on hover with the rooms. */
function roomsTitleWithObjective(e: GauntletBoardEntry): string {
  return e.objectiveUsed ? `${roomsTitle(e)} · used the objective (+${OBJECTIVE_POINTS.toLocaleString('en-US')} points)` : roomsTitle(e);
}

/** The verify cell's hover: how it was verified, and which build made the record (Session H on the server). */
function verifyTitle(e: GauntletBoardEntry): string {
  const how = e.verified
    ? (e.verification === 'replay' ? 'Verified by replaying the whole run through the engine' : 'Verified against the run records')
    : 'Not checked — the record could not be verified';
  const prov = provenanceLine(e.provenance ?? (e.delveGenVersion != null ? { delveGenVersion: e.delveGenVersion } : null));
  return prov ? `${how} · ${prov}` : how;
}

function memberLine(e: GauntletBoardEntry): string {
  return e.members.map(m => `${m.name} (${m.className ?? '?'})`).join(', ');
}
</script>

<template>
  <div class="gb-page">
    <header class="gb-head">
      <h1>Gauntlet Leaderboard</h1>
      <p class="gb-dim">
        One dungeon per week, same seed for everyone. Rooms cleared, then
        fewest rounds, then fewest surges spent.
        <router-link to="/proving-grounds">Run it yourself →</router-link>
      </p>
      <!-- 0.8.351 (O-ROUTE-UX): what a row is, and why the page opened on Parties or Solo. -->
      <p class="gb-dim gb-how" data-testid="gb-how">
        <template v-if="allAttempts">All attempts: every run is its own row.</template>
        <template v-else>Best run per hero: each hero (or party) is listed once, with its best run and how many attempts it took — press All attempts to see every run.</template>
        Parties and Solo rank separately; the page opens on your own board when you have runs this week (Solo when they are all solo), otherwise on Parties, or on Solo when this tier has only solo runs this week.
      </p>
    </header>

    <div class="gb-controls">
      <select v-model="weekId" class="gb-select">
        <option v-for="w in weekIds" :key="w" :value="w">{{ w }}{{ w === weekIds[0] ? ' (this week)' : '' }}</option>
      </select>
      <div class="gb-tabs">
        <button v-for="t in TIER_ORDER" :key="t" class="gb-tab" :class="{ on: tier === t }" @click="pickTier(t)">
          {{ TIERS[t].label }}
        </button>
      </div>
      <div class="gb-tabs">
        <button class="gb-tab" :class="{ on: !solo }" @click="pickSolo(false)">Parties</button>
        <button class="gb-tab" :class="{ on: solo }" @click="pickSolo(true)">Solo</button>
      </div>
      <div class="gb-tabs" role="tablist" aria-label="Rows">
        <button class="gb-tab" role="tab" :aria-selected="!allAttempts" :class="{ on: !allAttempts }" title="Each hero or party once, with its best run" @click="allAttempts = false">Best run per hero</button>
        <button class="gb-tab" role="tab" data-testid="gb-all-attempts" :aria-selected="allAttempts" :class="{ on: allAttempts }" title="Every run, one row each" @click="allAttempts = true">All attempts</button>
      </div>
      <div class="gb-tabs" role="tablist" aria-label="Board">
        <button class="gb-tab" role="tab" :aria-selected="board === 'official'" :class="{ on: board === 'official' }" title="Runs where every seated sheet is official content and no homebrew pack was used" @click="board = 'official'">Official</button>
        <button class="gb-tab" role="tab" :aria-selected="board === 'homebrew'" :class="{ on: board === 'homebrew' }" title="Runs with a homebrew element or pack on any seated sheet" @click="board = 'homebrew'">Homebrew</button>
      </div>
      <span v-if="weekLine" class="gb-dim gb-week">{{ weekLine }}</span>
    </div>

    <p v-if="loading" class="gb-dim">Consulting the stones…</p>
    <p v-else-if="filtered.length === 0" class="gb-dim">
      No {{ solo ? 'solo' : 'party' }} runs on the {{ TIERS[tier].label }} {{ board === 'homebrew' ? 'Homebrew' : 'Official' }} board yet — the first name up is remembered forever (or at least all week).
    </p>

    <table v-else class="gb-table">
      <thead>
        <tr>
          <th>#</th><th>Party</th><th class="gb-num">Rooms</th>
          <th class="gb-num">Rounds</th><th class="gb-num">Surges</th>
          <th class="gb-num">Size</th><th class="gb-num">{{ allAttempts ? 'Attempt' : 'Attempts' }}</th><th></th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="(e, i) in filtered" :key="e.runId" :class="{ 'gb-top': i === 0 }">
          <td>{{ i + 1 }}</td>
          <td>{{ memberLine(e) }}<span v-if="e.companion" class="gb-badge" :title="`Ran with a companion (${e.companion}) — ranked by real players`">+ companion</span><span v-if="boardOf(e) === 'homebrew'" class="gb-badge gb-badge--hb" :title="packsLine(e)">homebrew</span><span v-if="e.provenance" class="gb-prov">{{ provenanceLine(e.provenance) }}</span></td>
          <td class="gb-num" :title="roomsTitleWithObjective(e)">{{ roomsLabel(e.roomsCleared) }}<span v-if="e.victory && e.roomsCleared < 3" class="gb-partial" aria-label="partial clear">*</span><span v-if="e.objectiveUsed" class="gb-partial" :aria-label="`used the objective (+${OBJECTIVE_POINTS} points)`">◆</span></td>
          <td class="gb-num">{{ e.rounds }}</td>
          <td class="gb-num">{{ e.surgesSpent }}</td>
          <td class="gb-num">{{ e.partySize }}</td>
          <td class="gb-num" :title="allAttempts ? `This hero's attempt #${e.attemptNumber}` : `Best of ${e.attempts ?? 1} attempt${(e.attempts ?? 1) === 1 ? '' : 's'} (this row is attempt #${e.attemptNumber})`">{{ allAttempts ? `#${e.attemptNumber}` : (e.attempts ?? 1) }}</td>
          <td class="gb-verify" :title="verifyTitle(e)">{{ e.verified ? (e.verification === 'replay' ? '✓✓' : '✓') : '—' }}</td>
        </tr>
      </tbody>
    </table>
    <p v-if="filtered.length" class="gb-legend">
      <span>✓✓ verified by replaying the run through the engine</span>
      <span>✓ verified against the run's records</span>
      <span>— unchecked</span>
      <span v-if="filtered.some(e => e.victory && e.roomsCleared < 3)">* cleared the finale with a room standing (a partial clear)</span>
      <span v-if="filtered.some(e => e.objectiveUsed)">◆ used the delve's objective (+{{ OBJECTIVE_POINTS.toLocaleString('en-US') }} points, worth five rounds; never worth a room)</span>
    </p>
  </div>
</template>

<style scoped>
.gb-page { max-width: 900px; margin: 0 auto; padding: 24px 16px 64px; }
.gb-head h1 { margin: 0 0 6px; }
.gb-dim { opacity: 0.65; max-width: 70ch; }
.gb-how { margin-top: 4px; font-size: var(--text-base); }
.gb-verify { white-space: nowrap; letter-spacing: -0.08em; }
.gb-legend { display: flex; gap: 14px; flex-wrap: wrap; margin: 10px 2px 0; font-size: var(--text-xs); opacity: 0.6; }
.gb-controls { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; margin: 16px 0; }
.gb-select {
  padding: 7px 10px; border-radius: var(--border-radius-md); color: inherit;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
}
.gb-tabs { display: flex; gap: 4px; }
.gb-tab {
  padding: 6px 12px; border-radius: var(--border-radius-md); cursor: pointer; color: inherit;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
}
.gb-tab.on { border-color: var(--accent-blue); background: rgba(79, 131, 198, 0.16); }
.gb-table { width: 100%; border-collapse: collapse; font-size: var(--text-base); }
.gb-table th, .gb-table td { text-align: left; padding: 7px 8px; border-bottom: 1px solid var(--border-primary); }
/* Update 2 (D5): on a phone the board scrolls sideways inside itself (its last columns ran off the screen). */
@media (max-width: 640px) {
  .gb-table { display: block; overflow-x: auto; -webkit-overflow-scrolling: touch; }
  .gb-table th, .gb-table td { white-space: nowrap; }
  .gb-table td:nth-child(2) { white-space: normal; min-width: 11rem; }
}
.gb-num { text-align: right; }
.gb-top td { background: rgba(212, 175, 55, 0.09); }
.gb-badge { margin-left: 8px; font-size: var(--text-2xs); padding: 1px 7px; border-radius: 999px; background: rgba(63, 143, 95, 0.22); color: #9fd8b3; white-space: nowrap; }
.gb-badge--hb { background: rgba(212, 175, 55, 0.18); color: #e6c96a; }
.gb-week { margin-left: auto; font-size: var(--text-base); }
.gb-partial { margin-left: 2px; opacity: 0.7; }
/* Session H on the server: which build made the record (seed, generator, engine schema, app version). */
.gb-prov { display: block; margin-top: 2px; font-size: var(--text-2xs); opacity: 0.5; }
</style>
