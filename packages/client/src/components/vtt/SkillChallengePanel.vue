<script setup lang="ts">
/**
 * Skill challenge runner — 4e's signature non-combat structure.
 * State lives on the session doc so the whole table watches it live:
 *   skillChallenge: { name, target, maxFailures, successes, failures,
 *                     log: [{by, skill, success}], active }
 * DM controls; players see progress.
 */
import { ref, computed } from 'vue';
import { updateSessionFields } from '../../firebaseCampaigns.js';
import { SKILL_NAMES } from '../../utils/skillBonuses.js';
import { dcsForLevel } from '@heroic4e/shared/rules/skillDcs.js';
import { skillRowsWithDcs, withLevelDcs, skillDcLabel } from '../../utils/skillChallengeDcs.js';

export interface SkillChallengeState {
  name: string;
  target: number;
  maxFailures: number;
  successes: number;
  failures: number;
  log: Array<{ by: string; skill: string; success: boolean }>;
  active: boolean;
  /** Optional context carried from a saved (Encounter Builder) challenge so the
   *  whole table sees what it's about + which skills are primary. Absent on
   *  manually-started or older challenges. */
  goal?: string;
  primarySkills?: string[];
  /** 0.8.345 (bNcLntsYZmCj3KS4TEnv — "no display for DC of any of these checks"): the challenge's level
   *  (the DC table it is set against) and each primary skill's difficulty and DC, as the Encounter Builder saved them.
   *  Absent on older challenges; the level alone still gives the easy / moderate / hard line. */
  level?: number;
  primary?: Array<{ skill: string; tier: 'easy' | 'moderate' | 'hard'; dc: number }>;
  /** 0.8.349 (owed from 0.8.345): the saved SECONDARY skills with their DCs (they help but do not count as the
   *  challenge's main successes). Absent on older challenges. */
  secondary?: Array<{ skill: string; tier: 'easy' | 'moderate' | 'hard'; dc: number }>;
}

const props = defineProps<{
  campaignId: string;
  isDm: boolean;
  challenge: SkillChallengeState | null | undefined;
  partyNames: string[];
}>();

const emit = defineEmits<{ (e: 'log', message: string): void }>();

// Setup form (DM)
const name = ref('');
const complexity = ref(1);
const COMPLEXITY_TARGETS = [4, 6, 8, 10, 12]; // successes needed, complexity 1-5
// Context stashed from a loaded saved challenge (carried into the live state).
const loadedGoal = ref('');
const loadedPrimarySkills = ref<string[]>([]);
// 0.8.345: the level the DCs are read from (a saved challenge brings its own; a hand-made one is set here) and the
// saved primary skills with their difficulty.
const scLevel = ref(1);
const loadedPrimary = ref<Array<{ skill: string; tier: 'easy' | 'moderate' | 'hard'; dc: number }>>([]);
const loadedSecondary = ref<Array<{ skill: string; tier: 'easy' | 'moderate' | 'hard'; dc: number }>>([]);
const secondaryWithDcs = computed(() => (props.challenge?.secondary ?? []).map(skillDcLabel));
const TIERS = new Set(['easy', 'moderate', 'hard']);
function dcLineFor(level: number | undefined): string {
  const lv = Math.max(1, Math.min(30, Number(level) || 1));
  const d = dcsForLevel(lv);
  return `Level ${lv} DCs — easy ${d.easy} · moderate ${d.moderate} · hard ${d.hard}`;
}
const setupDcLine = computed(() => dcLineFor(scLevel.value));
/** The primary skills with their DCs, for the running view: the saved rows, or the plain names of an older challenge. */
const primaryWithDcs = computed(() => {
  const ch = props.challenge;
  if (!ch) return [];
  if (ch.primary?.length) return ch.primary.map(p => `${p.skill} DC ${p.dc} (${p.tier})`);
  return ch.primarySkills ?? [];
});

// Saved-challenge picker (mirrors EncounterSetup's saved-encounter loader).
const showSaved = ref(false);
const savedChallenges = ref<Array<{ id: string; name: string; payload: Record<string, unknown> }>>([]);
const savedLoading = ref(false);
const savedError = ref('');

// Result entry (DM)
const entrySkill = ref('Perception');
const entryBy = ref('');

async function toggleSavedList() {
  showSaved.value = !showSaved.value;
  if (!showSaved.value || savedChallenges.value.length > 0) return;
  savedLoading.value = true;
  savedError.value = '';
  try {
    const { listPrepDocs, useFirebaseAuth } = await import('../../firebase.js');
    const uid = useFirebaseAuth().currentUser.value?.uid;
    if (!uid) throw new Error('Sign in to load saved challenges.');
    savedChallenges.value = (await listPrepDocs(uid, 'skillChallenge'))
      .map(d => ({ id: d.id, name: d.name, payload: d.payload }));
  } catch (e) {
    savedError.value = e instanceof Error ? e.message : 'Could not load saved challenges.';
  } finally {
    savedLoading.value = false;
  }
}

