<script setup lang="ts">
import { patches, type PatchKind } from '../data/changelog.js';

const PATCH_KIND_LABELS: Record<PatchKind, string> = {
  fix: 'Fix',
  add: 'New',
  change: 'Change',
  data: 'Data',
};

const PATCH_KIND_CLASSES: Record<PatchKind, string> = {
  fix: 'patch-kind--fix',
  add: 'patch-kind--add',
  change: 'patch-kind--change',
  data: 'patch-kind--data',
};
</script>

<template>
  <div class="cl-page">
    <div class="cl-hero">
      <h1 class="cl-title">Changelog</h1>
      <p class="cl-subtitle">Recent patches and fixes. Newest at the top.</p>
    </div>

    <!-- ── Status bar: what we're working on right now ───────── -->
    <div class="cl-status-bar">
      <div class="cl-status-row">
        <span class="cl-status-label">Status</span>
        <span class="cl-status-pill cl-status-pill--active">
          <span class="cl-status-dot" /> Working on Character Builder
        </span>
      </div>
      <div class="cl-status-row">
        <span class="cl-status-label">Planned Next</span>
        <div class="cl-status-chips">
          <span class="cl-status-chip">Quick Character</span>
          <span class="cl-status-chip">Homebrew Content</span>
          <span class="cl-status-chip">Map Creator</span>
          <span class="cl-status-chip">VTT</span>
          <span class="cl-status-chip">Monster Creator</span>
        </div>
      </div>
    </div>

    <!-- ── Recent Patches (version-grouped, scannable) ────────── -->
    <section class="cl-section cl-section--patches">
      <div class="cl-section-header">
        <span class="cl-section-dot cl-section-dot--shipped"></span>
        <h2 class="cl-section-title">Recent Patches</h2>
        <span class="cl-section-count">{{ patches.length }}</span>
      </div>

      <div class="patch-list">
        <article v-for="patch in patches" :key="patch.version" class="patch">
          <header class="patch-header">
            <span class="patch-version">v{{ patch.version }}</span>
            <span class="patch-time">{{ patch.timestamp }}</span>
          </header>
          <p v-if="patch.summary" class="patch-summary">{{ patch.summary }}</p>
          <ul class="patch-items">
            <li v-for="(item, i) in patch.items" :key="i" class="patch-item">
              <span class="patch-kind" :class="PATCH_KIND_CLASSES[item.kind]">{{ PATCH_KIND_LABELS[item.kind] }}</span>
              <span class="patch-text">{{ item.text }}</span>
            </li>
          </ul>
        </article>
      </div>
    </section>

  </div>
</template>

<style scoped>
.cl-page {
  max-width: 800px;
  margin: 0 auto;
  padding: var(--space-6) var(--space-4) var(--space-8);
}

.cl-hero {
  margin-bottom: var(--space-5);
}
.cl-title {
  font-size: var(--text-3xl);
  font-weight: 800;
  color: var(--text-primary);
  margin: 0 0 6px;
}
.cl-subtitle {
  color: var(--text-secondary);
  font-size: var(--text-sm);
  margin: 0;
}

/* ── Status bar ─────────────────────────────────────────── */
.cl-status-bar {
  margin-bottom: var(--space-5);
  padding: var(--space-3) var(--space-4);
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-left: 3px solid var(--accent-gold);
  border-radius: var(--border-radius);
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.cl-status-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  flex-wrap: wrap;
}

.cl-status-label {
  font-size: var(--text-xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  color: var(--text-muted);
  min-width: 88px;
}

.cl-status-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 4px 12px;
  border-radius: 999px;
  font-size: var(--text-sm);
  font-weight: 600;
}

.cl-status-pill--active {
  background: rgba(91,189,114,0.15);
  color: var(--power-at-will);
  border: 1px solid rgba(91,189,114,0.4);
}

.cl-status-dot {
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: var(--power-at-will);
  box-shadow: 0 0 0 0 rgba(91,189,114,0.6);
  animation: pulse 2s ease-in-out infinite;
}

@keyframes pulse {
  0%, 100% { box-shadow: 0 0 0 0 rgba(91,189,114,0.5); }
  50% { box-shadow: 0 0 0 6px rgba(91,189,114,0); }
}

.cl-status-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.cl-status-chip {
  font-size: var(--text-xs);
  padding: 3px 10px;
  border-radius: 999px;
  background: var(--bg-active);
  color: var(--text-secondary);
  border: 1px solid var(--border-subtle);
  white-space: nowrap;
}

@media (max-width: 767px) {
  .cl-status-label { min-width: 0; }
  .cl-status-row { gap: var(--space-2); }
}

/* ── Section header ──────────────────────────────────────── */
.cl-section-header {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin-bottom: var(--space-4);
  padding-bottom: var(--space-2);
  border-bottom: 1px solid var(--border-primary);
}
.cl-section-dot {
  width: 8px; height: 8px;
  border-radius: 50%;
  flex-shrink: 0;
}
.cl-section-dot--shipped { background: var(--power-at-will); }
.cl-section-title {
  font-size: var(--text-base);
  font-weight: 700;
  color: var(--text-primary);
  margin: 0;
}
.cl-section-count {
  font-size: var(--text-xs);
  color: var(--text-muted);
  background: var(--bg-active);
  border-radius: var(--border-radius-md);
  padding: 1px 7px;
}

/* ── Patch list ─────────────────────────────────────────── */
.patch-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.patch {
  background: var(--bg-secondary);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  padding: var(--space-3) var(--space-4);
}

.patch-header {
  display: flex;
  align-items: baseline;
  gap: var(--space-3);
  flex-wrap: wrap;
  margin-bottom: 6px;
  padding-bottom: 6px;
  border-bottom: 1px solid var(--border-subtle);
}

.patch-version {
  font-size: var(--text-base);
  font-weight: 700;
  color: var(--accent-gold);
  font-variant-numeric: tabular-nums;
}

.patch-time {
  font-size: var(--text-xs);
  color: var(--text-muted);
  font-variant-numeric: tabular-nums;
}

.patch-summary {
  font-size: var(--text-sm);
  color: var(--text-secondary);
  font-style: italic;
  margin: 4px 0 var(--space-3);
}

.patch-items {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.patch-item {
  display: grid;
  grid-template-columns: 56px 1fr;
  gap: var(--space-3);
  align-items: baseline;
  padding: 4px 0;
  border-bottom: 1px solid var(--border-subtle);
}
.patch-item:last-child { border-bottom: none; }

.patch-kind {
  font-size: var(--text-3xs);
  font-weight: 700;
  text-transform: uppercase;
  letter-spacing: 0.5px;
  text-align: center;
  padding: 2px 0;
  border-radius: var(--border-radius-sm);
  white-space: nowrap;
}

.patch-kind--fix    { background: rgba(217,91,91,0.15); color: var(--accent-red); }
.patch-kind--add    { background: rgba(91,189,114,0.15); color: var(--power-at-will); }
.patch-kind--change { background: rgba(91,141,217,0.15); color: var(--accent-blue); }
.patch-kind--data   { background: rgba(196,163,90,0.15); color: var(--accent-gold); }

.patch-text {
  font-size: var(--text-sm);
  color: var(--text-primary);
  line-height: 1.5;
}

@media (max-width: 767px) {
  .patch { padding: var(--space-3); }
  .patch-item { grid-template-columns: 1fr; gap: 4px; }
  .patch-kind { justify-self: start; padding: 2px 8px; }
  .patch-header { gap: var(--space-2); }
}
</style>
