/**
 * Pinboard: collect entries into a shortlist while browsing — encounter
 * drafts, loot parcels, feat ideas. The workflow DMs used the official
 * Compendium's filters FOR, given a first-class home.
 *
 * localStorage is the source of truth per device; signed-in users get a
 * cloud copy (pinboards/{uid}) layered on top: on sign-in the two lists
 * union-merge by id, then every change writes through (debounced).
 * Signing out keeps the local list — pins were device-local first.
 */
import { ref, computed, watch } from 'vue';
import type { ListItem } from '../api/client.js';
import { loadPinboard, savePinboard, useFirebaseAuth } from '../firebase.js';
import { usePreferencesStore } from '../stores/preferences.js';
import { siteOrigin } from '../site.js';

export interface PinnedEntry {
  id: string;
  name: string;
  category: string;
  level: number | null;
  addedAt: number;
}

const KEY = 'h4e-pins';

function read(): PinnedEntry[] {
  try {
    const raw = localStorage.getItem(KEY);
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr : [];
  } catch { return []; }
}

// Module-level state — every component shares one live list.
const pins = ref<PinnedEntry[]>(read());

function persist() {
  try { localStorage.setItem(KEY, JSON.stringify(pins.value)); } catch { /* full/blocked */ }
}

// ── Cloud sync ───────────────────────────────────────────────

let syncStarted = false;
let saveTimer: ReturnType<typeof setTimeout> | null = null;

/** Union by id; on a dupe keep the earlier addedAt (first time you pinned it). */
function mergePins(local: PinnedEntry[], cloud: PinnedEntry[]): PinnedEntry[] {
  const byId = new Map<string, PinnedEntry>();
  for (const p of [...(Array.isArray(cloud) ? cloud : []), ...(Array.isArray(local) ? local : [])]) {
    const cur = byId.get(p.id);
    if (!cur || p.addedAt < cur.addedAt) byId.set(p.id, p);
  }
  return [...byId.values()].sort((a, b) => a.addedAt - b.addedAt);
}

function startSync() {
  if (syncStarted) return;
  syncStarted = true;
  const { currentUser } = useFirebaseAuth();

  watch(currentUser, async (user) => {
    if (!user) return; // signed out — local list stays as-is
    try {
      const cloud = await loadPinboard(user.uid);
      const merged = mergePins(pins.value, cloud ?? []);
      if (JSON.stringify(merged) !== JSON.stringify(pins.value)) {
        pins.value = merged;
        persist();
      }
      // First sync for this account, or the device had pins the cloud
      // lacked — push the union up so the next device starts from it.
      if (!cloud || merged.length !== (cloud?.length ?? 0)) {
        await savePinboard(user.uid, merged);
      }
    } catch { /* offline — stays local, next sign-in retries */ }
  }, { immediate: true });

  // Write-through while signed in, debounced — toggle sprees while
  // browsing shouldn't hammer Firestore.
  watch(pins, () => {
    const user = currentUser.value;
    if (!user) return;
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      savePinboard(user.uid, pins.value).catch(() => { /* retried on next change */ });
    }, 800);
  });
}

/**
 * Stable partition: pinned entries float to the top of a picker list,
 * both groups keeping their existing sort. The compendium ★ becomes a
 * "show me mine first" signal everywhere entries are chosen.
 */
export function hoistPinnedEntries<T extends { id?: string | null }>(
  list: T[],
  pinned: (id: string) => boolean,
): T[] {
  // 0.8.345: prod telemetry (six "e is not iterable" crashes on /builder, Oct 18) — a picker handed this something
  // that was not an array (a list still loading, or an error payload). A non-list hoists as an empty list instead of
  // taking the whole builder page down with it.
  if (!Array.isArray(list)) return [];
  if (list.length === 0) return list;
  // Single gate for every picker: the hoist is a preference (default ON;
  // a user asked for the off switch — profile Preferences card).
  try {
    if (!usePreferencesStore().hoistPinned) return list;
  } catch { /* pinia inactive (tests) — hoist stays on */ }
  const starred: T[] = [];
  const rest: T[] = [];
  for (const item of list) (item.id && pinned(item.id) ? starred : rest).push(item);
  return starred.length ? [...starred, ...rest] : list;
}

export function usePins() {
  startSync();
  const count = computed(() => pins.value.length);

  function isPinned(id: string): boolean {
    return pins.value.some(p => p.id === id);
  }

  function toggle(entry: Pick<ListItem, 'id' | 'name' | 'category' | 'level'>) {
    if (isPinned(entry.id)) {
      pins.value = pins.value.filter(p => p.id !== entry.id);
    } else {
      pins.value = [...pins.value, {
        id: entry.id, name: entry.name, category: entry.category,
        level: entry.level ?? null, addedAt: Date.now(),
      }];
    }
    persist();
  }

  function remove(id: string) {
    pins.value = pins.value.filter(p => p.id !== id);
    persist();
  }

  function clear() {
    pins.value = [];
    persist();
  }

  const byCategory = computed(() => {
    const groups = new Map<string, PinnedEntry[]>();
    for (const p of pins.value) {
      if (!groups.has(p.category)) groups.set(p.category, []);
      groups.get(p.category)!.push(p);
    }
    return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  });

  /** Plain-text export — pasteable into Discord/notes, links included. */
  function exportText(): string {
    const lines: string[] = [];
    for (const [cat, list] of byCategory.value) {
      lines.push(`## ${cat.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ')}`);
      for (const p of list) {
        lines.push(`- ${p.name}${p.level !== null ? ` (Lvl ${p.level})` : ''} — ${siteOrigin()}/entry/${p.id}`);
      }
      lines.push('');
    }
    return lines.join('\n').trim();
  }

  return { pins, count, byCategory, isPinned, toggle, remove, clear, exportText };
}
