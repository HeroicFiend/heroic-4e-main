<script setup lang="ts">
/**
 * 0.8.351 (B-HBW2, OWED-1105 item 32): "Homebrew rules to apply by hand" for the Classic, Dense and custom-print
 * layouts (the Responsive and Print sheets have had it since 0.8.349) — the homebrew `modify` rules the builder does
 * not apply (useSheetData.homebrewRuleNotes, classified by utils/modifyReaders.ts), and the "re-save to refresh" line
 * for an old path or destiny copy read from a save (useSheetData.homebrewRefreshNotes). Renders nothing when both are
 * empty.
 */
defineProps<{
  notes: ReadonlyArray<{ text: string; source: string }>;
  refresh?: ReadonlyArray<{ text: string; source: string }>;
  /** The host layout's look: a Classic box, a Dense section, or the custom print sheet's black-on-white block. */
  variant: 'classic' | 'dense' | 'print';
}>();
</script>

<template>
  <section v-if="notes.length || refresh?.length" class="hbn" :class="`hbn--${variant}`" data-testid="homebrew-rule-notes">
    <h3 class="hbn-title">Homebrew rules to apply by hand</h3>
    <ul class="hbn-list">
      <li v-for="(n, i) in refresh ?? []" :key="`r${i}`" class="hbn-row hbn-row--refresh" data-testid="homebrew-refresh-note">{{ n.text }}</li>
      <li v-for="(n, i) in notes" :key="i" class="hbn-row">{{ n.text }} <span class="hbn-source">({{ n.source }})</span></li>
    </ul>
  </section>
</template>

<style scoped>
.hbn { break-inside: avoid; }
.hbn-title { margin: 0 0 4px; font-weight: 700; }
.hbn-list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; }
.hbn-row { line-height: 1.35; }
.hbn-row--refresh { font-style: italic; }
.hbn-source { opacity: 0.75; }

.hbn--classic { background: var(--bg-card); border: 1px solid var(--border-primary); border-radius: var(--border-radius-sm); padding: var(--space-2, 8px) var(--space-3, 12px); }
.hbn--classic .hbn-title { font-size: var(--text-2xs); text-transform: uppercase; letter-spacing: 0.04em; color: var(--text-muted); }
.hbn--classic .hbn-row { font-size: var(--text-sm); color: var(--text-primary); }
.hbn--classic .hbn-source { color: var(--text-muted); }

.hbn--dense { margin-top: 4px; }
.hbn--dense .hbn-title { font-size: var(--text-3xs); text-transform: uppercase; letter-spacing: 0.05em; color: var(--text-muted); border-bottom: 1px solid var(--border-primary); padding-bottom: 1px; }
.hbn--dense .hbn-row { font-size: var(--text-2xs); color: var(--text-primary); }

.hbn--print { margin-top: 8px; color: #000; }
.hbn--print .hbn-title { font-size: var(--text-xs); border-bottom: 1px solid var(--border-primary); padding-bottom: 1px; }
.hbn--print .hbn-row { font-size: var(--text-3xs); }
</style>
