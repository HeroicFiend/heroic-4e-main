<script setup lang="ts">
/**
 * Rules primer — "New to 4e" in plain language, filed under the Glossary
 * (4e Discord feature-ideas, 0.8.317). The /new-to-4e page sells
 * the edition in five minutes; this one walks a new player through what
 * actually happens at the table. Written from scratch in the site's own
 * words — not book text — and every rules term links to its glossary entry
 * (ids read from the live compendium, /api/search).
 */
import { setPageMeta } from '../composables/usePageMeta.js';
import { siteName } from '../site.js';

setPageMeta({
  title: `Rules primer: new to 4e | ${siteName()}`,
  description: 'A plain-language walk through D&D 4th Edition play: your turn, powers, attacks and defenses, hit points and healing surges, action points, conditions, rests and skill checks.',
  canonicalPath: '/rules-primer',
});

/** Glossary entries in the compendium, by the term the primer uses. */
const G: Record<string, string> = {
  standard: 'b5df3b40-3651-4a26-a773-27d1f01ba6fb',
  move: '2b2c9bc3-0b6e-4a3b-a16d-6050893b5b3e',
  minor: '8652f463-12a5-4242-bfb3-a4391209f04e',
  free: '6009dc9a-7b82-46b8-8357-1142070bf97c',
  initiative: '7aadc383-6805-439f-b737-a7343213b5c5',
  opportunity: '545d603e-3dc8-44b5-bbb3-6148d579bd6b',
  combatAdvantage: '10626d73-420b-493a-961e-e5a58419bc16',
  crit: 'f7358dc3-6526-4859-98fa-83980af40148',
  hp: 'd40178df-d596-4e7e-ac92-411b00c84224',
  tempHp: 'd01925e2-bd53-40e0-a090-5818686a2f73',
  surge: '185a9828-e964-452e-b730-3fc7f1b5ad6c',
  secondWind: '8e5b21f3-e7c6-4c10-ab6a-6d40efcd92de',
  dying: '92102ee7-0db4-4070-a674-44840a1c5172',
  actionPoints: 'de5c58b9-1194-450e-a294-a2b40cef1697',
  milestone: '5a98c768-1443-4553-9eda-497a4c9d89d5',
  saves: '84cc8ae7-eebb-47bd-9c22-cad5b6e70760',
  ongoing: '5c6629fb-b84d-4857-90c7-bde10e90ecf7',
  conditions: '63df1126-975f-414a-bcaf-9e058a5ccfe9',
  shortRest: '6a6ff973-c3f8-4131-bd25-2cb150caa4e0',
  extendedRest: '87379dc9-7cd9-4825-b4dd-63c18ffddcd5',
};
const entry = (key: keyof typeof G) => `/entry/${G[key]}`;

/** The conditions a new player meets first, each to its glossary entry. */
const CONDITIONS: Array<{ name: string; id: string; gist: string }> = [
  { name: 'Marked', id: '3e9795b3-f861-42df-a0cb-afb47a2b8105', gist: 'a foe has called you out; attacks that leave them out take a −2' },
  { name: 'Dazed', id: '9ebf704d-d132-4507-b0c6-6495cec2fe8f', gist: 'one action on your turn, and you grant combat advantage' },
  { name: 'Slowed', id: 'f4bb0f31-465a-4088-9ac6-dd12930f12cf', gist: 'your speed drops to 2' },
  { name: 'Immobilized', id: 'bffeb97d-2e24-4885-9a33-6d4f825a81e6', gist: 'you cannot leave your square by moving' },
  { name: 'Prone', id: '82af96c0-6c0c-431e-ba94-dde010d30cf4', gist: 'knocked down; standing up costs a move action' },
  { name: 'Weakened', id: '8897c78e-5996-4fe7-bb8b-8ad5fd8f5bc0', gist: 'your attacks deal half damage' },
  { name: 'Grabbed', id: '5f9a387e-b02d-4db9-88c5-66188647ab56', gist: 'held in place until you escape or the grabber lets go' },
  { name: 'Blinded', id: 'bef4ab01-a60e-4b38-b8d3-ba3b9b527451', gist: 'you cannot see, so every target is totally concealed from you and you grant combat advantage' },
  { name: 'Stunned', id: '459ee3f6-d3ee-4bf4-80e8-09114d3ca614', gist: 'no actions at all' },
  { name: 'Dominated', id: 'eb98ff3e-5548-4c03-afc5-b44126971794', gist: 'the enemy picks one action for you each turn' },
  { name: 'Unconscious', id: 'de20afca-7546-4483-85fa-3411d2054b3d', gist: 'down and helpless, usually because you are dying' },
];
</script>

