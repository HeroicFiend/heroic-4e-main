<script setup lang="ts">
/**
 * DM Screen (roadmap D1) — the between-the-covers lookups as one page:
 * conditions, DCs & improvised damage by level, action economy, death,
 * rests, cover, forced movement. Every panel is PARAPHRASED reference
 * (GSL: never reproduce rules text verbatim) over data the site already
 * trusts (conditions4e, skillChallengeDCs, monsterMath).
 */
import { ref, computed } from 'vue';
import { CONDITIONS_4E } from '../data/conditions4e.js';
import { dcsForLevel } from '../data/skillChallengeDCs.js';
import { DAMAGE_BY_LEVEL } from '../engine/monsterMath.js';
import { generateNpc, NPC_CULTURES, type GeneratedNpc, type NpcCulture } from '../data/npcGenerator.js';

// NPC generator (roadmap B6) — table-driven, one click to a playable NPC.
const npcCulture = ref<NpcCulture | 'any'>('any');
const npc = ref<GeneratedNpc | null>(null);
function rollNpc(): void { npc.value = generateNpc(npcCulture.value); }

const conditions = Object.values(CONDITIONS_4E);
const level = ref(1);
const dcs = computed(() => dcsForLevel(level.value));
const dmg = computed(() => DAMAGE_BY_LEVEL[Math.max(1, Math.min(30, level.value))]);

/** Deep-link a rules term into the compendium's full glossary (the CB
 *  rules glossary lives there — 468 entries with complete rules text). */
const glossaryLink = (term: string) => `/compendium/glossary?q=${encodeURIComponent(term)}`;

const ACTIONS = [
  { name: 'Standard', text: 'The big one — most attacks and powers. Can be traded down for a move or minor.' },
  { name: 'Move', text: 'Walk your speed, shift 1 (no opportunity attacks), run +2 with grant-CA, or stand up.' },
  { name: 'Minor', text: 'Draw a weapon, open a door, sustain a power, pick up an item.' },
  { name: 'Free', text: 'Talk, drop something, drop prone. Any number, even on others\' turns.' },
  { name: 'Immediate (1/round)', text: 'Interrupt resolves before its trigger; reaction after. Never on your own turn.' },
  { name: 'Opportunity', text: 'One per COMBATANT\'s turn. Triggered by leaving a square without shifting, or ranged/area attacks in your reach.' },
];

const COMMON_MOVES = [
  { name: 'Charge', text: 'Move 2+ squares straight at the nearest square you can attack from, then melee basic or bull rush at +1. Ends your turn.' },
  { name: 'Bull rush', text: 'Str vs. Fort — push the target 1 square and shift into the space.' },
  { name: 'Grab', text: 'Str vs. Ref — target is immobilized until it escapes (Acrobatics vs. Ref or Athletics vs. Fort).' },
  { name: 'Aid another', text: 'Easy DC (level-appropriate) — grant an ally +2 on their check or attack, or -2 to an enemy\'s attack against them.' },
  { name: 'Total defense', text: 'Standard action for +2 to all defenses until your next turn.' },
  { name: 'Second wind', text: 'Standard action, once per encounter — spend a surge, +2 to all defenses until your next turn.' },
  { name: 'Ready / Delay', text: 'Ready: pick a trigger + action, act right after it. Delay: slide your whole turn later in the order.' },
];

const DEATH_RULES = [
  'At 0 HP or less: unconscious and dying.',
  'Each turn while dying, roll a death save: under 10 = one strike; 10–19 = hang on; 20+ = spend a surge and wake at surge value.',
  'Three strikes before a rest = dead. Reaching negative bloodied value = dead outright.',
  'Healing a dying character starts them from 0 — any healing brings them up.',
  'First aid (Heal, a standard action, adjacent): DC 10 lets the ally use second wind; DC 15 stabilizes the dying (no death saves until damaged) or grants a save.',
];

const REST_RULES = [
  'Short rest (~5 min): encounter powers refresh; spend any number of surges. Unlimited per day.',
  'Extended rest (6 hours, once per day): full HP, all surges, daily powers, and action points reset to 1.',
  'Milestone (every 2 encounters without an extended rest): gain an action point; some items recharge.',
  'Action point: spend for an extra action on your turn — one per encounter.',
];

