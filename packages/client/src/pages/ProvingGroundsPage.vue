<script setup lang="ts">
/**
 * ProvingGroundsPage — the delve lobby (/proving-grounds).
 *
 * Three doors in: this week's Gauntlet (seeded, leaderboard), a practice
 * delve (any level, no board), or a party code from a friend. Every run
 * plays your character's CLONE — the real sheet is never touched.
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import { listCharacters, type FirestoreCharacter } from '../firebase.js';
import { listMyProvingRuns } from '../firebaseCampaigns.js';
import {
  createProvingRun, fetchGauntletWeek, joinProvingRun, MAX_HEROES_PER_PLAYER, type GauntletWeek,
} from '../composables/useProvingRun.js';
import { TIERS, TIER_ORDER, type ProvingTier } from '../proving/tiers.js';
import { isPartialClear, roomsLabel } from '@heroic4e/shared/proving/runTypes.js';
import { COMPANIONS } from '../proving/companions.js';
import { sweepLeftoverRunMaps } from '../proving/runMapSweep.js';
import type { ProvingBlock } from '@heroic4e/shared/proving/runTypes.js';
import { LEVEL_BANDS, MAX_DELVE_LEVEL, levelBand, levelBandLabel } from '@heroic4e/shared/proving/budget.js';

// S12: delves at every level of every tier of play. The practice picker lists 1–30 grouped by band; the
// gauntlet card names the week's band (heroic weeks are the default, one paragon and one epic week in four).
const practiceLevels = Object.values(LEVEL_BANDS).map(b => ({
  band: b, levels: Array.from({ length: b.max - b.min + 1 }, (_, i) => b.min + i).filter(l => l <= MAX_DELVE_LEVEL),
}));

const router = useRouter();
const auth = useAuthStore();

const week = ref<GauntletWeek | null>(null);
const weekError = ref('');
const characters = ref<FirestoreCharacter[]>([]);
const recentRuns = ref<Array<{ id: string; name: string; proving: ProvingBlock }>>([]);

// The delve record (wave 4, META-4): runs accumulate into something.
const recordLine = computed(() => {
  const runs = recentRuns.value;
  const done = runs.filter(r => r.proving.state === 'complete' || r.proving.state === 'wiped');
  const clears = done.filter(r => r.proving.state === 'complete');
  const bestRounds = clears.length
    ? Math.min(...clears.map(r => r.proving.result?.rounds ?? Infinity)) : null;
  const knockouts = done.reduce((s, r) => s + (r.proving.result?.knockouts ?? 0), 0);
  const parts = [
    `${done.length} run${done.length === 1 ? '' : 's'}`,
    `${clears.length} cleared`,
  ];
  if (bestRounds != null && Number.isFinite(bestRounds)) parts.push(`best clear ${bestRounds} rounds`);
  if (knockouts > 0) parts.push(`${knockouts} knockout${knockouts === 1 ? '' : 's'} survived`);
  return parts.join(' · ');
});
const loading = ref(true);
const busy = ref('');
const error = ref('');

const gauntletTier = ref<ProvingTier>('veteran');
const gauntletCharId = ref('');
const gauntletCompanion = ref('');
const practiceTier = ref<ProvingTier>('adventurer');
const practiceLevel = ref(3);
const practiceCharId = ref('');
const practiceCompanion = ref('');
// JAM6xcDQc3UFK9WYWYG0: more of your own characters in the same practice run. One row per
// extra hero; a row with nothing picked is ignored; the level filter is the same as the first pick's.
const practiceExtraCharIds = ref<string[]>([]);
const practiceExtraPicked = computed(() => practiceExtraCharIds.value.filter(Boolean));
function addPracticeHero(): void {
  if (practiceExtraCharIds.value.length >= MAX_HEROES_PER_PLAYER - 1) return;
  practiceExtraCharIds.value = [...practiceExtraCharIds.value, ''];
}
function removePracticeHero(index: number): void {
  practiceExtraCharIds.value = practiceExtraCharIds.value.filter((_, i) => i !== index);
}
function practiceExtraOptions(index: number) {
  const taken = new Set([practiceCharId.value, ...practiceExtraCharIds.value.filter((_, i) => i !== index)]);
  return practiceChars.value.filter(c => !taken.has(c.id));
}
watch(practiceLevel, () => { practiceExtraCharIds.value = []; });
const joinCode = ref('');
const joinCharId = ref('');

const signedIn = computed(() => !!auth.currentUser);
const gauntletReady = computed(() => week.value !== null);
const gauntletChars = computed(() =>
  characters.value.filter(c => c.level === (week.value?.level ?? -1)));
const practiceChars = computed(() =>
  characters.value.filter(c => c.level === practiceLevel.value));
// 0.8.365: a pick from another level is not a pick at this one — the select showed nothing while the run would have
// been made with the hidden character. The pick has to be one of the characters this level lists (and is loaded).
watch(practiceChars, (list) => { if (practiceCharId.value && !list.some(c => c.id === practiceCharId.value)) practiceCharId.value = ''; });
const daysLeft = computed(() => {
  if (!week.value) return null;
  const ms = new Date(week.value.endsAt).getTime() - Date.now();
  return Math.max(0, Math.ceil(ms / 86400000));
});
// S12: the week's band and next week's ask.
const weekBand = computed(() => (week.value ? LEVEL_BANDS[week.value.band ?? levelBand(week.value.level)] : null));
const nextWeekLine = computed(() => {
  const n = week.value?.nextWeek;
  if (!n) return null;
  return `Next week (${n.weekId}): ${levelBandLabel(n.level)}.`;
});

/** 0.8.317 round 2: why the character list is empty when it is not the player's doing. */
const listError = ref('');

