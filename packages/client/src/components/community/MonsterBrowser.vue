<script setup lang="ts">
/**
 * Community monster browser — the individual-monster view the community page
 * was missing (packs were browsable; the monsters inside them weren't).
 *
 * v1 model: fan out over PUBLIC homebrew packs (up to 30, most recent) and
 * flatten their category='monster' entries into one searchable grid. Each
 * card shows the stat line DMs actually filter by (level/role/HP/AC/defenses)
 * and links to its pack for subscribe/like. Entry reads piggyback on the same
 * rules that make public packs readable.
 */
import { ref, computed, onMounted } from 'vue';
import { listPublicPacks, listHomebrewEntries } from '../../firebaseHomebrew.js';
import type { FirestoreHomebrewPack, FirestoreHomebrewEntry } from '@heroic4e/shared';

interface BrowserMonster {
  key: string;
  name: string;
  level: number;
  role: string;
  groupRole: string;
  hp: number | null;
  ac: number | null;
  keywords: string[];
  packId: string;
  packName: string;
  author: string;
}

const monsters = ref<BrowserMonster[]>([]);
const loading = ref(true);
const error = ref('');
const search = ref('');
const roleFilter = ref('');
const groupRoleFilter = ref('');
const minLevel = ref<number | null>(null);
const maxLevel = ref<number | null>(null);

const ROLES = ['artillery', 'brute', 'controller', 'lurker', 'skirmisher', 'soldier'];
const GROUP_ROLES = ['minion', 'standard', 'elite', 'solo'];

function toBrowserMonster(e: FirestoreHomebrewEntry, pack: FirestoreHomebrewPack): BrowserMonster | null {
  if (e.category !== 'monster') return null;
  const f = e.fields ?? {};
  const level = e.level ?? (parseInt(f['Level'] ?? '', 10) || 1);
  return {
    key: `${pack.id}:${e.id ?? e.name}`,
    name: e.name,
    level,
    role: (f['Role'] ?? '').toLowerCase(),
    groupRole: (f['GroupRole'] ?? 'standard').toLowerCase(),
    hp: parseInt(f['HP'] ?? '', 10) || null,
    ac: parseInt(f['AC'] ?? '', 10) || null,
    keywords: e.keywords ?? [],
    packId: pack.id,
    packName: pack.name,
    author: pack.ownerUsername || 'unknown',
  };
}

onMounted(async () => {
  try {
    const packs = await listPublicPacks('recent', 30);
    const entryLists = await Promise.all(
      packs.map(p => listHomebrewEntries(p.id).catch(() => [] as FirestoreHomebrewEntry[])),
    );
    const out: BrowserMonster[] = [];
    packs.forEach((pack, i) => {
      for (const e of entryLists[i]) {
        const m = toBrowserMonster(e, pack);
        if (m) out.push(m);
      }
    });
    out.sort((a, b) => a.level - b.level || a.name.localeCompare(b.name));
    monsters.value = out;
  } catch (e) {
    error.value = e instanceof Error ? e.message : 'Could not load community monsters.';
  } finally {
    loading.value = false;
  }
});

const filtered = computed(() => {
  let list = monsters.value;
  if (roleFilter.value) list = list.filter(m => m.role === roleFilter.value);
  if (groupRoleFilter.value) list = list.filter(m => m.groupRole === groupRoleFilter.value);
  if (minLevel.value != null && minLevel.value > 0) list = list.filter(m => m.level >= minLevel.value!);
  if (maxLevel.value != null && maxLevel.value > 0) list = list.filter(m => m.level <= maxLevel.value!);
  const q = search.value.trim().toLowerCase();
  if (!q) return list;
  return list.filter(m =>
    m.name.toLowerCase().includes(q) ||
    m.keywords.some(k => k.toLowerCase().includes(q)) ||
    m.packName.toLowerCase().includes(q) ||
    m.author.toLowerCase().includes(q));
});

function cap(s: string): string { return s ? s.charAt(0).toUpperCase() + s.slice(1) : s; }
</script>

