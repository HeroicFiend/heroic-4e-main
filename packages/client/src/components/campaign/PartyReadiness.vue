<script setup lang="ts">
/**
 * PartyReadiness — the DM's paper-napkin party math, computed (roadmap A4).
 * Role balance, defense spread, surge pool, and skill coverage from the
 * builder-stamped cachedStats + saved payloads — no engine run, no API
 * hits. Weak defenses are flagged RELATIVE to the party median (≥3 below),
 * so the signal works at every level without hardcoding target numbers.
 */
import { computed } from 'vue';
import type { DeepReadonly } from 'vue';
import type { PartyCharacter } from '../../composables/usePartyState.js';

const props = defineProps<{
  partyChars: readonly DeepReadonly<PartyCharacter>[];
}>();

const ROLES = ['Defender', 'Leader', 'Striker', 'Controller'] as const;
const ROLE_ICONS: Record<string, string> = {
  Defender: '🛡', Leader: '✚', Striker: '⚔', Controller: '🌀',
};

/** Skills whose absence bites at most tables. */
const KEY_SKILLS = ['Perception', 'Insight', 'Thievery', 'Arcana', 'Heal', 'Athletics', 'Diplomacy', 'Stealth'];

const roleCounts = computed(() => {
  const counts = new Map<string, number>();
  for (const c of props.partyChars) {
    const key = c.role ?? (c.className?.startsWith('Hybrid') ? 'Hybrid' : 'Unknown');
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
});

const missingRoles = computed(() =>
  props.partyChars.length >= 3
    ? ROLES.filter(r => !roleCounts.value.get(r))
    : []);

interface DefRow {
  charId: string;
  name: string;
  level: number | null;
  stale: boolean;
  /** 0.8.353 (B-RULES4): someone else's character saved before the current rules (utils/stampAdvisory). */
  stampNote: string | null;
  ac: number | null;
  fort: number | null;
  ref: number | null;
  will: number | null;
  weak: Set<string>;
  maxHp: number | null;
  surges: number | null;
}

const defRows = computed<DefRow[]>(() => {
  const rows: DefRow[] = props.partyChars.map(c => ({
    charId: c.charId,
    name: c.name,
    level: c.level,
    stale: !c.cachedStats,
    stampNote: c.stampNote ?? null,
    ac: c.cachedStats?.defenses.ac ?? null,
    fort: c.cachedStats?.defenses.fortitude ?? null,
    ref: c.cachedStats?.defenses.reflex ?? null,
    will: c.cachedStats?.defenses.will ?? null,
    weak: new Set<string>(),
    maxHp: c.cachedStats?.maxHp ?? null,
    surges: c.cachedStats?.surgesPerDay ?? null,
  }));
  // Flag any non-AC defense ≥3 under the party median for that defense —
  // the classic "the whole party gets hit on Will" discovery, pre-session.
  for (const key of ['fort', 'ref', 'will'] as const) {
    const vals = rows.map(r => r[key]).filter((v): v is number => v != null).sort((a, b) => a - b);
    if (vals.length < 2) continue;
    const median = vals[Math.floor(vals.length / 2)];
    for (const r of rows) {
      const v = r[key];
      if (v != null && median - v >= 3) r.weak.add(key);
    }
  }
  return rows;
});

const surgePool = computed(() =>
  defRows.value.reduce((sum, r) => sum + (r.surges ?? 0), 0));

const staleCount = computed(() => defRows.value.filter(r => r.stale).length);
const stampNoteCount = computed(() => defRows.value.filter(r => !r.stale && r.stampNote).length);

const skillCoverage = computed(() =>
  KEY_SKILLS.map(skill => ({
    skill,
    names: props.partyChars.filter(c => c.trainedSkills.includes(skill)).map(c => c.name),
  })));

const uncoveredSkills = computed(() =>
  skillCoverage.value.filter(s => s.names.length === 0).map(s => s.skill));
</script>

<template>
  <div v-if="partyChars.length" class="readiness">
    <h3 class="section-title">Party Readiness</h3>

    <div class="rd-roles">
      <span
        v-for="role in ROLES" :key="role"
        class="rd-role" :class="{ 'rd-role--missing': missingRoles.includes(role) }"
      >
        {{ ROLE_ICONS[role] }} {{ role }} × {{ roleCounts.get(role) ?? 0 }}
      </span>
      <span v-if="roleCounts.get('Hybrid')" class="rd-role"><UiGlyph name="flask-round" /> Hybrid × {{ roleCounts.get('Hybrid') }}</span>
    </div>
    <p v-if="missingRoles.length" class="rd-note">
      No {{ missingRoles.join(' or ').toLowerCase() }} in the party — expect
      {{ missingRoles.includes('Leader') ? 'healing to run thin' : missingRoles.includes('Defender') ? 'squishy characters taking the hits' : 'fights to run long' }}.
    </p>

    <div class="rd-table-wrap">
      <table class="rd-table">
        <thead>
          <tr><th>Character</th><th>Lv</th><th>HP</th><th>Surges</th><th>AC</th><th>Fort</th><th>Ref</th><th>Will</th></tr>
        </thead>
        <tbody>
          <tr v-for="r in defRows" :key="r.charId">
            <td class="rd-name">{{ r.name }}<span v-if="r.stale" class="rd-stale" title="Saved before stat snapshots — open and re-save in the builder to populate"> ⟳</span><span v-else-if="r.stampNote" class="rd-stale rd-stamp-note" :title="r.stampNote" :aria-label="r.stampNote" data-testid="stamp-note"> ⓘ</span></td>
            <td>{{ r.level ?? '—' }}</td>
            <td>{{ r.maxHp ?? '—' }}</td>
            <td>{{ r.surges ?? '—' }}</td>
            <td>{{ r.ac ?? '—' }}</td>
            <td :class="{ 'rd-weak': r.weak.has('fort') }">{{ r.fort ?? '—' }}</td>
            <td :class="{ 'rd-weak': r.weak.has('ref') }">{{ r.ref ?? '—' }}</td>
            <td :class="{ 'rd-weak': r.weak.has('will') }">{{ r.will ?? '—' }}</td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="rd-sub">
      Party surge pool: <strong>{{ surgePool }}</strong>
      <template v-if="staleCount"> · {{ staleCount }} character{{ staleCount === 1 ? '' : 's' }} need a re-save (⟳) for full numbers</template>
      <template v-if="stampNoteCount"> · {{ stampNoteCount }} saved before the current rules (ⓘ) — their owners' next saves update them</template>
      · Flagged defenses sit 3+ under the party median.
    </p>

    <div class="rd-skills">
      <span
        v-for="s in skillCoverage" :key="s.skill"
        class="rd-skill" :class="{ 'rd-skill--uncovered': s.names.length === 0 }"
        :title="s.names.length ? `Trained: ${s.names.join(', ')}` : 'Nobody is trained'"
      >
        {{ s.skill }}<template v-if="s.names.length"> ✓</template>
      </span>
    </div>
    <p v-if="uncoveredSkills.length" class="rd-note">
      Nobody is trained in {{ uncoveredSkills.join(', ') }}.
    </p>
  </div>
</template>

<style scoped>
.readiness { margin-top: var(--space-4); }

.rd-roles {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.rd-role {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: 999px;
  padding: 2px 10px;
  font-size: var(--text-sm);
}

.rd-role--missing {
  border-color: var(--accent-amber);
  color: var(--accent-amber);
}

.rd-note {
  margin: var(--space-2) 0 0;
  font-size: var(--text-xs);
  color: var(--accent-amber);
}

.rd-table-wrap {
  margin-top: var(--space-3);
  overflow-x: auto;
}

.rd-table {
  width: 100%;
  border-collapse: collapse;
  font-size: var(--text-sm);
}

.rd-table th {
  text-align: left;
  color: var(--text-muted, #a2a2a0);
  font-weight: 500;
  padding: var(--space-1) var(--space-2);
  border-bottom: 1px solid var(--border-primary);
}

.rd-table td {
  padding: var(--space-1) var(--space-2);
  border-bottom: 1px solid var(--border-primary);
  font-variant-numeric: tabular-nums;
}

.rd-name { font-weight: 600; }

.rd-stale {
  color: var(--accent-amber);
  cursor: help;
}

.rd-weak {
  color: var(--accent-amber);
  font-weight: 700;
}

.rd-sub {
  margin: var(--space-2) 0 0;
  font-size: var(--text-xs);
  color: var(--text-muted, #a2a2a0);
}

.rd-skills {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
  margin-top: var(--space-3);
}

.rd-skill {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  padding: 1px 8px;
  font-size: var(--text-xs);
}

.rd-skill--uncovered {
  border-style: dashed;
  color: var(--text-muted, #a2a2a0);
}
</style>
