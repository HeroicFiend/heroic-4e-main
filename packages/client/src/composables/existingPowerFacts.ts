/**
 * 0.8.354: what the builder knows about the powers a "choose a power you know" pick may offer — usage, attack or
 * utility, class and keywords — read once per power from /api/builder/entry-details and shared by the two places
 * that render such a pick (the inline picker on the Feats / Paragon / Epic steps and the Powers step's "Choices on
 * Powers You Know"). See utils/existingPowerOptions.ts for the rule the facts are checked against.
 *
 * The map is reactive: a picker reads `existingPowerFacts.value[id]`, calls `ensureExistingPowerFacts(ids)`, and
 * re-renders when the answer lands. An id the server does not know is remembered as `{}` (no facts: the filter
 * keeps the power), so it is never asked for twice.
 */
import { ref } from 'vue';
import { existingPowerFactsOf, type ExistingPowerFacts } from '../utils/existingPowerOptions.js';

const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

export const existingPowerFacts = ref<Record<string, ExistingPowerFacts>>({});
const asked = new Set<string>();
/** Ids being fetched right now (a picker shows "loading" while its candidates are among them). */
export const existingPowerFactsLoading = ref<Set<string>>(new Set());

/** Ask for the facts of any id not asked for yet. Safe to call from a computed: it only schedules a fetch. */
export function ensureExistingPowerFacts(ids: readonly string[]): void {
  const need = ids.filter(id => /^ID_[A-Z0-9_]+/i.test(id) && !asked.has(id));
  if (!need.length) return;
  for (const id of need) asked.add(id);
  // Out of the caller's render: a computed must not write reactive state while it runs.
  queueMicrotask(() => { void load(need); });
}

async function load(ids: string[]): Promise<void> {
  existingPowerFactsLoading.value = new Set([...existingPowerFactsLoading.value, ...ids]);
  const found: Record<string, ExistingPowerFacts> = {};
  try {
    // The endpoint takes up to 150 ids a call.
    for (let i = 0; i < ids.length; i += 120) {
      const chunk = ids.slice(i, i + 120);
      const url = BASE ? `${BASE}/api/builder/entry-details` : '/api/builder/entry-details';
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: chunk }) });
      if (!res.ok) continue;
      const data = await res.json();
      for (const e of (data.entries ?? []) as Array<{ internalId?: string; keywords?: string[] | null; fields?: Record<string, string> }>) {
        if (e.internalId) found[e.internalId] = existingPowerFactsOf(e);
      }
    }
  } catch { /* offline / blocked: no facts, the filter keeps every power */ }
  const next = { ...existingPowerFacts.value };
  for (const id of ids) next[id] = found[id] ?? next[id] ?? {};
  existingPowerFacts.value = next;
  const still = new Set(existingPowerFactsLoading.value);
  for (const id of ids) still.delete(id);
  existingPowerFactsLoading.value = still;
}
