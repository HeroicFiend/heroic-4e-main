<script setup lang="ts">
/**
 * IWS link compat: /dnd/?view=power6965 (the iws.mx URL shape) forwards to
 * our entry page — a decade of community-shared compendium links work with
 * a domain swap.
 */
import { ref, onMounted } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { api } from '../api/client.js';

const route = useRoute();
const router = useRouter();
const failed = ref(false);
const view = ref('');

onMounted(async () => {
  view.value = String(route.query.view ?? '').trim();
  if (!view.value) { failed.value = true; return; }
  try {
    const { id } = await api.iwsResolve(view.value);
    void router.replace(`/entry/${id}`);
  } catch {
    failed.value = true;
  }
});
</script>

<template>
  <div class="iws-redirect">
    <template v-if="!failed">
      <p class="iws-msg">Looking that up…</p>
    </template>
    <template v-else>
      <h1 class="iws-title">Couldn't match that link</h1>
      <p class="iws-msg">
        <template v-if="view">No entry here maps to <code>{{ view }}</code>.</template>
        <template v-else>This link is missing its <code>?view=</code> id.</template>
        The compendium search can probably find what you're after.
      </p>
      <router-link to="/compendium" class="iws-link">Open the compendium</router-link>
    </template>
  </div>
</template>

<style scoped>
.iws-redirect { max-width: 480px; margin: 10vh auto; text-align: center; padding: var(--space-4); }
.iws-title { font-size: var(--text-xl); margin-bottom: var(--space-3); }
.iws-msg { color: var(--text-secondary); margin-bottom: var(--space-4); line-height: 1.5; }
.iws-link {
  display: inline-block;
  padding: var(--space-2) var(--space-4);
  background: var(--bg-surface);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius-sm);
  color: var(--text-primary);
  text-decoration: none;
}
.iws-link:hover { border-color: var(--accent-gold); }
</style>
