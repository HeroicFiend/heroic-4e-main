<script setup lang="ts">
/**
 * Homebrew conflicts diagnostics — surfaces cross-pack collisions that were
 * previously invisible (getHomebrewConflicts existed with no UI consumer).
 *
 * Static analysis over the packs you own + subscribe to: any ORIGINAL
 * internal-id (part-imported `sourceInternalId`) claimed by more than one
 * pack is a conflict — at load time the last-loaded pack silently wins.
 * Overlay entries (AppendNodes) are listed separately as overlaps: they MERGE
 * onto official content rather than replace, so stacking is usually fine but
 * worth knowing about.
 */
import { ref, computed } from 'vue';
import type { FirestoreHomebrewPack } from '@heroic4e/shared';
import { listHomebrewEntries } from '../../firebaseHomebrew.js';

const props = defineProps<{
  packs: FirestoreHomebrewPack[];   // own + subscribed (deduped by caller)
}>();

interface Claim { packId: string; packName: string; entryName: string; overlay: boolean }
const open = ref(false);
const loading = ref(false);
const scanned = ref(false);
const error = ref('');
const conflicts = ref<Array<{ id: string; claims: Claim[] }>>([]);
const overlaps = ref<Array<{ id: string; claims: Claim[] }>>([]);

async function scan() {
  open.value = !open.value;
  if (!open.value || scanned.value) return;
  loading.value = true;
  error.value = '';
  try {
    const byId = new Map<string, Claim[]>();
    const overlayById = new Map<string, Claim[]>();
    const lists = await Promise.all(
      props.packs.map(p => listHomebrewEntries(p.id).catch(() => [])),
    );
    props.packs.forEach((pack, i) => {
      for (const e of lists[i]) {
        const isOverlay = e.category === 'overlay';
        const target = isOverlay ? (e as { overlayTargetId?: string }).overlayTargetId ?? e.sourceInternalId : e.sourceInternalId;
        if (!target) continue;
        const bucket = isOverlay ? overlayById : byId;
        const claims = bucket.get(target) ?? [];
        claims.push({ packId: pack.id, packName: pack.name, entryName: e.name, overlay: isOverlay });
        bucket.set(target, claims);
      }
    });
    const multi = (m: Map<string, Claim[]>) =>
      [...m.entries()]
        .filter(([, claims]) => new Set(claims.map(c => c.packId)).size > 1)
        .map(([id, claims]) => ({ id, claims }))
        .sort((a, b) => a.id.localeCompare(b.id));
    conflicts.value = multi(byId);
    overlaps.value = multi(overlayById);
    scanned.value = true;
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Scan failed.';
  } finally {
    loading.value = false;
  }
}

const totalIssues = computed(() => conflicts.value.length + overlaps.value.length);
</script>

<template>
  <div v-if="packs.length > 1" class="hb-conflicts">
    <button class="hbc-toggle" @click="scan">
      {{ open ? '▾' : '▸' }} Pack diagnostics
      <span v-if="scanned && totalIssues > 0" class="hbc-badge"><UiGlyph name="triangle-alert" /> {{ totalIssues }}</span>
      <span v-else-if="scanned" class="hbc-badge hbc-badge--ok">✓ no conflicts</span>
    </button>

    <div v-if="open" class="hbc-body">
      <p v-if="loading" class="hbc-note">Scanning {{ packs.length }} packs…</p>
      <p v-else-if="error" class="hbc-note hbc-err">{{ error }}</p>
      <template v-else>
        <p v-if="totalIssues === 0" class="hbc-note">
          No cross-pack conflicts across your {{ packs.length }} packs.
        </p>

        <template v-if="conflicts.length">
          <div class="hbc-group">Conflicts — same element claimed by multiple packs (the last-loaded pack wins)</div>
          <div v-for="c in conflicts" :key="c.id" class="hbc-row">
            <div class="hbc-id">{{ c.claims[0]?.entryName || c.id }} <span class="hbc-raw">{{ c.id }}</span></div>
            <div class="hbc-claims">
              <span v-for="cl in c.claims" :key="cl.packId + cl.entryName" class="hbc-claim">{{ cl.packName }}</span>
            </div>
          </div>
        </template>

        <template v-if="overlaps.length">
          <div class="hbc-group">Overlaps — multiple packs modify the same official element (changes stack)</div>
          <div v-for="c in overlaps" :key="'ov' + c.id" class="hbc-row">
            <div class="hbc-id">{{ c.claims[0]?.entryName || c.id }} <span class="hbc-raw">{{ c.id }}</span></div>
            <div class="hbc-claims">
              <span v-for="cl in c.claims" :key="cl.packId + cl.entryName" class="hbc-claim hbc-claim--ov">{{ cl.packName }}</span>
            </div>
          </div>
        </template>

        <p v-if="totalIssues > 0" class="hbc-note hbc-hint">
          To resolve a conflict, unsubscribe from one of the packs or remove the duplicate
          entry from a pack you own.
        </p>
      </template>
    </div>
  </div>
</template>

<style scoped>
.hb-conflicts { display: flex; flex-direction: column; gap: var(--space-2); }
.hbc-toggle {
  align-self: flex-start; display: inline-flex; align-items: center; gap: 8px;
  background: none; border: none; cursor: pointer;
  color: var(--text-secondary); font-size: var(--text-sm); font-weight: 600; padding: 2px 0;
}
.hbc-toggle:hover { color: var(--text-primary); }
.hbc-badge {
  font-size: var(--text-xs); font-weight: 700; padding: 1px 8px; border-radius: var(--border-radius-md);
  background: rgba(196,163,90,0.15); border: 1px solid rgba(196,163,90,0.45); color: var(--accent-gold);
}
.hbc-badge--ok { background: rgba(91,189,114,0.1); border-color: rgba(91,189,114,0.4); color: var(--accent-green, #5bbd72); }
.hbc-body {
  display: flex; flex-direction: column; gap: var(--space-2);
  padding: var(--space-3); border: 1px solid var(--border-subtle); border-radius: var(--border-radius);
  background: var(--bg-secondary);
}
.hbc-note { font-size: var(--text-sm); color: var(--text-muted); margin: 0; }
.hbc-err { color: var(--accent-red, #d95b5b); }
.hbc-hint { font-style: italic; }
.hbc-group {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.05em;
  color: var(--accent-gold); margin-top: 4px;
}
.hbc-row {
  display: flex; flex-direction: column; gap: 3px;
  padding: 6px 10px; border-radius: var(--border-radius); background: var(--bg-surface);
  border: 1px solid var(--border-subtle);
}
.hbc-id { font-size: var(--text-sm); font-weight: 600; color: var(--text-primary); }
.hbc-raw { font-size: var(--text-3xs); color: var(--text-muted); font-weight: 400; margin-left: 6px; }
.hbc-claims { display: flex; flex-wrap: wrap; gap: 4px; }
.hbc-claim {
  font-size: var(--text-3xs); font-weight: 600; padding: 1px 7px; border-radius: var(--border-radius-md);
  background: rgba(217,91,91,0.1); border: 1px solid rgba(217,91,91,0.35); color: var(--power-encounter);
}
.hbc-claim--ov { background: rgba(91,141,217,0.1); border-color: rgba(91,141,217,0.4); color: var(--accent-blue, #5b8dd9); }
</style>