async function loadAll(attempt = 0): Promise<void> {
  try {
    const uid = auth.currentUser?.uid;
    const [chars, runs, wk] = await Promise.all([
      uid ? listCharacters(uid) : Promise.resolve([]),
      uid ? listMyProvingRuns(uid) : Promise.resolve([]),
      fetchGauntletWeek().catch((e: Error) => { weekError.value = e.message; return null; }),
    ]);
    characters.value = chars;
    week.value = wk;
    listError.value = '';
    recentRuns.value = (runs as Array<{ id: string; name: string; kind?: string; proving?: ProvingBlock }>)
      .filter(r => r.kind === 'proving' && r.proving)
      .slice(0, 6)
      .map(r => ({ id: r.id, name: r.name, proving: r.proving! }));
  } catch (e) {
    // Telemetry (0.8.250, 0.8.262, 0.8.316): "Missing or insufficient permissions" as an UNHANDLED rejection
    // here, each at the moment of a sign-in or sign-up (two within 0.1 s of the account being created). Both
    // reads are the player's own (characters by ownerUid, campaigns by memberUids) and are allowed for a
    // signed-in owner — so the refusal is a read that left before the new sign-in's credentials did. It ran
    // bare from the sign-in watcher below, and "No level N characters yet" then lied on the page. One retry
    // after the credentials settle; after that, say so.
    if (attempt === 0 && (e as { code?: string })?.code === 'permission-denied') {
      await new Promise(r => setTimeout(r, 1500));
      return loadAll(1);
    }
    console.warn('[proving] lobby load failed', e);
    listError.value = "Couldn't load your characters and runs — reload the page to try again.";
  } finally {
    loading.value = false;
  }
}
onMounted(() => loadAll());

// 0.8.360: a practice run deletes itself after 14 days and its map did not — the host's own browser removes the
// maps of runs that are gone (proving/runMapSweep.ts: at most once a day, a page at a time, never a map that was
// renamed or that a campaign still names). After the page's own reads, and never in the way of them.
let sweepTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleRunMapSweep(uid: string | undefined): void {
  if (!uid || sweepTimer) return;
  sweepTimer = setTimeout(() => {
    void sweepLeftoverRunMaps(uid).catch(e => console.warn('[proving] run-map sweep skipped', e));
  }, 6000);
}
onMounted(() => scheduleRunMapSweep(auth.currentUser?.uid));
onBeforeUnmount(() => { if (sweepTimer) clearTimeout(sweepTimer); });
// Fresh page loads race Firebase auth restore: mounted fires with no uid,
// the character list comes back empty, and "No level N characters yet"
// lies to a signed-in user (week-1 playtest). Refetch when auth lands.
watch(() => auth.currentUser?.uid, (uid, old) => {
  if (uid && !old) void loadAll();
  if (uid && !old) scheduleRunMapSweep(uid);
});

