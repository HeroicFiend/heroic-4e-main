<script setup lang="ts">
/**
 * Landing page — the site's root.
 *
 * The tools were invisible: `/` used to dump visitors into the compendium
 * search box with no hint a VTT, map builder, or monster builder existed.
 * Six cards, each drawn as a miniature of the actual tool (pure CSS — no
 * screenshots to go stale, nothing heavy to load).
 */
import { useAuthStore } from '../stores/auth.js';

const auth = useAuthStore();

const TOOLS = [
  {
    to: '/compendium',
    name: 'Compendium',
    blurb: 'Every power, feat, item, ritual, and monster — searchable, cross-linked, filterable by sourcebook.',
    vignette: 'compendium',
  },
  {
    to: '/builder',
    name: 'Character Builder',
    blurb: 'Full rules automation from level 1 to 30. Import your old Character Builder files and keep playing.',
    vignette: 'builder',
  },
  {
    to: '/dm-tools/map-editor',
    name: 'Map Builder',
    blurb: 'Pick a theme, draw a room — it dresses itself. Corridors, trapped doors, lighting, and loot.',
    vignette: 'map',
  },
  {
    to: '/campaigns',
    name: 'Virtual Tabletop',
    blurb: 'Run the whole session: initiative, fog of war, dice, handouts, skill challenges — live with your players.',
    vignette: 'vtt',
  },
  {
    to: '/proving-grounds',
    name: 'Proving Grounds',
    blurb: 'Dungeon runs with no DM needed — solo or with friends. Monsters fight by their real tactics, and the Weekly Gauntlet keeps score.',
    vignette: 'vtt',
  },
  {
    to: '/monster-builder',
    name: 'Monster Builder',
    blurb: 'Build monsters with 4e math baked in, or customize any compendium monster. Straight into your encounters.',
    vignette: 'monster',
  },
  {
    to: '/dm-tools/encounter-builder',
    name: 'Encounter Builder',
    blurb: 'Budget-checked encounters from the whole monster catalog — DMG XP math, roles, random tables, and printable statblocks.',
    vignette: 'encounter',
  },
  {
    to: '/dm-tools/encounter-tracker',
    name: 'Encounter Tracker',
    blurb: 'Playing in person off a paper map? Initiative, hit points and conditions with their durations — no map, no session, nothing to sign into.',
    vignette: 'encounter',
  },
  {
    to: '/power-cards',
    name: 'Power Card Maker',
    blurb: 'Print-ready power cards for your whole character — the table classic, without the scissors-and-glue night.',
    vignette: 'cards',
  },
  {
    to: '/homebrew',
    name: 'Homebrew',
    blurb: 'Create races, classes, powers, and items that run through the real rules engine. Share packs with your party or the community.',
    vignette: 'homebrew',
  },
];
</script>

