/**
 * Collections store: live view of the signed-in user's collections plus
 * every mutation the UI needs. Module-level state — every component
 * shares one subscription (the usePins pattern).
 *
 * Pins answer "did I star this?"; collections answer "where did I file
 * it, what did I say about it, and who can see the list?"
 */
import { ref, computed, watch } from 'vue';
import {
  watchMyCollections, createCollection as fbCreate, updateCollectionMeta,
  updateCollectionEntries, deleteCollection as fbDelete,
  COLLECTION_ENTRY_CAP,
  type UserCollection, type CollectionEntry,
} from '../firebaseCollections.js';
import { useFirebaseAuth } from '../firebase.js';
import { useAuthStore } from '../stores/auth.js';
import { siteOrigin } from '../site.js';

const myCollections = ref<UserCollection[]>([]);
const ready = ref(false);
let syncStarted = false;
let unsub: (() => void) | null = null;

function startSync() {
  if (syncStarted) return;
  syncStarted = true;
  const { currentUser } = useFirebaseAuth();
  watch(currentUser, (user) => {
    unsub?.();
    unsub = null;
    if (!user) {
      myCollections.value = [];
      ready.value = true;
      return;
    }
    unsub = watchMyCollections(user.uid, (cols) => {
      // Newest activity first; stable enough for a management list.
      myCollections.value = [...cols].sort((a, b) => {
        const ta = (a.updatedAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
        const tb = (b.updatedAt as { toMillis?: () => number } | undefined)?.toMillis?.() ?? 0;
        return tb - ta;
      });
      ready.value = true;
    });
  }, { immediate: true });
}

export function useCollections() {
  startSync();
  const auth = useAuthStore();
  const { currentUser } = useFirebaseAuth();

  const signedIn = computed(() => !!currentUser.value);

  /** entryId → Set of collection ids containing it (drives menu checkmarks). */
  const membership = computed(() => {
    const map = new Map<string, Set<string>>();
    for (const c of myCollections.value) {
      for (const e of c.entries) {
        if (!map.has(e.id)) map.set(e.id, new Set());
        map.get(e.id)!.add(c.id);
      }
    }
    return map;
  });

  function collectionsOf(entryId: string): Set<string> {
    return membership.value.get(entryId) ?? new Set();
  }

  async function create(name: string, entries: CollectionEntry[] = [], description = ''): Promise<string | null> {
    const user = currentUser.value;
    if (!user) return null;
    const username = auth.userProfile?.username ?? user.displayName ?? 'anonymous';
    return fbCreate(user.uid, username, name, entries, description);
  }

  async function toggleEntry(collectionId: string, entry: CollectionEntry): Promise<void> {
    const c = myCollections.value.find(x => x.id === collectionId);
    if (!c) return;
    const has = c.entries.some(e => e.id === entry.id);
    const next = has
      ? c.entries.filter(e => e.id !== entry.id)
      : [...c.entries, { id: entry.id, name: entry.name, category: entry.category, level: entry.level ?? null }];
    if (!has && next.length > COLLECTION_ENTRY_CAP) return;
    await updateCollectionEntries(collectionId, next);
  }

  /** Bulk add (pinboard filing) — skips entries already present. */
  async function addEntries(collectionId: string, entries: CollectionEntry[]): Promise<number> {
    const c = myCollections.value.find(x => x.id === collectionId);
    if (!c) return 0;
    const have = new Set(c.entries.map(e => e.id));
    const fresh = entries.filter(e => !have.has(e.id))
      .map(e => ({ id: e.id, name: e.name, category: e.category, level: e.level ?? null }));
    if (!fresh.length) return 0;
    await updateCollectionEntries(collectionId, [...c.entries, ...fresh]);
    return fresh.length;
  }

  async function removeEntry(collectionId: string, entryId: string): Promise<void> {
    const c = myCollections.value.find(x => x.id === collectionId);
    if (!c) return;
    await updateCollectionEntries(collectionId, c.entries.filter(e => e.id !== entryId));
  }

  async function setNote(collectionId: string, entryId: string, note: string): Promise<void> {
    const c = myCollections.value.find(x => x.id === collectionId);
    if (!c) return;
    await updateCollectionEntries(collectionId, c.entries.map(e =>
      e.id === entryId ? { ...e, note: note.slice(0, 500) } : e));
  }

  async function moveEntry(collectionId: string, entryId: string, dir: -1 | 1): Promise<void> {
    const c = myCollections.value.find(x => x.id === collectionId);
    if (!c) return;
    const i = c.entries.findIndex(e => e.id === entryId);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= c.entries.length) return;
    const next = [...c.entries];
    [next[i], next[j]] = [next[j], next[i]];
    await updateCollectionEntries(collectionId, next);
  }

  const rename = (id: string, name: string) => updateCollectionMeta(id, { name });
  const setDescription = (id: string, description: string) => updateCollectionMeta(id, { description });
  const setVisibility = (id: string, visibility: 'private' | 'unlisted') => updateCollectionMeta(id, { visibility });
  const remove = (id: string) => fbDelete(id);

  function labelFor(category: string): string {
    return category.split('-').map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  }

  /** Markdown export — pasteable into Discord/forums, links included. */
  function exportMarkdown(c: UserCollection): string {
    const lines: string[] = [`# ${c.name}`];
    if (c.description) lines.push('', c.description);
    const groups = new Map<string, CollectionEntry[]>();
    for (const e of c.entries) {
      if (!groups.has(e.category)) groups.set(e.category, []);
      groups.get(e.category)!.push(e);
    }
    for (const [cat, list] of [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
      lines.push('', `## ${labelFor(cat)}`);
      for (const e of list) {
        lines.push(`- ${e.name}${e.level !== null ? ` (Lvl ${e.level})` : ''} — ${siteOrigin()}/entry/${e.id}${e.note ? `\n  - ${e.note}` : ''}`);
      }
    }
    return lines.join('\n').trim();
  }

  /** JSON export/import — collections travel (open doors). */
  function exportJson(c: UserCollection): string {
    return JSON.stringify({
      format: 'heroic4e-collection',
      version: 1,
      name: c.name,
      description: c.description,
      entries: c.entries,
    }, null, 2);
  }

  async function importJson(text: string): Promise<string | null> {
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { return null; }
    const p = parsed as { format?: string; name?: string; description?: string; entries?: CollectionEntry[] };
    if (p?.format !== 'heroic4e-collection' || !Array.isArray(p.entries)) return null;
    const entries = p.entries
      .filter(e => e && typeof e.id === 'string' && typeof e.name === 'string')
      .map(e => ({
        id: e.id, name: e.name, category: String(e.category ?? 'other'),
        level: typeof e.level === 'number' ? e.level : null,
        ...(e.note ? { note: String(e.note) } : {}),
      }));
    return create(String(p.name ?? 'Imported collection'), entries, String(p.description ?? ''));
  }

  return {
    myCollections, ready, signedIn,
    collectionsOf, create, toggleEntry, addEntries, removeEntry,
    setNote, moveEntry, rename, setDescription, setVisibility, remove,
    exportMarkdown, exportJson, importJson, labelFor,
  };
}