async function startGauntlet(): Promise<void> {
  if (!auth.currentUser || !gauntletCharId.value || busy.value || loading.value) return;
  if (!gauntletChars.value.some(c => c.id === gauntletCharId.value)) { error.value = 'Pick a character for this week first.'; return; }
  busy.value = 'gauntlet'; error.value = '';
  try {
    const { campaignId } = await createProvingRun({
      mode: 'gauntlet', tier: gauntletTier.value,
      level: week.value?.level ?? 3,
      charId: gauntletCharId.value,
      hostUid: auth.currentUser.uid,
      hostUsername: auth.currentUser.displayName ?? 'Prover',
      companion: gauntletCompanion.value || undefined,
    });
    void router.push(`/campaign/${campaignId}/vtt`);
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Could not start the run.';
  } finally { busy.value = ''; }
}

async function startPractice(): Promise<void> {
  if (!auth.currentUser || !practiceCharId.value || busy.value || loading.value) return;
  if (!practiceChars.value.some(c => c.id === practiceCharId.value)) { error.value = `Pick a level ${practiceLevel.value} character first.`; return; }
  busy.value = 'practice'; error.value = '';
  try {
    const { campaignId } = await createProvingRun({
      mode: 'practice', tier: practiceTier.value,
      level: practiceLevel.value,
      charId: practiceCharId.value,
      ...(practiceExtraPicked.value.length ? { extraCharIds: practiceExtraPicked.value } : {}),
      hostUid: auth.currentUser.uid,
      hostUsername: auth.currentUser.displayName ?? 'Prover',
      companion: practiceCompanion.value || undefined,
    });
    void router.push(`/campaign/${campaignId}/vtt`);
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Could not start the run.';
  } finally { busy.value = ''; }
}

async function joinRun(): Promise<void> {
  if (!auth.currentUser || !joinCode.value.trim() || !joinCharId.value || busy.value) return;
  busy.value = 'join'; error.value = '';
  try {
    const { campaignId } = await joinProvingRun(joinCode.value, joinCharId.value, auth.currentUser.uid);
    void router.push(`/campaign/${campaignId}/vtt`);
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Could not join.';
  } finally { busy.value = ''; }
}

function runStatus(p: ProvingBlock): string {
  // 0.8.351 (lane O-GEN): a run that used its objective says so.
  const base = runStatusBase(p);
  return p.result?.objectiveUsed ? `${base} · objective done` : base;
}

function runStatusBase(p: ProvingBlock): string {
  if (p.state === 'complete') {
    // Nov 3: a finale cleared with a main room standing is a partial clear, scored by its rooms.
    const rooms = p.result?.roomsCleared ?? 3;
    return isPartialClear(p.state, rooms)
      ? `cleared the finale (${roomsLabel(rooms)} rooms) — ${p.result?.rounds ?? '?'} rounds`
      : `cleared — ${p.result?.rounds ?? '?'} rounds`;
  }
  if (p.state === 'wiped' && p.result?.retreat) {
    const rooms = p.result.roomsCleared ?? 0;
    return `retreated after ${rooms} room${rooms === 1 ? '' : 's'}`;
  }
  if (p.state === 'wiped') return `wiped in room ${(p.result?.roomsCleared ?? 0) + 1}`;
  if (p.state === 'active') return `in room ${p.currentRoom}/3`;
  return 'in the lobby';
}
</script>