<template>
  <div class="monster-browser">
    <div class="mb-controls">
      <input v-model="search" class="mb-search" placeholder="Search monsters, keywords, packs, authors…" />
      <select v-model="roleFilter" class="mb-select">
        <option value="">All roles</option>
        <option v-for="r in ROLES" :key="r" :value="r">{{ cap(r) }}</option>
      </select>
      <select v-model="groupRoleFilter" class="mb-select">
        <option value="">Any</option>
        <option v-for="g in GROUP_ROLES" :key="g" :value="g">{{ cap(g) }}</option>
      </select>
      <input v-model.number="minLevel" type="number" min="1" max="40" class="mb-num" placeholder="Lvl ≥" />
      <input v-model.number="maxLevel" type="number" min="1" max="40" class="mb-num" placeholder="Lvl ≤" />
    </div>

    <div v-if="loading" class="mb-note">Loading community monsters…</div>
    <div v-else-if="error" class="mb-note mb-err">{{ error }}</div>
    <div v-else-if="monsters.length === 0" class="mb-note">
      No community monsters yet — build one in the Monster Builder, add it to a
      homebrew pack, and set the pack to Public.
    </div>
    <div v-else-if="filtered.length === 0" class="mb-note">No matches.</div>

    <div v-else class="mb-grid">
      <router-link
        v-for="m in filtered"
        :key="m.key"
        class="mb-card"
        :to="`/homebrew/${m.packId}`"
        :title="`Open pack: ${m.packName}`"
      >
        <div class="mb-card-head">
          <span class="mb-name">{{ m.name }}</span>
          <span class="mb-level">L{{ m.level }}</span>
        </div>
        <div class="mb-roleline">
          <span v-if="m.groupRole !== 'standard'" class="mb-tag mb-tag--group">{{ cap(m.groupRole) }}</span>
          <span v-if="m.role" class="mb-tag">{{ cap(m.role) }}</span>
          <span v-for="k in m.keywords.slice(0, 3)" :key="k" class="mb-kw">{{ k }}</span>
        </div>
        <div class="mb-stats">
          <span v-if="m.hp != null">HP {{ m.hp }}</span>
          <span v-if="m.ac != null">AC {{ m.ac }}</span>
        </div>
        <div class="mb-attrib">{{ m.packName }} · by {{ m.author }}</div>
      </router-link>
    </div>

    <p v-if="!loading && monsters.length" class="mb-foot">
      {{ filtered.length }} of {{ monsters.length }} community monsters, from the 30
      most recent public packs. Click a card to open its pack.
    </p>
  </div>
</template>

<style scoped>
.monster-browser { display: flex; flex-direction: column; gap: var(--space-3); }
.mb-controls { display: flex; flex-wrap: wrap; gap: var(--space-2); align-items: center; }
.mb-search {
  flex: 1; min-width: 220px; min-height: 40px; padding: 8px 12px;
  background: var(--bg-surface); border: 1px solid var(--border-primary);
  border-radius: var(--border-radius); color: var(--text-primary); font-size: var(--text-sm);
}
.mb-search:focus { border-color: var(--accent-gold); outline: none; }
.mb-select, .mb-num {
  min-height: 40px; padding: 6px 10px; background: var(--bg-surface);
  border: 1px solid var(--border-primary); border-radius: var(--border-radius);
  color: var(--text-primary); font-size: var(--text-sm);
}
.mb-num { width: 76px; }
.mb-note { color: var(--text-muted); font-size: var(--text-sm); font-style: italic; padding: var(--space-4) 0; }
.mb-err { color: var(--accent-red, #d95b5b); }
.mb-grid {
  display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr));
  gap: var(--space-2);
}
.mb-card {
  display: flex; flex-direction: column; gap: 4px;
  padding: 10px 12px; border-radius: var(--border-radius-md); text-decoration: none;
  background: var(--bg-secondary); border: 1px solid var(--border-subtle);
  transition: border-color 0.15s ease, transform 0.1s ease;
}
.mb-card:hover { border-color: var(--accent-gold); transform: translateY(-1px); }
.mb-card-head { display: flex; align-items: baseline; justify-content: space-between; gap: 8px; }
.mb-name { font-weight: 700; color: var(--text-primary); font-size: var(--text-sm); }
.mb-level { font-weight: 700; color: var(--accent-gold); font-size: var(--text-xs); flex-shrink: 0; }
.mb-roleline { display: flex; flex-wrap: wrap; gap: 4px; align-items: center; }
.mb-tag {
  font-size: var(--text-3xs); font-weight: 700; text-transform: uppercase; letter-spacing: 0.04em;
  padding: 1px 6px; border-radius: var(--border-radius-md);
  background: rgba(217,91,91,0.12); border: 1px solid rgba(217,91,91,0.35); color: var(--power-encounter);
}
.mb-tag--group { background: rgba(155,109,217,0.12); border-color: rgba(155,109,217,0.4); color: var(--tier-epic, #9b6dd9); }
.mb-kw { font-size: var(--text-3xs); color: var(--text-muted); }
.mb-stats { display: flex; gap: 10px; font-size: var(--text-xs); color: var(--text-secondary); }
.mb-attrib { font-size: var(--text-3xs); color: var(--text-muted); margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mb-foot { font-size: var(--text-xs); color: var(--text-muted); margin: 0; }
</style>