const COVER_RULES = [
  'Cover (corner, low wall, ally in the way): -2 to attacks against the target.',
  'Superior cover (arrow slit, portcullis): -5.',
  'Concealment (dim light, fog): -2 to melee/ranged attacks.',
  'Total concealment (can\'t see them at all): -5, and you target a square.',
  'Area and close attacks ignore concealment penalties.',
];

const FORCED_MOVEMENT = [
  'Push = away from you, pull = toward you, slide = any direction.',
  'No opportunity attacks for forced movement, ever.',
  'Can\'t be forced into hindering terrain without a saving throw to fall prone at the edge instead.',
  'Immobilized creatures can still be pushed, pulled, and slid.',
  'Forced movement doesn\'t provoke, but a creature that WALKS away from your reach does.',
];
</script>

<template>
  <div class="dm-screen">
    <header class="ds-header">
      <h1>DM Screen</h1>
      <p class="ds-sub">The lookups that interrupt the game, on one page. Numbers scale with the level picker; everything else is the core loop.</p>
    </header>

    <div class="ds-grid">
      <!-- DCs & damage -->
      <section class="ds-panel">
        <div class="ds-panel-head">
          <h2>DCs &amp; improvised damage</h2>
          <label class="ds-level">Level <input v-model.number="level" type="number" min="1" max="30" /></label>
        </div>
        <div class="ds-dcs">
          <div class="ds-dc"><span>Easy</span><strong>{{ dcs.easy }}</strong></div>
          <div class="ds-dc"><span>Moderate</span><strong>{{ dcs.moderate }}</strong></div>
          <div class="ds-dc"><span>Hard</span><strong>{{ dcs.hard }}</strong></div>
        </div>
        <table class="ds-table">
          <tbody>
            <tr><td>Minor stunt / nuisance</td><td>{{ dmg.low }}</td></tr>
            <tr><td>Solid stunt / typical hazard</td><td>{{ dmg.medium }}</td></tr>
            <tr><td>Big one-shot</td><td>{{ dmg.high }}</td></tr>
          </tbody>
        </table>
        <p class="ds-hint">Also live in the VTT as the p42 panel — with roll buttons.</p>
      </section>

      <!-- Actions -->
      <section class="ds-panel">
        <h2>Action economy</h2>
        <dl class="ds-dl">
          <template v-for="a in ACTIONS" :key="a.name">
            <dt>{{ a.name }}</dt><dd>{{ a.text }}</dd>
          </template>
        </dl>
      </section>

      <!-- Common moves -->
      <section class="ds-panel">
        <h2>Common moves</h2>
        <dl class="ds-dl">
          <template v-for="a in COMMON_MOVES" :key="a.name">
            <dt>
              <router-link class="ds-term" :to="glossaryLink(a.name.split(' / ')[0])" title="Full rules text in the glossary">{{ a.name }}</router-link>
            </dt>
            <dd>{{ a.text }}</dd>
          </template>
        </dl>
        <p class="ds-hint">
          Every term links to the full rules glossary —
          <router-link class="ds-term" to="/compendium/glossary">browse all 468 entries →</router-link>
        </p>
      </section>

      <!-- Conditions -->
      <section class="ds-panel ds-panel--wide">
        <h2>Conditions</h2>
        <div class="ds-conditions">
          <div v-for="c in conditions" :key="c.id" class="ds-cond">
            <span class="ds-cond-icon" :style="{ background: c.color + '33', borderColor: c.color }"><UiGlyph :glyph="c.icon" /></span>
            <div><strong>{{ c.label }}</strong> — {{ c.effect }}</div>
          </div>
        </div>
      </section>

      <!-- Death -->
      <section class="ds-panel">
        <h2>Death &amp; dying</h2>
        <ul class="ds-list"><li v-for="(r, i) in DEATH_RULES" :key="i">{{ r }}</li></ul>
      </section>

      <!-- Rests -->
      <section class="ds-panel">
        <h2>Rests &amp; action points</h2>
        <ul class="ds-list"><li v-for="(r, i) in REST_RULES" :key="i">{{ r }}</li></ul>
      </section>

      <!-- Cover -->
      <section class="ds-panel">
        <h2>Cover &amp; concealment</h2>
        <ul class="ds-list"><li v-for="(r, i) in COVER_RULES" :key="i">{{ r }}</li></ul>
      </section>

      <!-- Forced movement -->
      <section class="ds-panel">
        <h2>Forced movement &amp; opportunity attacks</h2>
        <ul class="ds-list"><li v-for="(r, i) in FORCED_MOVEMENT" :key="i">{{ r }}</li></ul>
      </section>

      <!-- NPC generator -->
      <section class="ds-panel">
        <div class="ds-panel-head">
          <h2>Instant NPC</h2>
          <select v-model="npcCulture" class="ds-select" aria-label="Culture">
            <option value="any">Any folk</option>
            <option v-for="c in NPC_CULTURES" :key="c" :value="c">{{ c[0].toUpperCase() + c.slice(1) }}</option>
          </select>
        </div>
        <button class="ds-roll" @click="rollNpc"><UiGlyph name="dices" /> {{ npc ? 'Another one' : 'Who walks in?' }}</button>
        <div v-if="npc" class="ds-npc">
          <div class="ds-npc-name">{{ npc.name }}</div>
          <dl class="ds-dl">
            <dt>Quirk</dt><dd>{{ npc.quirk }}</dd>
            <dt>Wants</dt><dd>{{ npc.motive }}</dd>
            <dt>Voice</dt><dd>{{ npc.voice }}</dd>
          </dl>
        </div>
        <p v-else class="ds-hint">Name, quirk, motive, and a voice note — enough to run whoever the party just decided to talk to.</p>
      </section>
    </div>
  </div>
