<script setup lang="ts">
/**
 * New to 4e? — the newcomer primer the landing page never had (persona
 * audit). Five minutes of vocabulary so the builder, compendium, and a
 * first session all make sense. Content deliberately sticks to the
 * uncontroversial core rules (PHB ch.1–2 level of detail).
 */
import { setPageMeta } from '../composables/usePageMeta.js';
import { siteName } from '../site.js';

setPageMeta({
  title: `New to D&D 4e? Start here | ${siteName()}`,
  description: 'A five-minute primer on D&D 4th Edition: roles, powers, healing surges, and how a turn works — then build your first character free in the browser.',
  canonicalPath: '/new-to-4e',
});

const ROLES = [
  { name: 'Defender', color: 'var(--role-defender, #5b8dd9)', text: 'The armored wall. You lock enemies down and punish them for attacking anyone else. Classic picks: Fighter, Paladin.' },
  { name: 'Striker', color: 'var(--role-striker, #d95b5b)', text: 'The damage dealer. You single out one enemy at a time and delete it. Classic picks: Rogue, Ranger.' },
  { name: 'Leader', color: 'var(--role-leader, #5bbd72)', text: 'The captain. You heal, buff, and hand allies free attacks — bossy in the best way. Classic picks: Cleric, Warlord.' },
  { name: 'Controller', color: 'var(--role-controller, #9b6dd9)', text: 'The battlefield shaper. You hit groups, create zones, and ruin enemy plans. Classic pick: Wizard.' },
];

const USAGES = [
  { label: 'At-Will', cls: 'chip--green', text: 'Your bread and butter — use them every single turn, forever.' },
  { label: 'Encounter', cls: 'chip--red', text: 'Once per fight. They come back after a 5-minute short rest.' },
  { label: 'Daily', cls: 'chip--daily', text: 'Once per day — your big spectacular moment. Back after a full night\'s (extended) rest.' },
  { label: 'Utility', cls: '', text: 'Non-attack tricks: defenses, movement, healing. Gained at even-ish levels.' },
];

const VOCAB = [
  { term: 'Healing surge', text: 'Your daily healing budget. Each surge you spend restores a quarter of your max HP. Most healing requires spending one.' },
  { term: 'Second wind', text: 'Once per fight, spend a standard action (and a surge) to heal yourself and get +2 to all defenses for a round.' },
  { term: 'Bloodied', text: 'Below half HP. It\'s public information, and some powers get scarier — yours and theirs — against bloodied targets.' },
  { term: 'Marked', text: 'A defender tagged you: attack anyone but them and you take a -2 and usually some punishment. Tanking, but it actually works.' },
  { term: 'Saving throw', text: 'At the end of your turn, roll a d20 for each "save ends" effect on you: 10 or higher shakes it off.' },
  { term: 'Action point', text: 'Spend one to take an extra action on your turn. You start each day with one and earn more by pushing on (a "milestone" = every two fights without an extended rest).' },
];
</script>