/** Populate the setup form from a saved challenge; the DM reviews then hits Begin. */
function loadSaved(docItem: { name: string; payload: Record<string, unknown> }) {
  const p = docItem.payload;
  name.value = (p.name as string) || docItem.name || '';
  const cx = Number(p.complexity);
  complexity.value = cx >= 1 && cx <= 5 ? cx : 1;
  loadedGoal.value = (p.goal as string) || '';
  const prim = Array.isArray(p.primarySkills) ? p.primarySkills : [];
  loadedPrimarySkills.value = prim
    .map(r => (r && typeof r === 'object' ? String((r as { skill?: string }).skill ?? '') : ''))
    .filter(Boolean);
  // 0.8.345: the saved level and each primary skill's difficulty → the DC the table shows beside the skill.
  const lv = Number(p.level);
  scLevel.value = lv >= 1 && lv <= 30 ? lv : 1;
  const dcs = dcsForLevel(scLevel.value);
  loadedPrimary.value = prim
    .map(r => {
      if (!r || typeof r !== 'object') return null;
      const row = r as { skill?: string; tier?: string };
      const skill = String(row.skill ?? '').trim();
      if (!skill) return null;
      const tier = (TIERS.has(String(row.tier)) ? String(row.tier) : 'moderate') as 'easy' | 'moderate' | 'hard';
      return { skill, tier, dc: dcs[tier] };
    })
    .filter((r): r is { skill: string; tier: 'easy' | 'moderate' | 'hard'; dc: number } => !!r);
  // 0.8.349: the secondary skills (the Encounter Builder adds them at 'easy' by default).
  loadedSecondary.value = skillRowsWithDcs(p.secondarySkills, scLevel.value, 'easy');
  showSaved.value = false;
}

const c = computed(() => props.challenge ?? null);
const done = computed(() => !!c.value && (c.value.successes >= c.value.target || c.value.failures >= c.value.maxFailures));
const won = computed(() => !!c.value && c.value.successes >= c.value.target);

async function start() {
  if (!name.value.trim()) return;
  const target = COMPLEXITY_TARGETS[complexity.value - 1] ?? 4;
  const goal = loadedGoal.value.trim();
  const primarySkills = loadedPrimarySkills.value;
  const level = Math.max(1, Math.min(30, Number(scLevel.value) || 1));
  // 0.8.345: a hand-made challenge names its primary skills nowhere, so the level's DC line is what the table sees;
  // a saved one carries each skill's own DC.
  const primary = loadedPrimary.value.map(p => ({ ...p, dc: dcsForLevel(level)[p.tier] }));
  const secondary = withLevelDcs(loadedSecondary.value, level);
  await updateSessionFields(props.campaignId, {
    skillChallenge: {
      name: name.value.trim(), target, maxFailures: 3,
      successes: 0, failures: 0, log: [], active: true,
      ...(goal ? { goal } : {}),
      ...(primarySkills.length ? { primarySkills } : {}),
      level,
      ...(primary.length ? { primary } : {}),
      ...(secondary.length ? { secondary } : {}),
    },
  });
  // Default the result-entry skill to the first primary skill, if any.
  if (primarySkills.length && SKILL_NAMES.includes(primarySkills[0])) entrySkill.value = primarySkills[0];
  emit('log', `Skill challenge begins: ${name.value.trim()} (${target} successes before 3 failures; ${dcLineFor(level)})`);
  name.value = '';
  loadedGoal.value = '';
  loadedPrimarySkills.value = [];
  loadedPrimary.value = [];
  loadedSecondary.value = [];
}

async function record(success: boolean) {
  if (!c.value) return;
  const next: SkillChallengeState = {
    ...c.value,
    successes: c.value.successes + (success ? 1 : 0),
    failures: c.value.failures + (success ? 0 : 1),
    log: [...c.value.log, { by: entryBy.value || 'Someone', skill: entrySkill.value, success }].slice(-30),
  };
  await updateSessionFields(props.campaignId, { skillChallenge: next });
  emit('log', `${entryBy.value || 'Someone'} — ${entrySkill.value} ${success ? 'SUCCESS' : 'failure'} (${next.successes}/${next.target}, ${next.failures} fail)`);
  if (next.successes >= next.target) emit('log', `🎉 Skill challenge complete: ${next.name}!`);
  else if (next.failures >= next.maxFailures) emit('log', `💥 Skill challenge failed: ${next.name}.`);
}

async function end() {
  await updateSessionFields(props.campaignId, { skillChallenge: null });
}
</script>