</template>

<style scoped>
.dm-screen {
  max-width: 1180px;
  margin: 0 auto;
  padding: var(--space-4);
}

.ds-header h1 { margin: 0 0 var(--space-1); }

.ds-sub {
  color: var(--text-secondary);
  margin: 0 0 var(--space-4);
  font-size: var(--text-base);
}

.ds-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(340px, 100%), 1fr));
  gap: var(--space-3);
  align-items: start;
}

.ds-panel {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: var(--space-3);
  font-size: var(--text-base);
}

.ds-panel--wide { grid-column: 1 / -1; }

.ds-panel h2 {
  margin: 0 0 var(--space-2);
  font-size: var(--text-lg);
}

.ds-panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.ds-panel-head h2 { margin: 0; }

.ds-level {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  font-size: var(--text-xs);
  color: var(--text-secondary);
}

.ds-level input {
  width: 3.4rem;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: 2px var(--space-1);
}

.ds-dcs {
  display: flex;
  gap: var(--space-2);
  margin: var(--space-2) 0;
}

.ds-dc {
  flex: 1;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  padding: var(--space-2);
  text-align: center;
  display: flex;
  flex-direction: column;
}

.ds-dc span { font-size: var(--text-2xs); color: var(--text-secondary); }
.ds-dc strong { font-size: var(--text-xl); }

.ds-table {
  width: 100%;
  border-collapse: collapse;
}

.ds-table td {
  padding: 3px var(--space-1);
  border-bottom: 1px solid var(--border-primary);
}

.ds-table td:last-child {
  text-align: right;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.ds-hint {
  margin: var(--space-2) 0 0;
  font-size: var(--text-2xs);
  color: var(--text-muted, #a2a2a0);
}

.ds-term { color: inherit; text-decoration: underline dotted; text-underline-offset: 3px; }
.ds-term:hover { color: var(--accent); }

.ds-dl { margin: 0; }
.ds-dl dt { font-weight: 700; margin-top: var(--space-2); }
.ds-dl dt:first-child { margin-top: 0; }
.ds-dl dd { margin: 1px 0 0; color: var(--text-secondary); }

.ds-list {
  margin: 0;
  padding-left: 1.1rem;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  color: var(--text-secondary);
}

.ds-conditions {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(320px, 100%), 1fr));
  gap: var(--space-2);
}

.ds-cond {
  display: flex;
  gap: var(--space-2);
  align-items: flex-start;
}

.ds-cond-icon {
  flex-shrink: 0;
  width: 26px;
  height: 26px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid;
  border-radius: var(--border-radius);
  font-size: var(--text-base);
}

.ds-select {
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  padding: 2px var(--space-1);
  font-size: var(--text-xs);
}

.ds-roll {
  width: 100%;
  background: var(--bg-primary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  color: var(--text-primary);
  padding: var(--space-2);
  cursor: pointer;
  margin: var(--space-2) 0;
}

.ds-roll:hover { border-color: var(--accent); }

.ds-npc-name {
  font-size: var(--text-lg);
  font-weight: 700;
  margin-bottom: var(--space-1);
}
</style>
