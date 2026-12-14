<script setup lang="ts">
/**
 * Privacy page — plain-language answer to "what do you store about me?"
 * Written to match what the maintainer tells the community on Discord; keep the
 * two in sync if the data practices ever change.
 */
import { setPageMeta } from '../composables/usePageMeta.js';
import { siteName } from '../site.js';

setPageMeta({
  title: `Privacy — ${siteName()}`,
  description: 'What Heroic 4e stores, what it doesn\'t, and why: account basics, your saved content, anonymous analytics. Nothing sold, no ad networks, export anytime.',
  canonicalPath: '/privacy',
});

// Sep 30, 2026: campaign messages (plans/messaging/MESSAGING-PLAN.md).
const EFFECTIVE = 'September 30, 2026';
</script>

<template>
  <div class="policy-page">
    <h1>Privacy</h1>
    <p class="summary">
      Heroic 4e is a free fan project run by one person. There is no ad network,
      no data broker, and nothing about you is ever sold or shared. This page
      says exactly what's stored and why, in plain language.
    </p>

    <div class="section">
      <h2>If you don't have an account</h2>
      <ul>
        <li>Everything you build stays in your browser's local storage. Characters you make signed-out never leave your machine.</li>
        <li>Compendium data you browse is cached in your browser (IndexedDB) so pages load faster — that's rules content coming down, not your data going up.</li>
        <li>Heads up: browser-only characters live and die with your browser data. Export them as files, or make an account, before clearing site data.</li>
      </ul>
    </div>

    <div class="section">
      <h2>If you make an account</h2>
      <ul>
        <li>Stored: your login email, your username, and the content you save on the site — characters, homebrew, campaigns, and similar.</li>
        <li>That data exists so your things can follow you across devices and be shared when you choose to share them. It isn't used for anything else.</li>
        <li>Authentication and storage run on Firebase (Google's hosting suite). Passwords are handled by Firebase Auth — this site never sees or stores them.</li>
        <li>Your characters export to portable files (.dnd4e, JSON, Foundry, Roll20) whenever you want. Nothing is locked in.</li>
      </ul>
    </div>

    <div class="section">
      <h2>Campaign messages</h2>
      <ul>
        <li>Stored: the messages you send in a campaign's conversations (including "Roll to DM" rolls, /w and /note from the tabletop, and anything you share in them), the images and PDFs you attach, read receipts (when you last read each conversation and the last message you'd seen), a typing signal (when you last typed in a conversation, which the others see as "is typing" for a few seconds), and your conversation list (unread counts, and whether you muted or hid a conversation).</li>
        <li>Who can read a conversation: only the people in it. The DM does not see players' conversations with each other. The site owner looks at a message only when someone reports it. A report records who reported it, which message and why; the site then copies that one message (its text, who sent it, when, and its attachments' names) from the conversation itself rather than from the reporter's screen, and only the site owner can read that copy. The rest of the conversation stays where it is.</li>
        <li>Messages are protected by the site's access rules, not by end-to-end encryption. They're stored on Firebase with the rest of your campaign data, so the site's owner could technically reach them in the database directly; they aren't read that way.</li>
        <li>If you leave a campaign or are removed from it, you're taken out of that campaign's conversations and your conversation-list rows and message notifications for it are deleted. Messages you sent stay in the conversation for the others.</li>
        <li>If a campaign is deleted, every conversation, message and attachment in it is deleted.</li>
        <li>Your own messages can be edited or deleted at any time. A deleted message shows as "Message deleted" and its attachments are removed.</li>
      </ul>
    </div>

    <div class="section">
      <h2>Analytics and crash reports</h2>
      <ul>
        <li>The site uses standard anonymous analytics (Google Analytics) — page views and which features get used — so development effort goes where players actually are.</li>
        <li>When something breaks, an automatic crash report is sent so it can be fixed. It contains the error and the page it happened on, not your content.</li>
        <li>None of this is tied to advertising, and none of it is shared with anyone.</li>
      </ul>
    </div>

    <div class="section">
      <h2>What is never collected</h2>
      <ul>
        <li>No selling or sharing of data with third parties, full stop.</li>
        <li>No ad networks, tracking pixels for advertisers, or data brokers.</li>
        <li>No payment information — support happens through Ko-fi, which handles its own payments.</li>
      </ul>
    </div>

    <div class="section">
      <h2>Deleting your data</h2>
      <ul>
        <li>Deleting a character, homebrew entry, or campaign removes it from the server. Deleting a campaign also deletes its conversations, messages and attachments.</li>
        <li>Want your whole account gone? Ask on the Discord or through the feedback tracker and it will be deleted, everything included.</li>
      </ul>
    </div>

    <p class="version">Effective {{ EFFECTIVE }} — if data practices ever change, this page changes first.</p>
  </div>
</template>

<style scoped>
.policy-page {
  max-width: 740px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4);
}
h1 {
  font-size: var(--text-2xl);
  font-weight: 800;
  margin: 0 0 12px;
}
.summary {
  font-size: var(--text-lg);
  color: var(--text-secondary);
  line-height: 1.7;
  margin-bottom: 24px;
  padding-bottom: 16px;
  border-bottom: 1px solid var(--border-primary);
}
.section { margin-bottom: 24px; }
.section h2 {
  font-size: var(--text-lg2);
  font-weight: 700;
  margin: 0 0 8px;
}
.section ul {
  margin: 0;
  padding-left: 24px;
}
.section li {
  font-size: var(--text-base);
  color: var(--text-secondary);
  line-height: 1.7;
  margin-bottom: 4px;
}
.version {
  font-size: var(--text-xs);
  color: var(--text-muted);
  text-align: center;
  margin-top: 32px;
  padding-top: 16px;
  border-top: 1px solid var(--border-primary);
}
</style>