<template>
  <div class="pg-page">
    <header class="pg-hero">
      <h1>The Proving Grounds</h1>
      <p class="pg-tag">
        A dungeon that runs itself. Solo or with up to four friends, no DM
        needed — the monsters take their own turns, by their own tactics.
        Three rooms, short rests between, and your surges have to last.
      </p>
      <p class="pg-tag pg-tag--dim">
        Runs play a <b>copy</b> of your character. Your real sheet is never touched.
      </p>
    </header>

    <p v-if="signedIn && listError" class="pg-error" role="alert">{{ listError }}</p>

    <div v-if="!signedIn" class="pg-card pg-card--notice">
      <p>Sign in to enter the Proving Grounds — you'll need a saved character from the builder.</p>
    </div>

    <div v-else class="pg-grid">
      <!-- ── Weekly Gauntlet ── -->
      <section class="pg-card pg-card--gauntlet">
        <h2>Weekly Gauntlet</h2>
        <template v-if="gauntletReady && week">
          <p class="pg-line">
            <b>{{ week.weekId }}</b> · level {{ week.level }} · everyone gets the same dungeon
            <span v-if="weekBand" class="pg-chip" :class="{ 'pg-chip--band': weekBand.id !== 'heroic' }" :title="`A ${weekBand.label.toLowerCase()} week — levels ${weekBand.min}–${weekBand.max}`">{{ weekBand.label }} week</span>
            <span v-if="daysLeft !== null" class="pg-chip">{{ daysLeft <= 0 ? 'ends today' : `${daysLeft}d left` }}</span>
            <span v-if="week.twist" class="pg-chip" :title="week.twist.note">{{ week.twist.name }}</span>
          </p>
          <p class="pg-line pg-line--dim">
            Rooms cleared, then fewest rounds, then fewest surges. Unlimited
            attempts, best run counts. Two boards: Official for runs where every sheet is official content,
            Homebrew for the rest — the run card says which before you start.
            <router-link to="/proving-grounds/board">See the boards →</router-link>
          </p>
          <p v-if="nextWeekLine" class="pg-line pg-line--dim">{{ nextWeekLine }} Heroic weeks are the usual; one paragon and one epic week each month.</p>
          <label class="pg-label">Difficulty</label>
          <div class="pg-tiers">
            <button v-for="t in TIER_ORDER" :key="t" class="pg-tier"
              :class="{ on: gauntletTier === t }" @click="gauntletTier = t">
              <b>{{ TIERS[t].label }}</b><span>{{ TIERS[t].tagline }}</span>
            </button>
          </div>
          <label class="pg-label">Your level {{ week.level }} character</label>
          <select v-model="gauntletCharId" class="pg-select">
            <option value="" disabled>
              {{ gauntletChars.length ? 'Pick a character…' : `No level ${week.level} characters — build one!` }}
            </option>
            <option v-for="c in gauntletChars" :key="c.id" :value="c.id">
              {{ c.name }} — {{ c.className ?? '?' }} {{ c.level }}
            </option>
          </select>
          <label class="pg-label">Companion (optional — the board badges it)</label>
          <select v-model="gauntletCompanion" class="pg-select">
            <option value="">None — go it alone</option>
            <option v-for="c in COMPANIONS" :key="c.key" :value="c.key">{{ c.name }} — {{ c.blurb }}</option>
          </select>
          <button class="pg-btn pg-btn--primary" :disabled="!gauntletCharId || busy !== '' || loading"
            @click="startGauntlet">
            {{ busy === 'gauntlet' ? 'Forging the dungeon…' : 'Enter the Gauntlet' }}
          </button>
        </template>
        <p v-else class="pg-line pg-line--dim">{{ weekError || 'Loading this week…' }}</p>
      </section>

      <!-- ── Practice ── -->
      <section class="pg-card">
        <h2>Practice Delve</h2>
        <p class="pg-line pg-line--dim">
          Any level from 1 to {{ MAX_DELVE_LEVEL }} — heroic, paragon or epic — fresh dungeon every time, nothing on the board.
          The place to learn a build — or the site.
        </p>
        <label class="pg-label">Level</label>
        <select v-model.number="practiceLevel" class="pg-select">
          <optgroup v-for="g in practiceLevels" :key="g.band.id" :label="`${g.band.label} (${g.band.min}–${g.band.max})`">
            <option v-for="l in g.levels" :key="l" :value="l">{{ levelBandLabel(l) }}</option>
          </optgroup>
        </select>
        <label class="pg-label">Difficulty</label>
        <div class="pg-tiers">
          <button v-for="t in TIER_ORDER" :key="t" class="pg-tier"
            :class="{ on: practiceTier === t }" @click="practiceTier = t">
            <b>{{ TIERS[t].label }}</b><span>{{ TIERS[t].tagline }}</span>
          </button>
        </div>
        <label class="pg-label">Your level {{ practiceLevel }} character</label>
        <select v-model="practiceCharId" class="pg-select">
          <option value="" disabled>
            {{ practiceChars.length ? 'Pick a character…' : `No level ${practiceLevel} characters yet` }}
          </option>
          <option v-for="c in practiceChars" :key="c.id" :value="c.id">
            {{ c.name }} — {{ c.className ?? '?' }} {{ c.level }}
          </option>
        </select>
        <!-- JAM6xcDQc3UFK9WYWYG0: more of your own heroes in the same run -->
        <div v-for="(picked, i) in practiceExtraCharIds" :key="`extra-${i}`" class="pg-party-row">
          <select
            class="pg-select"
            :value="picked"
            :aria-label="`Party member ${i + 2}`"
            @change="practiceExtraCharIds = practiceExtraCharIds.map((v, j) => j === i ? ($event.target as HTMLSelectElement).value : v)"
          >
            <option value="">Party member {{ i + 2 }} — pick a character…</option>
            <option v-for="c in practiceExtraOptions(i)" :key="c.id" :value="c.id">
              {{ c.name }} — {{ c.className ?? '?' }} {{ c.level }}
            </option>
          </select>
          <button class="pg-row-x" type="button" :aria-label="`Remove party member ${i + 2}`" title="Remove this row" @click="removePracticeHero(i)">✕</button>
        </div>
        <button
          v-if="practiceCharId && practiceExtraCharIds.length < MAX_HEROES_PER_PLAYER - 1 && practiceExtraOptions(practiceExtraCharIds.length).length"
          class="pg-btn pg-btn--ghost pg-add-hero"
          type="button"
          title="Seat another of your own characters in this run. You act for each of them on its turn; the delve is sized to the whole party."
          @click="addPracticeHero"
        >+ Add party member</button>
        <p v-if="practiceExtraPicked.length" class="pg-line pg-line--dim">
          Party of {{ 1 + practiceExtraPicked.length }}{{ practiceCompanion ? ' + companion' : '' }} — you take each hero's turn in initiative order; tap a hero's token or its name on the hero card to switch.
        </p>
        <label class="pg-label">Companion (optional)</label>
        <select v-model="practiceCompanion" class="pg-select">
          <option value="">None — go it alone</option>
          <option v-for="c in COMPANIONS" :key="c.key" :value="c.key">{{ c.name }} — {{ c.blurb }}</option>
        </select>

        <button class="pg-btn pg-btn--primary" :disabled="!practiceCharId || busy !== '' || loading"
          @click="startPractice">
          {{ busy === 'practice' ? 'Forging the dungeon…' : 'Start solo (friends can join)' }}
        </button>
      </section>

      <!-- ── Join ── -->
      <section class="pg-card">
        <h2>Join a Party</h2>
        <p class="pg-line pg-line--dim">Got a code from a friend's run? Bring a matching-level character.</p>
        <label class="pg-label">Party code</label>
        <input v-model="joinCode" class="pg-select pg-input" placeholder="e.g. H4E-K7Q2X-B9MHT" maxlength="24" />
        <label class="pg-label">Your character</label>
        <select v-model="joinCharId" class="pg-select">
          <option value="" disabled>Pick a character…</option>
          <option v-for="c in characters" :key="c.id" :value="c.id">
            {{ c.name }} — {{ c.className ?? '?' }} {{ c.level }}
          </option>
        </select>
        <button class="pg-btn" :disabled="!joinCode.trim() || !joinCharId || busy !== ''" @click="joinRun">
          {{ busy === 'join' ? 'Joining…' : 'Join the run' }}
        </button>
      </section>
    </div>

    <p v-if="error" class="pg-error">{{ error }}</p>

    <section v-if="recentRuns.length" class="pg-recent">
      <h2>Your delve record</h2>
      <p class="pg-line--dim">
        {{ recordLine }}
      </p>
      <ul>
        <li v-for="r in recentRuns" :key="r.id">
          <router-link :to="`/campaign/${r.id}/vtt`">{{ r.name }}</router-link>
          <span class="pg-line--dim"> — {{ runStatus(r.proving) }}</span>
        </li>
      </ul>
    </section>

    <section v-if="!loading" class="pg-how">
      <h2>How it works</h2>
      <ol>
        <li>Monsters run on their real statblocks and role tactics — brutes wade in, artillery keeps range, lurkers pick off strays. Scripted rules on the same engine the VTT uses, dice rolled in the open.</li>
        <li>Three rooms with short rests between. Milestone after room two grants an action point, by the book. Surges and dailies must last the delve.</li>
        <li>A party wipe ends the run and records how far you got. Every attempt is logged; the Gauntlet board shows attempt counts, so grinding is honest.</li>
      </ol>
    </section>
  </div>