<template>
  <div class="primer-page">
    <header class="primer-hero">
      <p class="primer-kicker">New to 4th Edition?</p>
      <h1 class="primer-title">Five minutes and you're dangerous.</h1>
      <p class="primer-lede">
        D&amp;D 4e is the tactical edition: combat on a grid, characters built
        from clear roles, and every class runs on the same simple engine —
        pick powers, use them at the right moment, look heroic doing it.
      </p>
    </header>

    <section class="primer-section">
      <h2>How a turn works</h2>
      <p>
        On your turn you get three actions: a <strong>standard</strong>
        (usually an attack), a <strong>move</strong>, and a
        <strong>minor</strong> (draw a weapon, open a door, small power).
        You can always trade a bigger action for a smaller one. That's it —
        that's the whole engine.
      </p>
    </section>

    <section class="primer-section">
      <h2>Pick a role, then a class</h2>
      <p>Every class belongs to one of four party roles. Pick the job you want at the table and the class list gets much smaller:</p>
      <div class="role-grid">
        <div v-for="r in ROLES" :key="r.name" class="role-card" :style="{ borderLeftColor: r.color }">
          <h3 :style="{ color: r.color }">{{ r.name }}</h3>
          <p>{{ r.text }}</p>
        </div>
      </div>
      <p class="primer-note">In the character builder, classes marked <span class="starter-star">★ good first pick</span> are the straightforward classics.</p>
    </section>

    <section class="primer-section">
      <h2>Powers: your moves</h2>
      <p>Instead of one big spell list, every character has a small hand of <strong>powers</strong>, sorted by how often you can use them:</p>
      <ul class="usage-list">
        <li v-for="u in USAGES" :key="u.label">
          <span class="chip" :class="u.cls">{{ u.label }}</span>
          <span>{{ u.text }}</span>
        </li>
      </ul>
    </section>

    <section class="primer-section">
      <h2>Six words you'll hear constantly</h2>
      <dl class="vocab-list">
        <template v-for="v in VOCAB" :key="v.term">
          <dt>{{ v.term }}</dt>
          <dd>{{ v.text }}</dd>
        </template>
      </dl>
      <p class="primer-note">
        Everything else lives in the
        <router-link to="/compendium/glossary">rules glossary</router-link>
        — 468 terms, searchable — and the
        <router-link to="/rules-primer">rules primer</router-link>
        walks through a whole turn, healing and rests in plain words.
      </p>
    </section>

    <section class="primer-section primer-cta">
      <h2>Ready?</h2>
      <p>The builder handles every rule for you — prerequisites, math, the lot. You just make the fun choices. No account needed.</p>
      <div class="primer-cta-row">
        <router-link to="/builder" class="btn btn--primary btn--large">Build your first character</router-link>
        <router-link to="/community" class="btn btn--secondary">Browse example characters</router-link>
      </div>
    </section>
  </div>
</template>

<style scoped>
.primer-page {
  max-width: 760px;
  margin: 0 auto;
  padding: var(--space-8) var(--space-4) var(--space-8);
}

.primer-hero { margin-bottom: var(--space-8); }
.primer-kicker {
  font-size: var(--text-sm);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--accent-gold);
  margin: 0 0 var(--space-2);
}
.primer-title {
  font-family: var(--font-display, inherit);
  font-size: clamp(1.8rem, 5vw, 2.6rem);
  color: var(--text-primary);
  margin: 0 0 var(--space-3);
  line-height: 1.15;
}
.primer-lede {
  font-size: var(--text-base);
  color: var(--text-secondary);
  line-height: 1.6;
  margin: 0;
}

.primer-section { margin-bottom: var(--space-8); }
.primer-section h2 {
  font-size: var(--text-xl);
  color: var(--text-primary);
  margin: 0 0 var(--space-3);
}
.primer-section p {
  color: var(--text-secondary);
  line-height: 1.6;
  margin: 0 0 var(--space-3);
}

.role-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
  gap: var(--space-3);
  margin: var(--space-4) 0;
}
.role-card {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-left: 3px solid;
  border-radius: var(--border-radius-md);
  padding: var(--space-3) var(--space-4);
}
.role-card h3 { margin: 0 0 var(--space-1); font-size: var(--text-base); }
.role-card p { margin: 0; font-size: var(--text-sm); }

.starter-star { color: var(--accent-gold); font-weight: 700; white-space: nowrap; }

.usage-list {
  list-style: none;
  padding: 0;
  margin: var(--space-4) 0 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.usage-list li {
  display: flex;
  align-items: baseline;
  gap: var(--space-3);
  color: var(--text-secondary);
  line-height: 1.5;
}
.usage-list .chip { flex-shrink: 0; min-width: 86px; justify-content: center; font-weight: 700; }

.vocab-list { margin: var(--space-4) 0 var(--space-3); }
.vocab-list dt {
  font-weight: 700;
  color: var(--accent-gold);
  margin-top: var(--space-3);
}
.vocab-list dd {
  margin: 2px 0 0;
  color: var(--text-secondary);
  line-height: 1.55;
}

.primer-note { font-size: var(--text-sm); color: var(--text-muted); }
.primer-note a { color: var(--accent-gold); }

.primer-cta {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: var(--space-5);
  text-align: center;
}
.primer-cta-row {
  display: flex;
  justify-content: center;
  gap: var(--space-3);
  flex-wrap: wrap;
  margin-top: var(--space-4);
}
</style>
