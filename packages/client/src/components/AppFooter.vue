<script setup lang="ts">
import { computed } from 'vue';
import { useThemeStore } from '../stores/theme.js';
import { ART_CREDIT } from '@site-art/credits.js';
import { artPackInstalled } from '../data/artPack.js';
import { siteDiscordInvite } from '../site.js';

declare const __APP_VERSION__: string;
declare const __BUILD_TIMESTAMP__: string;
const appVersion = typeof __APP_VERSION__ !== 'undefined' ? __APP_VERSION__ : '0.0.0';
const buildTimestamp = typeof __BUILD_TIMESTAMP__ !== 'undefined' ? __BUILD_TIMESTAMP__ : '';

const props = defineProps<{ compact?: boolean }>();

const theme = useThemeStore();
// The map art's credit and logo come with the licensed art pack (site-art/credits.ts). A copy without the pack has
// no art of theirs to credit and no logo file, so the credit block is not rendered at all.
const artCredit = artPackInstalled ? ART_CREDIT : null;
/** The community Discord (site.ts); no invite configured, no link. */
const discordInvite = siteDiscordInvite();
const artCreditLogo = computed(() =>
  artCredit ? (theme.mode === 'light' ? artCredit.logoOnLight : artCredit.logoOnDark) : ''
);
</script>

<template>
  <footer class="app-footer" :class="{ compact: props.compact }">
    <div class="footer-inner">
      <!-- Brand + legal + links -->
      <div class="footer-col footer-col--brand">
        <div class="footer-brand-row">
          <span class="footer-logo-text">Heroic</span><span class="footer-logo-edition">4e</span>
          <span class="footer-tagline">&mdash; An unofficial D&amp;D 4th Edition platform.</span>
        </div>
        <p class="footer-legal">
          Fan Content permitted under the
          <a href="https://company.wizards.com/en/legal/fancontentpolicy" target="_blank" rel="noopener noreferrer" class="footer-link">Wizards of the Coast Fan Content Policy</a>.
          Not approved or endorsed by Wizards of the Coast.
          D&amp;D and all related marks are trademarks of Wizards of the Coast.
          Materials used under the D&amp;D 4th Edition Game System License.
          &copy;&nbsp;Wizards of the Coast LLC.
        </p>
        <div class="footer-links">
          <router-link to="/guide" class="footer-nav-link">User Guide</router-link>
          <span class="footer-dot">&middot;</span>
          <router-link to="/about" class="footer-nav-link">About</router-link>
          <span class="footer-dot">&middot;</span>
          <router-link to="/changelog" class="footer-nav-link">Changelog</router-link>
          <span class="footer-dot">&middot;</span>
          <router-link to="/content-policy" class="footer-nav-link">Content Policy</router-link>
          <span class="footer-dot">&middot;</span>
          <router-link to="/privacy" class="footer-nav-link">Privacy</router-link>
          <span class="footer-dot">&middot;</span>
          <span class="footer-version">v{{ appVersion }}</span>
          <span v-if="buildTimestamp" class="footer-version">&middot; {{ buildTimestamp }}</span>
        </div>
      </div>

      <!-- Right column: support + attribution -->
      <div class="footer-col footer-col--right">
        <a v-if="discordInvite" :href="discordInvite" target="_blank" rel="noopener noreferrer" class="footer-discord-link">
          <svg class="footer-discord-icon" viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
            <path d="M20.317 4.369A19.79 19.79 0 0 0 16.558 3a14.45 14.45 0 0 0-.69 1.405 18.27 18.27 0 0 0-5.487 0A14.45 14.45 0 0 0 9.69 3a19.79 19.79 0 0 0-3.76 1.369C2.444 9.581 1.61 14.66 2.02 19.66a19.94 19.94 0 0 0 5.974 3.014 14.66 14.66 0 0 0 1.279-2.07 12.86 12.86 0 0 1-2.014-.964c.169-.124.334-.253.494-.385a14.21 14.21 0 0 0 12.494 0c.16.132.325.261.494.385a12.9 12.9 0 0 1-2.017.965 14.66 14.66 0 0 0 1.279 2.07 19.94 19.94 0 0 0 5.977-3.014c.481-5.83-.823-10.864-3.663-15.292ZM8.687 16.488c-1.181 0-2.157-1.085-2.157-2.418 0-1.333.95-2.418 2.157-2.418 1.207 0 2.18 1.094 2.157 2.418-.005 1.333-.95 2.418-2.157 2.418Zm6.626 0c-1.181 0-2.157-1.085-2.157-2.418 0-1.333.95-2.418 2.157-2.418 1.207 0 2.18 1.094 2.157 2.418-.001 1.333-.95 2.418-2.157 2.418Z"/>
          </svg>
          <span>Join us on Discord</span>
          <span class="footer-discord-note">&mdash; chat, share builds, suggest features</span>
        </a>
        <a href="https://ko-fi.com/heroic4e" target="_blank" rel="noopener noreferrer" class="footer-kofi-link">
          <svg class="footer-kofi-icon" viewBox="0 0 24 24" width="16" height="16" fill="none">
            <path d="M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z" fill="#C4A35A"/>
          </svg>
          <span>Support Heroic 4e on Ko-fi</span>
          <span class="footer-kofi-note">&mdash; Help keep this project free &amp; ad-free</span>
        </a>
        <div v-if="artCredit" class="footer-attribution">
          <a :href="artCredit.href" target="_blank" rel="noopener noreferrer" class="footer-attribution-link">
            <img :src="artCreditLogo" :alt="artCredit.name" class="footer-attribution-logo" />
            <span>{{ artCredit.line }}</span>
          </a>
        </div>
      </div>
    </div>
  </footer>
</template>