</template>

<style scoped>
.pg-page { max-width: 1060px; margin: 0 auto; padding: 24px 16px 64px; }
.pg-hero h1 { margin: 0 0 6px; font-size: var(--text-3xl); }
.pg-tag { margin: 4px 0; max-width: 68ch; opacity: 0.92; }
.pg-tag--dim { opacity: 0.62; font-size: var(--text-base); }
.pg-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 16px; margin-top: 20px; }
.pg-card {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-lg); padding: 16px 18px;
}
.pg-card--gauntlet { border-color: rgba(212, 175, 55, 0.45); }
.pg-chip--band { border-color: rgba(212, 175, 55, 0.6); background: rgba(212, 175, 55, 0.14); }
.pg-card--notice { margin-top: 20px; }
.pg-card h2 { margin: 0 0 8px; font-size: var(--text-lg2); }
.pg-line { margin: 5px 0; }
.pg-line--dim { opacity: 0.65; }
.pg-chip { font-size: var(--text-2xs); padding: 2px 8px; border-radius: 999px; background: rgba(212,175,55,0.18); margin-left: 6px; }
.pg-label { display: block; margin: 12px 0 4px; font-size: var(--text-xs); text-transform: uppercase; letter-spacing: 0.06em; opacity: 0.6; }
.pg-select, .pg-input {
  width: 100%; padding: 8px 10px; border-radius: var(--border-radius-md);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary); color: inherit;
}
.pg-input { letter-spacing: 0.15em; text-transform: uppercase; }
.pg-tiers { display: flex; flex-direction: column; gap: 6px; }
.pg-tier {
  text-align: left; padding: 7px 10px; border-radius: var(--border-radius-md); cursor: pointer;
  background: var(--bg-surface);
  border: 1px solid var(--border-primary); color: inherit;
}
.pg-tier.on { border-color: var(--accent-blue); background: rgba(79, 131, 198, 0.16); }
.pg-tier b { display: block; font-size: var(--text-base); }
.pg-tier span { font-size: var(--text-xs); opacity: 0.65; }
.pg-btn {
  margin-top: 14px; width: 100%; padding: 9px 12px; border-radius: var(--border-radius-md); cursor: pointer;
  background: rgba(255,255,255,0.09); border: 1px solid rgba(255,255,255,0.18); color: inherit;
  font-size: var(--text-lg);
}
.pg-btn--primary { background: #3f6fae; border-color: var(--accent-blue); }
.pg-btn:disabled { opacity: 0.45; cursor: default; }
.pg-error { margin-top: 14px; color: #e08a80; }
.pg-recent, .pg-how { margin-top: 28px; }
.pg-recent h2, .pg-how h2 { font-size: var(--text-lg); }
.pg-recent ul { padding-left: 18px; }
.pg-recent li { margin: 4px 0; }
.pg-how ol { max-width: 75ch; padding-left: 20px; }
.pg-how li { margin: 8px 0; opacity: 0.88; }
.pg-party-row { display: flex; gap: 6px; align-items: center; margin-top: 6px; }
.pg-party-row .pg-select { flex: 1; min-width: 0; }
.pg-row-x {
  flex: none; width: 36px; min-height: 36px; border-radius: var(--border-radius-md); border: 1px solid var(--border-color, #444);
  background: none; color: var(--text-muted, #999); cursor: pointer;
}
.pg-row-x:hover { color: var(--text-primary, #eee); }
.pg-add-hero { margin-top: 6px; }
</style>