<template>
  <div class="sc-panel">
    <div class="sc-header">Skill Challenge</div>

    <!-- No challenge running -->
    <template v-if="!c || !c.active">
      <div v-if="isDm" class="sc-setup">
        <button class="sc-btn sc-load-toggle" @click="toggleSavedList">
          {{ showSaved ? '▾' : '▸' }} Load a saved challenge
        </button>
        <div v-if="showSaved" class="sc-saved">
          <p v-if="savedLoading" class="sc-empty"><UiLoading /></p>
          <p v-else-if="savedError" class="sc-empty sc-err">{{ savedError }}</p>
          <p v-else-if="savedChallenges.length === 0" class="sc-empty">
            No saved challenges. Build them in the Encounter Builder.
          </p>
          <button
            v-for="sc in savedChallenges"
            :key="sc.id"
            class="sc-saved-row"
            @click="loadSaved(sc)"
          >{{ sc.name || 'Untitled' }}</button>
        </div>

        <input v-model="name" class="sc-input" placeholder="Name — e.g. 'Escape the collapsing crypt'" maxlength="80" />
        <label class="sc-complexity">Complexity
          <select v-model.number="complexity" class="sc-select">
            <option v-for="n in 5" :key="n" :value="n">{{ n }} ({{ COMPLEXITY_TARGETS[n - 1] }} successes)</option>
          </select>
        </label>
        <!-- 0.8.345: the level the DCs are read from, and the DC line itself. -->
        <label class="sc-complexity">Level
          <input v-model.number="scLevel" type="number" min="1" max="30" class="sc-input sc-level" />
          <span class="sc-dcs">{{ setupDcLine }}</span>
        </label>
        <div v-if="loadedGoal || loadedPrimarySkills.length || loadedSecondary.length" class="sc-loaded-hint">
          <span v-if="loadedGoal">{{ loadedGoal }}</span>
          <span v-if="loadedPrimary.length" class="sc-loaded-skills">Primary: {{ loadedPrimary.map(p => `${p.skill} DC ${dcsForLevel(Math.max(1, Math.min(30, Number(scLevel) || 1)))[p.tier]} (${p.tier})`).join(', ') }}</span>
          <span v-else-if="loadedPrimarySkills.length" class="sc-loaded-skills">Primary: {{ loadedPrimarySkills.join(', ') }}</span>
          <span v-if="loadedSecondary.length" class="sc-loaded-skills sc-secondary">Secondary: {{ withLevelDcs(loadedSecondary, scLevel).map(skillDcLabel).join(', ') }}</span>
        </div>
        <button class="sc-btn sc-btn--primary" :disabled="!name.trim()" @click="start">Begin challenge</button>
      </div>
      <p v-else class="sc-empty">No skill challenge running.</p>
    </template>

    <!-- Running / finished -->
    <template v-else>
      <div class="sc-name">{{ c.name }}</div>
      <p v-if="c.goal" class="sc-goal">{{ c.goal }}</p>
      <!-- 0.8.345 (bNcLntsYZmCj3KS4TEnv): each primary skill with its DC, and the level's DC line for any
           other check the DM calls for — the whole table sees it, not only the DM. -->
      <p v-if="primaryWithDcs.length" class="sc-primary">Primary: {{ primaryWithDcs.join(', ') }}</p>
      <p v-if="secondaryWithDcs.length" class="sc-primary sc-secondary">Secondary: {{ secondaryWithDcs.join(', ') }}</p>
      <p v-if="c.level" class="sc-dcs">{{ dcLineFor(c.level) }}</p>
      <div class="sc-track">
        <div class="sc-pips">
          <span v-for="n in c.target" :key="'s' + n" class="sc-pip" :class="{ filled: n <= c.successes }">●</span>
        </div>
        <div class="sc-score">
          <span class="sc-succ">{{ c.successes }}/{{ c.target }} successes</span>
          <span class="sc-fail">{{ c.failures }}/{{ c.maxFailures }} failures</span>
        </div>
      </div>

      <div v-if="done" class="sc-result" :class="won ? 'sc-result--win' : 'sc-result--loss'">
        <UiGlyph :name="won ? 'party-popper' : 'flame'" /> {{ won ? 'Challenge complete!' : 'Challenge failed.' }}
      </div>

      <template v-if="isDm && !done">
        <div class="sc-entry">
          <select v-model="entryBy" class="sc-select">
            <option value="">Who?</option>
            <option v-for="p in partyNames" :key="p" :value="p">{{ p }}</option>
          </select>
          <select v-model="entrySkill" class="sc-select">
            <option v-for="s in SKILL_NAMES" :key="s" :value="s">{{ s }}</option>
          </select>
        </div>
        <div class="sc-entry">
          <button class="sc-btn sc-btn--succ" @click="record(true)">✓ Success</button>
          <button class="sc-btn sc-btn--fail" @click="record(false)">✗ Failure</button>
        </div>
      </template>

      <div v-if="c.log.length > 0" class="sc-log">
        <div v-for="(l, i) in [...c.log].reverse().slice(0, 10)" :key="i" class="sc-log-line" :class="l.success ? 'ok' : 'bad'">
          {{ l.success ? '✓' : '✗' }} {{ l.by }} — {{ l.skill }}
        </div>
      </div>

      <button v-if="isDm" class="sc-btn sc-end" @click="end">{{ done ? 'Clear' : 'Abandon challenge' }}</button>
    </template>
  </div>