<template>
  <div class="landing">
    <!-- Hero -->
    <section class="hero">
      <p class="hero-eyebrow">An unofficial D&amp;D 4th Edition platform</p>
      <h1 class="hero-title">Everything you need<br>to play D&amp;D 4e.</h1>
      <p class="hero-sub">
        Character builder, compendium, monster builder, and a live virtual tabletop —
        free, ad-free, in your browser. <strong class="hero-hook">No installers, no patch
        loaders, no registry edits. It just opens.</strong>
      </p>
      <div class="hero-ctas">
        <router-link to="/builder" class="cta cta--primary">Build a character</router-link>
        <router-link to="/campaigns" class="cta">Run a game</router-link>
      </div>
      <router-link to="/builder" class="hero-import">
        Coming from the old Character Builder? Import your .dnd4e files →
      </router-link>
      <router-link to="/new-to-4e" class="hero-import hero-new">
        New to 4th Edition? Five-minute primer →
      </router-link>
      <router-link to="/monster-builder" class="hero-import hero-new">
        DMs: level any monster up or down with real MM3 math →
      </router-link>
      <router-link to="/proving-grounds" class="hero-import hero-new">
        New: the Proving Grounds — dungeon runs with no DM needed →
      </router-link>
      <p class="hero-trust">
        Your data stays yours — full .dnd4e export, printable sheets, and an open
        compendium. If this site vanished tomorrow, your characters wouldn't.
      </p>
    </section>

    <!-- Signed-in shortcut strip -->
    <section v-if="auth.isSignedIn" class="welcome-strip">
      <span>Welcome back{{ auth.userProfile?.username ? `, ${auth.userProfile.username}` : '' }}.</span>
      <router-link to="/characters">Your characters</router-link>
      <router-link to="/campaigns">Your campaigns</router-link>
    </section>

    <!-- Tool cards -->
    <section class="tools">
      <router-link v-for="t in TOOLS" :key="t.to" :to="t.to" class="tool-card">
        <!-- Vignettes: each card drawn in its tool's own visual language -->
        <div class="vignette" :class="`vignette--${t.vignette}`" aria-hidden="true">
          <template v-if="t.vignette === 'compendium'">
            <div class="c-row"><span class="c-name">Come and Get It</span><span class="c-tag c-tag--enc">Encounter</span></div>
            <div class="c-row"><span class="c-name">Blade Cascade</span><span class="c-tag c-tag--daily">Daily</span></div>
            <div class="c-row"><span class="c-name">Dwarven Thrower</span><span class="c-tag">Lvl 15+</span></div>
            <div class="c-row c-row--dim"><span class="c-name">Irontooth</span><span class="c-tag">Elite</span></div>
          </template>

          <template v-else-if="t.vignette === 'builder'">
            <div class="b-abilities">
              <span v-for="a in [['STR', 16], ['CON', 14], ['DEX', 11], ['WIS', 10]]" :key="a[0]" class="b-ab">
                <i>{{ a[0] }}</i><b>{{ a[1] }}</b>
              </span>
            </div>
            <div class="b-power b-power--atwill">Cleave <span>At-Will</span></div>
            <div class="b-power b-power--enc">Come and Get It <span>Encounter</span></div>
            <div class="b-power b-power--daily">Brute Strike <span>Daily</span></div>
          </template>

          <template v-else-if="t.vignette === 'map'">
            <div class="m-grid">
              <span v-for="n in 24" :key="n" class="m-tile" :class="{ 'm-tile--void': [1, 2, 7, 8, 13, 19].includes(n) }"></span>
            </div>
            <span class="m-brazier m-brazier--a"></span>
            <span class="m-brazier m-brazier--b"></span>
            <span class="m-door"></span>
          </template>

          <template v-else-if="t.vignette === 'vtt'">
            <div class="v-init">
              <span class="v-chip v-chip--active">Thora 19</span>
              <span class="v-chip">Goblin 14</span>
              <span class="v-chip">Kael 11</span>
            </div>
            <span class="v-token v-token--pc">T</span>
            <span class="v-token v-token--foe" style="left: 58%; top: 52%">g</span>
            <span class="v-token v-token--foe" style="left: 74%; top: 68%">g</span>
            <div class="v-fog"></div>
          </template>

          <template v-else-if="t.vignette === 'monster'">
            <div class="mo-head"><span>Iron Gnasher</span><i>Level 6 Brute</i></div>
            <div class="mo-line"><b>HP</b> 88 · <b>AC</b> 18 · <b>F</b> 20 <b>R</b> 16 <b>W</b> 15</div>
            <div class="mo-line mo-line--power"><UiGlyph name="swords" /> Gnashing Bite · +11 vs. AC · 2d8+5</div>
            <div class="mo-line mo-line--dim">✦ Blood Frenzy (bloodied)</div>
          </template>

          <template v-else-if="t.vignette === 'encounter'">
            <div class="mo-head"><span>Ambush at the Ford</span><i>5 × Level 4</i></div>
            <div class="mo-line"><b>Budget</b> 875 XP · <b>Spent</b> 850</div>
            <div class="mo-line mo-line--power">2× Orc Archer · Orc Chieftain</div>
            <div class="mo-line mo-line--dim">4× Orc Drudge (minions)</div>
          </template>

          <template v-else-if="t.vignette === 'cards'">
            <div class="pc-card pc-card--back"></div>
            <div class="pc-card">
              <div class="pc-head">Twin Strike <span>At-Will</span></div>
              <div class="pc-line"></div>
              <div class="pc-line pc-line--short"></div>
              <div class="pc-line"></div>
            </div>
          </template>

          <template v-else-if="t.vignette === 'homebrew'">
            <div class="hbv-pack">
              <div class="hbv-head"><span><UiGlyph name="flask-conical" /> Ironheart Options</span><i>by your DM</i></div>
              <div class="hbv-chips">
                <span class="hbv-chip">2 races</span>
                <span class="hbv-chip">1 class</span>
                <span class="hbv-chip">14 powers</span>
                <span class="hbv-chip">6 items</span>
              </div>
              <div class="hbv-enable">✓ Enabled for your characters</div>
            </div>
          </template>
        </div>

        <div class="tool-meta">
          <h2 class="tool-name">{{ t.name }}</h2>
          <p class="tool-blurb">{{ t.blurb }}</p>
          <span class="tool-go">Open →</span>
        </div>
      </router-link>
    </section>

    <!-- Why players move here (research-driven: install pain, math trust, table focus) -->
    <section class="why">
      <h2 class="why-title">Why 4e players end up here</h2>
      <div class="why-grid">
        <div class="why-item">
          <b>It opens in a browser.</b>
          <span>The old Character Builder needs a Windows installer, a community patch
          loader, and an afternoon of forum archaeology. This one needs a URL.</span>
        </div>
        <div class="why-item">
          <b>The math is checked against the books.</b>
          <span>Character stats replay against original Character Builder files in our
          test suite — and when data is wrong, we fix it against the printed page and
          say so in the changelog.</span>
        </div>
        <div class="why-item">
          <b>Built for the table, not just the build.</b>
          <span>Live initiative, condition math, power cards, themed maps — the sheet
          you build is the sheet you play.</span>
        </div>
      </div>
    </section>

    <!-- Trust strip -->
    <section class="trust">
      <div class="trust-item">
        <b>Free &amp; ad-free</b>
        <span>Kept alive by <a href="https://ko-fi.com/heroic4e" target="_blank" rel="noopener">Ko-fi supporters</a>, not ads.</span>
      </div>
      <div class="trust-item">
        <b>Your data travels</b>
        <span>Import from Character Builder · export to Foundry, Roll20 &amp; Universal VTT.</span>
      </div>
      <div class="trust-item">
        <b>Actively built</b>
        <span>Shipping fixes and features constantly — <router-link to="/changelog">see the changelog</router-link>.</span>
      </div>
    </section>
  </div>