<style scoped>
.app-footer {
  flex-shrink: 0;
  margin-top: 4px;
  border-top: 1px solid var(--border-primary);
  background: var(--bg-secondary);
  padding: var(--space-3) var(--space-4);
}

.footer-inner {
  display: grid;
  grid-template-columns: 1fr auto;
  gap: var(--space-2) var(--space-6);
  align-items: start;
}

/* Brand */
.footer-brand-row {
  display: flex;
  align-items: baseline;
  gap: 3px;
  margin-bottom: var(--space-1);
  flex-wrap: wrap;
}
.footer-logo-text {
  font-size: var(--text-sm);
  font-weight: 700;
  color: var(--text-primary);
  font-family: var(--font-display);
}
.footer-logo-edition {
  font-size: var(--text-xs);
  font-weight: 600;
  color: var(--accent-gold);
}
.footer-tagline {
  font-size: var(--text-3xs);
  color: var(--text-muted);
  margin-left: 2px;
}
.footer-legal {
  font-size: var(--text-3xs);
  color: var(--text-muted);
  line-height: 1.5;
  margin: 0;
}
.footer-link {
  color: var(--text-muted);
  text-decoration: underline;
  text-underline-offset: 2px;
}
.footer-link:hover { color: var(--text-secondary); }

/* Right column */
.footer-col--right {
  display: flex;
  flex-direction: column;
  align-items: flex-end;
  gap: var(--space-1);
}

.footer-links {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-top: var(--space-1);
}

.footer-dot {
  color: var(--text-muted);
  font-size: var(--text-3xs);
}

.footer-nav-link {
  font-size: var(--text-xs);
  color: var(--text-muted);
  text-decoration: none;
  transition: color 0.1s;
}
.footer-nav-link:hover { color: var(--text-primary); }
/* white-space keeps the build date on one line — at tablet widths it
   wrapped into a one-word-per-line column (persona audit). */
.footer-version { font-size: var(--text-xs); color: var(--text-muted); opacity: 0.6; white-space: nowrap; }

/* Credits */
.footer-credit-line {
  font-size: var(--text-xs);
  color: var(--text-secondary);
  margin: 0 0 var(--space-1);
}
.footer-credit-line strong {
  color: var(--text-primary);
}
.footer-credit-note {
  font-size: var(--text-3xs);
  color: var(--text-muted);
  line-height: 1.4;
  margin: 0;
}

/* Discord */
.footer-discord-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--text-sm);
  font-weight: 600;
  color: #5865F2;
  text-decoration: none;
  transition: color 0.15s;
}
.footer-discord-link:hover { color: var(--text-primary); }
.footer-discord-icon { flex-shrink: 0; }
.footer-discord-note {
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-weight: 400;
}

/* Ko-fi */
.footer-kofi-link {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: var(--text-sm);
  font-weight: 600;
  color: var(--accent-gold);
  text-decoration: none;
  transition: color 0.15s;
}
.footer-kofi-link:hover { color: var(--text-primary); }
.footer-kofi-icon { flex-shrink: 0; }
.footer-kofi-note {
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-weight: 400;
}

/* Attribution */
.footer-attribution {
  margin-top: var(--space-1);
}
.footer-attribution-link {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  font-size: var(--text-sm);
  color: var(--text-muted);
  text-decoration: none;
  transition: color 0.15s;
}
.footer-attribution-link:hover { color: var(--text-secondary); }
.footer-attribution-logo {
  height: 18px;
  width: auto;
  opacity: 0.7;
  transition: opacity 0.15s;
}
.footer-attribution-link:hover .footer-attribution-logo { opacity: 1; }

/* Tablet: two lines — brand+links on line 1, copyright on line 2 */
@media (min-width: 768px) and (max-width: 1023px) {
  .footer-inner {
    grid-template-columns: 1fr auto;
    gap: var(--space-2) var(--space-4);
  }
  .footer-kofi-note { display: none; }
  .footer-discord-note { display: none; }
  .footer-legal { font-size: var(--text-3xs); }
}

/* Mobile: stacked — logo, links (wrapped), copyright. All centered */
@media (max-width: 767px) {
  .footer-inner {
    grid-template-columns: 1fr;
    gap: var(--space-3);
    text-align: center;
  }
  .app-footer { padding: var(--space-3); }

  .footer-brand-row { justify-content: center; margin-bottom: 2px; }
  .footer-links { justify-content: center; flex-wrap: wrap; }
  .footer-legal { font-size: var(--text-3xs); line-height: 1.4; }

  .footer-col--right {
    align-items: center;
  }
  .footer-kofi-note { display: none; }
  .footer-discord-note { display: none; }
  .footer-attribution { margin-top: 0; }
}

/* Compact mode: single-line footer for map editor / VTT */
/* Compact mode: single-column vertical stack for nav drawer */
.app-footer.compact {
  padding: var(--space-2) var(--space-3);
  margin-top: 0;
  border-top: none;
  background: transparent;
}
.app-footer.compact .footer-inner {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.app-footer.compact .footer-col--brand { min-width: 0; }
.app-footer.compact .footer-brand-row { margin-bottom: var(--space-1); }
.app-footer.compact .footer-tagline { display: none; }
.app-footer.compact .footer-legal {
  font-size: var(--text-3xs);
  line-height: 1.4;
  margin: 0;
}
.app-footer.compact .footer-links {
  margin-top: var(--space-1);
  flex-wrap: wrap;
}
.app-footer.compact .footer-col--right {
  align-items: flex-start;
}
.app-footer.compact .footer-kofi-note { display: none; }
.app-footer.compact .footer-discord-note { display: none; }
.app-footer.compact .footer-attribution-logo { height: 14px; }
.app-footer.compact .footer-attribution-link { font-size: var(--text-xs); }
</style>