<template>
  <div class="primer-page rules-primer">
    <nav class="primer-crumbs" aria-label="Breadcrumb">
      <router-link to="/compendium/glossary">Glossary</router-link>
      <span aria-hidden="true">›</span>
      <span>Rules primer</span>
    </nav>
    <header class="primer-hero">
      <p class="primer-kicker">Rules primer</p>
      <h1 class="primer-title">New to 4e: how play works</h1>
      <p class="primer-lede">
        This is the game in plain words, for someone sitting down to a first
        session. It skips the edge cases on purpose. When a word below is a
        link, the glossary has the exact rule, and the character builder and
        the table on this site do the arithmetic for you.
      </p>
    </header>

    <section class="primer-section">
      <h2>Fights happen in turns</h2>
      <p>
        When a fight starts, everyone rolls <router-link :to="entry('initiative')">initiative</router-link>
        (a d20 plus your initiative bonus) and acts from highest to lowest. Once
        everybody has had a turn, that is a round, and the next round begins at the top.
      </p>
      <p>On your turn you get three actions, and you can take them in any order:</p>
      <ul class="primer-list">
        <li><strong><router-link :to="entry('standard')">Standard action</router-link></strong>: the big one. Most attacks and most powers use it.</li>
        <li><strong><router-link :to="entry('move')">Move action</router-link></strong>: walk up to your speed in squares, shift one square carefully, or stand up.</li>
        <li><strong><router-link :to="entry('minor')">Minor action</router-link></strong>: something quick, like drawing a weapon, opening a door, picking up an item, or a small power.</li>
      </ul>
      <p>
        You can always swap down: spend your standard action as a second move or
        a second minor, or your move action as another minor. You cannot swap up.
        Talking and letting go of something are <router-link :to="entry('free')">free actions</router-link>.
      </p>
      <p>
        Stepping away from an enemy next to you is risky. If you walk out of a
        square next to them, they get an <router-link :to="entry('opportunity')">opportunity attack</router-link>
        on you. A shift (one square, as a move action) does not provoke, which is
        why careful players shift away and then walk.
      </p>
    </section>

    <section class="primer-section">
      <h2>Powers: at-will, encounter, daily</h2>
      <p>
        Everything your character does in a fight beyond the basics is a
        <strong>power</strong>, and each power card says how often you can use it:
      </p>
      <ul class="primer-list">
        <li><span class="chip chip--green">At-will</span> as often as you like, every turn.</li>
        <li><span class="chip chip--red">Encounter</span> once per fight. It comes back after a short rest.</li>
        <li><span class="chip chip--daily">Daily</span> once per day. It comes back after an extended rest, so save it for the fight that matters.</li>
      </ul>
      <p>
        Utility powers use the same three frequencies but help instead of attack:
        a burst of speed, a heal, a shield. Each power's card names the action it
        costs next to how often you can use it, so check that before you plan your turn.
      </p>
    </section>

    <section class="primer-section">
      <h2>Attacks and the four defenses</h2>
      <p>
        To attack, roll a d20 and add your attack bonus (the power shows it).
        Every creature has four defenses, and the power names which one you are
        rolling against: <strong>AC</strong> for weapons and armor-stopped blows,
        <strong>Fortitude</strong> for toughness, <strong>Reflex</strong> for
        dodging, and <strong>Will</strong> for the mind. Meet or beat that number
        and you hit.
      </p>
      <p>
        A natural 20 on the die is a <router-link :to="entry('crit')">critical hit</router-link>:
        the damage is the most the dice could roll, plus any extra dice your
        magic weapon adds. A natural 1 always misses. If you catch a foe off
        guard, flanked between you and an ally or unable to see you, you have
        <router-link :to="entry('combatAdvantage')">combat advantage</router-link>, which is +2 to hit.
      </p>
    </section>

    <section class="primer-section">
      <h2>Hit points, bloodied, surges and second wind</h2>
      <p>
        <router-link :to="entry('hp')">Hit points</router-link> measure how much
        punishment you can take. At half your maximum or lower you are
        <strong>bloodied</strong>: everyone can see it, and some powers get
        stronger against bloodied targets (or when you are bloodied yourself).
      </p>
      <p>
        Healing mostly runs on <router-link :to="entry('surge')">healing surges</router-link>,
        a daily supply set by your class and Constitution. Spending a surge
        restores a quarter of your maximum hit points. A cleric's heal usually
        spends one of your surges and adds a bonus on top, so your surges are
        your party's real healing budget for the day.
      </p>
      <p>
        Once per fight you can use <router-link :to="entry('secondWind')">second wind</router-link>:
        a standard action to spend a surge on yourself and gain +2 to all defenses
        until your next turn. <router-link :to="entry('tempHp')">Temporary hit points</router-link>
        sit on top of your real ones and soak damage first; they do not stack,
        you keep the larger amount.
      </p>
      <p>
        At 0 hit points or fewer you fall unconscious and are
        <router-link :to="entry('dying')">dying</router-link>. At the end of each
        of your turns you roll a death saving throw: under 10 is a failure, and
        a third failure kills you. Failed saves only wipe clean when
        you take a short or extended rest. There is a second way to
        die: if damage pushes you down to minus your bloodied value (half your
        maximum, as a negative number), you are dead on the spot. Any healing
        starts counting up from 0, so one heal gets you back on your feet.
      </p>
    </section>

    <section class="primer-section">
      <h2>Action points</h2>
      <p>
        An <router-link :to="entry('actionPoints')">action point</router-link> buys
        one extra action on your turn, on top of your usual three, and you can
        spend at most one per fight. You have one after an extended rest and earn
        another at each <router-link :to="entry('milestone')">milestone</router-link>,
        which is every two fights you push through without an extended rest.
        Many paragon paths add a bonus when you spend one.
      </p>
    </section>

    <section class="primer-section">
      <h2>Conditions and saving throws</h2>
      <p>
        Powers often leave a <router-link :to="entry('conditions')">condition</router-link>
        on their target. Some last until the end of someone's next turn. Others
        say <strong>save ends</strong>: at the end of each of your turns you roll a
        d20 for each one, and 10 or higher shakes it off. The same roll ends
        <router-link :to="entry('ongoing')">ongoing damage</router-link>, which
        hurts you at the start of each of your turns until you save.
        (<router-link :to="entry('saves')">Saving throws</router-link> in full.)
      </p>
      <p>The ones you will meet first, in a sentence each:</p>
      <ul class="primer-conditions">
        <li v-for="c in CONDITIONS" :key="c.id">
          <router-link :to="`/entry/${c.id}`">{{ c.name }}</router-link>: {{ c.gist }}.
        </li>
      </ul>
    </section>

    <section class="primer-section">
      <h2>Short rests and extended rests</h2>
      <p>
        A <router-link :to="entry('shortRest')">short rest</router-link> is about
        five minutes of catching your breath after a fight. Your encounter powers
        come back, and you can spend as many healing surges as you like to top up
        your hit points.
      </p>
      <p>
        An <router-link :to="entry('extendedRest')">extended rest</router-link> is
        a night's sleep, six hours or so, and you can take one a day. You wake at
        full hit points with all your healing surges and daily powers back, and your
        action points reset to one.
      </p>
    </section>

    <section class="primer-section">
      <h2>Skill checks</h2>
      <p>
        Outside of attacks, when the outcome is uncertain the DM asks for a skill
        check: climbing a wall is Athletics, spotting an ambush is Perception,
        talking your way past a guard is Diplomacy or Bluff. Roll a d20, add your
        bonus in that skill, and try to reach the difficulty the DM sets. Training
        in a skill gives a flat +5, and half your level is already in every skill,
        so a trained character is reliably good at it.
      </p>
      <p>
        If nobody is rushing you, the DM may skip the roll and treat it as a 10
        (your passive Perception and Insight work this way). Bigger problems, like
        a chase or a negotiation, may become a skill challenge: several checks from
        the whole party before a set number of failures.
      </p>
    </section>

    <section class="primer-section primer-cta">
      <h2>Where next</h2>
      <p>Every term above has a full entry in the glossary, and the builder applies these rules as you choose.</p>
      <div class="primer-cta-row">
        <router-link to="/compendium/glossary" class="btn btn--secondary">Browse the glossary</router-link>
        <router-link to="/builder" class="btn btn--primary">Build a character</router-link>
        <router-link to="/new-to-4e" class="btn btn--secondary">Roles and classes</router-link>
      </div>
    </section>
  </div>
</template>

<style scoped>
.primer-page {
  max-width: 760px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4) var(--space-8);
}
.primer-crumbs {
  display: flex; gap: var(--space-2); align-items: center;
  font-size: var(--text-sm); color: var(--text-muted);
  margin-bottom: var(--space-4);
}
.primer-crumbs a { color: var(--accent-gold); }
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
  font-size: clamp(1.7rem, 5vw, 2.4rem);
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
  line-height: 1.65;
  margin: 0 0 var(--space-3);
}
.primer-section a { color: var(--accent-gold); }
.primer-list, .primer-conditions {
  color: var(--text-secondary);
  line-height: 1.6;
  margin: 0 0 var(--space-3);
  padding-left: 1.2em;
}
.primer-list li, .primer-conditions li { margin-bottom: var(--space-2); }
.primer-list .chip { font-weight: 700; margin-right: var(--space-1); }
.primer-cta {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  padding: var(--space-5);
  text-align: center;
}
.primer-cta a.btn { color: inherit; }
.primer-cta-row {
  display: flex;
  justify-content: center;
  gap: var(--space-3);
  flex-wrap: wrap;
  margin-top: var(--space-4);
}
</style>