</template>

<style scoped>
.landing {
  max-width: 1120px;
  margin: 0 auto;
  padding: 40px 20px 64px;
}

/* ── Hero ── */
.hero { padding: 24px 0 8px; }
.hero-new { display: block; margin-top: 4px; color: var(--accent-gold); }
.hero-eyebrow {
  font-size: var(--text-xs); font-weight: 700; letter-spacing: 0.14em;
  text-transform: uppercase; color: var(--accent-gold, #c9a227);
  margin: 0 0 10px;
}
.hero-title {
  font-family: Georgia, 'Times New Roman', serif;
  font-size: clamp(2rem, 5.5vw, 3.4rem);
  line-height: 1.08;
  margin: 0 0 14px;
  color: var(--text-primary, #e8e6e1);
}
.hero-sub {
  font-size: clamp(0.95rem, 2vw, 1.1rem);
  color: var(--text-muted, #a2a2a0);
  max-width: 560px;
  margin: 0 0 22px;
}
.hero-ctas { display: flex; gap: 10px; flex-wrap: wrap; }
.cta {
  padding: 10px 22px; border-radius: var(--border-radius-md);
  border: 1px solid var(--border-primary, #333);
  color: var(--text-primary, #e8e6e1);
  text-decoration: none; font-weight: 700; font-size: var(--text-lg);
}
.cta:hover { border-color: var(--text-muted, #888); }
.cta--primary {
  background: var(--accent-gold, #c9a227); border-color: var(--accent-gold, #c9a227);
  color: var(--accent-ink);
}
.cta--primary:hover { filter: brightness(1.08); }
.hero-import {
  /* block, one link per line — as inline-blocks the three gold links
     ran together into one unreadable sentence (this rule sits after
     .hero-new, so its display used to win the specificity tie). */
  display: block; width: fit-content; margin-top: 10px;
  font-size: var(--text-sm); color: var(--accent-gold, #c9a227);
  text-decoration: none;
}
.hero-import:hover { text-decoration: underline; }
.hero-hook { color: var(--text-primary, #e8e6e1); font-weight: 600; }
.hero-trust {
  margin: 18px 0 0;
  font-size: var(--text-sm);
  color: var(--text-muted, #a2a2a0);
  max-width: 560px;
  border-left: 2px solid var(--accent-gold, #c9a227);
  padding-left: 10px;
}

/* ── Why section ── */
.why { margin-top: 40px; }
.why-title {
  font-family: Georgia, 'Times New Roman', serif;
  font-size: var(--text-xl);
  color: var(--text-primary, #e8e6e1);
  margin: 0 0 16px;
}
.why-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(260px, 1fr));
  gap: 14px;
}
.why-item {
  display: flex; flex-direction: column; gap: 6px;
  padding: 14px 16px;
  border: 1px solid var(--border-primary, #2c2c2c);
  border-radius: var(--border-radius-md);
  background: var(--bg-surface, #1c1c1e);
}
.why-item b { color: var(--text-primary, #e8e6e1); font-size: var(--text-lg); }
.why-item span { color: var(--text-muted, #a2a2a0); font-size: var(--text-base); line-height: 1.5; }

/* ── Welcome strip ── */
.welcome-strip {
  display: flex; gap: 16px; align-items: center; flex-wrap: wrap;
  margin: 26px 0 0; padding: 10px 14px;
  border: 1px solid var(--border-primary, #2a2a2e); border-radius: var(--border-radius-md);
  font-size: var(--text-base); color: var(--text-muted, #999);
}
.welcome-strip a { color: var(--accent-gold, #c9a227); text-decoration: none; }
.welcome-strip a:hover { text-decoration: underline; }

/* ── Tool cards ── */
.tools {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 18px;
  margin-top: 36px;
}
.tool-card {
  display: flex; flex-direction: column;
  border: 1px solid var(--border-primary, #2a2a2e);
  border-radius: var(--border-radius-lg);
  overflow: hidden;
  text-decoration: none;
  background: var(--bg-secondary, #19191c);
  transition: transform 0.15s ease, border-color 0.15s ease;
}
.tool-card:hover { transform: translateY(-3px); border-color: var(--accent-gold, #c9a227); }
@media (prefers-reduced-motion: reduce) {
  .tool-card, .tool-card:hover { transform: none; transition: none; }
}
.tool-meta { padding: 14px 16px 16px; }
.tool-name { margin: 0 0 4px; font-size: var(--text-lg); color: var(--text-primary, #e8e6e1); }
.tool-blurb { margin: 0 0 8px; font-size: var(--text-sm); line-height: 1.45; color: var(--text-muted, #a2a2a0); }
.tool-go { font-size: var(--text-sm); font-weight: 700; color: var(--accent-gold, #c9a227); }

/* ── Vignettes (shared canvas) ── */
.vignette {
  position: relative;
  height: 150px;
  padding: 14px;
  background: linear-gradient(160deg, #202024 0%, #161619 100%);
  border-bottom: 1px solid var(--border-primary, #2a2a2e);
  overflow: hidden;
  display: flex; flex-direction: column; gap: 6px; justify-content: center;
}

/* Compendium: result rows */
.c-row {
  display: flex; justify-content: space-between; align-items: center;
  padding: 5px 10px; border-radius: var(--border-radius);
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.05);
}
.c-row--dim { opacity: 0.55; }
.c-name { font-size: var(--text-xs); color: #ddd8ce; }
.c-tag {
  font-size: var(--text-3xs); font-weight: 700; padding: 1px 7px; border-radius: 999px;
  border: 1px solid #4a4a50; color: #9a9aa0;
}
.c-tag--enc { border-color: #a33c3c; color: #d98a8a; }
.c-tag--daily { border-color: #5d616b; color: var(--power-daily); }

/* Builder: abilities + power pills */
.b-abilities { display: flex; gap: 6px; margin-bottom: 2px; }
.b-ab {
  flex: 1; display: flex; flex-direction: column; align-items: center;
  padding: 4px 0; border-radius: var(--border-radius);
  background: rgba(255, 255, 255, 0.04); border: 1px solid rgba(255, 255, 255, 0.06);
}
.b-ab i { font-style: normal; font-size: var(--text-3xs); color: #8b8b90; letter-spacing: 0.08em; }
.b-ab b { font-size: var(--text-base); color: var(--text-primary); }
.b-power {
  display: flex; justify-content: space-between;
  font-size: var(--text-2xs); color: #ecebe6;
  padding: 4px 10px; border-radius: var(--border-radius); border-left: 3px solid;
  background: rgba(255, 255, 255, 0.04);
}
.b-power span { font-size: var(--text-3xs); opacity: 0.75; }
.b-power--atwill { border-color: #3f7a4b; }
.b-power--enc { border-color: #a33c3c; }
.b-power--daily { border-color: var(--power-daily); }

/* Map: tile grid + braziers */
.vignette--map { padding: 0; justify-content: stretch; }
.m-grid {
  position: absolute; inset: 0;
  display: grid; grid-template-columns: repeat(6, 1fr); grid-template-rows: repeat(4, 1fr);
  gap: 2px; padding: 2px;
}
.m-tile {
  background: linear-gradient(145deg, #3a3b40, #2e2f34);
  border-radius: 2px;
  box-shadow: inset 0 0 0 1px rgba(201, 162, 39, 0.12);
}
.m-tile--void { background: #101013; box-shadow: none; }
.m-brazier {
  position: absolute; width: 26px; height: 26px; border-radius: 50%;
  background: radial-gradient(circle, rgba(255, 176, 84, 0.95) 0%, rgba(255, 140, 40, 0.45) 40%, transparent 70%);
}
.m-brazier--a { left: 22%; top: 28%; }
.m-brazier--b { right: 12%; bottom: 18%; }
.m-door {
  position: absolute; left: 33%; top: 0; width: 34px; height: 7px;
  background: #8a6a30; border-radius: 0 0 4px 4px;
}

/* VTT: fog + tokens + initiative */
.vignette--vtt { padding: 0; }
.v-init {
  position: absolute; top: 10px; left: 10px; right: 10px;
  display: flex; gap: 5px; z-index: 2;
}
.v-chip {
  font-size: var(--text-3xs); padding: 2px 8px; border-radius: 999px;
  background: rgba(20, 20, 24, 0.9); border: 1px solid #3a3a40; color: #b8b8bd;
}
.v-chip--active { border-color: var(--accent-gold, #c9a227); color: var(--accent-gold, #c9a227); }
.v-token {
  position: absolute; width: 30px; height: 30px; border-radius: 50%;
  display: flex; align-items: center; justify-content: center;
  font-size: var(--text-2xs); font-weight: 800; z-index: 1;
}
.v-token--pc { left: 30%; top: 48%; background: #2e5f8a; color: #dfeaf4; border: 2px solid #79b0dd; }
.v-token--foe { background: #7e2f2f; color: #f3dede; border: 2px solid #c96a6a; width: 24px; height: 24px; font-size: var(--text-3xs); }
.v-fog {
  position: absolute; inset: 0;
  background: radial-gradient(ellipse 60% 55% at 42% 55%, transparent 40%, rgba(5, 5, 8, 0.92) 100%);
}

/* Monster: statblock */
.mo-head {
  display: flex; justify-content: space-between; align-items: baseline;
  padding: 5px 10px; border-radius: 6px 6px 0 0;
  background: #3d3325; color: #f0e6cf; font-size: var(--text-sm); font-weight: 700;
}
.mo-head i { font-style: normal; font-size: var(--text-3xs); font-weight: 400; color: #cdbd97; }
.mo-line {
  font-size: var(--text-2xs); color: #c9c6be;
  padding: 4px 10px; background: rgba(255, 255, 255, 0.04);
}
.mo-line b { color: #e8e2d2; }
.mo-line--power { color: #ddd3ba; }
.mo-line--dim { opacity: 0.6; border-radius: 0 0 6px 6px; }

/* Power cards: stacked mini card */
.vignette--cards { align-items: center; }
.pc-card {
  position: relative; width: 168px;
  background: #23241f; border: 1px solid #47504a; border-radius: var(--border-radius-md);
  padding-bottom: 10px; z-index: 1;
}
.pc-card--back {
  position: absolute; width: 168px; height: 104px;
  transform: rotate(-6deg) translate(-14px, 4px);
  background: #1e1f24; border: 1px solid #3a3a42; border-radius: var(--border-radius-md);
  z-index: 0;
}
.pc-head {
  display: flex; justify-content: space-between;
  background: #3f7a4b; color: #eaf4ec;
  font-size: var(--text-2xs); font-weight: 700;
  padding: 5px 9px; border-radius: 7px 7px 0 0;
}
.pc-head span { font-weight: 400; font-size: var(--text-3xs); opacity: 0.85; }
.pc-line { height: 5px; margin: 7px 9px 0; border-radius: var(--border-radius-sm); background: rgba(255, 255, 255, 0.1); }
.pc-line--short { width: 60%; }

/* Homebrew: pack card with enable state */
.hbv-pack {
  width: 100%; max-width: 250px; align-self: center;
  border: 1px solid #47433a; border-radius: var(--border-radius-md);
  background: rgba(255, 255, 255, 0.03);
  padding: 10px 12px; display: flex; flex-direction: column; gap: 8px;
}
.hbv-head { display: flex; justify-content: space-between; align-items: baseline; }
.hbv-head span { font-size: var(--text-sm); font-weight: 700; color: #e8e2d2; }
.hbv-head i { font-style: normal; font-size: var(--text-3xs); color: #9a958a; }
.hbv-chips { display: flex; gap: 4px; flex-wrap: wrap; }
.hbv-chip {
  font-size: var(--text-3xs); font-weight: 600; padding: 1px 7px; border-radius: 999px;
  border: 1px solid #4a4a50; color: #b0aca2;
}
.hbv-enable { font-size: var(--text-3xs); font-weight: 700; color: #7fce9e; }

/* ── Trust strip ── */
.trust {
  display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 14px; margin-top: 40px; padding-top: 22px;
  border-top: 1px solid var(--border-primary, #2a2a2e);
}
.trust-item { display: flex; flex-direction: column; gap: 3px; font-size: var(--text-sm); }
.trust-item b { color: var(--text-primary, #e8e6e1); }
.trust-item span { color: var(--text-muted, #96968f); }
.trust-item a { color: var(--accent-gold, #c9a227); }

@media (max-width: 767px) {
  .landing { padding: 24px 14px 40px; }
  .hero-ctas .cta { flex: 1; text-align: center; }
}
</style>
