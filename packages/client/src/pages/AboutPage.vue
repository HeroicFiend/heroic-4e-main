<script setup lang="ts">
/**
 * AboutPage — the "is this legit?" page. A cold visitor deciding whether
 * to trust the site gets the project's story, its principles, and the
 * receipts (changelog, tracker, data portability). Neutral project
 * voice; no marketing gloss.
 */
import { siteDiscordInvite, siteTrackerOn } from '../site.js';

const discordInvite = siteDiscordInvite();
/** The bug tracker's pages exist only where the site offers the tracker (site.ts); without it the words stay, unlinked. */
const trackerOn = siteTrackerOn();
</script>

<template>
  <div class="about">
    <section class="about-hero">
      <p class="about-kicker">About</p>
      <h1 class="about-title">Heroic 4e</h1>
      <p class="about-lede">
        An unofficial platform for playing D&amp;D 4th Edition: character
        builder, compendium, map maker, and a live virtual tabletop.
      </p>
    </section>

    <section class="about-section">
      <h2>Why</h2>
      <p>
        The official 4e tools shut down years ago, but plenty of groups still
        play. This started as tools for one table and grew into something worth
        sharing. It stays up because people keep using it.
      </p>
      <p>
        Fair warning: new features ship constantly, so the newest corners of
        the site are still finding their feet and their first users. If
        something looks quiet, it's probably just young.
      </p>
    </section>

    <section class="about-section">
      <h2>How it's built</h2>
      <p>
        One developer, plus a community of playtesters who
        <router-link v-if="trackerOn" to="/bugs">file reports</router-link><template v-else>file reports</template> that drive most of
        what ships. The <router-link to="/changelog">changelog</router-link>
        has the full dated record. Character math is checked against original
        Character Builder files in an automated test suite, and data errors get
        fixed against the printed books, errata included.
      </p>
      <p>
        The code is written with help from Anthropic's Claude, used as a
        development and data-organization tool; rules decisions and data fixes
        are human-reviewed. None of the art is AI-generated: map and object
        artwork is <a href="https://dndungeon.com" target="_blank" rel="noopener">DnDungeon</a>'s
        hand-drawn work (their packs are worth your money). The map editor's plain
        terrain textures (stone, brick, grass, gravel and the like) are from
        <a href="https://ambientcg.com" target="_blank" rel="noopener">ambientCG</a>,
        released into the public domain (CC0). Interface icons are
        from the open-source <a href="https://lucide.dev" target="_blank" rel="noopener">Lucide</a>
        icon set (ISC licence), with some older ones made in-house. Maps marked
        "generated" are laid out by the site's own dungeon generator from
        DnDungeon's tiles, by rule and dice, not by an AI model.
      </p>
    </section>

    <section class="about-section">
      <h2>The deal</h2>
      <ul class="about-list">
        <li>Free, no ads. Optional <a href="https://ko-fi.com/heroic4e" target="_blank" rel="noopener">Ko-fi donations</a> cover the servers.</li>
        <li>Your data is yours: characters import from the old Character Builder and export back out as .dnd4e files, printable sheets, and VTT formats, any time.</li>
        <li>This is fan content under the <a href="https://company.wizards.com/en/legal/fancontentpolicy" target="_blank" rel="noopener">Wizards of the Coast Fan Content Policy</a>. D&amp;D and all related marks belong to Wizards of the Coast.</li>
      </ul>
    </section>

    <section class="about-section">
      <h2>Want to help?</h2>
      <p>
        Use the tools and <router-link v-if="trackerOn" to="/bugs">report what breaks</router-link><template v-else>report what breaks</template>.
        Share homebrew.<template v-if="discordInvite"> Join the
        <a :href="discordInvite" target="_blank" rel="noopener">Discord</a>.</template>
        That's genuinely it.
      </p>
    </section>
  </div>
</template>

<style scoped>
.about {
  max-width: 720px;
  margin: 0 auto;
  padding: 48px 20px 72px;
}
.about-kicker {
  font-size: var(--text-2xs);
  font-weight: 700;
  letter-spacing: 0.15em;
  text-transform: uppercase;
  color: var(--accent-gold, #c9a227);
  margin: 0 0 10px;
}
.about-title {
  font-family: Georgia, 'Times New Roman', serif;
  font-size: clamp(1.8rem, 4.5vw, 2.6rem);
  margin: 0 0 16px;
  color: var(--text-primary, #e8e6e1);
}
.about-lede {
  font-size: var(--text-lg);
  line-height: 1.65;
  color: var(--text-secondary, #b8b6b1);
  margin: 0;
}
.about-section { margin-top: 36px; }
.about-section h2 {
  font-family: Georgia, 'Times New Roman', serif;
  font-size: var(--text-xl);
  color: var(--text-primary, #e8e6e1);
  margin: 0 0 10px;
  padding-bottom: 6px;
  border-bottom: 1px solid rgba(196, 163, 90, 0.25);
}
.about-section p, .about-list li {
  font-size: var(--text-base);
  line-height: 1.7;
  color: var(--text-muted, #a2a2a0);
}
.about-section a, .about-section :deep(a) { color: var(--accent-gold, #c9a227); }
.about-list {
  margin: 0;
  padding-left: 20px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}
.about-list b { color: var(--text-secondary, #b8b6b1); }
.about-credits p { font-size: var(--text-sm); }
</style>
