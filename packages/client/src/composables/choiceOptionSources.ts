/**
 * 0.8.351 (T-CORE, wUohtD6UvuwZeHzU1jrQ): the source book of each builder choice option, by internal id.
 *
 * /api/interpreter/category-options now names each option's `sourceBook` (server services/optionSources.ts). A response
 * without the key — an API from before 0.8.351, or the hour-long HTTP cache holding one — and a pipe list of bare ids
 * are looked up here with one POST /api/builder/entry-details per batch (it returns `sourceBook`), so the Sources filter
 * reaches every list either way. Module-level and reactive: the picker re-renders when a lookup lands. A book that is
 * not known yet reads as `undefined`, which the filter treats as "keep" (it fails open, never hides on a guess).
 */
import { shallowRef } from 'vue';

const BASE = import.meta.env.VITE_API_URL !== undefined ? import.meta.env.VITE_API_URL : '';

/** internal id → source book (null = the data names none). */
const books = shallowRef<Record<string, string | null>>({});
const inFlight = new Set<string>();

export function choiceOptionSourceBook(id: string): string | null | undefined {
  return books.value[id];
}

/** Record the books a response already carries (options with a `sourceBook` key; others are left unknown). */
export function rememberChoiceOptionSources(options: ReadonlyArray<{ internalId?: string; id?: string; sourceBook?: string | null }>): void {
  let next: Record<string, string | null> | null = null;
  for (const o of options) {
    const id = o.internalId ?? o.id;
    if (!id || !('sourceBook' in o) || o.sourceBook === undefined) continue;
    if (books.value[id] === o.sourceBook) continue;
    (next ??= { ...books.value })[id] = o.sourceBook ?? null;
  }
  if (next) books.value = next;
}

/** Look up the books of these ids that are still unknown (entry ids only; homebrew ids have no book). */
export async function ensureChoiceOptionSources(ids: readonly string[]): Promise<void> {
  const want = [...new Set(ids)].filter(id => /^ID_/.test(id) && !(id in books.value) && !inFlight.has(id));
  if (want.length === 0) return;
  for (const id of want) inFlight.add(id);
  try {
    for (let i = 0; i < want.length; i += 150) {
      const batch = want.slice(i, i + 150);
      const url = BASE ? `${BASE}/api/builder/entry-details` : '/api/builder/entry-details';
      const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: batch }) });
      if (!res.ok) { markUnknown(batch); continue; }
      const data = await res.json() as { entries?: Array<{ internalId?: string | null; sourceBook?: string | null }> };
      const next = { ...books.value };
      for (const e of data.entries ?? []) if (e.internalId) next[e.internalId] = e.sourceBook ?? null;
      // An id the compendium has no entries row for (scaffolding) has no book: record that, so it is not asked again.
      for (const id of batch) if (!(id in next)) next[id] = null;
      books.value = next;
    }
  } catch { markUnknown(want); /* offline: no book, so the filter keeps those options (not asked again this visit) */ }
  finally { for (const id of want) inFlight.delete(id); }
}

function markUnknown(ids: readonly string[]): void {
  const next = { ...books.value };
  for (const id of ids) if (!(id in next)) next[id] = null;
  books.value = next;
}

/** Tests: forget every book. */
export function resetChoiceOptionSources(): void {
  books.value = {};
  inFlight.clear();
}
