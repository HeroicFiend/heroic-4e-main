<script setup lang="ts">
import { ref, computed } from 'vue';
import { CONTENT_POLICY, CONTENT_POLICY_VERSION, policyTextParts } from '../data/contentPolicy.js';
import { useAuthStore } from '../stores/auth.js';
import { acceptContentPolicy } from '../firebase.js';

// The profile page says "Review and accept →" and sent people here — a
// page with no accept button. Accepting used to happen
// only inside the first-publish modal.
const auth = useAuthStore();
const accepting = ref(false);
const hasAccepted = computed(() =>
  auth.userProfile?.acceptedPolicyVersion === CONTENT_POLICY_VERSION);

async function accept() {
  const uid = auth.currentUser?.uid;
  if (!uid || accepting.value) return;
  accepting.value = true;
  try {
    await acceptContentPolicy(uid, CONTENT_POLICY_VERSION);
    await auth.refreshProfile();
  } finally {
    accepting.value = false;
  }
}
</script>

<template>
  <div class="policy-page">
    <h1>{{ CONTENT_POLICY.title }}</h1>
    <p class="summary">{{ CONTENT_POLICY.summary }}</p>

    <div v-for="section in CONTENT_POLICY.sections" :key="section.title" class="section">
      <h2>{{ section.title }}</h2>
      <p v-if="'description' in section && section.description" class="section-desc"><template
        v-for="(part, pi) in policyTextParts(section.description as string)" :key="pi"><a v-if="part.href"
        :href="part.href" target="_blank" rel="noopener noreferrer">{{ part.text }}</a><template v-else>{{ part.text }}</template></template></p>
      <ul>
        <li v-for="(item, i) in section.items" :key="i">{{ item }}</li>
      </ul>
    </div>

    <!-- Campaign messaging (plans/messaging/MESSAGING-PLAN.md). Kept out of CONTENT_POLICY so adding it doesn't
         change the accepted policy version; it applies the same rules, it adds none. -->
    <div class="section">
      <h2>Private messages</h2>
      <ul>
        <li>This policy covers campaign messages too: text, images, PDFs, and anything shared in a conversation.</li>
        <li>To report a message, open the message's menu and choose Report, then pick what's wrong. The report records who reported it and which message; the site copies that one message's text, sender and time from the conversation itself (not from the reporter's screen), and only the site owner can read the copy.</li>
        <li>The site owner looks at a message only when someone reports it, and sees only that message. Nobody outside a conversation can read it in the app, the campaign's DM included.</li>
      </ul>
    </div>

    <p class="version">Version {{ CONTENT_POLICY.version }} — Effective {{ CONTENT_POLICY.effectiveDate }}</p>

    <div v-if="auth.isSignedIn" class="accept-box">
      <template v-if="hasAccepted">
        <span class="accept-done">✓ You've accepted the current version of this policy.</span>
      </template>
      <template v-else>
        <p class="accept-note">Publishing homebrew, characters, or maps publicly requires accepting this policy.</p>
        <button class="accept-btn" :disabled="accepting" @click="accept">
          {{ accepting ? 'Saving…' : 'I accept the content policy' }}
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.accept-box {
  margin-top: 20px;
  padding: 16px;
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-md);
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: flex-start;
}
.accept-note { margin: 0; font-size: var(--text-sm); color: var(--text-secondary); }
.accept-done { color: var(--accent-green); font-weight: 600; font-size: var(--text-sm); }
.accept-btn {
  background: var(--accent-gold);
  border: 1px solid var(--accent-gold);
  color: var(--bg-primary);
  border-radius: var(--border-radius-sm);
  padding: 8px 16px;
  font-size: var(--text-sm);
  font-weight: 700;
  cursor: pointer;
}
.accept-btn:disabled { opacity: 0.5; }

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
.section-desc {
  font-size: var(--text-base);
  color: var(--text-secondary);
  font-style: italic;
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
