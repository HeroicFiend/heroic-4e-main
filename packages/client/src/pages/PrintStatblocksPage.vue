<script setup lang="ts">
/**
 * Print-optimized statblocks — one entry, a whole encounter, a pinboard,
 * or a collection's monsters, packed onto as few pages as possible
 * (#feature-ideas). Light background, multi-column, each
 * block unsplittable across page breaks; duplicates collapse to one
 * block with a ×N badge.
 *
 * Sources:
 *   ?ids=a,b,c            — explicit entry ids (entry page, collections)
 *   ?src=encounter        — sessionStorage handoff from the Encounter
 *                           Builder (roster + party header), qty-aware
 */
import { briefingSections } from '../utils/encounterNotes.js';
import { ref, computed, onMounted } from 'vue';
import { useRoute } from 'vue-router';
import { api } from '../api/client.js';
import { safeHtml } from '../utils/safeHtml.js';
import MonsterStatBlock from '../components/monster/MonsterStatBlock.vue';
import { parseCompendiumMonster } from '../utils/compendiumMonster.js';
import type { Monster } from '@heroic4e/shared';

interface PrintBlock {
  id: string;
  name: string;
  qty: number;
  html: string;
  /** Pre-MM3 flat blocks parse into the shared statblock component so
   *  they print in the modern layout (padded-space columns print
   *  terribly); original text is preserved when parsing comes up short. */
  normalized?: Monster | null;
}

interface EncounterHandoff {
  name: string;
  partySize: number;
  partyLevel: number;
  totalXp: number;
  notes: string;
  /** lane V: the encounter's tactics and terrain notes (absent on a handoff from an older tab). */
  tactics?: string;
  terrain?: string;
  rows: Array<{ entryId?: string; name: string; level: number; qty: number; xp: number; monsterData?: string }>;
}

const route = useRoute();
const blocks = ref<PrintBlock[]>([]);
const unresolved = ref<string[]>([]);
const loading = ref(true);
const encounter = ref<EncounterHandoff | null>(null);

const title = computed(() => encounter.value?.name
  ?? (blocks.value.length === 1 ? blocks.value[0].name : 'Statblocks'));

