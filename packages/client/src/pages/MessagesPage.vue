<script setup lang="ts">
/**
 * /messages — every conversation across all your campaigns, grouped by campaign (MessagesView without a
 * campaign). `?c=<campaignId>&t=<threadId>` opens one; opening and closing conversations keeps the URL in step,
 * so a deep link, a refresh and the back button land on the same conversation. Signed-out visitors get a sign-in
 * prompt, as the campaign pages do.
 */
import { computed } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { useAuthStore } from '../stores/auth.js';
import MessagesView from '../components/messaging/MessagesView.vue';

defineOptions({ name: 'MessagesPage' });

const route = useRoute();
const router = useRouter();
const auth = useAuthStore();

const thread = computed<{ cid: string; tid: string } | null>({
  get: () => {
    const c = route.query.c;
    const t = route.query.t;
    return typeof c === 'string' && c && typeof t === 'string' && t ? { cid: c, tid: t } : null;
  },
  set: (v) => {
    const query = { ...route.query };
    if (v) { query.c = v.cid; query.t = v.tid; } else { delete query.c; delete query.t; }
    void router.replace({ query });
  },
});
</script>

<template>
  <div class="messages-page">
    <header class="mp-head">
      <h1 class="mp-title">Messages</h1>
      <p class="mp-sub">Private conversations with the people in your campaigns.</p>
    </header>

    <div v-if="!auth.isAuthReady" class="mp-note"><UiLoading /></div>
    <div v-else-if="!auth.isSignedIn" class="mp-signin">
      <p>Sign in to see your messages.</p>
      <button type="button" class="btn btn--primary" @click="auth.openAuthModal()">Sign In</button>
    </div>
    <div v-else class="mp-view">
      <MessagesView v-model:thread="thread" />
    </div>
  </div>
</template>

<style scoped>
.messages-page {
  max-width: 1200px;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
.mp-head { display: flex; flex-direction: column; gap: 2px; }
.mp-title { margin: 0; font-size: var(--text-2xl); font-weight: 800; color: var(--text-primary); }
.mp-sub { margin: 0; font-size: var(--text-sm); color: var(--text-muted); }
.mp-note { padding: 40px; text-align: center; color: var(--text-muted); }
.mp-signin {
  display: flex; flex-direction: column; align-items: center; gap: 12px;
  padding: 28px 24px; text-align: center;
  background: var(--bg-secondary); border: 1px solid var(--border-primary); border-radius: var(--border-radius-md);
}
.mp-signin p { margin: 0; color: var(--text-secondary); }
/* The page has no footer (AppLayout): the view fills the rest of the screen below the heading. */
.mp-view {
  height: calc(100dvh - var(--header-height) - 140px);
  min-height: 420px;
}
@media (max-width: 767px) {
  .mp-head { padding: 0 4px; }
  .mp-view { height: calc(100dvh - var(--header-height) - 96px); min-height: 360px; }
}
</style>