</template>

<style scoped>
.sc-panel { display: flex; flex-direction: column; gap: 8px; padding: 10px; overflow-y: auto; flex: 1; }
.sc-header {
  font-size: var(--text-xs); font-weight: 700; text-transform: uppercase;
  letter-spacing: 0.05em; color: var(--text-muted, #999);
}
.sc-setup { display: flex; flex-direction: column; gap: 6px; }
.sc-input, .sc-select {
  background: var(--bg-primary, #131315); color: var(--text-primary, #e8e6e1);
  border: 1px solid var(--border-color, #333); border-radius: var(--border-radius);
  padding: 5px 8px; font-size: var(--text-sm);
}
.sc-complexity { display: flex; align-items: center; gap: 8px; font-size: var(--text-sm); color: var(--text-muted, #999); }
.sc-btn {
  padding: 5px 12px; background: none;
  border: 1px solid var(--border-color, #333); border-radius: var(--border-radius);
  color: var(--text-muted, #999); font-size: var(--text-sm); cursor: pointer;
}
.sc-btn--primary { border-color: var(--accent, #c9a227); color: var(--accent, #c9a227); }
.sc-btn--succ { border-color: var(--accent-green); color: var(--accent-green); flex: 1; }
.sc-btn--fail { border-color: var(--accent-red); color: var(--accent-red); flex: 1; }
.sc-empty { font-size: var(--text-sm); color: var(--text-muted, #999); margin: 0; }
.sc-err { color: var(--accent-red); }
.sc-load-toggle { align-self: flex-start; color: var(--accent, #c9a227); border-color: transparent; padding: 2px 0; }
.sc-saved { display: flex; flex-direction: column; gap: 2px; padding: 4px; border: 1px solid var(--border-color, #333); border-radius: var(--border-radius); max-height: 160px; overflow-y: auto; }
.sc-saved-row {
  text-align: left; background: none; border: none; cursor: pointer;
  padding: 4px 6px; border-radius: var(--border-radius-sm); font-size: var(--text-sm); color: var(--text-primary, #e8e6e1);
}
.sc-saved-row:hover { background: var(--bg-hover, rgba(255,255,255,0.06)); color: var(--accent, #c9a227); }
.sc-loaded-hint { display: flex; flex-direction: column; gap: 2px; font-size: var(--text-xs); color: var(--text-muted, #999); }
.sc-loaded-skills { color: var(--accent, #c9a227); }
.sc-name { font-weight: 700; font-size: var(--text-lg); color: var(--text-primary, #e8e6e1); }
.sc-goal { font-size: var(--text-sm); color: var(--text-secondary, #bbb); margin: 0; font-style: italic; }
.sc-primary { font-size: var(--text-xs); color: var(--accent, #c9a227); margin: 0; }
.sc-secondary { opacity: 0.85; font-weight: 400; }
.sc-dcs { font-size: var(--text-xs); color: var(--text-muted, #999); margin: 0; }
.sc-level { width: 3.4rem; padding: 3px 6px; }
.sc-pips { display: flex; gap: 3px; flex-wrap: wrap; }
.sc-pip { color: var(--border-color, #333); font-size: var(--text-base); }
.sc-pip.filled { color: var(--accent-green); }
.sc-score { display: flex; justify-content: space-between; font-size: var(--text-xs); margin-top: 2px; }
.sc-succ { color: var(--accent-green); }
.sc-fail { color: var(--accent-red); }
.sc-result { padding: 8px; border-radius: var(--border-radius); text-align: center; font-weight: 700; }
.sc-result--win { background: rgba(46, 204, 113, 0.12); color: var(--accent-green); }
.sc-result--loss { background: rgba(224, 82, 82, 0.12); color: var(--accent-red); }
.sc-entry { display: flex; gap: 6px; }
.sc-entry .sc-select { flex: 1; }
.sc-log { display: flex; flex-direction: column; gap: 2px; }
.sc-log-line { font-size: var(--text-xs); }
.sc-log-line.ok { color: #7fce9e; }
.sc-log-line.bad { color: #d98a8a; }
.sc-end { align-self: flex-start; }
</style>