async function fetchBlock(id: string, qty: number): Promise<PrintBlock | null> {
  try {
    const data = await api.getEntry(id);
    const e = data.entry;
    let normalized: Monster | null = null;
    if (e.category === 'monster' && e.description
        && !/class=["']?bodytable/i.test(e.description)
        && /<h1 class=["']?monster/i.test(e.description)) {
      try {
        const m = parseCompendiumMonster({
          id: e.id, internalId: (e as { internalId?: string }).internalId,
          name: e.name, level: e.level, fields: e.fields, description: e.description,
        });
        if (m && (m.hp || (m.powers ?? []).length)) normalized = m;
      } catch { /* original text stands */ }
    }
    return { id, name: e.name, qty, html: e.description, normalized };
  } catch {
    return null;
  }
}

onMounted(async () => {
  const wanted: Array<{ id: string; qty: number; name?: string }> = [];

  if (route.query.src === 'encounter') {
    try {
      const raw = sessionStorage.getItem('h4e-print-encounter');
      if (raw) {
        const payload = JSON.parse(raw) as EncounterHandoff;
        encounter.value = payload;
        // Dedupe by entry id: three rows of the same lurker print once, ×3.
        const byId = new Map<string, { id: string; qty: number }>();
        // Homebrew/builder monsters carry their whole block in the handoff
        // (no compendium entry to fetch) — render it directly. Deduped by
        // name+level like the id path (customs printed as
        // "Not printable").
        const customs = new Map<string, PrintBlock>();
        for (const r of payload.rows) {
          if (r.entryId) {
            const cur = byId.get(r.entryId);
            if (cur) cur.qty += r.qty;
            else byId.set(r.entryId, { id: r.entryId, qty: r.qty });
            continue;
          }
          if (r.monsterData) {
            try {
              const m = JSON.parse(r.monsterData) as Monster;
              const key = `custom:${r.name}:${r.level}`;
              const cur = customs.get(key);
              if (cur) cur.qty += r.qty;
              else customs.set(key, { id: key, name: r.name, qty: r.qty, html: '', normalized: m });
              continue;
            } catch { /* malformed builder JSON — fall through to the warning */ }
          }
          unresolved.value.push(`${r.name} (Lvl ${r.level})`);
        }
        blocks.value.push(...customs.values());
        wanted.push(...byId.values());
      }
    } catch { /* malformed handoff — falls through to empty state */ }
  } else if (route.query.src === 'homebrew') {
    // Builder monsters and companions from a homebrew pack (G9HYolsS6ytjAaeA4bUm): the blocks
    // travel whole in the handoff, since none of them has a compendium entry to fetch.
    try {
      const raw = sessionStorage.getItem('h4e-print-homebrew');
      if (raw) {
        const payload = JSON.parse(raw) as { name?: string; rows: Array<{ name: string; level: number; qty?: number; monsterData?: string }> };
        for (const r of payload.rows ?? []) {
          if (!r.monsterData) { unresolved.value.push(`${r.name} (Lvl ${r.level})`); continue; }
          try {
            const m = JSON.parse(r.monsterData) as Monster;
            blocks.value.push({ id: `homebrew:${r.name}:${r.level}:${blocks.value.length}`, name: r.name, qty: r.qty ?? 1, html: '', normalized: m });
          } catch { unresolved.value.push(`${r.name} (Lvl ${r.level})`); }
        }
      }
    } catch { /* malformed handoff — falls through to empty state */ }
  } else {
    const ids = String(route.query.ids ?? '').split(',').map(s => s.trim()).filter(Boolean);
    wanted.push(...[...new Set(ids)].slice(0, 60).map(id => ({ id, qty: 1 })));
  }

  const results = await Promise.all(wanted.map(w => fetchBlock(w.id, w.qty)));
  blocks.value = [...blocks.value, ...results.filter((b): b is PrintBlock => !!b)];
  for (let i = 0; i < results.length; i++) {
    if (!results[i]) unresolved.value.push(wanted[i].id);
  }
  loading.value = false;
});

function print() {
  window.print();
}
</script>

<template>
  <div class="print-page">
    <div class="print-controls no-print">
      <button class="back-btn" @click="$router.back()">← Back</button>
      <span class="control-note">{{ blocks.length }} statblock{{ blocks.length === 1 ? '' : 's' }} · duplicates collapse to one block with a ×N count</span>
      <button class="print-btn" @click="print" :disabled="loading || blocks.length === 0">Print / Save PDF</button>
    </div>

    <div v-if="loading" class="print-loading no-print">Loading statblocks…</div>

    <!-- A table wrapper purely for its thead: browsers repeat it at the top
         of EVERY printed page, which is the only reliable way to get a
         running title — "so I know which encounter the second page goes
         to". Hidden on screen. -->
    <table v-if="!loading" class="print-frame">
      <thead class="running-head">
        <tr><td>{{ title }}</td></tr>
      </thead>
      <tbody><tr><td>
    <template v-if="!loading">
      <!-- Encounter header: the details a user asked to keep with the monsters -->
      <header v-if="encounter" class="enc-header">
        <h1 class="enc-name">{{ encounter.name }}</h1>
        <div class="enc-meta">
          {{ encounter.partySize }} characters, level {{ encounter.partyLevel }}
          · {{ encounter.totalXp.toLocaleString() }} XP total
          ({{ Math.round(encounter.totalXp / Math.max(1, encounter.partySize)).toLocaleString() }} each)
        </div>
        <table v-if="encounter.rows.length" class="enc-roster">
          <thead><tr><th>Monster</th><th>Lvl</th><th>Qty</th><th>XP</th></tr></thead>
          <tbody>
            <tr v-for="(r, i) in encounter.rows" :key="i">
              <td>{{ r.name }}</td><td>{{ r.level }}</td><td>×{{ r.qty }}</td><td>{{ (r.xp * r.qty).toLocaleString() }}</td>
            </tr>
          </tbody>
        </table>
        <template v-for="s in briefingSections({ tactics: encounter.tactics ?? '', terrain: encounter.terrain ?? '', notes: encounter.notes ?? '' })" :key="s.label">
          <p class="enc-notes"><strong>{{ s.label }}.</strong> {{ s.text }}</p>
        </template>
      </header>
      <h1 v-else-if="blocks.length > 1" class="enc-name">{{ title }}</h1>

      <p v-if="unresolved.length" class="print-warn">
        Not printable (no compendium link — re-add them from the compendium to include):
        {{ unresolved.join(', ') }}
      </p>

      <div v-if="blocks.length === 0 && unresolved.length === 0" class="print-loading no-print">
        Nothing to print — open this page from a statblock, encounter, pinboard, or collection.
      </div>

      <div class="block-columns">
        <article v-for="b in blocks" :key="b.id" class="print-block">
          <div v-if="b.qty > 1" class="block-qty" :title="`${b.qty} of these in the encounter`">×{{ b.qty }}</div>
          <!-- Summon/companion statblocks scale off the summoner — their
               "0 HP / your bloodied value" text reads as broken data
               without the label (a user's Shuffling Zombie report). -->
          <div v-if="/your bloodied value|your healing surge value/i.test(b.html)" class="block-summon-note">
            Summon/companion — stats scale with the summoner (see italicized values).
          </div>
          <div v-if="b.normalized" class="block-normalized">
            <MonsterStatBlock :monster="b.normalized" />
          </div>
          <div v-else class="block-content" v-html="safeHtml(b.html)"></div>
        </article>
      </div>
    </template>
      </td></tr></tbody>
    </table>
  </div>
</template>

<style scoped>
/* Always light — this page exists to be printed. */
.print-page {
  background: #fff;
  color: #1a1a1a;
  min-height: 100vh;
  padding: 16px;
  max-width: 1100px;
  margin: 0 auto;
  font-family: Georgia, 'Times New Roman', serif;
}

.print-controls {
  display: flex;
  align-items: center;
  gap: 12px;
  padding-bottom: 12px;
  margin-bottom: 12px;
  border-bottom: 1px solid #ccc;
  font-family: system-ui, sans-serif;
}
.control-note { flex: 1; font-size: 12px; color: #666; }
.back-btn, .print-btn {
  border: 1px solid #bbb;
  background: #f5f5f5;
  color: #1a1a1a;
  border-radius: 6px;
  padding: 6px 14px;
  font-size: 13px;
  cursor: pointer;
}
.print-btn { background: #2d6a4f; border-color: #2d6a4f; color: #fff; font-weight: 600; }
.print-btn:disabled { opacity: 0.5; cursor: default; }

.print-loading { color: #666; font-family: system-ui, sans-serif; font-size: 14px; }

.enc-header { margin-bottom: 14px; }
.enc-name { font-size: 20px; margin: 0 0 4px; }
.enc-meta { font-size: 12px; color: #444; }
.enc-roster {
  border-collapse: collapse;
  font-size: 11px;
  margin: 8px 0;
}
.enc-roster th, .enc-roster td {
  border: 1px solid #999;
  padding: 2px 8px;
  text-align: left;
}
.enc-roster th { background: #eee; }
.enc-notes { font-size: 12px; white-space: pre-wrap; margin: 6px 0 0; }

.print-warn {
  font-size: 11px;
  color: #8a5a00;
  background: #fff7e0;
  border: 1px solid #e0c060;
  border-radius: 4px;
  padding: 6px 8px;
}

/* Paper-saving layout: two columns, blocks never split. */
.block-columns {
  column-count: 2;
  column-gap: 16px;
}

.print-block {
  break-inside: avoid;
  page-break-inside: avoid;
  border: 1px solid #999;
  border-radius: 4px;
  padding: 8px 10px;
  margin: 0 0 12px;
  position: relative;
  background: #fff;
}
.block-summon-note {
  font-family: system-ui, sans-serif;
  font-size: 10px;
  color: #6a5a10;
  background: #fdf6dd;
  border: 1px solid #e0d090;
  border-radius: 3px;
  padding: 2px 6px;
  margin-bottom: 4px;
}
.block-normalized {
  /* The shared statblock component reads theme vars — pin them light so
     legacy blocks print on paper like everything else. */
  --text-primary: #1a1a1a;
  --text-secondary: #333;
  --text-muted: #555;
  --bg-card: #ffffff;
  --bg-secondary: #f4f0e4;
  --border-primary: #999;
  font-size: 11px;
}
/* MonsterStatBlock hardcodes its dark parchment blend — pin the body
   light for the on-screen preview (its own @media print rules cover the
   actual print; this covers the eyes-on preview — gate catch). */
.block-normalized :deep(.stat-block) {
  background: #fbf7ec;
  color: #1a1a1a;
  border-color: #b9ac8c;
}
.block-normalized :deep(.stat-block *) {
  color: inherit;
}
.block-normalized :deep(.sb-header),
.block-normalized :deep(.sb-header *) {
  color: #fff;
}
/* One visual family on paper: normalized blocks were printing with the
   component's dark-parchment header next to the raw blocks' green — two
   dialects on one sheet read as broken. Both wear the green. */
.block-normalized :deep(.sb-header) {
  background: #3a5f3a;
  border-color: #3a5f3a;
}

/* Table wrapper exists only for its repeating thead (running page title).
   Invisible on screen; the title row only materializes in print. */
.print-frame { width: 100%; border-collapse: collapse; }
.print-frame > tbody > tr > td { padding: 0; }
.running-head td {
  font-family: system-ui, sans-serif;
  font-size: 10px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: #555;
  padding: 0 0 6px;
  border-bottom: 0.5px solid #bbb;
}
@media screen {
  .running-head { display: none; }
}

.block-qty {
  position: absolute;
  top: 6px;
  right: 8px;
  font-family: system-ui, sans-serif;
  font-weight: 700;
  font-size: 13px;
  color: #7a1f1f;
  border: 1.5px solid #7a1f1f;
  border-radius: 4px;
  padding: 0 6px;
  /* Sits over statblock headers — needs its own ground to stay legible
     (it was clipping into the dark header band, a user's shot). */
  background: #fff;
  z-index: 1;
}

/* Statblock HTML (same vocabulary the entry page styles: h1 + .level,
   b/i, tables, p) — compact print sizing. */
.block-content { font-size: 11px; line-height: 1.45; }
.block-content :deep(h1) {
  font-size: 13px;
  font-weight: 700;
  margin: 0 0 4px;
  padding: 3px 6px;
  background: #3a5f3a;
  color: #fff;
  border-radius: 3px;
}
.block-content :deep(h1 .level) {
  float: right;
  font-size: 10px;
  font-weight: 500;
  margin-left: 6px;
  line-height: 1.8;
}
.block-content :deep(b) { color: #1a1a1a; }
.block-content :deep(i) { color: #444; }
.block-content :deep(p) { margin: 2px 0; }
.block-content :deep(table) {
  width: 100%;
  border-collapse: collapse;
  margin: 4px 0;
  font-size: 10px;
}
.block-content :deep(td), .block-content :deep(th) {
  border: 1px solid #bbb;
  padding: 1px 4px;
  text-align: left;
}

@media print {
  .no-print { display: none !important; }
  .print-page { padding: 0; max-width: none; }
  .print-block { border-color: #666; }
}

@media (max-width: 700px) {
  .block-columns { column-count: 1; }
}
</style>
