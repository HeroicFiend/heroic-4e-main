<script setup lang="ts">
/**
 * Monster matrix: level × combat-role pivot with counts — the DM's
 * "what do you have at level 8" grid. Every cell links into the filtered
 * list (the page handles the actual filter push via `pick`).
 */
import { ref, watch, computed } from 'vue';
import { api } from '../../api/client.js';

const props = defineProps<{
  /** Same filter shape as /api/entries (sources/homebrew respected);
   *  level/role constraints should be stripped by the caller — the grid
   *  spans them. */
  body: Record<string, unknown>;
}>();
const emit = defineEmits<{ pick: [level: number, role: string] }>();

interface Cell { level: number; role: string; groupRole: string | null; count: number; leaders: number }
const cells = ref<Cell[]>([]);
const loading = ref(false);

async function load() {
  loading.value = true;
  try {
    const data = await api.getMonsterMatrix(props.body);
    cells.value = data.cells;
  } catch { /* grid just stays empty — the list below still works */ }
  finally { loading.value = false; }
}
watch(() => JSON.stringify(props.body), load, { immediate: true });

// Canonical MM role order; anything unexpected appends alphabetically,
// with the role-less pile always last.
const ROLE_ORDER = ['Artillery', 'Brute', 'Controller', 'Lurker', 'Skirmisher', 'Soldier'];
const roles = computed(() => {
  const seen = new Set(cells.value.map(c => c.role));
  const rest = [...seen].filter(r => !ROLE_ORDER.includes(r) && r !== 'No Role').sort();
  return [
    ...ROLE_ORDER.filter(r => seen.has(r)),
    ...rest,
    ...(seen.has('No Role') ? ['No Role'] : []),
  ];
});

interface CellAgg { count: number; breakdown: string }
const grid = computed(() => {
  const byKey = new Map<string, { count: number; leaders: number; groups: Record<string, number> }>();
  const levels = new Set<number>();
  for (const c of cells.value) {
    levels.add(c.level);
    const key = `${c.level}|${c.role}`;
    const agg = byKey.get(key) ?? { count: 0, leaders: 0, groups: {} };
    agg.count += c.count;
    agg.leaders += c.leaders ?? 0;
    const g = c.groupRole || 'Standard';
    agg.groups[g] = (agg.groups[g] ?? 0) + c.count;
    byKey.set(key, agg);
  }
  const rows = [...levels].sort((a, b) => a - b).map(level => ({
    level,
    cells: roles.value.map((role): CellAgg | null => {
      const agg = byKey.get(`${level}|${role}`);
      if (!agg) return null;
      const bits = Object.entries(agg.groups)
        .sort((a, b) => b[1] - a[1])
        .map(([g, n]) => `${n} ${g.toLowerCase()}`);
      if (agg.leaders > 0) bits.push(`${agg.leaders} leader${agg.leaders === 1 ? '' : 's'}`);
      return { count: agg.count, breakdown: bits.join(', ') };
    }),
    total: roles.value.reduce((s, role) => s + (byKey.get(`${level}|${role}`)?.count ?? 0), 0),
  }));
  return rows;
});
</script>

<template>
  <div class="mx-wrap">
    <div v-if="loading && grid.length === 0" class="mx-loading">Building the grid…</div>
    <table v-else-if="grid.length > 0" class="mx-table">
      <thead>
        <tr>
          <th class="mx-level-h">Lvl</th>
          <th v-for="r in roles" :key="r">{{ r }}</th>
          <th class="mx-total-h">All</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in grid" :key="row.level">
          <th class="mx-level">{{ row.level }}</th>
          <td v-for="(cell, i) in row.cells" :key="roles[i]">
            <button
              v-if="cell"
              class="mx-cell"
              :title="`Level ${row.level} ${roles[i]}: ${cell.breakdown}`"
              @click="emit('pick', row.level, roles[i])"
            >{{ cell.count }}</button>
            <span v-else class="mx-empty">·</span>
          </td>
          <td class="mx-total">{{ row.total }}</td>
        </tr>
      </tbody>
    </table>
    <div v-else class="mx-loading">No monsters match the current source filters.</div>
  </div>
</template>

<style scoped>
.mx-wrap {
  overflow-x: auto;
  margin-bottom: var(--space-3);
  border: 1px solid var(--border-primary);
  border-radius: var(--border-radius);
  background: var(--bg-surface);
}
.mx-loading { padding: var(--space-4); color: var(--text-muted); font-size: var(--text-sm); }
.mx-table {
  border-collapse: collapse;
  width: 100%;
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
}
.mx-table th, .mx-table td {
  text-align: center;
  padding: 2px 6px;
  border-bottom: 1px solid var(--border-subtle);
}
.mx-table thead th {
  position: sticky;
  top: 0;
  background: var(--bg-secondary);
  color: var(--text-muted);
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  padding: 6px;
}
.mx-level, .mx-level-h { color: var(--accent-gold); font-weight: 700; }
.mx-total, .mx-total-h { color: var(--text-muted); }
.mx-cell {
  min-width: 40px;
  min-height: 28px;
  padding: 2px 8px;
  background: none;
  border: none;
  border-radius: var(--border-radius-sm);
  color: var(--accent-blue);
  font-variant-numeric: tabular-nums;
  cursor: pointer;
}
.mx-cell:hover { background: var(--bg-hover); text-decoration: underline; }
.mx-empty { color: var(--border-subtle); }
@media (pointer: coarse) { .mx-cell { min-height: 40px; min-width: 44px; } }
</style>
